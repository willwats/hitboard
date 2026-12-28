// Hitboard pre-game capture. Runs on GitHub's servers from .github/workflows/data.yml, never on the phone.
// It opens the app in a headless browser the way the phone does, waits for the data to load, and saves Hitboard's own
// predicted score and best bet for every upcoming NFL game, so the nightly reviews (build-reviews.mjs) can compare
// what Hitboard expected with what happened and what the play-by-play says each team earned. A game's entry is
// overwritten on each run until kickoff and then kept, so the last pre-game number is the one graded.
//
//   usage: node scripts/capture-preds.mjs <index.html> <out-dir> [previous pred_nfl.json] [chrome path]
//   writes <out-dir>/pred_nfl.json  { at, games: { "AWY@HOM|YYYY-MM-DD": { a, h, pick, line, total, at } } }
//   and    <out-dir>/picks_log.json { at, picks: { "<game id>|ml|sp|tot": <the app's own pick log entry> } } for every sport,
//          read from the previous picks_log.json next to the previous pred_nfl.json. The phone merges these into its record,
//          so a pick is logged and graded even if the app was not opened before the game.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const [, , APP = 'index.html', OUT = 'out', PREV = '', CHROME = ''] = process.argv;
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// the phone app runs in Safari on iPhone; ESPN turns away browsers that call themselves headless
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const HOOK_AT = '<script>\n(function(){\n"use strict";\n';

let prev = {};
if (PREV) { try { prev = JSON.parse(fs.readFileSync(PREV, 'utf8')).games || {}; } catch (e) { log('capture: no previous file'); } }
let prevPicks = {};
let prevAll = {};
if (PREV) { try { prevAll = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'pred_all.json'), 'utf8')).games || {}; } catch (e) { log('capture: no previous all-sport scores'); } }
if (PREV) { try { prevPicks = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'picks_log.json'), 'utf8')).picks || {}; } catch (e) { log('capture: no previous picks file'); } }

const src = fs.readFileSync(APP, 'utf8');
if (src.split(HOOK_AT).length !== 2) throw new Error('cannot find the app closure');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'));
// a temporary copy gets one read-only line so the script can read Hitboard's numbers inside the app
fs.writeFileSync(path.join(dir, 'index.html'), src.replace(HOOK_AT, HOOK_AT + 'window.__hbEval=function(c){return eval(c)};\n'));

