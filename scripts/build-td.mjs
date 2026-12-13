// Hitboard touchdown usage (NFL). Runs on GitHub's servers from .github/workflows/data.yml, never on the phone.
// From the free nflverse play-by-play it measures who gets the ball where touchdowns are scored, and which teams give the
// ball away or score on defense and returns. The app turns this into its Anytime TD groups (players and defenses).
//
//   usage: node scripts/build-td.mjs <out-dir>
//   writes <out-dir>/td_nfl.json
//     lg:      league rates per team-game (offensive TDs, points, giveaways, takeaways, non-offensive TDs)
//     teams:   per team: games, offensive TDs, red-zone chances, rushing / receiving TDs allowed, giveaways, takeaways,
//              defensive and return TDs scored
//     players: per team and player (key "TEAM|initial.surname"): name as nflverse writes it, games, red-zone carries and
//              targets (inside the 20), touches and targets inside the 10, rushing and receiving TDs, carries and targets,
//              the same for the team's last 4 games, and the team totals they are a share of
import fs from 'node:fs';
import zlib from 'node:zlib';

const OUT = process.argv[2] || 'out';
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const AB = { LA: 'LAR', WAS: 'WSH' };
const ab = t => AB[t] || t;
const r3 = v => Math.round(v * 1000) / 1000;

function parseCSV(text, want) {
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
// "J.Gibbs" -> "j.gibbs", "A.St. Brown" -> "a.stbrown", "Ja.Chase" -> "j.chase" (the app builds the same key from full names)
export function nvKey(n) {
  n = String(n || '').trim(); const i = n.indexOf('.'); if (i < 1) return null;
  const first = n.slice(0, i).toLowerCase().replace(/[^a-z]/g, ''), last = n.slice(i + 1).toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z]/g, '');
  return first && last ? first[0] + '.' + last : null;
}

