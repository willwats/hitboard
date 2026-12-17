// Hitboard: does each grade hit as often as Hitboard says? Runs on GitHub after grade-picks.mjs.
//
//   usage: node scripts/calibrate.mjs <out-dir> [prev-dir]
//   reads  <out-dir>/picks_graded.json (every game-line pick the app made, graded) and <out-dir>/props_log.json (every 55%+ prop, graded;
//          from v445). Until props_log.json has results, the Best props card's props from record.json are used.
//   writes <out-dir>/calibration.json {
//     at, rule,
//     bands:   [{ g:'A+', n, w, said }]            game lines, by the grade Hitboard's chance gives (A+ 80%+, A 75, A- 70, B+ 66, B 62, B- 58, C+ 55)
//     markets: { 'ncaamb|sp': { n, w, said } }    game lines at 55%+, by sport and bet type (ml winner, sp spread, tot total)
//     props:   [{ g, n, w, said }]                props, by grade
//     propMarkets: { 'nba|nreb': { n, w, said } } props, by sport and stat
//     propsFrom: 'all' | 'card'
//     off:     { bands:['B-'], markets:['ncaamb|sp'], props:[], propMarkets:[] }   groups kept off the card
//   }
// The rule: a group is kept off the card once it has 30+ graded picks hitting under 55%, or 20+ hitting under 45% (clearly losing).
// It comes back by itself once its hit rate recovers. Pushes are not counted.
import fs from 'node:fs';
import path from 'node:path';

const [, , OUT = 'out', PREV = ''] = process.argv;
const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const pick = (...f) => { for (const x of f) { const o = x && rd(x); if (o) return o; } return null; };
const pg = pick(path.join(OUT, 'picks_graded.json'), PREV && path.join(PREV, 'picks_graded.json')) || { picks: {} };
const rec = pick(path.join(OUT, 'record.json'), PREV && path.join(PREV, 'record.json')) || { bets: {} };
const plog = pick(path.join(OUT, 'props_log.json'), PREV && path.join(PREV, 'props_log.json')) || { props: {} };

const G = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+'];
const letter = p => p >= .8 ? 'A+' : p >= .75 ? 'A' : p >= .7 ? 'A-' : p >= .66 ? 'B+' : p >= .62 ? 'B' : p >= .58 ? 'B-' : p >= .55 ? 'C+' : null;
const day = st => st ? new Date(st - 5 * 36e5).toISOString().slice(0, 10) : '';
const add = (m, k, x, p) => { const o = m[k] || (m[k] = { n: 0, w: 0, s: 0, d: new Set() }); o.n++; if (x.res === 'W') o.w++; o.s += (p == null ? x.p : p); if (x.st) o.d.add(day(x.st)); };
const fin = o => ({ n: o.n, w: o.w, said: Math.round(1000 * o.s / o.n) / 1000, days: o.d.size });
// v450: and only once the results span 3+ game days, so one night (whose props all come from the same few games) cannot do it
const off = o => o && o.d.size >= 3 && ((o.n >= 30 && o.w / o.n < .55) || (o.n >= 20 && o.w / o.n < .45));

