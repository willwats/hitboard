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

// one-off check: can this machine read DraftKings' own odds data? (HB_DKCHECK=1)
if (process.env.HB_DKCHECK) {
  const urls = ['https://sportsbook-nash.draftkings.com/api/sportscontent/dkusnj/v1/leagues/88808',
    'https://sportsbook-nash.draftkings.com/api/sportscontent/dkusnj/v1/events/34118146/categories/1000',
    'https://sportsbook.draftkings.com/event/34118146'];
  for (const u of urls) { try { const r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json, text/plain, */*' } }); const t = await r.text();
    log('dkcheck', r.status, u.slice(8, 90), 'len', t.length, t.slice(0, 160).replace(/\s+/g, ' ')); } catch (e) { log('dkcheck error', u.slice(8, 90), e.message); } }
}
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
  return { bar: c.bar && c.bar.l, bets: c.card.filter(x => x && x.g && x.g.start > now).map(x => {
    const g = x.g, o = { type: x.type, lg: g.lg, gid: g.id, sid: g.sid || null, a: g.a, h: g.h, an: g.an, hn: g.hn, st: g.start,
      pick: x.pick, grade: x.l, p: x.p == null ? null : x.p, pr: x.pr == null ? null : x.pr };
    if (x.type === 'game') { const b = x.x || {}; o.t = b.t; o.side = b.side || null; o.num = b.num == null ? null : b.num; o.over = b.over == null ? null : b.over;
      if (o.t === 'tot' && o.num == null) { const m = String(x.pick).match(/(Over|Under)\s+([\d.]+)/); if (m) { o.over = m[1] === 'Over'; o.num = +m[2]; } } }
    else { o.cat = attr(x.pk, 'cat'); o.name = attr(x.pk, 'n'); o.team = attr(x.pk, 'team');
      const m = String(x.pick).match(/\b(Over|Under)\s+([\d.]+)/); if (m) { o.over = m[1] === 'Over'; o.num = +m[2]; } }
    return o; }) };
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
  const picks = {};
  (S.log || []).forEach(x => { if (x && x.k && x.st > now && x.res == null) picks[x.k] = x; });
  // every sport: Hitboard's pre-game score for games in the next 2 days (the self-correction compares these with the finals)
  const all = {};
  Object.keys(S.feed || {}).forEach(lg => (S.feed[lg] || []).forEach(g => {
    if (kind(g) !== 'up' || g.start < now || g.start > now + 2 * 864e5) return;
    try { dd(g); } catch (e) {}   // the score needs the game's breakdown worked out first (it was cached only for games on the card)
    let o = null; try { o = one(g); } catch (e) {}
    let sc = null; try { const C = __hbEval('feedCalc')(g); sc = C && C.parts309 && C.parts309.sc; } catch (e) {}
    if (o && isFinite(o.a) && isFinite(o.h)) all[g.id] = { lg: g.lg, sid: g.sid || null, a: g.a, h: g.h, pa: Math.round(o.a * 10) / 10, ph: Math.round(o.h * 10) / 10, sca: sc ? Math.round(sc.a * 100) / 100 : 0, sch: sc ? Math.round(sc.h * 100) / 100 : 0, st: g.start, at: now };
  }));
  return { out, picks, all };
});
await browser.close();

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
Object.keys(res.picks).forEach(k => { allPicks[k] = res.picks[k]; });
fs.writeFileSync(path.join(OUT, 'picks_log.json'), JSON.stringify({ at: new Date().toISOString(), picks: allPicks }));
log('capture: saved', Object.keys(res.picks).length, 'upcoming picks,', Object.keys(allPicks).length, 'in all');

// the Best bets record: kept forever. Bets for games that have started stay as they were; for games still to come the
// record holds whatever is on today's card at this run (the last run before a game decides it). Graded by grade-record.mjs.
let prevRec = {};
if (PREV) { try { prevRec = JSON.parse(fs.readFileSync(path.join(path.dirname(PREV), 'record.json'), 'utf8')).bets || {}; } catch (e) { log('capture: no previous record file'); } }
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
log('capture: pre-game scores', Object.keys(res.all || {}).length, 'upcoming,', Object.keys(allG).length, 'kept');
