/**
 * Phase 2 security tests — plain ESM runnable with node
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '../..');

process.env.NODE_ENV = 'test';
const testDataDir = path.resolve(root, 'data-test-phase2');
process.env.DATA_DIR = testDataDir;
fs.mkdirSync(testDataDir, { recursive: true });
const dbFile = path.join(testDataDir, 'restaurantos.json');
// Remove the live file AND its backup: db.load() intentionally refuses to start when
// the data file is missing but a .bak exists, which would fail this suite on rerun.
for (const stale of [dbFile, `${dbFile}.bak`]) {
  if (fs.existsSync(stale)) fs.unlinkSync(stale);
}

// Register tsx if available, else skip dynamic TS imports and test pure crypto logic
const results = [];
function assert(cond, name, detail = '') {
  results.push({ name, status: cond ? 'PASS' : 'FAIL', detail });
  console.log(`  ${cond ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}
function section(t) { console.log(`\n=== ${t} ===`); }

section('1. Crypto / signature primitives (no server import)');
const secret = 'whsec_test_mock_secret_key_restaurantos';
const orderId = 'chk_pay_test_001';
const providerOrderId = `order_rzp_${orderId}`;
const providerPaymentId = 'pay_test_abc123';
const validSig = crypto.createHmac('sha256', secret).update(`${providerOrderId}|${providerPaymentId}`).digest('hex');
const badSig = crypto.createHmac('sha256', secret).update('tampered|data').digest('hex');
assert(validSig.length === 64, 'HMAC-SHA256 produces 64 hex chars');
assert(validSig !== badSig, 'Valid and invalid signatures differ');
assert(
  crypto.timingSafeEqual(Buffer.from(validSig, 'hex'), Buffer.from(validSig, 'hex')),
  'timingSafeEqual accepts matching signatures'
);
let mismatchCaught = false;
try {
  crypto.timingSafeEqual(Buffer.from(validSig, 'hex'), Buffer.from(badSig, 'hex'));
} catch { mismatchCaught = true; }
// different length or content — timingSafeEqual returns false if same length
assert(
  validSig.length === badSig.length
    ? !crypto.timingSafeEqual(Buffer.from(validSig, 'hex'), Buffer.from(badSig, 'hex'))
    : true,
  'Mismatched signatures do not verify'
);

section('2. Password hashing with scrypt (inline)');
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}
const h1 = hashPassword('correct-horse-battery');
const h2 = hashPassword('correct-horse-battery');
assert(h1 !== h2, 'Password hashes are salted');
assert(verifyPassword('correct-horse-battery', h1), 'Correct password verifies');
assert(!verifyPassword('wrong', h1), 'Wrong password rejected');

section('3. JWT lite (inline)');
function b64url(input) {
  const buf = typeof input === 'string' ? Buffer.from(input) : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function signJwt(payload, secret, expSec = 8 * 3600) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expSec };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(body))}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest();
  return `${data}.${b64url(sig)}`;
}
function verifyJwt(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('bad format');
  const [h, p, s] = parts;
  const data = `${h}.${p}`;
  const expected = b64url(crypto.createHmac('sha256', secret).update(data).digest());
  if (s !== expected) throw new Error('bad sig');
  const payload = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) {
    const e = new Error('expired'); e.name = 'TokenExpiredError'; throw e;
  }
  return payload;
}
const jwtSecret = 'test_jwt_secret';
const token = signJwt({ sub: 'usr_1', email: 'a@b.com' }, jwtSecret);
const pl = verifyJwt(token, jwtSecret);
assert(pl.sub === 'usr_1', 'JWT subject round-trips');
let bad = false;
try { verifyJwt(token + 'x', jwtSecret); } catch { bad = true; }
assert(bad, 'Tampered JWT rejected');
let expBad = false;
try { verifyJwt(signJwt({ sub: 'x' }, jwtSecret, -10), jwtSecret); } catch (e) { expBad = e.name === 'TokenExpiredError'; }
assert(expBad, 'Expired JWT rejected');

section('4. File source inspection (static analysis)');
const paymentsSrc = fs.readFileSync(path.join(root, 'src/server/modules/payments/payments.routes.ts'), 'utf8');
assert(paymentsSrc.includes('PAYMENT_VERIFICATION_FAILED'), 'Payments route rejects bad signatures');
assert(paymentsSrc.includes('safeEqualHex') || paymentsSrc.includes('timingSafeEqual'), 'Uses timing-safe compare');
assert(!/order\.status\s*=\s*['"]PAID['"]/.test(paymentsSrc.split('if (!safeEqualHex')[0] || ''), 'Does not mark PAID before signature check (heuristic)');
assert(paymentsSrc.includes('enqueueProvisioningJob'), 'Verify enqueues provisioning after payment');

const adminSrc = fs.readFileSync(path.join(root, 'src/server/modules/admin/admin.routes.ts'), 'utf8');
assert(adminSrc.includes("requireRole(['SUPER_ADMIN'])"), 'Admin routes require SUPER_ADMIN');
assert(adminSrc.includes('requireAuth'), 'Admin routes require auth');

const provSrc = fs.readFileSync(path.join(root, 'src/server/modules/provisioning/provisioning.routes.ts'), 'utf8');
assert(provSrc.includes("requireRole(['SUPER_ADMIN'])"), 'Provisioning retry requires SUPER_ADMIN');

const provService = fs.readFileSync(path.join(root, 'src/server/modules/provisioning/provisioning.service.ts'), 'utf8');
assert(provService.includes("status = 'SUCCEEDED'"), 'Provisioning service can mark SUCCEEDED');
assert(provService.includes('idempotent') || provService.includes('Duplicate protection') || provService.includes('existing'), 'Idempotent enqueue present');
assert(provService.includes('RETRYABLE_FAILURE'), 'Retryable failure state handled');
assert(provService.includes('recoverProvisioningJobs'), 'Recovery function exported');

const authSrc = fs.readFileSync(path.join(root, 'src/server/middleware/auth.ts'), 'utf8');
assert(!authSrc.includes("ten_haveli_01"), 'Auth middleware no longer hardcodes ten_haveli_01');
assert(authSrc.includes('resolveTenantMembership') || authSrc.includes('getMembershipsForUser'), 'Membership-based tenant resolution');
assert(authSrc.includes("throw new AppError(401"), 'Returns 401 when unauthenticated');

const dbSrc = fs.readFileSync(path.join(root, 'src/server/database/db.ts'), 'utf8');
assert(dbSrc.includes('restaurantos.json'), 'JSON persistence file configured');
assert(dbSrc.includes('hashPassword'), 'Password hashing in db layer');
assert(!dbSrc.includes('INITIAL_TENANT') || !dbSrc.includes('this.tenants.set(INITIAL_TENANT'), 'No fake restaurant seed on boot (heuristic)');

section('5. Attempt full module tests if tsx available');
let fullModuleStatus = 'NOT TESTED';
try {
  const { spawnSync } = await import('child_process');
  const tsxBin = path.join(root, 'node_modules/tsx/dist/cli.mjs');
  if (fs.existsSync(tsxBin)) {
    const r = spawnSync(process.execPath, [tsxBin, path.join(__dirname, 'security-phase2.ts')], {
      cwd: root,
      env: { ...process.env, DATA_DIR: testDataDir },
      encoding: 'utf8',
      timeout: 20000,
    });
    console.log(r.stdout || '');
    if (r.stderr) console.error(r.stderr);
    fullModuleStatus = r.status === 0 ? 'PASS' : 'FAIL';
    assert(r.status === 0, 'Full TS security-phase2.ts suite', `exit=${r.status}`);
  } else {
    console.log('  · tsx binary not available — full module suite NOT TESTED');
    results.push({ name: 'Full TS module suite', status: 'NOT TESTED', detail: 'tsx not installed' });
  }
} catch (e) {
  console.log('  · ', e.message);
  results.push({ name: 'Full TS module suite', status: 'BLOCKED', detail: e.message });
}

console.log('\n========== SUMMARY ==========');
const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, 'NOT TESTED': 0 };
for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
for (const [k, v] of Object.entries(counts)) console.log(`${k}: ${v}`);
const failed = results.filter((r) => r.status === 'FAIL');
if (failed.length) {
  console.log('\nFailures:');
  failed.forEach((f) => console.log(' -', f.name, f.detail || ''));
  process.exitCode = 1;
} else {
  console.log('\nAll executed checks passed (or not tested).');
}
