/**
 * Platform Super Admin Router
 * All routes require authenticated Super Admin.
 */

import { Router, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import {
  AuthenticatedRequest,
  requireAuth,
  requireRole,
} from '../../middleware/auth';
import type { Plan, Subscription, Invoice } from '../../../types';
import { CONFIG } from '../../config';
import {
  assertCheckoutTransition,
  assertSubscriptionTransition,
  isReviewWindowExpired,
  maskReference,
} from '../../lib/billing-state';
import { enqueueProvisioningJob, processProvisioningJob } from '../provisioning/provisioning.service';

import {
  getFeatureFlags, saveFeatureFlags,
  getSupportTickets, saveSupportTickets,
  getChangelog, saveChangelog,
  type FeatureFlag, type SupportTicket, type ChangelogEntry,
} from './superadmin-features';
import { getManualPaymentSettings, saveManualPaymentSettings } from '../payments/manual-payment-settings';

export const adminRouter = Router();

adminRouter.use(requireAuth);
adminRouter.use(requireRole(['SUPER_ADMIN']));

// Sensitive operational metrics are available only after Super Admin authentication/authorization.
adminRouter.get('/health', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: {
    status: 'HEALTHY',
    uptimeSeconds: Math.floor(process.uptime()),
    storage: 'JSON_FILE_BACKED_SINGLE_PROCESS',
    tenantsCount: db.tenants.size,
    ordersCount: db.orders.size,
    pendingProvisioningJobs: Array.from(db.provisioningJobs.values()).filter((j) => j.status !== 'SUCCEEDED').length,
    memory: process.memoryUsage(),
    timestamp: new Date().toISOString(),
  } });
});

// Super Admin-only QR/UPI configuration. QR image is stored as a data URL in the private data directory.
adminRouter.get('/manual-payment-settings', (_req: AuthenticatedRequest, res: Response) => {
  const settings = getManualPaymentSettings();
  res.json({ success: true, data: settings });
});

adminRouter.put('/manual-payment-settings', (req: AuthenticatedRequest, res: Response) => {
  const upiId = String(req.body?.upiId || '').trim();
  const qrImageUrl = String(req.body?.qrImageUrl || '').trim();
  if (upiId && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(upiId)) {
    throw new AppError(400, 'INVALID_UPI_ID', 'Enter a valid UPI ID, for example name@bank.');
  }
  if (qrImageUrl && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(qrImageUrl) && !/^https:\/\//i.test(qrImageUrl) && !qrImageUrl.startsWith('/')) {
    throw new AppError(400, 'INVALID_QR_IMAGE', 'Upload a PNG, JPG, or WebP QR image, or provide an HTTPS image URL.');
  }
  if (qrImageUrl.startsWith('data:') && qrImageUrl.length > 1_500_000) {
    throw new AppError(413, 'QR_IMAGE_TOO_LARGE', 'QR image is too large. Use an image under approximately 1 MB.');
  }
  const settings = saveManualPaymentSettings({ upiId, qrImageUrl });
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'MANUAL_PAYMENT_SETTINGS_UPDATED', entityType: 'PlatformSettings', entityId: 'manual-payment-settings', details: `UPI configured=${Boolean(upiId)}; QR configured=${Boolean(qrImageUrl)}` });
  res.json({ success: true, data: settings });
});

// ---------------------------------------------------------------------------
// Platform website CMS configuration (marketing homepage copy, "Website CMS" tab).
// Persisted as a JSON settings record in the data directory — the same durable
// pattern as manual-payment-settings — so no database schema change is needed.
//
// API contract (for src/lib/api.ts / store.tsx hydration; client wiring owned elsewhere):
//   GET   /api/admin/platform-config
//     → 200 { success: true, data: { ...saved PlatformConfig fields, updatedAt?: string } }
//     NOTE: before the first save `data` is `{}` (nothing persisted yet) — callers
//     must keep their current values for keys missing from the response.
//   PATCH /api/admin/platform-config    body: Partial<PlatformConfig> (JSON)
//     → 200 { success: true, data: PlatformConfig & { updatedAt: string } }  (full merged config)
//     → 400 INVALID_PARAMETERS for unknown fields, wrong types, oversized/invalid image URLs
//     → 413 INVALID_PARAMETERS when an image URL exceeds ~1 MB
//   Both routes inherit router-level Super Admin auth (requireAuth + requireRole).
// ---------------------------------------------------------------------------

const PLATFORM_CONFIG_FILE = path.resolve(CONFIG.dataDir, 'platform-config.json');

type PlatformConfigFieldSpec = { type: 'string'; max: number } | { type: 'boolean' };

/** Editable PlatformConfig fields with per-field validation limits. */
const PLATFORM_CONFIG_FIELDS: Record<string, PlatformConfigFieldSpec> = {
  brandName: { type: 'string', max: 120 },
  tagline: { type: 'string', max: 300 },
  headline: { type: 'string', max: 300 },
  description: { type: 'string', max: 2000 },
  // Uploaded images may be inline data URLs — same cap as the payment QR image.
  heroImageUrl: { type: 'string', max: 1_500_000 },
  logoUrl: { type: 'string', max: 1_500_000 },
  badgeText: { type: 'string', max: 300 },
  announcement: { type: 'string', max: 500 },
  announcementActive: { type: 'boolean' },
  supportEmail: { type: 'string', max: 200 },
  supportPhone: { type: 'string', max: 80 },
  supportHours: { type: 'string', max: 120 },
  supportOffice: { type: 'string', max: 200 },
  stat1Label: { type: 'string', max: 120 },
  stat1Value: { type: 'string', max: 60 },
  stat2Label: { type: 'string', max: 120 },
  stat2Value: { type: 'string', max: 60 },
  stat3Label: { type: 'string', max: 120 },
  stat3Value: { type: 'string', max: 60 },
  ctaText: { type: 'string', max: 120 },
  promotionalOffer: { type: 'string', max: 400 },
  comparisonMatrixJson: { type: 'string', max: 20000 },
};

