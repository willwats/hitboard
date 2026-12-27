// Hitboard: what each team gives up to each position, and each player's recent work (2.58). Runs on GitHub before capture-preds.mjs.
// Shown on prop cards only; it does not change a projection or a chance (position splits did not improve them when tested, see 2.43).
//
//   usage: node scripts/build-matchups.mjs <out-dir>
//   writes <out-dir>/matchups.json { at,
//     nfl: { teams: { KC: { g, WR: { rec: [a game, rank], recp, tgt, td }, TE, RB: { rush, car, ... }, QB: { pass, rush } } }, n, pl: { "SF|george kittle": { tgt: [last 3, newest first], tgtA, car, carA } } },
//     nba: { teams: { GS: { g, G: { pts, reb, ast, tpm }, F, C } }, n },
//     nhl: { teams: { NYR: { g, F: { sog, gl, as, pt }, D, off: { sog } } }, n, gk: { NYR: [[name, starts, save %]] } } }
//   Rank 1 = gives up the most. Sources: nflverse and sportsdataverse files on GitHub (this season's box scores, updated overnight).
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'out', log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const key = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const num = v => { const n = +v; return isFinite(n) ? n : 0; }, r1 = (v, d = 10) => Math.round(v * d) / d;
async function csv(url, cols) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url);
  const s = await r.text(), rows = []; let row = [], c = '', q = false;
  for (let i = 0; i < s.length; i++) { const x = s[i];
    if (q) { if (x === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; }
    else if (x === '"') q = true; else if (x === ',') { row.push(c); c = ''; } else if (x === '\n') { row.push(c.replace(/\r$/, '')); rows.push(row); row = []; c = ''; } else c += x; }
  if (c || row.length) { row.push(c); rows.push(row); }
  const h = rows.shift(), ix = {}; cols.forEach(k => { ix[k] = h.indexOf(k); if (ix[k] < 0) throw new Error('no column ' + k); });
  return rows.filter(x => x.length === h.length).map(x => Object.fromEntries(cols.map(k => [k, x[ix[k]]])));
}
// totals each team allowed to a position group, per game, with ranks
function table(rows, team, game, pos, stats) {
  const T = {};
  rows.forEach(r => { const t = team(r), p = pos(r); if (!t) return; const o = T[t] = T[t] || { games: new Set(), P: {} }; o.games.add(game(r)); if (!p) return;
    const P = o.P[p] = o.P[p] || {}; Object.keys(stats).forEach(k => { P[k] = (P[k] || 0) + stats[k](r); }); });
  const out = {}, ts = Object.keys(T); ts.forEach(t => { out[t] = { g: T[t].games.size }; });
  const PS = new Set(ts.flatMap(t => Object.keys(T[t].P)));
  PS.forEach(p => Object.keys(stats).forEach(k => {
    const L = ts.map(t => [t, ((T[t].P[p] || {})[k] || 0) / T[t].games.size]).sort((a, b) => b[1] - a[1]); if (!L.some(x => x[1] > 0)) return;
    L.forEach(([t, v], i) => { (out[t][p] = out[t][p] || {})[k] = [r1(v, v < 10 ? 100 : 10), i + 1]; }); }));
  return out;
}
const now = new Date(), y = now.getUTCFullYear(), nflY = now.getUTCMonth() >= 7 ? y : y - 1, winY = now.getUTCMonth() >= 7 ? y + 1 : y;
const out = { at: now.toISOString() };
try {
  const R = (await csv(`https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${nflY}.csv`, ['player_display_name', 'position', 'team', 'opponent_team', 'week', 'season_type', 'targets', 'receptions', 'receiving_yards', 'receiving_tds', 'carries', 'rushing_yards', 'rushing_tds', 'passing_yards'])).filter(r => r.opponent_team);
  const pos = r => r.position === 'FB' ? 'RB' : /^(QB|RB|WR|TE)$/.test(r.position) ? r.position : null;
  const teams = table(R, r => r.opponent_team, r => r.week + r.season_type, pos, { rec: r => num(r.receiving_yards), recp: r => num(r.receptions), tgt: r => num(r.targets), rush: r => num(r.rushing_yards), car: r => num(r.carries), pass: r => num(r.passing_yards), td: r => num(r.receiving_tds) + num(r.rushing_tds) });
  const pl = {}, by = {}; R.forEach(r => { if (pos(r)) (by[r.team + '|' + key(r.player_display_name)] = by[r.team + '|' + key(r.player_display_name)] || []).push(r); });
  Object.keys(by).forEach(k => { const L = by[k].sort((a, b) => num(b.week) - num(a.week)), o = {}, avg = c => L.reduce((s, r) => s + num(r[c]), 0) / L.length; if (L.length < 4) return;
    if (avg('targets') >= 1.5) { o.tgt = L.slice(0, 3).map(r => num(r.targets)); o.tgtA = r1(avg('targets')); } if (avg('carries') >= 3) { o.car = L.slice(0, 3).map(r => num(r.carries)); o.carA = r1(avg('carries')); }
    if (o.tgt || o.car) pl[k] = Object.assign(o, { wk: num(L[0].week) }); });
  out.nfl = { teams, n: Object.keys(teams).length, pl }; log('matchups: nfl', out.nfl.n, 'teams,', Object.keys(pl).length, 'players, through week', Math.max(...R.map(r => num(r.week))));
} catch (e) { log('matchups: nfl failed', e.message); }
try {
  const R = (await csv(`https://github.com/sportsdataverse/sportsdataverse-data/releases/download/espn_nba_player_boxscores/player_box_${winY}.csv`, ['game_id', 'game_date', 'season_type', 'athlete_position_abbreviation', 'opponent_team_abbreviation', 'points', 'rebounds', 'assists', 'three_point_field_goals_made'])).filter(r => r.season_type === '2');
  const teams = table(R, r => r.opponent_team_abbreviation, r => r.game_id, r => (/G/.test(r.athlete_position_abbreviation) ? 'G' : /C/.test(r.athlete_position_abbreviation) ? 'C' : /F/.test(r.athlete_position_abbreviation) ? 'F' : null), { pts: r => num(r.points), reb: r => num(r.rebounds), ast: r => num(r.assists), tpm: r => num(r.three_point_field_goals_made) });
  Object.keys(teams).forEach(t => { if (teams[t].g < 8) delete teams[t]; });
  out.nba = { teams, n: Object.keys(teams).length }; log('matchups: nba', out.nba.n, 'teams, through', R.map(r => r.game_date).sort().pop());
} catch (e) { log('matchups: nba failed', e.message); }
try {
  const R = await csv(`https://github.com/sportsdataverse/sportsdataverse-data/releases/download/nhl_player_boxscores/player_box_${winY}.csv`, ['team_abbrev', 'player_name', 'position', 'goals', 'assists', 'points', 'shots_on_goal', 'game_id', 'game_date', 'starter', 'shots_against', 'saves']);
  const G = {}; R.forEach(r => { (G[r.game_id] = G[r.game_id] || new Set()).add(r.team_abbrev); });
  const reg = R.filter(r => String(r.game_id).slice(4, 6) === '02' && G[r.game_id].size === 2), opp = r => [...G[r.game_id]].find(t => t !== r.team_abbrev), sk = reg.filter(r => r.position);
  const st = { sog: r => num(r.shots_on_goal), gl: r => num(r.goals), as: r => num(r.assists), pt: r => num(r.points) };
  const teams = table(sk, opp, r => r.game_id, r => r.position === 'D' ? 'D' : /^(C|L|R|LW|RW|F)$/.test(r.position) ? 'F' : null, st), off = table(sk, r => r.team_abbrev, r => r.game_id, () => 'x', { sog: st.sog });
  Object.keys(teams).forEach(t => { if (off[t] && off[t].x) teams[t].off = off[t].x; });
  const gk = {}, B = {}; reg.filter(r => r.shots_against !== '' && num(r.shots_against) > 0).forEach(r => { const o = B[r.team_abbrev + '|' + r.player_name] = B[r.team_abbrev + '|' + r.player_name] || [0, 0, 0]; if (/^true$/i.test(r.starter)) o[0]++; o[1] += num(r.saves); o[2] += num(r.shots_against); });
  Object.keys(B).forEach(k => { const [t, n] = k.split('|'), o = B[k]; if (o[2]) (gk[t] = gk[t] || []).push([n, o[0], r1(o[1] / o[2], 1000)]); }); Object.values(gk).forEach(L => L.sort((a, b) => b[1] - a[1]));
  out.nhl = { teams, n: Object.keys(teams).length, gk }; log('matchups: nhl', out.nhl.n, 'teams, through', R.map(r => r.game_date).sort().pop());
} catch (e) { log('matchups: nhl failed', e.message); }
fs.mkdirSync(OUT, { recursive: true });
if (out.nfl || out.nba || out.nhl) fs.writeFileSync(path.join(OUT, 'matchups.json'), JSON.stringify(out));
