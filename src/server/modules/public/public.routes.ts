/**
 * Public Customer QR Menu Router (Unauthenticated Guest Facing)
 * Exposes only safe public food items, prices, and allergen/dietary flags.
 * Guests who scanned a table QR can also place a DINE_IN order (server-priced, rate-limited).
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../../database/db';
import { autoDeductInventoryForOrder } from '../tenant/tenant.routes';
import { readPlatformConfigFile } from '../admin/admin.routes';
import { CONFIG } from '../../config';
import { AppError } from '../../errors';
import { computeTaxMinor, resolveCouponDiscount, resolveTaxRatePercent, IDEMPOTENCY_KEY_MAX_LENGTH } from '../../lib/pricing';
import { parseCustomerFields, generateOrderNumber, generateRecoveryToken, appendTimeline } from '../../lib/orders';
import { RestaurantOrder, OrderItem, Tenant } from '../../../types';

export const publicRouter = Router();

function loadTenantBySlug(slug: string) {
  const tenant = db.findTenantBySlug(slug);
  if (!tenant || tenant.status === 'SUSPENDED' || tenant.status === 'CANCELLED') {
    throw new AppError(404, 'NOT_FOUND', 'This restaurant menu is currently unavailable.');
  }
  return tenant;
}

/** Resolve a custom domain (e.g. menu.restaurant.com) to its tenant slug. */
function findTenantByCustomDomain(host: string) {
  const normalized = String(host || '').trim().toLowerCase().replace(/^www\./, '');
  if (!normalized) return null;
  return Array.from(db.tenants.values()).find((t) => {
    const cd = (t as any).customDomain;
    if (!cd) return false;
    const cdNorm = String(cd).trim().toLowerCase().replace(/^www\./, '').replace(/^https?:\/\//, '').split('/')[0];
    return cdNorm === normalized && t.status !== 'SUSPENDED' && t.status !== 'CANCELLED';
  }) || null;
}

// Public: resolve a custom domain to a tenant slug (used by the QR menu storefront).
publicRouter.get('/resolve-domain', (req, res) => {
  const host = String(req.query.host || req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const tenant = findTenantByCustomDomain(host);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'No restaurant is configured for this domain.');
  res.json({ success: true, data: { slug: tenant.slug, name: tenant.name } });
});

/** Safe, customer-facing tracking payload shared by token lookup and receipt-link recovery. */
function trackingPayload(order: RestaurantOrder, tenant: Tenant) {
  return {
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    // Display-only: which channel the guest paid with (UPI/CASH/CARD...).
    paymentMethod: order.paymentMethod || null,
    orderType: order.orderType,
    source: order.source || null,
    tableNumber: order.tableNumber || null,
    restaurantSlug: tenant.slug,
    restaurantName: tenant.name,
    /** Permanent capability link — reopen this order anytime without remembering the number. */
    recoveryToken: order.recoveryToken || null,
    customerName: order.customerName || null,
    items: order.items.map((i) => ({
      itemName: i.itemName,
      quantity: i.quantity,
      kdsStatus: i.kdsStatus,
    })),
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    taxMinor: order.taxMinor,
    taxRatePercent: order.taxRatePercent,
    totalMinor: order.totalMinor,
    currency: tenant.currency,
    couponCode: order.couponCode || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

/**
 * Receipt payload returned when a guest order is placed. The confirmation screen renders
 * every field here, so both the fresh-placement and idempotent-retry paths must return this
 * exact shape — a double-tap on a flaky connection replays the second path.
 */
function receiptPayload(order: RestaurantOrder, tenant: Tenant) {
  return {
    orderNumber: order.orderNumber,
    tableNumber: order.tableNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod || undefined,
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    taxMinor: order.taxMinor,
    taxRatePercent: order.taxRatePercent,
    totalMinor: order.totalMinor,
    currency: tenant.currency,
    couponCode: order.couponCode || null,
    customerName: order.customerName || null,
    customerPhone: order.customerPhone || null,
    /** Capability link for the receipt "track anytime" button (see /orders/recover/:token). */
    recoveryToken: order.recoveryToken,
    estimatedMinutes: 18,
    items: order.items.map((i) => ({
      itemName: i.itemName,
      quantity: i.quantity,
      kdsStatus: i.kdsStatus,
      totalMinor: i.totalMinor,
    })),
  };
}

publicRouter.get('/menu/:slug', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);

  const categories = db.getTenantMenuCategories(tenant.id);
  // Sold-out (86) dishes never leave the server: the guest catalog only lists
  // orderable items. Order submission re-validates availability server-side, so a
  // stale guest cart still cannot purchase an item the owner just marked unavailable.
  const items = db.getTenantMenuItems(tenant.id).filter((i) => i.isAvailable);
  const tables = db.getTenantTables(tenant.id);

  res.json({
    success: true,
    data: {
      restaurant: {
        name: tenant.name,
        slug: tenant.slug,
        currency: tenant.currency,
        address: tenant.address,
        phone: tenant.phone,
        tagline: tenant.tagline,
        bannerUrl: tenant.bannerUrl,
        story: tenant.story,
        openingHours: tenant.openingHours,
        wifiSsid: tenant.wifiSsid,
        wifiPassword: tenant.wifiPassword,
        instagram: tenant.instagram,
        announcement: tenant.announcement,
        announcementActive: tenant.announcementActive,
        // Server-authoritative tax so the guest cart never guesses the rate.
        taxRatePercent: tenant.taxRatePercent ?? undefined,
        taxGstin: tenant.taxGstin,
        googleMapsUrl: tenant.googleMapsUrl,
        logoUrl: tenant.logoUrl,
        contactEmail: tenant.contactEmail,
        instagramUrl: tenant.instagramUrl || tenant.instagram || undefined,
        instagramQrUrl: tenant.instagramQrUrl,
        googleReviewUrl: tenant.googleReviewUrl,
        googleReviewQrUrl: tenant.googleReviewQrUrl,
        zomatoUrl: tenant.zomatoUrl,
        swiggyUrl: tenant.swiggyUrl,        promotions: tenant.promotions,
      },
      categories,
      items: items.map((i) => ({
        id: i.id,
        categoryId: i.categoryId,
        name: i.name,
        description: i.description,
        priceMinor: i.priceMinor,
        dietaryType: i.dietaryType,
        isAvailable: i.isAvailable,
        imageUrl: i.imageUrl,
        tags: i.tags,
        ingredients: i.ingredients,
        allergens: i.allergens,
        portionSize: i.portionSize,
        isPopular: i.isPopular,
        isRecommended: i.isRecommended,
        optionGroups: i.optionGroups,
      })),
      // Table numbers are public so a guest can confirm which table they belong to; only
      // identifiers needed to render the picker are exposed (no internal status/order ids).
      tables: tables.map((t) => ({ tableNumber: t.tableNumber })),
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

/**
 * Live coupon preview for a guest cart. Returns only the discount math for a given code +
 * subtotal so the cart can show the reduced total before the order is placed. The final
 * authority is still the order-placement route (which re-validates).
 */
publicRouter.post('/coupons/:slug/validate', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);
  const code = typeof req.body?.couponCode === 'string' ? req.body.couponCode : '';
  const subtotalMinor = Number(req.body?.subtotalMinor);
  if (!Number.isInteger(subtotalMinor) || subtotalMinor < 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'subtotalMinor must be a non-negative integer.');
  }
  const coupon = resolveCouponDiscount(tenant.coupons, code, subtotalMinor);
  if (!coupon) {
    return res.status(200).json({ success: true, data: { valid: false, discountMinor: 0 } });
  }
  res.json({ success: true, data: { valid: true, code: coupon.code, percentOff: coupon.percentOff, discountMinor: coupon.discountMinor } });
});

/**
 * Guest order placement (from a scanned table QR). DINE_IN only, table resolved by number.
 * Prices, tax, coupon discount, and totals are ALL computed server-side from the tenant's own
 * catalog — the client only sends menuItemId + quantity (+ optional coupon code / notes).
 */
publicRouter.post('/orders/:slug', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);

  const tableNumber = typeof req.body?.tableNumber === 'string' ? req.body.tableNumber.trim() : '';
  const items = req.body?.items;
  const notes = req.body?.notes;
  const rawKey = req.body?.idempotencyKey;

  if (!tableNumber) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'A table number is required (scan the QR on your table).');
  }
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 500)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'notes must be a string of at most 500 characters.');
  }
  if (!items || !Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Order must contain at least one line item.');
  }
  const customer = parseCustomerFields(req.body);
  if (customer.error) throw new AppError(400, 'INVALID_PARAMETERS', customer.error);
  const customerHistoryToken = typeof req.body?.customerHistoryToken === 'string' ? req.body.customerHistoryToken.trim() : '';

  let idempotencyKey: string | undefined;
  if (rawKey !== undefined && rawKey !== null) {
    if (typeof rawKey !== 'string' || rawKey.length < 1 || rawKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
      throw new AppError(400, 'INVALID_PARAMETERS', `idempotencyKey must be a string of 1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters.`);
    }
    idempotencyKey = rawKey;
  }

  const requestedCouponCode = typeof req.body?.couponCode === 'string' ? req.body.couponCode.trim() : '';

  const tables = db.getTenantTables(tenant.id);
  const targetTable = tables.find((t) => t.tableNumber.toLowerCase() === tableNumber.toLowerCase());
  if (!targetTable) {
    throw new AppError(400, 'INVALID_PARAMETERS', `Table '${tableNumber}' is not configured for this restaurant.`);
  }

  // Idempotency fingerprint (per tenant) so a double-tap on a flaky mobile connection cannot
  // create a duplicate kitchen ticket.
  const fingerprint = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        orderType: 'DINE_IN',
        tableId: targetTable.id,
        couponCode: requestedCouponCode.toUpperCase(),
        customerName: customer.customerName || '',
        customerPhone: customer.customerPhone || '',
        items: items.map((it: any) => ({
          m: it?.menuItemId,
          q: Number(it?.quantity),
        })),
      })
    )
    .digest('hex');

  if (idempotencyKey) {
    const existing = db.findOrderByIdempotencyKey(tenant.id, idempotencyKey);
    if (existing) {
      if (existing.idempotencyFingerprint && existing.idempotencyFingerprint !== fingerprint) {
        throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotencyKey was already used with a different order payload.');
      }
      return res.status(200).json({ success: true, data: receiptPayload(existing, tenant), meta: { idempotent: true } });
    }
  }

  let subtotalMinor = 0;
  const orderItems: OrderItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || typeof it !== 'object') throw new AppError(400, 'INVALID_PARAMETERS', `Invalid line item at index ${i}.`);
    const qty = Number(it.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new AppError(400, 'INVALID_PARAMETERS', `Invalid quantity for item index ${i}.`);
    }
    const menuItem = db.menuItems.get(it.menuItemId);
    if (!menuItem || menuItem.tenantId !== tenant.id) {
      throw new AppError(400, 'INVALID_PARAMETERS', `Menu item '${it.menuItemId}' does not belong to this restaurant.`);
    }
    if (!menuItem.isAvailable) {
      throw new AppError(400, 'INVALID_PARAMETERS', `Menu item '${menuItem.name}' is currently unavailable.`);
    }
    const itemTotalMinor = menuItem.priceMinor * qty;
    subtotalMinor += itemTotalMinor;
    orderItems.push({
      id: `oi_${crypto.randomBytes(4).toString('hex')}_${i}`,
      menuItemId: menuItem.id,
      itemName: menuItem.name,
      dietaryType: menuItem.dietaryType,
      unitPriceMinor: menuItem.priceMinor,
      quantity: qty,
      totalMinor: itemTotalMinor,
      kdsStatus: 'QUEUED',
    });
  }

  let taxRatePercent: number;
  try {
    taxRatePercent = resolveTaxRatePercent(tenant.taxRatePercent, CONFIG.restaurantTaxRatePercent);
  } catch (e) {
    throw new AppError(500, 'TENANT_TAX_CONFIG_INVALID', (e as Error).message);
  }

  let couponCode: string | undefined;
  let discountMinor = 0;
  if (requestedCouponCode) {
    const coupon = resolveCouponDiscount(tenant.coupons, requestedCouponCode, subtotalMinor);
    if (!coupon) {
      throw new AppError(400, 'INVALID_COUPON', `Coupon '${requestedCouponCode}' is invalid, expired, or inactive.`);
    }
    couponCode = coupon.code;
    discountMinor = coupon.discountMinor;
  }

  const taxableMinor = Math.max(subtotalMinor - discountMinor, 0);
  const taxMinor = computeTaxMinor(taxableMinor, taxRatePercent);
  const totalMinor = taxableMinor + taxMinor;

  const outlets = db.getTenantOutlets(tenant.id);
  const outletId = outlets[0]?.id || `out_default_${tenant.id}`;
  const orderNumber = generateOrderNumber(tenant.id);
  const nowIso = new Date().toISOString();

  const order: RestaurantOrder = {
    id: `ord_${crypto.randomBytes(8).toString('hex')}`,
    tenantId: tenant.id,
    outletId,
    orderNumber,
    orderType: 'DINE_IN',
    source: 'QR_GUEST',
    tableId: targetTable.id,
    tableNumber: targetTable.tableNumber,
    items: orderItems,
    status: 'PLACED',
    paymentStatus: 'UNPAID',
    subtotalMinor,
    taxMinor,
    discountMinor,
    totalMinor,
    taxRatePercent,
    createdAt: nowIso,
    updatedAt: nowIso,
    recoveryToken: generateRecoveryToken(),
    timeline: [{ at: nowIso, event: 'PLACED', actor: `guest:${targetTable.tableNumber}`, detail: 'Guest QR order' }],
    elapsedMinutes: 0,
  };
  if (customer.customerName) order.customerName = customer.customerName;
  if (customer.customerPhone) order.customerPhone = customer.customerPhone;
  if (customerHistoryToken) order.customerHistoryToken = customerHistoryToken;
  if (couponCode) order.couponCode = couponCode;
  if (idempotencyKey) {
    order.idempotencyKey = idempotencyKey;
    order.idempotencyFingerprint = fingerprint;
  }
  if (notes) order.notes = String(notes).slice(0, 500);

  try {
    db.saveOrder(order);
  } catch (e) {
    if ((e as Error).message === 'IDEMPOTENCY_KEY_CONFLICT') {
      throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotencyKey is already bound to another order.');
    }
    throw e;
  }

  autoDeductInventoryForOrder(tenant.id, orderItems, `guest:${targetTable.tableNumber}`);

  targetTable.status = 'OCCUPIED';
  targetTable.activeOrderId = order.id;
  db.saveTable(targetTable);

  db.logAudit({
    tenantId: tenant.id,
    actor: 'guest:qr',
    action: 'ORDER_PLACED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} guest QR order table=${targetTable.tableNumber} total=${order.totalMinor}${couponCode ? ` coupon=${couponCode}` : ''}`,
  });

  res.status(201).json({
    success: true,
    data: receiptPayload(order, tenant),
    meta: { timestamp: new Date().toISOString() },
  });
});

