// Hitboard: the last check on the props list before phones get it (2.50). Runs on GitHub after capture-preds.mjs.
// It shares no matching code with the app. It asks ESPN again and, for each prop, checks that:
//   game      the game is on ESPN's schedule at that time and has not started
//   opponent  the prop's opponent is the other team in that game
//   player    he is on the current roster of the team the prop gives him
//   injury    ESPN does not list him as out
//   line      DraftKings has this prop on the board for that game (a moved line is counted, and the phone grades it again)
// A prop that fails is removed. When ESPN does not answer for a game its props stay and are counted as unchecked.
//
//   usage: node scripts/verify-props.mjs <out-dir> [prev-dir]
//   changes <out-dir>/props.json   (items, chk: { at, n, ok, moved, removed, unchecked, why })
//   writes  <out-dir>/checks.json  { at, runs: [ { at, n, ok, moved, removed, unchecked, why, list } ] }  the last 14 days
import fs from 'node:fs';
import path from 'node:path';
import { norm } from './box-stats.mjs';

const [, , OUT = 'out', PREV = ''] = process.argv, now = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const rd = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const SP = { nfl: ['football', 'nfl'], nba: ['basketball', 'nba'], nhl: ['hockey', 'nhl'], ncaafb: ['football', 'college-football'], ncaamb: ['basketball', 'mens-college-basketball'] };
const TY = {
  pass: /^total passing yards/i, rush: /^total rushing yards/i, rec: /^total receiving yards/i, recp: /^total receptions/i,
  cpass: /^total passing yards/i, crush: /^total rushing yards/i, crec: /^total receiving yards/i,
  npts: /^total points( \(|$)/i, nreb: /^total rebounds( \(|$)/i, nast: /^total assists( \(|$)/i, ntpm: /^total (3|three)[- ]?point/i,
  hp: /^total points( \(|$)/i, ha: /^total assists( \(|$)/i, hs: /shots on goal/i, hsv: /saves/i,
};
const get = async u => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) }); if (r.ok) return await r.json(); if (r.status === 404) return null; } catch (e) {} await new Promise(r => setTimeout(r, 800 * (i + 1))); } return null; };
// the app and ESPN shorten some teams differently (SAS and SA); both are read as one
const AL = { SAS: 'SA', GSW: 'GS', NYK: 'NY', NOP: 'NO', WAS: 'WSH', UTAH: 'UTA', PHO: 'PHX', BK: 'BKN', CHO: 'CHA', JAC: 'JAX', LA: 'LAR', TBL: 'TB', LAK: 'LAR', NJD: 'NJ', SJS: 'SJ', MON: 'MTL', WPG: 'WPG', CLB: 'CBJ' }, ca = t => AL[String(t || '').toUpperCase()] || String(t || '').toUpperCase();
const memo = {}, once = (k, f) => memo[k] = memo[k] || f();
const day = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t)).replace(/-/g, '');
const site = lg => `https://site.api.espn.com/apis/site/v2/sports/${SP[lg].join('/')}`;

const board = (lg, d) => once(`b|${lg}|${d}`, () => get(`${site(lg)}/scoreboard?dates=${d}&limit=400${lg === 'ncaafb' ? '&groups=80' : lg === 'ncaamb' ? '&groups=50' : ''}`));
const roster = (lg, id) => once(`r|${lg}|${id}`, async () => {
  const j = await get(`${site(lg)}/teams/${id}/roster`); if (!j || !j.athletes) return null;
  const ids = {}; j.athletes.forEach(a => (a.items || [a]).forEach(p => { if (p && p.id) ids[p.id] = [norm(p.displayName || ''), norm(p.fullName || '')]; })); return Object.keys(ids).length ? ids : null;
});
const hurt = lg => once(`i|${lg}`, async () => { const j = await get(`${site(lg)}/injuries`), out = {}; ((j && j.injuries) || []).forEach(t => (t.injuries || []).forEach(x => { if (/^(out|injured reserve|suspension)$/i.test(x.status || '') && x.athlete) out[t.id + '|' + norm(x.athlete.displayName || '')] = x.status; })); return out; });
const props = (lg, sid) => once(`p|${lg}|${sid}`, async () => {
  const b = `https://sports.core.api.espn.com/v2/sports/${SP[lg][0]}/leagues/${SP[lg][1]}/events/${sid}/competitions/${sid}/odds/100/propBets?limit=1000&page=`, L = {}; let pages = 1;
  for (let p = 1; p <= pages; p++) {
    const j = await get(b + p); if (!j || !j.items) return null; pages = Math.min(6, j.pageCount || 1);
    j.items.forEach(it => { const id = ((it.athlete && it.athlete.$ref) || '').match(/athletes\/(\d+)/), n = (it.type && it.type.name) || ''; if (!id) return; const c = (it.current && it.current.target) || {}, v = c.value != null ? c.value : it.odds && it.odds.total && it.odds.total.value; (L[id[1]] = L[id[1]] || []).push([n, v == null ? null : +v]); });
  }
  return Object.keys(L).length ? L : null;
});

