// Hitboard: checks the news file before the app sees it (2.62). usage: node scripts/check-news.mjs <news.json> [out-file]
// Used by the news task before it commits and by the hourly job. Prints every problem; a file with a problem is not passed on.
import fs from 'node:fs';
const [, , SRC, DST] = process.argv, bad = [], T = v => typeof v === 'string' && v.trim().length > 0; let o;
try { o = JSON.parse(fs.readFileSync(SRC, 'utf8')); } catch (e) { console.log('check-news: cannot read', SRC, e.message); process.exit(1); }
const SP = { nfl: 'football/nfl', ncaafb: 'football/college-football', nba: 'basketball/nba', ncaamb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl' }, seen = {};
if (!isFinite(Date.parse(o.at))) bad.push('at is not a date'); else if (Date.parse(o.at) > Date.now() + 36e5) bad.push('at is in the future');
if (!Array.isArray(o.games)) bad.push('games is not a list'); if (o.outs != null && !Array.isArray(o.outs)) bad.push('outs is not a list');
for (const g of o.games || []) { const w = (g && g.game) || JSON.stringify(g).slice(0, 60);
  if (!g || !SP[g.lg]) { bad.push(w + ': unknown lg'); continue; } if (!/^\d+$/.test(g.sid || '')) bad.push(w + ': sid must be the ESPN event id'); if (seen[g.lg + g.sid]) bad.push(w + ': entered twice'); seen[g.lg + g.sid] = 1;
  if (!Array.isArray(g.items)) { bad.push(w + ': items is not a list'); continue; }
  g.items.forEach((q, i) => { const at = w + ' item ' + (i + 1); if (!T(q.t)) bad.push(at + ': no text'); else if (q.t.length > 320) bad.push(at + ': text over 320 characters'); if (!/^[ah]?$/.test(q.s || '')) bad.push(at + ': s must be a, h or empty'); if (q.pts != null && !isFinite(q.pts)) bad.push(at + ': pts is not a number'); if (q.pts && !/^[ah]$/.test(q.s || '')) bad.push(at + ': pts needs a side'); if (/https?:|www\.|\$\d/.test(q.t)) bad.push(at + ': no links or dollar amounts'); }); }
(o.outs || []).forEach(q => { if (!T(q.t) || !T(q.pos) || !T(q.n) || !/^[odq]$/.test(q.st || '') || !isFinite(Date.parse(q.until))) bad.push('outs: ' + JSON.stringify(q)); });
// the home and away sides, straight from ESPN, so a point shift can't land on the wrong team
if (process.argv.includes('--espn')) for (const g of o.games || []) { try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/${SP[g.lg]}/summary?event=${g.sid}`)).json(), c = j.header.competitions[0], n = s => c.competitors.find(x => x.homeAway === s).team, a = n('away'), h = n('home'); console.log(`${g.game}  ->  a = ${a.displayName || a.location}, h = ${h.displayName || h.location}, ${c.date}`); (g.items || []).filter(q => q.pts).forEach(q => console.log(`     ${q.pts > 0 ? '+' : ''}${q.pts} for ${(q.s === 'a' ? a : h).displayName || (q.s === 'a' ? a : h).location}: ${q.t.slice(0, 110)}`)); } catch (e) { bad.push(g.game + ': ESPN has no game with id ' + g.sid); } }
if (bad.length) { console.log('check-news: ' + bad.length + ' problem(s)\n  ' + bad.join('\n  ')); process.exit(1); }
if (DST && !DST.startsWith('--')) fs.copyFileSync(SRC, DST); console.log('check-news: ok,', o.games.length, 'games,', (o.outs || []).length, 'outs');
