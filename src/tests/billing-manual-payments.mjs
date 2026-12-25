/**
 * billing-manual-payments.mjs — HTTP test suite for the manual QR/UPI billing repair.
 *
 * Boots its own RestaurantOS platform server on a private port with a fresh DATA_DIR and
 * drives the REAL customer journey end to end:
 *
 *   marketing → plan selection → authenticated account → server-authoritative checkout
 *   → manual payment instructions → customer submits reference → Super Admin reconciles
 *   (approve/reject/expire) → provisioning job → workspace available.
 *
 * Covered scenarios (required matrix):
 *   1.  Successful manual review
 *   2.  Rejected payment
 *   3.  Expired payment request (real clock bypass via stop → patch persisted data → boot)
 *   4.  Duplicate approval (idempotent)
 *   5.  Duplicate provisioning retry (idempotent)
 *   6.  Provisioning failure and recovery (slug ownership collision → permanent failure
 *       → conflict resolved → re-approval queues a fresh job → success)
 *   7.  Unauthorized payment review (no token → 401, non-admin token → 403)
 *   8.  Tenant ownership checks (URL claims, cross-tenant access, no OWNER theft)
 *   9.  Account refresh during checkout (state survives a "new session")
 *   10. Restart while provisioning is pending (interrupted PROCESSING job is reclaimed
 *       on boot and finishes idempotently)
 *
 * Run: node src/tests/billing-manual-payments.mjs
 */

