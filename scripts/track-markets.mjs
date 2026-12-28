// Hitboard: grades every type of DraftKings prop in the background (2.60; user: "Let's track in the background to get an idea").
//   usage: node scripts/track-markets.mjs <out-dir> <prev-dir>          each hour: the last few days' finished games
//          node scripts/track-markets.mjs --base <file> <from> <to>     one time: the season before tracking began (scripts/markets-base.json)
//   writes <out-dir>/markets.json { at, from, seen: { "<lg>|<id>": start }, games: { nfl, nba, nhl }, s: { "<lg>|<type>|<side>": row } }
//   row: [wins, lines, lines with a price, chances needed (sum), units at 1 a bet, sum of squared units per game, games]
// Lines are the opening ones (always from before the game); a total that lands on the number is left out. ESPN sends no NFL prices, so the
// NFL is judged at -110. Each game's bets rise and fall together, so results are judged by game, not by line. Nothing here changes a pick.
import fs from 'node:fs';
import path from 'node:path';
import { norm, num } from './box-stats.mjs';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const ESPN = { nfl: 'football/nfl', nba: 'basketball/nba', nhl: 'hockey/nhl' }, FROM = Date.parse('2026-12-28T05:00:00Z');
const UA = { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' } };
const get = async u => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, UA); if (r.ok) return await r.json(); if (r.status === 404) return null; } catch (e) {} await new Promise(z => setTimeout(z, 800 * (i + 1))); } return null; };
const core = (lg, p) => `https://sports.core.api.espn.com/v2/sports/${ESPN[lg].split('/')[0]}/leagues/${lg}/${p}`;
const am = v => v == null || v === 'OFF' || v === '' ? null : /^ev/i.test(v) ? 100 : +v || null, need = o => o > 0 ? 100 / (o + 100) : -o / (100 - o), pay = o => o > 0 ? o / 100 : 100 / -o;
const NFL = { 'Total Passing Yards': 'passingYards', 'Total Pass Completions': 'completions', 'Total Passing Touchdowns': 'passingTouchdowns', 'Total Carries': 'rushingAttempts', 'Total Rushing Yards': 'rushingYards', 'Total Receiving Yards': 'receivingYards', 'Total Receptions': 'receptions', 'Total Passing Interceptions': 'ints', 'Total Passing Attempts': 'passingAttempts', 'Total Passing Plus Rushing Yards': 'passingYards rushingYards', 'Longest Reception': 'longReception', 'Total Rushing Plus Receiving Yards': 'rushingYards receivingYards', 'Longest Rush': 'longRushing', 'Total Kicking Points': 'totalKickingPoints', 'Total Extra Points Made': 'extraPointsMade', 'Total Field Goals Made': 'fieldGoalsMade', 'Total Tackles': 'soloTackles', 'Total Assists': 'astTackles', 'Total Tackles Plus Assists': 'totalTackles', 'Total Sacks': 'sacks' };
const NBA = { 'Total Points': 'points', 'Total Assists': 'assists', 'Total Rebounds': 'rebounds', 'Total 3-Point Field Goals': 'threePointFieldGoalsMade', 'Total Steals': 'steals', 'Total Blocks': 'blocks', 'Total Points and Assists': 'points assists', 'Total Points and Rebounds': 'points rebounds', 'Total Assists and Rebounds': 'assists rebounds', 'Total Points, Rebounds, and Assists': 'points rebounds assists', 'Total Steals and Blocks': 'steals blocks' };
const NHL = { 'Total Points': 'goals assists', 'Total Assists': 'assists', 'Total Shots on Goal': 'shotsTotal', 'Total Blocked Shots': 'blockedShots', 'Total Saves': 'saves', 'Total Goals': 'goals' };
const MAP = { nfl: NFL, nba: NBA, nhl: NHL };

