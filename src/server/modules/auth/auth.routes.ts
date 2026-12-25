/**
 * Authentication & Identity Routes
 * Secure registration, login, session, password reset.
 */

import { Router, Response } from 'express';
import crypto from 'crypto';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import {
  AuthenticatedRequest,
  authenticate,
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAccessToken,
} from '../../middleware/auth';
import { rateLimiter } from '../../middleware/rate-limiter';
import { manualPaymentDetail } from '../payments/payments.routes';

/**
 * The signed-in owner's latest manual-QR checkout order that still needs platform
 * action. Returned by /auth/login and /auth/me so a fresh tab (empty sessionStorage)
 * still lands on the simple homepage instead of looping through pricing/checkout —
 * only submitted orders count; a CREATED order the owner never submitted must stay
 * reachable from checkout so they can finish paying.
 */
function latestPendingCheckout(userId: string) {
  const now = Date.now();
  const order = Array.from(db.checkoutOrders.values())
    .filter((o) =>
      o.userId === userId &&
      (o.status === 'REVIEW_REJECTED' ||
        (o.status === 'PENDING_REVIEW' && (!o.reviewExpiresAt || Date.parse(o.reviewExpiresAt) > now)))
    )
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (!order) return null;
  return {
    orderId: order.id,
    status: order.status,
    paymentSubmittedAt: order.paymentSubmittedAt || null,
    reviewExpiresAt: order.reviewExpiresAt || null,
    reviewNote: order.reviewNote || null,
    ...manualPaymentDetail(order),
  };
}

export const authRouter = Router();

function isLoopbackIp(ip: string | undefined): boolean {
  const v = String(ip || '').replace('::ffff:', '').trim();
  return v === '127.0.0.1' || v === '::1' || v === 'localhost' || v === '';
}

authRouter.post('/local-desktop-session', (req, res) => {
  if (!CONFIG.localDesktop) {
    throw new AppError(404, 'NOT_FOUND', 'API endpoint not found.');
  }
  if (!isLoopbackIp(req.ip) && !isLoopbackIp(req.socket?.remoteAddress)) {
    throw new AppError(403, 'FORBIDDEN', 'Local desktop session is only available on this device.');
  }

  const email = 'owner@local.restaurantos';
  let user = db.findUserByEmail(email);
  if (!user) {
    user = db.createUser({
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      email,
      fullName: 'Restaurant Owner',
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      isPlatformAdmin: false,
      createdAt: new Date().toISOString(),
    } as any);
  }

  const existing = db.getMembershipsForUser(user.id).find((m) => m.tenantId);
  let tenant = existing?.tenantId ? db.findTenantById(existing.tenantId) : undefined;
  let membership = existing;
  if (!tenant || !membership) {
    const name = 'My Restaurant';
    const base = 'my-restaurant';
    let slug = base;
    let n = 1;
    while (db.findTenantBySlug(slug)) { slug = `${base}-${++n}`; }
    const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
    tenant = db.createTenant({
      id: tenantId,
      name,
      slug,
      planId: 'starter',
      subscriptionStatus: 'ACTIVE',
      ownerId: user.id,
      settings: { name, slug, currency: 'INR', gstEnabled: true, serviceChargeEnabled: false, defaultTaxRatePercent: 5 },
      createdAt: new Date().toISOString(),
    } as any);
    membership = { id: `mem_${crypto.randomBytes(6).toString('hex')}`, tenantId, userId: user.id, role: 'OWNER' as const };
    db.addMembership(membership);
  }

  const memberships = db.getMembershipsForUser(user.id);
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    tenantId: tenant.id,
    role: membership.role,
    isPlatformAdmin: Boolean(user.isPlatformAdmin),
  });

  res.json({
    success: true,
    data: {
      token,
      user: { id: user.id, email: user.email, fullName: user.fullName, phone: (user as any).phone || null, isPlatformAdmin: false },
      memberships: memberships.map((m) => ({
        id: m.id,
        tenantId: m.tenantId,
        role: m.role,
        tenant: db.findTenantById(m.tenantId) || null,
      })),
    },
  });
});

const loginLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 20 });

