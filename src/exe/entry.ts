/**
 * RestaurantOS — Packaged desktop entry point (used only by scripts/build-exe.mjs).
 *
 * Bundled into a single Windows .exe that:
 *   1. Provisions local config/secrets under %LOCALAPPDATA%\RestaurantOS\<mode>
 *   2. Materialises the embedded frontend bundle (dist-client / dist-superadmin)
 *      onto disk on first run (and again whenever the embedded bundle changes)
 *   3. Boots the production Express server (API + static frontend)
 *   4. Opens the default browser once the server answers /api/health
 */

import path from 'path';
import fs from 'fs';
import os from 'os';
import net from 'net';
import crypto from 'crypto';
import { exec } from 'child_process';

declare const __APP_MODE__: 'client' | 'superadmin';
declare const __APP_TITLE__: string;
declare const __DEFAULT_PORT__: number;
declare const __APP_VERSION__: string;
/** JSON-serialised frontend bundle, injected at build time by scripts/build-exe.mjs. */
declare const __WEB_DATA__: string;

const MODE = __APP_MODE__;

/**
 * The Restaurant Client app is a thin UI in front of the platform process: every /api call
 * is forwarded to the Super Admin app, which owns the single shared data store. Without
 * this the two desktop apps keep independent databases and never see each other's changes.
 */
const PLATFORM_URL_DEFAULT = 'http://127.0.0.1:3001';
const IS_PROXY_APP = MODE === 'client';

/**
 * Secrets this app provisions on first run.
 *
 * The proxy app holds no data store, so it never seeds a Super Admin account and does
 * not need a bootstrap password. It still provisions JWT_SECRET/WEBHOOK_SECRET because
 * src/server/config.ts refuses to boot in production without them (defence in depth:
 * proxy-mode requests are never verified locally, but the boot guard is unconditional).
 */
const MANAGED_KEYS = (IS_PROXY_APP
  ? ['JWT_SECRET', 'WEBHOOK_SECRET']
  : ['JWT_SECRET', 'WEBHOOK_SECRET', 'SUPER_ADMIN_BOOTSTRAP_PASSWORD']) as readonly string[];

interface WebBundle {
  version: string;
  mode: string;
  files: Record<string, string>;
}

function log(msg: string) {
  console.log(`[RestaurantOS] ${msg}`);
}
function warn(msg: string) {
  console.warn(`[RestaurantOS] ${msg}`);
}
function fail(msg: string): never {
  console.error(`[RestaurantOS] FATAL: ${msg}`);
  process.exit(1);
}

function randomSecret(bytes = 48): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function writeEnvFile(file: string, values: Record<string, string>): void {
  const body = Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  fs.writeFileSync(file, `${body}\n`, 'utf8');
}

/** Fill missing managed secrets from disk, generating (and persisting) them on first run. */
function provisionSecrets(envFile: string): { firstRun: boolean; generated: string[] } {
  const stored = readEnvFile(envFile);
  const generated: string[] = [];
  let dirty = false;

  for (const key of MANAGED_KEYS) {
    if (process.env[key]?.trim()) continue; // real environment variable wins
    if (stored[key]?.trim()) {
      process.env[key] = stored[key];
      continue;
    }
    const value = key === 'SUPER_ADMIN_BOOTSTRAP_PASSWORD' ? crypto.randomBytes(12).toString('base64url') : randomSecret();
    stored[key] = value;
    process.env[key] = value;
    generated.push(key);
    dirty = true;
  }

  if (dirty || !fs.existsSync(envFile)) {
    writeEnvFile(envFile, stored);
  }
  return { firstRun: generated.length > 0, generated };
}

function isEmbedded(): boolean {
  return typeof (process as NodeJS.Process & { pkg?: unknown }).pkg !== 'undefined';
}

/** Resolve the frontend directory: external dist-next-to-exe wins, else extract the embedded bundle. */
function resolveWebRoot(baseDir: string): string {
  const exeDir = path.dirname(process.execPath);

  // 1. Portable layout: dist-client / dist-superadmin folder next to the .exe
  const external = path.join(exeDir, `dist-${MODE}`);
  if (fs.existsSync(path.join(external, 'index.html'))) {
    return external;
  }

  // 2. Frontend embedded in the executable itself (packaged build)
  let bundle: WebBundle | null = null;
  try {
    const parsed = JSON.parse(__WEB_DATA__) as WebBundle;
    if (parsed && parsed.mode === MODE && parsed.files) bundle = parsed;
  } catch {
    bundle = null;
  }
  if (!bundle) {
    return ''; // caller decides whether this is fatal
  }

  const webDir = path.join(baseDir, 'web');
  const stampFile = path.join(webDir, '.stamp');
  const stampOk = fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === bundle.version;
  if (!stampOk) {
    log(`Unpacking frontend bundle ${bundle.version} ...`);
    fs.rmSync(webDir, { recursive: true, force: true });
    fs.mkdirSync(webDir, { recursive: true });
    for (const [rel, b64] of Object.entries(bundle.files)) {
      const dest = path.join(webDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
    }
    fs.writeFileSync(stampFile, bundle.version, 'utf8');
  }
  return webDir;
}

function openBrowser(url: string): void {
  if (process.env.RESTAURANTOS_NO_BROWSER === '1') return;
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => undefined);
}

/** True when something already accepts connections on 127.0.0.1:port. */
async function portInUse(port: number): Promise<boolean> {
  // Static import on purpose: a dynamic `import('net')` is not supported by the
  // pkg runtime inside the packaged CommonJS bundle.
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (inUse: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(inUse);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    setTimeout(() => finish(false), 1500);
  });
}

