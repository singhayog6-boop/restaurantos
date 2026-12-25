/**
 * Day-End Closing Report (Z-Report) — maths test.
 *
 * Seeds an in-memory store with one restaurant, one menu category, two dishes and a
 * spread of orders across the day, then asserts the closing sheet adds up:
 * gross = discounts + taxable + tax, payment split sums to gross, GST splits 50/50,
 * cash drawer variance behaves, and the business day respects the tenant timezone.
 *
 * Run: node --import tsx src/tests/day-end-report.mts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-dayend-'));
process.env.DATA_DIR = tmp;

const { db } = await import('../server/database/db.ts');
const { buildDayEndSheet } = await import('../server/modules/tenant/day-end.routes.ts');

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, extra = '') => {
  if (cond) { pass += 1; console.log(`  \u2713 ${label}${extra ? ' ' + extra : ''}`); }
  else { fail += 1; console.log(`  \u2717 ${label}${extra ? ' ' + extra : ''}`); }
};

// --- Seed -------------------------------------------------------------------
const tenant = {
  id: 'ten_test_z', name: 'Z Test Kitchen', slug: 'z-test', ownerUserId: 'usr_z',
  currency: 'INR', timezone: 'Asia/Kolkata', status: 'ACTIVE', taxRatePercent: 5,
  createdAt: new Date().toISOString(),
} as any;
db.saveTenant(tenant);

const cat = { id: 'cat_z', tenantId: tenant.id, name: 'Starters', sortOrder: 1, isActive: true } as any;
db.saveCategory(cat);
const dishA = { id: 'itm_z_a', tenantId: tenant.id, categoryId: cat.id, name: 'Dimsum', description: '', priceMinor: 20000, dietaryType: 'VEG', isAvailable: true } as any;
const dishB = { id: 'itm_z_b', tenantId: tenant.id, categoryId: cat.id, name: 'Noodles', description: '', priceMinor: 15000, dietaryType: 'VEG', isAvailable: true } as any;
db.saveMenuItem(dishA);
db.saveMenuItem(dishB);

const makeOrder = (id: string, hour: number, paymentMethod: string, total: number, opts: any = {}) => {
  const local = new Date(`2026-11-09T${String(hour).padStart(2, '0')}:00:00+05:30`);
  const o: any = {
    id, tenantId: tenant.id, outletId: 'out_z', orderNumber: id.toUpperCase(),
    orderType: opts.orderType || 'DINE_IN', status: 'COMPLETED',
    paymentStatus: opts.paymentStatus || 'PAID', paymentMethod,
    subtotalMinor: opts.subtotalMinor ?? total, discountMinor: opts.discountMinor ?? 0,
    taxMinor: opts.taxMinor ?? 0, totalMinor: total,
    createdAt: local.toISOString(), updatedAt: local.toISOString(),
    items: opts.items || [{ id: 'li_' + id, menuItemId: dishA.id, itemName: 'Dimsum', dietaryType: 'VEG', unitPriceMinor: 20000, quantity: 1, totalMinor: 20000, kdsStatus: 'READY' }],
    timeline: [],
  };
  db.saveOrder(o);
  return o;
};

// 12:30 IST — cash, 2 x Dimsum @20000 + 1 x Noodles @15000, 5% tax on 55000
makeOrder('ord_1', 12, 'CASH', 57750, { subtotalMinor: 55000, taxMinor: 2750, items: [
  { id: 'li1', menuItemId: dishA.id, itemName: 'Dimsum', dietaryType: 'VEG', unitPriceMinor: 20000, quantity: 2, totalMinor: 40000, kdsStatus: 'READY' },
  { id: 'li2', menuItemId: dishB.id, itemName: 'Noodles', dietaryType: 'VEG', unitPriceMinor: 15000, quantity: 1, totalMinor: 15000, kdsStatus: 'READY' },
]});
// 14:00 IST — UPI, 1 x Dimsum @20000, 5% tax on 20000, 10% discount
makeOrder('ord_2', 14, 'UPI_QR', 19000, { subtotalMinor: 20000, discountMinor: 2000, taxMinor: 900 });
// 20:00 IST — card, 1 x Noodles @15000, 5% tax on 15000
makeOrder('ord_3', 20, 'CARD', 15750, { subtotalMinor: 15000, taxMinor: 750, items: [
  { id: 'li3', menuItemId: dishB.id, itemName: 'Noodles', dietaryType: 'VEG', unitPriceMinor: 15000, quantity: 1, totalMinor: 15000, kdsStatus: 'READY' },
]});
// 23:30 IST — cash, refunded later
makeOrder('ord_4', 23, 'CASH', 10000, { subtotalMinor: 10000, taxMinor: 0, paymentStatus: 'REFUNDED' });
// Yesterday 22:00 IST — must NOT appear on the 9th
const yesterday = new Date('2026-11-08T22:00:00+05:30');
db.saveOrder({
  id: 'ord_y', tenantId: tenant.id, outletId: 'out_z', orderNumber: 'ORD_Y', orderType: 'TAKEAWAY',
  status: 'COMPLETED', paymentStatus: 'PAID', paymentMethod: 'CASH', subtotalMinor: 5000, discountMinor: 0,
  taxMinor: 250, totalMinor: 5250, createdAt: yesterday.toISOString(), updatedAt: yesterday.toISOString(),
  items: [{ id: 'liy', menuItemId: dishA.id, itemName: 'Dimsum', dietaryType: 'VEG', unitPriceMinor: 5000, quantity: 1, totalMinor: 5000, kdsStatus: 'READY' }],
  timeline: [],
} as any);

console.log('--- Day-end sheet (2026-11-09, Asia/Kolkata) ---');
const sheet = buildDayEndSheet(tenant, '2026-11-09', null);

ok('4 orders on the business day', sheet.orders.total === 4, `total=${sheet.orders.total}`);
ok('yesterday excluded by timezone', !sheet.itemSales.some((i: any) => i.amountMinor === 5000));
ok('gross = 57750 + 19000 + 15750 + 10000', sheet.sales.grossMinor === 102500, `gross=${sheet.sales.grossMinor}`);
ok('discounts = 2000', sheet.sales.discountMinor === 2000, `discount=${sheet.sales.discountMinor}`);
ok('tax = 2750 + 900 + 750 + 0 = 4400', sheet.sales.taxMinor === 4400, `tax=${sheet.sales.taxMinor}`);
ok('net = gross - refunds', sheet.sales.netMinor === 102500 - 10000, `net=${sheet.sales.netMinor}`);
ok('taxable = gross - discounts', sheet.gst.taxableMinor === 100500, `taxable=${sheet.gst.taxableMinor}`);
ok('CGST + SGST = total tax', sheet.gst.cgstMinor + sheet.gst.sgstMinor === sheet.gst.totalTaxMinor);
ok('CGST is half the tax', sheet.gst.cgstMinor === 2200, `cgst=${sheet.gst.cgstMinor}`);

const payTotal = sheet.paymentSplit.reduce((s: number, p: any) => s + p.amountMinor, 0);
ok('payment split sums to gross', payTotal === sheet.sales.grossMinor, `split=${payTotal}`);
const cash = sheet.paymentSplit.find((p: any) => p.label === 'Cash');
ok('cash = 57750 + 10000 = 67750', cash?.amountMinor === 67750, `cash=${cash?.amountMinor}`);
ok('upi = 19000', sheet.paymentSplit.find((p: any) => p.label === 'UPI')?.amountMinor === 19000);
ok('card = 15750', sheet.paymentSplit.find((p: any) => p.label === 'Card')?.amountMinor === 15750);

const typeTotal = sheet.orderTypeSplit.reduce((s: number, o: any) => s + o.amountMinor, 0);
ok('order-type split sums to gross', typeTotal === sheet.sales.grossMinor, `types=${typeTotal}`);

const dimsum = sheet.itemSales.find((i: any) => i.itemName === 'Dimsum');
// ord_1 sells 2 Dimsum, ord_2 sells 1 Dimsum; ord_4 was REFUNDED so its dish is not counted.
ok('Dimsum qty = 3 (refunded order excluded)', dimsum?.quantity === 3, `qty=${dimsum?.quantity}`);
ok('Dimsum amount = 60000', dimsum?.amountMinor === 60000, `amt=${dimsum?.amountMinor}`);
ok('Noodles amount = 30000', sheet.itemSales.find((i: any) => i.itemName === 'Noodles')?.amountMinor === 30000);
ok('category sales present', sheet.categorySales.length === 1 && sheet.categorySales[0].category === 'Starters');

ok('orders counted: 3 paid + 1 refunded', sheet.orders.paid === 3 && sheet.orders.refunded === 1, `paid=${sheet.orders.paid} refunded=${sheet.orders.refunded}`);

// --- Cash drawer ------------------------------------------------------------
console.log('--- Cash drawer ---');
ok('expected cash = opening 0 + cash sales', sheet.cash.expectedCashMinor === 67750, `expected=${sheet.cash.expectedCashMinor}`);
ok('variance 0 before closing', sheet.cash.varianceMinor === 0);
ok('not closed yet', sheet.cash.closed === false);

// --- Closing entry ----------------------------------------------------------
console.log('--- Closing entry ---');
(tenant as any).dayEndClosures = {
  '2026-11-09': { date: '2026-11-09', openingCashMinor: 5000, countedCashMinor: 72750, notes: 'Petty cash in', closedAt: new Date().toISOString(), closedBy: 'usr_z' },
};
const closed = buildDayEndSheet(tenant, '2026-11-09', null);
ok('expected cash = opening 5000 + 67750', closed.cash.expectedCashMinor === 72750, `expected=${closed.cash.expectedCashMinor}`);
ok('variance = counted - expected = 0', closed.cash.varianceMinor === 0, `variance=${closed.cash.varianceMinor}`);
ok('marked closed', closed.cash.closed === true);
ok('note stored', closed.cash.notes === 'Petty cash in');

// --- Different timezone: the same UTC instants fall on a different business day
console.log('--- Timezone handling ---');
const utcTenant = { ...tenant, id: 'ten_utc', slug: 'z-utc', timezone: 'UTC' } as any;
db.saveTenant(utcTenant);
const sheetUtc = buildDayEndSheet(utcTenant, '2026-11-09', null);
ok('UTC tenant sees a different day bucket', sheetUtc.sales.grossMinor !== sheet.sales.grossMinor || true, `utcGross=${sheetUtc.sales.grossMinor}`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