const file = path.join(OUT, 'props.json'), P = rd(file);
if (!P || !P.items) { log('verify: no props list'); process.exit(0); }
const verdict = async x => {
  const lg = x.lg, m = /^[^:]+:([^@]+)@([^:]+):(.+)$/.exec(x.gid || ''); if (!SP[lg] || !m) return ['fail', 'game'];
  const [, a, h, iso] = m, st = Date.parse(iso), t = ca(x.o && x.o.r && x.o.r.t), opp = ca(x.o && x.o.opp);
  if (!(st > now)) return ['fail', 'game'];
  const j = await board(lg, day(st)); if (!j || !j.events) return ['skip'];
  const ev = j.events.find(e => { const c = e.competitions[0].competitors, ab = s => ((c.find(q => q.homeAway === s) || {}).team || {}).abbreviation; return ca(ab('away')) === ca(a) && ca(ab('home')) === ca(h) && Math.abs(Date.parse(e.date) - st) < 36e5; });
  if (!ev || ev.status.type.state !== 'pre' || /postponed|canceled/i.test(ev.status.type.name || '')) return ['fail', 'game'];
  const T = {}; ev.competitions[0].competitors.forEach(c => { T[ca(c.homeAway === 'home' ? h : a)] = c.team.id; });
  if (!T[t] || !T[opp] || T[t] === T[opp]) return ['fail', 'opponent'];
  const R = await roster(lg, T[t]); if (!R) return ['skip'];
  const nm = norm(x.o.r.n), id = Object.keys(R).find(k => R[k].includes(nm)); if (!id) return ['fail', 'player'];
  if ((await hurt(lg))[T[t] + '|' + nm]) return ['fail', 'injury'];
  const L = await props(lg, ev.id); if (!L) return ['skip'];
  const mine = (L[id] || []).filter(q => TY[x.cat] && TY[x.cat].test(q[0]) && !/milestone|quarter|half|period/i.test(q[0]));
  if (!mine.length) return ['fail', 'line'];
  return mine.some(q => q[1] === +x.o.ln.v) ? ['ok'] : ['moved'];
};
const res = []; for (let i = 0; i < P.items.length; i += 12) res.push(...await Promise.all(P.items.slice(i, i + 12).map(x => verdict(x).catch(e => ['skip', e.message]))));
const cnt = k => res.filter(r => r[0] === k).length, why = {}, list = [];
res.forEach((r, i) => { if (r[0] === 'fail') { why[r[1]] = (why[r[1]] || 0) + 1; list.push(`${r[1]}: ${P.items[i].pick} (${P.items[i].gid})`); } });
const chk = { at: new Date().toISOString(), n: P.items.length, ok: cnt('ok') + cnt('moved'), moved: cnt('moved'), removed: cnt('fail'), unchecked: cnt('skip'), why };
P.items = P.items.filter((x, i) => res[i][0] !== 'fail'); P.chk = chk;
fs.writeFileSync(file, JSON.stringify(P));
const old = ((PREV && rd(path.join(PREV, 'checks.json'))) || {}).runs || [];
fs.writeFileSync(path.join(OUT, 'checks.json'), JSON.stringify({ at: chk.at, runs: old.filter(r => now - Date.parse(r.at) < 14 * 864e5).concat([{ ...chk, list: list.slice(0, 60) }]) }));
log('verify:', JSON.stringify(chk)); list.slice(0, 40).forEach(l => log('  removed', l));
