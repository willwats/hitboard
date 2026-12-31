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
//     propSides: { 'nba|nreb|Over': { n, w, said } } props, by sport, stat and side (2.26: groups are kept off by side)
//     propsFrom: 'all' | 'card'
//     off:     { bands:['B-'], markets:['ncaamb|sp'], props:[], propSides:['nba|ntpm|Under'], propMarkets:[] }   groups kept off the card
//              (2.26: propMarkets lists a stat only when every side of it with results is off, for phones on older builds)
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

// 2.31: DraftKings' price mixed into winners, totals, NHL puck lines and props (log-odds): mixed = (1 - w) * own + w * price.
// w is fitted (most likely value for the results, 0 to 1 in steps of 0.02) over all winners, all totals and all props, pulled toward
// 50% with 30 picks' weight, then per sport and bet type (sport, stat and side for props), pulled toward the overall share with 30
// (props 60) picks' weight, kept 0 to 0.95. own = po (picks) / pc (props), Hitboard's number before the mix; older results only have
// p, which was that number. The price's chance: mq / q when saved; for older winners and card props, from the one price saved, less
// DraftKings' usual cut. Totals with no saved price: 50%.
const lgt = v => { v = Math.max(.02, Math.min(.98, v)); return Math.log(v / (1 - v)); };
const mix = (p, q, w) => 1 / (1 + Math.exp(-((1 - w) * lgt(p) + w * lgt(q))));
const impA = a => a == null || !isFinite(a) || Math.abs(a) < 100 ? null : a < 0 ? -a / (-a + 100) : 100 / (a + 100);
const cutQ = (a, c) => { const i = impA(a); return i == null ? null : Math.min(.97, i / c); };
const mlPr = x => x.px != null ? x.px : x.cp != null ? x.cp : x.op;
const qOf = x => x.mq != null ? x.mq : x.t === 'ml' ? cutQ(mlPr(x), 1.045) : x.t === 'tot' ? .5 : null;
const ownOf = x => x.po != null ? x.po : x.pz != null ? x.pz : x.p;
const mktG = {};
const MIXROWS = { ml: [], tot: [], sp: [], prop: [] };
Object.values(pg.picks || {}).forEach(x => {
  if (!x || !MIXROWS[x.t] || (x.res !== 'W' && x.res !== 'L') || (x.t === 'sp' && x.lg !== 'nhl')) return;
  const own = ownOf(x), q = qOf(x); if (own == null || q == null) return;
  MIXROWS[x.t].push({ k: x.lg + '|' + x.t, own, q, y: x.res === 'W' ? 1 : 0 });
});
{
  const seen = {}, nm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  Object.values(plog.props || {}).forEach(x => { if (!x || x.q == null || x.pc == null || (x.res !== 'W' && x.res !== 'L')) return;
    seen[x.gid + '|' + nm(x.n) + '|' + x.cat + '|' + x.dir] = 1; MIXROWS.prop.push({ k: x.lg + '|' + x.cat + '|' + x.dir, own: x.pc, q: x.q, y: x.res === 'W' ? 1 : 0 }); });
  Object.values(rec.bets || {}).forEach(b => { if (!b || b.type !== 'prop' || b.lg === 'nfl' || b.pa || !b.cat || b.p == null || (b.res !== 'W' && b.res !== 'L')) return;
    const dir = b.over === false ? 'Under' : 'Over'; if (seen[b.gid + '|' + nm(b.name) + '|' + b.cat + '|' + dir]) return;
    const q = b.q != null ? b.q : cutQ(b.pr, 1.06); if (q == null) return;
    MIXROWS.prop.push({ k: b.lg + '|' + b.cat + '|' + dir, own: b.own != null ? b.own : b.p, q, y: b.res === 'W' ? 1 : 0 }); });
  const fitW = L => { let best = 0, bl = -Infinity; for (let i = 0; i <= 50; i++) { const w = i / 50; const v = L.reduce((s, r) => { const m = mix(r.own, r.q, w); return s + Math.log(r.y ? m : 1 - m); }, 0); if (v > bl) { bl = v; best = w; } } return best; };
  const cl = w => Math.round(1000 * Math.max(0, Math.min(.95, w))) / 1000;
  const sum = (L, w, fit) => ({ w, n: L.length, fit, hit: Math.round(1000 * L.reduce((s, r) => s + r.y, 0) / L.length) / 1000,
    brier: [0, w, 1].map(v => Math.round(10000 * L.reduce((s, r) => s + (mix(r.own, r.q, v) - r.y) ** 2, 0) / L.length) / 10000) });
  Object.keys(MIXROWS).forEach(t => {
    const L = MIXROWS[t]; if (!L.length) return;
    const f = fitW(L), w = cl((L.length * f + 30 * .5) / (L.length + 30)); mktG[t] = sum(L, w, f);
    const by = {}; L.forEach(r => { (by[r.k] = by[r.k] || []).push(r); });
    const N = t === 'prop' ? 60 : 30;
    Object.keys(by).sort().forEach(k => { const f2 = fitW(by[k]); mktG[k] = sum(by[k], cl((by[k].length * f2 + N * w) / (by[k].length + N)), f2); });
  });
}
const shareOf = (k, all) => mktG[k] ? mktG[k].w : mktG[all] ? mktG[all].w : .5;
// a graded pick's chance the way the app would state it now (spreads outside the NHL keep the chance they were saved with)
const effP = x => { if (x.t === 'sp' && x.lg !== 'nhl') return x.p; const own = ownOf(x), q = qOf(x); return own == null ? x.p : q == null ? own : mix(own, q, shareOf(x.lg + '|' + x.t, x.t)); };

