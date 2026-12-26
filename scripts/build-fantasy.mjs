// Hitboard: outside fantasy projections for each player's next games (2.42). Runs on GitHub before capture-preds.mjs.
//
//   usage: node scripts/build-fantasy.mjs <out-dir>
//   writes <out-dir>/fantasy.json { at, nfl: { "<name, letters only>|<yyyy-mm-dd>": [pass yds, rush yds, rec yds, receptions] },
//                                       nba: { "<name>|<yyyy-mm-dd>": [points, rebounds, assists, threes] } }
//   Source: Sleeper's open projections (stat by stat, per game). No hockey or college there. Dates are Eastern.
import fs from 'node:fs';
import path from 'node:path';
import { norm } from './box-stats.mjs';

const OUT = process.argv[2] || 'out', log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } }); if (!r.ok) throw new Error(r.status + ' ' + u); return r.json(); };
const K = { nfl: ['pass_yd', 'rush_yd', 'rec_yd', 'rec'], nba: ['pts', 'reb', 'ast', 'tpm'] };
const day = t => new Date(t - 5 * 36e5).toISOString().slice(0, 10), lo = day(Date.now()), hi = day(Date.now() + 8 * 864e5);
const out = { at: new Date().toISOString() };
for (const s of Object.keys(K)) {
  try {
    const st = await get(`https://api.sleeper.app/v1/state/${s}`), wk = +(st.week || st.leg) || 0, O = {}, type = st.season_type === 'post' ? 'post' : 'regular';
    for (const w of [wk, wk + 1]) {
      let L = []; try { L = await get(`https://api.sleeper.app/projections/${s}/${st.season}/${w}?season_type=${type}`); } catch (e) { log('fantasy:', e.message); }
      L.forEach(x => {
        if (!x || !x.stats || !x.player || !x.date || x.date < lo || x.date > hi) return;
        const v = K[s].map(k => Math.round(10 * (+x.stats[k] || 0)) / 10); if (!v.some(n => n > 0)) return;
        const k = norm(x.player.first_name + ' ' + x.player.last_name).replace(/[^a-z]/g, '') + '|' + x.date, sum = a => a.reduce((p, n) => p + n, 0);
        if (!O[k] || sum(v) > sum(O[k])) O[k] = v; // two players with one name: the one with the bigger role
      });
    }
    if (Object.keys(O).length) out[s] = O;
    log('fantasy:', s, 'week', wk, Object.keys(O).length, 'player games');
  } catch (e) { log('fantasy:', s, 'failed', e.message); }
}
fs.mkdirSync(OUT, { recursive: true });
if (out.nfl || out.nba) fs.writeFileSync(path.join(OUT, 'fantasy.json'), JSON.stringify(out));
