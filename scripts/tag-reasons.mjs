// Hitboard: gives every graded pick the reasons that pointed to one side before the game (2.59), so each reason has a track record.
// The app saves its own reasons with each pick (rs). Picks from before 2.59, or missed by the app, get them here: team numbers are
// rebuilt from only the games played before that day (units-lib.mjs), plus form and rest from the pick's own tags (marked rb: 1).
//   usage: node scripts/tag-reasons.mjs <out-dir>   changes <out-dir>/picks_graded.json
import fs from 'node:fs';
import path from 'node:path';
import { games, rate, edges } from './units-lib.mjs';
const OUT = process.argv[2] || 'out', log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), F = path.join(OUT, 'picks_graded.json');
const D = JSON.parse(fs.readFileSync(F, 'utf8')), P = Object.values(D.picks || {}), day = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const AL = { nfl: { LAR: 'LA', WSH: 'WAS', JAC: 'JAX' }, nhl: { TB: 'TBL', NJ: 'NJD', SJ: 'SJS', LA: 'LAK', UTAH: 'UTA', WAS: 'WSH', MON: 'MTL' }, nba: { GSW: 'GS', NYK: 'NY', NOP: 'NO', SAS: 'SA', UTA: 'UTAH', WAS: 'WSH' } };
let n = 0, miss = {};
for (const lg of ['nfl', 'nba', 'ncaamb', 'nhl']) {
  const L = P.filter(x => x.lg === lg && !x.rs); if (!L.length) continue;
  let R; try { R = await games(lg); } catch (e) { log('tag-reasons:', lg, 'failed', e.message); continue; }
  const id = {}; R.forEach(r => { id[r.ab || r.t] = r.t; }); const k = t => id[(AL[lg] || {})[t] || t], C = {};
  L.forEach(x => {
    const d = day(x.st); if (!(d in C)) C[d] = rate(lg, R.filter(r => r.d < d));
    const a = k(x.a), h = k(x.h), rs = C[d] && a && h ? edges(lg, C[d], a, h) : []; if (!C[d] || !C[d].teams[a] || !C[d].teams[h]) { miss[lg] = (miss[lg] || 0) + 1; }
    const s = x.sx; if (s) { const q = lg === 'nhl' ? 1 : lg === 'nfl' ? 5 : 6; if (s.ha != null && s.hh != null && Math.abs(s.ha - s.hh) >= q) rs.push('form:' + (s.ha > s.hh ? 'a1' : 'h1')); if (s.ba !== s.bh && (s.ba || s.bh)) rs.push('rest:' + (s.ba ? 'h1' : 'a1')); }
    if (rs.length) { x.rs = rs.filter(q => /^(pace|scor):/.test(q) === (x.t === 'tot')).join(','); x.rb = 1; n++; } });
}
fs.writeFileSync(F, JSON.stringify(D)); log('tag-reasons:', n, 'past picks tagged,', JSON.stringify(miss), 'without team numbers');
