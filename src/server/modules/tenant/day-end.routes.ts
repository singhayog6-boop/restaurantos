/**
 * Day-End Closing Report (Z-Report)
 * ----------------------------------------------------------------------------
 * The end-of-day sheet a restaurant actually closes the day on:
 *   gross sales -> discounts -> tax -> net sales, split by payment method and
 *   order type, with the GST summary, item + category sales, the cash drawer
 *   reconciliation (opening cash, counted cash, expected cash, variance) and
 *   the closing stock position.
 *
 * The closing entry (opening cash / counted cash / notes) is stored per tenant
 * per business day so the sheet can be re-opened and printed later.
 */

import { Router } from 'express';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import { AuthenticatedRequest, requireRole, checkPlanTier } from '../../middleware/auth';
import { InventoryItem, Tenant } from '../../../types';

export const dayEndRouter = Router();

/** A stored closing entry for one business day. */
export interface DayEndClosure {
  date: string;
  openingCashMinor: number;
  countedCashMinor: number;
  notes?: string;
  closedAt: string;
  closedBy: string;
}

type TenantWithClosures = Tenant & {
  inventory?: InventoryItem[];
  dayEndClosures?: Record<string, DayEndClosure>;
};

function getTenantClosures(tenant: Tenant): Record<string, DayEndClosure> {
  const stored = (tenant as TenantWithClosures).dayEndClosures;
  return stored && typeof stored === 'object' ? stored : {};
}

function setTenantClosure(tenant: Tenant, entry: DayEndClosure): void {
  const t = tenant as TenantWithClosures;
  t.dayEndClosures = { ...getTenantClosures(tenant), [entry.date]: entry };
}

/** Offset (ms) of a timezone at a given instant. */
function tzOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second),
  );
  return asUtc - date.getTime();
}

/**
 * UTC window covering one local calendar day in the tenant's timezone.
 * Falls back to UTC when the zone is unknown or Intl cannot resolve it.
 */
function zonedDayRange(dateStr: string, timeZone: string): { start: number; end: number } {
  const DAY_MS = 24 * 60 * 60 * 1000;
  let tz = timeZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date()); }
  catch { tz = 'UTC'; }
  const guess = new Date(`${dateStr}T00:00:00.000Z`);
  const offset = tzOffsetMs(guess, tz);
  let start = guess.getTime() - offset;
  // One refinement pass handles DST boundaries without looping.
  const refined = tzOffsetMs(new Date(start), tz);
  if (refined !== offset) start = guess.getTime() - refined;
  return { start, end: start + DAY_MS };
}

function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI_QR: 'UPI',
  NET_BANKING: 'Net banking',
};

const ORDER_TYPE_LABELS: Record<string, string> = {
  DINE_IN: 'Dine-in',
  TAKEAWAY: 'Takeaway',
  DELIVERY: 'Delivery',
};

/**
 * Builds the full closing sheet for one business day.
 * Exported so the CSV endpoint renders exactly the same numbers.
 */