const browser = await chromium.launch(CHROME ? { executablePath: CHROME, args: ['--no-sandbox'] } : { args: ['--no-sandbox'] });
const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'America/New_York', locale: 'en-US' });
const page = await ctx.newPage();
let inflight = 0, last = Date.now();
page.on('request', r => { if (r.url().startsWith('http')) { inflight++; last = Date.now(); } });
const done = r => { if (r.url().startsWith('http')) { inflight = Math.max(0, inflight - 1); last = Date.now(); } };
page.on('requestfinished', done); page.on('requestfailed', done);
// v430: on GitHub's machines the headless browser's own requests to ESPN fail (net::ERR_FAILED, about 17,000 a run, so hockey and
// the NFL schedule never loaded and the Best bets card came back empty), while the same requests made by Node succeed. So ESPN
// requests are made here by Node and handed to the app, with the header a browser needs to accept them.
let relayed = 0, relayFail = 0;
// 2.58: this run's own position table, not the one saved an hour ago
if (fs.existsSync(path.join(OUT, 'matchups.json'))) await page.route(/\/matchups\.json/, r => r.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(OUT, 'matchups.json')) }));
if (fs.existsSync(path.join(OUT, 'news.json'))) await page.route(/\/data\/news\.json/, r => r.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(OUT, 'news.json')) })); // 2.62
if (fs.existsSync(path.join(OUT, 'units.json'))) await page.route(/\/units\.json/, r => r.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(OUT, 'units.json')) })); // 2.59
await page.route(/^https:\/\/[^/]*espn\.com\//, async route => {
  const req = route.request();
  if (req.method() !== 'GET') return route.continue();
  try {
    const r = await fetch(req.url(), { headers: { 'user-agent': UA, accept: 'application/json, text/plain, */*' } });
    const body = Buffer.from(await r.arrayBuffer());
    relayed++;
    await route.fulfill({ status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'access-control-allow-origin': '*' }, body });
  } catch (e) { relayFail++; try { await route.abort(); } catch (x) {} }
});
// requests that failed or were refused, by host and path start (logged once loaded)
const bad = {};
const badKey = u => { try { const x = new URL(u); return x.host + x.pathname.split('/').slice(0, 5).join('/'); } catch (e) { return String(u).slice(0, 60); } };
page.on('requestfailed', r => { const f = r.failure(); const k = 'failed (' + (f && f.errorText || '?') + ') ' + badKey(r.url()); bad[k] = (bad[k] || 0) + 1; if (!bad['eg ' + k]) bad['eg ' + k] = r.url().slice(0, 160); });
page.on('response', r => { if (r.status() >= 400) { const k = r.status() + ' ' + badKey(r.url()); bad[k] = (bad[k] || 0) + 1; } });
await page.goto('file://' + path.join(dir, 'index.html'));
// wait until the network has been quiet for 8 seconds (at most 4 minutes)
const t0 = Date.now();
while (Date.now() - t0 < 240000) { await page.waitForTimeout(1000); if (inflight === 0 && Date.now() - last > 8000) break; }
log('capture: loaded in', Math.round((Date.now() - t0) / 1000), 's');
// what the app has loaded, by league: games in the feed, upcoming ones, and how many of those have a betting line
try {
  const diag = await page.evaluate(() => { const S = __hbEval('S'), kind = __hbEval('kind'); const o = {};
    Object.keys(S.feed || {}).forEach(lg => { const F = S.feed[lg] || [], up = F.filter(g => kind(g) === 'up'); o[lg] = F.length + ' games, ' + up.length + ' upcoming, ' + up.filter(g => g.odds || g.sp != null || g.ou != null || g.line).length + ' with a line'; });
    return { feed: o, at: S.feedAt ? new Date(S.feedAt).toISOString() : null, err: S.err || S.feedErr || null, lgs: (S.lgs || S.sports || null) }; });
  log('capture: feed', JSON.stringify(diag));
  log('capture: ESPN requests relayed', relayed, 'failed', relayFail);
  log('capture: failed requests', JSON.stringify(Object.entries(bad).filter(e => typeof e[1] === 'number').sort((x, y) => y[1] - x[1]).slice(0, 10)), JSON.stringify(Object.entries(bad).filter(e => typeof e[1] === 'string').slice(0, 4)));
} catch (e) { log('capture: feed check failed', e.message); }

