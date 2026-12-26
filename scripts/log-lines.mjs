// Hitboard: keeps every DraftKings prop line on the board and grades it, picked or not (2.41). Runs on GitHub after capture-preds.mjs.
//
//   usage: node scripts/log-lines.mjs <out-dir> <prev-dir>
//   reads  <out-dir>/lines_now.tmp (this run's lines), <prev-dir>/lines_open.json, <prev-dir>/lines_<month>.json
//   writes <out-dir>/lines_open.json      { at, L: { "<lg>|<sid>|<cat>|<player>": row } }   lines whose games are not graded yet
//          <out-dir>/lines_<yyyy-mm>.json { at, L: [ row ] }                                graded, one file a month
//   row: [lg, cat, name, team, sid, start, first line, first over price, first under price, last line, over price, under price,
//         projection, Hitboard's raw chance of the Over at the last line, usage, minutes, result, Hitboard's own projection, outside projection (2.42)]
//   A player who did not play is dropped.
import fs from 'node:fs';
import path from 'node:path';
import { norm, players, statOf } from './box-stats.mjs';

const [, , OUT = 'out', PREV = ''] = process.argv, now = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const ESPN = { nfl: 'football/nfl', ncaafb: 'football/college-football', nba: 'basketball/nba', ncaamb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl' };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const month = st => new Date(st - 5 * 36e5).toISOString().slice(0, 7);
const open = (PREV && rd(path.join(PREV, 'lines_open.json')) || {}).L || {};
let added = 0;
(rd(path.join(OUT, 'lines_now.tmp')) || []).forEach(r => {
  const [lg, cat, n, t, sid, st, ln, o, u, pj, pO, us, mn, own, fp] = r; if (!(st > now - 36e5)) return;
  const k = [lg, sid, cat, norm(n)].join('|'), old = open[k]; if (!old) added++;
  open[k] = [lg, cat, n, t, sid, st, old ? old[6] : ln, old ? old[7] : o, old ? old[8] : u, ln, o, u, pj, pO, us, mn, null, own == null ? null : own, fp == null ? null : fp];
});
try { fs.unlinkSync(path.join(OUT, 'lines_now.tmp')); } catch (e) {}
const games = {}; Object.keys(open).forEach(k => { const r = open[k]; if (now - r[5] > 2.5 * 36e5) (games[r[0] + '|' + r[4]] = games[r[0] + '|' + r[4]] || []).push(k); });
const done = {}; let graded = 0, dnp = 0;
const file = m => done[m] = done[m] || ((PREV && rd(path.join(PREV, `lines_${m}.json`))) || { L: [] });
const list = Object.keys(games);
for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async q => {
  const [lg, sid] = q.split('|'); let j = null;
  try { const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[lg]}/summary?event=${sid}`, { headers: { 'User-Agent': UA } }); j = r.ok ? await r.json() : null; } catch (e) {}
  const c = j && j.header && j.header.competitions && j.header.competitions[0], st = c && c.status && c.status.type, P = st && st.completed ? players(j) : null;
  if (!P || !Object.keys(P).length) { games[q].forEach(k => { if (now - open[k][5] > 4 * 864e5) delete open[k]; }); return; } // no box score after 4 days: given up
  games[q].forEach(k => { const r = open[k], v = statOf(P[norm(r[2])], r[1]); delete open[k]; if (v == null) { dnp++; return; } r[16] = v; file(month(r[5])).L.push(r); graded++; });
}));
fs.writeFileSync(path.join(OUT, 'lines_open.json'), JSON.stringify({ at: new Date().toISOString(), L: open }));
Object.keys(done).forEach(m => { if (done[m].L.length) fs.writeFileSync(path.join(OUT, `lines_${m}.json`), JSON.stringify({ at: new Date().toISOString(), L: done[m].L })); });
log('lines:', added, 'new,', graded, 'graded,', dnp, 'did not play,', Object.keys(open).length, 'waiting');