const B = {}, M = {}, P = {}, PM = {}, PS = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.p == null || (x.res !== 'W' && x.res !== 'L')) return;
  const p = effP(x), l = letter(p); if (!l) return;
  add(B, l, x, p); add(M, x.lg + '|' + x.t, x, p);
});
const PL = Object.values(plog.props || {}).filter(x => x && x.p != null && (x.res === 'W' || x.res === 'L'));
const propsFrom = PL.length ? 'all' : 'card';
// v450: correct the prop chances. Hitboard's stated chance (before any correction: pr, else p) is pulled toward 50%:
//   corrected = 0.5 + k * (stated - 0.5), with k fitted on the graded props (least squares), shrunk toward 1 (no change) with the
//   weight of 300 props so one night cannot swing it, and fitted again per sport, stat and side, shrunk toward the overall k.
const raw = x => (x.pr != null ? x.pr : x.p);
// 2.39: props logged before the projection fix (no v) count a quarter: they were graded on projections that added missing teammates twice.
const pw = x => (x.v >= 239 ? 1 : .25), wn = L => L.reduce((s, x) => s + pw(x), 0);
const fitK = L => { let a = 0, b = 0; L.forEach(x => { const d = raw(x) - .5, w = pw(x); a += w * ((x.res === 'W' ? 1 : 0) - .5) * d; b += w * d * d; }); return b > 0 ? a / b : 1; };
const clampK = k => Math.max(.1, Math.min(1.2, k));
let propAdj = null;
// 2.41: every DraftKings line with a Hitboard chance teaches the correction, not only the props at 55%+ (log-lines.mjs). Each line counts
// once, on the side Hitboard favored; lines already in the props log are skipped.
const LINES = [];
{ const dirs = [PREV, OUT].filter(Boolean), F = {}; dirs.forEach(d => { try { fs.readdirSync(d).forEach(f => { if (/^lines_\d{4}-\d\d\.json$/.test(f)) F[f] = path.join(d, f); }); } catch (e) {} });
  Object.keys(F).sort().slice(-3).forEach(f => { const o = rd(F[f]); ((o && o.L) || []).forEach(r => LINES.push(r)); }); }
const nmL = s => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), inLog = new Set(PL.map(x => [x.sid, x.cat, nmL(x.n), x.dir].join('|')));
const LL = LINES.filter(r => r[13] != null && r[13] !== .5 && r[16] !== r[9]).map(r => { const ov = r[13] > .5; return { lg: r[0], cat: r[1], n: r[2], sid: r[4], st: r[5], dir: ov ? 'Over' : 'Under', pr: ov ? r[13] : 1 - r[13], res: (r[16] > r[9]) === ov ? 'W' : 'L', v: 241 }; })
  .filter(x => !inLog.has([x.sid, x.cat, nmL(x.n), x.dir].join('|')));
