/**
 * Restaurant Operations Router (Strict Tenant Isolation Enforced)
 * Menu, tables, POS orders, KDS status — all membership-scoped.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../../database/db';
import { CONFIG } from '../../config';
import { IDEMPOTENCY_KEY_MAX_LENGTH, computeTaxMinor, percentToBasisPoints, resolveCouponDiscount, resolveTaxRatePercent } from '../../lib/pricing';
import { AppError } from '../../errors';
import { buildAnnouncementMp3 } from '../../lib/voice';
import {
  AuthenticatedRequest,
  requireAuth,
  enforceTenantIsolation,
  enforceSubscriptionActive,
  requireRole,
  checkPlanLimits,
  checkPlanTier,
} from '../../middleware/auth';
import { RestaurantOrder, OrderItem, MenuItem, MenuCategory, OrderStatus, Tenant, InventoryItem } from '../../../types';
import { parseCustomerFields, generateOrderNumber, generateRecoveryToken, appendTimeline } from '../../lib/orders';
import { isPlacedOrderStale } from '../../lib/billing-state';
import { dayEndRouter } from './day-end.routes';

export const tenantRouter = Router();

/**
 * Tenant-profile fields that point at an *image* the owner uploads or picks from the
 * bundled library. Everything else ending in "Url" (zomatoUrl, googleMapsUrl,
 * instagramUrl, …) is a navigation/social link and must stay an absolute https URL.
 */
const IMAGE_PROFILE_FIELDS = new Set(['bannerUrl', 'logoUrl', 'instagramQrUrl', 'googleReviewQrUrl']);

/**
 * Owners paste three kinds of picture reference into the dashboard, and all have to work:
 *   - an absolute https:// URL (Zomato/CDN photo), with no credentials embedded in it
 *   - a root-relative path ("/restaurantos/menu/zb_cheese_mushroom.jpg") served straight
 *     from this app's public/ folder — this is what the preset library inserts
 *   - a data:image/…;base64,… payload — what "Upload File" produces via FileReader,
 *     capped so a pasted multi-megabyte photo cannot bloat the file-backed database
 * Rejected: http://, javascript:, text/html data URLs, protocol-relative ("//host/x.jpg")
 * and bare filenames, any of which would either blank the storefront image or be unsafe.
 */
const DATA_IMAGE_MAX_LENGTH = 5_500_000; // ~4MB of decoded image as base64 text

function assertImageRefAllowed(field: string, value: string): void {
  const ref = value.trim();
  if (/^data:image\//i.test(ref)) {
    if (ref.length > DATA_IMAGE_MAX_LENGTH) {
      throw new AppError(400, 'INVALID_PARAMETERS', `${field} upload is too large (max 4MB). Use a smaller file or link an https:// image.`);
    }
    return;
  }
  if (ref.startsWith('/')) {
    if (ref.startsWith('//') || ref.includes('\\')) {
      throw new AppError(400, 'INVALID_PARAMETERS', `${field} must be an https:// URL or an absolute path starting with a single "/".`);
    }
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(ref);
  } catch {
    throw new AppError(400, 'INVALID_PARAMETERS', `${field} must be an https:// URL or an absolute path starting with "/".`);
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
    throw new AppError(400, 'INVALID_PARAMETERS', `${field} must be an https:// URL without embedded credentials.`);
  }
}

tenantRouter.use(requireAuth);
tenantRouter.use(enforceTenantIsolation);

// Owner-only operational reset for this restaurant. Billing records and subscription are retained.
tenantRouter.delete('/data/operational', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant workspace not found.');
  if (req.body?.confirmation !== `CLEAR ${tenant.slug}`) {
    throw new AppError(400, 'INVALID_PARAMETERS', `Type CLEAR ${tenant.slug} exactly to confirm clearing this restaurant's operational data.`);
  }
  const types = Array.isArray(req.body?.types) ? req.body.types : null;
  let backupFile: string;
  try { backupFile = db.createManualBackup(); }
  catch { throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not create a backup. No data was changed.'); }
  db.deleteTenantOperationalData(tenant.id, types);
  const deletedLabels: string[] = [];
  if (!types || types.includes('orders')) deletedLabels.push('orders');
  if (!types || types.includes('menuItems')) deletedLabels.push('menu items');
  if (!types || types.includes('categories')) deletedLabels.push('categories');
  if (!types || types.includes('outlets')) deletedLabels.push('outlets');
  if (!types || types.includes('tables')) deletedLabels.push('tables');
  if (!types || types.includes('inventory')) deletedLabels.push('inventory');
  if (!types || types.includes('reviews')) deletedLabels.push('reviews');
  if (!types || types.includes('guestMessages')) deletedLabels.push('guest messages');
  if (!types || types.includes('staff')) deletedLabels.push('staff');
  db.logAudit({ tenantId: tenant.id, actor: req.user!.id, action: 'TENANT_OPERATIONAL_DATA_CLEARED', entityType: 'Tenant', entityId: tenant.id, details: `Owner cleared: ${deletedLabels.join(', ')}; backup=${backupFile}; billing history retained.` });
  if (!db.flushIfDirty()) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not persist the reset. Stop writes and restore from the backup.');
  res.json({ success: true, data: { cleared: true, tenantId: tenant.id, backupFile, deleted: types || ['outlets','tables','categories','menuItems','orders'], preserved: ['tenant profile', 'users and memberships', 'subscription', 'invoices'] } });
});

// --- Staff & tenant settings ---
const STAFF_ROLES = ['MANAGER', 'CASHIER', 'KITCHEN_STAFF', 'INVENTORY_MGR'] as const;

tenantRouter.get('/staff', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const memberships = Array.from(db.memberships.values()).filter((m) => m.tenantId === req.tenantId);
  const data = memberships.map((m) => {
    const user = db.findUserById(m.userId);
    if (!user) return null;
    const { passwordHash: _passwordHash, ...safeUser } = user;
    return { membershipId: m.id, role: m.role, user: safeUser };
  }).filter(Boolean);
  res.json({ success: true, data, meta: { count: data.length } });
});

tenantRouter.post('/staff', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const role = req.body?.role;
  if (phone.length > 32) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'phone must be at most 32 characters.');
  }
  const password = req.body?.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || fullName.length < 2 || fullName.length > 100) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'A valid email and fullName (2–100 characters) are required.');
  }
  if (!(STAFF_ROLES as readonly string[]).includes(role)) {
    throw new AppError(400, 'INVALID_PARAMETERS', `role must be one of: ${STAFF_ROLES.join(', ')}.`);
  }
  let user = db.findUserByEmail(email);
  if (!user && (typeof password !== 'string' || password.length < 12 || password.length > 128)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'For a new account, password must be 12–128 characters.');
  }
  if (user && db.getMembership(req.tenantId!, user.id)) {
    throw new AppError(409, 'DUPLICATE_RESOURCE', 'This user is already a member of this restaurant.');
  }
  const currentCount = Array.from(db.memberships.values()).filter((m) => m.tenantId === req.tenantId).length;
  checkPlanLimits(req.tenantId!, 'staff', currentCount + 1);
  if (!user) {
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    user = db.createUser({
      id: userId,
      email,
      fullName,
      phone,
      isPlatformAdmin: false,
      passwordHash: db.hashPassword(password as string),
    });
  }
  const membership = {
    id: `mem_${crypto.randomBytes(8).toString('hex')}`,
    tenantId: req.tenantId!,
    userId: user.id,
    role,
  };
  db.addMembership(membership);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'STAFF_MEMBER_ADDED', entityType: 'Membership', entityId: membership.id, details: `${user.email} assigned ${role}` });
  const { passwordHash: _passwordHash, ...safeUser } = user;
  res.status(201).json({ success: true, data: { membershipId: membership.id, role: membership.role, user: safeUser } });
});

tenantRouter.delete('/staff/:membershipId', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const membership = db.memberships.get(req.params.membershipId);
  if (!membership || membership.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', 'Staff membership not found in this restaurant.');
  }
  if (membership.role === 'OWNER') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Owner membership cannot be removed through staff management.');
  }
  db.removeMembership(membership.id);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'STAFF_MEMBER_REMOVED', entityType: 'Membership', entityId: membership.id, details: `Removed user ${membership.userId}` });
  res.json({ success: true, data: { membershipId: membership.id, removed: true } });
});

