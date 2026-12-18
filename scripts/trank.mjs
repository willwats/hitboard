// Hitboard: college basketball team ratings from Bart Torvik's T-Rank (barttorvik.com), matched to ESPN's team ids.
// Runs on GitHub's servers from .github/workflows/data.yml (the phone cannot read barttorvik.com directly).
//   usage: node scripts/trank.mjs <out-dir>
//   writes <out-dir>/trank.json { at, yr, avgO, avgT, hca, n, teams: { <ESPN team id>: { n, ab, o, d, t, rk } }, byAb: { <ESPN abbr>: id } }
//   o / d: adjusted points scored / allowed per 100 possessions against an average team; t: adjusted possessions per 40 minutes.
import fs from 'node:fs';
import path from 'node:path';
const OUT = process.argv[2] || '.';
fs.mkdirSync(OUT, { recursive: true });
const UA = 'Mozilla/5.0 (compatible; hitboard-data/1.0; +https://github.com/willwats/hitboard)';
const now = new Date();
const yr = now.getUTCMonth() >= 6 ? now.getUTCFullYear() + 1 : now.getUTCFullYear(); // the season is named for the year it ends
const get = async (u, kind) => { const r = await fetch(u, { headers: { 'user-agent': UA } }); if (!r.ok) throw new Error(u + ' ' + r.status); return kind === 'text' ? r.text() : r.json(); };
// T-Rank's names differ from ESPN's for these schools (ESPN abbreviation -> T-Rank name)
const ALIAS = { AMER: 'American', APP: 'Appalachian St.', CBU: 'Cal Baptist', FIU: 'FIU', GRAM: 'Grambling St.', IUIN: 'IU Indy', KC: 'UMKC',
  NOLA: 'New Orleans', LIU: 'LIU', 'L-MD': 'Loyola MD', MCN: 'McNeese St.', 'M-OH': 'Miami OH', MIA: 'Miami FL', NICH: 'Nicholls St.', MISS: 'Mississippi',
  OMA: 'Nebraska Omaha', PENN: 'Penn', QUC: 'Queens', SELA: 'Southeastern Louisiana', SHSU: 'Sam Houston St.', SJSU: 'San Jose St.', SEA: 'Seattle',
  UPST: 'USC Upstate', AMCC: 'Texas A&M Corpus Chris', UALB: 'Albany', CONN: 'Connecticut', UIC: 'Illinois Chicago', ULM: 'Louisiana Monroe', UTM: 'Tennessee Martin' };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[.'’]/g, '').replace(/-/g, ' ')
  .replace(/\bst\b/g, 'state').replace(/\bsaint\b/g, 'st').replace(/\s+/g, ' ').trim();
const csv = t => { const rows = []; for (const line of t.split(/\r?\n/)) { if (!line.trim()) continue; const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); rows.push(out); } return rows; };
try {
  const rows = csv(await get(`https://barttorvik.com/${yr}_team_results.csv`, 'text'));
  const head = rows[0].map(h => h.trim().toLowerCase());
  const ix = k => head.indexOf(k);
  const iT = ix('team'), iO = ix('adjoe'), iD = ix('adjde'), iTe = ix('adjt'), iR = ix('rank');
  if (iT < 0 || iO < 0 || iD < 0 || iTe < 0) throw new Error('T-Rank columns changed: ' + head.join(','));
  const TR = rows.slice(1).map(r => ({ n: r[iT], o: +r[iO], d: +r[iD], t: +r[iTe], rk: +r[iR] })).filter(x => x.n && isFinite(x.o) && isFinite(x.d) && isFinite(x.t));
  if (TR.length < 300) throw new Error('only ' + TR.length + ' T-Rank teams');
  const byName = {}; TR.forEach(x => { byName[norm(x.n)] = x; });
  const espn = await get('https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams?limit=500&groups=50');
  const E = espn.sports[0].leagues[0].teams.map(x => x.team);
  const teams = {}, byAb = {}, miss = [];
  E.forEach(t => {
    const x = (ALIAS[t.abbreviation] && byName[norm(ALIAS[t.abbreviation])]) || byName[norm(t.location)] || byName[norm(t.shortDisplayName)];
    if (!x) { miss.push(t.abbreviation + ' ' + t.location); return; }
    teams[t.id] = { n: x.n, ab: t.abbreviation, o: Math.round(x.o * 100) / 100, d: Math.round(x.d * 100) / 100, t: Math.round(x.t * 100) / 100, rk: x.rk };
    byAb[t.abbreviation] = t.id;
  });
  const avg = k => TR.reduce((s, x) => s + x[k], 0) / TR.length;
  // home edge: about 3 points in college basketball, applied as +2.1% to the home side's scoring and -2.1% to the visitor's
  const out = { at: now.toISOString(), yr, avgO: Math.round(avg('o') * 100) / 100, avgT: Math.round(avg('t') * 100) / 100, hca: 0.021, n: Object.keys(teams).length, teams, byAb };
  fs.writeFileSync(path.join(OUT, 'trank.json'), JSON.stringify(out));
  console.log('trank:', out.n, 'ESPN teams matched of', E.length, '· T-Rank teams', TR.length, '· avg O', out.avgO, 'tempo', out.avgT, miss.length ? '· unmatched ' + miss.join(', ') : '');
} catch (e) {
  console.log('trank: failed,', e.message, '(the previous trank.json stays on the data branch)');
}