const FL = PL.concat(LL);
if (FL.length) {
  const kAll = clampK((wn(FL) * fitK(FL) + 100 * .5) / (wn(FL) + 100));
  const grp = {}; FL.forEach(x => { (grp[x.lg + '|' + x.cat + '|' + x.dir] = grp[x.lg + '|' + x.cat + '|' + x.dir] || []).push(x); });
  const groups = {}; Object.keys(grp).forEach(k => { const L = grp[k]; groups[k] = Math.round(1000 * clampK((wn(L) * fitK(L) + 50 * kAll) / (wn(L) + 50))) / 1000; });
  propAdj = { all: Math.round(1000 * kAll) / 1000, groups, n: FL.length, lines: LL.length, days: new Set(FL.map(x => day(x.st))).size,
    before: { said: Math.round(1000 * PL.reduce((a, x) => a + raw(x), 0) / PL.length) / 1000, w: PL.filter(x => x.res === 'W').length } };
}
const adjP = x => { if (!propAdj) return raw(x); const k = propAdj.groups[x.lg + '|' + x.cat + '|' + x.dir] != null ? propAdj.groups[x.lg + '|' + x.cat + '|' + x.dir] : propAdj.all; return .5 + k * (raw(x) - .5); };
const effProp = x => { const p = adjP(x); return x.q == null ? p : mix(p, x.q, shareOf(x.lg + '|' + x.cat + '|' + x.dir, 'prop')); };
if (PL.length) PL.forEach(x => { const p = effProp(x); const l = letter(p); if (!l) return; add(P, l, x, p); add(PM, x.lg + '|' + x.cat, x, p); add(PS, x.lg + '|' + x.cat + '|' + x.dir, x, p); });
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
// 2.5: T-Rank's share of the college basketball score. Each game's learned score (b) and T-Rank's score (t) are logged before
// tip-off (trank_log.json); with the final (y), the share that would have missed least is w = sum((y-b)(t-b)) / sum((t-b)^2),
// fitted for the margin and the total, pulled toward the 25% start with 30 games' weight, kept between 0 and 80%.
const tlog = pick(path.join(OUT, 'trank_log.json'), PREV && path.join(PREV, 'trank_log.json')) || { games: {} };
const finals = {};
Object.values(pg.picks || {}).forEach(x => { if (x && x.gid && x.sa != null && x.sh != null) finals[x.gid] = { a: +x.sa, h: +x.sh }; });
let trank = null;
{
  const L = Object.keys(tlog.games || {}).map(k => ({ x: tlog.games[k], f: finals[k] })).filter(o => o.f && isFinite(o.x.bM) && isFinite(o.x.tM));
  // 2.26: the margin share may go to 100% (ratings alone); its fit wanted more than the old 80% cap. The total stays capped at 80%.
  const W0 = .25, N0 = 30, cl = w => Math.max(0, Math.min(.8, w)), clM = w => Math.max(0, Math.min(1, w));
  const fitW = (b, t, y) => { let a = 0, c = 0; L.forEach(o => { const B = b(o), T = t(o), Y = y(o); a += (Y - B) * (T - B); c += (T - B) * (T - B); }); return c > 0 ? a / c : W0; };
  const mae = f => L.length ? Math.round(100 * L.reduce((s, o) => s + Math.abs(f(o)), 0) / L.length) / 100 : null;
  const n = L.length, wmR = fitW(o => o.x.bM, o => o.x.tM, o => o.f.h - o.f.a), wtR = fitW(o => o.x.bT, o => o.x.tT, o => o.f.h + o.f.a);
  const wm = clM((n * wmR + N0 * W0) / (n + N0)), wt = cl((n * wtR + N0 * W0) / (n + N0));
  trank = { wm: Math.round(1000 * wm) / 1000, wt: Math.round(1000 * wt) / 1000, n, raw: { wm: Math.round(1000 * wmR) / 1000, wt: Math.round(1000 * wtR) / 1000 },
    miss: { margin: { learned: mae(o => (o.f.h - o.f.a) - o.x.bM), trank: mae(o => (o.f.h - o.f.a) - o.x.tM), blend: mae(o => (o.f.h - o.f.a) - ((1 - wm) * o.x.bM + wm * o.x.tM)) },
            total: { learned: mae(o => (o.f.h + o.f.a) - o.x.bT), trank: mae(o => (o.f.h + o.f.a) - o.x.tT), blend: mae(o => (o.f.h + o.f.a) - ((1 - wt) * o.x.bT + wt * o.x.tT)) } } };
}
// 2.5: strength of the NBA blowout adjustment. For graded NBA props logged with their projection (pj) and the minutes ratio (bor),
// the projection before the adjustment is pj / bo; the strength k that best explains the result is
// k = sum((pj0 - act) * d) / sum(d^2) with d = pj0 * (1 - bor), pulled toward 1 with the weight of 50 props, kept between 0 and 2.
let bo = null;
{
  const L = Object.values(plog.props || {}).filter(x => x && x.lg === 'nba' && x.act != null && isFinite(x.act) && x.pj > 0 && x.bor != null && Math.abs(1 - x.bor) >= .01 && (x.res === 'W' || x.res === 'L' || x.res === 'P'));
  let a = 0, c = 0; L.forEach(x => { const pj0 = x.pj / (x.bo || 1), d = pj0 * (1 - x.bor); a += (pj0 - x.act) * d; c += d * d; });
  const kR = c > 0 ? a / c : 1, n = L.length, k = Math.max(0, Math.min(2, (n * kR + 50) / (n + 50)));
  bo = { k: Math.round(1000 * k) / 1000, n, raw: Math.round(1000 * kR) / 1000 };
}
// 2.27: results against the price. A group can hit well over 55% and still lose money when its prices are short (a -320
// winner needs 76%), which the hit-rate rule above cannot see. For each group, be = the hit rate its prices need to break even
// (the average chance the price implies; spreads and totals at -110 when no price is kept), u = flat 1-unit return.
//   markets:   every graded game-line pick at 55%+, by sport and bet type (winners with a saved moneyline only: cp, else op)
//   cardProps: props that were on the Best bets card (record.json, the only props saved with a price), by sport, stat and side,
//              last 14 days only, so a group kept off ages out and is tried again (the card adds no new results while it is off)
// A group is kept off once its results span 3+ game days and it has 30+ graded picks hitting 4+ points under be, or 20+ hitting
// 8+ points under. It comes back by itself when it recovers.
const impl2 = a => a == null || !isFinite(a) ? null : a < 0 ? -a / (-a + 100) : 100 / (a + 100);
const pay = a => a < 0 ? 100 / -a : a / 100;
const vAdd = (m, k, x, pr) => { const o = m[k] || (m[k] = { n: 0, w: 0, be: 0, u: 0, d: new Set() }); o.n++; o.be += impl2(pr); if (x.res === 'W') { o.w++; o.u += pay(pr); } else o.u -= 1; if (x.st) o.d.add(day(x.st)); };
const vFin = o => ({ n: o.n, w: o.w, be: Math.round(1000 * o.be / o.n) / 1000, u: Math.round(100 * o.u) / 100, days: o.d.size });
const vOff = o => o && o.days >= 3 && ((o.n >= 30 && o.w / o.n < o.be - .04) || (o.n >= 20 && o.w / o.n < o.be - .08));
const VM = {}, VP = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.p == null || (x.res !== 'W' && x.res !== 'L') || effP(x) < .55) return;
  // 2.31: the real price when saved. NHL puck lines without one are left out (most are +1.5 at about -200, never -110)
  const pr = x.t === 'ml' ? mlPr(x) : x.px != null ? x.px : x.t === 'sp' && x.lg === 'nhl' ? null : -110;
  if (pr == null || !isFinite(pr)) return;
  vAdd(VM, x.lg + '|' + x.t, x, pr);
});
const since = Date.now() - 14 * 864e5;
Object.values(rec.bets || {}).forEach(b => {
  if (!b || b.type !== 'prop' || !b.cat || b.pa || b.lg === 'nfl' || b.pr == null || !isFinite(b.pr) || (b.res !== 'W' && b.res !== 'L') || !(b.st >= since)) return;
  vAdd(VP, b.lg + '|' + b.cat + '|' + (b.over === false ? 'Under' : 'Over'), b, b.pr);
});
const value = { markets: Object.fromEntries(Object.keys(VM).sort().map(k => [k, vFin(VM[k])])), cardProps: Object.fromEntries(Object.keys(VP).sort().map(k => [k, vFin(VP[k])])) };
// 2.28: DraftKings' spread blended into Hitboard's spread chance. Hitboard's cover chance p comes from its own margin against the
// line: z = invPhi(p) is its edge in steps of the usual miss. Blending Hitboard's margin with DraftKings' line, with DraftKings'
// share w, leaves (1 - w) of that edge: blended chance = Phi((1 - w) * z). w is fitted per sport on every graded spread pick
// (most likely value of w for the results, searched 0 to 0.9 in steps of 0.01), using the chance before the blend (pz, logged
// from 2.28; older picks: p), then pulled toward 50% with 30 picks' weight and kept between 0 and 0.9.
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + .3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x)); };
const Phi = z => .5 * (1 + erf(z / Math.SQRT2));
const invPhi = p => { let lo = -6, hi = 6; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
const W0 = .5, N0 = 30, WMAX = .9;
const mktSp = {};
{
  const by = {};
  Object.values(pg.picks || {}).forEach(x => {
    if (!x || x.t !== 'sp' || (x.res !== 'W' && x.res !== 'L')) return;
    const p = x.pz != null ? x.pz : x.p; if (p == null || !isFinite(p)) return;
    (by[x.lg] = by[x.lg] || []).push({ z: invPhi(Math.max(.02, Math.min(.98, p))), y: x.res === 'W' ? 1 : 0, raw: x.pz != null, st: x.st });
  });
  const ll = (L, w) => L.reduce((s, r) => { const q = Math.max(1e-6, Math.min(1 - 1e-6, Phi((1 - w) * r.z))); return s + (r.y ? Math.log(q) : Math.log(1 - q)); }, 0);
  Object.keys(by).sort().forEach(lg => {
    const L = by[lg]; let best = 0, bl = -Infinity;
    for (let i = 0; i <= 90; i++) { const w = i / 100, v = ll(L, w); if (v > bl) { bl = v; best = w; } }
    const n = L.length, w = Math.max(0, Math.min(WMAX, (n * best + N0 * W0) / (n + N0)));
    const brier = w2 => Math.round(10000 * L.reduce((s, r) => s + (Phi((1 - w2) * r.z) - r.y) ** 2, 0) / n) / 10000;
    mktSp[lg] = { w: Math.round(100 * w) / 100, n, fit: best, raw: L.filter(r => r.raw).length,
      hit: Math.round(1000 * L.reduce((s, r) => s + r.y, 0) / n) / 1000,
      said: Math.round(1000 * L.reduce((s, r) => s + Phi(r.z), 0) / n) / 1000, saidBlend: Math.round(1000 * L.reduce((s, r) => s + Phi((1 - w) * r.z), 0) / n) / 1000,
      brier: { own: brier(0), blend: brier(w) } };
  });
}
// 2.29: rest and recent form in the score, sized from results. For every final with a forecast Hitboard saved
// (corrections.json games: pa/ph are the score before the self-correction and before these two adjustments), and each
// team's games before it (season_results.json):
//   hot  = the team's average margin over its last 5 games minus its season average (6+ games needed)
//   b2b  = 1 when the team also played the day before (NBA and NHL; a game 3 to 38 hours before)
// The home margin's miss (final minus forecast) is fitted on xf = -(hotH - hotA) (hot runs cooling off) and, NBA and NHL,
// xr = b2bA - b2bH (tired team), least squares through zero. Each size is pulled toward its start with a fixed weight:
//   form: start 0 (no change), weight of 100 games, kept 0 to 0.5 (share of the hot run taken back)
//   rest: start NBA 1.5 points, NHL 0.2 goals, weight of 40 back-to-back games, kept 0 to 4 (NBA), 0 to 0.6 (NHL)
const SIT = { formK0: 0, formN0: 100, formMax: .5, rest0: { nba: 1.5, nhl: .2 }, restN0: 40, restMax: { nba: 4, nhl: .6 } };
const sit229 = {};
{
  const C = pick(path.join(OUT, 'corrections.json'), PREV && path.join(PREV, 'corrections.json')) || {};
  const SR = pick(path.join(OUT, 'season_results.json'), PREV && path.join(PREV, 'season_results.json')) || {};
  const H = {};
  Object.values(SR.g || {}).forEach(g => { if (!g || g.sa == null || g.sh == null || !g.st) return; const m = g.sh - g.sa;
    (H[g.lg + '|' + g.h] = H[g.lg + '|' + g.h] || []).push([g.st, m]); (H[g.lg + '|' + g.a] = H[g.lg + '|' + g.a] || []).push([g.st, -m]); });
  Object.values(H).forEach(L => L.sort((x, y) => x[0] - y[0]));
  const info = (lg, t, st) => { const L = (H[lg + '|' + t] || []).filter(x => x[0] < st - 3 * 36e5); if (L.length < 6) return null;
    const avg = A => A.reduce((s, x) => s + x[1], 0) / A.length, last = L[L.length - 1][0];
    return { hot: avg(L.slice(-5)) - avg(L), b2b: st - last <= 38 * 36e5 ? 1 : 0 }; };
  const by = {};
  (C.games || []).forEach(g => {
    if (!g || !g.lg || !isFinite(g.pa) || !isFinite(g.ph) || g.sa == null || g.sh == null) return;
    const A = info(g.lg, g.a, g.st), Hh = info(g.lg, g.h, g.st); if (!A || !Hh) return;
    (by[g.lg] = by[g.lg] || []).push({ r: (g.sh - g.sa) - (g.ph - g.pa), xf: -(Hh.hot - A.hot), xr: (g.lg === 'nba' || g.lg === 'nhl') ? A.b2b - Hh.b2b : 0 });
  });
  Object.keys(by).sort().forEach(lg => {
    const L = by[lg], rest = !!SIT.rest0[lg];
    let a = 0, b = 0, c = 0, d = 0, e = 0; L.forEach(o => { a += o.xf * o.xf; b += o.xf * o.xr; c += o.xr * o.xr; d += o.xf * o.r; e += o.xr * o.r; });
    let kf, kr = null;
    if (rest && c > 0) { const det = a * c - b * b; kf = det ? (d * c - e * b) / det : d / a; kr = det ? (a * e - b * d) / det : e / c; } else kf = a > 0 ? d / a : 0;
    const n = L.length, nr = L.filter(o => o.xr !== 0).length;
    const f = Math.max(0, Math.min(SIT.formMax, (n * kf + SIT.formN0 * SIT.formK0) / (n + SIT.formN0)));
    const o = { form: Math.round(1000 * f) / 1000, formFit: Math.round(1000 * kf) / 1000, n };
    if (rest) { const k0 = SIT.rest0[lg], r = Math.max(0, Math.min(SIT.restMax[lg], (nr * (kr == null ? k0 : kr) + SIT.restN0 * k0) / (nr + SIT.restN0)));
      Object.assign(o, { rest: Math.round(100 * r) / 100, restFit: kr == null ? null : Math.round(100 * kr) / 100, nRest: nr }); }
    sit229[lg] = o;
  });
}
// 2.31: winners by how far Hitboard's own chance was above the price's (10+ points stay off the card)
const gapA = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || x.t !== 'ml' || (x.res !== 'W' && x.res !== 'L')) return; const own = ownOf(x), q = qOf(x), pr = mlPr(x); if (own == null || q == null || impA(pr) == null) return;
  vAdd(gapA, own - q >= .1 ? 'big' : own >= q ? 'small' : 'neg', x, pr); });