// --- Inventory (manual stock ledger, persisted per tenant) ---
// Stock is maintained by hand — a delivery count or a wastage correction is written here.
// The server does NOT auto-deplete ingredients when orders are fired at the POS, so the
// dashboard must describe this as manual tracking, never as an automatic depletion engine.

/** The tenant record carries the inventory array; older records simply have no such key. */
function getTenantInventory(tenant: Tenant): InventoryItem[] {
  const stored = (tenant as Tenant & { inventory?: InventoryItem[] }).inventory;
  return Array.isArray(stored) ? stored : [];
}

function setTenantInventory(tenant: Tenant, items: InventoryItem[]): void {
  (tenant as Tenant & { inventory?: InventoryItem[] }).inventory = items;
}

/**
 * Best-effort auto inventory tracking.
 * Deducts stock when an order is placed. Matching strategy (conservative):
 * - inventory item linkedMenuItemIds includes menu item id, OR
 * - inventory item name exactly matches menu item name/ingredient (case-insensitive).
 * Never throws; logs and skips ambiguous/missing matches.
 */
export function autoDeductInventoryForOrder(tenantId: string, orderItems: OrderItem[], actorUserId: string): void {
  try {
    const tenant = db.findTenantById(tenantId);
    if (!tenant) return;
    const inv = getTenantInventory(tenant);
    if (inv.length === 0) return;
    const byId = new Map(inv.map((i) => [i.id, { ...i }]));
    let changed = false;
    const deductions: string[] = [];

    for (const line of orderItems) {
      const menu = db.menuItems.get(line.menuItemId);
      const menuName = (line.itemName || menu?.name || '').trim().toLowerCase();
      const ingredients = (menu?.ingredients || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
      const qty = Number(line.quantity) || 0;
      if (!menuName || qty <= 0) continue;

      for (const item of byId.values()) {
        const linked = Array.isArray((item as any).linkedMenuItemIds) ? (item as any).linkedMenuItemIds as string[] : [];
        const invName = item.name.trim().toLowerCase();
        const explicit = linked.includes(line.menuItemId);
        const nameMatch = !!invName && (invName === menuName || ingredients.includes(invName));
        if (!explicit && !nameMatch) continue;
        // avoid double-deduct when same item matches twice
        const deductQty = qty; // 1 inventory unit per ordered unit (simple default)
        const before = Number(item.currentStock) || 0;
        const after = Math.round((before - deductQty) * 1000) / 1000;
        item.currentStock = after;
        (item as any).lastUpdated = new Date().toISOString();
        changed = true;
        deductions.push(`${item.name}: ${before} -> ${after} (${menuName} x${qty})`);
      }
    }

    if (!changed) return;
    setTenantInventory(tenant, Array.from(byId.values()));
    db.logAudit({
      tenantId,
      actor: actorUserId,
      action: 'INVENTORY_AUTO_DEDUCTED',
      entityType: 'InventoryItem',
      entityId: tenantId,
      details: deductions.slice(0, 20).join('; ').slice(0, 1000),
    });
  } catch (e) {
    console.error('[inventory] auto-deduct failed', e);
  }
}

tenantRouter.get('/inventory', (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const data = getTenantInventory(tenant);
  res.json({ success: true, data, meta: { count: data.length } });
});

tenantRouter.post('/inventory', requireRole(['OWNER', 'MANAGER', 'INVENTORY_MGR']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'General';
  const unit = typeof req.body?.unit === 'string' ? req.body.unit.trim() : 'units';
  const supplierName = typeof req.body?.supplierName === 'string' ? req.body.supplierName.trim() : '';
  const currentStock = req.body?.currentStock === undefined ? 0 : Number(req.body.currentStock);
  const reorderThreshold = req.body?.reorderThreshold === undefined ? 0 : Number(req.body.reorderThreshold);
  const costPerUnitMinor = req.body?.costPerUnitMinor === undefined ? 0 : Number(req.body.costPerUnitMinor);

  if (name.length < 2 || name.length > 120) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'name must be 2-120 characters.');
  }
  if (category.length > 60) throw new AppError(400, 'INVALID_PARAMETERS', 'category must be at most 60 characters.');
  if (!unit || unit.length > 16) throw new AppError(400, 'INVALID_PARAMETERS', 'unit is required (max 16 characters).');
  if (supplierName.length > 120) throw new AppError(400, 'INVALID_PARAMETERS', 'supplierName must be at most 120 characters.');
  if (!Number.isFinite(currentStock) || currentStock < 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'currentStock must be a number greater than or equal to 0.');
  }
  if (!Number.isFinite(reorderThreshold) || reorderThreshold < 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'reorderThreshold must be a number greater than or equal to 0.');
  }
  if (!Number.isSafeInteger(costPerUnitMinor) || costPerUnitMinor < 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'costPerUnitMinor must be a non-negative integer (minor units).');
  }

  const item: InventoryItem = {
    id: `inv_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: req.tenantId!,
    name,
    category: category || 'General',
    currentStock: Math.round(currentStock * 1000) / 1000,
    unit,
    reorderThreshold: Math.round(reorderThreshold * 1000) / 1000,
    costPerUnitMinor,
    supplierName,
    lastUpdated: new Date().toISOString(),
  };
  setTenantInventory(tenant, [...getTenantInventory(tenant), item]);
  db.saveTenant(tenant);
  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'INVENTORY_ITEM_CREATED',
    entityType: 'InventoryItem',
    entityId: item.id,
    details: `${item.name} @ ${item.currentStock} ${item.unit} (reorder at ${item.reorderThreshold})`,
  });
  res.status(201).json({ success: true, data: item });
});


/**
 * Probe a dish-photo link so the owner finds out BEFORE publishing that the image
 * cannot be loaded. A soft check — it never blocks the save, it only reports.
 * GET /tenant/menu/image-check?url=https://...
 */
tenantRouter.get('/menu/image-check', requireRole(['OWNER', 'MANAGER']), async (req: AuthenticatedRequest, res) => {
  const raw = String(req.query.url || '').trim();
  if (!raw) throw new AppError(400, 'INVALID_PARAMETERS', 'An image URL is required.');
  assertImageRefAllowed('url', raw);

  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new AppError(400, 'INVALID_PARAMETERS', 'That is not a valid link.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Only http and https image links are supported.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const upstream = await fetch(raw, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RestaurantOSImageCheck/1.0)', 'Accept': 'image/*,*/*;q=0.8' },
    });
    const contentType = upstream.headers.get('content-type') || '';
    // Never buffer the whole file — we only care whether it is an image.
    try { await upstream.body?.cancel(); } catch { /* ignore */ }
    const isImage = contentType.toLowerCase().startsWith('image/');
    const ok = upstream.ok && isImage;
    res.json({
      success: true,
      data: {
        reachable: upstream.ok,
        isImage,
        ok,
        status: upstream.status,
        contentType: contentType || null,
        message: ok
          ? 'Image link works.'
          : upstream.ok
            ? 'That link does not return an image file.'
            : `The host answered with HTTP ${upstream.status}.`,
      },
    });
  } catch (err: any) {
    res.json({
      success: true,
      data: {
        reachable: false,
        isImage: false,
        ok: false,
        status: null,
        contentType: null,
        message: err?.name === 'AbortError'
          ? 'The host took too long to answer — the link may still work for guests.'
          : 'The link could not be reached from the server.',
      },
    });
  } finally {
    clearTimeout(timer);
  }
});

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/inventory/:itemId', requireRole(['OWNER', 'MANAGER', 'INVENTORY_MGR']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const items = getTenantInventory(tenant);
  const item = items.find((i) => i.id === req.params.itemId);
  if (!item) {
    throw new AppError(404, 'NOT_FOUND', 'Inventory item not found in this restaurant.');
  }
  const currentStock = Number(req.body?.currentStock);
  if (!Number.isFinite(currentStock) || currentStock < 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'currentStock must be a number greater than or equal to 0.');
  }
  const previous = item.currentStock;
  item.currentStock = Math.round(currentStock * 1000) / 1000;
  item.lastUpdated = new Date().toISOString();
  setTenantInventory(tenant, items);
  db.saveTenant(tenant);
  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'INVENTORY_STOCK_ADJUSTED',
    entityType: 'InventoryItem',
    entityId: item.id,
    details: `${item.name}: ${previous} → ${item.currentStock} ${item.unit}`,
  });
  res.json({ success: true, data: item });
});

tenantRouter.get('/settings/tax', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  res.json({ success: true, data: { taxRatePercent: tenant.taxRatePercent ?? CONFIG.restaurantTaxRatePercent, usesTenantOverride: tenant.taxRatePercent !== undefined && tenant.taxRatePercent !== null } });
});

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/settings/tax', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const rate = req.body?.taxRatePercent;
  if (rate === null) {
    delete tenant.taxRatePercent;
  } else {
    try {
      if (typeof rate !== 'number') throw new Error('taxRatePercent must be a number or null.');
      percentToBasisPoints(rate, 'taxRatePercent');
      tenant.taxRatePercent = rate;
    } catch (e) {
      throw new AppError(400, 'INVALID_PARAMETERS', (e as Error).message);
    }
  }
  db.saveTenant(tenant);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'TENANT_TAX_RATE_UPDATED', entityType: 'Tenant', entityId: tenant.id, details: tenant.taxRatePercent === undefined ? 'Tenant tax override cleared' : `Tax rate set to ${tenant.taxRatePercent}%` });
  res.json({ success: true, data: { taxRatePercent: tenant.taxRatePercent ?? CONFIG.restaurantTaxRatePercent, usesTenantOverride: tenant.taxRatePercent !== undefined } });
});

// --- Coupon Codes (owner-managed promo codes for guest QR orders & POS) ---
tenantRouter.get('/coupons', (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  res.json({ success: true, data: tenant.coupons || [] });
});

tenantRouter.post('/coupons', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');

  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  const percentOff = req.body?.percentOff;
  if (!code || !/^[A-Z0-9_-]{2,24}$/.test(code)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'code must be 2-24 characters (letters, numbers, _ or -).');
  }
  if (!Number.isInteger(percentOff) || percentOff < 1 || percentOff > 100) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'percentOff must be an integer between 1 and 100.');
  }
  const expiresAt = req.body?.expiresAt;
  if (expiresAt !== undefined && expiresAt !== null) {
    if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'expiresAt must be an ISO date string.');
    }
  }

  const coupons = tenant.coupons || [];
  if (coupons.some((c) => c.code.toUpperCase() === code)) {
    throw new AppError(409, 'COUPON_EXISTS', `Coupon '${code}' already exists.`);
  }
  const coupon = { code, percentOff, active: true, ...(expiresAt ? { expiresAt } : {}) };
  tenant.coupons = [...coupons, coupon];
  db.saveTenant(tenant);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'COUPON_CREATED', entityType: 'TenantCoupon', entityId: code, details: `${code} => ${percentOff}% off` });
  res.status(201).json({ success: true, data: coupon });
});

tenantRouter.delete('/coupons/:code', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const code = String(req.params.code || '').toUpperCase();
  const coupons = tenant.coupons || [];
  const next = coupons.filter((c) => c.code.toUpperCase() !== code);
  if (next.length === coupons.length) throw new AppError(404, 'NOT_FOUND', `Coupon '${code}' not found.`);
  tenant.coupons = next;
  db.saveTenant(tenant);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'COUPON_DELETED', entityType: 'TenantCoupon', entityId: code, details: code });
  res.json({ success: true, data: { code, deleted: true } });
});

const VALID_TRANSITIONS: Record<string, OrderStatus[]> = {
  PLACED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

// --- Dining Tables ---
tenantRouter.get('/tables', (req: AuthenticatedRequest, res) => {
  const tables = db.getTenantTables(req.tenantId!);
  res.json({ success: true, data: tables });
});

tenantRouter.post('/tables', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const tableNumber = typeof req.body?.tableNumber === 'string' ? req.body.tableNumber.trim() : '';
  const seatingCapacity = req.body?.seatingCapacity;
  const section = typeof req.body?.section === 'string' ? req.body.section.trim() : 'Main';
  if (!tableNumber || tableNumber.length > 16) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'tableNumber is required (max 16 characters).');
  }
  if (!Number.isInteger(seatingCapacity) || seatingCapacity < 1 || seatingCapacity > 50) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'seatingCapacity must be an integer between 1 and 50.');
  }
  const existing = db.getTenantTables(req.tenantId!);
  if (existing.some((t) => t.tableNumber.toUpperCase() === tableNumber.toUpperCase())) {
    throw new AppError(409, 'TABLE_EXISTS', `Table '${tableNumber}' already exists.`);
  }
  // Outlet assignment: validate the requested outlet belongs to this tenant; default to first outlet.
  const tenantOutlets = db.getTenantOutlets(req.tenantId!);
  const requestedOutletId = typeof req.body?.outletId === 'string' ? req.body.outletId.trim() : '';
  const outlet = requestedOutletId
    ? tenantOutlets.find((o) => o.id === requestedOutletId)
    : tenantOutlets[0];
  if (requestedOutletId && !outlet) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'outletId does not belong to this restaurant.');
  }
  const table = db.saveTable({
    id: `tbl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    tenantId: req.tenantId!,
    outletId: outlet?.id || `out_${req.tenantId!}`,
    tableNumber,
    seatingCapacity,
    section: section || 'Main',
    status: 'AVAILABLE',
  });
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'TABLE_CREATED', entityType: 'RestaurantTable', entityId: table.id, details: `Created table ${tableNumber} (${seatingCapacity} seats, ${section})` });
  res.status(201).json({ success: true, data: table });
});