// Desktop/local mode: auto session for single-machine restaurant owner (no signup/login UI).
authRouter.post('/desktop-session', (req, res) => {
  const desktop = process.env.DESKTOP_MODE === '1' || process.env.APP_MODE === 'desktop' || process.env.LOCAL_DESKTOP === '1';
  const host = String(req.hostname || req.ip || '');
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '::ffff:127.0.0.1';
  if (!desktop || !isLocal) {
    throw new AppError(403, 'FORBIDDEN', 'Desktop session is only available in local desktop mode.');
  }
  const email = 'owner@local.restaurantos';
  let user = db.findUserByEmail(email);
  if (!user) {
    user = db.createUser({
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      email,
      fullName: 'Restaurant Owner',
      passwordHash: db.hashPassword(crypto.randomBytes(24).toString('hex')),
      isPlatformAdmin: false,
      createdAt: new Date().toISOString(),
    } as any);
  }
  let membership = db.getMembershipsForUser(user.id).find((m) => (m as any).tenantId) as any;
  if (!membership) {
    const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
    const baseSlug = 'my-restaurant';
    const slug = db.findTenantBySlug(baseSlug) ? `my-restaurant-${Date.now().toString().slice(-4)}` : baseSlug;
    const tenant = db.createTenant({
      id: tenantId,
      name: 'My Restaurant',
      slug,
      planId: 'starter',
      subscriptionStatus: 'ACTIVE',
      ownerId: user.id,
      settings: { name: 'My Restaurant', slug, currency: 'INR', gstEnabled: true, serviceChargeEnabled: false, defaultTaxRatePercent: 5 },
      createdAt: new Date().toISOString(),
    } as any);
    membership = { id: `mem_${crypto.randomBytes(6).toString('hex')}`, tenantId: tenant.id, userId: user.id, role: 'OWNER' as const };
    db.addMembership(membership as any);
  }
  const tenant = db.findTenantById((membership as any).tenantId);
  const token = signAccessToken({ sub: user.id, email: user.email, tenantId: tenant?.id || null as any, role: (membership as any).role || 'OWNER', isPlatformAdmin: false });
  setAuthCookie(res, token);
  res.json({ success: true, data: { token, user: { id: user.id, email: user.email, fullName: user.fullName, isPlatformAdmin: false }, memberships: [{ ...membership, tenant }], tenant } });
});

authRouter.post('/bootstrap-workspace', authenticate, requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const existing = db.getMembershipsForUser(user.id).find((m) => m.tenantId);
  if (existing) {
    const tenant = db.findTenantById(existing.tenantId);
    return res.json({ success: true, data: { tenant, membership: existing, alreadyExisted: true } });
  }
  const name = String(req.body?.restaurantName || `${user.fullName || 'My'} Restaurant`).trim().slice(0, 80) || 'My Restaurant';
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'restaurant';
  let slug = base;
  let n = 1;
  while (db.findTenantBySlug(slug)) { slug = `${base}-${++n}`; }
  const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
  const tenant = db.createTenant({
    id: tenantId,
    name,
    slug,
    planId: 'starter',
    subscriptionStatus: 'ACTIVE',
    ownerId: user.id,
    settings: { name, slug, currency: 'INR', gstEnabled: true, serviceChargeEnabled: false, defaultTaxRatePercent: 5 },
    createdAt: new Date().toISOString(),
  } as any);
  const membership = { id: `mem_${crypto.randomBytes(6).toString('hex')}`, tenantId, userId: user.id, role: 'OWNER' as const };
  db.addMembership(membership);
  db.saveProvisioningJob({
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    checkoutOrderId: 'free_open_source',
    tenantId,
    restaurantName: name,
    restaurantSlug: slug,
    status: 'SUCCEEDED',
    attempt: 1,
    lastError: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as any);
  res.status(201).json({ success: true, data: { tenant, membership, alreadyExisted: false } });
});