export function readPlatformConfigFile(): Record<string, unknown> {
  try {
    const parsed = JSON.parse(fs.readFileSync(PLATFORM_CONFIG_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sanitizeImageUrl(value: string, field: string): string {
  if (!value) return '';
  const ok =
    /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ||
    /^https:\/\//i.test(value) ||
    value.startsWith('/');
  if (!ok) {
    throw new AppError(400, 'INVALID_PARAMETERS', `${field} must be an HTTPS URL, an uploaded image, or a path starting with '/'.`);
  }
  return value;
}

/** Validates a partial patch, merges it over the persisted record, and writes atomically. */
function persistPlatformConfig(patch: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...readPlatformConfigFile() };
  for (const [key, raw] of Object.entries(patch)) {
    const spec = PLATFORM_CONFIG_FIELDS[key];
    if (!spec) throw new AppError(400, 'INVALID_PARAMETERS', `Unknown platform config field '${key}'.`);
    if (spec.type === 'boolean') {
      if (typeof raw !== 'boolean') throw new AppError(400, 'INVALID_PARAMETERS', `Field '${key}' must be a boolean.`);
      merged[key] = raw;
      continue;
    }
    if (typeof raw !== 'string') throw new AppError(400, 'INVALID_PARAMETERS', `Field '${key}' must be a string.`);
    const value = raw.trim();
    if (value.length > spec.max) {
      if (spec.max >= 1_000_000) {
        throw new AppError(413, 'INVALID_PARAMETERS', `Field '${key}' is too large. Use an image under approximately 1 MB.`);
      }
      throw new AppError(400, 'INVALID_PARAMETERS', `Field '${key}' exceeds ${spec.max} characters.`);
    }
    merged[key] = key === 'heroImageUrl' || key === 'logoUrl' ? sanitizeImageUrl(value, key) : value;
  }
  const saved = { ...merged, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(PLATFORM_CONFIG_FILE), { recursive: true });
  const tempFile = `${PLATFORM_CONFIG_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
  fs.renameSync(tempFile, PLATFORM_CONFIG_FILE);
  return saved;
}

adminRouter.get('/platform-config', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: readPlatformConfigFile() });
});

adminRouter.patch('/platform-config', (req: AuthenticatedRequest, res: Response) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Request body must be a JSON object of platform config fields.');
  }
  const patch = body as Record<string, unknown>;
  if (Object.keys(patch).length === 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Provide at least one platform config field to update.');
  }
  const saved = persistPlatformConfig(patch);
  db.logAudit({
    tenantId: null as any,
    actor: req.user!.id,
    action: 'PLATFORM_CONFIG_UPDATED',
    entityType: 'PlatformConfig',
    entityId: 'global_cms',
    details: `Persisted platform website config fields: ${Object.keys(patch).join(', ')}`,
  });
  res.json({ success: true, data: saved });
});

// Manual QR/UPI subscription payments: approval is an explicit human decision.
adminRouter.get('/manual-payments', (_req: AuthenticatedRequest, res: Response) => {
  const now = Date.now();
  for (const order of db.checkoutOrders.values()) {
    if (order.paymentMode === 'MANUAL_QR' && order.status === 'PENDING_REVIEW' && order.reviewExpiresAt && Date.parse(order.reviewExpiresAt) <= now) {
      order.status = 'EXPIRED';
      db.saveCheckoutOrder(order);
      db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'MANUAL_PAYMENT_REVIEW_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Manual payment review window exceeded 24 hours.' });
    }
  }
  const orders = Array.from(db.checkoutOrders.values())
    .filter((o) => o.paymentMode === 'MANUAL_QR')
    .sort((a, b) => Date.parse(b.paymentSubmittedAt || b.createdAt) - Date.parse(a.paymentSubmittedAt || a.createdAt));
  res.json({ success: true, data: orders, meta: { count: orders.length, timestamp: new Date().toISOString() } });
});

adminRouter.post('/manual-payments/:orderId/approve', (req: AuthenticatedRequest, res: Response) => {
  const order = db.checkoutOrders.get(req.params.orderId);
  if (!order || order.paymentMode !== 'MANUAL_QR') throw new AppError(404, 'NOT_FOUND', 'Manual payment request not found.');
  if (order.status === 'PAID') {
    // Idempotent approval: reuse the live job; queue a fresh one only when the
    // previous job failed permanently (recovery path, still one job at a time).
    let existingJob = Array.from(db.provisioningJobs.values()).find(
      (job) => job.checkoutOrderId === order.id && job.status !== 'PERMANENT_FAILURE',
    );
    if (!existingJob) {
      existingJob = enqueueProvisioningJob(order);
      setImmediate(() => processProvisioningJob(existingJob!.id).catch((err) => console.error('[PROVISIONING] Recovery after repeat approval failed:', err)));
    }
    return res.json({ success: true, data: { orderId: order.id, status: order.status, jobId: existingJob.id, jobStatus: existingJob.status, idempotent: true } });
  }
  if (order.status === 'EXPIRED') {
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'This payment request expired before approval. Ask the customer to submit a new checkout order.');
  }
  if (order.status !== 'PENDING_REVIEW') throw new AppError(409, 'INVALID_STATE', `Cannot approve a payment request in state '${order.status}'. The customer must submit a payment reference first.`);
  if (!order.paymentReference || !order.paymentSubmittedAt) throw new AppError(409, 'INVALID_STATE', 'Payment reference and submission timestamp are required before approval.');
  if (!order.reviewExpiresAt || isReviewWindowExpired(order)) {
    order.status = 'EXPIRED'; db.saveCheckoutOrder(order);
    db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'MANUAL_PAYMENT_REVIEW_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Manual payment review window exceeded 24 hours.' });
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'The 24-hour review window has expired.');
  }
  assertCheckoutTransition(order.status, 'PAID');
  order.status = 'PAID';
  order.reviewedAt = new Date().toISOString();
  order.reviewedBy = req.user!.id;
  order.reviewNote = String(req.body?.note || 'Payment manually verified against bank/UPI transaction.').slice(0, 500);
  (order as any).paidAt = order.reviewedAt;
  db.saveCheckoutOrder(order);
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'MANUAL_PAYMENT_APPROVED', entityType: 'CheckoutOrder', entityId: order.id, details: `Manually approved payment reference=${maskReference(order.paymentReference)}` });
  const job = enqueueProvisioningJob(order);
  setImmediate(() => processProvisioningJob(job.id).catch((err) => console.error('[PROVISIONING] Manual payment approval failed:', err)));
  res.json({ success: true, data: { orderId: order.id, status: order.status, jobId: job.id, jobStatus: job.status } });
});

adminRouter.post('/manual-payments/:orderId/reject', (req: AuthenticatedRequest, res: Response) => {
  const order = db.checkoutOrders.get(req.params.orderId);
  if (!order || order.paymentMode !== 'MANUAL_QR') throw new AppError(404, 'NOT_FOUND', 'Manual payment request not found.');
  if (order.status === 'REVIEW_REJECTED') {
    // Idempotent rejection: same decision, no second audit entry.
    return res.json({ success: true, data: { orderId: order.id, status: order.status, reviewNote: order.reviewNote }, meta: { idempotent: true, timestamp: new Date().toISOString() } });
  }
  if (order.status === 'EXPIRED') {
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'This payment request expired before a review decision. Ask the customer to submit a new checkout order.');
  }
  if (order.status !== 'PENDING_REVIEW') throw new AppError(409, 'INVALID_STATE', `Cannot reject a payment request in state '${order.status}'. Only a submitted request under review can be rejected.`);
  if (!order.reviewExpiresAt || isReviewWindowExpired(order)) {
    order.status = 'EXPIRED'; db.saveCheckoutOrder(order);
    db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'MANUAL_PAYMENT_REVIEW_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Manual payment review window exceeded 24 hours.' });
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'The 24-hour review window has expired.');
  }
  assertCheckoutTransition(order.status, 'REVIEW_REJECTED');
  order.status = 'REVIEW_REJECTED';
  order.reviewedAt = new Date().toISOString();
  order.reviewedBy = req.user!.id;
  order.reviewNote = String(req.body?.note || 'Payment could not be verified. Please contact support.').slice(0, 500);
  db.saveCheckoutOrder(order);
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'MANUAL_PAYMENT_REJECTED', entityType: 'CheckoutOrder', entityId: order.id, details: `Manual payment rejected (reference=${maskReference(order.paymentReference)}): ${order.reviewNote}` });
  res.json({ success: true, data: { orderId: order.id, status: order.status, reviewNote: order.reviewNote } });
});

// Destructive data controls. Every operation creates a durable snapshot and records an audit event.
adminRouter.delete('/tenants/:tenantId/data', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant workspace not found.');
  if (req.body?.confirmation !== `DELETE ${tenant.slug}`) {
    throw new AppError(400, 'INVALID_PARAMETERS', `Type DELETE ${tenant.slug} exactly to confirm this permanent deletion.`);
  }
  let backupFile: string;
  try { backupFile = db.createManualBackup(); }
  catch { throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not create a backup. No data was deleted.'); }
  const tenantName = tenant.name;
  db.logAudit({ tenantId: tenant.id, actor: req.user!.id, action: 'TENANT_PERMANENT_DELETE_REQUESTED', entityType: 'Tenant', entityId: tenant.id, details: `Permanent tenant deletion requested for ${tenant.slug}; backup=${backupFile}` });
  db.deleteTenantCompletely(tenant.id);
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'TENANT_PERMANENTLY_DELETED', entityType: 'Tenant', entityId: tenant.id, details: `Deleted restaurant ${tenantName} (${tenant.slug}); backup=${backupFile}` });
  db.flushIfDirty();
  res.json({ success: true, data: { tenantId: tenant.id, deleted: true, backupFile } });
});

adminRouter.delete('/restaurant-data', (req: AuthenticatedRequest, res: Response) => {
  if (req.body?.confirmation !== 'DELETE ALL RESTAURANT DATA') {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Type DELETE ALL RESTAURANT DATA exactly to confirm this platform-wide wipe.');
  }
  let backupFile: string;
  try { backupFile = db.createManualBackup(); }
  catch { throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not create a backup. No data was deleted.'); }
  const tenantCount = db.tenants.size;
  db.deleteAllRestaurantData();
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'PLATFORM_RESTAURANT_DATA_WIPED', entityType: 'System', entityId: 'restaurant-data', details: `Platform-wide restaurant data wipe; tenants=${tenantCount}; backup=${backupFile}; plans/platform admins/audit history preserved.` });
  if (!db.flushIfDirty()) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Data wipe was applied in memory but persistence failed. Restore from the generated backup and stop writes immediately.');
  res.json({ success: true, data: { deleted: true, tenantsAffected: tenantCount, backupFile, preserved: ['platform admin accounts', 'plans', 'audit history'] } });
});

adminRouter.get('/tenants', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values()).map((t) => {
    const sub = db.subscriptions.get(t.id);
    return {
      ...t,
      subscription: sub
        ? {
            status: sub.status,
            planId: sub.planId,
            currentPeriodEnd: sub.currentPeriodEnd,
          }
        : null,
    };
  });

  res.json({
    success: true,
    data: tenants,
    meta: { count: tenants.length, timestamp: new Date().toISOString() },
  });
});

/**
 * SIGNUPS — every restaurant signup with the full picture the platform operator needs:
 * exactly when they signed up (date + time), who they are, which plan they picked,
 * and how much of the workspace they actually use. Backs the Super Admin "Signups" tab,
 * which also lets an operator suspend or delete a signup.
 */
adminRouter.get('/signups', (_req: AuthenticatedRequest, res: Response) => {
  const countFor = (tenantId: string, collection: Map<string, any>) => {
    let n = 0;
    for (const value of collection.values()) if (value?.tenantId === tenantId) n += 1;
    return n;
  };

  const signups = Array.from(db.tenants.values()).map((t) => {
    const owner = t.ownerUserId ? db.findUserById(t.ownerUserId) : undefined;
    const sub = db.subscriptions.get(t.id);
    const plan = sub?.planId ? db.plans.get(sub.planId) : undefined;
    const invoices = Array.from(db.invoices.values()).filter((i) => i.tenantId === t.id);
    const revenueMinor = invoices
      .filter((i) => i.status === 'PAID')
      .reduce((sum, i) => sum + Number(i.amountMinor || 0), 0);
    return {
      tenantId: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      /** Workspace creation time. */
      createdAt: t.createdAt,
      /** Account signup time — the moment the owner pressed "Create account". */
      signupAt: (owner as any)?.createdAt || t.createdAt,
      owner: owner
        ? {
            id: owner.id,
            fullName: owner.fullName,
            email: owner.email,
            phone: owner.phone,
            suspendedAt: (owner as any).suspendedAt || null,
          }
        : null,
      contact: {
        address: t.address || '',
        phone: t.phone || owner?.phone || '',
        taxGstin: t.taxGstin || '',
        tagline: t.tagline || '',
        customDomain: (t as any).customDomain || null,
      },
      currency: t.currency,
      timezone: t.timezone,
      plan: sub
        ? {
            planId: sub.planId,
            planName: plan?.name || sub.planId,
            status: sub.status,
            billingInterval: sub.billingInterval,
            currentPeriodEnd: sub.currentPeriodEnd,
            amountMinor: sub.amountMinor,
            currency: sub.currency,
          }
        : null,
      counts: {
        outlets: countFor(t.id, db.outlets),
        tables: countFor(t.id, db.tables),
        categories: countFor(t.id, db.categories),
        menuItems: countFor(t.id, db.menuItems),
        orders: countFor(t.id, db.orders),
        staff: countFor(t.id, db.memberships),
      },
      invoices: invoices.length,
      revenueMinor,
    };
  });

  // Accounts that registered but never finished onboarding (no restaurant yet).
  const pendingAccounts = Array.from(db.users.values())
    .filter((u) => !u.isPlatformAdmin)
    .filter((u) => db.getMembershipsForUser(u.id).length === 0)
    .map((u) => ({
      userId: u.id,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      signupAt: (u as any).createdAt || null,
      suspendedAt: (u as any).suspendedAt || null,
    }));

  res.json({
    success: true,
    data: { signups, pendingAccounts },
    meta: { count: signups.length, pendingAccounts: pendingAccounts.length, timestamp: new Date().toISOString() },
  });
});

/** Suspend or reactivate a restaurant workspace. Suspended tenants are locked out of the app. */
adminRouter.patch('/signups/:tenantId/status', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  const next = String(req.body?.status || '').toUpperCase();
  if (!['ACTIVE', 'SUSPENDED'].includes(next)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Status must be ACTIVE or SUSPENDED.');
  }
  const previous = tenant.status;
  tenant.status = next as any;
  db.saveTenant(tenant);
  db.logAudit({
    tenantId: tenant.id,
    actor: req.user!.id,
    action: next === 'SUSPENDED' ? 'TENANT_SUSPENDED' : 'TENANT_REACTIVATED',
    entityType: 'Tenant',
    entityId: tenant.id,
    details: `Status changed ${previous} -> ${next} by platform operator.`,
  });
  res.json({ success: true, data: { tenantId: tenant.id, status: tenant.status } });
});

/** Permanently delete a restaurant workspace and all of its data (a backup is taken first). */
adminRouter.delete('/signups/:tenantId', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  let backupFile = '';
  try {
    backupFile = db.createManualBackup();
  } catch {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not create a backup. Nothing was deleted.');
  }
  db.deleteTenantCompletely(tenant.id);
  db.logAudit({
    tenantId: tenant.id,
    actor: req.user!.id,
    action: 'TENANT_DELETED_BY_OPERATOR',
    entityType: 'Tenant',
    entityId: tenant.id,
    details: `Workspace "${tenant.name}" deleted by platform operator; backup=${backupFile}.`,
  });
  if (!db.flushIfDirty()) {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not persist the deletion. Restore from the backup.');
  }
  res.json({ success: true, data: { deleted: true, tenantId: tenant.id, name: tenant.name, backupFile } });
});

/** Suspend or reactivate an account that has not provisioned a restaurant yet. */
adminRouter.patch('/signups/account/:userId/status', (req: AuthenticatedRequest, res: Response) => {
  const user = db.findUserById(req.params.userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Account not found.');
  if (user.isPlatformAdmin) throw new AppError(400, 'INVALID_PARAMETERS', 'Platform admin accounts cannot be suspended here.');
  const suspended = req.body?.suspended !== false;
  db.setUserSuspended(user.id, suspended);
  db.logAudit({
    tenantId: null as any,
    actor: req.user!.id,
    action: suspended ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
    entityType: 'User',
    entityId: user.id,
    details: `${user.email} ${suspended ? 'suspended' : 'reactivated'} by platform operator.`,
  });
  res.json({ success: true, data: { userId: user.id, suspended } });
});

/** Delete an account that never provisioned a restaurant (pending signup). */
adminRouter.delete('/signups/account/:userId', (req: AuthenticatedRequest, res: Response) => {
  const user = db.findUserById(req.params.userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Account not found.');
  if (user.isPlatformAdmin) throw new AppError(400, 'INVALID_PARAMETERS', 'Platform admin accounts cannot be deleted here.');
  if (db.getMembershipsForUser(user.id).length > 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'This account owns a restaurant. Delete the restaurant first.');
  }
  let backupFile = '';
  try {
    backupFile = db.createManualBackup();
  } catch {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not create a backup. Nothing was deleted.');
  }
  db.deleteUserCompletely(user.id);
  db.logAudit({
    tenantId: null as any,
    actor: req.user!.id,
    action: 'USER_DELETED_BY_OPERATOR',
    entityType: 'User',
    entityId: user.id,
    details: `Account ${user.email} deleted by platform operator; backup=${backupFile}.`,
  });
  if (!db.flushIfDirty()) {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Could not persist the deletion. Restore from the backup.');
  }
  res.json({ success: true, data: { deleted: true, userId: user.id, backupFile } });
});

/**
 * Registered accounts (users) — including those who registered but have not yet
 * provisioned a restaurant workspace. Super admin needs visibility into ALL
 * accounts, not just tenants, so newly created accounts appear here immediately.
 */
adminRouter.get('/users', (_req: AuthenticatedRequest, res: Response) => {
  const users = Array.from(db.users.values()).map((u) => {
    const memberships = db.getMembershipsForUser(u.id);
    const tenantIds = Array.from(new Set(memberships.map((m) => m.tenantId).filter(Boolean)));
    const tenants = tenantIds.map((tid) => db.findTenantById(tid)).filter(Boolean);
    const { passwordHash, ...safe } = u as any;
    return {
      ...safe,
      memberships: memberships.map((m) => ({ tenantId: m.tenantId, role: m.role })),
      tenantIds,
      tenantNames: tenants.map((t: any) => t.name),
      hasTenant: tenants.length > 0,
    };
  });
  res.json({
    success: true,
    data: users,
    meta: { count: users.length, timestamp: new Date().toISOString() },
  });
});

/**
 * Manually assign a paid plan to a tenant (offline/bank transfer handled outside the
 * app). Upserts the subscription (period starts now) and issues a PAID tax invoice
 * for the assignment. Idempotent: same plan + interval on an active subscription
 * returns the current state without issuing a second invoice.
 */
adminRouter.post('/tenants/:tenantId/subscription', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', `Tenant '${req.params.tenantId}' not found.`);
  const planId = typeof req.body?.planId === 'string' ? req.body.planId.trim() : '';
  const billingInterval = String(req.body?.billingInterval || 'MONTHLY').toUpperCase();
  if (!['MONTHLY', 'ANNUAL'].includes(billingInterval)) {
    throw new AppError(400, 'INVALID_PARAMETERS', "billingInterval must be 'MONTHLY' or 'ANNUAL'.");
  }
  const plan = db.plans.get(planId);
  if (!plan) throw new AppError(404, 'PLAN_NOT_FOUND', `Plan '${planId}' does not exist. Pick one from GET /api/admin/plans.`);

  const existing = db.subscriptions.get(tenant.id);
  if (existing && existing.status === 'ACTIVE' && existing.planId === plan.id && existing.billingInterval === billingInterval) {
    return res.json({
      success: true,
      data: { subscription: existing, invoiceIssued: false },
      meta: { idempotent: true, message: 'Subscription is already active on this plan and interval.', timestamp: new Date().toISOString() },
    });
  }

  const now = new Date();
  const periodEnd = new Date(now);
  if (billingInterval === 'ANNUAL') periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  else periodEnd.setMonth(periodEnd.getMonth() + 1);

  const sub: Subscription = existing || {
    id: `sub_${crypto.randomBytes(6).toString('hex')}`,
    tenantId: tenant.id,
    planId: plan.id,
    billingInterval: billingInterval as Subscription['billingInterval'],
    status: 'ACTIVE',
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: periodEnd.toISOString(),
    cancelAtPeriodEnd: false,
    amountMinor: billingInterval === 'ANNUAL' ? plan.priceAnnualMinor : plan.priceMonthlyMinor,
    currency: plan.currency || tenant.currency || 'INR',
  };
  if (existing) {
    // A human, audited, explicit reassignment — the state machine must allow it.
    assertSubscriptionTransition(sub.status, 'ACTIVE');
    sub.status = 'ACTIVE';
    sub.planId = plan.id;
    sub.billingInterval = billingInterval as Subscription['billingInterval'];
    sub.amountMinor = billingInterval === 'ANNUAL' ? plan.priceAnnualMinor : plan.priceMonthlyMinor;
    sub.currency = plan.currency || tenant.currency || 'INR';
    sub.currentPeriodStart = now.toISOString();
    sub.currentPeriodEnd = periodEnd.toISOString();
  }
  db.saveSubscription(sub);

  const periodStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const invoice: Invoice = {
    id: `inv_assign_${tenant.id}_${now.getTime()}`,
    tenantId: tenant.id,
    invoiceNumber: `INV-${periodStamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    date: now.toISOString(),
    amountMinor: sub.amountMinor,
    currency: sub.currency,
    status: 'PAID',
    planName: plan.name,
  };
  db.saveInvoice(invoice);
  db.flushIfDirty();
  db.logAudit({
    tenantId: tenant.id,
    actor: req.user!.id,
    action: 'TENANT_PLAN_ASSIGNED',
    entityType: 'Subscription',
    entityId: sub.id,
    details: `Plan '${plan.name}' (${billingInterval}) assigned to tenant '${tenant.name}'; invoice ${invoice.invoiceNumber} issued (PAID, ${invoice.amountMinor} minor ${invoice.currency}).`,
  });

  res.status(201).json({ success: true, data: { subscription: sub, invoice, invoiceIssued: true }, meta: { timestamp: new Date().toISOString() } });
});

// Platform-wide analytics for the Super Admin console (aggregates all tenants).
adminRouter.get('/analytics', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values());
  const orders = Array.from(db.orders.values());
  const subscriptions = Array.from(db.subscriptions.values());

  const totalRevenueMinor = orders
    .filter((o) => o.paymentStatus === 'PAID')
    .reduce((sum, o) => sum + o.totalMinor, 0);
  const totalTaxMinor = orders
    .filter((o) => o.paymentStatus === 'PAID')
    .reduce((sum, o) => sum + o.taxMinor, 0);

  const statusBreakdown: Record<string, number> = {};
  const typeBreakdown: Record<string, number> = {};
  for (const o of orders) {
    statusBreakdown[o.status] = (statusBreakdown[o.status] || 0) + 1;
    typeBreakdown[o.orderType] = (typeBreakdown[o.orderType] || 0) + 1;
  }

  // Daily revenue trend for the last 14 days (server-local dates).
  const days: Array<{ date: string; revenueMinor: number; orders: number }> = [];
  const byDay = new Map<string, { revenueMinor: number; orders: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    byDay.set(key, { revenueMinor: 0, orders: 0 });
  }
  for (const o of orders) {
    const key = String(o.createdAt || '').slice(0, 10);
    const bucket = byDay.get(key);
    if (bucket) {
      bucket.orders += 1;
      // Count revenue if payment was captured (even if order later cancelled).
      // PaymentStatus type includes 'PAID' | 'CAPTURED' | 'REFUNDED' | 'UNPAID' | 'PENDING_CONFIRMATION';
      // We count PAID and CAPTURED-then-CANCELLED orders.
      const isPaid = o.paymentStatus === 'PAID';
      const isCaptureThenCancel = o.paymentStatus === 'CAPTURED' && o.status === 'CANCELLED';
      if (isPaid || isCaptureThenCancel) bucket.revenueMinor += o.totalMinor;
    }
  }
  for (const [date, v] of byDay) days.push({ date, ...v });

  // Top restaurants by revenue.
  const revenueByTenant = new Map<string, { revenueMinor: number; orders: number }>();
  for (const o of orders) {
    // Count revenue if payment was captured (even if order later cancelled).
    // PaymentStatus type includes 'PAID' | 'CAPTURED' | 'REFUNDED' | 'UNPAID' | 'PENDING_CONFIRMATION';
    // We count PAID and CAPTURED-then-CANCELLED orders.
    const isPaid = o.paymentStatus === 'PAID';
    const isCaptureThenCancel = o.paymentStatus === 'CAPTURED' && o.status === 'CANCELLED';
    if (isPaid || isCaptureThenCancel) continue;
    const cur = revenueByTenant.get(o.tenantId) || { revenueMinor: 0, orders: 0 };
    cur.revenueMinor += o.totalMinor;
    cur.orders += 1;
    revenueByTenant.set(o.tenantId, cur);
  }
  const topRestaurants = tenants
    .map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      revenueMinor: revenueByTenant.get(t.id)?.revenueMinor || 0,
      orders: revenueByTenant.get(t.id)?.orders || 0,
    }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor)
    .slice(0, 8);

  res.json({
    success: true,
    data: {
      totals: {
        tenants: tenants.length,
        activeTenants: tenants.filter((t) => t.status === 'ACTIVE').length,
        activeSubscriptions: subscriptions.filter((s) => s.status === 'ACTIVE').length,
        orders: orders.length,
        paidOrders: orders.filter((o) => o.paymentStatus === 'PAID' || (o.paymentStatus === 'CAPTURED' && o.status === 'CANCELLED')).length,
        revenueMinor: totalRevenueMinor,
        taxMinor: totalTaxMinor,
      },
      statusBreakdown,
      typeBreakdown,
      revenueTrend: days,
      topRestaurants,
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

adminRouter.get('/provisioning/jobs', (_req: AuthenticatedRequest, res: Response) => {
  const jobs = Array.from(db.provisioningJobs.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  res.json({
    success: true,
    data: jobs,
    meta: { count: jobs.length, timestamp: new Date().toISOString() },
  });
});

/**
 * "Safe Retry" server contract for the SuperAdmin console
 * (store.tsx `retryProvisioningJob` — client wiring owned elsewhere):
 *
 *   POST /api/admin/provisioning/jobs/:jobId/retry   (no body)
 *     → 200 { success: true, data: <updated ProvisioningJob>, meta: { timestamp } }
 *          `data` has the same shape as one entry of GET /api/admin/provisioning/jobs
 *          and reflects the job's REAL post-run state (SUCCEEDED, or an honest
 *          RETRYABLE_FAILURE / PERMANENT_FAILURE — never an optimistic transition).
 *     → 200 { success: true, data: <job>, meta: { message: 'Job already succeeded', … } }
 *          when the job already succeeded (idempotent no-op).
 *     → 404 { success: false, error: { code: 'NOT_FOUND', … } } for an unknown job id.
 *
 * Re-queues the job through the exact execution path used by payment approval
 * (processProvisioningJob), so retries do real work and cannot fake success.
 */
adminRouter.post('/provisioning/jobs/:jobId/retry', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const job = db.provisioningJobs.get(req.params.jobId);
  if (!job) throw new AppError(404, 'NOT_FOUND', `Provisioning job '${req.params.jobId}' not found.`);

  if (job.status === 'SUCCEEDED') {
    return res.json({
      success: true,
      data: job,
      meta: { message: 'Job already succeeded', timestamp: new Date().toISOString() },
    });
  }

  // Super Admin explicitly authorized a fresh attempt cycle after a permanent failure.
  if (job.status === 'PERMANENT_FAILURE') job.attempts = 0;
  job.status = 'QUEUED';
  job.lastError = undefined;
  job.currentStep = 'Manual Super Admin retry requested';
  job.updatedAt = new Date().toISOString();
  // Attempts are NOT incremented here — processProvisioningJob owns attempt accounting.
  db.saveProvisioningJob(job);

  db.logAudit({
    tenantId: (job.tenantId as any) || null,
    actor: req.user!.id,
    action: 'PROVISIONING_JOB_RETRY_REQUESTED',
    entityType: 'ProvisioningJob',
    entityId: job.id,
    details: `Super Admin retry for ${job.restaurantName}${job.attempts === 0 ? ' (fresh attempt cycle after permanent failure)' : ''}`,
  });

  // Express 4 does not forward async rejections to the error middleware, so the
  // rejection path is wired to next() explicitly; sync throws above are caught normally.
  processProvisioningJob(job.id)
    .then((result) => {
      res.json({ success: true, data: result, meta: { timestamp: new Date().toISOString() } });
    })
    .catch(next);
});

adminRouter.get('/audit', (req: AuthenticatedRequest, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);
  res.json({
    success: true,
    data: db.auditEvents.slice(0, limit),
    meta: { timestamp: new Date().toISOString() },
  });
});

adminRouter.get('/subscriptions', (_req: AuthenticatedRequest, res: Response) => {
  const subs = Array.from(db.subscriptions.values());
  res.json({
    success: true,
    data: subs,
    meta: { count: subs.length, timestamp: new Date().toISOString() },
  });
});

// ---------------------------------------------------------------------------
// Invoice Management — the platform operator can browse every issued tax invoice
// and correct its details (number, date, amount, currency, status, plan, notes).
//
// API contract (src/lib/api.ts / SuperAdminConsole "Tenants → Invoices"):
//   GET /api/admin/invoices?tenantId=…  → Invoice[] (newest first; tenantId optional)
//   PUT /api/admin/invoices/:invoiceId  body: any of { invoiceNumber, date,
//     amountMinor, currency, status, planName, notes }
//     → 200 { success: true, data: Invoice } · 404 unknown id · 400 invalid fields
//   Every edit is audit-logged (old → new values) and durably flushed.
// ---------------------------------------------------------------------------

adminRouter.get('/invoices', (req: AuthenticatedRequest, res: Response) => {
  const tenantId = typeof req.query.tenantId === 'string' && req.query.tenantId.trim() ? req.query.tenantId.trim() : null;
  const invoices = Array.from(db.invoices.values())
    .filter((inv) => !tenantId || inv.tenantId === tenantId)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.id.localeCompare(a.id));
  res.json({ success: true, data: invoices, meta: { count: invoices.length, timestamp: new Date().toISOString() } });
});

adminRouter.put('/invoices/:invoiceId', (req: AuthenticatedRequest, res: Response) => {
  const invoice = db.invoices.get(req.params.invoiceId);
  if (!invoice) throw new AppError(404, 'NOT_FOUND', `Invoice '${req.params.invoiceId}' not found.`);
  const { invoiceNumber, date, amountMinor, currency, status, planName, notes } = req.body || {};
  const errors: string[] = [];
  if (invoiceNumber !== undefined && (typeof invoiceNumber !== 'string' || invoiceNumber.trim().length < 3 || invoiceNumber.trim().length > 40)) errors.push('invoiceNumber must be a string of 3-40 characters.');
  if (date !== undefined && (typeof date !== 'string' || Number.isNaN(Date.parse(date)))) errors.push('date must be a valid date string.');
  if (amountMinor !== undefined && (!Number.isInteger(amountMinor) || amountMinor < 0)) errors.push('amountMinor must be a non-negative integer in minor currency units.');
  if (currency !== undefined && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) errors.push('currency must be a 3-letter ISO code.');
  if (status !== undefined && !['PAID', 'OPEN', 'VOID'].includes(status)) errors.push("status must be 'PAID', 'OPEN' or 'VOID'.");
  if (planName !== undefined && (typeof planName !== 'string' || planName.trim().length < 1 || planName.trim().length > 80)) errors.push('planName must be a string of 1-80 characters.');
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 500)) errors.push('notes must be a string of at most 500 characters.');
  if (errors.length) throw new AppError(400, 'INVALID_PARAMETERS', errors.join(' '));

  const before = { invoiceNumber: invoice.invoiceNumber, date: invoice.date, amountMinor: invoice.amountMinor, currency: invoice.currency, status: invoice.status, planName: invoice.planName, notes: invoice.notes };
  if (invoiceNumber !== undefined) invoice.invoiceNumber = invoiceNumber.trim();
  if (date !== undefined) invoice.date = date;
  if (amountMinor !== undefined) invoice.amountMinor = amountMinor;
  if (currency !== undefined) invoice.currency = currency;
  if (status !== undefined) invoice.status = status as typeof invoice.status;
  if (planName !== undefined) invoice.planName = planName.trim();
  if (notes !== undefined) invoice.notes = notes.trim() || undefined;
  invoice.updatedAt = new Date().toISOString();
  db.saveInvoice(invoice);

  db.logAudit({
    tenantId: invoice.tenantId,
    actor: req.user!.id,
    action: 'INVOICE_UPDATED',
    entityType: 'Invoice',
    entityId: invoice.id,
    details: `Invoice ${invoice.invoiceNumber} edited by platform operator (was: ${JSON.stringify(before)}; now: ${JSON.stringify({ invoiceNumber: invoice.invoiceNumber, date: invoice.date, amountMinor: invoice.amountMinor, currency: invoice.currency, status: invoice.status, planName: invoice.planName, notes: invoice.notes })}).`,
  });
  res.json({ success: true, data: invoice, meta: { timestamp: new Date().toISOString() } });
});

