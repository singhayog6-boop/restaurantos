/**
 * Phase 4 — Menu / POS / KDS HTTP integration
 * Requires running server. node src/tests/ops-http.mjs
 */
import crypto from 'crypto';

const BASE = (process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 5173}`) + '/api';
const TAX_RATE = Number(process.env.RESTAURANT_TAX_RATE_PERCENT ?? 5); // must match the server's setting
const results = [];
const record = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`  ${status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '·'} [${status}] ${name}${detail ? ' — ' + detail : ''}`);
};

async function req(path, { method = 'GET', body, token, tenantId } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json };
}

async function bootstrapTenant(label) {
  const email = `${label}_${crypto.randomBytes(3).toString('hex')}@test.local`;
  const password = 'SecurePass1!';
  const reg = await req('/auth/register', { method: 'POST', body: { email, fullName: label, password } });
  if (reg.status !== 201) throw new Error('register failed ' + reg.status);
  const token = reg.json.data.token;
  const plans = await req('/plans');
  const planId = plans.json?.data?.[0]?.id || 'starter';
  const slug = `${label}-${crypto.randomBytes(2).toString('hex')}`.toLowerCase();
  const order = await req('/checkout/create-order', {
    method: 'POST',
    token,
    body: { planId, billingInterval: 'MONTHLY', restaurantName: label, restaurantSlug: slug, userEmail: email, paymentMode: 'GATEWAY' },
  });
  if (order.status !== 201) throw new Error('checkout failed');
  const orderId = order.json.data.orderId;
  const providerOrderId = order.json.data.providerOrderId;
  const payId = `pay_${crypto.randomBytes(4).toString('hex')}`;
  const sign = await req('/payments/sandbox/sign', { method: 'POST', body: { orderId, providerPaymentId: payId, providerOrderId } });
  const ver = await req('/payments/verify', {
    method: 'POST',
    body: { orderId, providerPaymentId: payId, providerSignature: sign.json.data.providerSignature, providerOrderId },
  });
  const jobId = ver.json?.data?.jobId;
  let tenantId = null;
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const st = await req(`/provisioning/${jobId}/status`);
    if (st.json?.data?.status === 'SUCCEEDED') {
      tenantId = st.json.data.tenantId;
      break;
    }
  }
  return { email, token, tenantId, slug };
}

async function main() {
  console.log('\n=== Ops HTTP (Menu / POS / KDS) ===\nTarget', BASE);
  try {
    const h = await fetch(BASE + '/../health'.replace('/api/../', '/'));
  } catch {}
  try {
    const res = await fetch(BASE.replace(/\/api$/, '') + '/api/health');
    if (!res.ok) throw new Error('health ' + res.status);
    record('Server health', 'PASS');
  } catch (e) {
    record('Server health', 'NOT RUN', e.message);
    console.log('\nStart server: npm run dev\n');
    summarize();
    process.exitCode = 1;
    return;
  }

  let A, B;
  try {
    A = await bootstrapTenant('alpha');
    B = await bootstrapTenant('beta');
    record('Bootstrap two tenants', 'PASS', `A=${A.tenantId} B=${B.tenantId}`);
  } catch (e) {
    record('Bootstrap two tenants', 'FAIL', e.message);
    summarize();
    process.exitCode = 1;
    return;
  }

  // Menu CRUD on A
  let catId, itemId;
  {
    const cat = await req('/tenant/menu/categories', {
      method: 'POST',
      token: A.token,
      tenantId: A.tenantId,
      body: { name: 'Mains' },
    });
    record('Create category A', cat.status === 201 ? 'PASS' : 'FAIL', `HTTP ${cat.status}`);
    catId = cat.json?.data?.id;
    const item = await req('/tenant/menu/items', {
      method: 'POST',
      token: A.token,
      tenantId: A.tenantId,
      body: { categoryId: catId, name: 'Test Curry', priceMinor: 25000, dietaryType: 'VEG' },
    });
    record('Create menu item A', item.status === 201 ? 'PASS' : 'FAIL', `HTTP ${item.status}`);
    itemId = item.json?.data?.id;
    const menu = await req('/tenant/menu', { token: A.token, tenantId: A.tenantId });
    const has = (menu.json?.data?.items || []).some((i) => i.id === itemId);
    record('List menu includes new item', has ? 'PASS' : 'FAIL');
  }

  // Cross-tenant: B cannot see/modify A's item
  {
    const menuB = await req('/tenant/menu', { token: B.token, tenantId: B.tenantId });
    const leak = (menuB.json?.data?.items || []).some((i) => i.id === itemId);
    record('Tenant B menu does not include A item', !leak ? 'PASS' : 'FAIL');
    const patch = await req(`/tenant/menu/items/${itemId}`, {
      method: 'PATCH',
      token: B.token,
      tenantId: B.tenantId,
      body: { priceMinor: 1 },
    });
    record('Tenant B cannot patch A item', patch.status === 404 || patch.status === 403 ? 'PASS' : 'FAIL', `HTTP ${patch.status}`);
    const forged = await req('/tenant/menu', { token: B.token, tenantId: A.tenantId });
    record('Forged X-Tenant-Id rejected', forged.status === 403 ? 'PASS' : 'FAIL', `HTTP ${forged.status}`);
  }

  // Rejected PATCH must not leave partial changes (validate-before-mutate)
  {
    const bad = await req(`/tenant/menu/items/${itemId}`, {
      method: 'PATCH',
      token: A.token,
      tenantId: A.tenantId,
      body: { name: 'SHOULD NOT PERSIST', priceMinor: -5 },
    });
    record('Invalid PATCH rejected with 400', bad.status === 400 ? 'PASS' : 'FAIL', `HTTP ${bad.status}`);
    const menuA = await req('/tenant/menu', { token: A.token, tenantId: A.tenantId });
    const cur = (menuA.json?.data?.items || []).find((i) => i.id === itemId);
    record('Rejected PATCH left item unchanged', cur && cur.name === 'Test Curry' && cur.priceMinor === 25000 ? 'PASS' : 'FAIL', cur ? `${cur.name}/${cur.priceMinor}` : 'item missing');
  }

  // POS order with server price
  let orderId;
  {
    const ord = await req('/tenant/orders', {
      method: 'POST',
      token: A.token,
      tenantId: A.tenantId,
      body: {
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 2 }],
        idempotencyKey: 'idem-ops-1',
      },
    });
    record('Create order', ord.status === 201 ? 'PASS' : 'FAIL', `HTTP ${ord.status}`);
    orderId = ord.json?.data?.id;
    const total = ord.json?.data?.totalMinor;
    const expectedSub = 25000 * 2;
    const expectedTax = Math.round((expectedSub * TAX_RATE) / 100);
    record(
      'Server-calculated totals',
      total === expectedSub + expectedTax ? 'PASS' : 'FAIL',
      `total=${total} expected=${expectedSub + expectedTax}`
    );
    // Duplicate idempotent
    const dup = await req('/tenant/orders', {
      method: 'POST',
      token: A.token,
      tenantId: A.tenantId,
      body: {
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 2 }],
        idempotencyKey: 'idem-ops-1',
      },
    });
    record(
      'Idempotent order retry',
      dup.status === 200 && dup.json?.data?.id === orderId ? 'PASS' : 'FAIL',
      `HTTP ${dup.status}`
    );
  }

  // KDS transitions
  {
    const t1 = await req(`/tenant/orders/${orderId}/status`, {
      method: 'PATCH',
      token: A.token,
      tenantId: A.tenantId,
      body: { status: 'PREPARING' },
    });
    record('KDS PLACED→PREPARING', t1.status === 200 ? 'PASS' : 'FAIL', `HTTP ${t1.status}`);
    const bad = await req(`/tenant/orders/${orderId}/status`, {
      method: 'PATCH',
      token: A.token,
      tenantId: A.tenantId,
      body: { status: 'COMPLETED' },
    });
    record('Invalid jump PREPARING→COMPLETED rejected', bad.status === 400 ? 'PASS' : 'FAIL', `HTTP ${bad.status}`);
    await req(`/tenant/orders/${orderId}/status`, {
      method: 'PATCH',
      token: A.token,
      tenantId: A.tenantId,
      body: { status: 'READY' },
    });
    // B cannot update A's order
    const cross = await req(`/tenant/orders/${orderId}/status`, {
      method: 'PATCH',
      token: B.token,
      tenantId: B.tenantId,
      body: { status: 'SERVED' },
    });
    record('Cross-tenant status update denied', cross.status === 404 || cross.status === 403 ? 'PASS' : 'FAIL', `HTTP ${cross.status}`);
  }

  // Forged client prices/totals must be ignored
  {
    const forged = await req('/tenant/orders', {
      method: 'POST',
      token: A.token,
      tenantId: A.tenantId,
      body: {
        items: [{ menuItemId: itemId, quantity: 1, unitPriceMinor: 1, priceMinor: 1, totalMinor: 1 }],
        subtotalMinor: 1,
        taxMinor: 0,
        totalMinor: 1,
      },
    });
    const expected = 25000 + Math.round((25000 * TAX_RATE) / 100);
    record('Forged client price/total ignored', forged.status === 201 && forged.json?.data?.totalMinor === expected ? 'PASS' : 'FAIL', `HTTP ${forged.status} total=${forged.json?.data?.totalMinor} expected=${expected}`);
  }

  // Idempotency: limits, conflicts, tenant scoping (key limit = 128 chars, overlong keys are rejected)
  {
    const mkBody = (key, qty = 1) => ({ items: [{ menuItemId: itemId, quantity: qty }], idempotencyKey: key });
    const post = (who, body) => req('/tenant/orders', { method: 'POST', token: who.token, tenantId: who.tenantId, body });

    const over = await post(A, mkBody('k'.repeat(129)));
    record('Overlong (129) idempotency key rejected with 400', over.status === 400 ? 'PASS' : 'FAIL', `HTTP ${over.status}`);
    const nonStr = await post(A, mkBody(12345));
    record('Non-string idempotency key rejected with 400', nonStr.status === 400 ? 'PASS' : 'FAIL', `HTTP ${nonStr.status}`);

    // Two keys that share their first 128 chars must NOT collide (they are rejected, never truncated)
    const collide = await post(A, mkBody('c'.repeat(128) + 'X'));
    record('Key differing only after char 128 is rejected, not truncated', collide.status === 400 ? 'PASS' : 'FAIL', `HTTP ${collide.status}`);

    const maxKey = 'm'.repeat(128);
    const first = await post(A, mkBody(maxKey));
    const retry = await post(A, mkBody(maxKey));
    record('128-char key accepted; identical retry returns same order (200, idempotent)', first.status === 201 && retry.status === 200 && retry.json?.data?.id === first.json?.data?.id && retry.json?.meta?.idempotent === true ? 'PASS' : 'FAIL', `HTTP ${first.status}/${retry.status}`);

    const reused = await post(A, mkBody(maxKey, 3));
    record('Same key + different payload -> 409 IDEMPOTENCY_KEY_REUSED', reused.status === 409 && reused.json?.error?.code === 'IDEMPOTENCY_KEY_REUSED' ? 'PASS' : 'FAIL', `HTTP ${reused.status} ${reused.json?.error?.code}`);

    // Tenant scoping: B can use the very same key for its own order
    const catB = await req('/tenant/menu/categories', { method: 'POST', token: B.token, tenantId: B.tenantId, body: { name: 'B Cat' } });
    const itemB = await req('/tenant/menu/items', { method: 'POST', token: B.token, tenantId: B.tenantId, body: { categoryId: catB.json?.data?.id, name: 'B Dish', priceMinor: 10000 } });
    const inB = await post(B, { items: [{ menuItemId: itemB.json?.data?.id, quantity: 1 }], idempotencyKey: maxKey });
    record('Same key in another tenant creates an independent order', inB.status === 201 && inB.json?.data?.id !== first.json?.data?.id && inB.json?.data?.tenantId === B.tenantId ? 'PASS' : 'FAIL', `HTTP ${inB.status}`);
    const crossItem = await post(B, { items: [{ menuItemId: itemId, quantity: 1 }], idempotencyKey: 'cross-item-key' });
    record("Tenant B cannot order A's menu item", crossItem.status === 400 ? 'PASS' : 'FAIL', `HTTP ${crossItem.status}`);

    const fractional = await post(A, { items: [{ menuItemId: itemId, quantity: 1.5 }] });
    record('Fractional quantity rejected (integer money only)', fractional.status === 400 ? 'PASS' : 'FAIL', `HTTP ${fractional.status}`);
  }

  // Menu availability authorization
  {
    const patchAvail = (who, body = { isAvailable: false }, id = itemId) =>
      req(`/tenant/menu/items/${id}/availability`, { method: 'PATCH', token: who?.token, tenantId: who?.tenantId, body });
    const unauth = await req(`/tenant/menu/items/${itemId}/availability`, { method: 'PATCH', body: { isAvailable: false } });
    record('Unauthenticated availability update -> 401', unauth.status === 401 ? 'PASS' : 'FAIL', `HTTP ${unauth.status}`);
    const cross = await patchAvail(B);
    record('Cross-tenant availability update rejected (404/403)', cross.status === 404 || cross.status === 403 ? 'PASS' : 'FAIL', `HTTP ${cross.status}`);
    const forgedHdr = await req(`/tenant/menu/items/${itemId}/availability`, { method: 'PATCH', token: B.token, tenantId: A.tenantId, body: { isAvailable: false } });
    record('Availability update with forged X-Tenant-Id -> 403', forgedHdr.status === 403 ? 'PASS' : 'FAIL', `HTTP ${forgedHdr.status}`);
    const owner = await patchAvail(A, { isAvailable: false });
    record('OWNER can set availability', owner.status === 200 && owner.json?.data?.isAvailable === false ? 'PASS' : 'FAIL', `HTTP ${owner.status}`);
    const blocked = await req('/tenant/orders', { method: 'POST', token: A.token, tenantId: A.tenantId, body: { items: [{ menuItemId: itemId, quantity: 1 }] } });
    record('Unavailable item cannot be ordered', blocked.status === 400 ? 'PASS' : 'FAIL', `HTTP ${blocked.status}`);
    const back = await patchAvail(A, { isAvailable: true });
    record('OWNER can restore availability', back.status === 200 && back.json?.data?.isAvailable === true ? 'PASS' : 'FAIL', `HTTP ${back.status}`);
    // No HTTP API exists to create MANAGER / CASHIER / KITCHEN_STAFF memberships (memberships are only
    // created by provisioning, as OWNER), so these cannot be exercised end-to-end yet.
    // Role logic is covered at middleware level by `npm run test:authz`.
    record('MANAGER can set availability (HTTP)', 'NOT RUN', 'no staff-creation API; see test:authz for middleware-level coverage');
    record('Unauthorized role gets 403 on availability (HTTP)', 'NOT RUN', 'no staff-creation API; see test:authz for middleware-level coverage');
  }

  // Settlement: auth, tenant isolation, idempotency
  {
    const unauth = await req(`/tenant/orders/${orderId}/settle`, { method: 'POST', body: { paymentMethod: 'CASH' } });
    record('Unauthenticated settle → 401', unauth.status === 401 ? 'PASS' : 'FAIL', `HTTP ${unauth.status}`);
    const cross = await req(`/tenant/orders/${orderId}/settle`, { method: 'POST', token: B.token, tenantId: B.tenantId, body: { paymentMethod: 'CASH' } });
    record('Cross-tenant settle denied', cross.status === 404 || cross.status === 403 ? 'PASS' : 'FAIL', `HTTP ${cross.status}`);
    const forgedHeader = await req(`/tenant/orders/${orderId}/settle`, { method: 'POST', token: B.token, tenantId: A.tenantId, body: { paymentMethod: 'CASH' } });
    record('Settle with forged X-Tenant-Id → 403', forgedHeader.status === 403 ? 'PASS' : 'FAIL', `HTTP ${forgedHeader.status}`);
    const stillUnpaid = await req('/tenant/orders', { token: A.token, tenantId: A.tenantId });
    const o = (stillUnpaid.json?.data || []).find((x) => x.id === orderId);
    record('Denied settles left order UNPAID', o && o.paymentStatus === 'UNPAID' ? 'PASS' : 'FAIL', o ? o.paymentStatus : 'order missing');
    const ok = await req(`/tenant/orders/${orderId}/settle`, { method: 'POST', token: A.token, tenantId: A.tenantId, body: { paymentMethod: 'CASH' } });
    record('Owner settles order', ok.status === 200 && ok.json?.data?.paymentStatus === 'PAID' ? 'PASS' : 'FAIL', `HTTP ${ok.status}`);
    const again = await req(`/tenant/orders/${orderId}/settle`, { method: 'POST', token: A.token, tenantId: A.tenantId, body: { paymentMethod: 'UPI' } });
    record('Double settle is idempotent (no method overwrite)', again.status === 200 && again.json?.meta?.idempotent === true && again.json?.data?.paymentMethod === 'CASH' ? 'PASS' : 'FAIL', `HTTP ${again.status} method=${again.json?.data?.paymentMethod}`);
  }

  // NOTE: role-based denial (e.g. KITCHEN_STAFF settle / availability toggle → 403) is NOT covered:
  // no API exists yet to create non-owner staff memberships. See REMAINING_BLOCKERS B5a.

  // Unauthenticated
  {
    const u = await req('/tenant/orders');
    record('Unauthenticated orders → 401', u.status === 401 ? 'PASS' : 'FAIL', `HTTP ${u.status}`);
  }

  summarize();
}

function summarize() {
  console.log('\n========== SUMMARY ==========');
  const c = { PASS: 0, FAIL: 0, 'NOT RUN': 0 };
  for (const r of results) c[r.status] = (c[r.status] || 0) + 1;
  for (const [k, v] of Object.entries(c)) console.log(`${k}: ${v}`);
  if (results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