tenantRouter.delete('/tables/:id', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const table = db.tables.get(req.params.id);
  if (!table || table.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', 'Table not found in this restaurant.');
  }
  db.removeTable(table.id);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'TABLE_DELETED', entityType: 'RestaurantTable', entityId: table.id, details: `Removed table ${table.tableNumber}` });
  res.json({ success: true, data: { id: table.id, removed: true } });
});

// --- Outlets (locations) — plan-limited, owner-managed ---
tenantRouter.get('/outlets', (req: AuthenticatedRequest, res) => {
  const outlets = db.getTenantOutlets(req.tenantId!);
  res.json({ success: true, data: outlets });
});

tenantRouter.post('/outlets', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  if (!name || name.length > 80) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'name is required (max 80 characters).');
  }
  const current = db.getTenantOutlets(req.tenantId!);
  checkPlanLimits(req.tenantId!, 'outlets', current.length + 1);

  const code = `OUT-${String(current.length + 1).padStart(2, '0')}`;
  const outlet = db.saveOutlet({
    id: `out_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: req.tenantId!,
    name,
    code,
    address,
    phone,
    isActive: true,
  });
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'OUTLET_CREATED', entityType: 'Outlet', entityId: outlet.id, details: `Created outlet ${name} (${code})` });
  res.status(201).json({ success: true, data: outlet });
});

tenantRouter.delete('/outlets/:id', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const outlet = db.outlets.get(req.params.id);
  if (!outlet || outlet.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', 'Outlet not found in this restaurant.');
  }
  const current = db.getTenantOutlets(req.tenantId!);
  if (current.length <= 1) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'A restaurant must keep at least one outlet.');
  }
  db.removeOutlet(outlet.id);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'OUTLET_DELETED', entityType: 'Outlet', entityId: outlet.id, details: `Removed outlet ${outlet.name}` });
  res.json({ success: true, data: { id: outlet.id, removed: true } });
});

tenantRouter.patch('/outlets/:id', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const outlet = db.outlets.get(req.params.id);
  if (!outlet || outlet.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', 'Outlet not found in this restaurant.');
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : outlet.name;
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : outlet.address;
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : outlet.phone;
  if (!name || name.length > 80) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'name is required (max 80 characters).');
  }
  const updated = db.saveOutlet({ ...outlet, name, address, phone });
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'OUTLET_UPDATED', entityType: 'Outlet', entityId: updated.id, details: `Updated outlet ${name}` });
  res.json({ success: true, data: updated });
});

// --- Customer-facing storefront profile (branding/customization) ---
tenantRouter.get('/profile', (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  res.json({ success: true, data: tenant });
});

const PROFILE_FIELDS = [
  'name', 'tagline', 'bannerUrl', 'logoUrl', 'brandColor', 'announcement', 'announcementActive',
  'story', 'openingHours', 'wifiSsid', 'wifiPassword', 'instagram', 'instagramUrl', 'instagramQrUrl',
  'googleReviewUrl', 'googleReviewQrUrl', 'googleMapsUrl', 'zomatoUrl', 'swiggyUrl', 'contactEmail',
  'themeStyle', 'address', 'phone', 'taxGstin', 'currency', 'promotions',
] as const;

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/profile', requireRole(['OWNER']), (req: AuthenticatedRequest, res) => {
  const tenant = db.findTenantById(req.tenantId!);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found.');
  const body = req.body || {};
  const allowedThemes = ['emerald', 'amber', 'rose', 'indigo', 'slate', 'violet'];
  const changed: string[] = [];
  for (const field of PROFILE_FIELDS) {
    if (!(field in body)) continue;
    let value = body[field];
    if (value === null) {
      (tenant as any)[field] = undefined;
      changed.push(field);
      continue;
    }
    if (Array.isArray(value) && field === 'promotions') {
      (tenant as any)[field] = value;
      changed.push(field);
      continue;
    }
    if (typeof value === 'string') {
      value = value.trim();
      if ((field.endsWith('Url') || field === 'googleMapsUrl') && value) {
        // Image fields also accept a root-relative path into public/ (that's what the
        // image picker inserts); navigation and social links must be absolute https.
        if (IMAGE_PROFILE_FIELDS.has(field)) {
          assertImageRefAllowed(field, value);
        } else if (!/^https:\/\//i.test(value)) {
          throw new AppError(400, 'INVALID_PARAMETERS', `${field} must be an https:// URL.`);
        }
      }
      if (field === 'themeStyle' && value && !allowedThemes.includes(value)) {
        throw new AppError(400, 'INVALID_PARAMETERS', `themeStyle must be one of: ${allowedThemes.join(', ')}.`);
      }
      if (field === 'name' && value && value.length > 120) {
        throw new AppError(400, 'INVALID_PARAMETERS', `name is too long (max 120 characters).`);
      }
      // Image fields (bannerUrl/logoUrl) have their own 4MB limit via assertImageRefAllowed;
      // other text fields are capped at 4000 chars.
      if (!IMAGE_PROFILE_FIELDS.has(field) && value.length > 4000) {
        throw new AppError(400, 'INVALID_PARAMETERS', `${field} is too long (max 4000 characters).`);
      }
    }
    if (typeof value === 'boolean' && field === 'announcementActive') {
      (tenant as any)[field] = value;
      changed.push(field);
      continue;
    }
    (tenant as any)[field] = value;
    changed.push(field);
  }
  if (changed.length === 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'No valid profile fields supplied.');
  }
  db.saveTenant(tenant);
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'TENANT_PROFILE_UPDATED', entityType: 'Tenant', entityId: tenant.id, details: `Updated storefront fields: ${changed.join(', ')}` });
  res.json({ success: true, data: tenant });
});

