// Hitboard: team strengths and weaknesses by unit for the game page's "How this game plays out" (2.59). Runs on GitHub before capture-preds.mjs.
//   usage: node scripts/build-units.mjs <out-dir>   writes <out-dir>/units.json { at, nfl, nba, ncaamb, nhl, ncaafb } (see units-lib.mjs)
// College football and hockey's power play come from ESPN's season team stats, which are not adjusted for schedule.
import fs from 'node:fs';
import path from 'node:path';
import { games, rate, csv, FACTORS } from './units-lib.mjs';
const OUT = process.argv[2] || 'out', log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), out = { at: new Date().toISOString() };
const espn = async p => { const r = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/${p}/statistics/byteam?region=us&lang=en&contentorigin=espn&limit=400`, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15' } }); if (!r.ok) throw new Error('espn ' + r.status);
  const j = await r.json(), N = {}; j.categories.forEach(c => { N[c.name] = c.names; });
  return j.teams.map(t => { const v = {}; t.categories.forEach(c => { N[c.name].forEach((n, i) => { const k = (/^Opponent/.test(c.displayName) ? 'd.' : 'o.') + c.name + '.' + n; if (v[k] == null) v[k] = c.values[i]; }); }); return { id: String(t.team.id), ab: t.team.abbreviation, v }; }); };
const r2 = v => Math.round(v * 100) / 100;
function flat(lg, T) { // [{ id, ab, g, o: { f }, d: { f } }] to the same shape as rate(), unadjusted
  const F = FACTORS[lg], o = { n: T.length, raw: 1, avg: {}, sd: {}, teams: {} }; T.forEach(t => { o.teams[t.id] = { g: t.g, ab: t.ab }; });
  Object.keys(F).forEach(f => { const k = .75, mo = T.reduce((s, t) => s + t.o[f], 0) / T.length, md = T.reduce((s, t) => s + t.d[f], 0) / T.length, sd = (s, m) => Math.sqrt(T.reduce((q, t) => q + (t[s][f] - m) ** 2, 0) / T.length) * k;
    const ro = T.slice().sort((a, b) => F[f] * (b.o[f] - a.o[f])), rd = T.slice().sort((a, b) => F[f] * (a.d[f] - b.d[f]));
    o.avg[f] = r2(mo); o.sd[f] = r2(Math.sqrt(sd('o', mo) ** 2 + sd('d', md) ** 2) * Math.SQRT2) || .01;
    T.forEach(t => { o.teams[t.id][f] = [r2(t.o[f]), r2(mo + k * (t.o[f] - mo)), ro.indexOf(t) + 1, r2(t.d[f]), r2(mo + k * (t.d[f] - md)), rd.indexOf(t) + 1]; }); });
  return o;
}
for (const lg of ['nfl', 'nba', 'ncaamb', 'nhl']) { try { const R = await games(lg); out[lg] = rate(lg, R); log('units:', lg, out[lg] && out[lg].n, 'teams, through', R.map(r => r.d).sort().pop()); } catch (e) { log('units:', lg, 'failed', e.message); } }
// NFL: who really plays, from snap counts. sn["KC|name"] = [share of snaps when he plays, games as a regular, team games missed since, team games, O or D]
try {
  const y = new Date().getUTCMonth() >= 7 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1, key = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const R = await csv(`https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_${y}.csv`, ['week', 'player', 'position', 'team', 'offense_pct', 'defense_pct']), W = {}, B = {}, sn = {};
  R.forEach(r => { (W[r.team] = W[r.team] || new Set()).add(+r.week); const o = B[r.team + '|' + key(r.player)] = B[r.team + '|' + key(r.player)] || { t: r.team, L: [] }; o.L.push([+r.week, Math.max(+r.offense_pct, +r.defense_pct), +r.offense_pct >= +r.defense_pct ? 'O' : 'D', r.position]); });
  Object.keys(B).forEach(k => { const o = B[k], G = o.L.filter(x => x[1] >= .5); if (G.length < 3) return; const last = Math.max(...G.map(x => x[0]));
    sn[k] = [r2(G.reduce((s, x) => s + x[1], 0) / G.length), G.length, [...W[o.t]].filter(w => w > last).length, W[o.t].size, G[0][2], G[0][3]]; });
  if (out.nfl) out.nfl.sn = sn; log('units: nfl snaps', Object.keys(sn).length, 'regulars, through week', Math.max(...R.map(r => +r.week)));
} catch (e) { log('units: nfl snaps failed', e.message); }
try {
  const T = (await espn('football/college-football')).map(t => { const v = t.v, g = v['o.general.gamesPlayed'], s = p => { const x = n => +v[p + '.' + n] || 0, sk = x('passing.sacks'), at = x('passing.passingAttempts'); return { pass: (x('passing.passingYards') - x('passing.sackYardsLost')) / Math.max(1, at + sk), rush: x('rushing.yardsPerRushAttempt'), sack: 100 * sk / Math.max(1, at + sk), to: (x('passing.interceptions') + (+v[(p === 'o' ? 'd' : 'o') + '.general.fumblesRecovered'] || 0)) / Math.max(1, g) }; }; return { id: t.id, ab: t.ab, g, o: s('o'), d: s('d') }; }).filter(t => t.g >= 6);
  if (T.length > 80) out.ncaafb = flat('ncaafb', T); log('units: ncaafb', T.length, 'teams');
} catch (e) { log('units: ncaafb failed', e.message); }
try { // hockey: power play and penalty kill by rate, in place of power-play goals a game
  const T = (await espn('hockey/nhl')).map(t => ({ ab: t.ab, pp: +t.v['o.offensive.powerPlayPct'], pk: 100 - t.v['o.defensive.penaltyKillPct'] })).filter(t => t.pp > 0 && t.pk > 0 && t.pk < 60);
  if (out.nhl && T.length === 32) { const X = {}; T.forEach(t => { X[{ TB: 'TBL', NJ: 'NJD', SJ: 'SJS', LA: 'LAK', UTAH: 'UTA' }[t.ab] || t.ab] = t; });
    const L = Object.keys(out.nhl.teams).filter(t => X[t]), ro = L.slice().sort((a, b) => X[b].pp - X[a].pp), rd = L.slice().sort((a, b) => X[a].pk - X[b].pk);
    L.forEach(t => { out.nhl.teams[t].ppr = [r2(X[t].pp), ro.indexOf(t) + 1, r2(100 - X[t].pk), rd.indexOf(t) + 1]; }); log('units: nhl power play', L.length, 'teams'); }
} catch (e) { log('units: nhl power play failed', e.message); }
fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'units.json'), JSON.stringify(out));