// who took a snap, for NFL players with no box score line (0 catches is a result, sitting out is not)
let SN = null, NM = {}; const ALN = { LA: 'LAR', WAS: 'WSH' };
async function snaps() { if (SN) return SN; SN = new Set(); const d = new Date(), y = d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  try { const t = await (await fetch(`https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_${y}.csv`)).text(), L = t.split('\n').map(l => l.replace(/"/g, '').split(',')), h = L.shift(), c = n => h.indexOf(n);
    L.forEach(r => { if (r.length < h.length) return; const a = ALN[r[c('team')]] || r[c('team')], b = ALN[r[c('opponent')]] || r[c('opponent')], g = [a, b].sort().join('-') + '|' + r[c('week')]; SN.add(g); SN.add(g + '|' + norm(r[c('player')])); }); } catch (e) { log('track-markets: no snap counts', e.message); } return SN; }
const nameOf = async id => NM[id] = NM[id] || norm(((await get(core('nfl', 'athletes/' + id))) || {}).displayName || '');

function box(j, lg) { const P = {};
  ((j.boxscore && j.boxscore.players) || []).forEach(t => (t.statistics || []).forEach(s => (s.athletes || []).forEach(a => {
    if (!a.athlete || !(a.stats || []).length || a.didNotPlay) return; const q = P[a.athlete.id] = P[a.athlete.id] || {}, K = s.keys || [];
    K.forEach((k, i) => { const v = String(a.stats[i]);
      if (lg === 'nfl') { if (k.includes('/')) { const m = k.split('/'), z = v.split('/'); q[m[0]] = num(z[0]); q[m[1]] = num(z[1]); } else if (k === 'interceptions') { if (s.name === 'passing') q.ints = num(v); } else if (k !== 'sacks' || s.name === 'defensive') q[k] = num(v); }
      else if (k.includes('-')) q[k.split('-')[0]] = num(v.split('-')[0]); else q[k] = num(v); });
    if (q.totalTackles != null) q.astTackles = q.totalTackles - q.soloTackles; }))); return P; }

// one finished game: [[type, side, won, price]], or null when it can't be graded yet
async function grade(lg, e) {
  const [J, P1] = await Promise.all([get(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/summary?event=${e.id}`), get(core(lg, `events/${e.id}/competitions/${e.id}/odds/100/propBets?limit=1000`))]);
  if (!J || !P1 || !(P1.items || []).length) return null; let I = P1.items; for (let p = 2; p <= (P1.pageCount || 1); p++) { const q = await get(core(lg, `events/${e.id}/competitions/${e.id}/odds/100/propBets?limit=1000&page=${p}`)); if (!q) return null; I = I.concat(q.items || []); }
  const S = box(J, lg), C = J.header.competitions[0].competitors, T = Object.fromEntries(C.map(c => [c.id, c])), reg = lg === 'nhl' ? 3 : 4; if (Object.keys(S).length < 10) return null;
  const seg = (c, a, b) => (c.linescores || []).slice(a, b).reduce((s, x) => s + num(x.displayValue), 0), all = (a, b) => C.reduce((s, c) => s + seg(c, a, b), 0), total = C.reduce((s, c) => s + num(c.score), 0), ot = (C[0].linescores || []).length > reg;
  const gk = C.map(c => c.team.abbreviation).sort().join('-') + '|' + e.week; if (lg === 'nfl') { const s = await snaps(); if (!s.has(gk) && Date.now() - e.st < 5 * 864e5) return null; }
  const G = new Map(), R = []; I.forEach(x => { const ty = x.type.name.replace(' (incl. overtime)', ''), who = (((x.athlete || x.team || {}).$ref) || '').split('?')[0].split('/').pop(), ln = x.open && x.open.target ? x.open.target.value : null, k = ty + '|' + who + '|' + ln; if (!G.has(k)) G.set(k, { ty, who, ln, L: [] }); G.get(k).L.push(am(x.odds && x.odds.american && x.odds.american.open)); });
  for (const { ty, who, ln, L } of G.values()) {
    let v = null, yes = null, m; const q = S[who], K = MAP[lg][ty];
    const absent = async () => { if (q) return true; if (lg !== 'nfl' || !SN.has(gk)) return false; return SN.has(gk + '|' + await nameOf(who)); };
    if (K) { const ks = K.split(' '); if (lg === 'nfl' ? !(q && ks.some(k => q[k] != null)) && !(await absent()) : !q) continue; v = ks.reduce((s, k) => s + ((q || {})[k] || 0), 0); }
    else if (/^Team Total (Points|Goals \(Excl OT\))$/.test(ty) && T[who]) { if (lg === 'nfl' && L.length > 2) continue; v = /Excl/.test(ty) ? seg(T[who], 0, reg) : num(T[who].score); }
    else if (ty === 'Team 1st Half Total Points' && T[who]) v = seg(T[who], 0, 2);
    else if ((m = /^(\d)\w\w (Quarter|Half|Period) Total( Goals)?$/.exec(ty))) { const p = +m[1]; v = m[2] === 'Half' ? (p === 1 ? all(0, 2) : total - all(0, 2)) : all(p - 1, p); }
    else if ((m = /^Team Total Points - (\d)\w\w (Quarter|Half)$/.exec(ty)) && T[who]) v = m[2] === 'Quarter' ? seg(T[who], +m[1] - 1, +m[1]) : num(T[who].score) - seg(T[who], 0, 2);
    else if (/^(Anytime Touchdown Scorer|Player to score [23] or more touchdowns)$/.test(ty)) { if (!(await absent())) continue; const td = Object.entries(q || {}).reduce((s, [k, x]) => s + (/Touchdowns$/.test(k) && k !== 'passingTouchdowns' ? x : 0), 0); yes = td >= (/3/.test(ty) ? 3 : /2/.test(ty) ? 2 : 1); }
    else if (/^(Anytime Goalscorer|To Score [23]\+ Goals)$/.test(ty)) { if (!q) continue; yes = (q.goals || 0) >= (/3/.test(ty) ? 3 : /2/.test(ty) ? 2 : 1); }
    else if (/^To Record a (Double|Triple) Double$/.test(ty)) { if (!q) continue; yes = ['points', 'rebounds', 'assists', 'steals', 'blocks'].filter(k => q[k] >= 10).length >= (/Triple/.test(ty) ? 3 : 2); }
    else if (ty === 'Will There Be Overtime?' && L.length === 2) { R.push([ty, 'Yes', ot, L[0]], [ty, 'No', !ot, L[1]]); continue; }
    else continue;
    if (yes != null) R.push([ty, 'Yes', yes, L[0]]); else if (ln != null && L.length === 2 && v !== ln) R.push([ty, 'Over', v > ln, L[0]], [ty, 'Under', v < ln, L[1]]);
  }
  return R.length ? R : null;
}
const r3 = v => Math.round(v * 1000) / 1000;
function add(s, lg, R) { const U = {};
  R.forEach(([ty, side, won, o]) => { const k = lg + '|' + ty + '|' + side, a = s[k] = s[k] || [0, 0, 0, 0, 0, 0, 0], p = o || (lg === 'nfl' ? -110 : null); a[1]++; if (won) a[0]++; if (o) a[2]++; if (!p) return; a[3] += need(p); const u = won ? pay(p) : -1; a[4] += u; U[k] = (U[k] || 0) + u; });
  Object.keys(U).forEach(k => { s[k][5] += U[k] ** 2; s[k][6]++; }); }
async function run(D, days, from, to) {
  const L = []; await Promise.all(Object.keys(ESPN).map(async lg => { for (const d of days) { const j = await get(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/scoreboard?dates=${d}`); ((j && j.events) || []).forEach(e => { const st = Date.parse(e.date); if (e.status.type.completed && e.season.type >= 2 && st >= from && st < to && !D.seen[lg + '|' + e.id]) L.push({ lg, id: e.id, st, week: e.week && e.week.number }); }); } }));
  let n = 0, bets = 0, wait = 0; for (let i = 0; i < L.length; i += 6) await Promise.all(L.slice(i, i + 6).map(async e => { if (D.seen[e.lg + '|' + e.id]) return; let R = null; try { R = await grade(e.lg, e); } catch (x) { log('track-markets:', e.lg, e.id, x.message); } if (!R || D.seen[e.lg + '|' + e.id]) { wait++; return; } D.seen[e.lg + '|' + e.id] = e.st; D.games[e.lg]++; add(D.s, e.lg, R); n++; bets += R.length; }));
  Object.values(D.s).forEach(a => { for (let i = 3; i < 6; i++) a[i] = r3(a[i]); }); log('track-markets:', n, 'games graded,', bets, 'results,', wait, 'not ready,', Object.values(D.games).reduce((s, x) => s + x, 0), 'games in all'); return D;
}
const ymd = t => new Date(t - 5 * 36e5).toISOString().slice(0, 10).replace(/-/g, ''), [, , A, B, C, E] = process.argv;
if (A === '--base') { const days = []; for (let t = Date.parse(C + 'T17:00:00Z'); t <= Date.parse(E + 'T17:00:00Z'); t += 864e5) days.push(ymd(t)); const D = await run({ seen: {}, games: { nfl: 0, nba: 0, nhl: 0 }, s: {} }, days, 0, FROM); fs.writeFileSync(B, JSON.stringify({ from: C, to: E, games: D.games, s: D.s })); }
else { const p = (B && rd(path.join(B, 'markets.json'))) || {}, D = { at: new Date().toISOString(), from: FROM, seen: p.seen || {}, games: p.games || { nfl: 0, nba: 0, nhl: 0 }, s: p.s || {} }, days = [];
  // a file that exists but can't be read must not restart the count
  if (B && fs.existsSync(path.join(B, 'markets.json')) && !p.s) { log('track-markets: the saved file could not be read; nothing changed'); process.exit(0); }
  for (let i = 0; i < 7; i++) { const t = Date.now() - i * 864e5; if (t > FROM - 864e5) days.push(ymd(t)); }
  await run(D, days, FROM, Infinity); Object.keys(D.seen).forEach(k => { if (Date.now() - D.seen[k] > 12 * 864e5) delete D.seen[k]; }); fs.writeFileSync(path.join(A, 'markets.json'), JSON.stringify(D)); }