const gap = Object.fromEntries(Object.entries(gapA).map(([k, o]) => [k, vFin(o)]));
// 2.41: groups that looked good in the Dec 25 backtest, scored again from Dec 26 on. b = the backtest's own record (how they were found).
const T0 = Date.parse('2026-12-26T05:00:00Z');
const tests = [], tAdd = (k, name, b, R, note, from = T0) => {
  const D = R.filter(x => x.st >= from && (x.res === 'W' || x.res === 'L')), n = D.length, w = D.filter(x => x.res === 'W').length, I = D.map(x => impA(x.px)).filter(v => v != null);
  const need = I.length >= 10 ? I.reduce((s, v) => s + v, 0) / I.length : b.need, se = n ? Math.sqrt(need * (1 - need) / n) : 1, z = n ? (w / n - need) / se : 0;
  tests.push({ k, name, note, from, b: { w: b.w, n: b.n }, w, n, need: Math.round(1000 * need) / 1000, priced: I.length,
    verdict: n < 100 ? 'Too early: ' + n + ' of 100 results' : z >= 1.64 ? 'Holding up' : w / n >= need ? 'Ahead, not proven' : z <= -1.64 ? 'Not holding up' : 'Behind what it needs' });
};
const PG = Object.values(pg.picks || {}).filter(Boolean);
tAdd('cbbtot', 'College basketball totals', { w: 210, n: 377, need: .524 }, PG.filter(x => x.lg === 'ncaamb' && x.t === 'tot'));
tAdd('nbasp', 'NBA spreads', { w: 50, n: 80, need: .524 }, PG.filter(x => x.lg === 'nba' && x.t === 'sp'));
tAdd('nbareb', 'NBA rebound Unders (every line)', { w: 419, n: 729, need: .543 }, LINES.filter(r => r[0] === 'nba' && r[1] === 'nreb' && r[16] !== r[9]).map(r => ({ st: r[5], px: r[11], res: r[16] < r[9] ? 'W' : 'L' })));
// 2.57 (user: "Test with college basketball so we have something to track"): the other side of college basketball spread picks that Hitboard's own
// chance (before DraftKings' line is mixed in) had at 55%+. A pick that lost counts as a win here; pushes are left out. The price of the other side
// is not saved, so it is judged at -110. Never on a card, never counted in a record.
tAdd('cbbspx', 'College basketball spreads, opposite side', { w: 80, n: 145, need: .524 }, PG.filter(x => x.lg === 'ncaamb' && x.t === 'sp' && ownOf(x) >= .55)
  .map(x => ({ st: x.st, res: x.res === 'W' ? 'L' : x.res === 'L' ? 'W' : x.res })), 'The team Hitboard did not pick, when it liked its own side at 55% or more. Tracking only, never on the card.', Date.parse('2026-12-27T20:00:00Z'));