// today's Best bets card for all sports, exactly as the Best bets screen builds it (only these bets are graded in the record)
const card = await page.evaluate(async () => {
  __hbEval('pick377=(function(f){return function(){var r=f.apply(this,arguments);window.__card=r;return r}})(pick377)');
  // v425: two cards since game lines and props are shown apart (Best bets / Props > Best props); both are graded
  const S = __hbEval('S'); S.gs = 'all'; S.gd = 'today';
  const cards = [];
  for (const k of ['game', 'prop']) {
    S.bbk = k; window.__card = null;
    for (let i = 0; i < 30; i++) { let h = ''; try { h = __hbEval('vBest328')(); } catch (e) {} if (!/Grading /.test(h)) break; await new Promise(r => setTimeout(r, 4000)); }
    if (window.__card && window.__card.card) cards.push(window.__card);
  }
  if (!cards.length) return null;
  const c = { card: [].concat.apply([], cards.map(x => x.card)), bar: cards[0].bar };
  const now = Date.now(), attr = (pk, k) => { const m = String(pk || '').match(new RegExp('data-' + k + '="([^"]*)"')); return m ? m[1] : null; };
  const toBet = x => {
    const g = x.g, o = { type: x.type, lg: g.lg, gid: g.id, sid: g.sid || null, a: g.a, h: g.h, an: g.an, hn: g.hn, st: g.start,
      pick: x.pick, grade: x.l, p: x.p == null ? null : x.p, pr: x.pr == null ? null : x.pr };
    // 2.31: Hitboard's own chance before the price is mixed in (own), the price's chance (q), and pa = 1 when the price is an assumed -110
    { const b = x.type === 'game' ? (x.x || {}) : x; const own = x.type === 'game' ? b.po : b.own, q = x.type === 'game' ? b.mq : b.q;
      if (own != null) o.own = Math.round(own * 1000) / 1000; if (q != null) o.q = Math.round(q * 1000) / 1000;
      if (x.type === 'game' ? (b.px == null && b.po != null) : x.npr) o.pa = 1; }
    if (x.type === 'game') { const b = x.x || {}; o.t = b.t; o.side = b.side || null; o.num = b.num == null ? null : b.num; o.over = b.over == null ? null : b.over;
      if (o.t === 'tot' && o.num == null) { const m = String(x.pick).match(/(Over|Under)\s+([\d.]+)/); if (m) { o.over = m[1] === 'Over'; o.num = +m[2]; } } }
    else { o.cat = attr(x.pk, 'cat'); o.name = attr(x.pk, 'n'); o.team = attr(x.pk, 'team');
      const m = String(x.pick).match(/\b(Over|Under)\s+([\d.]+)/); if (m) { o.over = m[1] === 'Over'; o.num = +m[2]; } }
    return o; };
  return { bar: c.bar && c.bar.l, bets: c.card.filter(x => x && x.g && x.g.start > now && x.p != null).map(toBet) };
});
const res = await page.evaluate(() => {
  const S = __hbEval('S'), kind = __hbEval('kind'), one = __hbEval('one295'), dd = __hbEval('ddFor'), lineFor = __hbEval('lineFor');
  const day = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const out = {}, now = Date.now();
  (S.feed.nfl || []).forEach(g => {
    if (kind(g) !== 'up' || !(g.start > now) || g.start > now + 8 * 864e5) return;
    let o = null; try { o = one(g); } catch (e) {}
    if (!o || !isFinite(o.a) || !isFinite(o.h)) return;
    let best = null; try { const d = dd(g); best = d && d.best ? d.best.pick : null; } catch (e) {}
    let ln = null; try { ln = lineFor(g); } catch (e) {}
    out[g.a + '@' + g.h + '|' + day(g.start)] = { a: o.a, h: o.h, pick: best, line: ln && ln.sp || null, total: ln && ln.tt != null ? ln.tt : null, start: g.start, at: now };
  });
  // the app logs every pick it shows for an upcoming game when it loads (trackPicks); keep the ones for games not started
  // 2.29: form, rest and matchup on every upcoming pick, stamped now that the season's games are loaded
  try { __hbEval('stamp229')(); } catch (e) {}
  try { __hbEval('stamp259')(); } catch (e) {}   // 2.59: the reasons that pointed to a side
  const picks = {};
  (S.log || []).forEach(x => { if (x && x.k && x.st > now && x.res == null) picks[x.k] = x; });
  // every sport: Hitboard's pre-game score for games in the next 2 days (the self-correction compares these with the finals)
  const all = {}, trl = {};
  Object.keys(S.feed || {}).forEach(lg => (S.feed[lg] || []).forEach(g => {
    if (kind(g) !== 'up' || g.start < now || g.start > now + 2 * 864e5) return;
    try { dd(g); } catch (e) {}   // the score needs the game's breakdown worked out first (it was cached only for games on the card)
    let o = null; try { o = one(g); } catch (e) {}
    let sc = null, sx = null; try { const C = __hbEval('feedCalc')(g); sc = C && C.parts309 && C.parts309.sc; sx = C && C.parts309 && C.parts309.sx; } catch (e) {}
    if (lg === 'ncaamb') { try { const P0 = __hbEval('hblPredict')(g); sx = P0 && P0.sx || null; } catch (e) {} }
    // 2.5: college basketball, the learned score and T-Rank's score before they are blended (the GitHub job fits T-Rank's share)
    if (lg === 'ncaamb') { try { const P = __hbEval('hblPredict')(g), t = P && P.tr25; if (t) trl[g.id] = { st: g.start, a: g.a, h: g.h, sid: g.sid || null, bM: +t.bM.toFixed(2), bT: +t.bT.toFixed(2), tM: +t.M.toFixed(2), tT: +t.T.toFixed(2), wm: t.wm, wt: t.wt, at: now }; } catch (e) {} }
    if (o && isFinite(o.a) && isFinite(o.h)) all[g.id] = { lg: g.lg, sid: g.sid || null, a: g.a, h: g.h, pa: Math.round(o.a * 10) / 10, ph: Math.round(o.h * 10) / 10, sca: sc ? Math.round(sc.a * 100) / 100 : 0, sch: sc ? Math.round(sc.h * 100) / 100 : 0, sxa: sx ? Math.round(sx.a * 100) / 100 : 0, sxh: sx ? Math.round(sx.h * 100) / 100 : 0, st: g.start, at: now };
  }));
  return { out, picks, all, trl };
});
// v436: the graded props list (every sport, the next 8 days) and the DraftKings prop lines, so the phone can show Best props at once
// instead of building every player's projection first (up to a minute on a fresh start)
let propsOut = null;
try {
  propsOut = await page.evaluate(async () => {
    const E = __hbEval, S = E('S'), sleep = ms => new Promise(r => setTimeout(r, ms));
    try { E('dkSweep186')(); } catch (e) {}
    await sleep(15000);
    S.gs = 'all'; S.gd = 'week';
    let L = [];
    E('BP429').all = 1;
    for (let i = 0; i < 20; i++) { try { E('_pp293={}'); L = E('propBets293')(E('gdTest')()) || []; } catch (e) { L = []; } if (L.length && !E('_simWait293')) break; await sleep(4000); }
    E('BP429').all = 0;
    const cp = o => { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; } };
    const find = E('find'), now = Date.now(), rnd = (v, d) => v == null || !isFinite(v) ? v : Math.round(v * d) / d;
    // nightly sports: the next 2 days; football: the whole week. Props under 50% are left out (no card or lean uses them)
    const keep = x => { const g = find(x.gid); if (!g || !(g.start > now)) return false; const hz = (x.lg === 'nfl' || x.lg === 'ncaafb') ? 8 * 864e5 : 2 * 864e5; return g.start - now < hz && (x.p >= 0.5 || x.pc >= 0.55); };
    const items = L.filter(x => x && x.gid && x.o && x.o.ln && x.o.ln.base === 'dk' && keep(x)).map(x => {
      const o = x.o, r = o.r || {}, ln = o.ln;
      const leg = cp(x.leg); if (leg) { if (leg.pro) leg.pro = leg.pro.slice(0, 4); if (leg.con) leg.con = leg.con.slice(0, 2); if (leg.p != null) leg.p = rnd(leg.p, 1000); }
      let ro = null; try { ro = E('roleOf240')(x); } catch (e) {} // 2.40: usage (share of the offense, or power-play time) and minutes, logged to test later
      // 2.49: Hitboard's stated chance at the lines around this one, so the phone can grade the prop again when DraftKings moves the line
      let alt; try {
        const st = x.cat === 'pass' ? [3, 8] : /^(rec|rush|crec|crush|cpass)$/.test(x.cat) ? [2, 8] : x.cat === 'npts' ? [1, 5] : [1, 2];
        if (x.src === 'sim' && x.pr != null) { alt = []; for (let k = -st[1]; k <= st[1]; k++) { const v = ln.v + k * st[0]; if (!(v > 0)) continue; const q = k ? E('simPropP293')(x.lg, r, x.cat || o.cat, v, x.dir) : x.pr; if (typeof q === 'number') alt.push([v, rnd(Math.max(.05, Math.min(.95, q)), 1000)]); } if (alt.length < 2) alt = undefined; }
      } catch (e) { alt = undefined; }
      // 2.58: the matchup, backup, workload and trend facts for the card
      let in8; try { in8 = E('intel258')(x); if (!in8.length) in8 = undefined; } catch (e) {}
      return { alt, in8, us: ro && ro.us != null ? rnd(ro.us, 10) : undefined, mn: ro && ro.mn != null ? rnd(ro.mn, 10) : undefined, lg: x.lg, gid: x.gid, cat: x.cat || o.cat, dir: x.dir, p: rnd(x.p, 1000), pr: x.pr != null ? rnd(x.pr, 1000) : undefined, src: x.src, l: x.l, pick: x.pick, mk: x.mk, sum: rnd(x.sum || 0, 10), pn: x.pn, pc: x.pc != null ? rnd(x.pc, 1000) : undefined, q: x.q != null ? rnd(x.q, 1000) : undefined, am: x.am != null ? x.am : undefined, mw: x.mw,
        o: { cat: o.cat, opp: o.opp || '', ln: { v: ln.v, o: ln.o, u: ln.u, base: 'dk' },
             r: { n: r.n, t: r.t, lg: r.lg || x.lg, proj: rnd(r.proj, 100), projTxt: r.projTxt, unit: r.unit, when: r.when, def: r.def && r.def.txt ? { txt: r.def.txt, tag: r.def.tag } : null, pos: r.pos, avgTxt: r.avgTxt, own242: r.own242 != null ? rnd(r.own242, 100) : undefined, fp242: r.fp242, tend: r.tend && r.tend.txt ? { pct: 0, txt: r.tend.txt.slice(0, 3) } : undefined, bo25: r.bo25 != null ? rnd(r.bo25, 1000) : undefined, bo25r: r.bo25r != null ? rnd(r.bo25r, 1000) : undefined } },
        leg };
    });
    const dk = {};
    Object.keys(S.dk186 || {}).forEach(k => { const D = S.dk186[k]; if (!D || !D.by) return; const by = {};
      Object.keys(D.by).forEach(kk => { const v = D.by[kk]; if (!v) return; by[kk] = v.am != null ? { am: v.am, n: v.n } : { ln: v.ln, o: v.o, u: v.u, n: v.n }; });
      dk[k] = { at: D.at, by }; });
    return { at: new Date().toISOString(), items, dk };
  });
} catch (e) { log('capture: props list failed', e.message); }
// 2.41: every DraftKings prop line on the board, picked or not, with Hitboard's projection and its raw chance of the Over.
// log-lines.mjs keeps and grades them. Rows: [lg, cat, name, team, sid, start, line, over price, under price, projection, over chance, usage, minutes, Hitboard's own projection, outside projection]
try {
  const rows = await page.evaluate(() => {
    const E = __hbEval, S = E('S'), kind = E('kind'), norm = E('normName'), now = Date.now(), out = [], M = {};
    const r = (v, d) => v == null || !isFinite(v) ? null : Math.round(v * d) / d;
    const need = {}; Object.keys(S.dk186 || {}).forEach(k => Object.keys((S.dk186[k] || {}).by || {}).forEach(q => { need[k.split('|')[0] + '|' + q.split('|')[0]] = 1; }));
    Object.keys(need).forEach(k => { const [lg, cat] = k.split('|'); if (cat === 'td' || cat === 'hg') return; let R = []; try { R = E('pbRows')(lg, cat) || []; } catch (e) {} R.forEach(o => { if (o && o.r) (M[k + '|' + norm(o.r.n)] = M[k + '|' + norm(o.r.n)] || []).push(o); }); });
    Object.keys(S.dk186 || {}).forEach(k => {
      const [lg, sid] = k.split('|'), D = S.dk186[k]; if (!D || !D.by || now - D.at > 36e5) return;
      const g = (S.feed[lg] || []).find(x => String(x.sid) === sid); if (!g || kind(g) !== 'up' || !(g.start > now)) return;
      Object.keys(D.by).forEach(q => {
        const v = D.by[q], cat = q.split('|')[0]; if (!v || v.ln == null || cat === 'td' || cat === 'hg') return;
        // 2.49: his projection for THIS game, not his next one
        const c = M[lg + '|' + cat + '|' + norm(v.n)] || [], o = c.find(z => !z.opp || z.opp === g.a || z.opp === g.h) || (/^(nfl|nba|nhl)$/.test(lg) ? null : c[0]), R = o && o.r; let pO = null, ro = null;
        if (R) { try { pO = E('simPropP293')(lg, R, cat, v.ln, 'Over'); } catch (e) {} try { ro = E('role240')(lg, R.n, R.t, cat, g); } catch (e) {} }
        out.push([lg, cat, v.n, R ? R.t : '', sid, g.start, v.ln, v.o == null ? null : v.o, v.u == null ? null : v.u, R ? r(R.proj, 100) : null, r(pO, 1000), ro ? r(ro.us, 10) : null, ro ? r(ro.mn, 10) : null, R ? r(R.own242, 100) : null, R ? r(R.fp242, 10) : null]);
      });
    });
    return out;
  });
  fs.writeFileSync(path.join(OUT, 'lines_now.tmp'), JSON.stringify(rows));
  log('capture: every DraftKings prop line', rows.length, '·', rows.filter(x => x[10] != null).length, 'with a Hitboard chance');
} catch (e) { log('capture: prop lines failed', e.message); }
// v445: every prop Hitboard grades at 55%+ is logged before its game (the last pre-game read is kept) and graded from ESPN's box
// score once the game is final, here in the app itself (the same box-score reading the phone uses to track props live).
// props_log.json { at, props: { "<gid>|<cat>|<player>|<dir>": { lg, gid, sid, cat, n, t, dir, ln, p, l, st, res?, act? } } }
// res: W hit, L missed, P push, V did not play (not counted). Graded entries are kept 180 days.
let propsLog = null;
try {
  let prevLog = {};
  if (PREV) { try { prevLog = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'props_log.json'), 'utf8')).props || {}; } catch (e) { log('capture: no previous props log'); } }
  const items = ((propsOut && propsOut.items) || []).filter(x => x.p >= 0.55 || x.pc >= 0.55).map(x => ({ am: x.am, q: x.q, pc: x.pc, mw: x.mw, lg: x.lg, gid: x.gid, cat: x.cat, n: x.o && x.o.r && x.o.r.n, t: x.o && x.o.r && x.o.r.t, dir: x.dir, ln: x.o && x.o.ln && x.o.ln.v, p: x.p, pr: x.pr, l: x.l, pn: x.pn,
    us: x.us, mn: x.mn,
    v: 239, // 2.39: made after the projection fix (calibrate.mjs counts older props a quarter)
    pj: x.o && x.o.r && typeof x.o.r.proj === 'number' ? Math.round(x.o.r.proj * 100) / 100 : null, bo: x.o && x.o.r && x.o.r.bo25 != null ? Math.round(x.o.r.bo25 * 1000) / 1000 : null, bor: x.o && x.o.r && x.o.r.bo25r != null ? Math.round(x.o.r.bo25r * 1000) / 1000 : null }));
  propsLog = await page.evaluate(async ({ prevLog, items }) => {
    const E = __hbEval, find = E('find'), kind = E('kind'), now = Date.now(), L = {};
    const norm = E('normName');
    Object.keys(prevLog).forEach(k => { const x = prevLog[k]; if (x && x.st && now - x.st < 180 * 864e5) L[k] = x; });
    let added = 0;
    items.forEach(x => {
      const g = find(x.gid); if (!g || !(g.start > now) || x.ln == null || !x.n) return;
      const k = x.gid + '|' + x.cat + '|' + norm(x.n) + '|' + x.dir;
      if (L[k] && L[k].res) return;
      if (!L[k]) added++;
      L[k] = { lg: x.lg, gid: x.gid, sid: g.sid || null, cat: x.cat, n: x.n, t: x.t || '', dir: x.dir, ln: x.ln, p: x.p, pr: x.pr != null ? x.pr : x.p, l: x.l, st: g.start };
      // 2.31: DraftKings' real price (am; none for NFL props), the chance it implies (q), Hitboard's chance before the mix (pc), the price's share (mw)
      ['am', 'q', 'pc', 'mw'].forEach(f => { if (x[f] != null) L[k][f] = x[f]; });
      if (x.v) L[k].v = x.v; if (x.us != null) L[k].us = x.us; if (x.mn != null) L[k].mn = x.mn;
      if (x.pj != null) L[k].pj = x.pj; if (x.bo != null) L[k].bo = x.bo; if (x.bor != null) L[k].bor = x.bor;
    });
    // grade: one box score per finished game
    const ESPN = E('ESPN'), want = {};
    Object.keys(L).forEach(k => { const x = L[k]; if (x.res || !x.sid || !(x.st < now - 2 * 36e5)) return; (want[x.lg + '|' + x.sid] = want[x.lg + '|' + x.sid] || []).push(k); });
    let graded = 0, boxes = 0, notFinal = 0;
    const keys = Object.keys(want).slice(0, 80);
    for (let i = 0; i < keys.length; i += 6) {
      await Promise.all(keys.slice(i, i + 6).map(async gk => {
        const [lg, sid] = gk.split('|');
        let j = null; try { const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/' + ESPN[lg] + '/summary?event=' + encodeURIComponent(sid)); j = r.ok ? await r.json() : null; } catch (e) { j = null; }
        if (!j) return;
        let fin = false; try { const c = j.header.competitions[0]; fin = !!(c.status && c.status.type && c.status.type.completed); } catch (e) {}
        if (!fin) { notFinal++; return; }
        boxes++;
        let B = null;
        try { B = lg === 'nfl' ? { P: E('trkParseBox')(j) } : lg === 'nhl' ? { P: E('trkParseNhl')(j) } : lg === 'mlb' ? { P: E('trkParseMlb')(j) } : E('trkBox')(lg, j); } catch (e) { B = null; }
        if (!B) return;
        want[gk].forEach(k => {
          const x = L[k]; let v = null;
          try { v = E('trkValue')({ lg: x.lg, cat: x.cat, n: x.n, t: x.t }, B); } catch (e) { v = null; }
          // football: a player missing from every box-score table did not play (a book voids his prop), so it is not counted
          if (x.lg === 'nfl' && B.P && !B.P[norm(x.n)]) { try { if (!B.P[E('fxKey')(x.n, x.t)]) v = 'void'; } catch (e) { v = 'void'; } }
          if (v === 'void') { x.res = 'V'; graded++; return; }
          if (v == null || !isFinite(v)) { if (now - x.st > 3 * 864e5) { x.res = 'V'; graded++; } return; }
          x.act = v; x.res = v === x.ln ? 'P' : ((x.dir === 'Over') === (v > x.ln) ? 'W' : 'L'); graded++;
        });
      }));
    }
    return { at: new Date().toISOString(), props: L, added, graded, boxes, notFinal, waiting: Object.keys(want).length };
  }, { prevLog, items });
} catch (e) { log('capture: props log failed', e.message); }
// v437: each upcoming game's full breakdown, so the phone can show Best bets without working every game out first
let gamesOut = null;
try {
  gamesOut = await page.evaluate(async () => {
    const E = __hbEval, S = E('S'), kind = E('kind'), now = Date.now(), out = {};
    let n = 0;
    for (const lg of Object.keys(S.feed || {})) for (const g of (S.feed[lg] || [])) {
      if (kind(g) !== 'up' || !(g.start > now)) continue;
      const hz = (lg === 'nfl' || lg === 'ncaafb') ? 8 * 864e5 : 2 * 864e5; if (g.start - now > hz) continue;
      let d; try { d = E('ddCached')(g); if (d === undefined) d = E('ddFor')(g); } catch (e) { d = null; }
      if (!d || !d.mk || !d.mk.length) continue;
      let c = null; try { c = JSON.parse(JSON.stringify(d)); } catch (e) { c = null; } if (!c) continue;
      out[g.id] = { sig: E('sig437')(g), d: c }; try { if (E('noWx238')(g)) out[g.id].nw = 1; } catch (e) {} n++; // 2.38: nw = made without the weather forecast
      if (n % 20 === 0) await new Promise(r => setTimeout(r, 0));
    }
    return { at: new Date().toISOString(), games: out };
  });
} catch (e) { log('capture: game breakdowns failed', e.message); }
await browser.close();
if (propsLog && propsLog.props) {
  const P = propsLog.props, all = Object.values(P), W = all.filter(x => x.res === 'W').length, Ls = all.filter(x => x.res === 'L').length;
  fs.writeFileSync(path.join(OUT, 'props_log.json'), JSON.stringify({ at: propsLog.at, props: P }));
  log('capture: props log', all.length, 'props (', propsLog.added, 'new,', propsLog.graded, 'graded this run from', propsLog.boxes, 'box scores,', propsLog.notFinal, 'games not final ) ·', W + '-' + Ls, 'all time');
}
if (propsOut && propsOut.items && propsOut.items.length) {
  fs.writeFileSync(path.join(OUT, 'props.json'), JSON.stringify(propsOut));
  const byLg = {}; propsOut.items.forEach(x => { byLg[x.lg] = (byLg[x.lg] || 0) + 1; });
  log('capture: props list', propsOut.items.length, 'graded props', JSON.stringify(byLg), '·', Object.keys(propsOut.dk).length, 'games with DraftKings prop lines');
} else log('capture: props list empty, the previous props.json is kept');
if (gamesOut && Object.keys(gamesOut.games).length) {
  fs.writeFileSync(path.join(OUT, 'games.json'), JSON.stringify(gamesOut));
  const byLg = {}; Object.keys(gamesOut.games).forEach(k => { const lg = k.split(':')[0]; byLg[lg] = (byLg[lg] || 0) + 1; });
  log('capture: game breakdowns', Object.keys(gamesOut.games).length, JSON.stringify(byLg));
}