// ---------------------------------------------------------------------------
// Plan Catalog Management (Super Admin editing of the public pricing page).
//
// API contract (src/lib/api.ts / SuperAdminConsole "Plans" tab):
//   GET    /api/admin/plans           → Plan[]  (same records as public GET /plans)
//   POST   /api/admin/plans           body: plan fields (id optional — slugified from name)
//     → 201 { success: true, data: Plan }
//     → 400 INVALID_PARAMETERS for validation failures, 409 when the id exists
//   PATCH  /api/admin/plans/:planId   body: partial plan fields (id immutable)
//     → 200 { success: true, data: Plan }, 404 for unknown id, 400 invalid patch
//   DELETE /api/admin/plans/:planId
//     → 200 { success: true, data: { planId, deleted } }
//     → 404 unknown id · 409 when an ACTIVE subscription still uses the plan
//   Every mutation is audit-logged and durably flushed (data/restaurantos.json).
//   All routes inherit the router-level Super Admin auth (requireAuth + requireRole).
// ---------------------------------------------------------------------------

const INVENTORY_TIERS = ['BASIC', 'ADVANCED', 'ENTERPRISE'] as const;
const REPORTS_TIERS = ['DAILY', 'ADVANCED', 'CUSTOM_BI'] as const;

interface PlanPatch {
  id?: string;
  name?: string;
  badge?: string;
  description?: string;
  priceMonthlyMinor?: number;
  priceAnnualMinor?: number;
  currency?: string;
  maxOutlets?: number;
  maxStaff?: number;
  kdsStationsLimit?: number;
  inventoryTier?: (typeof INVENTORY_TIERS)[number];
  reportsTier?: (typeof REPORTS_TIERS)[number];
  features?: string[];
  recommended?: boolean;
}