// 2.60: every DraftKings prop type is graded in the background (track-markets.mjs). Four groups are followed here by name; `scan` holds the rest.
// A group is Ready for the card after 200 new results when its profit is clearly above luck (t 1.64, judged by game). With about 120 other
// groups being looked at, one that was not named beforehand needs t 3 and a profit before Dec 28 too. NFL has no price in the feed, so it can
// only say that the price needs checking.
const mk = rd(path.join(OUT, 'markets.json')) || rd(path.join(PREV || '', 'markets.json')), mb = rd(new URL('./markets-base.json', import.meta.url).pathname);
const mT = a => a && a[5] > 0 ? a[4] / Math.sqrt(a[5]) : 0, MZ = [0, 0, 0, 0, 0, 0, 0]; let scan = null;
if (mb) {
  const N4 = [['nba1q', 'NBA 1st quarter total Unders', 'nba|1st Quarter Total|Under'], ['nfllr', 'NFL longest rush Unders', 'nfl|Longest Rush|Under'], ['nflca', 'NFL carries Unders', 'nfl|Total Carries|Under'], ['nflry', 'NFL rushing yards Unders', 'nfl|Total Rushing Yards|Under']];
  N4.forEach(([k, name, key]) => { const a = (mk && mk.s[key]) || MZ, b = mb.s[key] || MZ, nfl = /^nfl/.test(key), n = a[1], t = mT(a), nd = n >= 10 ? a[3] / n : b[3] / b[1];
    tests.push({ k, name, note: (nfl ? 'Every DraftKings line, judged at -110 because the feed has no NFL prices.' : 'Every DraftKings line, picked or not.'), from: Date.parse('2026-12-28T05:00:00Z'), b: { w: b[0], n: b[1] }, w: a[0], n, need: Math.round(1000 * nd) / 1000, priced: a[2],
      verdict: n < 100 ? 'Too early: ' + n + ' of 100 results' : t >= 1.64 && n >= 200 ? (nfl ? 'Holding up: check the real price' : 'Ready for the card') : t <= -1.64 ? 'Not holding up' : a[4] >= 0 ? 'Ahead, not proven' : 'Behind what it needs' }); });
  const S = (mk && mk.s) || {}, up = Object.keys(S).filter(k => !N4.some(q => q[2] === k) && S[k][1] >= 200 && S[k][4] > 0 && mT(S[k]) >= 3 && mb.s[k] && mb.s[k][4] > 0);
  scan = { types: new Set(Object.keys(mb.s).map(k => k.split('|').slice(0, 2).join('|'))).size, lines: Object.keys(S).filter(k => !/\|Over$|\|No$/.test(k)).reduce((s, k) => s + S[k][1], 0), games: mk ? Object.values(mk.games).reduce((s, x) => s + x, 0) : 0,
    up: up.map(k => ({ k, w: S[k][0], n: S[k][1], need: Math.round(1000 * S[k][3] / S[k][1]) / 1000 })) };
}
// 2.47: every spread pick, watched from Dec 26 (user: "Let's start monitoring the spreads"). b = before, s = since. Nothing is changed by this;
// the off-the-card rules and the learned DraftKings share (mkt.sp) work as before. mv = DraftKings' line after the pick: toward it, against it, same.
const SPR = PG.filter(x => x.t === 'sp' && (x.res === 'W' || x.res === 'L')).map(x => {
  const m = /^(\S+)\s+([+-]?\d+(?:\.\d+)?)$/.exec(x.pick || ''), side = x.side || (m && m[1] === x.h ? 'h' : m && m[1] === x.a ? 'a' : null);
  return { lg: x.lg, st: x.st, res: x.res, side, num: x.num != null ? x.num : m ? +m[2] : null, px: x.px, num0: x.num0, cl: x.cl }; });
