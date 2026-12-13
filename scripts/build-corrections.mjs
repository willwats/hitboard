// Hitboard self-correction. Runs on GitHub's servers from .github/workflows/data.yml after the captures and reviews.
// After every final it compares Hitboard's pre-game score with what happened, team by team, and keeps a running
// correction for each team's offense and defense: how many points it has been scoring (and allowing) above or below
// Hitboard's forecast lately. In the NFL it uses earned points from the play-by-play reviews (reviews_nfl.json), so
// fumble bounces, return touchdowns and garbage time do not count as something to learn. Corrections are shrunk while a
// team has few games and capped, and how strongly they are applied (alpha) is fitted on past games once a league has 40:
// each game is replayed using only the games before it, and the strength that would have missed the finals by the
// fewest points wins (0 = do not correct).
//
//   usage: node scripts/build-corrections.mjs <out-dir> [prev-dir]
//   reads  <out-dir>/pred_all.json, <out-dir>/picks_log.json, <out-dir>/reviews_nfl.json, <prev-dir>/corrections.json
//   writes <out-dir>/corrections.json  { at, lg: { <lg>: { alpha, fitted, n, maeRaw, maeCorr } },
//          teams: { "<lg>|<team>": { off, def, n, last: [...] } }, games: [ every graded game, kept a year ] }
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out', PREV = process.argv[3] || OUT;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const rd = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const ESPN = { nfl: 'football/nfl', ncaafb: 'football/college-football', nba: 'basketball/nba', ncaamb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl' };
const CAP = { nfl: 3, ncaafb: 4, nba: 4, ncaamb: 4, nhl: .35 };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const now = Date.now(), r2 = v => Math.round(v * 100) / 100;
const etDate = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

const prevC = rd(path.join(PREV, 'corrections.json')) || rd(path.join(OUT, 'corrections.json')) || {};
const graded = {}; (prevC.games || []).forEach(g => { if (g && g.gid && now - g.st < 365 * 864e5) graded[g.gid] = g; });

// 1) Hitboard's pre-game scores
const pred = {};
const pa = rd(path.join(OUT, 'pred_all.json'));
// the score before any self-correction, so the corrections keep measuring the model itself
if (pa && pa.games) Object.keys(pa.games).forEach(k => { const x = pa.games[k]; if (x && isFinite(x.pa) && isFinite(x.ph)) pred[k] = { gid: k, lg: x.lg, sid: x.sid, a: x.a, h: x.h, pa: x.pa - (x.sca || 0), ph: x.ph - (x.sch || 0), st: x.st }; });
const pl = rd(path.join(OUT, 'picks_log.json'));
if (pl && pl.picks) Object.keys(pl.picks).forEach(k => {
  const x = pl.picks[k], m = x && (x.fm != null ? x.fm : x.rm); if (!x || !x.gid || pred[x.gid] || x.rt == null || m == null || !isFinite(x.rt) || !isFinite(m)) return;
  pred[x.gid] = { gid: x.gid, lg: x.lg, sid: null, a: x.a, h: x.h, pa: (x.rt - m) / 2, ph: (x.rt + m) / 2, st: x.st };
});
const pn = rd(path.join(OUT, 'pred_nfl.json'));
if (pn && pn.games) Object.keys(pn.games).forEach(k => {
  const x = pn.games[k], st = x && (typeof x.start === 'number' ? x.start : Date.parse(x.start)); if (!x || !isFinite(st) || !isFinite(x.a) || !isFinite(x.h)) return;
  const [ah] = k.split('|'), [a, h] = ah.split('@'), gid = 'nfl:' + a + '@' + h + ':' + new Date(st).toISOString().slice(0, 16) + 'Z';
  if (!pred[gid]) pred[gid] = { gid, lg: 'nfl', sid: null, a, h, pa: x.a, ph: x.h, st };
});