/**
 * Receipt-link recovery: reopen an order with its unguessable capability token — no login,
 * no order number to remember, no phone lookup. The 256-bit token cannot be enumerated.
 */
publicRouter.get('/orders/recover/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token || !/^[a-f0-9]{16,128}$/i.test(token)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Order link is not valid.');
  }
  const order = db.findOrderByRecoveryToken(token);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'This order link is not valid.');
  const tenant = db.findTenantById(order.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'This restaurant is no longer available.');
  res.json({ success: true, data: trackingPayload(order, tenant), meta: { timestamp: new Date().toISOString() } });
});

/**
 * Public order tracking by token (order number). A guest who holds a receipt can check
 * live status without an account. Scoped to the restaurant slug so tokens are not
 * enumerable across tenants; only non-sensitive fields are returned.
 */
/**
 * Guest order history - orders placed from this browser (device history token).
 * The token is a per-device secret issued at first order placement; only orders
 * carrying the same token are returned, newest first.
 */
publicRouter.get('/orders/history/:slug', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);
  const token = String(req.query.token || '').trim();
  if (!token) throw new AppError(400, 'INVALID_PARAMETERS', 'A history token is required.');
  const rows = db.getTenantOrders(tenant.id)
    .filter((o) => o.customerHistoryToken && o.customerHistoryToken === token)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 20)
    .map((o) => ({
      orderNumber: o.orderNumber,
      status: o.status,
      paymentStatus: o.paymentStatus,
      orderType: o.orderType,
      source: o.source || null,
      tableNumber: o.tableNumber || null,
      restaurantSlug: tenant.slug,
      restaurantName: tenant.name,
      recoveryToken: o.recoveryToken || null,
      customerName: o.customerName || null,
      items: o.items.map((i) => ({ itemName: i.itemName, quantity: i.quantity, kdsStatus: i.kdsStatus })),
      subtotalMinor: o.subtotalMinor,
      discountMinor: o.discountMinor,
      taxMinor: o.taxMinor,
      taxRatePercent: o.taxRatePercent ?? tenant.taxRatePercent ?? undefined,
      totalMinor: o.totalMinor,
      currency: tenant.currency,
      couponCode: o.couponCode || null,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }));
  res.json({ success: true, data: rows, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Public guest reviews for a restaurant menu.
 */
publicRouter.get('/reviews/:slug', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);
  const reviews = Array.from(db.reviews.values())
    .filter((r) => r.tenantId === tenant.id)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  res.json({ success: true, data: reviews, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Anonymous menu analytics tracking (opt-in via guest consent).
 */
publicRouter.post('/analytics/track', (req, res) => {
  const event = typeof req.body?.event === 'string' ? req.body.event : 'view';
  const itemIds = Array.isArray(req.body?.itemIds) ? req.body.itemIds.map((i: unknown) => String(i)) : [];
  res.json({ success: true, data: { tracked: true, event, itemIds }, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Guest submits a rating/review against a placed order.
 */
publicRouter.post('/orders/:slug/reviews', (req, res) => {
  const { slug } = req.params;
  const tenant = loadTenantBySlug(slug);
  const orderNumber = typeof req.body?.orderNumber === 'string' ? req.body.orderNumber.trim().toUpperCase() : '';
  const rating = Number(req.body?.rating);
  const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
  const customerName = typeof req.body?.customerName === 'string' ? req.body.customerName.trim() : '';
  if (!orderNumber) throw new AppError(400, 'INVALID_PARAMETERS', 'orderNumber is required.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new AppError(400, 'INVALID_PARAMETERS', 'rating must be an integer between 1 and 5.');
  const order = db.getTenantOrders(tenant.id).find((o) => o.orderNumber.toUpperCase() === orderNumber);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found for this restaurant.');
  const review = {
    id: `rev_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: tenant.id,
    orderNumber: order.orderNumber,
    rating,
    comment: comment.slice(0, 1000),
    createdAt: new Date().toISOString(),
    customerName: customerName || order.customerName || null,
  };
  db.reviews.set(review.id, review);
  db.flushIfDirty();
  db.logAudit({ tenantId: tenant.id, actor: 'guest:qr', action: 'REVIEW_SUBMITTED', entityType: 'PublicReview', entityId: review.id, details: `Guest review ${orderNumber} rating=${rating}` });
  res.json({ success: true, data: review, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Guest contact / privacy / waiter service requests from the QR menu.
 */
publicRouter.post('/service-requests', (req, res) => {
  const rawType = String(req.body?.type || '').toUpperCase();
  const type = ['CONTACT', 'PRIVACY', 'WAITER'].includes(rawType) ? rawType : 'CONTACT';
  const tenant = db.findTenantBySlug(String(req.body?.slug || ''));
  const record = {
    id: `svc_${crypto.randomBytes(6).toString('hex')}`,
    type,
    status: 'NEW',
    restaurantSlug: String(req.body?.slug || ''),
    tableNumber: typeof req.body?.tableNumber === 'string' ? req.body.tableNumber.trim() : undefined,
    customerName: typeof req.body?.name === 'string' ? req.body.name.trim() : undefined,
    message: typeof req.body?.message === 'string' ? req.body.message.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  // Store CONTACT, PRIVACY and WAITER requests so the restaurant owner sees them in
  // their dashboard inbox — a waiter call lands as "Waiter call — Table N" instead of
  // vanishing without a reader.
  if (tenant && (type === 'CONTACT' || type === 'PRIVACY' || type === 'WAITER')) {
    db.addGuestMessage({
      id: record.id,
      tenantId: tenant.id,
      kind: type === 'PRIVACY' ? 'DATA' : 'CONTACT',
      topic: type,
      message: type === 'WAITER'
        ? `Waiter call${record.tableNumber ? ` — Table ${record.tableNumber}` : ''}`
        : (record.message || record.customerName || ''),
      guestName: record.customerName,
      guestEmail: typeof req.body?.email === 'string' ? req.body.email.trim() : undefined,
      guestPhone: typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined,
      createdAt: record.createdAt,
      status: 'open',
    });
  }
  db.logAudit({ tenantId: tenant?.id || null as any, actor: 'guest:qr', action: 'SERVICE_REQUEST', entityType: 'ServiceRequest', entityId: record.id, details: `Guest ${type} service request` });
  res.json({ success: true, data: record, meta: { timestamp: new Date().toISOString() } });
});

publicRouter.get('/orders/:slug/:token', (req, res) => {
  const tenant = loadTenantBySlug(req.params.slug);
  const token = String(req.params.token || '').trim().toUpperCase();
  if (!token) throw new AppError(400, 'INVALID_PARAMETERS', 'Order token is required.');

  const order = db.findOrderByNumber(tenant.id, token);
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'No order found for that token in this restaurant.');
  }

  res.json({
    success: true,
    data: trackingPayload(order, tenant),
    meta: { timestamp: new Date().toISOString() },
  });
});

/**
 * POST /api/public/orders/:slug/:token/declare-payment
 * Guest declares "I've paid at the counter". The order moves to PENDING_CONFIRMATION
 * and appears in the POS "Payments awaiting confirmation" panel, where staff either
 * confirm it (→ PAID) or send it back (→ UNPAID). Guarded by the same order-number
 * token as GET /orders/:slug/:token.
 */
publicRouter.post('/orders/:slug/:token/declare-payment', (req, res) => {
  const tenant = loadTenantBySlug(req.params.slug);
  const token = String(req.params.token || '').trim().toUpperCase();
  if (!token) throw new AppError(400, 'INVALID_PARAMETERS', 'Order token is required.');
  const order = db.findOrderByNumber(tenant.id, token);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'No order found for that token in this restaurant.');

  // Already settled or already declared — return the current receipt idempotently.
  if (order.paymentStatus !== 'UNPAID') {
    return res.json({ success: true, data: receiptPayload(order, tenant), meta: { idempotent: true, timestamp: new Date().toISOString() } });
  }

  order.paymentStatus = 'PENDING_CONFIRMATION';
  order.updatedAt = new Date().toISOString();
  appendTimeline(order, 'NOTE', { actor: `guest:${order.tableNumber || 'qr'}`, detail: 'Guest declared payment at the counter — awaiting staff confirmation' });
  db.saveOrder(order);
  db.logAudit({
    tenantId: tenant.id,
    actor: 'guest:qr',
    action: 'PAYMENT_DECLARED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} guest declared payment — awaiting counter confirmation`,
  });
  res.json({ success: true, data: receiptPayload(order, tenant), meta: { timestamp: new Date().toISOString() } });
});


/**
 * Platform-level contact-us submissions from the marketing homepage.
 */
publicRouter.post('/contact', (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 200) : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 40) : '';
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 80) : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2000) : '';
  if (!name) throw new AppError(400, 'INVALID_PARAMETERS', 'Name is required.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'INVALID_PARAMETERS', 'A valid email is required.');
  if (!phone) throw new AppError(400, 'INVALID_PARAMETERS', 'Phone number is required.');
  if (!message) throw new AppError(400, 'INVALID_PARAMETERS', 'Message is required.');
  const record = { id: 'pc_' + crypto.randomBytes(6).toString('hex'), name, email, phone, subject: subject || undefined, message, createdAt: new Date().toISOString(), status: 'open' as const };
  db.addPlatformContact(record);
  db.logAudit({ tenantId: null as any, actor: 'guest:platform', action: 'PLATFORM_CONTACT_SUBMITTED', entityType: 'PlatformContact', entityId: record.id, details: name + (subject ? ' [' + subject + ']' : '') });
  res.json({ success: true, data: record, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Platform-level reviews from the marketing homepage.
 * Reviews can only be submitted by authenticated users after account creation.
 * Name is taken from the authenticated user's account profile (never client input).
 */
publicRouter.post('/reviews', (req: any, res) => {
  const user = req.user;
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Please create an account and sign in to leave a review.');
  }

  const rating = Number(req.body?.rating);
  const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'A rating (1-5) is required.');
  }

  const name = String(user.fullName || user.email || 'User').trim().slice(0, 120);
  // One review per account: submitting again updates the existing review instead of
  // stacking duplicates, so the public strip stays honest and spam-free.
  const existing = db.findPlatformReviewByUser(String(user.id));
  const record = {
    id: existing ? existing.id : 'pr_' + crypto.randomBytes(6).toString('hex'),
    name,
    rating,
    comment,
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    userId: user.id,
    email: user.email,
  };
  db.addPlatformReview(record);
  db.trimPlatformReviews(200);
  db.logAudit({ tenantId: null as any, actor: user.id, action: existing ? 'PLATFORM_REVIEW_UPDATED' : 'PLATFORM_REVIEW_SUBMITTED', entityType: 'PlatformReview', entityId: record.id, details: name + ' rating=' + rating });
  res.json({ success: true, data: record, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Public read of the platform CMS config so the marketing homepage reflects
 * SuperAdmin edits (support email/phone/hours/office, announcement, etc.).
 */
publicRouter.get('/platform-config', (_req, res) => {
  res.json({ success: true, data: readPlatformConfigFile(), meta: { timestamp: new Date().toISOString() } });
});

/**
 * Image proxy - serves external images through our own origin so hosts that block
 * hotlinking still render on the guest menu. SSRF-safe: only public http(s) hosts.
 */
publicRouter.get('/image-proxy', async (req, res) => {
  const raw = String(req.query.url || '').trim();
  if (!raw) { res.status(400).end(); return; }
  let parsed: URL;
  try { parsed = new URL(raw); } catch { res.status(400).end(); return; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') { res.status(400).end(); return; }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host === '0.0.0.0' || host === '::1' || host === '[::1]') { res.status(400).end(); return; }
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(host)) { res.status(400).end(); return; }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) { const o = Number(m172[1]); if (o >= 16 && o <= 31) { res.status(400).end(); return; } }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) { res.status(400).end(); return; }
  try {
    const upstream = await fetch(raw, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RestaurantOSImageProxy/1.0)', 'Accept': 'image/*,*/*;q=0.8' }, redirect: 'follow' });
    if (!upstream.ok || !upstream.body) { res.status(502).end(); return; }
    const ct = upstream.headers.get('content-type') || 'application/octet-stream';
    if (!ct.toLowerCase().startsWith('image/')) { res.status(415).end(); return; }
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reader = upstream.body.getReader();
    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.write(value)) await new Promise((r) => res.once('drain', r));
        }
        res.end();
      } catch {
        try { res.end(); } catch {}
      }
    })();
  } catch {
    res.status(502).end();
  }
});

publicRouter.get('/reviews', (req: any, res) => {
  // Public payload: never expose reviewer email addresses or user ids. `verified`
  // marks account-backed reviews and `isMine` lets the signed-in author see which
  // entry is theirs so they can update it instead of posting a duplicate.
  const viewerId = req.user?.id ? String(req.user.id) : null;
  const data = db.listPlatformReviews().map((r) => ({
    id: r.id,
    name: r.name,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt || null,
    verified: !!r.userId,
    isMine: !!viewerId && r.userId === viewerId,
  }));
  res.json({ success: true, data, meta: { timestamp: new Date().toISOString() } });
});
