// Hitboard: what each team does well and badly, by unit (2.59). Used by build-units.mjs (today's numbers, for the app) and
// tag-reasons.mjs (the same numbers as they stood before each past game, so each reason has a track record).
// Every number is measured per game, then adjusted for the opponents faced: a team's offense is compared with what those defenses
// usually allow, and the other way round. Teams with few games are pulled toward the league average.
const num = v => { const n = +v; return isFinite(n) ? n : 0; };
export async function csv(url, cols) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url);
  const s = await r.text(), rows = []; let row = [], c = '', q = false;
  for (let i = 0; i < s.length; i++) { const x = s[i];
    if (q) { if (x === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; }
    else if (x === '"') q = true; else if (x === ',') { row.push(c); c = ''; } else if (x === '\n') { row.push(c.replace(/\r$/, '')); rows.push(row); row = []; c = ''; } else c += x; }
  if (c || row.length) { row.push(c); rows.push(row); }
  const h = rows.shift(), ix = {}; cols.forEach(k => { ix[k] = h.indexOf(k); if (ix[k] < 0) throw new Error('no column ' + k); });
  return rows.filter(x => x.length === h.length).map(x => Object.fromEntries(cols.map(k => [k, x[ix[k]]])));
}
// up: 1 when a higher number is good for the offense. The names here are also the reason keys in the app (rsn259).
export const FACTORS = {
  nfl: { pass: 1, rush: 1, sack: -1, to: -1 }, ncaafb: { pass: 1, rush: 1, sack: -1, to: -1 },
  nba: { efg: 1, tov: -1, orb: 1, ftr: 1 }, ncaamb: { efg: 1, tov: -1, orb: 1, ftr: 1 }, nhl: { shots: 1, fin: 1, pp: 1 } };