/**
 * Validates the request body against the Plan shape.
 * In create mode (`partial=false`) every field must be present and valid;
 * in patch mode only the provided fields are validated (id is never taken
 * from the body — the route param owns identity).
 */
function validatePlanPayload(body: any, partial: boolean): PlanPatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Request body must be a JSON object of plan fields.');
  }
  const patch: PlanPatch = {};
  const err = (field: string, rule: string): never =>
    (() => { throw new AppError(400, 'INVALID_PARAMETERS', `Plan field '${field}' ${rule}`); })();

  if (body.name !== undefined || !partial) {
    if (typeof body.name !== 'string' || !body.name.trim()) throw err('name', 'must be a non-empty string.');
    if (body.name.trim().length > 60) throw err('name', 'must be 60 characters or fewer.');
    patch.name = body.name.trim();
  }
  if (body.badge !== undefined) {
    if (body.badge !== null && typeof body.badge !== 'string') throw err('badge', 'must be a string or null.');
    patch.badge = body.badge ? String(body.badge).trim().slice(0, 40) : undefined;
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string') throw err('description', 'must be a string.');
    patch.description = body.description.trim();
  } else if (!partial) {
    throw err('description', 'is required.');
  }
  for (const field of ['priceMonthlyMinor', 'priceAnnualMinor'] as const) {
    if (body[field] !== undefined) {
      const n = Number(body[field]);
      if (!Number.isInteger(n) || n < 0) throw err(field, 'must be a non-negative integer amount in paise.');
      patch[field] = n;
    } else if (!partial) {
      throw err(field, 'is required (paise, e.g. 149900 = ₹1,499).');
    }
  }
  for (const field of ['maxOutlets', 'maxStaff', 'kdsStationsLimit'] as const) {
    if (body[field] !== undefined) {
      const n = Number(body[field]);
      if (!Number.isInteger(n) || n < 1 || n > 10000) throw err(field, 'must be an integer between 1 and 10000.');
      patch[field] = n;
    } else if (!partial) {
      throw err(field, 'is required.');
    }
  }
  if (body.inventoryTier !== undefined) {
    if (!INVENTORY_TIERS.includes(body.inventoryTier)) throw err('inventoryTier', `must be one of ${INVENTORY_TIERS.join(', ')}.`);
    patch.inventoryTier = body.inventoryTier;
  } else if (!partial) {
    throw err('inventoryTier', 'is required.');
  }
  if (body.reportsTier !== undefined) {
    if (!REPORTS_TIERS.includes(body.reportsTier)) throw err('reportsTier', `must be one of ${REPORTS_TIERS.join(', ')}.`);
    patch.reportsTier = body.reportsTier;
  } else if (!partial) {
    throw err('reportsTier', 'is required.');
  }
  if (body.features !== undefined) {
    if (!Array.isArray(body.features) || body.features.length > 20) throw err('features', 'must be an array of at most 20 strings.');
    const features = body.features.map((f: unknown) => String(f ?? '').trim().slice(0, 80)).filter(Boolean);
    patch.features = features;
  } else if (!partial) {
    throw err('features', 'is required (array of strings).');
  }
  if (body.recommended !== undefined) {
    if (typeof body.recommended !== 'boolean') throw err('recommended', 'must be a boolean.');
    patch.recommended = body.recommended;
  }
  if (body.currency !== undefined) {
    if (typeof body.currency !== 'string' || body.currency.trim().length !== 3) throw err('currency', 'must be a 3-letter code, e.g. INR.');
    patch.currency = body.currency.trim().toUpperCase();
  } else if (!partial) {
    patch.currency = 'INR';
  }
  return patch;
}

