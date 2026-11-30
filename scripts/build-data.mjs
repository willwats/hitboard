// Hitboard nightly data job. Runs on GitHub's servers (see .github/workflows/data.yml), never on the phone.
// It downloads the big public data sets, boils each down to one small team-ratings file, and the workflow saves those
// files to the repo's "data" branch. The app reads them from there (a few KB each) and keeps a copy on the phone.
//   nfl.json  - NFL EPA per play and success rate (offense and defense, run and pass), adjusted for opponents
//   cfb.json  - college football EPA per play (PPA) and success rate, adjusted for opponents (needs the CFBD_KEY secret)
//   nhl.json  - NHL team shot-attempt share, 5-on-5 shooting and save rates, special teams, and goalie saves above average
// Each part is independent: if one source fails, the others still publish and the old file for that part stays.
import fs from 'node:fs';
import zlib from 'node:zlib';

const OUT = process.argv[2] || 'out';
fs.mkdirSync(OUT, { recursive: true });
const now = new Date();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const r3 = v => Math.round(v * 1000) / 1000;

// ---------- small CSV reader (handles quoted fields) ----------
export function parseCSV(text, want) {
  const rows = [];
  let i = 0, field = '', row = [], q = false, header = null, idx = null;
  const push = () => {
    if (!header) { header = row; idx = want.map(k => header.indexOf(k)); }
    else if (row.length > 1) { const o = {}; want.forEach((k, j) => { o[k] = idx[j] >= 0 ? row[idx[j]] : undefined; }); rows.push(o); }
    row = [];
  };
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; push(); }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); push(); }
  return rows;
}

// ---------- opponent adjustment (per play, iterated) ----------
// games: [{t, op, oPlays, oSum, dPlays, dSum}] with sums of a per-play value. Returns per-team adjusted offense and
// defense relative to the league average (offense: higher is better; defense: lower allowed is better).
export function adjust(games, iters = 8) {
  let tp = 0, ts = 0; games.forEach(g => { tp += g.oPlays; ts += g.oSum; });
  const L = tp ? ts / tp : 0, T = {};
  games.forEach(g => {
    const x = T[g.t] || (T[g.t] = { op: 0, os: 0, dp: 0, ds: 0, g: 0, opp: [] });
    x.op += g.oPlays; x.os += g.oSum; x.dp += g.dPlays; x.ds += g.dSum; x.g++; x.opp.push([g.op, g.oPlays, g.dPlays]);
  });
  const ks = Object.keys(T); let O = {}, D = {};
  ks.forEach(k => { O[k] = T[k].op ? T[k].os / T[k].op - L : 0; D[k] = T[k].dp ? T[k].ds / T[k].dp - L : 0; });
  for (let it = 0; it < iters; it++) {
    const O2 = {}, D2 = {};
    ks.forEach(k => {
      const x = T[k]; let od = 0, ow = 0, dd = 0, dw = 0;
      x.opp.forEach(([op, p1, p2]) => { if (D[op] != null) { od += D[op] * p1; ow += p1; } if (O[op] != null) { dd += O[op] * p2; dw += p2; } });
      O2[k] = (x.op ? x.os / x.op - L : 0) - (ow ? od / ow : 0);
      D2[k] = (x.dp ? x.ds / x.dp - L : 0) - (dw ? dd / dw : 0);
    });
    O = O2; D = D2;
  }
  const out = {}; ks.forEach(k => { out[k] = { o: O[k], d: D[k], op: T[k].op, dp: T[k].dp, g: T[k].g }; });
  return { L, T: out };
}