const wl = L => ({ w: L.filter(x => x.res === 'W').length, n: L.length });
const spRow = (name, L, need0) => {
  const s = wl(L.filter(x => x.st >= T0)), b = wl(L.filter(x => x.st < T0)), I = L.map(x => impA(x.px)).filter(v => v != null), need = I.length >= 5 ? I.reduce((a, v) => a + v, 0) / I.length : need0;
  const z = s.n ? (s.w / s.n - need) / Math.sqrt(need * (1 - need) / s.n) : 0, mv = [0, 0, 0];
  L.forEach(x => { if (x.num0 == null || x.cl == null) return; const d = x.num0 - x.cl; mv[d > 0 ? 0 : d < 0 ? 1 : 2]++; });
  return { name, b, s, need: Math.round(1000 * need) / 1000, mv, verdict: s.n < 50 ? 'Too early: ' + s.n + ' of 50 results' : z >= 1.64 ? 'Working' : z <= -1.64 ? 'Not working: time to change it' : s.w / s.n >= need ? 'Ahead, not proven' : 'Behind, not proven' };
};
const NOH = SPR.filter(x => x.lg !== 'nhl' && x.num != null && x.side), cut = (name, f) => { const r = spRow(name, NOH.filter(f), .524); delete r.verdict; return r; };
const spw = { from: T0, lg: [['nfl', 'NFL'], ['ncaafb', 'College football'], ['nba', 'NBA'], ['ncaamb', 'College basketball'], ['nhl', 'NHL (+1.5 / -1.5)']].map(([k, n]) => Object.assign({ k }, spRow(n, SPR.filter(x => x.lg === k), k === 'nhl' ? .68 : .524))),
  cuts: [cut('Underdogs', x => x.num > 0), cut('Favorites', x => x.num < 0), cut('Home side', x => x.side === 'h'), cut('Away side', x => x.side === 'a'), cut('Line of 3 or less', x => Math.abs(x.num) <= 3), cut('Line of 3.5 to 7', x => Math.abs(x.num) > 3 && Math.abs(x.num) <= 7), cut('Line over 7', x => Math.abs(x.num) > 7)] };
// the lower bar for college totals goes back to 55% if the ones it lets in (53-55%) stop winning
const CT = PG.filter(x => x.lg === 'ncaamb' && x.t === 'tot' && x.st >= T0 && x.p >= .53 && x.p < .55 && (x.res === 'W' || x.res === 'L')), ct53 = CT.length >= 40 && CT.filter(x => x.res === 'W').length / CT.length < .5;
// 2.42: how much outside fantasy projections count in a player's projection. For every graded line with both numbers, the share that would have
// missed least (least squares), pulled toward the start (67%) with the weight of 100 lines, kept 20 to 100%.
const fan = {};
{ const by = {}; LINES.forEach(r => { if (r[17] > 0 && r[18] > 0 && r[18] >= .3 * r[17] && r[16] != null) (by[r[0] + '|' + r[1]] = by[r[0] + '|' + r[1]] || []).push(r); });
  Object.keys(by).sort().forEach(k => { const L = by[k]; let a = 0, b = 0; L.forEach(r => { const d = r[18] - r[17]; a += (r[16] - r[17]) * d; b += d * d; });
    const f = b > 0 ? a / b : .67, w = Math.max(.2, Math.min(1, (L.length * Math.max(0, Math.min(1, f)) + 100 * .67) / (L.length + 100))), ms = g => Math.round(100 * L.reduce((s, r) => s + Math.abs(g(r) - r[16]), 0) / L.length) / 100;
    fan[k] = { w: Math.round(100 * w) / 100, n: L.length, fit: Math.round(100 * f) / 100, miss: { own: ms(r => r[17]), out: ms(r => r[18]), line: ms(r => r[9]) } }; }); }
