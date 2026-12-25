// Hitboard: reads players' numbers from an ESPN box score (used by grade-record.mjs and log-lines.mjs)
export const norm = s => String(s || '').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();
export const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const first = v => { const m = String(v || '').match(/^(\d+)/); return m ? +m[1] : 0; };

// every player's box score line: name -> { group: { label: value } }
export function players(j) {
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
export function statOf(o, cat) {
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