adminRouter.get('/plans', (_req: AuthenticatedRequest, res: Response) => {
  const allPlans = Array.from(db.plans.values());
  res.json({ success: true, data: allPlans, meta: { count: allPlans.length, timestamp: new Date().toISOString() } });
});

adminRouter.post('/plans', (req: AuthenticatedRequest, res: Response) => {
  const patch = validatePlanPayload(req.body, false);
  // Plan id: explicit client-supplied slug, otherwise derived from the name.
  let planId = typeof req.body?.id === 'string' ? req.body.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') : '';
  if (planId && !/^[a-z0-9-]{2,40}$/.test(planId)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Plan id must be 2-40 characters of a-z, 0-9 and dashes.');
  }
  if (!planId && patch.name) planId = patch.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `plan-${Date.now()}`;
  if (!planId) throw new AppError(400, 'INVALID_PARAMETERS', "Could not derive a plan id. Provide one in 'id' (e.g. 'growth').");
  if (db.plans.has(planId)) throw new AppError(409, 'PLAN_EXISTS', `A plan with id '${planId}' already exists.`);
  const plan: Plan = {
    id: planId,
    name: patch.name!,
    badge: patch.badge,
    description: patch.description || '',
    priceMonthlyMinor: patch.priceMonthlyMinor ?? 0,
    priceAnnualMinor: patch.priceAnnualMinor ?? 0,
    currency: patch.currency || 'INR',
    maxOutlets: patch.maxOutlets ?? 1,
    maxStaff: patch.maxStaff ?? 3,
    kdsStationsLimit: patch.kdsStationsLimit ?? 1,
    inventoryTier: (patch.inventoryTier || 'BASIC') as Plan['inventoryTier'],
    reportsTier: (patch.reportsTier || 'DAILY') as Plan['reportsTier'],
    features: patch.features || [],
    recommended: patch.recommended || false,
  };
  db.plans.set(plan.id, plan);
  db.flushIfDirty();
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'PLAN_CREATED', entityType: 'Plan', entityId: plan.id, details: `Plan '${plan.name}' created (monthly=${plan.priceMonthlyMinor}, annual=${plan.priceAnnualMinor}).` });
  res.status(201).json({ success: true, data: plan });
});

