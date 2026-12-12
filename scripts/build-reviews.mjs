// Hitboard nightly game reviews (NFL). Runs on GitHub's servers from .github/workflows/data.yml, never on the phone.
// For every finished game this season it splits each team's score into what repeats and what does not, from the free
// nflverse play-by-play, and compares how the team played with what its earlier games said it would do in this matchup.
//
//   usage: node scripts/build-reviews.mjs <out-dir> [previous pred_nfl.json]
//   writes <out-dir>/reviews_nfl.json
//
// Per team in each game:
//   pts     actual points
//   earned  actual points minus the parts that do not repeat:
//             fumble luck   - a loose ball is recovered by either side about half the time; each fumble kept or lost
//                             beyond that is worth about 4.5 points (the swing of a turnover)
//             return TDs    - kick, punt, interception and fumble return touchdowns: 7 points that came without an
//                             offensive drive, counted as 5 (an ordinary possession is worth about 2)
//             garbage time  - half the points scored while the game was decided (win chance under 5% or over 95%)
//             red zone      - half the gap between the team's red-zone touchdowns and the league rate, at 4 points each
//   eff     offense per play (garbage time left out): expected points added (EPA), success rate, yards per play, and
//           what the team's earlier games and the opponent's earlier games said to expect in this matchup
//   effPts  how many points better or worse than expected the offense played: (EPA per play - expected) x plays
//   pred    Hitboard's pre-game score for the game, when the app's pre-game capture saved one (pred_nfl.json)
import fs from 'node:fs';
import zlib from 'node:zlib';

const OUT = process.argv[2] || 'out';
const PRED = process.argv[3] || '';
fs.mkdirSync(OUT, { recursive: true });
const now = new Date();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
const AB = { LA: 'LAR', WAS: 'WSH' };
const ab = t => AB[t] || t;
const TURNOVER = 4.5, RETURN_TD = 5, RZ_TD = 4;

// small CSV reader (same as build-data.mjs; copied so this script runs on its own)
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

async function getBuf(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'hitboard-data' }, redirect: 'follow' });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