export const MING = { nfl: 4, nba: 8, ncaamb: 5, nhl: 8 }, SHR = { nfl: 4, nba: 5, ncaamb: 4, nhl: 10 };
const S = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download/';
// one row per team per game: { g, d (YYYY-MM-DD, UTC start day where known), t, id, o, v: { factor: value }, x: { extra } }
export async function games(lg, now = new Date()) {
  const y = now.getUTCFullYear(), nflY = now.getUTCMonth() >= 7 ? y : y - 1, winY = now.getUTCMonth() >= 7 ? y + 1 : y;
  if (lg === 'nfl') {
    const [R, G] = await Promise.all([csv(`https://github.com/nflverse/nflverse-data/releases/download/stats_team/stats_team_week_${nflY}.csv`, ['week', 'team', 'opponent_team', 'game_id', 'attempts', 'passing_yards', 'sacks_suffered', 'sack_yards_lost', 'passing_interceptions', 'fumbles_lost_total', 'carries', 'rushing_yards']),
      csv('https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv', ['game_id', 'season', 'gameday'])]);
    const D = {}; G.forEach(g => { if (+g.season === nflY) D[g.game_id] = g.gameday; });
    return R.filter(r => r.opponent_team && num(r.attempts) + num(r.carries) > 20).map(r => { const db = num(r.attempts) + num(r.sacks_suffered);
      return { g: r.game_id, d: D[r.game_id] || '', t: r.team, o: r.opponent_team, v: { pass: (num(r.passing_yards) - Math.abs(num(r.sack_yards_lost))) / Math.max(1, db), rush: num(r.rushing_yards) / Math.max(1, num(r.carries)), sack: 100 * num(r.sacks_suffered) / Math.max(1, db), to: num(r.passing_interceptions) + num(r.fumbles_lost_total) }, x: { pace: db + num(r.carries) } }; });
  }
  if (lg === 'nba' || lg === 'ncaamb') {
    const R = (await csv(S + (lg === 'nba' ? 'espn_nba_team_boxscores' : 'espn_mens_college_basketball_team_boxscores') + `/team_box_${winY}.csv`, ['game_id', 'season_type', 'game_date', 'team_id', 'team_abbreviation', 'opponent_team_id', 'field_goals_made', 'field_goals_attempted', 'three_point_field_goals_made', 'free_throws_attempted', 'offensive_rebounds', 'defensive_rebounds', 'turnovers', 'total_turnovers'])).filter(r => (r.season_type === '2' || lg === 'ncaamb') && num(r.field_goals_attempted) > 30);
    const by = {}; R.forEach(r => { (by[r.game_id] = by[r.game_id] || []).push(r); });
    const poss = r => num(r.field_goals_attempted) - num(r.offensive_rebounds) + (num(r.total_turnovers) || num(r.turnovers)) + .44 * num(r.free_throws_attempted);
    return R.filter(r => by[r.game_id].length === 2).map(r => { const q = by[r.game_id].find(z => z !== r), p = (poss(r) + poss(q)) / 2, fga = num(r.field_goals_attempted);
      return { g: r.game_id, d: r.game_date.slice(0, 10), t: r.team_id, o: r.opponent_team_id, ab: r.team_abbreviation, v: { efg: 100 * (num(r.field_goals_made) + .5 * num(r.three_point_field_goals_made)) / fga, tov: 100 * (num(r.total_turnovers) || num(r.turnovers)) / p, orb: 100 * num(r.offensive_rebounds) / Math.max(1, num(r.offensive_rebounds) + num(q.defensive_rebounds)), ftr: 100 * num(r.free_throws_attempted) / fga }, x: { pace: p } }; });
  }
  if (lg === 'nhl') {
    const R = (await csv(S + `nhl_team_boxscores/team_box_${winY}.csv`, ['game_id', 'game_date', 'team_abbrev', 'goals', 'shots_on_goal', 'power_play_goals'])).filter(r => String(r.game_id).slice(4, 6) === '02');
    const by = {}; R.forEach(r => { (by[r.game_id] = by[r.game_id] || []).push(r); });
    return R.filter(r => by[r.game_id].length === 2 && num(r.shots_on_goal) > 5).map(r => { const q = by[r.game_id].find(z => z !== r);
      return { g: r.game_id, d: r.game_date.slice(0, 10), t: r.team_abbrev, o: q.team_abbrev, v: { shots: num(r.shots_on_goal), fin: 100 * num(r.goals) / num(r.shots_on_goal), pp: num(r.power_play_goals) }, x: {} }; });
  }
  return [];
}
const r2 = v => Math.round(v * 100) / 100;
// { n, avg: { f }, sd: { f }, teams: { key: { g, f: [offense raw, offense adjusted, rank (1 = best), defense raw, adjusted, rank], pace: [raw, rank (1 = fastest)] } } }
export function rate(lg, rows) {
  const F = FACTORS[lg], min = MING[lg] || 5, k = SHR[lg] || 5, by = {}, al = {}; if (rows.length < 40) return null;
  rows.forEach(r => { (by[r.t] = by[r.t] || []).push(r); (al[r.o] = al[r.o] || []).push(r); });
  // college basketball files hold small schools that play a few games against these teams: leave out anyone far short of a full schedule
  const med = Object.keys(by).map(t => by[t].length).sort((x, y) => y - x)[Math.floor(Object.keys(by).length * .3)] || 0, lo = lg === 'ncaamb' ? Math.max(min, med * .66) : min;
  const T = Object.keys(by).filter(t => by[t].length >= lo && al[t] && al[t].length >= lo); if (T.length < 20) return null;
  const out = { n: T.length, avg: {}, sd: {}, teams: {} }; T.forEach(t => { out.teams[t] = { g: by[t].length }; if (by[t][0].ab) out.teams[t].ab = by[t][0].ab; });
  const mean = (L, f) => L.reduce((s, x) => s + f(x), 0) / L.length, sdv = L => { const m = mean(L, x => x); return Math.sqrt(mean(L, x => (x - m) ** 2)); };
  Object.keys(F).forEach(f => {
    const L = mean(rows, r => r.v[f]); let O = {}, D = {};
    for (let i = 0; i < 10; i++) { const o = {}, d = {};
      Object.keys(by).forEach(t => { o[t] = by[t].reduce((s, r) => s + r.v[f] - L - (D[r.o] || 0), 0) / (by[t].length + k); });
      Object.keys(al).forEach(t => { d[t] = al[t].reduce((s, r) => s + r.v[f] - L - (o[r.t] || 0), 0) / (al[t].length + k); }); O = o; D = d; }
    const ro = T.slice().sort((a, b) => F[f] * (O[b] - O[a])), rd = T.slice().sort((a, b) => F[f] * (D[a] - D[b]));
    out.avg[f] = r2(L); out.sd[f] = r2(Math.sqrt(sdv(T.map(t => O[t])) ** 2 + sdv(T.map(t => D[t])) ** 2) * Math.SQRT2) || .01;
    T.forEach(t => { out.teams[t][f] = [r2(mean(by[t], r => r.v[f])), r2(L + O[t]), ro.indexOf(t) + 1, r2(mean(al[t], r => r.v[f])), r2(L + D[t]), rd.indexOf(t) + 1]; });
  });
  if (rows[0].x.pace != null) { const P = {}; T.forEach(t => { P[t] = mean(by[t], r => r.x.pace); }); const rp = T.slice().sort((a, b) => P[b] - P[a]); out.avg.pace = r2(mean(rows, r => r.x.pace)); T.forEach(t => { out.teams[t].pace = [r2(P[t]), rp.indexOf(t) + 1]; }); }
  return out;
}
// the edges in one game, by the rule the app uses (units259): z over .5 is an edge, over 1 a big one; pace and shooting point to a total
export function edges(lg, R, a, h) {
  const F = FACTORS[lg], A = R && R.teams[a], H = R && R.teams[h], out = []; if (!A || !H) return out; let up = 0;
  Object.keys(F).forEach(f => { if (!A[f] || !H[f]) return;
    const xa = A[f][1] + H[f][4] - R.avg[f], xh = H[f][1] + A[f][4] - R.avg[f], z = F[f] * (xa - xh) / R.sd[f];
    if (Math.abs(z) >= .5) out.push(f + ':' + (z > 0 ? 'a' : 'h') + (Math.abs(z) >= 1 ? 2 : 1));
    if (/^(pass|efg|shots)$/.test(f)) up = (xa + xh - 2 * R.avg[f]) / R.sd[f]; });
  if (Math.abs(up) >= .6) out.push('scor:' + (up > 0 ? 'o' : 'u') + (Math.abs(up) >= 1.2 ? 2 : 1));
  if (A.pace && H.pace) { const m = (A.pace[1] + H.pace[1]) / 2 / R.n; if (m <= .3) out.push('pace:o' + (m <= .15 ? 2 : 1)); else if (m >= .7) out.push('pace:u' + (m >= .85 ? 2 : 1)); }
  return out;
}