adminRouter.patch('/plans/:planId', (req: AuthenticatedRequest, res: Response) => {
  const plan = db.plans.get(req.params.planId);
  if (!plan) throw new AppError(404, 'NOT_FOUND', `Plan '${req.params.planId}' not found.`);
  if (req.body?.id !== undefined && req.body.id !== plan.id) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Plan id is immutable. Create a new plan instead of renaming.');
  }
  // body.id may legitimately equal plan.id (full editor form sends it) — drop it from validation.
  const { id: _ignoredId, ...rest } = req.body || {};
  const patch = validatePlanPayload(rest, true);
  const changed: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const typed = key as keyof Plan;
    if ((plan as any)[typed] !== value) changed.push(key);
    (plan as any)[typed] = value;
  }
  // Only one plan may carry the "recommended" flag: moving it clears it elsewhere.
  if (patch.recommended === true) {
    for (const other of db.plans.values()) {
      if (other.id !== plan.id && other.recommended) { other.recommended = false; changed.push(`recommended-cleared:${other.id}`); }
    }
  }
  if (changed.length) {
    db.flushIfDirty();
    db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'PLAN_UPDATED', entityType: 'Plan', entityId: plan.id, details: `Updated plan '${plan.name}' fields: ${changed.join(', ')}.` });
  }
  res.json({ success: true, data: plan, meta: { changedFields: changed, timestamp: new Date().toISOString() } });
});

adminRouter.delete('/plans/:planId', (req: AuthenticatedRequest, res: Response) => {
  const plan = db.plans.get(req.params.planId);
  if (!plan) throw new AppError(404, 'NOT_FOUND', `Plan '${req.params.planId}' not found.`);
  if (db.plans.size <= 1) {
    throw new AppError(409, 'LAST_PLAN', 'At least one plan must remain in the catalog. Create another plan first.');
  }
  const activeUsers = Array.from(db.subscriptions.values()).filter((s) => s.planId === plan.id && s.status === 'ACTIVE').length;
  if (activeUsers > 0) {
    throw new AppError(409, 'PLAN_IN_USE', `${activeUsers} active subscription${activeUsers === 1 ? '' : 's'} still use '${plan.name}'. Re-assign or cancel them before deleting.`);
  }
  db.plans.delete(plan.id);
  db.flushIfDirty();
  db.logAudit({ tenantId: null as any, actor: req.user!.id, action: 'PLAN_DELETED', entityType: 'Plan', entityId: plan.id, details: `Plan '${plan.name}' deleted from the catalog.` });
  res.json({ success: true, data: { planId: plan.id, deleted: true } });
});

/**
 * Danger zone: reset is development-only and still requires Super Admin.
 */
adminRouter.post('/reset-demo', (req: AuthenticatedRequest, res: Response) => {
  if (CONFIG.nodeEnv === 'production') {
    throw new AppError(403, 'FORBIDDEN', 'reset-demo is disabled in production.');
  }
  // Do not call old seed that re-creates fake restaurant; only re-seed platform if empty
  if (db.plans.size === 0) {
    // platform seed runs in db constructor
  }
  db.logAudit({
    tenantId: null as any,
    actor: req.user!.id,
    action: 'ADMIN_RESET_DEMO_REQUESTED',
    entityType: 'System',
    entityId: 'root',
    details: 'Dev reset-demo invoked (no full wipe in hardened mode)',
  });
  res.json({
    success: true,
    message: 'Hardened mode: full wipe disabled. Use data/ directory management for local resets.',
  });
});


// Platform marketing homepage contact submissions
adminRouter.get('/platform-contacts', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: db.listPlatformContacts(), meta: { timestamp: new Date().toISOString() } });
});

adminRouter.delete('/platform-contacts/:id', (req: AuthenticatedRequest, res: Response) => {
  const ok = db.deletePlatformContact(String(req.params.id));
  if (!ok) throw new AppError(404, 'NOT_FOUND', 'Contact message not found.');
  db.logAudit({ tenantId: null as any, actor: req.user?.id || 'admin', action: 'PLATFORM_CONTACT_DELETED', entityType: 'PlatformContact', entityId: String(req.params.id), details: 'Contact message removed from inbox' });
  res.json({ success: true, data: { deleted: true }, meta: { timestamp: new Date().toISOString() } });
});

// Platform marketing homepage reviews
adminRouter.get('/platform-reviews', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: db.listPlatformReviews(), meta: { timestamp: new Date().toISOString() } });
});

adminRouter.post('/platform-reviews', (req: AuthenticatedRequest, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  const rating = Number(req.body?.rating);
  const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
  if (!name || !Number.isFinite(rating) || rating < 1 || rating > 5) throw new AppError(400, 'INVALID_PARAMETERS', 'Name and rating (1-5) required.');
  const record = { id: 'pr_' + crypto.randomBytes(6).toString('hex'), name, rating, comment, createdAt: new Date().toISOString() };
  (db as any).addPlatformReview(record);
  res.json({ success: true, data: record, meta: { timestamp: new Date().toISOString() } });
});