// --- Guest messages (contact form inbox) ---
tenantRouter.get('/guest-messages', (req: AuthenticatedRequest, res) => {
  const messages = db.findGuestMessagesForTenant(req.tenantId!);
  res.json({ success: true, data: messages });
});

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/guest-messages/:id/status', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const status = String(req.body?.status || '').toLowerCase();
  if (status !== 'open' && status !== 'done') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'status must be "open" or "done".');
  }
  const updated = db.setGuestMessageStatus(req.tenantId!, String(req.params?.id || ''), status as 'open' | 'done');
  if (!updated) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Guest message not found.');
  db.logAudit({ tenantId: req.tenantId!, actor: req.user!.id, action: 'GUEST_MESSAGE_STATUS', entityType: 'GuestMessage', entityId: String(req.params?.id), details: `Marked ${status}` });
  res.json({ success: true, data: { id: String(req.params?.id), status } });
});

// --- Menu Management ---
tenantRouter.get('/menu', (req: AuthenticatedRequest, res) => {
  const categories = db.getTenantMenuCategories(req.tenantId!);
  const items = db.getTenantMenuItems(req.tenantId!);
  res.json({ success: true, data: { categories, items } });
});

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch(
  '/menu/categories/:id',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { name } = req.body || {};
    if (name !== undefined && (!name || String(name).trim().length < 1)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const updated = db.updateCategory(req.tenantId!, id, { name: name !== undefined ? String(name).trim() : undefined });
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Category not found.');
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_UPDATED',
      entityType: 'MenuCategory',
      entityId: id,
      details: updated.name,
    });
    res.json({ success: true, data: updated });
  }
);

tenantRouter.delete(
  '/menu/categories/:id',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const ok = db.deleteCategory(req.tenantId!, id);
    if (!ok) throw new AppError(404, 'NOT_FOUND', 'Category not found.');
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_DELETED',
      entityType: 'MenuCategory',
      entityId: id,
      details: 'deleted (with its dishes)',
    });
    res.json({ success: true, data: { deleted: true } });
  }
);

