const BASE = process.env.API_BASE || 'http://127.0.0.1:3111/api';
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${label} ${extra}`); } else { fail++; console.log(`  ✗ ${label} ${extra}`); } };

async function req(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

(async () => {
  console.log('--- 1. Public menu (guest, no auth) ---');
  const menu = await req('GET', '/public/menu/qr-test');
  ok('menu 200', menu.status === 200, `status=${menu.status}`);
  ok('has table T4', menu.json?.data?.tables?.some((t) => t.tableNumber === 'T4'));
  ok('has menu item', (menu.json?.data?.items?.length || 0) > 0, `items=${menu.json?.data?.items?.length}`);
  const itemId = menu.json?.data?.items?.[0]?.id;

  console.log('--- 2. Coupon validate ---');
  const goodCoupon = await req('POST', '/public/coupons/qr-test/validate', { couponCode: 'welcome10', subtotalMinor: 20000 });
  ok('valid coupon accepted', goodCoupon.json?.data?.valid === true, `=> ${JSON.stringify(goodCoupon.json?.data)}`);
  ok('10% of 20000 = 2000 discount', goodCoupon.json?.data?.discountMinor === 2000);
  const badCoupon = await req('POST', '/public/coupons/qr-test/validate', { couponCode: 'NOPE', subtotalMinor: 20000 });
  ok('unknown coupon rejected', badCoupon.json?.data?.valid === false);
  const inactiveCoupon = await req('POST', '/public/coupons/qr-test/validate', { couponCode: 'EXPIRED5', subtotalMinor: 20000 });
  ok('inactive coupon rejected', inactiveCoupon.json?.data?.valid === false);

  console.log('--- 3. Guest order placement (with coupon) ---');
  const order = await req('POST', '/public/orders/qr-test', {
    tableNumber: 'T4',
    items: [{ menuItemId: itemId, quantity: 2 }],
    couponCode: 'WELCOME10',
    idempotencyKey: 'e2e_qr_1',
  });
  ok('order 201', order.status === 201, `status=${order.status} ${JSON.stringify(order.json?.error || '')}`);
  const od = order.json?.data;
  ok('subtotal 2x20000=40000', od?.subtotalMinor === 40000, `subtotal=${od?.subtotalMinor}`);
  ok('discount 4000 (10%)', od?.discountMinor === 4000, `discount=${od?.discountMinor}`);
  ok('tax on 36000 @5% = 1800', od?.taxMinor === 1800, `tax=${od?.taxMinor}`);
  ok('total 37800', od?.totalMinor === 37800, `total=${od?.totalMinor}`);
  ok('table T4', od?.tableNumber === 'T4');

  console.log('--- 4. Idempotency (same key => same order, no dup) ---');
  const order2 = await req('POST', '/public/orders/qr-test', {
    tableNumber: 'T4',
    items: [{ menuItemId: itemId, quantity: 2 }],
    couponCode: 'WELCOME10',
    idempotencyKey: 'e2e_qr_1',
  });
  ok('idempotent replay returns 200/201 same orderNumber', order2.json?.data?.orderNumber === od?.orderNumber, `got=${order2.json?.data?.orderNumber}`);

  console.log('--- 5. Guards ---');
  const badTable = await req('POST', '/public/orders/qr-test', { tableNumber: 'ZZZ', items: [{ menuItemId: itemId, quantity: 1 }] });
  ok('unknown table 400', badTable.status === 400, `status=${badTable.status}`);
  const badCouponOrder = await req('POST', '/public/orders/qr-test', { tableNumber: 'T4', items: [{ menuItemId: itemId, quantity: 1 }], couponCode: 'NOPE2' });
  ok('invalid coupon on order 400', badCouponOrder.status === 400, `status=${badCouponOrder.status}`);
  const noTable = await req('POST', '/public/orders/qr-test', { items: [{ menuItemId: itemId, quantity: 1 }] });
  ok('missing table 400', noTable.status === 400, `status=${noTable.status}`);
  const badSlug = await req('GET', '/public/menu/does-not-exist');
  ok('unknown slug 404', badSlug.status === 404, `status=${badSlug.status}`);

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