// 2.59: how often each reason named the right side, in every graded game (whichever side the pick took): { ml: { "nfl|pass": [right, games] }, sp, tot }
const rsn = { ml: {}, sp: {}, tot: {} };
PG.forEach(x => { if (!x.rs || !rsn[x.t] || (x.res !== 'W' && x.res !== 'L')) return;
  const p0 = String(x.pick || '').split(' ')[0], side = x.t === 'tot' ? (/^over/i.test(x.pick || '') ? 'o' : 'u') : x.side || (p0 === x.h ? 'h' : p0 === x.a ? 'a' : null); if (!side) return;
  x.rs.split(',').forEach(q => { const [k, v] = q.split(':'); if (!v) return; const o = rsn[x.t][x.lg + '|' + k] = rsn[x.t][x.lg + '|' + k] || [0, 0]; o[1]++; if ((x.res === 'W') === (v[0] === side)) o[0]++; }); });
// 2.62: did the news make the predicted margin better? One row per game: nw = [away shift, home shift, predicted away, predicted home].
// k is the strength that would have missed least, pulled toward 1 with 20 games' weight, kept 0 to 1.5, and left at 1 until 10 games.
const NG = {}; PG.forEach(x => { if (x.nw && x.nw.length === 4 && x.sa != null && x.sh != null) NG[x.gid] = x; });
const news = (() => { const L = Object.values(NG).map(x => { const s = x.nw[1] - x.nw[0], u = x.lg === 'nhl' ? 8 : 1; return { s: s * u, b: (x.nw[3] - x.nw[2] - s) * u, m: (x.sh - x.sa) * u, raw: x.lg !== 'nhl' }; }), n = L.length; if (!n) return { n: 0, k: 1 };
  const xx = L.reduce((t, q) => t + q.s * q.s, 0), xy = L.reduce((t, q) => t + q.s * (q.m - q.b), 0), pr = 20 * xx / n, k = n < 10 || !xx ? 1 : Math.max(0, Math.min(1.5, (xy + pr) / (xx + pr))), av = f => Math.round(10 * L.reduce((t, q) => t + Math.abs(f(q)), 0) / n) / 10;
  return { n, k: Math.round(100 * k) / 100, on: av(q => q.m - q.b - q.s), off: av(q => q.m - q.b) }; })();