tenantRouter.post(
  '/menu/items',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { categoryId, name, description, priceMinor, dietaryType, imageUrl, tags, ingredients, allergens, portionSize, isPopular, isRecommended, optionGroups } = req.body;
    if (!categoryId || !name || priceMinor === undefined) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'categoryId, name, and priceMinor are required.');
    }
    const price = Number(priceMinor);
    if (!Number.isSafeInteger(price) || price < 0) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'priceMinor must be a non-negative integer (paise).');
    }
    const cats = db.getTenantMenuCategories(req.tenantId!);
    if (!cats.some((c) => c.id === categoryId)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category does not belong to this tenant.');
    }
    if (dietaryType !== undefined && !['VEG', 'NON_VEG', 'VEGAN'].includes(dietaryType)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'dietaryType must be VEG, NON_VEG, or VEGAN.');
    }
    if (imageUrl !== undefined && imageUrl !== null && imageUrl !== '') {
      assertImageRefAllowed('imageUrl', imageUrl);
    }
    if (tags !== undefined && (!Array.isArray(tags) || tags.length > 20 || tags.some((tag: unknown) => typeof tag !== 'string' || tag.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'tags must be an array of up to 20 strings, each at most 40 characters.');
    }
    if (ingredients !== undefined && (!Array.isArray(ingredients) || ingredients.length > 40 || ingredients.some((x: unknown) => typeof x !== 'string' || x.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'ingredients must be an array of up to 40 strings.');
    }
    if (allergens !== undefined && (!Array.isArray(allergens) || allergens.length > 40 || allergens.some((x: unknown) => typeof x !== 'string' || x.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'allergens must be an array of up to 40 strings.');
    }
    if (portionSize !== undefined && typeof portionSize !== 'string') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'portionSize must be a string.');
    }
    if (isPopular !== undefined && typeof isPopular !== 'boolean') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'isPopular must be a boolean.');
    }
    if (isRecommended !== undefined && typeof isRecommended !== 'boolean') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'isRecommended must be a boolean.');
    }
    if (optionGroups !== undefined && !Array.isArray(optionGroups)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'optionGroups must be an array.');
    }
    const item: MenuItem = {
      id: `mi_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      categoryId,
      name: String(name).trim(),
      description: description ? String(description) : '',
      priceMinor: Math.round(price),
      dietaryType: dietaryType || 'VEG',
      isAvailable: true,
      imageUrl,
      tags: Array.isArray(tags) ? tags : undefined,
      ingredients: Array.isArray(ingredients) ? ingredients : undefined,
      allergens: Array.isArray(allergens) ? allergens : undefined,
      portionSize: typeof portionSize === 'string' ? portionSize : undefined,
      isPopular: typeof isPopular === 'boolean' ? isPopular : undefined,
      isRecommended: typeof isRecommended === 'boolean' ? isRecommended : undefined,
      optionGroups: Array.isArray(optionGroups) ? optionGroups : undefined,
    };
    db.saveMenuItem(item);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_ITEM_CREATED',
      entityType: 'MenuItem',
      entityId: item.id,
      details: `${item.name} @ ${item.priceMinor}`,
    });
    res.status(201).json({ success: true, data: item });
  }
);

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch(
  '/menu/items/:id',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const item = db.menuItems.get(req.params.id);
    if (!item || item.tenantId !== req.tenantId) {
      throw new AppError(404, 'NOT_FOUND', `Menu item not found in this tenant.`);
    }
    const { name, description, priceMinor, dietaryType, imageUrl, tags, categoryId, isAvailable, ingredients, allergens, portionSize, isPopular, isRecommended, optionGroups } = req.body;

    // Validate everything BEFORE mutating the live in-memory record, so a rejected
    // request cannot leave partial changes that a later flush would persist.
    let newPrice: number | undefined;
    if (priceMinor !== undefined) {
      const price = Number(priceMinor);
      if (!Number.isSafeInteger(price) || price < 0) {
        throw new AppError(400, 'INVALID_PARAMETERS', 'priceMinor must be a non-negative integer (paise).');
      }
      newPrice = Math.round(price);
    }
    if (categoryId !== undefined) {
      const cats = db.getTenantMenuCategories(req.tenantId!);
      if (!cats.some((c) => c.id === categoryId)) {
        throw new AppError(400, 'INVALID_PARAMETERS', 'Category does not belong to this tenant.');
      }
    }
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 120)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'name must be 1–120 characters.');
    }
    if (dietaryType !== undefined && !['VEG', 'NON_VEG', 'VEGAN'].includes(dietaryType)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'dietaryType must be VEG, NON_VEG, or VEGAN.');
    }
    if (imageUrl !== undefined && imageUrl !== null && imageUrl !== '') {
      assertImageRefAllowed('imageUrl', imageUrl);
    }
    if (tags !== undefined && (!Array.isArray(tags) || tags.length > 20 || tags.some((tag: unknown) => typeof tag !== 'string' || tag.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'tags must be an array of up to 20 strings, each at most 40 characters.');
    }
    if (ingredients !== undefined && (!Array.isArray(ingredients) || ingredients.length > 40 || ingredients.some((x: unknown) => typeof x !== 'string' || x.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'ingredients must be an array of up to 40 strings.');
    }
    if (allergens !== undefined && (!Array.isArray(allergens) || allergens.length > 40 || allergens.some((x: unknown) => typeof x !== 'string' || x.trim().length > 40))) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'allergens must be an array of up to 40 strings.');
    }
    if (portionSize !== undefined && typeof portionSize !== 'string') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'portionSize must be a string.');
    }
    if (isPopular !== undefined && typeof isPopular !== 'boolean') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'isPopular must be a boolean.');
    }
    if (isRecommended !== undefined && typeof isRecommended !== 'boolean') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'isRecommended must be a boolean.');
    }
    if (optionGroups !== undefined && !Array.isArray(optionGroups)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'optionGroups must be an array.');
    }
    if (isAvailable !== undefined && typeof isAvailable !== 'boolean') {
      throw new AppError(400, 'INVALID_PARAMETERS', 'isAvailable must be a boolean.');
    }

    if (name !== undefined) item.name = String(name).trim();
    if (description !== undefined) item.description = String(description);
    if (newPrice !== undefined) item.priceMinor = newPrice;
    if (dietaryType !== undefined) item.dietaryType = dietaryType;
    if (imageUrl !== undefined) item.imageUrl = imageUrl;
    if (tags !== undefined) item.tags = tags;
    if (ingredients !== undefined) item.ingredients = ingredients;
    if (allergens !== undefined) item.allergens = allergens;
    if (portionSize !== undefined) item.portionSize = portionSize;
    if (isPopular !== undefined) item.isPopular = isPopular;
    if (isRecommended !== undefined) item.isRecommended = isRecommended;
    if (optionGroups !== undefined) item.optionGroups = optionGroups;
    if (categoryId !== undefined) item.categoryId = categoryId;
    if (isAvailable !== undefined) item.isAvailable = isAvailable;
    db.saveMenuItem(item);
    res.json({ success: true, data: item });
  }
);

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/menu/items/:id/availability', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const item = db.menuItems.get(req.params.id);
  if (!item || item.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Menu item not found in this tenant.`);
  }
  if (typeof req.body?.isAvailable !== 'boolean') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'isAvailable must be a boolean.');
  }
  item.isAvailable = req.body.isAvailable;
  db.saveMenuItem(item);
  res.json({ success: true, data: item });
});

tenantRouter.delete(
  '/menu/items/:id',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const item = db.menuItems.get(req.params.id);
    if (!item || item.tenantId !== req.tenantId) {
      throw new AppError(404, 'NOT_FOUND', `Menu item not found in this tenant.`);
    }
    db.menuItems.delete(item.id);
    db.flushIfDirty();
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_ITEM_DELETED',
      entityType: 'MenuItem',
      entityId: item.id,
      details: item.name,
    });
    res.json({ success: true, data: { id: item.id, deleted: true } });
  }
);

// --- Orders, POS & KDS ---
tenantRouter.get('/orders', (req: AuthenticatedRequest, res) => {
  const orders = db.getTenantOrders(req.tenantId!);
  const statusFilter = req.query.status as string | undefined;
  const data = statusFilter ? orders.filter((o) => o.status === statusFilter) : orders;
  res.json({ success: true, data });
});

