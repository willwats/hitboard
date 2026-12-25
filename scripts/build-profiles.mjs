// Hitboard nightly team profiles. Runs on GitHub's servers (see .github/workflows/data.yml).
// For every team playing soon it builds the same matchup profile the app used to build on the phone: the season's
// results from ESPN plus the unit numbers from its last 10 box scores. One file per sport (mx_nfl.json, ...), so the app
// opens with every team ready instead of downloading hundreds of box scores. This mirrors the app's tmSched, mxBox
// (with the v327 free-throw and red-zone additions) and mxLoadTeam; keep them in step if those change.
import fs from 'node:fs';

const OUT = process.argv[2] || 'out';
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ESPN = { nfl: 'football/nfl', nba: 'basketball/nba', ncaafb: 'football/college-football', ncaamb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl' };
const AHEAD = { nfl: 8, ncaafb: 7, nba: 3, ncaamb: 3, nhl: 3 };          // days of upcoming games whose teams get profiles
const QS = { ncaafb: '&groups=80&limit=400', ncaamb: '&groups=50&limit=400', nfl: '&limit=100', nba: '&limit=100', nhl: '&limit=100' };
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/';

let calls = 0, fails = 0;
async function getJSON(u, tries = 3) {
  let last = '';
  for (let i = 0; i < tries; i++) {
    try { calls++; const r = await fetch(u, { headers: { accept: 'application/json' } }); if (r.ok) return await r.json(); last = 'HTTP ' + r.status; if (r.status === 404) break; }
    catch (e) { last = e.message; }
    await new Promise(res => setTimeout(res, 600 * (i + 1)));
  }
  if (fails++ < 12) log('failed', u, last);
  return null;
}
async function pool(items, n, fn) { let i = 0; const run = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }; await Promise.all(Array.from({ length: n }, run)); }
const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');