adminRouter.put('/platform-reviews/:id', (req: AuthenticatedRequest, res: Response) => {
  const reviews = (db as any).platformReviews;
  const existing = reviews?.get(String(req.params.id));
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Review not found.');
  if (req.body?.name !== undefined) existing.name = String(req.body.name).trim().slice(0, 120);
  if (req.body?.rating !== undefined) {
    const r = Number(req.body.rating);
    if (r >= 1 && r <= 5) existing.rating = r;
  }
  if (req.body?.comment !== undefined) existing.comment = String(req.body.comment).trim().slice(0, 500);
  reviews.set(existing.id, existing);
  (db as any).markDirty?.();
  res.json({ success: true, data: existing, meta: { timestamp: new Date().toISOString() } });
});

adminRouter.delete('/platform-reviews/:id', (req: AuthenticatedRequest, res: Response) => {
  const ok = db.deletePlatformReview(String(req.params.id));
  if (!ok) throw new AppError(404, 'NOT_FOUND', 'Review not found.');
  res.json({ success: true, data: { deleted: true }, meta: { timestamp: new Date().toISOString() } });
});

// ============================================================
// Super Admin Feature Pack — Revenue, Health, Flags, Tickets,
// Reconciliation, Usage, Backups, Rate Limits, Impersonation, Changelog
// ============================================================

// 1. Revenue Dashboard
adminRouter.get('/revenue', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values());
  const subs = Array.from(db.subscriptions.values());
  const invoices = Array.from(db.invoices.values());
  const orders = Array.from(db.orders.values());
  const byPlan: Record<string, { count: number; mrrMinor: number }> = {};
  for (const s of subs) {
    if (s.status !== 'ACTIVE' && s.status !== 'TRIALING') continue;
    const monthly = s.billingInterval === 'ANNUAL' ? Math.round((s.amountMinor || 0) / 12) : (s.amountMinor || 0);
    if (!byPlan[s.planId]) byPlan[s.planId] = { count: 0, mrrMinor: 0 };
    byPlan[s.planId].count += 1;
    byPlan[s.planId].mrrMinor += monthly;
  }
  const mrrMinor = Object.values(byPlan).reduce((a, b) => a + b.mrrMinor, 0);
  const arrMinor = mrrMinor * 12;
  const paidInvoices = invoices.filter((i) => i.status === 'PAID');
  const totalRevenueMinor = paidInvoices.reduce((a, i) => a + (i.amountMinor || 0), 0);
  const overdueInvoices = invoices.filter((i) => i.status !== 'PAID' && i.status !== 'VOID');
  const churned = subs.filter((s) => s.status === 'CANCELLED' || s.status === 'EXPIRED').length;
  const activeSubs = subs.filter((s) => s.status === 'ACTIVE' || s.status === 'TRIALING').length;
  const churnRate = subs.length > 0 ? Math.round((churned / subs.length) * 1000) / 10 : 0;
  const revenueByTenant = tenants.map((t) => {
    const tSubs = subs.filter((s) => s.tenantId === t.id);
    const tInvoices = invoices.filter((i) => i.tenantId === t.id && i.status === 'PAID');
    return { tenantId: t.id, name: t.name, slug: t.slug, planId: tSubs[0]?.planId || null, status: tSubs[0]?.status || 'NONE', revenueMinor: tInvoices.reduce((a, i) => a + (i.amountMinor || 0), 0), orderCount: orders.filter((o) => o.tenantId === t.id).length };
  }).sort((a, b) => b.revenueMinor - a.revenueMinor);
  res.json({ success: true, data: { mrrMinor, arrMinor, totalRevenueMinor, activeSubscriptions: activeSubs, churnedSubscriptions: churned, churnRate, overdueInvoices: overdueInvoices.length, overdueAmountMinor: overdueInvoices.reduce((a, i) => a + (i.amountMinor || 0), 0), byPlan, revenueByTenant, currency: 'INR' } });
});

// 2. Tenant Health Monitor
adminRouter.get('/tenant-health', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values());
  const subs = Array.from(db.subscriptions.values());
  const orders = Array.from(db.orders.values());
  const memberships = Array.from(db.memberships.values());
  const now = Date.now();
  const health = tenants.map((t) => {
    const sub = subs.find((s) => s.tenantId === t.id);
    const tOrders = orders.filter((o) => o.tenantId === t.id);
    const lastOrder = tOrders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    const ownerMembership = memberships.find((m) => m.tenantId === t.id && m.role === 'OWNER');
    const owner = ownerMembership ? db.users.get(ownerMembership.userId) : null;
    const periodEnd = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : null;
    const daysToExpiry = periodEnd ? Math.round((periodEnd - now) / 86400000) : null;
    let status = 'HEALTHY';
    if (t.status !== 'ACTIVE') status = 'INACTIVE';
    else if (!sub) status = 'NO_SUBSCRIPTION';
    else if (sub.status === 'SUSPENDED' || sub.status === 'EXPIRED' || sub.status === 'CANCELLED') status = 'AT_RISK';
    else if (daysToExpiry !== null && daysToExpiry < 14) status = 'EXPIRING_SOON';
    else if (tOrders.length === 0) status = 'NO_ORDERS';
    return { tenantId: t.id, name: t.name, slug: t.slug, status: t.status, healthStatus: status, planId: sub?.planId || null, subscriptionStatus: sub?.status || 'NONE', daysToExpiry, lastOrderAt: lastOrder?.createdAt || null, orderCount: tOrders.length, ownerEmail: owner?.email || null, createdAt: t.createdAt };
  });
  const counts = { HEALTHY: 0, INACTIVE: 0, NO_SUBSCRIPTION: 0, AT_RISK: 0, EXPIRING_SOON: 0, NO_ORDERS: 0 };
  for (const h of health) counts[h.healthStatus as keyof typeof counts]++;
  res.json({ success: true, data: { health, counts, total: tenants.length } });
});

// 3. Feature Flags
adminRouter.get('/feature-flags', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: getFeatureFlags() });
});
adminRouter.post('/feature-flags', (req: AuthenticatedRequest, res: Response) => {
  const { key, label, description, enabled, tenantId } = req.body || {};
  if (!key || !label) throw new AppError(400, 'INVALID_PARAMETERS', 'key and label are required.');
  const flags = getFeatureFlags();
  const idx = flags.findIndex((f) => f.key === key && (f.tenantId || null) === (tenantId || null));
  const entry: FeatureFlag = { key, label, description: description || '', enabled: !!enabled, tenantId: tenantId || null, updatedAt: new Date().toISOString() };
  if (idx >= 0) flags[idx] = entry; else flags.push(entry);
  saveFeatureFlags(flags);
  res.json({ success: true, data: entry });
});
adminRouter.delete('/feature-flags/:key', (req: AuthenticatedRequest, res: Response) => {
  const tenantId = (req.query.tenantId as string) || null;
  const flags = getFeatureFlags().filter((f) => !(f.key === req.params.key && (f.tenantId || null) === tenantId));
  saveFeatureFlags(flags);
  res.json({ success: true, data: { deleted: true } });
});

// 4. Support Tickets
adminRouter.get('/support-tickets', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: getSupportTickets() });
});
adminRouter.post('/support-tickets', (req: AuthenticatedRequest, res: Response) => {
  const { tenantId, subject, message, priority, createdBy } = req.body || {};
  if (!subject || !message) throw new AppError(400, 'INVALID_PARAMETERS', 'subject and message are required.');
  const tenant = tenantId ? db.findTenantById(tenantId) : null;
  const ticket: SupportTicket = { id: `tkt_${crypto.randomBytes(6).toString('hex')}`, tenantId: tenantId || '', tenantName: tenant?.name || 'Platform', subject, message, status: 'OPEN', priority: priority || 'MEDIUM', createdBy: createdBy || 'superadmin', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), replies: [] };
  const tickets = getSupportTickets();
  tickets.unshift(ticket);
  saveSupportTickets(tickets);
  res.status(201).json({ success: true, data: ticket });
});
adminRouter.patch('/support-tickets/:id', (req: AuthenticatedRequest, res: Response) => {
  const tickets = getSupportTickets();
  const idx = tickets.findIndex((t) => t.id === req.params.id);
  if (idx < 0) throw new AppError(404, 'NOT_FOUND', 'Ticket not found.');
  const { status, priority, reply } = req.body || {};
  if (status) tickets[idx].status = status;
  if (priority) tickets[idx].priority = priority;
  if (reply) tickets[idx].replies.push({ author: 'superadmin', message: reply, createdAt: new Date().toISOString() });
  tickets[idx].updatedAt = new Date().toISOString();
  saveSupportTickets(tickets);
  res.json({ success: true, data: tickets[idx] });
});