tenantRouter.post('/orders', requireRole(['OWNER', 'MANAGER', 'CASHIER']), enforceSubscriptionActive, (req: AuthenticatedRequest, res) => {
  const { orderType, tableId, items, notes } = req.body;

  if (orderType !== undefined && !['DINE_IN', 'TAKEAWAY', 'DELIVERY'].includes(orderType)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'orderType must be DINE_IN, TAKEAWAY, or DELIVERY.');
  }
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 500)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'notes must be a string of at most 500 characters.');
  }
  if (!items || !Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Order must contain at least one line item.');
  }
  const customer = parseCustomerFields(req.body);
  if (customer.error) throw new AppError(400, 'INVALID_PARAMETERS', customer.error);

  // Idempotency key: optional string, 1..IDEMPOTENCY_KEY_MAX_LENGTH chars. Overlong keys are
  // REJECTED (never truncated), so two different keys can never collide silently.
  const rawKey = req.body.idempotencyKey;
  let idempotencyKey: string | undefined;
  if (rawKey !== undefined && rawKey !== null) {
    if (typeof rawKey !== 'string' || rawKey.length < 1 || rawKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
      throw new AppError(
        400,
        'INVALID_PARAMETERS',
        `idempotencyKey must be a string of 1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters.`
      );
    }
    idempotencyKey = rawKey;
  }

  // Fingerprint of what the client actually asked for. Client-sent prices/totals are not part of it
  // (they are ignored by the server anyway).
  const requestedCouponCode = typeof req.body.couponCode === 'string' ? req.body.couponCode.trim() : '';
  const fingerprint = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        orderType: orderType || 'DINE_IN',
        tableId: tableId || null,
        notes: notes ? String(notes).slice(0, 500) : '',
        couponCode: requestedCouponCode.toUpperCase(),
        customerName: customer.customerName || '',
        customerPhone: customer.customerPhone || '',
        items: items.map((it: any) => ({
          m: it?.menuItemId,
          q: Number(it?.quantity),
          n: it?.notes ? String(it.notes).slice(0, 500) : '',
        })),
      })
    )
    .digest('hex');

  // Idempotency (scoped per tenant): identical retry -> original order; same key + different payload -> 409
  if (idempotencyKey) {
    const existing = db.findOrderByIdempotencyKey(req.tenantId!, idempotencyKey);
    if (existing) {
      if (existing.idempotencyFingerprint && existing.idempotencyFingerprint !== fingerprint) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'This idempotencyKey was already used with a different order payload.'
        );
      }
      return res.status(200).json({ success: true, data: existing, meta: { idempotent: true } });
    }
  }

  const tenantTables = db.getTenantTables(req.tenantId!);
  const targetTable = tableId ? tenantTables.find((t) => t.id === tableId) : undefined;
  if (tableId && !targetTable) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Table does not belong to this tenant.');
  }

  const outlets = db.getTenantOutlets(req.tenantId!);
  const outletId = outlets[0]?.id || `out_default_${req.tenantId}`;

  let subtotalMinor = 0;
  const orderItems: OrderItem[] = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || typeof it !== 'object') {
      throw new AppError(400, 'INVALID_PARAMETERS', `Invalid line item at index ${i}.`);
    }
    const qty = Number(it.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new AppError(400, 'INVALID_PARAMETERS', `Invalid quantity for item index ${i}.`);
    }
    const menuItem = db.menuItems.get(it.menuItemId);
    if (!menuItem || menuItem.tenantId !== req.tenantId) {
      throw new AppError(
        400,
        'INVALID_PARAMETERS',
        `Menu item '${it.menuItemId}' does not belong to this restaurant.`
      );
    }
    if (!menuItem.isAvailable) {
      throw new AppError(400, 'INVALID_PARAMETERS', `Menu item '${menuItem.name}' is currently unavailable.`);
    }
    // Server-authoritative price — ignore client unit price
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
      notes: it.notes ? String(it.notes).slice(0, 500) : undefined,
      kdsStatus: 'QUEUED',
    });
  }

  // Tax is computed ONLY on the server, in integer minor units. A tenant-specific rate (if set)
  // must be valid; otherwise the configured default applies. An invalid stored rate is a server
  // configuration error, not something to silently paper over.
  let taxRatePercent: number;
  try {
    taxRatePercent = resolveTaxRatePercent(
      db.findTenantById(req.tenantId!)?.taxRatePercent,
      CONFIG.restaurantTaxRatePercent
    );
  } catch (e) {
    throw new AppError(500, 'TENANT_TAX_CONFIG_INVALID', (e as Error).message);
  }

  // Coupon (optional): validated server-side against the tenant's own codes. Discount applies to
  // the subtotal before tax. An explicitly-supplied-but-invalid code is rejected, never silently ignored.
  const tenantForCoupon = db.findTenantById(req.tenantId!);
  let couponCode: string | undefined;
  let discountMinor = 0;
  if (requestedCouponCode) {
    const coupon = resolveCouponDiscount(tenantForCoupon?.coupons, requestedCouponCode, subtotalMinor);
    if (!coupon) {
      throw new AppError(400, 'INVALID_COUPON', `Coupon '${requestedCouponCode}' is invalid, expired, or inactive.`);
    }
    couponCode = coupon.code;
    discountMinor = coupon.discountMinor;
  }

  const taxableMinor = Math.max(subtotalMinor - discountMinor, 0);
  const taxMinor = computeTaxMinor(taxableMinor, taxRatePercent);
  const totalMinor = taxableMinor + taxMinor;
  const orderNumber = generateOrderNumber(req.tenantId!);
  const nowIso = new Date().toISOString();

  const order: RestaurantOrder = {
    id: `ord_${crypto.randomBytes(8).toString('hex')}`,
    tenantId: req.tenantId!,
    outletId,
    orderNumber,
    orderType: orderType || 'DINE_IN',
    source: 'POS',
    tableId: targetTable?.id,
    tableNumber: targetTable?.tableNumber,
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
    timeline: [{ at: nowIso, event: 'PLACED', actor: req.user!.id, detail: 'Order taken at POS' }],
    elapsedMinutes: 0,
  };
  if (customer.customerName) order.customerName = customer.customerName;
  if (customer.customerPhone) order.customerPhone = customer.customerPhone;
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

  // Auto inventory tracking (best-effort): deduct linked/matching inventory on order placement.
  autoDeductInventoryForOrder(req.tenantId!, orderItems, req.user!.id);

  if (targetTable) {
    targetTable.status = 'OCCUPIED';
    targetTable.activeOrderId = order.id;
    db.saveTable(targetTable);
  }

  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'ORDER_PLACED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} total=${order.totalMinor} type=${order.orderType}`,
  });

  res.status(201).json({ success: true, data: order });
});

tenantRouter.post(
  '/menu/categories',
  requireRole(['OWNER', 'MANAGER']),
  (req: AuthenticatedRequest, res) => {
    const { name, sortOrder } = req.body;
    if (!name || String(name).trim().length < 1) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'Category name is required.');
    }
    const cat: MenuCategory = {
      id: `cat_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: req.tenantId!,
      name: String(name).trim(),
      sortOrder: typeof sortOrder === 'number' ? sortOrder : db.getTenantMenuCategories(req.tenantId!).length + 1,
      isActive: true,
    };
    db.saveCategory(cat);
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'MENU_CATEGORY_CREATED',
      entityType: 'MenuCategory',
      entityId: cat.id,
      details: cat.name,
    });
    res.status(201).json({ success: true, data: cat });
  }
);

tenantRouter.patch('/orders/:id/status', (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const { status } = req.body as { status: OrderStatus };

  const order = db.orders.get(id);
  if (!order || order.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Order '${id}' not found in this tenant.`);
  }

  // --- Auto-cancel: if order is PLACED and older than 2 hours, force CANCEL ---
  if (order.status === 'PLACED' && isPlacedOrderStale(order)) {
    // Auto-cancel the order
    const prev = order.status;
    order.status = 'CANCELLED';
    order.updatedAt = new Date().toISOString();
    order.cancelledAt = order.updatedAt;
    if (req.body.reason) order.cancellationReason = req.body.reason.slice(0, 300);
    appendTimeline(order, 'STATUS', { from: prev, to: 'CANCELLED', actor: req.user!.id, detail: 'Auto-cancel after 2-hour unconfirmed period' });
    // Do NOT change kdsStatus — order is being cancelled, not prepared
    db.saveOrder(order);
    // Release table if dine-in
    if (order.tableId) {
      const table = db.tables.get(order.tableId);
      if (table && table.tenantId === req.tenantId && table.activeOrderId === order.id) {
        table.status = 'AVAILABLE';
        table.activeOrderId = undefined;
        db.saveTable(table);
      }
    }
    db.logAudit({
      tenantId: req.tenantId!,
      actor: req.user!.id,
      action: 'ORDER_STATUS_CHANGED',
      entityType: 'RestaurantOrder',
      entityId: order.id,
      details: `${order.orderNumber} → CANCELLED (auto-after 2h)`,
    });
    return res.json({ success: true, data: order, meta: { auto_cancelled: true } });
  }
  // -----------------------------------------------------------

  const allowed = VALID_TRANSITIONS[order.status] || [];
  if (!status || !allowed.includes(status)) {
    throw new AppError(
      400,
      'INVALID_PARAMETERS',
      `Invalid status transition from '${order.status}' to '${status}'. Allowed: ${allowed.join(', ') || 'none'}.`
    );
  }

  const prev = order.status;
  order.status = status;
  order.updatedAt = new Date().toISOString();
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  appendTimeline(order, 'STATUS', { from: prev, to: status, actor: req.user!.id, detail: reason || undefined });
  if (status === 'COMPLETED') order.completedAt = order.updatedAt;
  if (status === 'CANCELLED') {
    order.cancelledAt = order.updatedAt;
    if (reason) order.cancellationReason = reason;
  }
  // Mirror KDS line status for kitchen board
  if (status === 'PREPARING') {
    order.items = order.items.map((i) => ({ ...i, kdsStatus: i.kdsStatus === 'QUEUED' ? 'PREPARING' : i.kdsStatus }));
  } else if (status === 'READY') {
    order.items = order.items.map((i) => ({ ...i, kdsStatus: 'READY' }));
  }
  db.saveOrder(order);

  // A cancelled or status-completed dine-in order must not leave the table stuck as OCCUPIED.
  if ((status === 'CANCELLED' || status === 'COMPLETED') && order.tableId) {
    const table = db.tables.get(order.tableId);
    if (table && table.tenantId === req.tenantId && table.activeOrderId === order.id) {
      table.status = 'AVAILABLE';
      table.activeOrderId = undefined;
      db.saveTable(table);
    }
  }

  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'ORDER_STATUS_CHANGED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} → ${status}`,
  });

  res.json({ success: true, data: order });
});

