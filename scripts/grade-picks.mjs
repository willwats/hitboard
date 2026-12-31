// Hitboard: grades every pick the app made (winner, spread, total for every game, card or not) against the finals.
// Runs on GitHub after build-corrections.mjs, which keeps season_results.json up to date.
//
//   usage: node scripts/grade-picks.mjs <out-dir> [prev-dir]
//   reads  <out-dir>/picks_log.json (picks for games of the last 10 days, from capture-preds.mjs),
//          <out-dir>/season_results.json (every final this season), <out-dir>/record.json (to mark card bets),
//          <prev-dir>/picks_graded.json (what was graded before)
//   writes <out-dir>/picks_graded.json { at, picks: { "<game id>|ml|sp|tot": { lg, t, pick, game, a, h, st, p, res, sa, sh, card } } }
//          Graded picks are kept 400 days, so the record keeps growing after the 10-day pick log drops them.
import fs from 'node:fs';
import path from 'node:path';

const [, , OUT = 'out', PREV = ''] = process.argv;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const pick = (...fs_) => { for (const f of fs_) { const o = f && rd(f); if (o) return o; } return null; };

const pl = pick(path.join(OUT, 'picks_log.json'), PREV && path.join(PREV, 'picks_log.json')) || { picks: {} };
const sr = pick(path.join(OUT, 'season_results.json'), PREV && path.join(PREV, 'season_results.json')) || { g: {} };
const rec = pick(path.join(OUT, 'record.json'), PREV && path.join(PREV, 'record.json')) || { bets: {} };
const prev = (PREV && rd(path.join(PREV, 'picks_graded.json'))) || { picks: {} };

const G = sr.g || {};
// finals by league, teams and day, for picks whose game id differs slightly from the results file
const byTeams = {};
Object.keys(G).forEach(k => { const g = G[k]; if (!g) return; (byTeams[g.lg + '|' + g.a + '|' + g.h] = byTeams[g.lg + '|' + g.a + '|' + g.h] || []).push(g); });
const finalFor = x => {
  if (G[x.gid]) return G[x.gid];
  const L = byTeams[x.lg + '|' + x.a + '|' + x.h] || [];
  return L.find(g => Math.abs((g.st || 0) - (x.st || 0)) < 36 * 3600e3) || null;
};
const onCard = {};
Object.keys(rec.bets || {}).forEach(k => { const b = rec.bets[k]; if (b && b.type === 'game' && b.t) onCard[b.gid + '|' + b.t] = 1; });

const out = {};
const now = Date.now();
Object.keys(prev.picks || {}).forEach(k => { const x = prev.picks[k]; if (x && x.st && now - x.st < 400 * 864e5) out[k] = x; });

let added = 0, waiting = 0;
Object.keys(pl.picks || {}).forEach(k => {
  const x = pl.picks[k];
  if (!x || !/^(ml|sp|tot)$/.test(x.t) || !x.gid) return;
  if (out[k] && out[k].res) return;
  const g = finalFor(x);
  if (!g || g.sa == null || g.sh == null) { if (x.st && x.st < now) waiting++; return; }
  const sa = +g.sa, sh = +g.sh, mh = sh - sa;
  let res = null;
  if (x.t === 'ml') res = mh === 0 ? 'P' : ((x.side === 'h') === (mh > 0) ? 'W' : 'L');
  else if (x.t === 'sp' && x.num != null) { const v = (x.side === 'h' ? mh : -mh) + x.num; res = v === 0 ? 'P' : v > 0 ? 'W' : 'L'; }
  else if (x.t === 'tot' && x.num != null && x.over != null) { const t = sa + sh; res = t === x.num ? 'P' : ((t > x.num) === !!x.over ? 'W' : 'L'); }
  if (!res) return;
  out[k] = { lg: x.lg, t: x.t, pick: x.pick, game: x.game || (x.a + ' @ ' + x.h), a: x.a, h: x.h, st: x.st, gid: x.gid,
    p: x.p == null ? null : Math.round(x.p * 1000) / 1000, res, sa, sh, card: onCard[x.gid + '|' + x.t] ? 1 : 0,
    side: x.side, over: x.over, num: x.num, num0: x.num0, cl: x.cl, op: x.op, cp: x.cp, pz: x.pz == null ? undefined : x.pz, mw: x.mw == null ? undefined : x.mw, po: x.po == null ? undefined : x.po, mq: x.mq == null ? undefined : x.mq, px: x.px == null ? undefined : x.px, sx: x.sx || undefined, mu: x.mu || undefined, rs: x.rs || undefined, nw: x.nw || undefined, lw: x.lw || undefined, ab: x.ab || undefined, rm: x.rm == null ? undefined : Math.round(x.rm * 100) / 100 };
  added++;
});

fs.writeFileSync(path.join(OUT, 'picks_graded.json'), JSON.stringify({ at: new Date().toISOString(), picks: out }));
const all = Object.values(out), w = all.filter(x => x.res === 'W').length, l = all.filter(x => x.res === 'L').length;
const hi = all.filter(x => x.p != null && x.p >= 0.55), hw = hi.filter(x => x.res === 'W').length, hl = hi.filter(x => x.res === 'L').length;
log('grade-picks:', added, 'newly graded,', all.length, 'kept (', w + '-' + l, 'overall;', hw + '-' + hl, 'at 55%+ ),', waiting, 'still waiting for a final');
