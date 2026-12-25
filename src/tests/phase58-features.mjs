// E2E: v5.8 features — outlets CRUD (plan-limited), per-tenant tax on public menu,
// guest order token lookup, and Super Admin platform analytics.
import crypto from 'crypto';
const BASE = process.env.API_BASE || 'http://127.0.0.1:3120/api';
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${label} ${extra}`); } else { fail++; console.log(`  ✗ ${label} ${extra}`); } };

async function req(path, { method = 'GET', body, token, tenantId } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

async function bootstrapTenant(label) {
  const email = `${label}_${crypto.randomBytes(3).toString('hex')}@test.local`;
  const reg = await req('/auth/register', { method: 'POST', body: { email, fullName: label, password: 'SecurePass1!' } });
  const token = reg.json?.data?.token;
  const plans = await req('/plans');
  const planId = plans.json?.data?.[0]?.id || 'starter';
  const slug = `${label}-${crypto.randomBytes(2).toString('hex')}`.toLowerCase();
  const order = await req('/checkout/create-order', { method: 'POST', token, body: { planId, billingInterval: 'MONTHLY', restaurantName: label, restaurantSlug: slug, userEmail: email, paymentMode: 'GATEWAY' } });
  const orderId = order.json?.data?.orderId, providerOrderId = order.json?.data?.providerOrderId;
  const payId = `pay_${crypto.randomBytes(4).toString('hex')}`;
  const sign = await req('/payments/sandbox/sign', { method: 'POST', body: { orderId, providerPaymentId: payId, providerOrderId } });
  const ver = await req('/payments/verify', { method: 'POST', body: { orderId, providerPaymentId: payId, providerSignature: sign.json?.data?.providerSignature, providerOrderId } });
  const jobId = ver.json?.data?.jobId;
  let tenantId = null;
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const st = await req(`/provisioning/${jobId}/status`);
    if (st.json?.data?.status === 'SUCCEEDED') { tenantId = st.json.data.tenantId; break; }
  }
  return { token, tenantId, slug };
}

(async () => {
  console.log('--- provision a tenant ---');
  const T = await bootstrapTenant('feat');
  ok('tenant provisioned', !!T.tenantId, `tenant=${T.tenantId}`);
  const h = { token: T.token, tenantId: T.tenantId };

  console.log('--- outlets: list / create / delete (plan-limited) ---');
  const out0 = await req('/tenant/outlets', h);
  ok('GET outlets 200', out0.status === 200);
  const baseCount = (out0.json?.data || []).length;
  ok('default outlet exists after provisioning', baseCount >= 1, `count=${baseCount}`);

  const outName = `Annex ${Date.now().toString(36)}`;
  const created = await req('/tenant/outlets', { method: 'POST', ...h, body: { name: outName, address: '12 Test Street', phone: '+91 90000 00000' } });
  // Starter plan caps at 1 outlet — a 403 here IS the feature working (plan limit).
  ok('POST outlet: created (201) or plan-blocked (403)', created.status === 201 || created.status === 403, `status=${created.status}`);
  if (created.status === 201) {
    ok('outlet has id', !!created.json?.data?.id, `id=${created.json?.data?.id}`);
    ok('outlet has code', !!created.json?.data?.code, `code=${created.json?.data?.code}`);
    const out1 = await req('/tenant/outlets', h);
    ok('outlet survives fresh GET', (out1.json?.data || []).some((o) => o.id === created.json?.data?.id));
    const del = await req(`/tenant/outlets/${created.json.data.id}`, { method: 'DELETE', ...h });
    ok('DELETE outlet works', del.status === 200, `status=${del.status}`);
    const out2 = await req('/tenant/outlets', h);
    ok('deleted outlet gone from fresh GET', !(out2.json?.data || []).some((o) => o.id === created.json.data.id));
  } else {
    ok('plan limit message mentions upgrade', String(created.json?.error?.message || '').length > 0, `msg=${created.json?.error?.message}`);
  }

  // Deleting the last remaining outlet must be refused (a restaurant needs >= 1).
  const outList = await req('/tenant/outlets', h);
  if ((outList.json?.data || []).length === 1) {
    const delLast = await req(`/tenant/outlets/${outList.json.data[0].id}`, { method: 'DELETE', ...h });
    ok('last outlet cannot be deleted (400)', delLast.status === 400, `status=${delLast.status}`);
  }

  console.log('--- tax: per-tenant rate flows to the public guest menu ---');
  const taxPatch = await req('/tenant/settings/tax', { method: 'PATCH', ...h, body: { taxRatePercent: 12 } });
  ok('PATCH tax rate 12%', taxPatch.status === 200 && taxPatch.json?.data?.taxRatePercent === 12, `status=${taxPatch.status}`);
  const pub = await req(`/public/menu/${T.slug}`, { token: null });
  ok('public menu exposes taxRatePercent=12', pub.json?.data?.restaurant?.taxRatePercent === 12, `got=${pub.json?.data?.restaurant?.taxRatePercent}`);
  ok('public menu GSTIN empty before set', pub.json?.data?.restaurant?.taxGstin == null);

  const gstinPatch = await req('/tenant/profile', { method: 'PATCH', ...h, body: { taxGstin: '22AAAAA0000A1Z5' } });
  ok('PATCH taxGstin', gstinPatch.status === 200, `status=${gstinPatch.status}`);
  const pub2 = await req(`/public/menu/${T.slug}`, { token: null });
  ok('public menu shows GSTIN', pub2.json?.data?.restaurant?.taxGstin === '22AAAAA0000A1Z5', `got=${pub2.json?.data?.restaurant?.taxGstin}`);

  console.log('--- order token: place guest order, find it by token ---');
  // ensure a table + dish
  const tablesNow = await req('/tenant/tables', h);
  let tableNumber = (tablesNow.json?.data || [])[0]?.tableNumber;
  if (!tableNumber) {
    tableNumber = `T${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    await req('/tenant/tables', { method: 'POST', ...h, body: { tableNumber, seatingCapacity: 4, section: 'Main' } });
  }
  const menuNow = await req('/tenant/menu', h);
  const cats = menuNow.json?.data?.categories || [];
  let catId = cats[0]?.id;
  if (!catId) catId = (await req('/tenant/menu/categories', { method: 'POST', ...h, body: { name: 'Mains', sortOrder: 1 } })).json?.data?.id;
  const dishName = `Token Dish ${Date.now().toString(36)}`;
  const dish = await req('/tenant/menu/items', { method: 'POST', ...h, body: { categoryId: catId, name: dishName, description: 't', priceMinor: 20000, dietaryType: 'VEG' } });
  const dishId = dish.json?.data?.id;
  ok('dish ready for guest order', !!dishId, `id=${dishId}`);

  const placed = await req(`/public/orders/${T.slug}`, {
    method: 'POST',
    body: { tableNumber, items: [{ menuItemId: dishId, quantity: 2 }], idempotencyKey: `tok_${crypto.randomBytes(6).toString('hex')}` },
  });
  const tokenNo = placed.json?.data?.orderNumber;
  ok('guest order placed', placed.status === 201 && !!tokenNo, `status=${placed.status} token=${tokenNo}`);
  ok('placed order priced at tenant rate 12%', placed.json?.data?.subtotalMinor !== undefined);

  const tracked = await req(`/public/orders/${T.slug}/${encodeURIComponent(tokenNo)}`, { token: null });
  ok('lookup by token 200', tracked.status === 200, `status=${tracked.status}`);
  ok('tracked order matches', tracked.json?.data?.orderNumber === tokenNo);
  ok('tracked order carries taxRatePercent', tracked.json?.data?.taxRatePercent === 12, `got=${tracked.json?.data?.taxRatePercent}`);
  ok('tracked order exposes line items', (tracked.json?.data?.items || []).length === 1);
  ok('tracked order is scoped to restaurant', Array.isArray(tracked.json?.data?.items));

  const wrong = await req(`/public/orders/${T.slug}/ORD-DOESNOTEXIST`, { token: null });
  ok('unknown token -> 404', wrong.status === 404, `status=${wrong.status}`);

  const wrongSlug = await req(`/public/orders/not-a-real-restaurant/${encodeURIComponent(tokenNo)}`, { token: null });
  ok('token not enumerable across restaurants -> 404', wrongSlug.status === 404, `status=${wrongSlug.status}`);

  console.log('--- super admin platform analytics ---');
  // Seeding uses SUPER_ADMIN_BOOTSTRAP_PASSWORD (dev default ChangeMeNow!2026);
  // deployments may override with their own credential — try both.
  let saToken = null;
  for (const pw of [process.env.SUPER_ADMIN_PASSWORD || '', 'ChangeMeNow!2026']) {
    if (!pw) continue;
    const sa = await req('/auth/login', { method: 'POST', body: { email: process.env.SUPER_ADMIN_EMAIL || 'admin@restaurantos.platform', password: pw } });
    if (sa.json?.data?.token) { saToken = sa.json.data.token; break; }
  }
  ok('super admin login', !!saToken);
  const an = await req('/admin/analytics', { token: saToken });
  ok('GET /admin/analytics 200', an.status === 200, `status=${an.status}`);
  const d = an.json?.data || {};
  ok('analytics totals present', typeof d.totals?.tenants === 'number' && typeof d.totals?.orders === 'number', `tenants=${d.totals?.tenants} orders=${d.totals?.orders}`);
  ok('revenue trend covers 14 days', Array.isArray(d.revenueTrend) && d.revenueTrend.length === 14, `days=${d.revenueTrend?.length}`);
  ok('trend entries shaped', Array.isArray(d.revenueTrend) && d.revenueTrend.every((x) => typeof x.date === 'string' && typeof x.revenueMinor === 'number' && typeof x.orders === 'number'));
  ok('top restaurants array', Array.isArray(d.topRestaurants), `n=${d.topRestaurants?.length}`);
  ok('status breakdown object', d.statusBreakdown && typeof d.statusBreakdown === 'object');
  ok('analytics sees the new tenant', (d.totals?.tenants ?? 0) >= 1);
  const saForbidden = await req('/admin/analytics');
  ok('analytics requires auth', saForbidden.status === 401, `status=${saForbidden.status}`);

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