tenantRouter.post('/orders/:id/settle', requireRole(['OWNER', 'MANAGER', 'CASHIER']), (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  const { paymentMethod } = req.body;
  // paymentConfirmed:false clears the order from the active screen WITHOUT claiming the
  // money arrived — it lands in PENDING_CONFIRMATION for the POS confirmation panel.
  const paymentConfirmed = req.body?.paymentConfirmed !== false;

  const order = db.orders.get(id);
  if (!order || order.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Order '${id}' not found in this tenant.`);
  }
  if (order.paymentStatus === 'PAID') {
    return res.json({ success: true, data: order, meta: { idempotent: true } });
  }
  if (!paymentConfirmed && order.paymentStatus === 'PENDING_CONFIRMATION') {
    return res.json({ success: true, data: order, meta: { idempotent: true } });
  }
  if (order.status === 'CANCELLED') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Cannot settle a cancelled order.');
  }

  const prevStatus = order.status;
  order.status = order.status === 'PLACED' || order.status === 'PREPARING' || order.status === 'READY' || order.status === 'SERVED'
    ? 'COMPLETED'
    : order.status;
  order.paymentStatus = paymentConfirmed ? 'PAID' : 'PENDING_CONFIRMATION';
  order.paymentMethod = paymentMethod || 'CASH';
  const ref = typeof req.body?.paymentReference === 'string' ? req.body.paymentReference.trim().slice(0, 120) : '';
  if (ref) order.paymentReference = ref;
  order.updatedAt = new Date().toISOString();
  if (order.status === 'COMPLETED' && prevStatus !== 'COMPLETED') order.completedAt = order.updatedAt;
  appendTimeline(order, 'SETTLED', { from: prevStatus, to: order.status, actor: req.user!.id, detail: `${order.paymentMethod}${ref ? ` ref=${ref}` : ''}${paymentConfirmed ? '' : ' — payment awaiting confirmation'}` });
  db.saveOrder(order);

  if (order.tableId) {
    const table = db.tables.get(order.tableId);
    if (table && table.tenantId === req.tenantId) {
      table.status = 'AVAILABLE';
      table.activeOrderId = undefined;
      db.saveTable(table);
    }
  }

  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'ORDER_SETTLED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} via ${order.paymentMethod}${paymentConfirmed ? '' : ' (payment awaiting confirmation)'}`,
  });

  res.json({ success: true, data: order });
});

/**
 * POST /api/tenant/orders/:id/confirm-payment
 * POS decision on an order whose money is still unverified (guest-declared payment or
 * a bill cleared without taking payment):
 *   approve:true  → paymentStatus PAID (money verified at the counter)
 *   approve:false → paymentStatus UNPAID ("send back" — money was not received)
 */
tenantRouter.post('/orders/:id/confirm-payment', requireRole(['OWNER', 'MANAGER', 'CASHIER']), (req: AuthenticatedRequest, res) => {
  const order = db.orders.get(req.params.id);
  if (!order || order.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Order '${req.params.id}' not found in this tenant.`);
  }
  if (order.paymentStatus !== 'PENDING_CONFIRMATION') {
    throw new AppError(409, 'INVALID_STATE', 'This order is not awaiting payment confirmation.');
  }
  const approve = req.body?.approve !== false;
  order.paymentStatus = approve ? 'PAID' : 'UNPAID';
  if (approve && !order.paymentMethod) order.paymentMethod = 'CASH';
  order.updatedAt = new Date().toISOString();
  appendTimeline(order, 'NOTE', { actor: req.user!.id, detail: approve ? 'Payment confirmed at the counter' : 'Payment sent back — money not received' });
  db.saveOrder(order);
  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: approve ? 'PAYMENT_CONFIRMED' : 'PAYMENT_SENT_BACK',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} ${approve ? 'payment confirmed (PAID)' : 'payment sent back (UNPAID)'}`,
  });
  res.json({ success: true, data: order, meta: { timestamp: new Date().toISOString() } });
});

/**
 * Owner Orders workspace query: free-text search (order number, customer name/phone, item
 * name, payment reference), filters and pagination — computed server-side so the client
 * never downloads the full order database. Auth: any tenant member (same as GET /orders).
 */
tenantRouter.get('/orders/search', (req: AuthenticatedRequest, res) => {
  const listParam = (v: unknown): string[] | undefined => {
    if (typeof v !== 'string' || !v.trim()) return undefined;
    return v.split(',').map((s) => s.trim()).filter(Boolean);
  };
  const result = db.getTenantOrdersPage(req.tenantId!, {
    search: typeof req.query.search === 'string' ? req.query.search : '',
    status: listParam(req.query.status),
    paymentStatus: listParam(req.query.paymentStatus),
    source: listParam(req.query.source),
    orderType: listParam(req.query.orderType),
    outletId: typeof req.query.outletId === 'string' ? req.query.outletId : undefined,
    from: typeof req.query.from === 'string' ? req.query.from : undefined,
    to: typeof req.query.to === 'string' ? req.query.to : undefined,
    page: Number(req.query.page) || 1,
    pageSize: Number(req.query.pageSize) || 25,
  });
  res.json({
    success: true,
    data: result.rows,
    meta: { page: result.page, pageSize: result.pageSize, total: result.total, totalPages: Math.max(Math.ceil(result.total / result.pageSize), 1) },
  });
});