// 2.63: line watch. Every pick at the first number Hitboard saw and at the last one; winners by return at the first and last price. labels: what a bet
// made when each label first showed would have done [won, bets, sum of chances needed, units], from the picks' own lw (build-linewatch.mjs).
const lw = (() => {
  const A = {}, LB = { now: [0, 0, 0, 0], good: [0, 0, 0, 0], away: [0, 0, 0, 0], late: [0, 0, 0, 0] }, pay = o => o > 0 ? o / 100 : 100 / -o, R = v => Math.round(v * 1000) / 1000;
  PG.forEach(x => { if (x.sa == null || x.sh == null) return; const dm = x.sh - x.sa, tt = +x.sa + +x.sh, p0 = String(x.pick || '').split(' ')[0], sd = x.side || (p0 === x.h ? 'h' : p0 === x.a ? 'a' : null), ov = x.over != null ? x.over : /^over/i.test(x.pick || '');
    const by = n => x.t === 'ml' ? (sd === 'h' ? dm : -dm) : x.t === 'sp' ? (sd === 'h' ? dm : -dm) + n : (tt - n) * (ov ? 1 : -1); if (x.t !== 'tot' && !sd) return;
    if (x.lw) Object.keys(LB).forEach(s => { const q = x.lw[s]; if (!q || (x.t !== 'ml' && q[0] == null)) return; const v = by(q[0]), o = q[1] || -110; if (!v) return; const L = LB[s]; L[1]++; if (v > 0) L[0]++; L[2] += impA(o) || .5238; L[3] += v > 0 ? pay(o) : -1; });
    if (x.lg === 'nhl' && x.t !== 'ml') return;   // puck lines and hockey totals move by price, which was not saved before 2.63
    const k = x.lg + '|' + x.t, r = A[k] = A[k] || { lg: x.lg, t: x.t, n: 0, to: 0, aw: 0, f: [0, 0], c: [0, 0], uf: 0, uc: 0 };
    if (x.t === 'ml') { const a = impA(x.op), b = impA(x.cp); if (a == null || b == null || !dm) return; r.n++; if (b - a > .005) r.to++; else if (a - b > .005) r.aw++; const w = by(0) > 0; r.uf += w ? pay(x.op) : -1; r.uc += w ? pay(x.cp) : -1; return; }
    if (x.num0 == null || x.cl == null) return; const mv = x.t === 'sp' ? x.num0 - x.cl : (x.cl - x.num0) * (ov ? 1 : -1); r.n++; if (mv > 0) r.to++; else if (mv < 0) r.aw++;
    [['f', x.num0], ['c', x.cl]].forEach(([q, n]) => { const v = by(n); if (v) { r[q][1]++; if (v > 0) r[q][0]++; } }); });
  const O = ['ncaamb', 'nba', 'nfl', 'ncaafb', 'nhl']; Object.values(LB).forEach(L => { L[2] = R(L[2]); L[3] = R(L[3]); });
  return { rows: Object.values(A).map(r => ({ ...r, uf: R(r.uf), uc: R(r.uc) })).sort((a, b) => O.indexOf(a.lg) - O.indexOf(b.lg) || a.t.localeCompare(b.t)), labels: LB };
})();
// 2.66: weak spots the 55% rule cannot see. Totals are capped near 53% and spreads often sit under 55%, so almost none of them are ever
// judged by the groups above. Here every graded spread and total (whatever chance Hitboard gave it) is judged by sport. A group is
// "weak" once its results span 3+ game days and it has 40+ graded picks hitting 4+ points under break-even (52.4%, so under 48.4%).
// NHL puck lines are left out (they are +1.5 bets at short prices). It comes back by itself when its hit rate recovers.
// The phone stops showing a pick for a weak group on a game it has not saved a pick for; saved picks are never changed.
const WK = {};
Object.values(pg.picks || {}).forEach(x => {
  if (!x || (x.t !== 'sp' && x.t !== 'tot') || (x.t === 'sp' && x.lg === 'nhl') || (x.res !== 'W' && x.res !== 'L')) return;
  const o = WK[x.lg + '|' + x.t] || (WK[x.lg + '|' + x.t] = { n: 0, w: 0, d: new Set() }); o.n++; if (x.res === 'W') o.w++; if (x.st) o.d.add(day(x.st));
});
const weakStats = Object.fromEntries(Object.keys(WK).sort().map(k => [k, { n: WK[k].n, w: WK[k].w, days: WK[k].d.size }]));
const weak = Object.keys(WK).filter(k => WK[k].d.size >= 3 && WK[k].n >= 40 && WK[k].w / WK[k].n < .484);
// 2.72: what the football absences were worth, tracked only (nothing reads this to change a pick). Each football spread pick saves ab = [away own loss,
// away defense effect on home, home own loss, home defense effect on away, away QB out, home QB out] in points, and rm, Hitboard's margin (home minus away).
// adj = how many points the absences moved the home margin; miss = actual home margin minus rm. slope = miss per point of adj (about 0 means the weights
// are about right, above 0 means absences cost more than counted); also the same for QB games on their own. Reported once 10+ games have finished.
const absence = (() => {
  const by = {};
  Object.values(pg.picks || {}).forEach(x => { if (!x || x.t !== 'sp' || !x.ab || x.ab.length < 6 || x.rm == null || x.sa == null || x.sh == null) return;
    const [ao, ap, ho, hp, aq, hq] = x.ab, adj = (-ho + ap) - (-ao + hp), miss = (x.sh - x.sa) - x.rm;
    (by[x.lg] = by[x.lg] || []).push({ adj, miss, qb: aq || hq ? 1 : 0, big: Math.abs(adj) >= 3 ? 1 : 0 }); });
  const R = v => Math.round(v * 100) / 100, fit = L => { const xx = L.reduce((t, q) => t + q.adj * q.adj, 0), xy = L.reduce((t, q) => t + q.adj * q.miss, 0); return xx > 0 ? R(xy / xx) : null; };
  return Object.fromEntries(Object.keys(by).sort().map(k => { const L = by[k];
    return [k, { n: L.length, slope: L.length >= 10 ? fit(L) : null, qbGames: L.filter(q => q.qb).length, qbSlope: L.filter(q => q.qb).length >= 10 ? fit(L.filter(q => q.qb)) : null, bigGames: L.filter(q => q.big).length,
      avgAbsAdj: R(L.reduce((t, q) => t + Math.abs(q.adj), 0) / L.length) }]; }));
})();
const out = {
  at: new Date().toISOString(),
  lw,
  rsn,
  absence,
  weakStats,
  news,
  scan: scan || undefined,
  fan,
  tests,
  spw,
  lines: { n: LINES.length, used: LL.length },
  gap,
  sit229,
  mkt: { sp: mktSp, w0: W0, wmax: WMAX, g: mktG },
  value,
  rule: 'A group is kept off the card once its results span 3+ game days and it has 30+ graded picks hitting under 55%, or 20+ hitting under 45%. It is also kept off when it is losing against its prices: 30+ picks hitting 4+ points under what the prices need, or 20+ hitting 8+ points under. It comes back once it recovers.',
  bands: G.filter(g => B[g]).map(g => Object.assign({ g }, fin(B[g]))),
  markets: Object.fromEntries(Object.keys(M).sort().map(k => [k, fin(M[k])])),
  props: G.filter(g => P[g]).map(g => Object.assign({ g }, fin(P[g]))),
  propMarkets: Object.fromEntries(Object.keys(PM).sort().map(k => [k, fin(PM[k])])),
  propSides: Object.fromEntries(Object.keys(PS).sort().map(k => [k, fin(PS[k])])),
  propsFrom,
  propAdj,
  clv,
  trank,
  bo,
  off: { ct53, bands: G.filter(g => off(B[g])), markets: Object.keys(M).filter(k => off(M[k])),
         props: propsFrom === 'all' ? G.filter(g => off(P[g])) : [],
         // 2.26: kept off by side (Over or Under), so a losing Under does not take a winning Over off with it
         propSides: Object.keys(PS).filter(k => off(PS[k])),
         propMarkets: Object.keys(PM).filter(k => { const S = Object.keys(PS).filter(s => s.startsWith(k + '|')); return S.length && S.every(s => off(PS[s])); }),
         // 2.27: losing against their prices (see value above)
         valueMarkets: Object.keys(value.markets).filter(k => vOff(value.markets[k])),
         valueProps: Object.keys(value.cardProps).filter(k => vOff(value.cardProps[k])),
         // 2.66: every graded spread and total by sport, at any stated chance (see above)
         weak }
};
fs.writeFileSync(path.join(OUT, 'calibration.json'), JSON.stringify(out));
console.log(new Date().toISOString().slice(11, 19), 'calibrate:', out.bands.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '),
  '| prop k ' + (propAdj ? propAdj.all : '-') + ' | props (' + propsFrom + '):', out.props.map(b => b.g + ' ' + b.w + '-' + (b.n - b.w)).join(', '), '| off the card:', JSON.stringify(out.off), '| T-Rank share', JSON.stringify(trank), '| NBA blowout', JSON.stringify(bo), '| against the price:', JSON.stringify({ markets: out.off.valueMarkets, props: out.off.valueProps }), '| rest and form:', JSON.stringify(sit229), '| DraftKings spread share:', JSON.stringify(Object.fromEntries(Object.entries(mktSp).map(([k, o]) => [k, o.w + ' (' + o.n + ')']))));
console.log('calibrate: price share', JSON.stringify(Object.fromEntries(Object.entries(mktG).map(([k, o]) => [k, o.w + ' (' + o.n + ')']))), '| gap', JSON.stringify(gap));
