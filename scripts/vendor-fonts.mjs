/**
 * Downloads the Google Fonts used by index.html and rewrites them as local @font-face
 * rules, so the packaged desktop app renders instantly and works with no internet.
 *
 * Run: node scripts/vendor-fonts.mjs
 * Output: public/fonts/*.woff2 + public/fonts/fonts.css
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.join(root, 'public', 'fonts');
fs.mkdirSync(outDir, { recursive: true });

// Keep only the latin subset (unicode-range starting U+0000-00FF) — the UI is English.
const FAMILIES = [
  'Plus+Jakarta+Sans:wght@400;500;600;700',
  'JetBrains+Mono:wght@400;500;600',
];

// A desktop Chrome UA is required: Google serves legacy TTF to unknown agents.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const cssOut = [];
let total = 0;

for (const family of FAMILIES) {
  const url = `https://fonts.googleapis.com/css2?family=${family}&display=swap`;
  const css = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();

  // Split into @font-face blocks.
  const blocks = css.match(/@font-face\s*\{[^}]*\}/g) || [];
  let kept = 0;
  const familyName = decodeURIComponent(family.split(':')[0].replace(/\+/g, ' '));

  for (const block of blocks) {
    // Only latin: its unicode-range comment / range includes U+0000-00FF.
    if (!/unicode-range:\s*U\+0000-00FF/.test(block)) continue;

    const fam = /font-family:\s*'([^']+)'/.exec(block)?.[1] || familyName;
    const weight = /font-weight:\s*(\d+)/.exec(block)?.[1];
    const woff2 = /src:\s*url\((https:\/\/[^)]+\.woff2)\)/.exec(block)?.[1];
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!fam || !weight || !woff2) continue;

    const file = `${fam.toLowerCase().replace(/\s+/g, '-')}-${weight}.woff2`;
    const bytes = Buffer.from(await (await fetch(woff2, { headers: { 'User-Agent': UA } })).arrayBuffer());
    fs.writeFileSync(path.join(outDir, file), bytes);
    total += bytes.length;
    kept++;

    cssOut.push(
      `@font-face {\n` +
        `  font-family: '${fam}';\n` +
        `  font-style: normal;\n` +
        `  font-weight: ${weight};\n` +
        `  font-display: swap;\n` +
        `  src: url('./${file}') format('woff2');\n` +
        (range ? `  unicode-range: ${range};\n` : '') +
        `}`,
    );
  }
  console.log(`${familyName}: ${kept} latin face(s) vendored`);
}

fs.writeFileSync(path.join(outDir, 'fonts.css'), `${cssOut.join('\n\n')}\n`, 'utf8');
console.log(`\nWrote ${cssOut.length} @font-face rules, ${(total / 1024).toFixed(0)} KB of woff2 -> public/fonts/`);
