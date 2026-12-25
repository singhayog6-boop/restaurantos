#!/usr/bin/env node
/**
 * Packs a built Vite `dist-*` folder into a single JSON bundle
 * (path -> base64) that scripts/build-exe.mjs embeds into the executable.
 *
 * Usage: node scripts/build-web-bundle.mjs <distDir> <outFile> <mode>
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [distDir, outFile, mode] = process.argv.slice(2);
if (!distDir || !outFile || !mode) {
  console.error('usage: node scripts/build-web-bundle.mjs <distDir> <outFile> <mode>');
  process.exit(1);
}

const root = path.resolve(distDir);
if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error(`[web-bundle] ${path.join(root, 'index.html')} not found — run the vite build first.`);
  process.exit(1);
}

const files = {};
const hash = crypto.createHash('sha256');
let count = 0;
let bytes = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const buf = fs.readFileSync(full);
    const rel = path.relative(root, full).split(path.sep).join('/');
    files[rel] = buf.toString('base64');
    hash.update(rel);
    hash.update(buf);
    count += 1;
    bytes += buf.length;
  }
}

walk(root);

const bundle = {
  version: hash.digest('hex').slice(0, 16),
  mode,
  fileCount: count,
  files,
};

fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(bundle), 'utf8');

const outSize = fs.statSync(outFile).size;
console.log(
  `[web-bundle] ${mode}: ${count} files, ${(bytes / 1024).toFixed(0)} KB raw -> ` +
    `bundle ${bundle.version} (${(outSize / 1024).toFixed(0)} KB) -> ${outFile}`,
);