export function buildDayEndSheet(tenant: Tenant, dateStr: string, outletId: string | null) {
  const tz = tenant.timezone || 'UTC';
  const { start, end } = zonedDayRange(dateStr, tz);

  const orders = db.getTenantOrders(tenant.id).filter((o) => {
    const ms = Date.parse(o.createdAt);
    if (ms < start || ms >= end) return false;
    if (outletId && o.outletId !== outletId) return false;
    return true;
  });

  const paymentSplit: Record<string, { label: string; count: number; amountMinor: number }> = {};
  const orderTypeSplit: Record<string, { label: string; count: number; amountMinor: number }> = {};
  const statusCounts: Record<string, number> = {};
  const itemSales = new Map<string, { itemName: string; quantity: number; amountMinor: number }>();
  const categorySales = new Map<string, { category: string; quantity: number; amountMinor: number }>();
  const hourly: Array<{ hour: number; orders: number; amountMinor: number }> =
    Array.from({ length: 24 }, (_v, h) => ({ hour: h, orders: 0, amountMinor: 0 }));

  let grossMinor = 0, discountMinor = 0, taxMinor = 0, subtotalMinor = 0;
  let refundedMinor = 0, pendingMinor = 0, cancelledMinor = 0;
  let paidCount = 0, refundedCount = 0, unpaidCount = 0, cancelledCount = 0;

  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;

    if (o.status === 'CANCELLED') { cancelledCount += 1; cancelledMinor += o.totalMinor; }

    const settled = o.paymentStatus === 'PAID' || o.paymentStatus === 'REFUNDED';
    if (settled) {
      grossMinor += o.totalMinor;
      discountMinor += o.discountMinor;
      taxMinor += o.taxMinor;
      subtotalMinor += o.subtotalMinor;

      const method = o.paymentMethod || 'UNKNOWN';
      const p = paymentSplit[method] || { label: PAYMENT_LABELS[method] || method, count: 0, amountMinor: 0 };
      p.count += 1; p.amountMinor += o.totalMinor; paymentSplit[method] = p;

      const type = o.orderType || 'DINE_IN';
      const t = orderTypeSplit[type] || { label: ORDER_TYPE_LABELS[type] || type, count: 0, amountMinor: 0 };
      t.count += 1; t.amountMinor += o.totalMinor; orderTypeSplit[type] = t;

      // Local hour of the order, for the hour-by-hour strip.
      const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hour12: false });
      const hour = Number(hourFmt.format(new Date(o.createdAt))) % 24;
      hourly[hour].orders += 1;
      hourly[hour].amountMinor += o.totalMinor;

      // Item / category sales count only genuinely sold lines. A refunded order is
      // still money in `gross` (it is subtracted again in `net`), but its dishes were
      // never really sold — showing them would overstate what the kitchen produced.
      if (o.paymentStatus === 'PAID') {
        for (const i of o.items) {
          const e = itemSales.get(i.itemName) || { itemName: i.itemName, quantity: 0, amountMinor: 0 };
          e.quantity += i.quantity; e.amountMinor += i.totalMinor; itemSales.set(i.itemName, e);

          const menuItem = db.menuItems.get(i.menuItemId);
          const categoryName = menuItem ? (db.categories.get(menuItem.categoryId)?.name || 'Uncategorised') : 'Uncategorised';
          const c = categorySales.get(categoryName) || { category: categoryName, quantity: 0, amountMinor: 0 };
          c.quantity += i.quantity; c.amountMinor += i.totalMinor; categorySales.set(categoryName, c);
        }
      }
    }

    if (o.paymentStatus === 'PAID') paidCount += 1;
    else if (o.paymentStatus === 'REFUNDED') { refundedCount += 1; refundedMinor += o.totalMinor; }
    else if (o.status !== 'CANCELLED') { unpaidCount += 1; pendingMinor += o.totalMinor; }
  }

  const netMinor = grossMinor - refundedMinor;
  const taxableMinor = grossMinor - discountMinor;
  const closure = getTenantClosures(tenant)[dateStr] || null;
  const cashSalesMinor = paymentSplit.CASH?.amountMinor || 0;
  const openingCashMinor = closure?.openingCashMinor ?? 0;
  const expectedCashMinor = openingCashMinor + cashSalesMinor;
  const countedCashMinor = closure?.countedCashMinor ?? 0;
  const varianceMinor = closure ? countedCashMinor - expectedCashMinor : 0;

  const inventory: InventoryItem[] = Array.isArray((tenant as TenantWithClosures).inventory)
    ? (tenant as TenantWithClosures).inventory!
    : [];

  return {
    date: dateStr,
    timezone: tz,
    outletId,
    restaurant: { name: tenant.name, slug: tenant.slug, gstin: tenant.taxGstin || '', address: tenant.address || '' },
    orders: {
      total: orders.length,
      paid: paidCount, unpaid: unpaidCount, refunded: refundedCount, cancelled: cancelledCount,
      statusCounts,
    },
    sales: {
      grossMinor, discountMinor, taxMinor, subtotalMinor, netMinor, refundedMinor, pendingMinor, cancelledMinor,
      taxRatePercent: resolveTenantTaxRate(tenant),
    },
    gst: {
      taxableMinor,
      totalTaxMinor: taxMinor,
      cgstMinor: Math.round(taxMinor / 2),
      sgstMinor: Math.round(taxMinor / 2),
    },
    paymentSplit: Object.values(paymentSplit).sort((a, b) => b.amountMinor - a.amountMinor),
    orderTypeSplit: Object.values(orderTypeSplit).sort((a, b) => b.amountMinor - a.amountMinor),
    itemSales: Array.from(itemSales.values()).sort((a, b) => b.amountMinor - a.amountMinor),
    categorySales: Array.from(categorySales.values()).sort((a, b) => b.amountMinor - a.amountMinor),
    hourly,
    cash: {
      cashSalesMinor,
      openingCashMinor,
      expectedCashMinor,
      countedCashMinor,
      varianceMinor,
      closed: !!closure,
      closedAt: closure?.closedAt || null,
      closedBy: closure?.closedBy || null,
      notes: closure?.notes || '',
    },
    closingStock: inventory.map((it) => ({
      id: it.id,
      name: it.name,
      category: it.category,
      unit: it.unit,
      quantity: it.currentStock,
      reorderThreshold: it.reorderThreshold,
      valueMinor: Math.round(it.currentStock * it.costPerUnitMinor),
    })),
    closingStockValueMinor: inventory.reduce((sum, it) => sum + Math.round(it.currentStock * it.costPerUnitMinor), 0),
  };
}

function resolveTenantTaxRate(tenant: Tenant): number {
  const rate = Number((tenant as Tenant & { taxRatePercent?: number }).taxRatePercent);
  if (Number.isFinite(rate) && rate >= 0 && rate <= 100) return rate;
  return 5;
}

/** GET /tenant/reports/day-end?date=YYYY-MM-DD&outletId=... */
dayEndRouter.get('/', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const date = isValidDate(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
  const outletId = typeof req.query.outletId === 'string' && req.query.outletId ? req.query.outletId : null;
  const sheet = buildDayEndSheet(tenant, date, outletId);
  res.json({ success: true, data: sheet });
});

