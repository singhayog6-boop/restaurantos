/**
 * orders-lifecycle.mjs — HTTP-level test suite for the v5.9 order overhaul.
 *
 * Boots its own RestaurantOS server on a private port with a fresh DATA_DIR, provisions two
 * restaurants through the real signup/checkout/provisioning flow, then exercises the full
 * order matrix over real HTTP: creation + idempotency, transition enforcement, settlement,
 * cancellation, refund, universal search/filters/pagination, tenant isolation, customer
 * recovery links, historical price integrity, reports/CSV — and finally RESTARTS the server
 * to prove orders, timelines and recovery links survive a process restart.
 *
 * Run: node src/tests/orders-lifecycle.mjs
 */

import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const PORT = process.env.TEST_PORT || '3190';
const BASE = `http://127.0.0.1:${PORT}/api`;
const DATA_DIR = path.join(process.env.TEMP || 'C:\\Temp', 'ros-orders-lifecycle');

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${label} ${extra}`); }
  else { fail++; console.log(`  ✗ ${label} ${extra}`); }
};
const section = (name) => console.log(`\n--- ${name} ---`);

async function req(method, p, { body, token, tenantId } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  // Read the body ONCE (an endpoint may return CSV, not JSON).
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON (e.g. CSV) */ }
  return { status: res.status, json, text };
}

// ---------------------------------------------------------------- server lifecycle
let serverProc = null;

async function startServer() {
  const tsxBin = path.join(root, 'node_modules/tsx/dist/cli.mjs');
  serverProc = spawn(process.execPath, [tsxBin, path.join(root, 'server.ts')], {
    cwd: root,
    env: { ...process.env, PORT, DATA_DIR, NODE_ENV: 'development', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', () => {});
  serverProc.stderr.on('data', (d) => {
    const s = String(d);
    if (/Fatal|EADDRINUSE|uncaught/i.test(s)) console.error('[server]', s.trim());
  });
  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
  }
  throw new Error('server did not become healthy in 30s');
}

async function stopServer() {
  if (!serverProc) return;
  // tsx wraps the real node server process — kill the whole tree so the port is released.
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(serverProc.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-serverProc.pid); } catch { serverProc.kill(); }
  }
  serverProc = null;
  // Wait until the health endpoint actually goes down (guards against a surviving child).
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(500) });
      await new Promise((r) => setTimeout(r, 200));
    } catch {
      return; // connection refused — port released
    }
  }
  throw new Error('server port still in use after kill');
}

// ---------------------------------------------------------------- provisioning
async function provisionOwner({ email, fullName, slug }) {
  const reg = await req('POST', '/auth/register', { body: { email, fullName, password: 'SecurePass1!', phone: '+91 98765 43210' } });
  const token = reg.json?.data?.token;
  if (!token) throw new Error(`register failed for ${email}: ${JSON.stringify(reg.json)}`);
  const plans = await req('GET', '/plans', { token });
  const planId = plans.json?.data?.[0]?.id || 'starter';
  const order = await req('POST', '/checkout/create-order', {
    token,
    body: { planId, billingInterval: 'MONTHLY', restaurantName: fullName.replace(' Owner', ' Kitchen'), restaurantSlug: slug, userEmail: email, paymentMode: 'GATEWAY' },
  });
  const orderId = order.json?.data?.orderId, providerOrderId = order.json?.data?.providerOrderId;
  const payId = `pay_${crypto.randomBytes(4).toString('hex')}`;
  const sign = await req('POST', '/payments/sandbox/sign', { body: { orderId, providerPaymentId: payId, providerOrderId } });
  const ver = await req('POST', '/payments/verify', { body: { orderId, providerPaymentId: payId, providerSignature: sign.json?.data?.providerSignature, providerOrderId } });
  const jobId = ver.json?.data?.jobId;
  let tenantId = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const st = await req('GET', `/provisioning/${jobId}/status`, { token });
    if (st.json?.data?.status === 'SUCCEEDED') { tenantId = st.json.data.tenantId; break; }
    if (st.json?.data?.status === 'FAILED') throw new Error(`provisioning failed for ${slug}`);
  }
  if (!tenantId) throw new Error(`provisioning did not finish for ${slug}`);
  return { email, token, tenantId, slug };
}

async function seedTenant(owner) {
  const h = { token: owner.token, tenantId: owner.tenantId };
  const t = await req('POST', '/tenant/tables', { ...h, body: { tableNumber: 'T1', seatingCapacity: 4, section: 'Main' } });
  if (t.status !== 201) throw new Error(`table seed failed: ${t.status} ${JSON.stringify(t.json)}`);
  const cats = await req('GET', '/tenant/menu', h);
  let catId = (cats.json?.data?.categories || [])[0]?.id;
  if (!catId) catId = (await req('POST', '/tenant/menu/categories', { ...h, body: { name: 'Starters', sortOrder: 1 } })).json?.data?.id;
  const paneer = await req('POST', '/tenant/menu/items', { ...h, body: { categoryId: catId, name: 'Paneer Tikka', description: 'Char-grilled cottage cheese.', priceMinor: 28000, dietaryType: 'VEG' } });
  const butter = await req('POST', '/tenant/menu/items', { ...h, body: { categoryId: catId, name: 'Butter Chicken', description: 'Tomato & butter gravy.', priceMinor: 42000, dietaryType: 'NON_VEG' } });
  await req('POST', '/tenant/coupons', { ...h, body: { code: 'WELCOME10', percentOff: 10, active: true } });
  await req('PATCH', '/tenant/settings/tax', { ...h, body: { taxRatePercent: 5 } });
  return { tableId: t.json.data.id, paneerId: paneer.json.data.id, butterId: butter.json.data.id, catId };
}

// ================================================================= main
(async () => {
  // Fresh data dir for run 1 (restart persistence reuses it).
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  console.log(`Booting server on :${PORT} (DATA_DIR=${DATA_DIR}) …`);
  await startServer();

  const stamp = Date.now().toString(36).slice(-5).toLowerCase();
  const A = await provisionOwner({ email: `orders-a-${stamp}@test.local`, fullName: 'Alpha Owner', slug: `orders-a-${stamp}` });
  const seedA = await seedTenant(A);
  const B = await provisionOwner({ email: `orders-b-${stamp}@test.local`, fullName: 'Beta Owner', slug: `orders-b-${stamp}` });
  const seedB = await seedTenant(B);
  const ha = { token: A.token, tenantId: A.tenantId };
  const hb = { token: B.token, tenantId: B.tenantId };

  // ------------------------------------------------------------ 1. POS creation
  section('1. POS order creation (server-authoritative)');
  const r1 = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'TAKEAWAY',
    items: [{ menuItemId: seedA.paneerId, quantity: 2 }],
    idempotencyKey: 'pos_k1',
    customerName: 'Rahul Sharma',
    customerPhone: '+91 98765 43210',
  } });
  ok('created 201', r1.status === 201, `status=${r1.status} ${JSON.stringify(r1.json?.error || '')}`);
  const o1 = r1.json?.data;
  ok('server-priced subtotal 56000', o1?.subtotalMinor === 56000, `got=${o1?.subtotalMinor}`);
  ok('server-priced tax @5% = 2800', o1?.taxMinor === 2800, `got=${o1?.taxMinor}`);
  ok('total 58800', o1?.totalMinor === 58800, `got=${o1?.totalMinor}`);
  ok('source POS', o1?.source === 'POS');
  ok('phone normalized to 9876543210', o1?.customerPhone === '9876543210', `got=${o1?.customerPhone}`);
  ok('customer name captured', o1?.customerName === 'Rahul Sharma');
  ok('recovery token issued (hex, >=16)', /^[a-f0-9]{16,}$/i.test(o1?.recoveryToken || ''));
  ok('order number format ORD-*', /^ORD-[A-Z0-9]+$/.test(o1?.orderNumber || ''));
  ok('timeline starts with PLACED', o1?.timeline?.[0]?.event === 'PLACED', `timeline=${JSON.stringify(o1?.timeline)}`);
  ok('payment status UNPAID', o1?.paymentStatus === 'UNPAID');

  section('2. Duplicate submission protection');
  const r1replay = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'TAKEAWAY',
    items: [{ menuItemId: seedA.paneerId, quantity: 2 }],
    idempotencyKey: 'pos_k1',
    customerName: 'Rahul Sharma',
    customerPhone: '+91 98765 43210',
  } });
  ok('same key+payload replays as idempotent', r1replay.json?.data?.orderNumber === o1.orderNumber && r1replay.json?.meta?.idempotent === true,
    `status=${r1replay.status} meta=${JSON.stringify(r1replay.json?.meta)}`);
  const r1conflict = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'TAKEAWAY',
    items: [{ menuItemId: seedA.paneerId, quantity: 3 }],
    idempotencyKey: 'pos_k1',
    customerName: 'Rahul Sharma',
    customerPhone: '+91 98765 43210',
  } });
  ok('same key + different payload => 409', r1conflict.status === 409, `status=${r1conflict.status}`);

  section('3. Invalid customer identity rejected');
  const badPhone = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'TAKEAWAY', items: [{ menuItemId: seedA.paneerId, quantity: 1 }], customerPhone: '12345',
  } });
  ok('bad phone => 400', badPhone.status === 400, `status=${badPhone.status}`);

  // ------------------------------------------------------------ 4. Settle
  section('4. Settlement (reference, idempotency, table release)');
  const r2 = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'DINE_IN', tableId: seedA.tableId,
    items: [{ menuItemId: seedA.butterId, quantity: 1 }],
    idempotencyKey: 'pos_k2',
    customerName: 'Priya Patel', customerPhone: '9876543211',
  } });
  ok('dine-in order created', r2.status === 201, `status=${r2.status}`);
  const o2 = r2.json?.data;
  ok('total 44100 (42000 + 5% GST)', o2?.totalMinor === 44100, `got=${o2?.totalMinor}`);
  const tablesAfterPlace = await req('GET', '/tenant/tables', ha);
  ok('table OCCUPIED while order active', (tablesAfterPlace.json?.data || []).find((t) => t.id === seedA.tableId)?.status === 'OCCUPIED');
  const settle1 = await req('POST', `/tenant/orders/${o2.id}/settle`, { ...ha, body: { paymentMethod: 'UPI_QR', paymentReference: 'UPI-TEST-777' } });
  ok('settle 200 + PAID', settle1.status === 200 && settle1.json?.data?.paymentStatus === 'PAID', `status=${settle1.status}`);
  ok('payment reference stored', settle1.json?.data?.paymentReference === 'UPI-TEST-777');
  ok('status bumped to COMPLETED', settle1.json?.data?.status === 'COMPLETED');
  ok('completedAt set', !!settle1.json?.data?.completedAt);
  ok('SETTLED timeline event', (settle1.json?.data?.timeline || []).some((e) => e.event === 'SETTLED'));
  const settleAgain = await req('POST', `/tenant/orders/${o2.id}/settle`, { ...ha, body: { paymentMethod: 'UPI_QR' } });
  ok('second settle is idempotent (no double payment)', settleAgain.json?.meta?.idempotent === true, `meta=${JSON.stringify(settleAgain.json?.meta)}`);
  const tablesAfterSettle = await req('GET', '/tenant/tables', ha);
  ok('table released after settle', (tablesAfterSettle.json?.data || []).find((t) => t.id === seedA.tableId)?.status === 'AVAILABLE');

  // ------------------------------------------------------------ 5. Guest QR order + lifecycle walk
  section('5. Guest QR order + status lifecycle');
  const rq = await req('POST', `/public/orders/${A.slug}`, { body: {
    tableNumber: 'T1',
    items: [{ menuItemId: seedA.paneerId, quantity: 1 }],
    idempotencyKey: 'qr_k1',
    customerName: 'Guest User', customerPhone: '9812345670',
  } });
  ok('guest order 201', rq.status === 201, `status=${rq.status} ${JSON.stringify(rq.json?.error || '')}`);
  const oq = rq.json?.data;
  ok('guest order carries recovery token', /^[a-f0-9]{16,}$/i.test(oq?.recoveryToken || ''));
  // find the full order id via owner search (guest response has no id)
  const gqList = await req('GET', `/tenant/orders/search?search=${oq.orderNumber}`, ha);
  const oqFull = (gqList.json?.data || [])[0];
  ok('owner can see the guest order (source QR_GUEST)', oqFull?.source === 'QR_GUEST', `row=${JSON.stringify(oqFull && { source: oqFull.source, orderNumber: oqFull.orderNumber })}`);

  const walk = [['PREPARING', 200], ['READY', 200], ['SERVED', 200], ['COMPLETED', 200]];
  let walkOk = true;
  for (const [st, want] of walk) {
    const r = await req('PATCH', `/tenant/orders/${oqFull.id}/status`, { ...ha, body: { status: st } });
    if (r.status !== want) { walkOk = false; ok(`transition -> ${st} (${want})`, false, `got=${r.status}`); }
  }
  ok('full lifecycle PLACED→PREPARING→READY→SERVED→COMPLETED accepted', walkOk);
  const oqDone = await req('GET', `/tenant/orders/${oqFull.id}/detail`, ha);
  ok('completedAt set after COMPLETED', !!oqDone.json?.data?.completedAt);
  ok('timeline recorded every transition', (oqDone.json?.data?.timeline || []).filter((e) => e.event === 'STATUS').length === 4,
    `events=${JSON.stringify((oqDone.json?.data?.timeline || []).map((e) => (e.from ? `${e.from}->${e.to}` : e.event)))}`);
  const invalidAfterDone = await req('PATCH', `/tenant/orders/${oqFull.id}/status`, { ...ha, body: { status: 'PREPARING' } });
  ok('invalid transition after COMPLETED rejected', invalidAfterDone.status === 400, `status=${invalidAfterDone.status}`);

  section('6. Invalid transitions rejected on a live order');
  const skip1 = await req('PATCH', `/tenant/orders/${o1.id}/status`, { ...ha, body: { status: 'READY' } });
  ok('PLACED -> READY rejected', skip1.status === 400, `status=${skip1.status}`);
  const skip2 = await req('PATCH', `/tenant/orders/${o1.id}/status`, { ...ha, body: { status: 'COMPLETED' } });
  ok('PLACED -> COMPLETED rejected', skip2.status === 400, `status=${skip2.status}`);

  // ------------------------------------------------------------ 7. Cancellation
  section('7. Cancellation (reason, table release, immutability)');
  const r4 = await req('POST', '/tenant/orders', { ...ha, body: {
    orderType: 'DINE_IN', tableId: seedA.tableId,
    items: [{ menuItemId: seedA.paneerId, quantity: 1 }],
    idempotencyKey: 'pos_k4',
  } });
  const o4 = r4.json?.data;
  const cancel = await req('PATCH', `/tenant/orders/${o4.id}/status`, { ...ha, body: { status: 'CANCELLED', reason: 'Guest left before preparing' } });
  ok('cancel accepted', cancel.status === 200, `status=${cancel.status}`);
  ok('cancelledAt set', !!cancel.json?.data?.cancelledAt);
  ok('cancellation reason stored', cancel.json?.data?.cancellationReason === 'Guest left before preparing');
  const tablesAfterCancel = await req('GET', '/tenant/tables', ha);
  ok('table released after cancel', (tablesAfterCancel.json?.data || []).find((t) => t.id === seedA.tableId)?.status === 'AVAILABLE');
  const settleCancelled = await req('POST', `/tenant/orders/${o4.id}/settle`, { ...ha, body: { paymentMethod: 'CASH' } });
  ok('settling a cancelled order rejected', settleCancelled.status === 400, `status=${settleCancelled.status}`);
  const stillThere = await req('GET', `/tenant/orders/${o4.id}/detail`, ha);
  ok('cancelled order stays in history (not deleted)', stillThere.status === 200 && stillThere.json?.data?.status === 'CANCELLED');

  // ------------------------------------------------------------ 8. Refund
  section('8. Refund (idempotent, audited, only for paid)');
  const refundUnpaid = await req('POST', `/tenant/orders/${o1.id}/refund`, { ...ha, body: { reason: 'no money paid' } });
  ok('refund of UNPAID order => 400', refundUnpaid.status === 400, `status=${refundUnpaid.status}`);
  const refund = await req('POST', `/tenant/orders/${o2.id}/refund`, { ...ha, body: { reason: 'Item cold on arrival' } });
  ok('refund 200 + REFUNDED', refund.status === 200 && refund.json?.data?.paymentStatus === 'REFUNDED', `status=${refund.status}`);
  ok('refund metadata stored', refund.json?.data?.refund?.reason === 'Item cold on arrival' && !!refund.json?.data?.refund?.at);
  ok('REFUNDED timeline event', (refund.json?.data?.timeline || []).some((e) => e.event === 'REFUNDED'));
  const refundAgain = await req('POST', `/tenant/orders/${o2.id}/refund`, { ...ha, body: { reason: 'again' } });
  ok('second refund idempotent', refundAgain.json?.meta?.idempotent === true, `meta=${JSON.stringify(refundAgain.json?.meta)}`);

  // ------------------------------------------------------------ 9. Universal search
  section('9. Universal search & filters');
  // 12 bulk orders for pagination + search variety (TAKEAWAY — no table contention)
  for (let i = 0; i < 12; i++) {
    await req('POST', '/tenant/orders', { ...ha, body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: i % 2 === 0 ? seedA.paneerId : seedA.butterId, quantity: 1 }],
      idempotencyKey: `bulk_${i}`,
      customerName: `Bulk Customer ${i}`,
      customerPhone: `98000000${String(i).padStart(2, '0')}`,
    } });
  }

  const byNumber = await req('GET', `/tenant/orders/search?search=${o2.orderNumber}`, ha);
  ok('search by order number finds it', byNumber.json?.meta?.total === 1 && byNumber.json?.data?.[0]?.orderNumber === o2.orderNumber, `total=${byNumber.json?.meta?.total}`);
  const byPhone = await req('GET', '/tenant/orders/search?search=9812345670', ha);
  ok('search by customer phone finds guest order', byPhone.json?.meta?.total === 1 && byPhone.json?.data?.[0]?.orderNumber === oq.orderNumber, `total=${byPhone.json?.meta?.total}`);
  const byPhonePartial = await req('GET', '/tenant/orders/search?search=43210', ha);
  ok('partial phone digits match (>=3 digits)', byPhonePartial.json?.meta?.total === 1 && byPhonePartial.json?.data?.[0]?.customerName === 'Rahul Sharma', `total=${byPhonePartial.json?.meta?.total}`);
  const byName = await req('GET', '/tenant/orders/search?search=Rahul', ha);
  ok('search by customer name', byName.json?.meta?.total === 1 && byName.json?.data?.[0]?.customerName === 'Rahul Sharma');
  const byItem = await req('GET', '/tenant/orders/search?search=Butter%20Chicken', ha);
  ok('search by item name (multi-match)', (byItem.json?.meta?.total || 0) >= 2, `total=${byItem.json?.meta?.total}`);
  const byRef = await req('GET', '/tenant/orders/search?search=UPI-TEST-777', ha);
  ok('search by payment reference', byRef.json?.meta?.total === 1 && byRef.json?.data?.[0]?.orderNumber === o2.orderNumber, `total=${byRef.json?.meta?.total}`);

  const fStatus = await req('GET', '/tenant/orders/search?status=CANCELLED', ha);
  ok('filter by status CANCELLED', fStatus.json?.meta?.total === 1 && fStatus.json?.data?.[0]?.orderNumber === o4.orderNumber);
  const fPay = await req('GET', '/tenant/orders/search?paymentStatus=REFUNDED', ha);
  ok('filter by paymentStatus REFUNDED', fPay.json?.meta?.total === 1 && fPay.json?.data?.[0]?.orderNumber === o2.orderNumber);
  const fSource = await req('GET', '/tenant/orders/search?source=QR_GUEST', ha);
  ok('filter by source QR_GUEST', fSource.json?.meta?.total === 1 && fSource.json?.data?.[0]?.orderNumber === oq.orderNumber);
  const fType = await req('GET', '/tenant/orders/search?orderType=TAKEAWAY', ha);
  ok('filter by orderType TAKEAWAY', (fType.json?.meta?.total || 0) >= 13, `total=${fType.json?.meta?.total}`);
  const fMulti = await req('GET', '/tenant/orders/search?status=PLACED&paymentStatus=UNPAID&source=POS', ha);
  ok('combined filters', (fMulti.json?.data || []).every((o) => o.status === 'PLACED' && o.paymentStatus === 'UNPAID' && o.source === 'POS'));
  async function totalAll(h) {
    const r = await req('GET', '/tenant/orders/search?pageSize=1', h);
    return r.json?.meta?.total;
  }
  const totalA = await totalAll(ha);
  const today = new Date().toISOString().slice(0, 10);
  const fToday = await req('GET', `/tenant/orders/search?from=${today}T00:00:00.000Z&to=${today}T23:59:59.999Z&pageSize=1`, ha);
  ok('date range filter (today) matches all', fToday.json?.meta?.total === totalA, `total=${fToday.json?.meta?.total} vs all=${totalA}`);
  const fFuture = await req('GET', '/tenant/orders/search?from=2099-01-01T00:00:00.000Z', ha);
  ok('future date range => 0 rows', fFuture.json?.meta?.total === 0);

  const p1 = await req('GET', '/tenant/orders/search?page=1&pageSize=5', ha);
  const p2 = await req('GET', '/tenant/orders/search?page=2&pageSize=5', ha);
  const p4 = await req('GET', '/tenant/orders/search?page=99&pageSize=5', ha);
  ok('pagination meta correct', p1.json?.meta?.total === totalA && p1.json?.meta?.totalPages === Math.ceil(totalA / 5), `total=${totalA} pages=${p1.json?.meta?.totalPages}`);
  ok('page 2 returns next slice', p2.json?.data?.length === 5 && p2.json?.data?.[0]?.id !== p1.json?.data?.[0]?.id);
  ok('out-of-range page clamped, never errors', p4.status === 200 && p4.json?.meta?.page <= p4.json?.meta?.totalPages, `page=${p4.json?.meta?.page}`);
  ok('results sorted newest-first', new Date(p1.json?.data?.[0]?.createdAt).getTime() >= new Date(p1.json?.data?.[4]?.createdAt).getTime());

  // ------------------------------------------------------------ 10. Tenant isolation + authz
  section('10. Authorization & tenant isolation');
  const noAuth = await req('GET', '/tenant/orders/search');
  ok('unauthenticated search => 401', noAuth.status === 401, `status=${noAuth.status}`);
  const crossSearch = await req('GET', `/tenant/orders/search?search=${o2.orderNumber}`, hb);
  ok("owner B search cannot see A's order number", crossSearch.json?.meta?.total === 0, `total=${crossSearch.json?.meta?.total}`);
  const crossPhone = await req('GET', '/tenant/orders/search?search=9876543210', hb);
  ok("owner B search cannot see A's customer phone", crossPhone.json?.meta?.total === 0, `total=${crossPhone.json?.meta?.total}`);
  const crossDetail = await req('GET', `/tenant/orders/${o2.id}/detail`, hb);
  ok("owner B detail of A's order => 404", crossDetail.status === 404, `status=${crossDetail.status}`);
  const crossRefund = await req('POST', `/tenant/orders/${o2.id}/refund`, { ...hb, body: { reason: 'malicious' } });
  ok("owner B refund of A's order => 404", crossRefund.status === 404, `status=${crossRefund.status}`);
  const crossPatch = await req('PATCH', `/tenant/orders/${o2.id}/status`, { ...hb, body: { status: 'CANCELLED' } });
  ok("owner B status change of A's order => 404", crossPatch.status === 404, `status=${crossPatch.status}`);
  const crossReports = await req('GET', '/tenant/reports/summary', hb);
  ok('reports summary tenant-scoped (B has own totals only)', crossReports.status === 200 && !(crossReports.json?.data?.orders?.total >= totalA), `B.total=${crossReports.json?.data?.orders?.total}`);

  // ------------------------------------------------------------ 11. Customer recovery
  section('11. Customer recovery (capability links, no phone-only lookup)');
  const recover = await req('GET', `/public/orders/recover/${oq.recoveryToken}`);
  ok('recover by link => 200 + full tracking payload', recover.status === 200 && recover.json?.data?.orderNumber === oq.orderNumber, `status=${recover.status}`);
  ok('recover payload carries restaurantSlug', !!recover.json?.data?.restaurantSlug, `slug=${recover.json?.data?.restaurantSlug}`);
  const recoverBad = await req('GET', '/public/orders/recover/deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
  ok('unknown token => 404', recoverBad.status === 404, `status=${recoverBad.status}`);
  const recoverMalformed = await req('GET', '/public/orders/recover/not-a-token');
  ok('malformed token => 400', recoverMalformed.status === 400, `status=${recoverMalformed.status}`);
  const lookup = await req('GET', `/public/orders/${A.slug}/${oq.orderNumber}`);
  ok('slug-scoped receipt lookup works', lookup.status === 200 && lookup.json?.data?.orderNumber === oq.orderNumber);
  const lookupWrongSlug = await req('GET', `/public/orders/${B.slug}/${oq.orderNumber}`);
  ok("receipt lookup at A's number via B's slug => 404", lookupWrongSlug.status === 404, `status=${lookupWrongSlug.status}`);
  // phone alone must never be a public lookup
  const phoneLookup = await req('GET', '/public/orders/phone/9876543210');
  ok('no phone-only public lookup route exists', phoneLookup.status === 404 || phoneLookup.status === 405, `status=${phoneLookup.status}`);

  // ------------------------------------------------------------ 12. Historical price integrity
  section('12. Historical price integrity (menu price change)');
  const priceBefore = oq.subtotalMinor;
  await req('PATCH', `/tenant/menu/items/${seedA.paneerId}`, { ...ha, body: { priceMinor: 99900 } });
  const detailAfterPrice = await req('GET', `/tenant/orders/${oqFull.id}/detail`, ha);
  const lineAfter = detailAfterPrice.json?.data?.items?.[0];
  ok('order snapshot keeps historical unit price', lineAfter?.unitPriceMinor === 28000, `got=${lineAfter?.unitPriceMinor}`);
  ok('order totals unchanged after menu price change', detailAfterPrice.json?.data?.subtotalMinor === priceBefore, `before=${priceBefore} after=${detailAfterPrice.json?.data?.subtotalMinor}`);
  const lookupAfterPrice = await req('GET', `/public/orders/${A.slug}/${oq.orderNumber}`);
  ok('receipt totals unchanged for the customer too', lookupAfterPrice.json?.data?.totalMinor === oq.totalMinor);
  // restore price for report math sanity
  await req('PATCH', `/tenant/menu/items/${seedA.paneerId}`, { ...ha, body: { priceMinor: 28000 } });

  // ------------------------------------------------------------ 13. Reports
  section('13. Reports & CSV (from persisted records)');
  const rep = await req('GET', '/tenant/reports/summary', ha);
  ok('summary 200', rep.status === 200, `status=${rep.status}`);
  const rd = rep.json?.data;
  const allRows = (await req('GET', '/tenant/orders/search?pageSize=100', ha)).json?.data || [];
  const expectCancelled = allRows.filter((o) => o.status === 'CANCELLED').length;
  const expectRefunded = allRows.filter((o) => o.paymentStatus === 'REFUNDED').length;
  const expectPending = allRows.filter((o) => o.paymentStatus === 'UNPAID' && o.status !== 'CANCELLED')
    .reduce((s, o) => s + o.totalMinor, 0);
  const expectGross = allRows.filter((o) => o.paymentStatus === 'PAID' || o.paymentStatus === 'REFUNDED')
    .reduce((s, o) => s + o.totalMinor, 0);
  const expectRefundTotal = allRows.filter((o) => o.paymentStatus === 'REFUNDED').reduce((s, o) => s + o.totalMinor, 0);
  ok('order totals match records', rd.orders.total === allRows.length, `summary=${rd.orders.total} records=${allRows.length}`);
  ok('cancelled count matches records', rd.cancellations.count === expectCancelled, `summary=${rd.cancellations.count} records=${expectCancelled}`);
  ok('refunded count matches records', rd.payments.refunded === expectRefunded, `summary=${rd.payments.refunded} records=${expectRefunded}`);
  ok('pending matches UNPAID non-cancelled sum', rd.sales.pendingMinor === expectPending, `summary=${rd.sales.pendingMinor} records=${expectPending}`);
  ok('gross matches settled sum (incl. later refunded)', rd.sales.grossMinor === expectGross, `summary=${rd.sales.grossMinor} records=${expectGross}`);
  ok('net = gross - refunds', rd.sales.netMinor === expectGross - expectRefundTotal, `net=${rd.sales.netMinor}`);
  ok('refunds total matches records', rd.sales.refundedMinor === expectRefundTotal, `summary=${rd.sales.refundedMinor} records=${expectRefundTotal}`);
  ok('item-wise sales present', (rd.itemSales || []).some((i) => i.itemName === 'Paneer Tikka' && i.quantity > 0), JSON.stringify((rd.itemSales || []).slice(0, 3)));
  ok('reconciliation clean (no exceptions)', rd.reconciliation.count === 0, JSON.stringify(rd.reconciliation.exceptions?.slice(0, 3)));
  ok('settled payment method recorded in totals', (rd.paymentMethods?.UPI_QR || 0) === expectGross, JSON.stringify(rd.paymentMethods));

  const csv = await req('GET', '/tenant/reports/sales.csv', ha);
  ok('CSV export 200 + text/csv', csv.status === 200 && (csv.text || '').startsWith('orderNumber,'), `status=${csv.status}`);
  ok('CSV row count = orders + header', (csv.text || '').trim().split('\n').length === allRows.length + 1);
  ok('CSV contains a known order number', (csv.text || '').includes(o2.orderNumber));
  const csvB = await req('GET', '/tenant/reports/sales.csv', hb);
  ok("owner B CSV does not contain A's orders", !(csvB.text || '').includes(o2.orderNumber));
  const csvNoAuth = await req('GET', '/tenant/reports/sales.csv');
  ok('CSV requires auth', csvNoAuth.status === 401, `status=${csvNoAuth.status}`);
  const refundNoRole = await req('POST', `/tenant/orders/${o2.id}/refund`, { ...hb, body: { reason: 'x' } });
  ok('refund on other tenant blocked (404 not 403-leak)', refundNoRole.status === 404);

  // ------------------------------------------------------------ 14. Restart persistence
  section('14. Restart persistence (orders survive a server restart)');
  const preRestart = {
    total: totalA,
    number: o2.orderNumber,
    token: oq.recoveryToken,
    timelineLen: (oqDone.json?.data?.timeline || []).length,
    refunded: o2.id,
  };
  await stopServer();
  await startServer();

  // fresh login after restart (stateless JWT still valid, but re-login is the safe path)
  const login = await req('POST', '/auth/login', { body: { email: A.email, password: 'SecurePass1!' } });
  const tokenAfter = login.json?.data?.token;
  const ha2 = { token: tokenAfter, tenantId: A.tenantId };
  const postRestart = await req('GET', '/tenant/orders/search?pageSize=1', ha2);
  ok('all orders still present after restart', postRestart.json?.meta?.total === preRestart.total, `before=${preRestart.total} after=${postRestart.json?.meta?.total}`);
  const prDetail = await req('GET', `/tenant/orders/search?search=${preRestart.number}`, ha2);
  ok('order found by number after restart', prDetail.json?.meta?.total === 1);
  const prRefunded = (await req('GET', `/tenant/orders/search?search=${preRestart.number}`, ha2)).json?.data?.[0];
  ok('payment state (REFUNDED) persisted', prRefunded?.paymentStatus === 'REFUNDED', `got=${prRefunded?.paymentStatus}`);
  const prRecover = await req('GET', `/public/orders/recover/${preRestart.token}`);
  ok('recovery link still works after restart', prRecover.status === 200 && !!prRecover.json?.data?.orderNumber);
  const prTimeline = (await req('GET', `/tenant/orders/search?search=${prRecover.json?.data?.orderNumber}`, ha2)).json?.data?.[0];
  const prTimelineDetail = await req('GET', `/tenant/orders/${prTimeline.id}/detail`, ha2);
  ok('persisted timeline survived restart', (prTimelineDetail.json?.data?.timeline || []).length >= preRestart.timelineLen, `len=${prTimelineDetail.json?.data?.timeline?.length} vs ${preRestart.timelineLen}`);
  const prReports = await req('GET', '/tenant/reports/summary', ha2);
  ok('reports recomputed identically after restart', prReports.json?.data?.orders?.total === preRestart.total, `total=${prReports.json?.data?.orders?.total}`);

  // ------------------------------------------------------------ 15. Upgrade compatibility
  section('15. Upgrade compatibility (pre-v5.9 order without new fields still loads)');
  // Simulate a legacy order by stripping every field added in v5.9, then restart and confirm
  // it still loads, is still counted, and still renders in detail — proving the schema change
  // is purely additive/optional and upgrades preserve existing data.
  await stopServer();
  const dbFile = path.join(DATA_DIR, 'restaurantos.json');
  const legacyFields = ['source', 'customerPhone', 'customerName', 'timeline', 'recoveryToken', 'refund', 'completedAt', 'cancelledAt', 'paymentReference'];
  {
    const state = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    const legacy = state.orders?.[o1.id];
    ok('order found in persisted file for upgrade sim', !!legacy, `id=${o1.id}`);
    if (legacy) for (const f of legacyFields) delete legacy[f];
    fs.writeFileSync(dbFile, JSON.stringify(state));
  }
  await startServer();
  const login3 = await req('POST', '/auth/login', { body: { email: A.email, password: 'SecurePass1!' } });
  const ha3 = { token: login3.json?.data?.token, tenantId: A.tenantId };
  const legacyDetail = await req('GET', `/tenant/orders/${o1.id}/detail`, ha3);
  ok('legacy order still loads after upgrade (no crash)', legacyDetail.status === 200, `status=${legacyDetail.status}`);
  ok('legacy order keeps its number & totals', legacyDetail.json?.data?.orderNumber === o1.orderNumber && legacyDetail.json?.data?.totalMinor === o1.totalMinor);
  ok('new fields default cleanly (no source/timeline on legacy order)', legacyDetail.json?.data?.source === undefined && Array.isArray(legacyDetail.json?.data?.timeline));
  const legacyListed = await req('GET', '/tenant/orders/search?pageSize=1', ha3);
  ok('legacy order still counted in history', legacyListed.json?.meta?.total === preRestart.total, `total=${legacyListed.json?.meta?.total}`);
  const legacySearch = await req('GET', `/tenant/orders/search?search=${o1.orderNumber}`, ha3);
  ok('legacy order still searchable by number', legacySearch.json?.meta?.total === 1);

  await stopServer();
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => {
  console.error('SUITE ERROR:', e);
  await stopServer().catch(() => {});
  process.exit(1);
});