const B = {}, M = {}, P = {}, PM = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.p == null || (x.res !== 'W' && x.res !== 'L')) return;
  const l = letter(x.p); if (!l) return;
  add(B, l, x); add(M, x.lg + '|' + x.t, x);
});
const PL = Object.values(plog.props || {}).filter(x => x && x.p != null && (x.res === 'W' || x.res === 'L'));
const propsFrom = PL.length ? 'all' : 'card';
// v450: correct the prop chances. Hitboard's stated chance (before any correction: pr, else p) is pulled toward 50%:
//   corrected = 0.5 + k * (stated - 0.5), with k fitted on the graded props (least squares), shrunk toward 1 (no change) with the
//   weight of 300 props so one night cannot swing it, and fitted again per sport, stat and side, shrunk toward the overall k.
const raw = x => (x.pr != null ? x.pr : x.p);
const fitK = L => { let a = 0, b = 0; L.forEach(x => { const d = raw(x) - .5; a += ((x.res === 'W' ? 1 : 0) - .5) * d; b += d * d; }); return b > 0 ? a / b : 1; };
const clampK = k => Math.max(.1, Math.min(1.2, k));
let propAdj = null;
if (PL.length) {
  const kAll = clampK((PL.length * fitK(PL) + 300 * 1) / (PL.length + 300));
  const grp = {}; PL.forEach(x => { (grp[x.lg + '|' + x.cat + '|' + x.dir] = grp[x.lg + '|' + x.cat + '|' + x.dir] || []).push(x); });
  const groups = {}; Object.keys(grp).forEach(k => { const L = grp[k]; groups[k] = Math.round(1000 * clampK((L.length * fitK(L) + 100 * kAll) / (L.length + 100))) / 1000; });
  propAdj = { all: Math.round(1000 * kAll) / 1000, groups, n: PL.length, days: new Set(PL.map(x => day(x.st))).size,
    before: { said: Math.round(1000 * PL.reduce((a, x) => a + raw(x), 0) / PL.length) / 1000, w: PL.filter(x => x.res === 'W').length } };
}
const adjP = x => { if (!propAdj) return raw(x); const k = propAdj.groups[x.lg + '|' + x.cat + '|' + x.dir] != null ? propAdj.groups[x.lg + '|' + x.cat + '|' + x.dir] : propAdj.all; return .5 + k * (raw(x) - .5); };
if (PL.length) PL.forEach(x => { const p = adjP(x); const l = letter(p); if (!l) return; add(P, l, x, p); add(PM, x.lg + '|' + x.cat, x, p); });
else Object.values(rec.bets || {}).forEach(b => {
  if (!b || b.type !== 'prop' || b.p == null || (b.res !== 'W' && b.res !== 'L')) return;
  const l = letter(b.p); if (l) add(P, l, b);
});
// v450: closing-line value for the picks at 55%+. Spreads and totals: points between the line when Hitboard first picked it (num0)
// and the closing line (cl), positive when the close moved toward Hitboard's side. Winners: the change in the moneyline's
// win chance from first seen (op) to close (cp), in percentage points.
const impl = a => a == null ? null : a < 0 ? -a / (-a + 100) : 100 / (a + 100);
const CLV = { sp: [], tot: [], ml: [] };
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.p == null || x.p < .55) return;
  if (x.t === 'sp' && x.num0 != null && x.cl != null) CLV.sp.push(x.num0 - x.cl);
  else if (x.t === 'tot' && x.num0 != null && x.cl != null) CLV.tot.push(x.over ? x.cl - x.num0 : x.num0 - x.cl);
  else if (x.t === 'ml' && x.op != null && x.cp != null) CLV.ml.push(100 * (impl(x.cp) - impl(x.op)));
});
const clvSum = L => L.length ? { n: L.length, toward: L.filter(v => v > 0).length, away: L.filter(v => v < 0).length, avg: Math.round(100 * L.reduce((a, v) => a + v, 0) / L.length) / 100 } : { n: 0 };
const clv = { sp: clvSum(CLV.sp), tot: clvSum(CLV.tot), ml: clvSum(CLV.ml) };
const out = {
  at: new Date().toISOString(),
  rule: 'A group is kept off the card once its results span 3+ game days and it has 30+ graded picks hitting under 55%, or 20+ hitting under 45%. It comes back once it recovers.',
  bands: G.filter(g => B[g]).map(g => Object.assign({ g }, fin(B[g]))),
  markets: Object.fromEntries(Object.keys(M).sort().map(k => [k, fin(M[k])])),
  props: G.filter(g => P[g]).map(g => Object.assign({ g }, fin(P[g]))),
  propMarkets: Object.fromEntries(Object.keys(PM).sort().map(k => [k, fin(PM[k])])),
  propsFrom,
  propAdj,
  clv,
  off: { bands: G.filter(g => off(B[g])), markets: Object.keys(M).filter(k => off(M[k])),
         props: propsFrom === 'all' ? G.filter(g => off(P[g])) : [], propMarkets: Object.keys(PM).filter(k => off(PM[k])) }
};
fs.writeFileSync(path.join(OUT, 'calibration.json'), JSON.stringify(out));
console.log(new Date().toISOString().slice(11, 19), 'calibrate:', out.bands.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '),
  '| prop k ' + (propAdj ? propAdj.all : '-') + ' | props (' + propsFrom + '):', out.props.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '), '| off the card:', JSON.stringify(out.off));
