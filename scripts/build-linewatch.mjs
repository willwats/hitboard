// Hitboard line watch (2.63; user: "Let's build the line and track it for all sports to get an idea").
//   usage: node scripts/build-linewatch.mjs <out-dir> <prev-dir>
// Runs after capture-preds.mjs. Labels every upcoming spread, total and priced winner by where DraftKings' line is now against where Hitboard
// first saw it, and works out the worst number (or price) that still clears break-even. Writes linewatch.json { at, items: { "<gid>|<t>": item } }
// and puts the label history on each pick in picks_log.json (lw), so grading can score a bet made when each label first showed.
//   item: { gid, lg, t, side, over, game, pick, st, p, num, px, num0, px0, mv, s, w, e, ln: [[time, number, price]], h: { state: [number, price, time] } }
//   s: now (playable, line hasn't moved much) | good (moved toward the pick, still playable) | late (was playable, isn't any more)
//      | away (playable, but the line moved against the pick) | no (never cleared break-even)
// The same rules are in the app (lwState263), for lines that move between hourly runs. Tracking and advice only: no chance, grade or card changes.
import fs from 'node:fs';
import path from 'node:path';
const [, , OUT = 'out', PREV = ''] = process.argv, rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }, log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
export const be = o => o == null || !isFinite(o) || !o ? null : o < 0 ? -o / (100 - o) : 100 / (o + 100);
const Phi = x => { const t = 1 / (1 + .2316419 * Math.abs(x)), d = .3989423 * Math.exp(-x * x / 2), p = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
const inv = p => { let a = -6, b = 6; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (Phi(m) < p) a = m; else b = m; } return (a + b) / 2; };
export const priced = x => x.t === 'ml' || x.lg === 'nhl';   // judged by its price, not its number
const fair = p => p >= .5 ? -Math.floor(p / (1 - p) * 20) * 5 : Math.ceil((1 - p) / p * 20) * 5;
export function label(x, f) {   // x: the pick now { lg, t, side, over, num, px, p, rm, rt }; f: first seen { num, px, play }
  if (x.p == null || (priced(x) && be(x.px) == null) || (x.t !== 'ml' && x.num == null)) return null;
  const nd = be(x.px) || .5238, play = x.p >= nd; let mv = 0, w = null, e = null;
  if (priced(x)) { if (x.t !== 'ml' && f.num != null && f.num !== x.num) mv = (x.t === 'sp' ? f.num - x.num : (x.num - f.num) * (x.over ? 1 : -1)) * 10; else if (be(f.px) != null) mv = 100 * (be(x.px) - be(f.px)); if (play) w = fair(x.p); }
  else {
    mv = f.num == null ? 0 : x.t === 'sp' ? f.num - x.num : (x.num - f.num) * (x.over ? 1 : -1);
    e = x.t === 'sp' ? (x.side === 'h' ? x.rm : -x.rm) + x.num : (x.rt - x.num) * (x.over ? 1 : -1);
    if (play) { const z = inv(x.p), zn = inv(nd), room = e > 0 && z > 0 ? Math.max(0, e * (1 - Math.max(0, zn) / z)) : 0, k = Math.floor(Math.min(room, 2.5) * 2) / 2;   // never chase more than 2.5 points: most of the chance comes from DraftKings' own number
      w = x.t === 'sp' ? x.num - k : x.num + (x.over ? k : -k); }
  }
  const th = priced(x) ? 1.5 : .5;
  return { s: play ? (mv >= th ? 'good' : mv <= -th ? 'away' : 'now') : f.play && mv >= th ? 'late' : 'no', mv: Math.round(mv * 10) / 10, w, play };
}
if (process.argv[1] && process.argv[1].endsWith('build-linewatch.mjs')) {
  const PL = rd(path.join(OUT, 'picks_log.json')); if (!PL || !PL.picks) { log('linewatch: no picks'); process.exit(0); }
  const old = ((PREV && rd(path.join(PREV, 'linewatch.json'))) || {}).items || {}, now = Date.now(), items = {}, C = {};
  Object.keys(old).forEach(k => { if (old[k].st <= now && now - old[k].st < 3 * 864e5) items[k] = old[k]; });
  Object.values(PL.picks).forEach(x => {
    if (!x || !x.gid || !(x.st > now) || x.sv) return;   // sv: carried over because this run could not work the game out
    const k = x.gid + '|' + x.t, o = old[k], same = o && o.side === x.side && o.over === x.over ? o : null;
    const f = same ? { num: same.num0, px: same.px0, play: same.f } : { num: x.num0 != null ? x.num0 : x.num, px: x.t === 'ml' ? (x.op != null ? x.op : x.px) : x.px }, cur = { lg: x.lg, t: x.t, side: x.side, over: x.over, num: x.num, px: x.px, p: x.p, rm: x.rm, rt: x.rt };
    if (!same) { const l0 = label(cur, { num: x.num, px: x.px }); f.play = l0 ? l0.play : false; }
    const l = label(cur, f); if (!l) return; if (l.play) f.play = true;
    const h = same ? { ...same.h } : {}, ln = same ? same.ln.slice(-11) : [], at = Math.round(now / 1000), z = ln[ln.length - 1]; if (!h[l.s]) h[l.s] = [x.num, x.px, at]; if (!z || z[1] !== x.num || z[2] !== x.px) ln.push([at, x.num, x.px]);
    items[k] = { gid: x.gid, lg: x.lg, t: x.t, side: x.side, over: x.over, game: x.game, pick: x.pick, st: x.st, p: Math.round(x.p * 1000) / 1000, rm: Math.round(x.rm * 10) / 10, rt: Math.round(x.rt * 10) / 10, num: x.num, px: x.px, num0: f.num, px0: f.px, f: f.play ? 1 : 0, mv: l.mv, s: l.s, w: l.w, ln, h };
    x.lw = h; C[l.s] = (C[l.s] || 0) + 1; });
  Object.keys(old).forEach(k => { if (!items[k] && old[k].st > now) { const x = PL.picks[k]; if (x && x.sv) { items[k] = old[k]; x.lw = old[k].h; } } });
  fs.writeFileSync(path.join(OUT, 'linewatch.json'), JSON.stringify({ at: new Date().toISOString(), items })); fs.writeFileSync(path.join(OUT, 'picks_log.json'), JSON.stringify(PL)); log('linewatch:', JSON.stringify(C), Object.keys(items).length, 'in all');
}