export function buildTd(text) {
  const want = ['game_id', 'season_type', 'week', 'home_team', 'away_team', 'home_score', 'away_score', 'posteam', 'defteam', 'play_type', 'yardline_100',
    'rusher_player_name', 'receiver_player_name', 'rush_attempt', 'pass_attempt', 'two_point_attempt', 'touchdown', 'td_team', 'td_player_name',
    'rush_touchdown', 'pass_touchdown', 'return_touchdown', 'interception', 'fumble_lost'];
  const rows = parseCSV(text, want);
  const num = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const games = {}, T = {}, P = {};
  const team = t => T[t] || (T[t] = { g: {}, otd: 0, pts: 0, rz: 0, i10: 0, rTdA: 0, cTdA: 0, give: 0, take: 0, nonOff: 0 });
  rows.forEach(r => {
    if (r.season_type && r.season_type !== 'REG' && r.season_type !== 'POST') return;
    const gid = r.game_id, a = ab(r.away_team), h = ab(r.home_team);
    if (!games[gid]) { games[gid] = { week: +r.week, a, h }; team(a).g[gid] = +r.week; team(h).g[gid] = +r.week; team(a).pts += num(r.away_score); team(h).pts += num(r.home_score); }
    const o = r.posteam ? ab(r.posteam) : null, d = r.defteam ? ab(r.defteam) : null;
    const yl = parseFloat(r.yardline_100), two = num(r.two_point_attempt);
    if (o && d && !two && (r.play_type === 'run' || r.play_type === 'pass')) {
      const who = r.play_type === 'run' ? r.rusher_player_name : r.receiver_player_name;
      const k = nvKey(who);
      if (k && (num(r.rush_attempt) || num(r.pass_attempt))) {
        const p = P[o + '|' + k] || (P[o + '|' + k] = { n: who, t: o, g: {}, car: 0, tgt: 0, rz: 0, i10: 0, td: 0, w: {} });
        p.g[gid] = +r.week;
        if (r.play_type === 'run') p.car++; else p.tgt++;
        const wk = p.w[gid] || (p.w[gid] = { rz: 0, i10: 0, td: 0 });
        if (isFinite(yl) && yl <= 20) { p.rz++; wk.rz++; team(o).rz++; }
        if (isFinite(yl) && yl <= 10) { p.i10++; wk.i10++; team(o).i10++; }
      }
    }
    // touchdowns: who scored them, and the ones that came without an offensive drive
    if (num(r.touchdown) && r.td_team) {
      const tt = ab(r.td_team);
      const nonOff = num(r.return_touchdown) || (o && tt !== o);
      if (nonOff) team(tt).nonOff++;
      else if (!two) {
        team(tt).otd++;
        const opp = tt === games[gid].a ? games[gid].h : games[gid].a;
        if (num(r.rush_touchdown)) team(opp).rTdA++; else if (num(r.pass_touchdown)) team(opp).cTdA++;
        const k = nvKey(r.td_player_name);
        if (k) { const p = P[tt + '|' + k]; if (p) { p.td++; const wk = p.w[gid] || (p.w[gid] = { rz: 0, i10: 0, td: 0 }); wk.td++; } }
      }
    }
    if (o && d && (num(r.interception) || num(r.fumble_lost))) { team(o).give++; team(d).take++; }
  });
  // league and team rates
  const teams = {}, lg = { n: 0, otd: 0, pts: 0, give: 0, take: 0, nonOff: 0, rTdA: 0, cTdA: 0 };
  Object.keys(T).forEach(t => {
    const x = T[t], gN = Object.keys(x.g).length; if (!gN) return;
    lg.n += gN; lg.otd += x.otd; lg.pts += x.pts; lg.give += x.give; lg.take += x.take; lg.nonOff += x.nonOff; lg.rTdA += x.rTdA; lg.cTdA += x.cTdA;
    const last4 = Object.keys(x.g).sort((a, b) => x.g[b] - x.g[a]).slice(0, 4);
    teams[t] = { g: gN, otd: x.otd, pts: x.pts, rz: x.rz, i10: x.i10, rTdA: x.rTdA, cTdA: x.cTdA, give: x.give, take: x.take, nonOff: x.nonOff, last4 };
  });
  const L = { otdPg: r3(lg.otd / lg.n), ptsPg: r3(lg.pts / lg.n), givePg: r3(lg.give / lg.n), takePg: r3(lg.take / lg.n), nonOffPg: r3(lg.nonOff / lg.n), rTdAPg: r3(lg.rTdA / lg.n), cTdAPg: r3(lg.cTdA / lg.n), otdPerPt: r3(lg.otd / lg.pts) };
  // players with a share of their team's scoring chances, season and last 4 team games
  const players = {};
  Object.keys(P).forEach(k => {
    const p = P[k], tm = teams[p.t]; if (!tm) return;
    const last4 = {}; tm.last4.forEach(g => { last4[g] = 1; });
    let rz4 = 0, i104 = 0, td4 = 0, g4 = 0;
    Object.keys(p.w).forEach(g => { if (last4[g]) { rz4 += p.w[g].rz; i104 += p.w[g].i10; td4 += p.w[g].td; } });
    Object.keys(p.g).forEach(g => { if (last4[g]) g4++; });
    if (p.rz + p.td < 2) return;
    players[k] = { n: p.n, t: p.t, g: Object.keys(p.g).length, car: p.car, tgt: p.tgt, rz: p.rz, i10: p.i10, td: p.td, g4, rz4, i104, td4 };
  });
  // team red-zone chances in the last 4 games (denominator for the recent share)
  Object.keys(teams).forEach(t => {
    const L4 = {}; teams[t].last4.forEach(g => { L4[g] = 1; });
    let rz4 = 0, i104 = 0, td4 = 0;
    Object.keys(P).forEach(k => { const p = P[k]; if (p.t !== t) return; Object.keys(p.w).forEach(g => { if (L4[g]) { rz4 += p.w[g].rz; i104 += p.w[g].i10; td4 += p.w[g].td; } }); });
    Object.assign(teams[t], { rz4, i104, td4 }); delete teams[t].last4;
  });
  return { lg: L, teams, players };
}

async function main() {
  const now = new Date(), season = now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const url = `https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${season}.csv.gz`;
  log('td: reading', url);
  const r = await fetch(url, { headers: { 'user-agent': 'hitboard-data' }, redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8');
  const out = buildTd(text);
  out.at = now.toISOString(); out.season = season;
  fs.writeFileSync(OUT + '/td_nfl.json', JSON.stringify(out));
  log('td:', Object.keys(out.teams).length, 'teams,', Object.keys(out.players).length, 'players · league', JSON.stringify(out.lg));
}
if (process.argv[1] && process.argv[1].endsWith('build-td.mjs')) main().catch(e => { console.error(e); process.exit(1); });
