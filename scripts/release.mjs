#!/usr/bin/env node
// One command keeps every version marker in step:  node scripts/release.mjs 2.1
// - sw.js            const V='hitboard-2.1'   (the phone updates whenever this changes; it is never compared as a number)
// - index.html       var BUILD='2.1, Dec 17'  (the label at the bottom of the app)
// With no number it adds 1 to the last part of the current version (2.0 -> 2.1, 2.9 -> 2.10).
// Numbering restarted at 2.0 on Dec 17, 2026 (after v453); the old v1–v453 history is in the changelog.
import fs from 'node:fs';
const sw = fs.readFileSync('sw.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const cur = (sw.match(/hitboard-v?(\d+(?:\.\d+)*)/) || [0, '2.0'])[1];
const bump = v => { const p = String(v).split('.'); if (p.length < 2) return '2.0'; p[p.length - 1] = String(+p[p.length - 1] + 1); return p.join('.'); };
const n = process.argv[2] || bump(cur);
if (!/^\d+\.\d+(\.\d+)?$/.test(n)) { console.error('version should look like 2.1'); process.exit(1); }
const d = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
fs.writeFileSync('sw.js', sw.replace(/hitboard-v?\d+(?:\.\d+)*/, 'hitboard-' + n));
fs.writeFileSync('index.html', html.replace(/var BUILD='[^']*';/, `var BUILD='${n}, ${d}';`));
console.log(`Release ${n} (${d}): sw.js and the build label are in step. Commit message should start with "${n}:".`);