// 2) finals from ESPN's scoreboard, one request per league and day
const want = Object.values(pred).filter(p => !graded[p.gid] && ESPN[p.lg] && p.st && p.st < now - 4 * 36e5 && now - p.st < 30 * 864e5);
const days = {}; want.forEach(p => { const k = p.lg + '|' + etDate(p.st).replace(/-/g, ''); (days[k] = days[k] || []).push(p); });
const rv = rd(path.join(OUT, 'reviews_nfl.json')), RV = (rv && rv.games) || {};
let fetched = 0;
for (const k of Object.keys(days)) {
  const [lg, d] = k.split('|'), q = lg === 'ncaafb' ? '&groups=80&limit=300' : lg === 'ncaamb' ? '&groups=50&limit=300' : '&limit=200';
  let j = null;
  try { const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/scoreboard?dates=${d}${q}`, { headers: { 'User-Agent': UA } }); j = r.ok ? await r.json() : null; fetched++; } catch (e) { j = null; }
  if (!j || !j.events) continue;
  days[k].forEach(p => {
    const ev = j.events.find(e => (p.sid && String(e.id) === String(p.sid)) || (() => { const c = e.competitions && e.competitions[0]; if (!c) return false; const A = c.competitors.find(x => x.homeAway === 'away'), H = c.competitors.find(x => x.homeAway === 'home'); return A && H && A.team.abbreviation === p.a && H.team.abbreviation === p.h; })());
    const c = ev && ev.competitions && ev.competitions[0]; if (!c || !c.status || !c.status.type || !c.status.type.completed) return;
    const A = c.competitors.find(x => x.homeAway === 'away'), H = c.competitors.find(x => x.homeAway === 'home');
    const sa = parseFloat(A.score), sh = parseFloat(H.score); if (!isFinite(sa) || !isFinite(sh)) return;
    const o = { gid: p.gid, lg: p.lg, a: p.a, h: p.h, pa: r2(p.pa), ph: r2(p.ph), sa, sh, st: p.st, d: etDate(p.st) };
    graded[p.gid] = o;
  });
}
// NFL: earned points from the play-by-play reviews (added whenever the review exists, also for games graded earlier)
Object.values(graded).forEach(g => {
  if (g.lg !== 'nfl' || g.ea != null) return;
  const r = RV[g.a + '@' + g.h + '|' + g.d]; if (!r || !r.t || !r.t[g.a] || !r.t[g.h]) return;
  g.ea = r.t[g.a].earned; g.eh = r.t[g.h].earned;
  g.why = [].concat((r.t[g.a].luck || []).map(l => g.a + ': ' + l.t), (r.t[g.h].luck || []).map(l => g.h + ': ' + l.t)).slice(0, 4);
});

// 3) replay each league in order: corrections from earlier games only, and the strength that misses the least
const G = Object.values(graded).sort((x, y) => x.st - y.st);
const lgOut = {}, teams = {};
const DEC = .7, SHR = 3;
const corr = (L) => { if (!L || !L.length) return { v: 0, n: 0 }; let s = 0, w = 0; L.slice(-8).reverse().forEach((x, i) => { const k = Math.pow(DEC, i); s += k * x; w += k; }); const n = L.length; return { v: (s / w) * n / (n + SHR), n }; };
Object.keys(ESPN).forEach(lg => {
  const L = G.filter(g => g.lg === lg); if (!L.length) return;
  const ALPHAS = [0, .25, .5, .75, 1], err = ALPHAS.map(() => 0), st = {};
  const S = t => st[t] || (st[t] = { off: [], def: [] });
  let n = 0, raw = 0;
  L.forEach(g => {
    const ca = .5 * corr(S(g.a).off).v + .5 * corr(S(g.h).def).v, ch = .5 * corr(S(g.h).off).v + .5 * corr(S(g.a).def).v;
    ALPHAS.forEach((al, i) => {
      const da = Math.max(-CAP[lg], Math.min(CAP[lg], al * ca)), dh = Math.max(-CAP[lg], Math.min(CAP[lg], al * ch));
      err[i] += Math.abs(g.sa - (g.pa + da)) + Math.abs(g.sh - (g.ph + dh));
    });
    raw += Math.abs(g.sa - g.pa) + Math.abs(g.sh - g.ph); n++;
    // what to learn from this game: earned points in the NFL, the final otherwise
    const xa = g.ea != null ? g.ea : g.sa, xh = g.eh != null ? g.eh : g.sh;
    S(g.a).off.push(xa - g.pa); S(g.h).def.push(xa - g.pa); S(g.h).off.push(xh - g.ph); S(g.a).def.push(xh - g.ph);
  });
  let bi = 2; if (n >= 40) { bi = 0; err.forEach((e, i) => { if (e < err[bi]) bi = i; }); }
  lgOut[lg] = { alpha: ALPHAS[bi], fitted: n >= 40, n, maeRaw: r2(raw / (2 * n)), maeCorr: r2(err[bi] / (2 * n)), cap: CAP[lg] };
  Object.keys(st).forEach(t => {
    const o = corr(st[t].off), d = corr(st[t].def);
    const last = L.filter(g => g.a === t || g.h === t).slice(-4).reverse().map(g => { const home = g.h === t; return { d: g.d, opp: home ? g.a : g.h, home, pred: home ? g.ph : g.pa, act: home ? g.sh : g.sa, earned: home ? g.eh : g.ea, predA: home ? g.pa : g.ph, actA: home ? g.sa : g.sh, earnedA: home ? g.ea : g.eh, why: g.why || null }; });
    teams[lg + '|' + t] = { off: r2(o.v), def: r2(d.v), n: o.n, last };
  });
});
fs.writeFileSync(path.join(OUT, 'corrections.json'), JSON.stringify({ at: new Date().toISOString(), lg: lgOut, teams, games: G }));
log('corrections:', Object.keys(graded).length, 'graded games (' + fetched + ' scoreboards read) ·', JSON.stringify(lgOut));
