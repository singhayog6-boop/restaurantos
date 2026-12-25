#!/usr/bin/env node
/**
 * Builds a single-file Windows executable for one RestaurantOS frontend target.
 *
 *   node scripts/build-exe.mjs client       -> dist-client  + "RestaurantOS Client.exe"
 *   node scripts/build-exe.mjs superadmin   -> dist-superadmin + "RestaurantOS SuperAdmin.exe"
 *
 * Pipeline:
 *   1. Pack the matching `dist-*` folder into one JSON bundle (scripts/build-web-bundle.mjs)
 *   2. Bundle src/exe/entry.ts + the whole Express server with esbuild, injecting the
 *      frontend bundle through `define` (so no runtime asset files are needed) and
 *      stripping the dev-only `import('vite')` branch.
 *   3. Compile the bundle to a .exe with @yao-pkg/pkg (Node 24, win-x64).
 *
 * Output lands in `.exe-build/` — copy it to the Desktop (or anywhere) and double-click.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Prebuilt base binaries are published per tag; tag v3.6 ships node22/24/26 win-x64
// but no node20, so target Node 24 (matches the local runtime). Override with
// PKG_TARGET if you need a different one (e.g. node22-win-x64).
const PKG_TARGET = process.env.PKG_TARGET || 'node24-win-x64';
const TARGETS = {
  client: { dist: 'dist-client', port: 3000, exe: 'RestaurantOS Client.exe', title: 'RestaurantOS — Restaurant Suite' },
  superadmin: { dist: 'dist-superadmin', port: 3001, exe: 'RestaurantOS SuperAdmin.exe', title: 'RestaurantOS — Super Admin Console' },
};

const mode = process.argv[2];
const spec = TARGETS[mode];
if (!spec) {
  console.error(`usage: node scripts/build-exe.mjs <${Object.keys(TARGETS).join('|')}>`);
  process.exit(1);
}

const buildDir = path.join(root, '.exe-build');
fs.mkdirSync(buildDir, { recursive: true });

// ---------------------------------------------------------------- 1. frontend
const webFile = path.join(buildDir, `web-${mode}.json`);
const pack = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-web-bundle.mjs'), path.join(root, spec.dist), webFile, mode], {
  cwd: root,
  stdio: 'inherit',
});
if (pack.status !== 0) process.exit(pack.status ?? 1);

const webData = JSON.parse(fs.readFileSync(webFile, 'utf8'));

// ------------------------------------------------------------- 2. server bundle
/** Replaces the dev-only dynamic `import('vite')` so pkg never has to resolve vite. */
const stripVite = {
  name: 'strip-vite',
  setup(build) {
    build.onLoad({ filter: /(^|[\\/])server\.ts$/ }, (args) => {
      const source = fs.readFileSync(args.path, 'utf8');
      const contents = source.replace(
        /await import\('vite'\)/,
        "await Promise.reject(new Error('The Vite dev server is not available in the packaged build.'))",
      );
      if (contents === source) throw new Error(`server.ts: expected a dev-only import('vite') in ${args.path}`);
      return { contents, loader: 'ts' };
    });
  },
};

const outfile = path.join(buildDir, `entry-${mode}.cjs`);
const started = Date.now();

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'exe', 'entry.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  logLevel: 'warning',
  sourcemap: false,
  minify: false,
  define: {
    __APP_MODE__: JSON.stringify(mode),
    __APP_TITLE__: JSON.stringify(spec.title),
    __DEFAULT_PORT__: String(spec.port),
    __APP_VERSION__: JSON.stringify(`${pkgJson.version}+${new Date().toISOString().slice(0, 10)}`),
    // double-encoded: the define value is a JSON string literal holding the bundle JSON
    __WEB_DATA__: JSON.stringify(JSON.stringify(webData)),
  },
  plugins: [stripVite],
});
console.log(`[exe] bundled entry (${(fs.statSync(outfile).size / 1024 / 1024).toFixed(2)} MB) -> ${outfile}`);

// ---------------------------------------------------------------------- 3. pkg
const exePath = path.join(buildDir, spec.exe);
if (fs.existsSync(exePath)) fs.rmSync(exePath);

const pkgBinJs = path.join(root, 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js');
if (!fs.existsSync(pkgBinJs)) {
  console.error(`[exe] @yao-pkg/pkg is not installed — run: npm.cmd install -D @yao-pkg/pkg`);
  process.exit(1);
}

console.log(`[exe] compiling ${spec.exe} ...`);
// Invoke pkg's JS entry directly: no cmd shim, so paths with spaces are safe.
const result = spawnSync(process.execPath, [pkgBinJs, '-t', PKG_TARGET, '-o', exePath, outfile], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, npm_config_yes: 'true' },
});
if (result.status !== 0 || !fs.existsSync(exePath)) {
  console.error('[exe] pkg failed');
  process.exit(result.status ?? 1);
}

fs.rmSync(webFile, { force: true });

const sizeMb = (fs.statSync(exePath).size / 1024 / 1024).toFixed(1);
console.log(`[exe] ✓ ${spec.exe} (${sizeMb} MB) built in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`[exe]   port ${spec.port} · mode ${mode} · data under %LOCALAPPDATA%\\RestaurantOS\\${mode}`);
console.log(`[exe]   ${exePath}`);
