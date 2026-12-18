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
let done = false;
try {
  if (process.env.TRANK_FORCE_BPI) throw new Error('T-Rank skipped (TRANK_FORCE_BPI)');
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
  const out = { at: now.toISOString(), yr, avgO: Math.round(avg('o') * 100) / 100, avgT: Math.round(avg('t') * 100) / 100, hca: 0.021, src: 'trank', n: Object.keys(teams).length, teams, byAb };
  fs.writeFileSync(path.join(OUT, 'trank.json'), JSON.stringify(out));
  console.log('trank:', out.n, 'ESPN teams matched of', E.length, '· T-Rank teams', TR.length, '· avg O', out.avgO, 'tempo', out.avgT, miss.length ? '· unmatched ' + miss.join(', ') : '');
  done = true;
} catch (e) {
  console.log('trank: T-Rank failed,', e.message);
}
// 2.7: barttorvik.com answers 403 to GitHub's servers. Then ESPN's BPI is used instead: offense and defense in points per 70
// possessions against an average team, turned into points per 100 around T-Rank's last average (or 107). BPI has no tempo, so
// each team keeps its last T-Rank tempo when one is known (the previous trank.json on the data branch), else the average.
if (!done) {
  try {
    let prev = null;
    try { prev = JSON.parse(fs.readFileSync(path.join(OUT, 'trank.json'), 'utf8')); } catch (e) {}
    if (!prev) { try { prev = await get('https://raw.githubusercontent.com/willwats/hitboard/data/trank.json?x=' + Date.now()); } catch (e) { prev = null; } }
    const tempo = {}; let avgO = 107, avgT = 68;
    if (prev && prev.teams) { Object.keys(prev.teams).forEach(id => { const x = prev.teams[id]; if (x && x.t > 0) tempo[id] = x.tt || x.t; }); if (prev.avgO > 0) avgO = prev.avgO; if (prev.avgT > 0) avgT = prev.avgT; }
    const j = await get('https://site.web.api.espn.com/apis/fitt/v3/sports/basketball/mens-college-basketball/powerindex?region=us&lang=en&limit=500');
    const names = ((j.categories || []).find(c => c.name === 'bpi') || {}).names || [];
    const iB = names.indexOf('bpi'), iR = names.indexOf('bpirank'), iO = names.indexOf('bpioffense'), iD = names.indexOf('bpidefense');
    if (iO < 0 || iD < 0) throw new Error('BPI columns changed: ' + names.join(','));
    const teams = {}, byAb = {};
    (j.teams || []).forEach(x => {
      const t = x.team || {}, c = (x.categories || []).find(q => q.name === 'bpi'), v = c && c.values; if (!t.id || !v) return;
      const off = +v[iO], def = +v[iD]; if (!isFinite(off) || !isFinite(def)) return;
      teams[t.id] = { n: t.shortDisplayName || t.displayName, ab: t.abbreviation, o: Math.round((avgO + off * 100 / 70) * 100) / 100, d: Math.round((avgO - def * 100 / 70) * 100) / 100,
        t: tempo[t.id] || avgT, rk: iR >= 0 && isFinite(+v[iR]) ? +v[iR] : null };
      if (tempo[t.id]) teams[t.id].tt = tempo[t.id];
      byAb[t.abbreviation] = t.id;
    });
    const n = Object.keys(teams).length; if (n < 300) throw new Error('only ' + n + ' BPI teams');
    const out = { at: now.toISOString(), yr, avgO, avgT, hca: 0.021, src: 'bpi', n, teams, byAb };
    fs.writeFileSync(path.join(OUT, 'trank.json'), JSON.stringify(out));
    console.log('trank: used ESPN BPI instead,', n, 'teams ·', Object.keys(tempo).length, 'with a T-Rank tempo');
  } catch (e) {
    console.log('trank: BPI failed too,', e.message, '(the previous trank.json stays on the data branch)');
  }
}
