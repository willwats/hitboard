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
const add = (m, k, x) => { const o = m[k] || (m[k] = { n: 0, w: 0, s: 0 }); o.n++; if (x.res === 'W') o.w++; o.s += x.p; };
const fin = o => ({ n: o.n, w: o.w, said: Math.round(1000 * o.s / o.n) / 1000 });
const off = o => o && ((o.n >= 30 && o.w / o.n < .55) || (o.n >= 20 && o.w / o.n < .45));

const B = {}, M = {}, P = {}, PM = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.p == null || (x.res !== 'W' && x.res !== 'L')) return;
  const l = letter(x.p); if (!l) return;
  add(B, l, x); add(M, x.lg + '|' + x.t, x);
});
const PL = Object.values(plog.props || {}).filter(x => x && x.p != null && (x.res === 'W' || x.res === 'L'));
const propsFrom = PL.length ? 'all' : 'card';
if (PL.length) PL.forEach(x => { const l = letter(x.p); if (!l) return; add(P, l, x); add(PM, x.lg + '|' + x.cat, x); });
else Object.values(rec.bets || {}).forEach(b => {
  if (!b || b.type !== 'prop' || b.p == null || (b.res !== 'W' && b.res !== 'L')) return;
  const l = letter(b.p); if (l) add(P, l, b);
});
const out = {
  at: new Date().toISOString(),
  rule: 'A group is kept off the card once it has 30+ graded picks hitting under 55%, or 20+ hitting under 45%. It comes back once it recovers.',
  bands: G.filter(g => B[g]).map(g => Object.assign({ g }, fin(B[g]))),
  markets: Object.fromEntries(Object.keys(M).sort().map(k => [k, fin(M[k])])),
  props: G.filter(g => P[g]).map(g => Object.assign({ g }, fin(P[g]))),
  propMarkets: Object.fromEntries(Object.keys(PM).sort().map(k => [k, fin(PM[k])])),
  propsFrom,
  off: { bands: G.filter(g => off(B[g])), markets: Object.keys(M).filter(k => off(M[k])),
         props: propsFrom === 'all' ? G.filter(g => off(P[g])) : [], propMarkets: Object.keys(PM).filter(k => off(PM[k])) }
};
fs.writeFileSync(path.join(OUT, 'calibration.json'), JSON.stringify(out));
console.log(new Date().toISOString().slice(11, 19), 'calibrate:', out.bands.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '),
  '| props (' + propsFrom + '):', out.props.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '), '| off the card:', JSON.stringify(out.off));
