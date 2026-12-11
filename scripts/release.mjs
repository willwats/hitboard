#!/usr/bin/env node
// One command keeps every version marker in step:  node scripts/release.mjs 393
// - sw.js            const V='hitboard-v393'   (the phone only updates when this changes)
// - index.html       var BUILD='v393, Dec 10'  (the label at the bottom of the app)
// With no number it uses the highest version found + 1.
import fs from 'node:fs';
const sw = fs.readFileSync('sw.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const cur = Math.max(+(sw.match(/hitboard-v(\d+)/) || [0, 0])[1], +(html.match(/var BUILD='v(\d+)/) || [0, 0])[1]);
const n = +process.argv[2] || cur + 1;
const d = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
fs.writeFileSync('sw.js', sw.replace(/hitboard-v\d+/, 'hitboard-v' + n));
fs.writeFileSync('index.html', html.replace(/var BUILD='[^']*';/, `var BUILD='v${n}, ${d}';`));
console.log(`Release v${n} (${d}): sw.js and the build label are in step. Commit message should start with "v${n}:".`);