authRouter.post('/register', (req, res) => {
  const { email, fullName, phone, password } = req.body;

  if (!email || !fullName || !password) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Email, full name, and password are required.');
  }

  if (typeof password !== 'string' || password.length < 8) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Password must be at least 8 characters.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'A valid email address is required.');
  }

  const existing = db.findUserByEmail(normalizedEmail);
  if (existing) {
    throw new AppError(409, 'INVALID_PARAMETERS', 'An account with this email already exists.');
  }

  const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const passwordHash = db.hashPassword(password);

  const user = {
    id: userId,
    email: normalizedEmail,
    fullName: String(fullName).trim(),
    phone: phone ? String(phone).trim() : '',
    isPlatformAdmin: false,
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  db.createUser(user);
  db.logAudit({
    tenantId: null as any,
    actor: userId,
    action: 'USER_REGISTERED',
    entityType: 'User',
    entityId: userId,
    details: `New account registered: ${normalizedEmail}`,
  });

  const token = signAccessToken(user);
  const { passwordHash: _, ...safeUser } = user;

  // Same token ALSO lands in an HttpOnly cookie: the browser keeps replaying the
  // session after a page reload even if the client-side storage is cleared.
  setAuthCookie(res, token);
  res.status(201).json({
    success: true,
    data: {
      user: safeUser,
      token,
      memberships: [],
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

authRouter.post('/login', loginLimiter, (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Email and password are required.');
  }

  const user = db.findUserByEmail(String(email).trim().toLowerCase());
  if (!user || !user.passwordHash || !db.verifyPassword(password, user.passwordHash)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password.');
  }

  // A platform operator can suspend an account (abuse / unpaid). Suspended accounts
  // keep their data but cannot sign in until the suspension is lifted.
  if ((user as any).suspendedAt) {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Please contact RestaurantOS support.');
  }

  const token = signAccessToken(user);
  const memberships = db.getMembershipsForUser(user.id);
  const { passwordHash: _, ...safeUser } = user;

  db.logAudit({
    tenantId: memberships[0]?.tenantId ?? (null as any),
    actor: user.id,
    action: 'USER_LOGIN',
    entityType: 'User',
    entityId: user.id,
    details: 'Successful login',
  });

  setAuthCookie(res, token);
  res.json({
    success: true,
    data: {
      user: safeUser,
      token,
      memberships: memberships.map((m) => ({
        id: m.id,
        tenantId: m.tenantId,
        role: m.role,
        tenant: db.findTenantById(m.tenantId) || null,
      })),
      // Pre-approval accounts: where a submitted payment stands, so the client can
      // keep the owner on the simple homepage without relying on browser storage.
      pendingCheckoutOrder: memberships.length === 0 ? latestPendingCheckout(user.id) : null,
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

authRouter.get('/me', authenticate, requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const memberships = db.getMembershipsForUser(user.id);
  res.json({
    success: true,
    data: {
      user,
      memberships: memberships.map((m) => ({
        id: m.id,
        tenantId: m.tenantId,
        role: m.role,
        tenant: db.findTenantById(m.tenantId) || null,
      })),
      pendingCheckoutOrder: memberships.length === 0 ? latestPendingCheckout(user.id) : null,
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

authRouter.patch('/profile', authenticate, requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = db.findUserById(req.user!.id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const { fullName, phone } = req.body || {};
  const updates: string[] = [];
  if (fullName !== undefined) {
    if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 80) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'fullName must be 1-80 characters.');
    }
    user.fullName = fullName.trim();
    updates.push('fullName');
  }
  if (phone !== undefined) {
    if (phone !== null && (typeof phone !== 'string' || phone.length > 24)) {
      throw new AppError(400, 'INVALID_PARAMETERS', 'phone must be a string of at most 24 characters.');
    }
    user.phone = phone ? phone.trim() : '';
    updates.push('phone');
  }
  if (updates.length === 0) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'No valid profile fields supplied.');
  }
  db.users.set(user.id, user);
  db.flushIfDirty();
  db.logAudit({
    tenantId: null as any,
    actor: user.id,
    action: 'USER_PROFILE_UPDATED',
    entityType: 'User',
    entityId: user.id,
    details: `Updated profile: ${updates.join(', ')}`,
  });
  const { passwordHash: _, ...safeUser } = user;
  res.json({ success: true, data: safeUser, meta: { timestamp: new Date().toISOString() } });
});

authRouter.post('/change-password', authenticate, requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = db.findUserById(req.user!.id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'currentPassword and newPassword are required.');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'New password must be at least 8 characters.');
  }
  if (!user.passwordHash || !db.verifyPassword(currentPassword, user.passwordHash)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Current password is incorrect.');
  }
  if (db.verifyPassword(newPassword, user.passwordHash)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'New password must differ from the current password.');
  }
  user.passwordHash = db.hashPassword(newPassword);
  db.users.set(user.id, user);
  db.flushIfDirty();
  db.logAudit({
    tenantId: null as any,
    actor: user.id,
    action: 'USER_PASSWORD_CHANGED',
    entityType: 'User',
    entityId: user.id,
    details: 'Password changed by account owner',
  });
  res.json({ success: true, data: { changed: true }, meta: { timestamp: new Date().toISOString() } });
});

authRouter.post('/logout', authenticate, requireAuth, (req: AuthenticatedRequest, res: Response) => {
  db.logAudit({
    tenantId: null as any,
    actor: req.user!.id,
    action: 'USER_LOGOUT',
    entityType: 'User',
    entityId: req.user!.id,
    details: 'Logout requested',
  });
  clearAuthCookie(res);
  res.json({ success: true, data: { message: 'Logged out' }, meta: { timestamp: new Date().toISOString() } });
});

authRouter.delete('/delete-account', authenticate, requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = db.findUserById(req.user!.id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const memberships = db.getMembershipsForUser(user.id);
  const tenantIds = Array.from(new Set(memberships.map((m) => m.tenantId).filter(Boolean))) as string[];
  for (const tenantId of tenantIds) db.deleteTenantCompletely(tenantId);
  db.users.delete(user.id);
  for (const [tokenId, token] of db.passwordResetTokens) if (token.userId === user.id) db.passwordResetTokens.delete(tokenId);
  for (const [tokenId, token] of db.refreshTokens) if (token.userId === user.id) db.refreshTokens.delete(tokenId);
  db.logAudit({
    tenantId: null as any,
    actor: user.id,
    action: 'USER_ACCOUNT_DELETED',
    entityType: 'User',
    entityId: user.id,
    details: `Account permanently deleted: ${user.email}`,
  });
  clearAuthCookie(res);
  res.json({ success: true, data: { ok: true }, meta: { timestamp: new Date().toISOString() } });
});

authRouter.post('/password-reset/request', loginLimiter, (req, res) => {
  const { email } = req.body;
  if (!email) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Email is required.');
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  if (process.env.NODE_ENV === 'production') {
    // Production has no email delivery channel yet, so a reset token issued here would
    // never reach the user. Respond honestly instead of silently issuing an unusable
    // token; the token flow stays fully available in development for local testing.
    // TODO(infra): flip this branch when an email provider (Resend/SES) is wired in.
    db.logAudit({
      tenantId: null as any,
      actor: normalizedEmail,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: normalizedEmail,
      details: 'Reset unavailable in production (no email provider) — contact-us message returned',
    });
    return res.json({
      success: true,
      data: {
        message: 'Password reset by email is currently unavailable. Please contact us directly (see the Contact page) and our team will restore your access.',
        serviceAvailable: false,
      },
      meta: { timestamp: new Date().toISOString() },
    });
  }
  const user = db.findUserByEmail(normalizedEmail);
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.passwordResetTokens.set(token, { userId: user.id, expiresAt, used: false });
    db.flushIfDirty();
    // CRITICAL: the raw reset token never appears in production logs — anyone with log
    // access could take over an account. In development there is no mail delivery, so
    // printing it is the only way the flow can be exercised locally.
    if (process.env.NODE_ENV === 'production') {
      console.log(`[AUTH] Password reset requested for ${user.email} (token delivered out-of-band, not logged).`);
    }
    db.logAudit({
      tenantId: null as any,
      actor: user.id,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      details: 'Password reset token issued',
    });
  }
  res.json({
    success: true,
    data: { message: 'If an account exists, a reset link has been sent.' },
    meta: { timestamp: new Date().toISOString() },
  });
});

authRouter.post('/password-reset/confirm', loginLimiter, (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword || String(newPassword).length < 8) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Valid token and new password (min 8 chars) required.');
  }
  const record = db.passwordResetTokens.get(token);
  if (!record || record.used || new Date(record.expiresAt) < new Date()) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Invalid or expired reset token.');
  }
  const user = db.findUserById(record.userId);
  if (!user) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Invalid or expired reset token.');
  }
  user.passwordHash = db.hashPassword(newPassword);
  db.users.set(user.id, user);
  record.used = true;
  db.passwordResetTokens.set(token, record);
  db.flushIfDirty();
  db.logAudit({
    tenantId: null as any,
    actor: user.id,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'User',
    entityId: user.id,
    details: 'Password changed via reset token',
  });
  res.json({
    success: true,
    data: { message: 'Password updated successfully.' },
    meta: { timestamp: new Date().toISOString() },
  });
});