// ---- app helpers, same as index.html ----
const mxPair = v => { const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(String(v == null ? '' : v)); return m ? [+m[1], +m[2]] : null; };
const mxNum = v => { const n = parseFloat(String(v == null ? '' : v).replace('%', '')); return isNaN(n) ? null : n; };
const mxFind = (M, re, ex) => { for (const k of Object.keys(M)) { if (re.test(k) && !(ex && ex.test(k))) return M[k]; } return null; };
const usNum = v => { const m = String(v == null ? '' : v).match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const pairOf = v => { const m = String(v || '').match(/(\d+)\s*[-\/]\s*(\d+)/); return m ? [+m[1], +m[2]] : null; };
const usSide = m => { const ca = pairOf(m.completionAttempts), sk = pairOf(m.sacksYardsLost), td = pairOf(m.thirdDownEff);
  return { rush: usNum(m.rushingYards), ra: usNum(m.rushingAttempts), pass: usNum(m.netPassingYards), pa: ca ? ca[1] : null, sk: sk ? sk[0] : 0, t3m: td ? td[0] : null, t3a: td ? td[1] : null, to: usNum(m.turnovers) }; };

function mxBox(lg, j, id) {
  const bt = j && j.boxscore && j.boxscore.teams; if (!bt || bt.length !== 2) return null;
  let me = null, op = null; bt.forEach(x => { if (String(x.team && x.team.id) === String(id)) me = x; else op = x; }); if (!me || !op) return null;
  const mp = t => { const m = {}; (t.statistics || []).forEach(s => { m[s.name] = s.displayValue != null ? s.displayValue : s.value; }); return m; };
  const A = mp(me), B = mp(op);
  if (lg === 'nfl' || lg === 'ncaafb') {
    const o = usSide(A), d = usSide(B); if (o.rush == null || o.pass == null || d.rush == null || d.pass == null) return null;
    const ra = mxPair(mxFind(A, /redZone/i)), rb = mxPair(mxFind(B, /redZone/i));
    if (ra && rb && ra[1] >= ra[0] && rb[1] >= rb[0]) { o.rzm = ra[0]; o.rza = ra[1]; o.rzg = 1; d.rzm = rb[0]; d.rza = rb[1]; d.rzg = 1; }
    return { o, d };
  }
  if (lg === 'nba' || lg === 'ncaamb') {
    const sd = M => { const fg = mxPair(mxFind(M, /fieldGoalsMade-fieldGoalsAttempted/i, /three/i)), t3 = mxPair(mxFind(M, /threePointFieldGoalsMade-threePointFieldGoalsAttempted/i)), ft = mxPair(mxFind(M, /freeThrowsMade-freeThrowsAttempted/i));
      const orb = mxNum(mxFind(M, /^offensiveRebounds$/i)), drb = mxNum(mxFind(M, /^defensiveRebounds$/i)), to = mxNum(M.turnovers != null ? M.turnovers : M.totalTurnovers);
      if (!fg || !ft || orb == null || to == null) return null; return { fgm: fg[0], fga: fg[1], t3m: t3 ? t3[0] : 0, t3a: t3 ? t3[1] : 0, fta: ft[1], ftm: ft[0], orb, drb, to }; };
    const a = sd(A), b = sd(B); if (!a || !b) return null; return { o: a, d: b };
  }
  if (lg === 'nhl') {
    const sh = M => { const s = mxNum(M.shotsTotal != null ? M.shotsTotal : M.totalShots != null ? M.totalShots : M.shots != null ? M.shots : M.shotsOnGoal), pg = mxNum(M.powerPlayGoals), po = mxNum(M.powerPlayOpportunities); if (s == null) return null; return { sh: s, ppg: pg || 0, ppo: po || 0 }; };
    const x = sh(A), y = sh(B); if (!x || !y) return null; return { o: x, d: y };
  }
  return null;
}


// ---- v336: player roles (minutes, usage rate, ice time) from the same box scores ----
const PL = {}, PLLAB = {};
const plTime = v => { if (v == null) return null; const t = String(v).trim(); const m = /^(\d+):(\d{1,2})$/.exec(t); if (m) return +m[1] + (+m[2]) / 60; const n = parseFloat(t); return isNaN(n) ? null : n; };
const plPair = v => { const m = /^\s*(\d+)\s*-\s*(\d+)/.exec(String(v == null ? '' : v)); return m ? [+m[1], +m[2]] : null; };
function plBox(lg, j, id) {
  const bp = j && j.boxscore && j.boxscore.players; if (!bp) return;
  const tm = bp.find(x => String(x.team && x.team.id) === String(id)); if (!tm) return;
  const hoops = lg === 'nba' || lg === 'ncaamb';
  const T = PL[lg][id] || (PL[lg][id] = { id: String(id), ab: (tm.team && tm.team.abbreviation) || '', nm: (tm.team && tm.team.displayName) || '', n: 0, p: {} });
  T.n++;
  const rows = [];
  (tm.statistics || []).forEach(cat => {
    const K = (cat.keys || []).map(String), L = (cat.labels || []).map(String);
    if (!PLLAB[lg]) PLLAB[lg] = []; if (PLLAB[lg].length < 4) PLLAB[lg].push({ name: cat.name || '', keys: K, labels: L });
    const col = (keyRe, labRe) => { let i = K.findIndex(k => keyRe.test(k)); if (i < 0) i = L.findIndex(l => labRe.test(l)); return i; };
    const c = hoops ? { min: col(/^minutes$/i, /^MIN$/), pts: col(/^points$/i, /^PTS$/), fg: col(/^fieldGoalsMade-fieldGoalsAttempted$/i, /^FG$/), ft: col(/^freeThrowsMade-freeThrowsAttempted$/i, /^FT$/), to: col(/^turnovers$/i, /^TO$/), reb: col(/^rebounds$/i, /^REB$/), ast: col(/^assists$/i, /^AST$/), t3: col(/^threePointFieldGoalsMade-threePointFieldGoalsAttempted$/i, /^3PT$/) }
      : { toi: col(/^timeOnIce$/i, /^TOI$/), pp: col(/^powerPlayTimeOnIce$/i, /^PPTOI$/), g: col(/^goals$/i, /^G$/), a: col(/^assists$/i, /^A$/), s: col(/^shotsTotal$|^shots$|^shotsOnGoal$/i, /^SOG$|^S$/) };
    (cat.athletes || []).forEach(a => {
      if (!a.athlete || a.didNotPlay) return; const st = a.stats || []; if (!st.length) return;
      const nm = a.athlete.displayName; if (!nm) return; const pos = (a.athlete.position && a.athlete.position.abbreviation) || '';
      const num = i => { if (i < 0) return null; const v = parseFloat(st[i]); return isNaN(v) ? null : v; };
      if (hoops) {
        const mn = plTime(c.min >= 0 ? st[c.min] : null); if (!(mn > 0)) return;
        const fg = c.fg >= 0 ? plPair(st[c.fg]) : null, ft = c.ft >= 0 ? plPair(st[c.ft]) : null, t3 = c.t3 >= 0 ? plPair(st[c.t3]) : null;
        rows.push({ nm, pos, mn, fga: fg ? fg[1] : 0, fta: ft ? ft[1] : 0, to: num(c.to) || 0, pts: num(c.pts) || 0, reb: num(c.reb) || 0, ast: num(c.ast) || 0, tpm: t3 ? t3[0] : 0 });
      } else {
        if (/^G$/i.test(pos) || cat.name === 'goalies') return;
        const toi = plTime(c.toi >= 0 ? st[c.toi] : null); if (!(toi > 0)) return;
        rows.push({ nm, pos, toi, pp: plTime(c.pp >= 0 ? st[c.pp] : null) || 0, g: num(c.g) || 0, a: num(c.a) || 0, s: num(c.s) || 0 });
      }
    });
  });
  if (!rows.length) return;
  if (hoops) {
    const tMin = rows.reduce((z, r) => z + r.mn, 0), tPoss = rows.reduce((z, r) => z + r.fga + .44 * r.fta + r.to, 0);
    rows.forEach(r => { const x = T.p[r.nm] || (T.p[r.nm] = { pos: r.pos, g: 0, mn: 0, pu: 0, tp: 0, tm: 0, pts: 0, reb: 0, ast: 0, tpm: 0 });
      (x.rc = x.rc || []).push([r.mn, r.fga + .44 * r.fta + r.to, tPoss, tMin]); // 2.40: game by game, for the last-3 trend
      x.g++; x.mn += r.mn; x.pu += r.fga + .44 * r.fta + r.to; x.tp += tPoss; x.tm += tMin; x.pts += r.pts; x.reb += r.reb; x.ast += r.ast; x.tpm += r.tpm; });
  } else {
    rows.forEach(r => { const x = T.p[r.nm] || (T.p[r.nm] = { pos: r.pos, g: 0, toi: 0, pp: 0, gl: 0, as: 0, sog: 0 });
      (x.rc = x.rc || []).push(r.toi);
      x.g++; x.toi += r.toi; x.pp += r.pp; x.gl += r.g; x.as += r.a; x.sog += r.s; });
  }
}
function plOut(lg) {
  const src = PL[lg]; if (!src || !Object.keys(src).length) return null;
  const r1 = v => Math.round(v * 10) / 10, out = {};
  const l3 = x => { const L = (x.rc || []).slice(-3); if (L.length < 3) return {}; if (lg === 'nhl') return { t3: r1(L.reduce((a, v) => a + v, 0) / 3) };
    const s = i => L.reduce((a, v) => a + v[i], 0); return { m3: r1(s(0) / 3), u3: s(0) > 0 && s(2) > 0 ? r1(100 * s(1) * (s(3) / 5) / (s(0) * s(2))) : null }; };
  Object.values(src).forEach(T => {
    const p = {};
    Object.entries(T.p).forEach(([nm, x]) => {
      if (lg === 'nhl') p[nm] = { pos: x.pos, g: x.g, toi: r1(x.toi / x.g), pp: r1(x.pp / x.g), gl: Math.round(x.gl / x.g * 100) / 100, as: Math.round(x.as / x.g * 100) / 100, sog: r1(x.sog / x.g), ...l3(x) };
      else p[nm] = { pos: x.pos, g: x.g, mn: r1(x.mn / x.g), usg: x.mn > 0 && x.tp > 0 ? r1(100 * x.pu * (x.tm / 5) / (x.mn * x.tp)) : null, pts: r1(x.pts / x.g), reb: r1(x.reb / x.g), ast: r1(x.ast / x.g), tpm: r1(x.tpm / x.g), ...l3(x) };
    });
    out[T.ab || T.id] = { id: T.id, nm: T.nm, n: T.n, p };
  });
  return { at: new Date().toISOString(), lg, lab: PLLAB[lg] || [], t: out };
}

async function tmSched(lg, id) {
  const base = `${SITE}${ESPN[lg]}/teams/${id}/schedule`, d = new Date(), yr = (lg === 'nba' || lg === 'nhl' || lg === 'ncaamb') ? (d.getUTCMonth() >= 7 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()) : (d.getUTCMonth() < 2 ? d.getUTCFullYear() - 1 : d.getUTCFullYear()); // basketball and hockey seasons are named for the year they end
  const js = await Promise.all([getJSON(base), getJSON(base + '?seasontype=2'), getJSON(base + '?season=' + yr)]);
  const ev = {}, sc = c => { let s = c && c.score; if (s == null) return null; if (typeof s === 'object') s = s.value != null ? s.value : s.displayValue; s = parseFloat(s); return isNaN(s) ? null : s; };
  js.filter(Boolean).forEach(j => (j.events || []).forEach(e => {
    const c = (e.competitions || [])[0] || {}, st = (c.status && c.status.type) || (e.status && e.status.type) || {};
    const done = st.completed === true || st.state === 'post'; if (!e.id || ev[e.id]) return;
    let me = null, op = null; (c.competitors || []).forEach(x => { if (String(x.team && x.team.id) === String(id)) me = x; else op = x; });
    if (!me || !op) return; const pf = sc(me), pa = sc(op); if (pf == null || pa == null) return;
    if (!done && !(pf + pa > 0 && Date.parse(e.date) < Date.now() - 4 * 36e5)) return;
    ev[e.id] = { id: e.id, date: e.date, home: me.homeAway === 'home', pf, pa, opp: op.team || {} };
  }));
  return Object.values(ev).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

const boxCache = new Map();
function summary(lg, eid) {
  const k = lg + '|' + eid; if (!boxCache.has(k)) boxCache.set(k, getJSON(`${SITE}${ESPN[lg]}/summary?event=${encodeURIComponent(eid)}`)); return boxCache.get(k);
}

async function profile(lg, id) {
  const v = await tmSched(lg, id); if (!v.length) return null;
  const oid = e => (e.opp && e.opp.id != null ? String(e.opp.id) : '');
  const P = { v: 2, t: Date.now(), lg, id: String(id), G: v.length, pf: 0, pa: 0, n: 0, s: {}, sch: v.map(e => [oid(e), e.pf, e.pa, e.home ? 1 : 0]), gm: [],
    dates: v.map(e => [Date.parse(e.date) || 0, e.home ? 1 : 0]).filter(x => x[0] > 0), dl: 1, f327: 1, pre: 1 };
  v.forEach(e => { P.pf += e.pf; P.pa += e.pa; }); if (P.G) { P.pf /= P.G; P.pa /= P.G; }
  for (const e of v.slice(-10)) { const j = await summary(lg, e.id); let b = null; try { b = mxBox(lg, j, id); } catch (x) { } if (b) P.gm.push({ op: oid(e), pf: e.pf, pa: e.pa, o: b.o, d: b.d }); if (PL[lg]) { try { plBox(lg, j, id); } catch (x) { } } }
  const s = P.s, add = (k, x) => { s[k] = (s[k] || 0) + (x || 0); };
  P.gm.forEach(b => { P.n++; add('pf', b.pf); add('pa', b.pa); Object.keys(b.o).forEach(k => add('o_' + k, b.o[k])); Object.keys(b.d).forEach(k => add('d_' + k, b.d[k])); });
  return P.n ? P : null;
}

async function league(lg) {
  const ids = new Set(), t0 = Date.now() - 6 * 36e5;   // US Eastern "today" onward, one day per request
  for (let i = 0; i <= AHEAD[lg]; i++) {
    const sb = await getJSON(`${SITE}${ESPN[lg]}/scoreboard?dates=${ymd(new Date(t0 + i * 864e5))}${QS[lg]}`);
    ((sb && sb.events) || []).forEach(e => {
      const c = (e.competitions || [])[0] || {}, st = (c.status && c.status.type) || {};
      if (st.completed === true || st.state === 'post') return;
      (c.competitors || []).forEach(x => { if (x.team && x.team.id) ids.add(String(x.team.id)); });
    });
  }
  if (!ids.size) { log(lg + ': no upcoming games'); return null; }
  const out = {}; const list = [...ids];
  await pool(list, 6, async id => { try { const P = await profile(lg, id); if (P) out[id] = P; } catch (e) { log(lg, id, e.message); } });
  log(lg + ':', Object.keys(out).length, 'of', list.length, 'teams');
  return Object.keys(out).length ? { at: new Date().toISOString(), lg, p: out } : null;
}

const t0 = Date.now();
for (const lg of Object.keys(ESPN)) {
  if (lg === 'nba' || lg === 'ncaamb' || lg === 'nhl') PL[lg] = {};
  try { const v = await league(lg); if (v) { fs.writeFileSync(`${OUT}/mx_${lg}.json`, JSON.stringify(v)); log(lg + ': wrote', Math.round(fs.statSync(`${OUT}/mx_${lg}.json`).size / 1024), 'KB'); } }
  catch (e) { log(lg + ': skipped -', e.message); }
  try { const q = plOut(lg); if (q) { fs.writeFileSync(`${OUT}/pl_${lg}.json`, JSON.stringify(q)); log(lg + ': players wrote', Object.keys(q.t).length, 'teams', Math.round(fs.statSync(`${OUT}/pl_${lg}.json`).size / 1024), 'KB'); } } catch (e) { log(lg + ': players skipped -', e.message); }
}
log('done in', Math.round((Date.now() - t0) / 1000), 's,', calls, 'requests');
