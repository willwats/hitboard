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
if (pa && pa.games) Object.keys(pa.games).forEach(k => { const x = pa.games[k]; if (x && isFinite(x.pa) && isFinite(x.ph)) pred[k] = { gid: k, lg: x.lg, sid: x.sid, a: x.a, h: x.h, pa: x.pa - (x.sca || 0) - (x.sxa || 0), ph: x.ph - (x.sch || 0) - (x.sxh || 0), st: x.st }; });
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
// 2b) the whole season (user: "use games from earlier in the season to fill that information ... for all the sports").
// Every final since each season began comes from ESPN's scoreboard (cached in season_results.json; only new days and the
// last three are read again). Hitboard did not save forecasts before December 12, so for those games its core forecast
// is replayed as of that morning: team offense and defense ratings fitted only on the games before that day (ridge,
// shrunk toward average, recent games weigh more), the league scoring average and home edge (none at neutral sites).
// These replayed forecasts are marked r:1; a game with a forecast Hitboard really made always uses that one.
const START = { nfl: '-09-01', ncaafb: '-08-20', nba: '-10-15', nhl: '-10-01', ncaamb: '-11-01' };
const SHRINK = { nfl: 3, ncaafb: 3, nba: 4, ncaamb: 4, nhl: 4 };
const NBAX = { NY: 'NYK', GS: 'GSW', SA: 'SAS', NO: 'NOP', UTAH: 'UTA', WSH: 'WAS' };
const nhlK = x => ({ UTAH: 'UTA', TBL: 'TB', NJD: 'NJ', LAK: 'LA', SJS: 'SJ', MON: 'MTL', VEG: 'VGK', WAS: 'WSH' })[String(x || '').toUpperCase()] || x;
const abOf = (lg, x) => lg === 'nba' ? (NBAX[x] || x) : lg === 'nhl' ? nhlK(x) : x;
const SR = rd(path.join(PREV, 'season_results.json')) || rd(path.join(OUT, 'season_results.json')) || {};
SR.f = SR.f || {}; SR.g = SR.g || {};
const yr0 = (() => { const d = new Date(); return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; })();
const todayET = etDate(now), recent = etDate(now - 3 * 864e5);
const jobs = [];
Object.keys(START).forEach(lg => {
  // college football's scoreboard ignores dates and answers by week instead
  if (lg === 'ncaafb') { for (let w = 1; w <= 16; w++) if (!SR.f['ncaafb|w' + w]) jobs.push([lg, 'w' + w]); if (!SR.f['ncaafb|p1']) jobs.push([lg, 'p1']); return; }
  for (let t = Date.parse(yr0 + START[lg] + 'T12:00:00Z'); etDate(t) < todayET; t += 864e5) {
    const d = etDate(t); if (SR.f[lg + '|' + d] && d < recent) continue; jobs.push([lg, d]);
  }
});
let sFetched = 0;
const pool = async (items, n, fn) => { let i = 0; const run = async () => { while (i < items.length) { const k = i++; await fn(items[k]); } }; await Promise.all(Array.from({ length: n }, run)); };
await pool(jobs, 6, async ([lg, d]) => {
  const q = lg === 'ncaafb' ? '&groups=80&limit=400' : lg === 'ncaamb' ? '&groups=50&limit=400' : '&limit=200';
  let j = null;
  const qd = /^w\d+$/.test(d) ? `dates=${yr0}&seasontype=2&week=${d.slice(1)}` : d === 'p1' ? `dates=${yr0}&seasontype=3&week=1` : `dates=${d.replace(/-/g, '')}`;
  for (let tr = 0; tr < 3 && !j; tr++) { try { const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/scoreboard?${qd}${q}`, { headers: { 'User-Agent': UA } }); j = r.ok ? await r.json() : null; } catch (e) { j = null; } }
  if (!j || !j.events) return; sFetched++;
  let all = true;
  j.events.forEach(e => {
    const c = e.competitions && e.competitions[0]; if (!c || !c.competitors) return;
    if (!c.status || !c.status.type || !c.status.type.completed) { all = false; return; }
    const A = c.competitors.find(x => x.homeAway === 'away'), H = c.competitors.find(x => x.homeAway === 'home'); if (!A || !H) return;
    const sa = parseFloat(A.score), sh = parseFloat(H.score); if (!isFinite(sa) || !isFinite(sh)) return;
    const a = abOf(lg, A.team.abbreviation), h = abOf(lg, H.team.abbreviation), dt = String(e.date || '').replace(/:\d\dZ$/, 'Z').replace(/(T\d\d:\d\d):\d\d/, '$1');
    SR.g[lg + ':' + a + '@' + h + ':' + dt] = { lg, a, h, sa, sh, st: Date.parse(e.date), neu: c.neutralSite ? 1 : 0, d: etDate(Date.parse(e.date)) };
  });
  if (all) SR.f[lg + '|' + d] = 1;
});
fs.writeFileSync(path.join(OUT, 'season_results.json'), JSON.stringify(SR));
// replay the core forecast day by day
const liveKey = {}; Object.values(graded).forEach(g => { liveKey[g.lg + '|' + g.a + '|' + g.h + '|' + g.d] = 1; });
let replayed = 0;
Object.keys(START).forEach(lg => {
  const L = Object.keys(SR.g).map(k => Object.assign({ gid: k }, SR.g[k])).filter(g => g.lg === lg).sort((x, y) => x.st - y.st);
  if (!L.length) return;
  const O = {}, D = {}, N = {}, done = []; let mu = 0, hfa = 0;
  const fit = (it, day) => {
    if (!done.length) return; const t0 = Date.parse(day + 'T12:00:00Z');
    let sp = 0, sw = 0; done.forEach(g => { const w = Math.pow(.985, (t0 - g.st) / 864e5); sp += w * (g.sa + g.sh); sw += 2 * w; }); mu = sp / sw;
    for (let k = 0; k < it; k++) {
      let hm = 0, hw = 0; done.forEach(g => { if (g.neu) return; const w = Math.pow(.985, (t0 - g.st) / 864e5); hm += w * ((g.sh - g.sa) - ((O[g.h] || 0) + (D[g.a] || 0) - (O[g.a] || 0) - (D[g.h] || 0))); hw += w; }); hfa = hw ? hm / hw : 0;
      const so = {}, sd = {}, sw2 = {};
      done.forEach(g => {
        const w = Math.pow(.985, (t0 - g.st) / 864e5), e = g.neu ? 0 : hfa / 2;
        so[g.a] = (so[g.a] || 0) + w * (g.sa - mu - (D[g.h] || 0) + e); so[g.h] = (so[g.h] || 0) + w * (g.sh - mu - (D[g.a] || 0) - e);
        sd[g.h] = (sd[g.h] || 0) + w * (g.sa - mu - (O[g.a] || 0) + e); sd[g.a] = (sd[g.a] || 0) + w * (g.sh - mu - (O[g.h] || 0) - e);
        sw2[g.a] = (sw2[g.a] || 0) + w; sw2[g.h] = (sw2[g.h] || 0) + w;
      });
      Object.keys(sw2).forEach(t => { O[t] = so[t] / (sw2[t] + SHRINK[lg]); D[t] = sd[t] / (sw2[t] + SHRINK[lg]); });
    }
  };
  let i = 0, first = true;
  while (i < L.length) {
    const day = L[i].d, today = []; while (i < L.length && L[i].d === day) today.push(L[i++]);
    fit(first ? 30 : 6, day); first = false;
    today.forEach(g => {
      if (graded[g.gid] || liveKey[lg + '|' + g.a + '|' + g.h + '|' + g.d]) return;
      if ((N[g.a] || 0) < 3 || (N[g.h] || 0) < 3) return;
      const e = g.neu ? 0 : hfa / 2;
      graded[g.gid] = { gid: g.gid, lg, a: g.a, h: g.h, pa: r2(mu + (O[g.a] || 0) + (D[g.h] || 0) - e), ph: r2(mu + (O[g.h] || 0) + (D[g.a] || 0) + e), sa: g.sa, sh: g.sh, st: g.st, d: g.d, r: 1 };
      replayed++;
    });
    today.forEach(g => { done.push(g); N[g.a] = (N[g.a] || 0) + 1; N[g.h] = (N[g.h] || 0) + 1; });
  }
});
log('season:', Object.keys(SR.g).length, 'finals on file (' + sFetched + ' scoreboards read),', replayed, 'replayed forecasts');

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
  lgOut[lg] = { alpha: ALPHAS[bi], fitted: n >= 40, n, live: L.filter(g => !g.r).length, maeRaw: r2(raw / (2 * n)), maeCorr: r2(err[bi] / (2 * n)), cap: CAP[lg] };
  Object.keys(st).forEach(t => {
    const o = corr(st[t].off), d = corr(st[t].def);
    const last = L.filter(g => g.a === t || g.h === t).slice(lg === 'ncaamb' ? -3 : -4).reverse().map(g => { const home = g.h === t; return { r: g.r || 0, d: g.d, opp: home ? g.a : g.h, home, pred: home ? g.ph : g.pa, act: home ? g.sh : g.sa, earned: home ? g.eh : g.ea, predA: home ? g.pa : g.ph, actA: home ? g.sa : g.sh, earnedA: home ? g.ea : g.eh, why: g.why || null }; });
    teams[lg + '|' + t] = { off: r2(o.v), def: r2(d.v), n: o.n, last };
  });
});
fs.writeFileSync(path.join(OUT, 'corrections.json'), JSON.stringify({ at: new Date().toISOString(), lg: lgOut, teams, games: G.filter(g => !g.r) }));
log('corrections:', Object.keys(graded).length, 'graded games (' + fetched + ' scoreboards read) ·', JSON.stringify(lgOut));