/** Full order detail incl. the persisted per-order timeline (audit trail). Tenant-scoped. */
tenantRouter.get('/orders/:id/detail', (req: AuthenticatedRequest, res) => {
  const order = db.orders.get(req.params.id);
  if (!order || order.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Order '${req.params.id}' not found in this tenant.`);
  }
  res.json({ success: true, data: { ...order, timeline: order.timeline || [] } });
});

/**
 * Refund a settled order. Idempotent: refunding an already-refunded order returns the order
 * unchanged. Payment status flips to REFUNDED; the order itself is never deleted.
 */
tenantRouter.post('/orders/:id/refund', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const order = db.orders.get(req.params.id);
  if (!order || order.tenantId !== req.tenantId) {
    throw new AppError(404, 'NOT_FOUND', `Order '${req.params.id}' not found in this tenant.`);
  }
  if (order.paymentStatus === 'REFUNDED') {
    return res.json({ success: true, data: order, meta: { idempotent: true } });
  }
  if (order.paymentStatus !== 'PAID') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Only a paid order can be refunded.');
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  order.paymentStatus = 'REFUNDED';
  order.refund = { at: new Date().toISOString(), reason: reason || 'No reason provided', by: req.user!.id };
  order.updatedAt = order.refund.at;
  appendTimeline(order, 'REFUNDED', { actor: req.user!.id, detail: reason || undefined });
  db.saveOrder(order);

  db.logAudit({
    tenantId: req.tenantId!,
    actor: req.user!.id,
    action: 'ORDER_REFUNDED',
    entityType: 'RestaurantOrder',
    entityId: order.id,
    details: `${order.orderNumber} refunded${reason ? `: ${reason}` : ''}`,
  });

  res.json({ success: true, data: order });
});

/**
 * Owner reports computed from authoritative persisted orders (never fabricated data).
 *
 * Reporting semantics (documented + tested):
 *  - Gross sales  = sum of totalMinor over settled orders (PAID, or REFUNDED — money that was
 *                   really collected; refunds are then backed out below).
 *  - Refunds      = sum of totalMinor over REFUNDED orders in the range.
 *  - Net sales    = Gross - Refunds.
 *  - Cancelled orders are excluded from all sales totals (they were never sold).
 *  - Pending      = totalMinor of UNPAID, non-cancelled orders (money still on the floor).
 *  - Tax/discount = sums over the PAID set (tax already inside totalMinor).
 *  - Reconciliation exceptions flag data that needs human eyes (e.g. PAID without method,
 *    or a stored total that no longer matches its line math).
 */
/**
 * Kitchen voice announcement — real-time AI speech for the kitchen display.
 *
 * GET /tenant/announce.mp3?text=<sentence>&voice=hi-IN-MadhurNeural
 *
 * The sentence is synthesised on demand with Microsoft's neural voice (Edge TTS), so
 * ANY restaurant's ANY dish can be spoken without pre-recording a single clip: the
 * text is built from the live order (table number + dish names) and turned into speech
 * right now. Results are cached briefly so a repeated table does not re-synthesise.
 *
 * If the voice service is unreachable the client falls back to a pre-rendered clip and
 * then to the browser's own speech synthesis — the announcement always happens.
 */
const ANNOUNCE_VOICES = new Set([
  'hi-IN-MadhurNeural',
  'hi-IN-SwaraNeural',
  'en-US-AriaNeural',
  'en-US-JennyNeural',
  'en-IN-PrabhatNeural',
  'en-IN-NeerjaNeural',
]);

const announceCache = new Map<string, { at: number; data: Buffer }>();
const ANNOUNCE_CACHE_TTL_MS = 120_000;

tenantRouter.get('/announce.mp3', requireRole(['OWNER', 'MANAGER', 'CASHIER', 'KITCHEN_STAFF']), async (req: AuthenticatedRequest, res) => {
  const text = String(req.query.text || '').trim();
  if (!text) throw new AppError(400, 'INVALID_PARAMETERS', 'Announcement text is required.');
  if (text.length > 300) throw new AppError(400, 'INVALID_PARAMETERS', 'Announcement text is too long.');
  const requested = String(req.query.voice || '');
  const voice = ANNOUNCE_VOICES.has(requested) ? requested : 'hi-IN-MadhurNeural';
  const key = `${voice}|${text}`;

  const cached = announceCache.get(key);
  if (cached && Date.now() - cached.at < ANNOUNCE_CACHE_TTL_MS) {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.send(cached.data);
    return;
  }

  // The live order decides the words, so any restaurant and any dish can be spoken.
  const data = await buildAnnouncementMp3(text, voice);

  if (!data || data.length < 500) {
    // No AI voice right now - the client falls back to a pre-rendered clip.
    res.status(503).json({
      success: false,
      error: { code: 'VOICE_UNAVAILABLE', message: 'Voice service unavailable.' },
    });
    return;
  }

  announceCache.set(key, { at: Date.now(), data });
  if (announceCache.size > 80) {
    const oldest = announceCache.keys().next().value;
    if (oldest) announceCache.delete(oldest);
  }
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'private, max-age=120');
  res.send(data);
});

tenantRouter.get('/reports/summary', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  const from = typeof req.query.from === 'string' && req.query.from ? Date.parse(req.query.from) : NaN;
  const to = typeof req.query.to === 'string' && req.query.to ? Date.parse(req.query.to) : NaN;
  const inRange = (iso: string) => {
    const ms = Date.parse(iso);
    if (!Number.isNaN(from) && ms < from) return false;
    if (!Number.isNaN(to) && ms > to) return false;
    return true;
  };
  const orders = db.getTenantOrders(req.tenantId!).filter((o) => inRange(o.createdAt));

  const statusCounts: Record<string, number> = { PLACED: 0, PREPARING: 0, READY: 0, SERVED: 0, COMPLETED: 0, CANCELLED: 0 };
  const paymentMethods: Record<string, number> = {};
  const itemSales = new Map<string, { itemName: string; quantity: number; revenueMinor: number }>();
  const byDay = new Map<string, { date: string; orders: number; grossMinor: number }>();
  const exceptions: Array<{ orderNumber: string; issue: string }> = [];

  let grossMinor = 0, refundedMinor = 0, pendingMinor = 0, cancelledMinor = 0;
  let paidCount = 0, unpaidCount = 0, refundedCount = 0, cancelledCount = 0;
  let taxOnPaidMinor = 0, discountOnPaidMinor = 0, subtotalOnPaidMinor = 0;

  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
    if (o.status === 'CANCELLED') { cancelledCount++; cancelledMinor += o.totalMinor; }
    // "Settled" = money was collected (still PAID, or later REFUNDED — it was a real sale).
    const settled = o.paymentStatus === 'PAID' || o.paymentStatus === 'REFUNDED';
    if (settled) {
      grossMinor += o.totalMinor;
      taxOnPaidMinor += o.taxMinor;
      discountOnPaidMinor += o.discountMinor;
      subtotalOnPaidMinor += o.subtotalMinor;
      const m = o.paymentMethod || 'UNKNOWN';
      paymentMethods[m] = (paymentMethods[m] || 0) + o.totalMinor;
      const day = o.createdAt.slice(0, 10);
      const b = byDay.get(day) || { date: day, orders: 0, grossMinor: 0 };
      b.orders++; b.grossMinor += o.totalMinor; byDay.set(day, b);
      if (!o.paymentMethod) exceptions.push({ orderNumber: o.orderNumber, issue: 'Settled order has no payment method' });
    }
    if (o.paymentStatus === 'PAID') {
      paidCount++;
    } else if (o.paymentStatus === 'REFUNDED') {
      refundedCount++; refundedMinor += o.totalMinor;
      if (!o.refund) exceptions.push({ orderNumber: o.orderNumber, issue: 'REFUNDED order has no refund metadata' });
    } else if (o.status !== 'CANCELLED') {
      unpaidCount++; pendingMinor += o.totalMinor;
    }
    // Line-math integrity check (stored total must equal subtotal - discount + tax).
    if (o.subtotalMinor - o.discountMinor + o.taxMinor !== o.totalMinor) {
      exceptions.push({ orderNumber: o.orderNumber, issue: 'Stored total does not match line math' });
    }
    for (const i of o.items) {
      const e = itemSales.get(i.itemName) || { itemName: i.itemName, quantity: 0, revenueMinor: 0 };
      e.quantity += i.quantity; e.revenueMinor += i.totalMinor; itemSales.set(i.itemName, e);
    }
  }

  res.json({
    success: true,
    data: {
      range: { from: Number.isNaN(from) ? null : new Date(from).toISOString(), to: Number.isNaN(to) ? null : new Date(to).toISOString() },
      orders: { total: orders.length, ...statusCounts },
      payments: { paid: paidCount, unpaid: unpaidCount, refunded: refundedCount },
      sales: { grossMinor, netMinor: grossMinor - refundedMinor, refundedMinor, pendingMinor, subtotalMinor: subtotalOnPaidMinor, taxMinor: taxOnPaidMinor, discountMinor: discountOnPaidMinor },
      cancellations: { count: cancelledCount, totalMinor: cancelledMinor },
      paymentMethods,
      itemSales: Array.from(itemSales.values()).sort((a, b) => b.revenueMinor - a.revenueMinor),
      byDay: Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date)),
      reconciliation: { exceptions, count: exceptions.length },
    },
  });
});

/** CSV export of the same authoritative records (tenant-scoped, owner/manager only). */
tenantRouter.get('/reports/sales.csv', requireRole(['OWNER', 'MANAGER']), (req: AuthenticatedRequest, res) => {
  checkPlanTier(req.tenantId!, 'reports', 'ADVANCED');
  const csvEscape = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const orders = db.getTenantOrders(req.tenantId!);
  const header = ['orderNumber', 'createdAt', 'source', 'orderType', 'table', 'customerName', 'customerPhone', 'items', 'subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor', 'couponCode', 'paymentStatus', 'paymentMethod', 'paymentReference', 'orderStatus', 'refundReason'];
  const lines = [header.join(',')];
  for (const o of orders) {
    lines.push([
      o.orderNumber, o.createdAt, o.source || '', o.orderType, o.tableNumber || '',
      o.customerName || '', o.customerPhone || '',
      o.items.map((i) => `${i.quantity}x ${i.itemName}`).join('; '),
      o.subtotalMinor, o.discountMinor, o.taxMinor, o.totalMinor, o.couponCode || '',
      o.paymentStatus, o.paymentMethod || '', o.paymentReference || '', o.status, o.refund?.reason || '',
    ].map(csvEscape).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orders-${req.tenantId}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(lines.join('\n'));
});

// --- Day-End Closing Report (Z-Report) ---------------------------------------
// GET  /tenant/reports/day-end?date=YYYY-MM-DD   → the full closing sheet
// POST /tenant/reports/day-end/close              → save the cash count + notes
// GET  /tenant/reports/day-end/csv?date=...       → spreadsheet export
tenantRouter.use('/reports/day-end', dayEndRouter);

// --- Subscription & Invoices ---
tenantRouter.get('/billing', (req: AuthenticatedRequest, res) => {
  const subscription = db.subscriptions.get(req.tenantId!);
  const invoices = Array.from(db.invoices.values()).filter((i) => i.tenantId === req.tenantId);
  res.json({ success: true, data: { subscription, invoices } });
});
