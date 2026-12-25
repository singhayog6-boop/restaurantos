/**
 * DB persistence tests — need NO running server and NO express. Each scenario uses its own
 * isolated temp directory and a fresh child process (the db module is a process-wide singleton).
 * Run: npm run test:db   (needs tsx: node_modules/.bin/tsx or on PATH)
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const helper = path.join(here, 'db-persistence.ts');
// Windows: `node_modules/.bin/tsx` is a shell shim — spawnSync cannot execute it
// without a shell (ENOENT), so run the tsx CLI through node when it is available.
const tsxCli = path.resolve(here, '../../node_modules/tsx/dist/cli.mjs');
const hasTsxCli = fs.existsSync(tsxCli);
const tsxCmd = hasTsxCli ? process.execPath : 'tsx';
const tsxArgs = hasTsxCli ? [tsxCli] : [];
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} [${ok ? 'PASS' : 'FAIL'}] ${name}${!ok && detail ? ' — ' + detail : ''}`); };
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ros-dbtest-'));
const run = (dir, mode) => spawnSync(tsxCmd, [...tsxArgs, helper, mode], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf-8', timeout: 60000 });
const result = (r) => { const m = /RESULT (.*)/.exec(r.stdout || ''); return m ? JSON.parse(m[1]) : null; };
const section = (t) => console.log(`\n=== ${t} ===`);
const dirs = [];
const fresh = () => { const d = tmpDir(); dirs.push(d); return d; };

section('1. Missing database file (first run)');
{
  const d = fresh(); const r = run(d, 'first-run'); const x = result(r);
  check('starts and seeds platform', r.status === 0 && x?.plans > 0 && x?.hasSuperAdmin, r.stderr?.slice(0, 200));
  check('creates the data file', x?.fileExists === true);
}

section('2. Flush, backup, reload, idempotency index (valid existing file)');
{
  const d = fresh(); const w = result(run(d, 'write'));
  check('duplicate (tenant,key) rejected by in-process unique index', w?.conflict === true);
  check('both flushes succeed', w?.flush1 === true && w?.flush2 === true);
  check('.bak exists', w?.bakExists === true);
  check('.bak holds the previous complete snapshot', w?.bakIsPreviousSnapshot === true);
  check('no temp file left behind', w?.noTmpLeft === true);
  const r = run(d, 'read'); const x = result(r);
  check('valid existing file loads after restart', r.status === 0 && x?.orders === 4 - 1 /* o1,o2,o4 */, JSON.stringify(x));
  check('key lookup survives restart (tenant A)', x?.tAk1 === 'o1');
  check('same key in another tenant is independent', x?.tBk1 === 'o2');
  check('unknown key -> none', x?.none === null);
  check('data from the second flush is present', x?.hasO4 === true);
}

section('3. Corrupt / invalid files: fail startup, never seed over them');
const bad = {
  'malformed JSON': '{"users": {',
  'empty file': '',
  'JSON array instead of object': '[]',
  'JSON null': 'null',
  'required record missing (no users)': JSON.stringify({ tenants: {}, memberships: {}, plans: {} }),
  'record has wrong type (users is array)': JSON.stringify({ users: [], tenants: {}, memberships: {}, plans: {} }),
  'record entry is not an object': JSON.stringify({ users: { u1: null }, tenants: {}, memberships: {}, plans: {} }),
  'auditEvents wrong type': JSON.stringify({ users: {}, tenants: {}, memberships: {}, plans: {}, auditEvents: {} }),
};
for (const [label, content] of Object.entries(bad)) {
  const d = fresh(); const f = path.join(d, 'restaurantos.json'); fs.writeFileSync(f, content);
  const r = run(d, 'read');
  check(`${label}: startup fails`, r.status !== 0 && /Database load failed/.test(r.stderr || ''), `exit=${r.status}`);
  check(`${label}: original file byte-identical`, fs.readFileSync(f, 'utf-8') === content);
  check(`${label}: timestamped recovery copy made`, fs.readdirSync(d).some((n) => n.startsWith('restaurantos.json.corrupt-')));
  check(`${label}: not overwritten by seeded defaults`, !fs.existsSync(f + '.tmp') && fs.readFileSync(f, 'utf-8') === content);
}

section('4. Data file missing while a .bak exists');
{
  const d = fresh(); fs.writeFileSync(path.join(d, 'restaurantos.json.bak'), '{"users":{},"tenants":{},"memberships":{},"plans":{}}');
  const r = run(d, 'first-run');
  check('startup refuses (would shadow recoverable data)', r.status !== 0 && /backup exists/.test(r.stderr || ''), `exit=${r.status}`);
  check('no fresh data file was created', !fs.existsSync(path.join(d, 'restaurantos.json')));
}

section('5. Failed write keeps data dirty and retries');
{
  const d = fresh(); run(d, 'write');
  const r = run(d, 'failwrite'); const x = result(r);
  check('failed flush reports failure', x?.failedFlushReturned === false, r.stderr?.slice(0, 200));
  check('unsaved data still marked dirty', x?.stillDirty === true);
  check('main file untouched by failed flush', x?.mainUntouched === true);
  check('retry succeeds once the obstacle is gone', x?.retryFlushReturned === true && x?.cleanAfterRetry === true);
  check('change persisted after retry', x?.persistedAfterRetry === true);
}

for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\nPASS: ${pass}  FAIL: ${fail}`);
process.exitCode = fail ? 1 : 0;