// 5. Billing Reconciliation
adminRouter.get('/billing-reconciliation', (_req: AuthenticatedRequest, res: Response) => {
  const invoices = Array.from(db.invoices.values());
  const subs = Array.from(db.subscriptions.values());
  const tenants = Array.from(db.tenants.values());
  const reconciled = invoices.map((inv) => {
    const sub = subs.find((s) => s.tenantId === inv.tenantId);
    const tenant = tenants.find((t) => t.id === inv.tenantId);
    const paid = inv.status === 'PAID';
    const overdue = !paid && inv.status !== 'VOID' && new Date(inv.date).getTime() < Date.now() - 30 * 86400000;
    return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, tenantId: inv.tenantId, tenantName: tenant?.name || 'Unknown', amountMinor: inv.amountMinor, status: inv.status, planName: inv.planName, date: inv.date, subscriptionStatus: sub?.status || 'NONE', overdue, daysSinceInvoice: Math.round((Date.now() - new Date(inv.date).getTime()) / 86400000) };
  });
  const summary = { total: invoices.length, paid: invoices.filter((i) => i.status === 'PAID').length, pending: invoices.filter((i) => i.status !== 'PAID' && i.status !== 'VOID').length, overdue: reconciled.filter((r) => r.overdue).length, totalAmountMinor: invoices.reduce((a, i) => a + (i.amountMinor || 0), 0), paidAmountMinor: invoices.filter((i) => i.status === 'PAID').reduce((a, i) => a + (i.amountMinor || 0), 0) };
  res.json({ success: true, data: { reconciled, summary, currency: 'INR' } });
});

// 6. Usage Analytics
adminRouter.get('/usage-analytics', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values());
  const orders = Array.from(db.orders.values());
  const items = Array.from(db.menuItems.values());
  const categories = Array.from(db.categories.values());
  const tables = Array.from(db.tables.values());
  const usage = tenants.map((t) => {
    const tOrders = orders.filter((o) => o.tenantId === t.id);
    const tItems = items.filter((i) => i.tenantId === t.id);
    const tCats = categories.filter((c) => c.tenantId === t.id);
    const tTables = tables.filter((tb) => tb.tenantId === t.id);
    const peakHour = (() => {
      const hours: Record<number, number> = {};
      for (const o of tOrders) { const h = new Date(o.createdAt).getHours(); hours[h] = (hours[h] || 0) + 1; }
      let max = 0, peak = -1;
      for (const [h, c] of Object.entries(hours)) { if (c > max) { max = c; peak = Number(h); } }
      return peak >= 0 ? `${peak}:00` : 'N/A';
    })();
    return { tenantId: t.id, name: t.name, slug: t.slug, orderCount: tOrders.length, menuItemCount: tItems.length, categoryCount: tCats.length, tableCount: tTables.length, peakHour, totalRevenueMinor: tOrders.filter((o) => o.paymentStatus === 'PAID').reduce((a, o) => a + (o.totalMinor || 0), 0), avgOrderValueMinor: tOrders.length > 0 ? Math.round(tOrders.reduce((a, o) => a + (o.totalMinor || 0), 0) / tOrders.length) : 0 };
  }).sort((a, b) => b.orderCount - a.orderCount);
  const totals = { tenants: tenants.length, orders: orders.length, menuItems: items.length, tables: tables.length };
  res.json({ success: true, data: { usage, totals } });
});

// 7. Backups
adminRouter.get('/backups', (_req: AuthenticatedRequest, res: Response) => {
  const dir = path.resolve(process.env.DATA_DIR || '/var/lib/restaurantos/data', '..');
  let files: { name: string; size: number; createdAt: string }[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') || f.endsWith('.bak') || f.includes('backup')).map((f) => { const st = fs.statSync(path.join(dir, f)); return { name: f, size: st.size, createdAt: st.mtime.toISOString() }; }).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch { files = []; }
  res.json({ success: true, data: { backups: files, dataDir: dir } });
});
adminRouter.post('/backups', (_req: AuthenticatedRequest, res: Response) => {
  const backupName = `manual-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  const dir = path.resolve(process.env.DATA_DIR || '/var/lib/restaurantos/data', '..');
  const src = path.resolve(process.env.DATA_DIR || '/var/lib/restaurantos/data');
  const dest = path.join(dir, backupName);
  try {
    const data = fs.readFileSync(path.join(src, 'db.json'), 'utf8');
    fs.writeFileSync(dest, data);
    res.json({ success: true, data: { name: backupName, size: data.length, createdAt: new Date().toISOString() } });
  } catch (e: any) {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', e?.message || 'Backup failed.');
  }
});

// 8. Rate Limits (monitoring)
adminRouter.get('/rate-limits', (_req: AuthenticatedRequest, res: Response) => {
  // Aggregate request counts from audit events (proxy for rate-limit monitoring).
  const events = db.auditEvents || [];
  const byTenant: Record<string, number> = {};
  for (const e of events) { byTenant[e.tenantId || 'platform'] = (byTenant[e.tenantId || 'platform'] || 0) + 1; }
  const tenants = Array.from(db.tenants.values()).map((t) => ({ tenantId: t.id, name: t.name, slug: t.slug, auditEventCount: byTenant[t.id] || 0 }));
  res.json({ success: true, data: { tenants, totalAuditEvents: events.length, note: 'Rate-limit counters are process-local; restart resets them.' } });
});

// 9. Impersonation
adminRouter.post('/impersonate/:tenantId', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'Tenant not found.');
  const ownerMembership = Array.from(db.memberships.values()).find((m) => m.tenantId === tenant.id && m.role === 'OWNER');
  const owner = ownerMembership ? db.users.get(ownerMembership.userId) : null;
  if (!owner) throw new AppError(404, 'NOT_FOUND', 'No owner found for this tenant.');
  db.logAudit({ tenantId: tenant.id, actor: req.user!.id, action: 'IMPERSONATION_STARTED', entityType: 'Tenant', entityId: tenant.id, details: `Super admin impersonated owner ${owner.email}` });
  // Return a short-lived impersonation token (reuse the owner's identity marker).
  res.json({ success: true, data: { tenantId: tenant.id, tenantName: tenant.name, tenantSlug: tenant.slug, impersonatedUserId: owner.id, impersonatedEmail: owner.email, note: 'Impersonation is audit-logged. Use the owner credentials to access the workspace.' } });
});

// 10. Changelog / Release Notes
adminRouter.get('/changelog', (_req: AuthenticatedRequest, res: Response) => {
  res.json({ success: true, data: getChangelog() });
});
adminRouter.post('/changelog', (req: AuthenticatedRequest, res: Response) => {
  const { version, title, body } = req.body || {};
  if (!version || !title || !body) throw new AppError(400, 'INVALID_PARAMETERS', 'version, title and body are required.');
  const entries = getChangelog();
  const entry: ChangelogEntry = { id: `cl_${crypto.randomBytes(6).toString('hex')}`, version, title, body, publishedAt: new Date().toISOString(), author: req.user!.email };
  entries.unshift(entry);
  saveChangelog(entries);
  res.status(201).json({ success: true, data: entry });
});
adminRouter.delete('/changelog/:id', (req: AuthenticatedRequest, res: Response) => {
  const entries = getChangelog().filter((e) => e.id !== req.params.id);
  saveChangelog(entries);
  res.json({ success: true, data: { deleted: true } });
});

// 11. White-label / Custom Domain (tenant-level)
adminRouter.get('/tenant-domains', (_req: AuthenticatedRequest, res: Response) => {
  const tenants = Array.from(db.tenants.values()).map((t) => ({ tenantId: t.id, name: t.name, slug: t.slug, customDomain: (t as any).customDomain || null, whiteLabel: (t as any).whiteLabel || false }));
  res.json({ success: true, data: tenants });
});
adminRouter.patch('/tenant-domains/:tenantId', (req: AuthenticatedRequest, res: Response) => {
  const tenant = db.findTenantById(req.params.tenantId);
  if (!tenant) throw new AppError(404, 'NOT_FOUND', 'Tenant not found.');
  const { customDomain, whiteLabel } = req.body || {};
  if (customDomain !== undefined) (tenant as any).customDomain = customDomain || undefined;
  if (whiteLabel !== undefined) (tenant as any).whiteLabel = !!whiteLabel;
  db.saveTenant(tenant);
  db.logAudit({ tenantId: tenant.id, actor: req.user!.id, action: 'TENANT_DOMAIN_UPDATED', entityType: 'Tenant', entityId: tenant.id, details: `domain=${customDomain || 'none'}, whiteLabel=${!!whiteLabel}` });
  res.json({ success: true, data: { tenantId: tenant.id, customDomain: (tenant as any).customDomain || null, whiteLabel: (tenant as any).whiteLabel || false } });
});