const got = res.out;
// keep entries for games that have started; replace upcoming ones with today's numbers
const games = {};
const now = Date.now();
Object.keys(prev).forEach(k => { const p = prev[k]; if (p.start && p.start <= now && now - p.start < 400 * 864e5) games[k] = p; });
Object.keys(got).forEach(k => { games[k] = got[k]; });
fs.writeFileSync(path.join(OUT, 'pred_nfl.json'), JSON.stringify({ at: new Date().toISOString(), games }));
log('capture: saved', Object.keys(got).length, 'upcoming games,', Object.keys(games).length, 'in all');

// picks: entries for games that started in the last 10 days stay as they were before kickoff; upcoming ones are replaced
const allPicks = {};
Object.keys(prevPicks).forEach(k => { const p = prevPicks[k]; if (p && p.st && p.st <= now && now - p.st < 10 * 864e5) allPicks[k] = p; });
// v450: closing lines. Each run logs upcoming picks from scratch, so the first line seen for a pick (num0, op for winners, at0)
// is carried over from the previous run while the pick stays on the same side; at kickoff the entry freezes with the closing line (cl, cp).
Object.keys(res.picks).forEach(k => {
  const x = res.picks[k], o = prevPicks[k];
  if (o && x && o.side === x.side && o.over === x.over && !(o.st && o.st <= now)) {
    if (o.num0 != null) x.num0 = o.num0; else if (o.num != null) x.num0 = o.num;
    if (o.op != null) x.op = o.op;
    x.at0 = o.at0 || o.at || x.at;
  } else if (x) { if (x.num0 == null && x.num != null) x.num0 = x.num; x.at0 = x.at; }
  allPicks[k] = x;
});
fs.writeFileSync(path.join(OUT, 'picks_log.json'), JSON.stringify({ at: new Date().toISOString(), picks: allPicks }));
log('capture: saved', Object.keys(res.picks).length, 'upcoming picks,', Object.keys(allPicks).length, 'in all');

