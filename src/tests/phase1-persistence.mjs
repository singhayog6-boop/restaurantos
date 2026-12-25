// E2E: menu/table/profile writes persist server-side (survive a fresh read).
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
  return { token, tenantId };
}

const uniq = Date.now().toString(36);

(async () => {
  console.log('--- provision a tenant via checkout ---');
  const A = await bootstrapTenant('persist');
  ok('tenant provisioned', !!A.tenantId, `tenant=${A.tenantId}`);
  const tH = { token: A.token, tenantId: A.tenantId };

  // ensure a category
  let menu = await req('/tenant/menu', tH);
  let cats = menu.json?.data?.categories || [];
  let catId = cats[0]?.id;
  if (!catId) {
    const cc = await req('/tenant/menu/categories', { method: 'POST', ...tH, body: { name: 'Mains', sortOrder: 1 } });
    catId = cc.json?.data?.id;
  }
  ok('category available', !!catId, `cat=${catId}`);

  console.log('--- menu item persists across a fresh read ---');
  const dishName = `Persist Dish ${uniq}`;
  const create = await req('/tenant/menu/items', { method: 'POST', ...tH, body: { categoryId: catId, name: dishName, description: 'test', priceMinor: 15000, dietaryType: 'VEG' } });
  ok('dish created', !!create.json?.data?.id, `id=${create.json?.data?.id}`);
  const reread = await req('/tenant/menu', tH);
  ok('dish survives fresh GET', (reread.json?.data?.items || []).some((i) => i.name === dishName));

  console.log('--- table persists ---');
  const tblNum = `T${uniq.slice(-3)}`;
  const tbl = await req('/tenant/tables', { method: 'POST', ...tH, body: { tableNumber: tblNum, seatingCapacity: 4, section: 'Main' } });
  ok('table created', !!tbl.json?.data?.id, `id=${tbl.json?.data?.id}`);
  const tbls = await req('/tenant/tables', tH);
  ok('table survives fresh GET', (tbls.json?.data || []).some((t) => t.id === tbl.json?.data?.id));

  console.log('--- storefront profile persists ---');
  const patch = await req('/tenant/profile', { method: 'PATCH', ...tH, body: { tagline: `Fresh tagline ${uniq}`, announcement: 'Grand opening!', themeStyle: 'amber', taxGstin: '22AAAAA0000A1Z5' } });
  ok('profile patched', patch.status === 200, `status=${patch.status}`);
  const prof = await req('/tenant/profile', tH);
  ok('tagline survives fresh GET', prof.json?.data?.tagline === `Fresh tagline ${uniq}`, `got=${prof.json?.data?.tagline}`);
  ok('gstin survives fresh GET', prof.json?.data?.taxGstin === '22AAAAA0000A1Z5');
  ok('themeStyle survives fresh GET', prof.json?.data?.themeStyle === 'amber');

  console.log('--- guards ---');
  const dup = await req('/tenant/tables', { method: 'POST', ...tH, body: { tableNumber: tblNum, seatingCapacity: 4 } });
  ok('duplicate table 409', dup.status === 409, `status=${dup.status}`);
  const badTheme = await req('/tenant/profile', { method: 'PATCH', ...tH, body: { themeStyle: 'neon' } });
  ok('invalid theme 400', badTheme.status === 400, `status=${badTheme.status}`);
  const badImg = await req('/tenant/profile', { method: 'PATCH', ...tH, body: { bannerUrl: 'http://insecure.com/x.jpg' } });
  ok('non-https banner 400', badImg.status === 400, `status=${badImg.status}`);
  const del = await req(`/tenant/tables/${tbl.json?.data?.id}`, { method: 'DELETE', ...tH });
  ok('table deleted', del.status === 200, `status=${del.status}`);
  const del2 = await req('/tenant/tables', tH);
  ok('deleted table gone from fresh GET', !(del2.json?.data || []).some((t) => t.id === tbl.json?.data?.id));

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