import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const PORT = process.env.TEST_PORT || '3191';
const BASE = `http://127.0.0.1:${PORT}/api`;
const DATA_DIR = path.join(process.env.TEMP || 'C:\\Temp', 'ros-billing-repair');
const DB_FILE = path.join(DATA_DIR, 'restaurantos.json');
const ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || 'admin@restaurantos.platform';
const ADMIN_PASSWORD = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD || `Test-${require('crypto').randomBytes(8).toString('hex')}-Aa1!`;

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${label} ${extra}`); }
  else { fail++; console.log(`  ✗ ${label} ${extra}`); }
};
const section = (name) => console.log(`\n--- ${name} ---`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(method, p, { body, token, tenantId } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

// ---------------------------------------------------------------- server lifecycle
let serverProc = null;

async function startServer() {
  const tsxBin = path.join(root, 'node_modules/tsx/dist/cli.mjs');
  serverProc = spawn(process.execPath, [tsxBin, path.join(root, 'server.ts')], {
    cwd: root,
    env: {
      ...process.env,
      PORT,
      DATA_DIR,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      SUPER_ADMIN_BOOTSTRAP_PASSWORD: ADMIN_PASSWORD,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', () => {});
  serverProc.stderr.on('data', (d) => {
    const s = String(d);
    if (/Fatal|EADDRINUSE|uncaught/i.test(s)) console.error('[server]', s.trim());
  });
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
  }
  throw new Error('server did not become healthy in 30s');
}

async function stopServer() {
  if (!serverProc) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-serverProc.pid); } catch { serverProc.kill(); }
  }
  serverProc = null;
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) });
      await sleep(200);
    } catch {
      return; // connection refused — port released
    }
  }
  throw new Error('server port still in use after kill');
}

/** All writes are fsync-flushed within ~300ms; 3s is a wide safety margin before a hard stop. */
async function flushAndStop() {
  await sleep(3000);
  await stopServer();
}

/** Mutate the persisted database while the server is stopped (simulates time passing / crash states). */
function patchData(fn) {
  const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  fn(data);
  fs.writeFileSync(DB_FILE, JSON.stringify(data));
}

process.on('exit', () => {
  if (serverProc && process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
  }
});

async function registerOwner(label) {
  const email = `${label}_${crypto.randomBytes(3).toString('hex')}@test.local`;
  const reg = await req('POST', '/auth/register', { body: { email, fullName: `Owner ${label}`, password: 'SecurePass1!' } });
  if (reg.status !== 201 || !reg.json?.data?.token) throw new Error(`register failed for ${label}: HTTP ${reg.status}`);
  return { email, token: reg.json.data.token };
}

async function createManualOrder(token, planId, slug, name, extra = {}) {
  return req('POST', '/checkout/create-order', {
    method: 'POST', token,
    body: { planId, billingInterval: 'MONTHLY', restaurantName: name, restaurantSlug: slug, paymentMode: 'MANUAL_QR', ...extra },
  });
}

async function pollJob(jobId, want = ['SUCCEEDED', 'PERMANENT_FAILURE'], tries = 40) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    const st = await req('GET', `/provisioning/${jobId}/status`);
    last = st.json?.data;
    if (last && want.includes(last.status)) return last;
    await sleep(250);
  }
  return last;
}

async function main() {
  console.log('\n=== Billing / Manual QR-UPI Repair Suite ===\n');
  console.log('Target:', BASE);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  await startServer();
  console.log('Server booted with fresh DATA_DIR');

  const admin = await req('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  const adminToken = admin.json?.data?.token;
  if (!adminToken) throw new Error(`super admin login failed: HTTP ${admin.status} ${JSON.stringify(admin.json)}`);
  const plans = await req('GET', '/plans');
  const plan = plans.json?.data?.[0];
  if (!plan) throw new Error('no plans in catalog');

  // ================================================================
  section('S1 — Server-authoritative pricing & authenticated checkout');
  const anon = await createManualOrder(null, plan.id, `anon-${crypto.randomBytes(2).toString('hex')}`, 'Anon Cafe');
  ok('Unauthenticated create-order → 401', anon.status === 401, `HTTP ${anon.status}`);

  const badInterval = await createManualOrder((await registerOwner('ivl')).token, plan.id, `ivl-${crypto.randomBytes(2).toString('hex')}`, 'Bad Interval', { billingInterval: 'WEEKLY' });
  ok('Invalid billing interval → 400', badInterval.status === 400, `HTTP ${badInterval.status}`);

  const badPlan = await createManualOrder((await registerOwner('plan')).token, 'no-such-plan', `np-${crypto.randomBytes(2).toString('hex')}`, 'No Plan');
  ok('Unknown plan → 404', badPlan.status === 404, `HTTP ${badPlan.status}`);

  const ownerA = await registerOwner('alpha');
  const slugA = `cafe-a-${crypto.randomBytes(3).toString('hex')}`;
  const tampered = await createManualOrder(ownerA.token, plan.id, slugA, 'Alpha Cafe', { subtotalMinor: 1, taxAmountMinor: 0, totalAmountMinor: 1, priceMinor: 99 });
  const dTampered = tampered.json?.data;
  const expectedTax = Math.round(plan.priceMonthlyMinor * 0.18);
  ok('Client-sent prices are ignored (server catalog math)', tampered.status === 201 &&
    dTampered?.subtotalMinor === plan.priceMonthlyMinor &&
    dTampered?.taxAmountMinor === expectedTax &&
    dTampered?.totalAmountMinor === plan.priceMonthlyMinor + expectedTax,
    `subtotal=${dTampered?.subtotalMinor} tax=${dTampered?.taxAmountMinor} total=${dTampered?.totalAmountMinor}`);
  ok('New order is CREATED, MANUAL_QR, no fabricated gateway id', dTampered?.status === 'CREATED' && dTampered?.paymentMode === 'MANUAL_QR' && dTampered?.providerOrderId === null);

  const meA = await req('GET', '/auth/me', { token: ownerA.token });
  ok('Sign-up alone grants no memberships', (meA.json?.data?.memberships || []).length === 0);
  const tenantMenu = await req('GET', '/tenant/menu', { token: ownerA.token });
  ok('Pending customer cannot access tenant features', tenantMenu.status === 403, `HTTP ${tenantMenu.status}`);
  const subsBefore = await req('GET', '/admin/subscriptions', { token: adminToken });
  ok('No subscription exists before payment approval', (subsBefore.json?.data || []).length === 0, `count=${subsBefore.json?.data?.length}`);

  // ================================================================
  section('S2 — Account refresh during checkout');
  const orderIdA = dTampered.orderId;
  const refA = `UTRA${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  // "Refresh": a brand-new session re-fetches the order by id.
  const refreshed = await req('GET', `/checkout/orders/${orderIdA}`, { token: ownerA.token });
  ok('Refreshed session restores the checkout order', refreshed.status === 200 && refreshed.json?.data?.id === orderIdA && refreshed.json?.data?.status === 'CREATED');
  const anonView = await req('GET', `/checkout/orders/${orderIdA}`);
  ok('Checkout order is never visible anonymously → 401', anonView.status === 401, `HTTP ${anonView.status}`);
  const ownerB = await registerOwner('beta');
  const foreignView = await req('GET', `/checkout/orders/${orderIdA}`, { token: ownerB.token });
  ok('Foreign account cannot view the order → 403', foreignView.status === 403, `HTTP ${foreignView.status}`);

  const submitA = await req('POST', '/payments/manual-submit', { token: ownerA.token, body: { orderId: orderIdA, paymentReference: refA } });
  ok('Reference submission → 202 PENDING_REVIEW with review window', submitA.status === 202 && submitA.json?.data?.status === 'PENDING_REVIEW' && !!submitA.json?.data?.reviewExpiresAt, `HTTP ${submitA.status}`);
  const statusRefresh = await req('GET', `/payments/manual-status/${orderIdA}`, { token: ownerA.token });
  ok('Status survives refresh (PENDING_REVIEW)', statusRefresh.status === 200 && statusRefresh.json?.data?.status === 'PENDING_REVIEW');
  ok('Status payload never exposes the payment reference', statusRefresh.status === 200 && !('paymentReference' in (statusRefresh.json?.data || {})));
  const resubmitSame = await req('POST', '/payments/manual-submit', { token: ownerA.token, body: { orderId: orderIdA, paymentReference: refA } });
  ok('Duplicate submit with SAME reference is idempotent (202)', resubmitSame.status === 202 && resubmitSame.json?.data?.status === 'PENDING_REVIEW' && resubmitSame.json?.meta?.idempotent === true, `HTTP ${resubmitSame.status}`);
  const resubmitDiff = await req('POST', '/payments/manual-submit', { token: ownerA.token, body: { orderId: orderIdA, paymentReference: `UTRDIFF${crypto.randomBytes(2).toString('hex')}` } });
  ok('Resubmit with a DIFFERENT reference while pending → 409', resubmitDiff.status === 409, `HTTP ${resubmitDiff.status}`);

  // ================================================================
  section('S3 — Unauthorized payment review');
  const noAuthList = await req('GET', '/admin/manual-payments');
  ok('Manual payments list without token → 401', noAuthList.status === 401, `HTTP ${noAuthList.status}`);
  const ownerList = await req('GET', '/admin/manual-payments', { token: ownerA.token });
  ok('Manual payments list for non-admin → 403', ownerList.status === 403, `HTTP ${ownerList.status}`);
  const noAuthApprove = await req('POST', `/admin/manual-payments/${orderIdA}/approve`);
  ok('Approve without token → 401', noAuthApprove.status === 401, `HTTP ${noAuthApprove.status}`);
  const ownerApprove = await req('POST', `/admin/manual-payments/${orderIdA}/approve`, { token: ownerA.token });
  ok('Approve by non-admin → 403', ownerApprove.status === 403, `HTTP ${ownerApprove.status}`);
  const ownerReject = await req('POST', `/admin/manual-payments/${orderIdA}/reject`, { token: ownerA.token });
  ok('Reject by non-admin → 403', ownerReject.status === 403, `HTTP ${ownerReject.status}`);
  const ownerRetry = await req('POST', `/provisioning/job_x/retry`, { token: ownerA.token });
  ok('Provisioning retry by non-admin → 401/403', ownerRetry.status === 401 || ownerRetry.status === 403, `HTTP ${ownerRetry.status}`);

  // ================================================================
  section('S4 — Successful manual review');
  const approveA = await req('POST', `/admin/manual-payments/${orderIdA}/approve`, { token: adminToken, body: { note: 'Verified against bank statement.' } });
  ok('Super Admin approval → PAID + job', approveA.status === 200 && approveA.json?.data?.status === 'PAID' && !!approveA.json?.data?.jobId, `HTTP ${approveA.status}`);
  const jobAId = approveA.json?.data?.jobId;
  const jobA = await pollJob(jobAId);
  ok('Provisioning job reaches SUCCEEDED', jobA?.status === 'SUCCEEDED', `status=${jobA?.status} step=${jobA?.currentStep}`);
  const tenantAId = jobA?.tenantId;
  ok('Workspace tenant exists', !!tenantAId);
  const tenants1 = await req('GET', '/admin/tenants', { token: adminToken });
  const tenantAOwn = (tenants1.json?.data || []).find((t) => t.slug === slugA);
  const meA2 = await req('GET', '/auth/me', { token: ownerA.token });
  const ownerAId = meA2.json?.data?.user?.id;
  const memberA = (meA2.json?.data?.memberships || []).some((m) => m.tenantId === tenantAId);
  ok('Paying account received OWNER membership', memberA && tenantAOwn?.ownerUserId === ownerAId, `slug=${tenantAOwn?.slug} owner=${tenantAOwn?.ownerUserId}`);
  const subs1 = await req('GET', '/admin/subscriptions', { token: adminToken });
  const subA = (subs1.json?.data || []).find((s) => s.tenantId === tenantAId);
  ok('Subscription ACTIVE on the paid plan', subA?.status === 'ACTIVE' && subA?.planId === plan.id, `plan=${subA?.planId} status=${subA?.status}`);
  const menuA = await req('GET', '/tenant/menu', { token: ownerA.token, tenantId: tenantAId });
  ok('Workspace is available to the owner after provisioning', menuA.status === 200, `HTTP ${menuA.status}`);

  const listAfterApprove = await req('GET', '/admin/manual-payments', { token: adminToken });
  const listedA = (listAfterApprove.json?.data || []).find((o) => o.id === orderIdA);
  ok('Reconciliation view still shows the full reference to Super Admin', listedA?.paymentReference === refA);
  const audit1 = await req('GET', '/admin/audit?limit=500', { token: adminToken });
  const approveEvt = (audit1.json?.data || []).find((e) => e.action === 'MANUAL_PAYMENT_APPROVED' && e.entityId === orderIdA);
  const submitEvt = (audit1.json?.data || []).find((e) => e.action === 'MANUAL_PAYMENT_SUBMITTED' && e.entityId === orderIdA);
  ok('Audit stores APPROVED event with MASKED reference', !!approveEvt && !approveEvt.details.includes(refA) && approveEvt.details.includes('****'), approveEvt?.details || 'missing');
  ok('Audit stores SUBMITTED event with MASKED reference', !!submitEvt && !submitEvt.details.includes(refA) && submitEvt.details.includes('****'), submitEvt?.details || 'missing');

  // ================================================================
  section('S5 — Duplicate approval is idempotent');
  const approveAgain = await req('POST', `/admin/manual-payments/${orderIdA}/approve`, { token: adminToken });
  ok('Second approval → idempotent 200 with the SAME job', approveAgain.status === 200 && approveAgain.json?.data?.idempotent === true && approveAgain.json?.data?.jobId === jobAId, `HTTP ${approveAgain.status} job=${approveAgain.json?.data?.jobId}`);
  const jobs1 = await req('GET', '/admin/provisioning/jobs', { token: adminToken });
  const jobsForA = (jobs1.json?.data || []).filter((j) => j.checkoutOrderId === orderIdA);
  ok('No duplicate provisioning job after repeat approval', jobsForA.length === 1, `jobs=${jobsForA.length}`);
  const tenants2 = await req('GET', '/admin/tenants', { token: adminToken });
  ok('No duplicate tenant after repeat approval', (tenants2.json?.data || []).length === (tenants1.json?.data || []).length, `tenants=${(tenants2.json?.data || []).length}`);
  const audit2 = await req('GET', '/admin/audit?limit=500', { token: adminToken });
  const approveCount = (audit2.json?.data || []).filter((e) => e.action === 'MANUAL_PAYMENT_APPROVED' && e.entityId === orderIdA).length;
  ok('Exactly ONE approval audit entry', approveCount === 1, `count=${approveCount}`);

  // ================================================================
  section('S6 — Rejected payment');
  const slugB = `cafe-b-${crypto.randomBytes(3).toString('hex')}`;
  const orderB = await createManualOrder(ownerB.token, plan.id, slugB, 'Beta Cafe');
  const orderIdB = orderB.json?.data?.orderId;
  const refB = `UTRB${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  await req('POST', '/payments/manual-submit', { token: ownerB.token, body: { orderId: orderIdB, paymentReference: refB } });
  const rejectB = await req('POST', `/admin/manual-payments/${orderIdB}/reject`, { token: adminToken, body: { note: 'Transaction reference not found in bank statement.' } });
  ok('Rejection → REVIEW_REJECTED with note', rejectB.status === 200 && rejectB.json?.data?.status === 'REVIEW_REJECTED' && !!rejectB.json?.data?.reviewNote, `HTTP ${rejectB.status}`);
  const rejectBAgain = await req('POST', `/admin/manual-payments/${orderIdB}/reject`, { token: adminToken });
  ok('Duplicate rejection is idempotent (200)', rejectBAgain.status === 200 && rejectBAgain.json?.meta?.idempotent === true && rejectBAgain.json?.data?.status === 'REVIEW_REJECTED', `HTTP ${rejectBAgain.status}`);
  const approveRejected = await req('POST', `/admin/manual-payments/${orderIdB}/approve`, { token: adminToken });
  ok('Approving a rejected request → 409', approveRejected.status === 409, `HTTP ${approveRejected.status}`);
  const statusB = await req('GET', `/payments/manual-status/${orderIdB}`, { token: ownerB.token });
  ok('Customer sees REJECTED + review note', statusB.json?.data?.status === 'REVIEW_REJECTED' && !!statusB.json?.data?.reviewNote);
  const tenantBList = await req('GET', '/admin/tenants', { token: adminToken });
  ok('Rejected payment provisions NO workspace', !(tenantBList.json?.data || []).some((t) => t.slug === slugB));
  const menuB = await req('GET', '/tenant/menu', { token: ownerB.token });
  ok('Rejected customer cannot access tenant features', menuB.status === 403, `HTTP ${menuB.status}`);
  const refB2 = `UTRB2${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const resubmitB = await req('POST', '/payments/manual-submit', { token: ownerB.token, body: { orderId: orderIdB, paymentReference: refB2 } });
  ok('Customer can resubmit after rejection → PENDING_REVIEW', resubmitB.status === 202 && resubmitB.json?.data?.status === 'PENDING_REVIEW', `HTTP ${resubmitB.status}`);
  const rejectB2 = await req('POST', `/admin/manual-payments/${orderIdB}/reject`, { token: adminToken, body: { note: 'Still unverifiable.' } });
  ok('Resubmitted request can be rejected again', rejectB2.status === 200 && rejectB2.json?.data?.status === 'REVIEW_REJECTED');
  const tenantsAfterB = await req('GET', '/admin/tenants', { token: adminToken });
  ok('Still no workspace for the rejected account', !(tenantsAfterB.json?.data || []).some((t) => t.slug === slugB));

  // Duplicate transaction reference cannot be reused on a new order (approved refA is live)
  const dupRefOrder = await createManualOrder(ownerB.token, plan.id, `cafe-dup-${crypto.randomBytes(2).toString('hex')}`, 'Dup Ref Cafe');
  const dupRefSubmit = await req('POST', '/payments/manual-submit', { token: ownerB.token, body: { orderId: dupRefOrder.json?.data?.orderId, paymentReference: refA } });
  ok('Approved reference cannot be reused on another order → 409', dupRefSubmit.status === 409 && dupRefSubmit.json?.error?.code === 'DUPLICATE_PAYMENT_REFERENCE', `HTTP ${dupRefSubmit.status}`);

  // ================================================================
  section('S7 — Expired payment request');
  const ownerC = await registerOwner('gamma');
  const slugC = `cafe-c-${crypto.randomBytes(3).toString('hex')}`;
  const orderC = await createManualOrder(ownerC.token, plan.id, slugC, 'Gamma Cafe');
  const orderIdC = orderC.json?.data?.orderId;
  await req('POST', '/payments/manual-submit', { token: ownerC.token, body: { orderId: orderIdC, paymentReference: `UTRC${crypto.randomBytes(4).toString('hex').toUpperCase()}` } });
  await flushAndStop();
  patchData((data) => {
    const o = data.checkoutOrders[orderIdC];
    o.reviewExpiresAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  });
  await startServer();
  const approveExpired = await req('POST', `/admin/manual-payments/${orderIdC}/approve`, { token: adminToken });
  ok('Approving an expired request → 410 CHECKOUT_EXPIRED', approveExpired.status === 410 && approveExpired.json?.error?.code === 'CHECKOUT_EXPIRED', `HTTP ${approveExpired.status}`);
  const statusExpired = await req('GET', `/payments/manual-status/${orderIdC}`, { token: ownerC.token });
  ok('Customer sees EXPIRED state', statusExpired.json?.data?.status === 'EXPIRED');
  const submitExpired = await req('POST', '/payments/manual-submit', { token: ownerC.token, body: { orderId: orderIdC, paymentReference: `UTRC2${crypto.randomBytes(3).toString('hex').toUpperCase()}` } });
  ok('Resubmitting an expired request → 410 (create a new order)', submitExpired.status === 410, `HTTP ${submitExpired.status}`);
  const tenantC = await req('GET', '/admin/tenants', { token: adminToken });
  ok('Expired request provisions NO workspace', !(tenantC.json?.data || []).some((t) => t.slug === slugC));
  const audit3 = await req('GET', '/admin/audit?limit=500', { token: adminToken });
  ok('Expiry is audited', (audit3.json?.data || []).some((e) => e.action === 'MANUAL_PAYMENT_REVIEW_EXPIRED' && e.entityId === orderIdC));

  // ================================================================
  section('S8 — Tenant ownership: provisioning failure (slug collision)');
  const slugX = `cafe-x-${crypto.randomBytes(3).toString('hex')}`;
  const orderX = await createManualOrder(ownerA.token, plan.id, slugX, 'X Cafe');
  const orderIdX = orderX.json?.data?.orderId;
  await req('POST', '/payments/manual-submit', { token: ownerA.token, body: { orderId: orderIdX, paymentReference: `UTRX${crypto.randomBytes(4).toString('hex').toUpperCase()}` } });
  const approveX = await req('POST', `/admin/manual-payments/${orderIdX}/approve`, { token: adminToken });
  const jobX = await pollJob(approveX.json?.data?.jobId);
  ok('Control workspace (slug X) provisioned for account A', jobX?.status === 'SUCCEEDED' && !!jobX?.tenantId);

  const clashAttempt = await createManualOrder(ownerB.token, plan.id, slugX, 'X Steal Cafe');
  ok('Same URL cannot be purchased by another account → 409', clashAttempt.status === 409 && clashAttempt.json?.error?.code === 'SLUG_ALREADY_EXISTS', `HTTP ${clashAttempt.status}`);

  const ownerD = await registerOwner('delta');
  const slugY = `cafe-y-${crypto.randomBytes(3).toString('hex')}`;
  const orderY = await createManualOrder(ownerD.token, plan.id, slugY, 'Y Cafe');
  const orderIdY = orderY.json?.data?.orderId;
  const refY = `UTRY${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  await req('POST', '/payments/manual-submit', { token: ownerD.token, body: { orderId: orderIdY, paymentReference: refY } });
  // Crash-window simulation: the order's URL is re-pointed at account A's live workspace.
  await flushAndStop();
  patchData((data) => { data.checkoutOrders[orderIdY].restaurantSlug = slugX; });
  await startServer();
  const approveY = await req('POST', `/admin/manual-payments/${orderIdY}/approve`, { token: adminToken });
  ok('Approval still succeeds (payment is real)', approveY.status === 200 && approveY.json?.data?.status === 'PAID');
  const jobY = await pollJob(approveY.json?.data?.jobId);
  ok('Provisioning fails PERMANENTLY on foreign slug (SLUG_TAKEN)', jobY?.status === 'PERMANENT_FAILURE' && String(jobY?.lastError || '').includes('SLUG_TAKEN'), `status=${jobY?.status} err=${jobY?.lastError}`);
  const tenants3 = await req('GET', '/admin/tenants', { token: adminToken });
  const xTenant = (tenants3.json?.data || []).find((t) => t.slug === slugX);
  const meD0 = await req('GET', '/auth/me', { token: ownerD.token });
  ok('Foreign workspace was NOT adopted (owner unchanged)', !!xTenant && xTenant.ownerUserId !== meD0.json?.data?.user?.id, `owner=${xTenant?.ownerUserId}`);
  const meD = await req('GET', '/auth/me', { token: ownerD.token });
  ok('Failed provisioning grants NO membership', (meD.json?.data?.memberships || []).length === 0, `memberships=${(meD.json?.data?.memberships || []).length}`);
  const menuD = await req('GET', '/tenant/menu', { token: ownerD.token, tenantId: xTenant?.id });
  ok('Failed buyer cannot enter the foreign workspace', menuD.status === 403, `HTTP ${menuD.status}`);

  // ================================================================
  section('S9 — Provisioning failure and recovery + duplicate retry');
  await flushAndStop();
  patchData((data) => { data.checkoutOrders[orderIdY].restaurantSlug = slugY; });
  await startServer();
  const approveY2 = await req('POST', `/admin/manual-payments/${orderIdY}/approve`, { token: adminToken });
  ok('Re-approval after conflict resolution queues a FRESH job', approveY2.status === 200 && approveY2.json?.data?.idempotent === true && approveY2.json?.data?.jobId !== jobY?.id, `job=${approveY2.json?.data?.jobId}`);
  const jobY2 = await pollJob(approveY2.json?.data?.jobId);
  ok('Recovered job reaches SUCCEEDED', jobY2?.status === 'SUCCEEDED', `status=${jobY2?.status} step=${jobY2?.currentStep}`);
  const meD2 = await req('GET', '/auth/me', { token: ownerD.token });
  ok('Recovered provisioning grants the workspace to the buyer', (meD2.json?.data?.memberships || []).some((m) => m.tenantId === jobY2?.tenantId));
  const tenants4 = await req('GET', '/admin/tenants', { token: adminToken });
  const yTenant = (tenants4.json?.data || []).find((t) => t.slug === slugY);
  const yOwnerMe = await req('GET', '/auth/me', { token: ownerD.token });
  ok('Workspace owner is the paying account', yTenant?.ownerUserId === yOwnerMe.json?.data?.user?.id, `owner=${yTenant?.ownerUserId}`);
  const jobs2 = await req('GET', '/admin/provisioning/jobs', { token: adminToken });
  const jobsForY = (jobs2.json?.data || []).filter((j) => j.checkoutOrderId === orderIdY);
  ok('Exactly one failed + one succeeded job (auditable history)', jobsForY.length === 2 && jobsForY.some((j) => j.status === 'PERMANENT_FAILURE') && jobsForY.some((j) => j.status === 'SUCCEEDED'), `jobs=${jobsForY.length}`);

  const retry1 = await req('POST', `/provisioning/${jobY2?.id}/retry`, { token: adminToken });
  const retry2 = await req('POST', `/provisioning/${jobY2?.id}/retry`, { token: adminToken });
  ok('Duplicate provisioning retries are idempotent (SUCCEEDED stays single)', retry1.status === 200 && retry2.status === 200 && retry2.json?.data?.status === 'SUCCEEDED', `HTTP ${retry1.status}/${retry2.status}`);
  const tenants5 = await req('GET', '/admin/tenants', { token: adminToken });
  ok('No duplicate tenant after duplicate retries', (tenants5.json?.data || []).length === (tenants4.json?.data || []).length, `tenants=${(tenants5.json?.data || []).length}`);
  const subs2 = await req('GET', '/admin/subscriptions', { token: adminToken });
  ok('Exactly one subscription per workspace', new Set((subs2.json?.data || []).map((s) => s.tenantId)).size === (subs2.json?.data || []).length, `subs=${(subs2.json?.data || []).length}`);

  // ================================================================
  section('S10 — Restart while provisioning is pending');
  const tenantsBeforeRestart = (tenants5.json?.data || []).length;
  await flushAndStop();
  patchData((data) => {
    const job = data.provisioningJobs[jobAId];
    job.status = 'PROCESSING'; // crashed mid-flight
    job.currentStep = 'Persisted mid-flight before restart';
    job.updatedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // lock expired
  });
  await startServer();
  const jobAAfter = await pollJob(jobAId);
  ok('Interrupted job is reclaimed on restart and finishes', jobAAfter?.status === 'SUCCEEDED', `status=${jobAAfter?.status}`);
  const tenantsAfterRestart = await req('GET', '/admin/tenants', { token: adminToken });
  ok('Restart recovery creates no duplicate tenants', (tenantsAfterRestart.json?.data || []).length === tenantsBeforeRestart, `tenants=${(tenantsAfterRestart.json?.data || []).length}`);
  const subsAfterRestart = await req('GET', '/admin/subscriptions', { token: adminToken });
  ok('Restart recovery keeps subscriptions 1:1 with tenants', new Set((subsAfterRestart.json?.data || []).map((s) => s.tenantId)).size === (subsAfterRestart.json?.data || []).length);
  const statusAAfter = await req('GET', `/payments/manual-status/${orderIdA}`, { token: ownerA.token });
  ok('Payment stays PAID across restarts', statusAAfter.json?.data?.status === 'PAID');
  const menuAAfter = await req('GET', '/tenant/menu', { token: ownerA.token, tenantId: tenantAId });
  ok('Workspace available after recovery restart', menuAAfter.status === 200, `HTTP ${menuAAfter.status}`);

  await stopServer();
  console.log(`\n========== SUMMARY ==========`);
  console.log(`PASS: ${pass}  FAIL: ${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