// the Best bets record: kept forever. Bets for games that have started stay as they were; for games still to come the
// record holds whatever is on today's card at this run (the last run before a game decides it). Graded by grade-record.mjs.
let prevRec = {};
if (PREV) { try { prevRec = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'record.json'), 'utf8')); prevRec = prevRec.bets || {}; } catch (e) { prevRec = {}; log('capture: no previous record file'); } }
const bets = {};
Object.keys(prevRec).forEach(k => { const b = prevRec[k]; if (b && (b.st <= now || b.res)) bets[k] = b; else if (b && !card) bets[k] = b; });
if (card) card.bets.forEach(b => { const k = b.gid + '|' + b.pick; const old = prevRec[k]; bets[k] = Object.assign({ k, first: old && old.first || now }, b, { last: now, res: null }); });
fs.writeFileSync(path.join(OUT, 'record.json'), JSON.stringify({ at: new Date().toISOString(), bar: card && card.bar || null, bets }));
log('capture: Best bets card', card ? card.bets.length + ' upcoming bets (bar ' + card.bar + ')' : 'not read', '·', Object.keys(bets).length, 'bets in the record');

// every sport's pre-game scores: kept 120 days; a game's last capture before it starts is the one that counts
const allG = {};
Object.keys(prevAll).forEach(k => { const x = prevAll[k]; if (x && (x.st > now || now - x.st < 120 * 864e5)) allG[k] = x; });
Object.keys(res.all || {}).forEach(k => { allG[k] = res.all[k]; });
fs.writeFileSync(path.join(OUT, 'pred_all.json'), JSON.stringify({ at: new Date().toISOString(), games: allG }));
// 2.5: T-Rank log (college basketball): the last pre-game read of each game is kept 120 days; graded in scripts/calibrate.mjs
{
  let prevT = {};
  if (PREV) { try { prevT = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'trank_log.json'), 'utf8')).games || {}; } catch (e) { log('capture: no previous T-Rank log'); } }
  const T = {}, now = Date.now();
  Object.keys(prevT).forEach(k => { const x = prevT[k]; if (x && x.st && now - x.st < 120 * 864e5) T[k] = x; });
  Object.keys(res.trl || {}).forEach(k => { const x = res.trl[k]; if (x.st > now) T[k] = x; });
  fs.writeFileSync(path.join(OUT, 'trank_log.json'), JSON.stringify({ at: new Date().toISOString(), games: T }));
  log('capture: T-Rank log', Object.keys(res.trl || {}).length, 'upcoming college basketball games,', Object.keys(T).length, 'kept');
}
log('capture: pre-game scores', Object.keys(res.all || {}).length, 'upcoming,', Object.keys(allG).length, 'kept');