async function getBuf(url, headers = {}) {
  const r = await fetch(url, { headers: { 'user-agent': 'hitboard-data', ...headers }, redirect: 'follow' });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function getJSON(url, headers = {}) { return JSON.parse((await getBuf(url, headers)).toString('utf8')); }

// ---------- NFL: EPA from the free nflverse play-by-play ----------
const NFL_AB = { LA: 'LAR', WAS: 'WSH' };
async function nfl() {
  const season = now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  let text = null;
  for (const u of [`https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${season}.csv.gz`,
                   `https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${season}.csv`]) {
    try { const b = await getBuf(u); text = u.endsWith('.gz') ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'); log('nfl: got', u, b.length, 'bytes'); break; }
    catch (e) { log('nfl:', e.message); }
  }
  if (!text) throw new Error('no play-by-play file');
  const rows = parseCSV(text, ['game_id', 'season_type', 'posteam', 'defteam', 'play_type', 'epa', 'success', 'wp', 'week']);
  text = null;
  const G = {}; // game|team -> sums
  const add = (key, t, op, kind, epa, suc) => {
    const x = G[key] || (G[key] = { t, op, n: 0, e: 0, s: 0, pn: 0, pe: 0, rn: 0, re: 0 });
    x.n++; x.e += epa; x.s += suc;
    if (kind === 'pass') { x.pn++; x.pe += epa; } else { x.rn++; x.re += epa; }
  };
  let used = 0;
  rows.forEach(r => {
    if (r.play_type !== 'pass' && r.play_type !== 'run') return;
    if (r.season_type && r.season_type !== 'REG' && r.season_type !== 'POST') return;
    const epa = parseFloat(r.epa), wp = parseFloat(r.wp), suc = parseFloat(r.success);
    if (!isFinite(epa) || !r.posteam || !r.defteam) return;
    if (isFinite(wp) && (wp < .05 || wp > .95)) return; // garbage time left out
    const o = NFL_AB[r.posteam] || r.posteam, d = NFL_AB[r.defteam] || r.defteam;
    add(r.game_id + '|' + o, o, d, r.play_type, epa, isFinite(suc) ? suc : (epa > 0 ? 1 : 0)); used++;
  });
  log('nfl: plays used', used);
  // one row per team-game with its offense and the defense it faced
  const games = []; const keys = Object.keys(G);
  keys.forEach(k => {
    const x = G[k], gid = k.split('|')[0], d = G[gid + '|' + x.op];
    games.push({ t: x.t, op: x.op, oPlays: x.n, oSum: x.e, dPlays: d ? d.n : 0, dSum: d ? d.e : 0, x, d });
  });
  const A = adjust(games);
  const sr = {}, part = {};
  games.forEach(g => {
    const s = sr[g.t] || (sr[g.t] = { os: 0, on: 0, ds: 0, dn: 0, pn: 0, pe: 0, rn: 0, re: 0, dpn: 0, dpe: 0, drn: 0, dre: 0 });
    s.os += g.x.s; s.on += g.x.n; s.pn += g.x.pn; s.pe += g.x.pe; s.rn += g.x.rn; s.re += g.x.re;
    if (g.d) { s.ds += g.d.s; s.dn += g.d.n; s.dpn += g.d.pn; s.dpe += g.d.pe; s.drn += g.d.rn; s.dre += g.d.re; }
  });
  const teams = {};
  Object.keys(A.T).forEach(t => {
    const a = A.T[t], s = sr[t];
    teams[t] = { g: a.g, op: a.op, dp: a.dp, oEpa: r3(a.o), dEpa: r3(a.d), oSr: r3(s.os / s.on), dSr: r3(s.dn ? s.ds / s.dn : 0),
      oPass: r3(s.pn ? s.pe / s.pn : 0), oRush: r3(s.rn ? s.re / s.rn : 0), dPass: r3(s.dpn ? s.dpe / s.dpn : 0), dRush: r3(s.drn ? s.dre / s.drn : 0) };
  });
  return { at: now.toISOString(), season, plays: used, lgEpa: r3(A.L), teams };
}

// ---------- college football: PPA (EPA) per play from CollegeFootballData ----------
async function cfb() {
  const key = process.env.CFBD_KEY; if (!key) throw new Error('no CFBD_KEY secret set, skipped');
  const H = { Authorization: 'Bearer ' + key, accept: 'application/json' };
  const year = now.getUTCMonth() >= 1 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const rows = await getJSON(`https://api.collegefootballdata.com/stats/game/advanced?year=${year}&excludeGarbageTime=true`, H);
  log('cfb: team-games', rows.length);
  const games = rows.filter(r => r.offense && r.defense && r.team && r.opponent).map(r => ({
    t: r.team, op: r.opponent, oPlays: +r.offense.plays || 0, oSum: (+r.offense.ppa || 0) * (+r.offense.plays || 0),
    dPlays: +r.defense.plays || 0, dSum: (+r.defense.ppa || 0) * (+r.defense.plays || 0),
    oSr: +r.offense.successRate || 0, dSr: +r.defense.successRate || 0
  })).filter(g => g.oPlays > 0 && g.dPlays > 0);
  const A = adjust(games), sr = {};
  games.forEach(g => { const s = sr[g.t] || (sr[g.t] = { o: 0, on: 0, d: 0, dn: 0 }); s.o += g.oSr * g.oPlays; s.on += g.oPlays; s.d += g.dSr * g.dPlays; s.dn += g.dPlays; });
  const teams = {};
  Object.keys(A.T).forEach(t => { const a = A.T[t], s = sr[t]; teams[t] = { g: a.g, op: a.op, dp: a.dp, oEpa: r3(a.o), dEpa: r3(a.d), oSr: r3(s.o / s.on), dSr: r3(s.d / s.dn) }; });
  return { at: now.toISOString(), season: year, lgEpa: r3(A.L), teams };
}

// ---------- NHL: the league's own stats API ----------
async function nhl() {
  const y = now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1, sid = `${y}${y + 1}`;
  const q = encodeURIComponent(`seasonId=${sid} and gameTypeId=2`);
  const base = 'https://api.nhle.com/stats/rest/en/';
  const teams = {};
  const sum = await getJSON(`${base}team/summary?limit=-1&cayenneExp=${q}`);
  (sum.data || []).forEach(t => {
    teams[t.teamFullName] = { id: t.teamId, gp: t.gamesPlayed, gf: r3(t.goalsForPerGame), ga: r3(t.goalsAgainstPerGame), sf: r3(t.shotsForPerGame), sa: r3(t.shotsAgainstPerGame), pp: r3(t.powerPlayPct), pk: r3(t.penaltyKillPct) };
  });
  try {
    const pc = await getJSON(`${base}team/percentages?limit=-1&cayenneExp=${q}`);
    (pc.data || []).forEach(t => { const x = teams[t.teamFullName]; if (!x) return; x.cf = t.satPct != null ? r3(t.satPct) : null; x.ff = t.usatPct != null ? r3(t.usatPct) : null; x.sh5 = t.shootingPct5v5 != null ? r3(t.shootingPct5v5) : null; x.sv5 = t.savePct5v5 != null ? r3(t.savePct5v5) : null; });
  } catch (e) { log('nhl percentages:', e.message); }
  const goalies = {};
  try {
    const gs = await getJSON(`${base}goalie/summary?limit=-1&cayenneExp=${q}`);
    const rows = (gs.data || []).filter(g => g.shotsAgainst > 0);
    let sa = 0, ga = 0; rows.forEach(g => { sa += g.shotsAgainst; ga += g.goalsAgainst; });
    const lsv = sa ? 1 - ga / sa : .9;
    rows.forEach(g => { goalies[g.goalieFullName] = { t: g.teamAbbrevs, gs: g.gamesStarted, sa: g.shotsAgainst, sv: r3(g.savePct), gsaa: Math.round(((g.shotsAgainst - g.goalsAgainst) - g.shotsAgainst * lsv) * 10) / 10 }; });
  } catch (e) { log('nhl goalies:', e.message); }
  return { at: now.toISOString(), season: sid, teams, goalies };
}

const parts = { nfl, cfb, nhl };
let ok = 0;
for (const [name, fn] of Object.entries(parts)) {
  try {
    const v = await fn();
    const n = Object.keys(v.teams || {}).length; if (!n) throw new Error('no teams');
    fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify(v));
    log(name + ': wrote', n, 'teams'); ok++;
  } catch (e) { log(name + ': skipped -', e.message); }
}
log('done,', ok, 'of', Object.keys(parts).length, 'files');