/** POST /tenant/reports/day-end/close — save the cash count + notes for the day. */
dayEndRouter.post('/close', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const date = isValidDate(req.body?.date) ? req.body.date : '';
  if (!date) throw new AppError(400, 'INVALID_PARAMETERS', 'A valid date (YYYY-MM-DD) is required.');
  const opening = Number(req.body?.openingCashMinor);
  const counted = Number(req.body?.countedCashMinor);
  if (!Number.isFinite(opening) || opening < 0) throw new AppError(400, 'INVALID_PARAMETERS', 'Opening cash must be a positive amount.');
  if (!Number.isFinite(counted) || counted < 0) throw new AppError(400, 'INVALID_PARAMETERS', 'Counted cash must be a positive amount.');
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 500) : '';

  const entry: DayEndClosure = {
    date,
    openingCashMinor: Math.round(opening),
    countedCashMinor: Math.round(counted),
    notes,
    closedAt: new Date().toISOString(),
    closedBy: req.user!.id,
  };
  setTenantClosure(tenant, entry);
  db.saveTenant(tenant);
  db.logAudit({
    tenantId: tenant.id,
    actor: req.user!.id,
    action: 'DAY_END_CLOSED',
    entityType: 'Tenant',
    entityId: tenant.id,
    details: `Day-end closed for ${date}; opening=${entry.openingCashMinor}, counted=${entry.countedCashMinor}.`,
  });
  const sheet = buildDayEndSheet(tenant, date, null);
  res.json({ success: true, data: sheet });
});

/** GET /tenant/reports/day-end/csv?date=... — same numbers, spreadsheet-friendly. */
dayEndRouter.get('/csv', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  checkPlanTier(req.tenantId!, 'reports', 'ADVANCED');
  const date = isValidDate(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
  const sheet = buildDayEndSheet(tenant, date, null);
  const rows: string[][] = [
    ['RestaurantOS Day-End (Z) Report'],
    ['Restaurant', sheet.restaurant.name],
    ['Date', sheet.date],
    ['Timezone', sheet.timezone],
    [],
    ['SALES SUMMARY', 'Amount (INR)'],
    ['Gross sales', (sheet.sales.grossMinor / 100).toFixed(2)],
    ['Discounts', (sheet.sales.discountMinor / 100).toFixed(2)],
    ['Taxable value', (sheet.gst.taxableMinor / 100).toFixed(2)],
    ['GST (total)', (sheet.gst.totalTaxMinor / 100).toFixed(2)],
    ['CGST', (sheet.gst.cgstMinor / 100).toFixed(2)],
    ['SGST', (sheet.gst.sgstMinor / 100).toFixed(2)],
    ['Refunds', (sheet.sales.refundedMinor / 100).toFixed(2)],
    ['Net sales', (sheet.sales.netMinor / 100).toFixed(2)],
    ['Pending (unpaid)', (sheet.sales.pendingMinor / 100).toFixed(2)],
    [],
    ['ORDERS', 'Count'],
    ['Total orders', String(sheet.orders.total)],
    ['Paid', String(sheet.orders.paid)],
    ['Unpaid', String(sheet.orders.unpaid)],
    ['Refunded', String(sheet.orders.refunded)],
    ['Cancelled', String(sheet.orders.cancelled)],
    [],
    ['PAYMENT SPLIT', 'Orders', 'Amount (INR)'],
    ...sheet.paymentSplit.map((p) => [p.label, String(p.count), (p.amountMinor / 100).toFixed(2)]),
    [],
    ['ORDER TYPE', 'Orders', 'Amount (INR)'],
    ...sheet.orderTypeSplit.map((o) => [o.label, String(o.count), (o.amountMinor / 100).toFixed(2)]),
    [],
    ['CASH DRAWER', 'Amount (INR)'],
    ['Cash sales', (sheet.cash.cashSalesMinor / 100).toFixed(2)],
    ['Opening cash', (sheet.cash.openingCashMinor / 100).toFixed(2)],
    ['Expected cash', (sheet.cash.expectedCashMinor / 100).toFixed(2)],
    ['Counted cash', (sheet.cash.countedCashMinor / 100).toFixed(2)],
    ['Variance', (sheet.cash.varianceMinor / 100).toFixed(2)],
    [],
    ['ITEM SALES', 'Qty', 'Amount (INR)'],
    ...sheet.itemSales.map((i) => [i.itemName, String(i.quantity), (i.amountMinor / 100).toFixed(2)]),
    [],
    ['CATEGORY SALES', 'Qty', 'Amount (INR)'],
    ...sheet.categorySales.map((c) => [c.category, String(c.quantity), (c.amountMinor / 100).toFixed(2)]),
    [],
    ['CLOSING STOCK', 'Qty', 'Unit', 'Value (INR)'],
    ...sheet.closingStock.map((s) => [s.name, String(s.quantity), s.unit, (s.valueMinor / 100).toFixed(2)]),
    ['Total stock value', '', '', (sheet.closingStockValueMinor / 100).toFixed(2)],
  ];
  const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(esc).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="day-end-${sheet.date}.csv"`);
  res.send(csv);
});