/** True when the platform process answers /api/health on the given base URL. */
async function platformReachable(platformUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${platformUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * The client app holds no data of its own — every request is proxied to the platform
 * (Super Admin) process. If that process is not running, launch it from beside this
 * executable so a double-click on the client app still yields a working system.
 */
async function ensurePlatformRunning(platformUrl: string, tries = 60): Promise<void> {
  if (await platformReachable(platformUrl)) return;

  const platformExe = path.join(path.dirname(process.execPath), 'RestaurantOS SuperAdmin.exe');
  if (fs.existsSync(platformExe)) {
    log('Platform service is not running — starting "RestaurantOS SuperAdmin.exe" for you...');
    // `start` inherits THIS process's environment, and main() has already set PORT (our UI
    // port) and DATA_DIR (our data dir). Leaking either is catastrophic: the platform would
    // bind the client's port — so http://localhost:3000 serves the operator console instead
    // of the restaurant app — and write the client's data directory. Strip both and pin the
    // platform's own port so the child behaves exactly like a manual launch of its .exe.
    const childEnv: NodeJS.ProcessEnv = { ...process.env };
    delete childEnv.DATA_DIR;
    delete childEnv.PORT;
    try {
      const platformPort = new URL(platformUrl).port;
      if (platformPort) childEnv.PORT = platformPort;
    } catch {
      // malformed PLATFORM_API_URL — the child falls back to its own compiled-in default port
    }
    // detached + ignored: the platform keeps running in its own window; we only wait for it.
    const child = exec(`start "" "${platformExe}"`, { windowsHide: false, env: childEnv }, () => undefined);
    child.unref?.();
  } else {
    warn(`Platform service not reachable at ${platformUrl}.`);
    warn(`Start "RestaurantOS SuperAdmin.exe" — the restaurant app needs it for data and sign-in.`);
  }

  for (let i = 0; i < tries; i++) {
    if (await platformReachable(platformUrl)) {
      log(`Platform service is up at ${platformUrl}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  warn(`Platform service still not reachable at ${platformUrl} after ${tries}s — continuing anyway.`);
}

async function openWhenReady(port: number, tries = 40): Promise<void> {
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) {
        openBrowser(url);
        return;
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function main(): Promise<void> {
  const baseDir = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'RestaurantOS',
    MODE,
  );
  const dataDir = path.join(baseDir, 'data');
  // The data dir itself is only meaningful for the platform app; the base dir always
  // exists because server.env (secrets) lives there for both apps.
  fs.mkdirSync(IS_PROXY_APP ? baseDir : dataDir, { recursive: true });

  // Load persisted secrets, then generate any that are still missing.
  const envFile = path.join(baseDir, 'server.env');
  const { firstRun, generated } = provisionSecrets(envFile);

  // Frontend bundle -> disk
  const webRoot = resolveWebRoot(baseDir);
  if (!webRoot) {
    fail(
      `Frontend bundle for "${MODE}" was not found. Keep the dist-${MODE} folder next to the .exe, ` +
        `or rebuild the package with scripts/build-exe.mjs.`,
    );
  }

  // Runtime configuration for server.ts / src/server/config.ts
  process.env.NODE_ENV = 'production';
  process.env.APP_MODE = MODE;
  process.env.WEB_ROOT = webRoot;
  process.env.DATA_DIR = process.env.DATA_DIR || dataDir;
  process.env.PORT = process.env.PORT || String(__DEFAULT_PORT__);
  if (!process.env.HOST) process.env.HOST = '0.0.0.0';
  // Desktop app: single-owner local mode (no landing/signup). Safe because server binds locally.
  if (MODE === 'client') process.env.LOCAL_DESKTOP = '1';

  const port = parseInt(process.env.PORT, 10) || __DEFAULT_PORT__;
  const url = `http://localhost:${port}`;

  // The client app is a UI shell over the platform process — make sure that process is
  // up (starting it ourselves if its .exe sits alongside us) before we accept traffic.
  let platformUrl = '';
  if (IS_PROXY_APP) {
    platformUrl = (process.env.PLATFORM_API_URL || '').trim() || PLATFORM_URL_DEFAULT;
    process.env.PLATFORM_API_URL = platformUrl;
    await ensurePlatformRunning(platformUrl);
  }

  log(`${__APP_TITLE__} (v${__APP_VERSION__}${isEmbedded() ? ', packaged' : ', dev bundle'})`);
  log(`URL      : ${url}`);
  log(`Mode     : ${MODE}${platformUrl ? ` (proxy -> ${platformUrl})` : ''}`);
  log(`Web root : ${webRoot}`);
  log(`Data dir : ${IS_PROXY_APP ? 'shared with the platform app' : dataDir}`);
  if (firstRun) {
    log('First run — generated secrets and saved them to server.env');
    if (generated.includes('SUPER_ADMIN_BOOTSTRAP_PASSWORD')) {
      log('--------------------------------------------------');
      log(`Super Admin bootstrap password: ${process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD}`);
      log('(also stored in server.env — change it after first sign-in)');
      log('--------------------------------------------------');
    }
  }
  log('Starting server... (Ctrl+C in this window to stop it)');

  // Double-click protection: if this app is already running, do not crash with a
  // port conflict — just bring the existing instance up in the browser.
  if (await portInUse(port)) {
    log(`${__APP_TITLE__} is already running at ${url}`);
    log('Opening that instance in your browser instead of starting a second copy.');
    openBrowser(url);
    return;
  }

  void openWhenReady(port, 60).then(() => {
    log(`Opened ${url} in your default browser`);
  });

  await import('../../server');
}

main().catch((err) => {
  fail(err instanceof Error ? (err.stack || err.message) : String(err));
});