export function review(text, preds) {
  const want = ['game_id', 'season_type', 'week', 'game_date', 'home_team', 'away_team', 'home_score', 'away_score', 'posteam', 'defteam',
    'play_type', 'yards_gained', 'epa', 'success', 'wp', 'interception', 'fumble', 'fumble_lost', 'fumbled_1_team', 'fumble_recovery_1_team',
    'touchdown', 'return_touchdown', 'td_team', 'field_goal_result', 'extra_point_result', 'drive', 'drive_inside20', 'fixed_drive_result'];
  const rows = parseCSV(text, want);
  const G = {}; // game_id -> game
  const num = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const T = (g, t) => g.t[t] || (g.t[t] = { pts: 0, n: 0, epa: 0, suc: 0, yds: 0, fumOwn: 0, fumKept: 0, fumOpp: 0, fumGot: 0, ints: 0, retTd: 0, gPts: 0, rz: {}, rzTd: 0, rzN: 0 });
  rows.forEach(r => {
    if (r.season_type && r.season_type !== 'REG' && r.season_type !== 'POST') return;
    const g = G[r.game_id] || (G[r.game_id] = { id: r.game_id, week: +r.week, date: r.game_date, a: ab(r.away_team), h: ab(r.home_team), sa: num(r.away_score), sh: num(r.home_score), t: {} });
    const o = r.posteam ? ab(r.posteam) : null, d = r.defteam ? ab(r.defteam) : null, wp = parseFloat(r.wp);
    const garbage = isFinite(wp) && (wp < .05 || wp > .95);
    if (o && d && (r.play_type === 'pass' || r.play_type === 'run') && !garbage) {
      const x = T(g, o), e = parseFloat(r.epa);
      if (isFinite(e)) { x.n++; x.epa += e; x.suc += isFinite(parseFloat(r.success)) ? num(r.success) : (e > 0 ? 1 : 0); x.yds += num(r.yards_gained); }
    }
    // fumbles: who put the ball on the ground and who came up with it
    if (num(r.fumble) && r.fumbled_1_team) {
      const own = ab(r.fumbled_1_team), opp = own === g.a ? g.h : g.a, got = r.fumble_recovery_1_team ? ab(r.fumble_recovery_1_team) : null;
      T(g, own).fumOwn++; if (got === own) T(g, own).fumKept++;
      T(g, opp).fumOpp++; if (got === opp) T(g, opp).fumGot++;
    }
    if (o && num(r.interception)) T(g, o).ints++;
    // touchdowns without an offensive drive
    if (num(r.return_touchdown) && r.td_team) T(g, ab(r.td_team)).retTd++;
    // points scored while the game was decided, credited to the scoring side (offense's win chance on that play)
    if (garbage && o) {
      let p = 0;
      if (num(r.touchdown) && r.td_team && ab(r.td_team) === o && !num(r.return_touchdown)) p = 6 + (r.extra_point_result === 'good' ? 1 : 0);
      if (r.field_goal_result === 'made') p = 3;
      if (p) T(g, o).gPts += p;
    }
    // red-zone drives and how they ended (one entry per drive)
    if (o && num(r.drive_inside20) && r.drive) { const x = T(g, o); x.rz[r.drive] = r.fixed_drive_result || ''; }
  });
  const games = Object.values(G).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id < y.id ? -1 : 1));
  // league red-zone touchdown rate
  let rzN = 0, rzTd = 0;
  games.forEach(g => Object.values(g.t).forEach(x => { const v = Object.values(x.rz); x.rzN = v.length; x.rzTd = v.filter(s => /touchdown/i.test(s)).length; rzN += x.rzN; rzTd += x.rzTd; }));
  const lgRz = rzN ? rzTd / rzN : .56;
  // running season totals, so each game's expectation uses only the games before it
  const run = {}, lg = { n: 0, epa: 0, suc: 0, yds: 0 };
  const R = t => run[t] || (run[t] = { o: { g: 0, n: 0, epa: 0, suc: 0, yds: 0 }, d: { g: 0, n: 0, epa: 0, suc: 0, yds: 0 } });
  const per = s => s.n ? { epa: s.epa / s.n, suc: s.suc / s.n, ypp: s.yds / s.n } : null;
  const out = {};
  games.forEach(g => {
    const key = g.a + '@' + g.h + '|' + g.date, rec = { week: g.week, date: g.date, a: g.a, h: g.h, sa: g.sa, sh: g.sh, t: {} };
    const L = per(lg);
    [g.a, g.h].forEach(t => {
      const x = g.t[t] || T(g, t), op = t === g.a ? g.h : g.a, pts = t === g.a ? g.sa : g.sh;
      const luck = [];
      const fum = (x.fumKept - .5 * x.fumOwn + x.fumGot - .5 * x.fumOpp) * TURNOVER;
      if (Math.abs(fum) >= 1) luck.push({ k: 'fum', p: r1(fum), t: fum > 0 ? 'won the fumble bounces (' + (x.fumKept + x.fumGot) + ' of ' + (x.fumOwn + x.fumOpp) + ' loose balls)' : 'lost the fumble bounces (' + (x.fumKept + x.fumGot) + ' of ' + (x.fumOwn + x.fumOpp) + ' loose balls)' });
      if (x.retTd) luck.push({ k: 'ret', p: r1(x.retTd * RETURN_TD), t: x.retTd + ' return or defensive touchdown' + (x.retTd > 1 ? 's' : '') });
      if (x.gPts) luck.push({ k: 'gar', p: r1(x.gPts * .5), t: x.gPts + ' points after the game was decided' });
      if (x.rzN) { const rz = (x.rzTd - lgRz * x.rzN) * RZ_TD * .5; if (Math.abs(rz) >= 1) luck.push({ k: 'rz', p: r1(rz), t: 'red zone: ' + x.rzTd + ' touchdowns on ' + x.rzN + ' trips (league ' + Math.round(lgRz * 100) + '%)' }); }
      const lp = luck.reduce((s, q) => s + q.p, 0);
      const me = per(x), ro = R(t).o, rd = R(op).d;
      let eff = me ? { plays: x.n, epa: r3(me.epa), sr: r3(me.suc), ypp: r1(me.ypp) } : null;
      if (eff && L && ro.g >= 3 && rd.g >= 3) {
        const po = per(ro), pd = per(rd);
        eff.xEpa = r3(po.epa + pd.epa - L.epa); eff.xSr = r3(po.suc + pd.suc - L.suc); eff.xYpp = r1(po.ypp + pd.ypp - L.ypp);
        eff.effPts = r1((me.epa - eff.xEpa) * x.n);
      }
      rec.t[t] = { pts, earned: r1(pts - lp), luck, ints: x.ints, eff };
    });
    const p = preds && preds[key];
    if (p) rec.pred = { a: r1(p.a), h: r1(p.h), at: p.at };
    out[key] = rec;
    // add this game to the running totals (after its expectation was set)
    [g.a, g.h].forEach(t => {
      const x = g.t[t]; if (!x || !x.n) return; const op = t === g.a ? g.h : g.a;
      const ro = R(t).o, rd = R(op).d;
      ro.g++; ro.n += x.n; ro.epa += x.epa; ro.suc += x.suc; ro.yds += x.yds;
      rd.g++; rd.n += x.n; rd.epa += x.epa; rd.suc += x.suc; rd.yds += x.yds;
      lg.n += x.n; lg.epa += x.epa; lg.suc += x.suc; lg.yds += x.yds;
    });
  });
  return { lgRz: r3(lgRz), games: out };
}

async function main() {
  const season = now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  let preds = {};
  if (PRED) { try { preds = JSON.parse(fs.readFileSync(PRED, 'utf8')).games || {}; } catch (e) { log('reviews: no previous predictions', e.message); } }
  let text = null;
  for (const u of [`https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${season}.csv.gz`]) {
    try { const b = await getBuf(u); text = zlib.gunzipSync(b).toString('utf8'); log('reviews: got', u, b.length, 'bytes'); } catch (e) { log('reviews:', e.message); }
  }
  if (!text) throw new Error('no play-by-play file');
  const R = review(text, preds);
  const n = Object.keys(R.games).length;
  fs.writeFileSync(OUT + '/reviews_nfl.json', JSON.stringify({ at: now.toISOString(), season, lgRz: R.lgRz, games: R.games }));
  log('reviews: wrote', n, 'games');
}
if (import.meta.url === 'file://' + process.argv[1]) main().catch(e => { console.error(e); process.exit(1); });
