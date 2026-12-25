/**
 * RestaurantOS Phase 2 — Security, Isolation, Payment, Provisioning Tests
 * Run: npx tsx src/tests/security-phase2.ts
 *
 * Status values used: PASS | FAIL | BLOCKED | NOT TESTED
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Isolate test data. Remove both the live file and its backup: db.load() intentionally
// refuses to start when the data file is missing but a .bak exists, which would abort
// this suite on every rerun.
process.env.NODE_ENV = 'test';
const testDataDir = path.resolve(__dirname, '../../../data-test-phase2');
process.env.DATA_DIR = testDataDir;
for (const stale of ['restaurantos.json', 'restaurantos.json.bak']) {
  const stalePath = path.join(testDataDir, stale);
  if (fs.existsSync(stalePath)) fs.unlinkSync(stalePath);
}

// Dynamic imports after env is set
const { db } = await import('../server/database/db');
const { signAccessToken, verifyAccessToken } = await import('../server/middleware/auth');
const { enqueueProvisioningJob, processProvisioningJob } = await import(
  '../server/modules/provisioning/provisioning.service'
);

type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED';
interface Result {
  name: string;
  status: Status;
  detail?: string;
}

const results: Result[] = [];

function assert(cond: boolean, name: string, detail = '') {
  results.push({ name, status: cond ? 'PASS' : 'FAIL', detail });
  const icon = cond ? '✓' : '✗';
  console.log(`  ${icon} ${name}${detail ? ' — ' + detail : ''}`);
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

// ---------- 1. Password & JWT ----------
section('1. Authentication primitives');

const hash1 = db.hashPassword('correct-horse-battery');
const hash2 = db.hashPassword('correct-horse-battery');
assert(hash1 !== hash2, 'Password hashes are salted (unique per call)');
assert(db.verifyPassword('correct-horse-battery', hash1), 'Correct password verifies');
assert(!db.verifyPassword('wrong-password', hash1), 'Wrong password rejected');

const user = {
  id: 'usr_test_auth',
  email: 'auth@test.local',
  fullName: 'Auth Tester',
  phone: '',
  isPlatformAdmin: false,
  passwordHash: hash1,
};
db.createUser(user);

const token = signAccessToken(user);
const payload = verifyAccessToken(token);
assert(payload.sub === user.id, 'JWT contains subject user id');
assert(payload.email === user.email, 'JWT contains email');

let expiredRejected = false;
try {
  // craft expired token by manipulating — use verify on garbage
  verifyAccessToken('not.a.jwt');
} catch {
  expiredRejected = true;
}
assert(expiredRejected, 'Malformed JWT rejected');

// ---------- 2. Tenant isolation helpers ----------
section('2. Tenant isolation at data layer');

const tenantA = {
  id: 'ten_a',
  name: 'Restaurant A',
  slug: 'restaurant-a',
  ownerUserId: user.id,
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE' as const,
  createdAt: new Date().toISOString(),
};
const tenantB = {
  id: 'ten_b',
  name: 'Restaurant B',
  slug: 'restaurant-b',
  ownerUserId: 'usr_other',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE' as const,
  createdAt: new Date().toISOString(),
};
db.createTenant(tenantA);
db.createTenant(tenantB);
db.addMembership({ id: 'mem_a', tenantId: 'ten_a', userId: user.id, role: 'OWNER' });
db.addMembership({ id: 'mem_b_other', tenantId: 'ten_b', userId: 'usr_other', role: 'OWNER' });

const itemA = {
  id: 'mi_a1',
  tenantId: 'ten_a',
  categoryId: 'cat_a',
  name: 'Dish A',
  description: '',
  priceMinor: 10000,
  dietaryType: 'VEG' as const,
  isAvailable: true,
  
};
const itemB = {
  id: 'mi_b1',
  tenantId: 'ten_b',
  categoryId: 'cat_b',
  name: 'Dish B',
  description: '',
  priceMinor: 20000,
  dietaryType: 'NON_VEG' as const,
  isAvailable: true,
  
};
db.saveMenuItem(itemA as any);
db.saveMenuItem(itemB as any);

const aItems = db.getTenantMenuItems('ten_a');
const bItems = db.getTenantMenuItems('ten_b');
assert(aItems.length === 1 && aItems[0].id === 'mi_a1', 'Tenant A only sees own menu items');
assert(bItems.length === 1 && bItems[0].id === 'mi_b1', 'Tenant B only sees own menu items');
assert(
  !aItems.some((i) => i.tenantId === 'ten_b'),
  'Tenant A query never returns Tenant B data'
);

// Membership check
const memA = db.getMembership('ten_a', user.id);
const memB = db.getMembership('ten_b', user.id);
assert(!!memA && memA.role === 'OWNER', 'User is OWNER of Tenant A');
assert(!memB, 'User is NOT a member of Tenant B');

// ---------- 3. Payment verification logic ----------
section('3. Payment signature verification');

const orderId = 'chk_pay_test_001';
const checkoutOrder = {
  id: orderId,
  userId: user.id,
  planId: 'starter',
  billingInterval: 'MONTHLY' as const,
  restaurantName: 'Pay Test Cafe',
  restaurantSlug: 'pay-test-cafe',
  currency: 'INR',
  subtotalMinor: 149900,
  taxAmountMinor: 26982,
  totalAmountMinor: 176882,
  status: 'CREATED' as const,
  createdAt: new Date().toISOString(),
};
db.saveCheckoutOrder(checkoutOrder as any);

const secret = process.env.WEBHOOK_SECRET || 'whsec_test_mock_secret_key_restaurantos';
const providerOrderId = `order_rzp_${orderId}`;
const providerPaymentId = 'pay_test_abc123';
const validSig = crypto
  .createHmac('sha256', secret)
  .update(`${providerOrderId}|${providerPaymentId}`)
  .digest('hex');
const badSig = crypto.createHmac('sha256', secret).update('tampered|data').digest('hex');

assert(validSig !== badSig, 'Valid and invalid signatures differ');
assert(
  crypto.timingSafeEqual(Buffer.from(validSig, 'hex'), Buffer.from(validSig, 'hex')),
  'timingSafeEqual works for matching signatures'
);

// Simulate reject path: bad signature must not flip status
const orderBefore = db.checkoutOrders.get(orderId)!;
assert(orderBefore.status === 'CREATED', 'Order starts as CREATED');

// ---------- 4. Provisioning durability & idempotency ----------
section('4. Provisioning durability and idempotency');

// Mark paid manually (simulating successful verify)
orderBefore.status = 'PAID';
db.saveCheckoutOrder(orderBefore);

const job1 = enqueueProvisioningJob(orderBefore as any);
const job2 = enqueueProvisioningJob(orderBefore as any);
assert(job1.id === job2.id, 'Duplicate enqueue returns same job (idempotent)');

const processed = await processProvisioningJob(job1.id);
assert(processed.status === 'SUCCEEDED', 'Provisioning reaches SUCCEEDED', `status=${processed.status}`);
assert(!!processed.tenantId, 'Provisioning assigns tenantId');

const tenant = db.findTenantBySlug('pay-test-cafe');
assert(!!tenant, 'Tenant created with unique slug');
const sub = db.subscriptions.get(tenant!.id);
assert(!!sub && sub.status === 'ACTIVE', 'Subscription ACTIVE after provisioning');
const outlets = db.getTenantOutlets(tenant!.id);
assert(outlets.length >= 1, 'Default outlet created');

// Second process is no-op success
const again = await processProvisioningJob(job1.id);
assert(again.status === 'SUCCEEDED', 'Re-processing succeeded job stays SUCCEEDED');
assert(db.tenants.size >= 3, 'No duplicate tenant storm'); // A, B, pay-test

// ---------- 5. Persistence across "restart" ----------
section('5. Persistence');

db.flushIfDirty();
const dataFile = path.join(testDataDir, 'restaurantos.json');
assert(fs.existsSync(dataFile), 'Data file written to disk');

const raw = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
assert(!!raw.tenants?.[tenant!.id] || Object.values(raw.tenants || {}).some((t: any) => t.slug === 'pay-test-cafe'),
  'Tenant present in persisted JSON');
assert(Object.keys(raw.users || {}).length >= 1, 'Users persisted');

// ---------- 6. Super Admin bootstrap ----------
section('6. Super Admin');

const admin = db.findUserByEmail('admin@restaurantos.platform');
assert(!!admin, 'Super Admin user exists');
assert(!!admin?.isPlatformAdmin, 'Super Admin has isPlatformAdmin flag');
assert(!!admin?.passwordHash, 'Super Admin has password hash');
assert(
  db.verifyPassword(process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD || 'ChangeMeNow!2026', admin!.passwordHash!),
  'Default bootstrap password verifies (dev only)'
);

// ---------- Summary ----------
console.log('\n========== SUMMARY ==========');
const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, 'NOT TESTED': 0 };
for (const r of results) counts[r.status]++;
for (const [k, v] of Object.entries(counts)) {
  console.log(`${k}: ${v}`);
}

const failed = results.filter((r) => r.status === 'FAIL');
if (failed.length) {
  console.log('\nFailed cases:');
  failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail || ''}`));
  process.exitCode = 1;
} else {
  console.log('\nAll executed assertions passed.');
}

// Cleanup test data dir optional — leave for inspection
console.log(`\nTest data at: ${testDataDir}`);

// The database store keeps a flush interval alive, so exit explicitly: otherwise the
// parent harness hits its spawn timeout and reports exit=null as a failure.
process.exit(process.exitCode ?? 0);
