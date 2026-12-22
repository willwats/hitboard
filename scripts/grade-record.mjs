// Hitboard Best bets record: grades the bets in record.json once their games are final. Runs on GitHub from
// .github/workflows/data.yml after capture-preds.mjs, never on the phone. Only bets that were on the Best bets card
// (capture-preds.mjs) are in the record, and they stay there for good, so the system can be judged over a season.
//
//   usage: node scripts/grade-record.mjs <record.json>
//   each graded bet gets res ('W', 'L', 'P' for a push, 'V' for void: the player did not play), act (the final score or
//   the player's number) and gr (when it was graded)
import fs from 'node:fs';

const [, , FILE = 'record.json'] = process.argv;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ESPN = { nfl: 'football/nfl', ncaafb: 'football/college-football', nba: 'basketball/nba', ncaamb: 'basketball/mens-college-basketball', nhl: 'hockey/nhl' };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

let R;
try { R = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { log('grade: no record file'); process.exit(0); }
const now = Date.now();
// 2.31: the 70% group (s70) is graded the same way, as its own list
const card = R.bets || {}, s70 = R.s70 || {}, bets = Object.assign({}, card);
Object.keys(s70).forEach(k => { bets['s70:' + k] = s70[k]; });

const norm = s => String(s || '').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const first = v => { const m = String(v || '').match(/^(\d+)/); return m ? +m[1] : 0; };

// every player's box score line: name -> { group: { label: value } }
function players(j) {
  const P = {};
  ((j.boxscore && j.boxscore.players) || []).forEach(t => (t.statistics || []).forEach(s => {
    const L = s.labels || [], grp = s.name || 'all';
    (s.athletes || []).forEach(a => {
      if (!a.athlete || !(a.stats || []).length) return;
      const k = norm(a.athlete.displayName), o = (P[k] = P[k] || {}), row = (o[grp] = {}), K = s.keys || [];
      L.forEach((l, i) => { row[l] = a.stats[i]; });
      K.forEach((x, i) => { row['k:' + x] = a.stats[i]; });   // 2.26: ESPN's field names too (labels can mislead, see 'hs')
    });
  }));
  return P;
}
const any = (o, lab) => { for (const g in o) if (o[g][lab] != null) return o[g][lab]; return null; };
// the player's number for a prop category (null if he has no line, i.e. did not play)
function statOf(o, cat) {
  if (!o) return null;
  const g = n => o[n] || null;
  switch (cat) {
    case 'npts': return any(o, 'PTS') == null ? null : num(any(o, 'PTS'));
    case 'nreb': return any(o, 'REB') == null ? null : num(any(o, 'REB'));
    case 'nast': return any(o, 'AST') == null ? null : num(any(o, 'AST'));
    case 'ntpm': return any(o, '3PT') == null ? null : first(any(o, '3PT'));
    case 'pass': case 'cpass': return g('passing') ? num(g('passing').YDS) : (g('rushing') || g('receiving') ? 0 : null);
    case 'rush': case 'crush': return g('rushing') ? num(g('rushing').YDS) : (g('passing') || g('receiving') ? 0 : null);
    case 'rec': case 'crec': return g('receiving') ? num(g('receiving').YDS) : (g('rushing') || g('passing') ? 0 : null);
    case 'recp': return g('receiving') ? num(g('receiving').REC) : (g('rushing') || g('passing') ? 0 : null);
    case 'td': { if (!g('rushing') && !g('receiving') && !g('passing')) return null; return num(g('rushing') && g('rushing').TD) + num(g('receiving') && g('receiving').TD); }
    case 'hg': return any(o, 'G') == null ? null : num(any(o, 'G'));
    case 'ha': return any(o, 'A') == null ? null : num(any(o, 'A'));
    case 'hp': return any(o, 'G') == null ? null : num(any(o, 'G')) + num(any(o, 'A'));
    // 2.26: in ESPN's NHL box score the label SOG is shootout goals (field shootoutGoals); shots on goal are S (shotsTotal).
    // Reading SOG first graded every shots prop as 0 shots.
    case 'hs': { const v = any(o, 'k:shotsTotal') != null ? any(o, 'k:shotsTotal') : any(o, 'S'); return v == null ? null : num(v); }
    case 'hsv': return g('goalies') && g('goalies').SV != null ? num(g('goalies').SV) : null;
  }
  return null;
}

// 2.26: one-time regrade of NHL shots props graded before the fix above (all were read as 0 shots)
let regrade = 0;
Object.values(bets).forEach(b => { if (b && b.type === 'prop' && b.cat === 'hs' && b.res && !b.fx226) { b.fx226 = 1; b.res = null; delete b.act; delete b.gr; regrade++; } });
if (regrade) log('grade:', regrade, 'NHL shots props set to be graded again (2.26 fix)');
// 2.26: game bets saved with no Hitboard chance (games against non-Division I teams, no side) can never be graded; void them
Object.values(bets).forEach(b => { if (b && b.type === 'game' && !b.res && b.p == null && b.st && now - b.st > 2.5 * 36e5) { b.res = 'V'; b.act = 'no Hitboard chance saved'; b.gr = now; } });
const pending = Object.values(bets).filter(b => b && !b.res && b.sid && ESPN[b.lg] && b.st && now - b.st > 2.5 * 36e5);
const cache = {};
let graded = 0;
for (const b of pending) {
  let j = cache[b.lg + b.sid];
  if (j === undefined) {
    try {
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[b.lg]}/summary?event=${encodeURIComponent(b.sid)}`, { headers: { 'User-Agent': UA } });
      j = r.ok ? await r.json() : null;
    } catch (e) { j = null; }
    cache[b.lg + b.sid] = j;
  }
  const comp = j && j.header && j.header.competitions && j.header.competitions[0];
  const st = comp && comp.status && comp.status.type;
  if (!st) continue;
  if (/postponed|canceled|cancelled/i.test(st.name || '') && now - b.st > 3 * 864e5) { b.res = 'V'; b.act = 'not played'; b.gr = now; graded++; continue; }
  if (!st.completed) continue;
  let res = null;
  if (b.type === 'game') {
    const A = comp.competitors.find(c => c.homeAway === 'away'), H = comp.competitors.find(c => c.homeAway === 'home');
    const sa = num(A && A.score), sh = num(H && H.score), mh = sh - sa;
    if (b.t === 'ml') res = mh === 0 ? 'P' : ((b.side === 'h') === (mh > 0) ? 'W' : 'L');
    else if (b.t === 'sp' && b.num != null) { const v = (b.side === 'h' ? mh : -mh) + b.num; res = v === 0 ? 'P' : v > 0 ? 'W' : 'L'; }
    else if (b.t === 'tot' && b.num != null) { const t = sa + sh; res = t === b.num ? 'P' : ((t > b.num) === !!b.over ? 'W' : 'L'); }
    if (res) b.act = `${b.a} ${sa}, ${b.h} ${sh}`;
  } else {
    const v = statOf(players(j)[norm(b.name)], b.cat);
    if (v == null) { res = 'V'; b.act = 'did not play'; }
    else if (b.cat === 'td' && b.num == null) { res = v >= 1 ? 'W' : 'L'; b.act = String(v); }
    else if (b.num != null) { res = v === b.num ? 'P' : ((v > b.num) === (b.over !== false) ? 'W' : 'L'); b.act = String(v); }
  }
  if (res) { b.res = res; b.gr = now; graded++; }
}
fs.writeFileSync(FILE, JSON.stringify(Object.assign(R, { graded: new Date().toISOString() })));
const all = Object.values(card), done = all.filter(b => b.res === 'W' || b.res === 'L');
log('grade:', graded, 'graded this run ·', done.filter(b => b.res === 'W').length + '-' + done.filter(b => b.res === 'L').length, 'overall ·', all.filter(b => !b.res).length, 'waiting');
{ const L = Object.values(s70); log('grade: 70% picks', L.filter(b => b.res === 'W').length + '-' + L.filter(b => b.res === 'L').length, '·', L.filter(b => !b.res).length, 'waiting'); }
