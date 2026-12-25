/**
 * RestaurantOS — Server-Side Authentication & Tenant Isolation Middleware
 * NEVER trusts client-supplied role or tenantId.
 * Derives identity exclusively from verified JWT + membership records.
 */

import { Request, Response, NextFunction } from 'express';
import * as jwtLite from '../lib/jwt-lite';
import { AppError } from '../errors';
import { db } from '../database/db';
import { Role, User } from '../../types';

export interface AuthenticatedRequest extends Request {
  user?: User;
  tenantId?: string;
  role?: Role;
  membershipId?: string;
}

interface JwtPayload {
  sub: string; // userId
  email: string;
  isPlatformAdmin?: boolean;
  iat?: number;
  exp?: number;
}

export function signAccessToken(user: User): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    isPlatformAdmin: !!user.isPlatformAdmin,
  };
  return jwtLite.sign({ ...payload });
}

export function verifyAccessToken(token: string): JwtPayload {
  return jwtLite.verify(token) as unknown as JwtPayload;
}

/**
 * Cookie name for the HttpOnly session cookie. Cookies are the default identity
 * channel; the Authorization header remains a first-class fallback for desktop
 * (packaged exe) clients and existing stored sessions.
 */
export const AUTH_COOKIE_NAME = 'restaurantos_token';

/** JWT access-token TTL (seconds) — keep in sync with the cookie Max-Age. */
export const ACCESS_TOKEN_MAX_AGE_SECONDS = 8 * 3600;

/**
 * Parse a req.headers.cookie string into name/value pairs without adding the
 * cookie-parser dependency — we only ever need this one name.
 */
function readCookieValue(headers: Request['headers'], name: string): string | undefined {
  const raw = headers.cookie;
  if (typeof raw !== 'string') return undefined;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq !== -1 && trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return undefined;
}

/**
 * Authenticates the request. Does NOT inject defaults.
 * Sets req.user if a valid token is present (Authorization header first, then
 * the HttpOnly session cookie).
 *
 * This middleware NEVER rejects the request itself: it runs globally, so a
 * stale/invalid session cookie used to return 401 JSON for EVERY path —
 * including the HTML app shell, the public guest QR menu and the login
 * endpoint itself (a permanent lockout until the cookie was cleared by hand).
 * Invalid cookie tokens are dropped (cookie cleared) and the request continues
 * unauthenticated; every protected route carries its own requireAuth /
 * requireRole / explicit !req.user guard, which still returns the proper 401.
 */
export function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  // A Bearer header always wins over the cookie so stale cookies can never
  // shadow a fresh desktop token.
  const fromHeader = !!authHeader && authHeader.startsWith('Bearer ');
  const token = fromHeader ? authHeader.substring(7) : readCookieValue(req.headers, AUTH_COOKIE_NAME);

  if (token) {
    try {
      const payload = verifyAccessToken(token);
      const user = db.findUserById(payload.sub);
      if (user) {
        // Strip passwordHash before attaching
        const { passwordHash, ...safeUser } = user as any;
        req.user = safeUser as User;
      } else if (!fromHeader) {
        // Account no longer exists — stop the browser resending the dead cookie.
        clearAuthCookie(res);
      }
    } catch {
      // Expired, malformed or signed-with-an-old-secret cookie: forget it and
      // carry on. The client's next /auth/me call gets a clean 401, the store
      // signs out, and the login form issues a fresh cookie.
      if (!fromHeader) clearAuthCookie(res);
    }
  }

  next();
}

/**
 * Sets the HttpOnly session cookie on login/register responses. SameSite=Lax
 * keeps the cookie out of cross-site POSTs (CSRF), and HttpOnly removes it from
 * the JS-reachable surface — a stolen-token XSS can no longer read it.
 */
export function setAuthCookie(res: Response, token: string) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ACCESS_TOKEN_MAX_AGE_SECONDS}${secure}`,
  );
}

/** Clears the session cookie (logout / account deletion). */
export function clearAuthCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`,
  );
}

/**
 * Requires a valid authenticated user. No silent defaults.
 */
export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
  next();
}

/**
 * Requires the user to have one of the allowed roles on the resolved tenant.
 * Must be used AFTER resolveTenantMembership.
 */
export function requireRole(allowedRoles: Role[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }
    // Platform admins may act as SUPER_ADMIN for any route that allows it
    if (req.user.isPlatformAdmin && allowedRoles.includes('SUPER_ADMIN')) {
      req.role = 'SUPER_ADMIN';
      return next();
    }
    const role = req.role;
    if (!role || !allowedRoles.includes(role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Access denied. Required role(s): ${allowedRoles.join(', ')}. Current: ${role || 'none'}.`
      );
    }
    next();
  };
}

/**
 * Resolves tenant membership from the authenticated user.
 * Tenant ID may come from:
 *  - header X-Tenant-Id (must match a membership)
 *  - query/body tenantId (must match a membership)
 *  - single membership of the user (auto-select)
 * NEVER trusts a client-supplied role.
 */
export function resolveTenantMembership(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
  }

  // Super-admin path for platform routes
  if (req.user.isPlatformAdmin && (req.headers['x-platform-admin'] === 'true' || req.path.startsWith('/admin'))) {
    req.role = 'SUPER_ADMIN';
    return next();
  }

  const requestedTenantId =
    (req.headers['x-tenant-id'] as string) ||
    (req.query.tenantId as string) ||
    (req.body && req.body.tenantId) ||
    null;

  const memberships = db.getMembershipsForUser(req.user.id);

  if (memberships.length === 0) {
    throw new AppError(403, 'FORBIDDEN', 'You have no restaurant memberships. Complete onboarding first.');
  }

  let membership = requestedTenantId
    ? memberships.find((m) => m.tenantId === requestedTenantId)
    : memberships.length === 1
      ? memberships[0]
      : null;

  if (!membership && requestedTenantId) {
    throw new AppError(403, 'FORBIDDEN', 'You are not a member of the requested tenant.');
  }

  if (!membership) {
    // Multiple memberships and none selected
    throw new AppError(400, 'TENANT_REQUIRED', 'Multiple workspaces found. Specify X-Tenant-Id header.');
  }

  const tenant = db.findTenantById(membership.tenantId);
  if (!tenant) {
    throw new AppError(404, 'TENANT_NOT_FOUND', 'Tenant workspace no longer exists.');
  }

  if (tenant.status === 'SUSPENDED') {
    throw new AppError(
      403,
      'TENANT_SUSPENDED',
      'Tenant workspace is suspended due to unpaid subscription invoices.'
    );
  }

  req.tenantId = membership.tenantId;
  req.role = membership.role;
  req.membershipId = membership.id;
  next();
}

/**
 * Enforces that an active (or trialing / grace) subscription exists.
 */
export function enforceSubscriptionActive(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const tenantId = req.tenantId;
  if (!tenantId) {
    throw new AppError(400, 'TENANT_REQUIRED', 'Tenant context required.');
  }
  const sub = db.subscriptions.get(tenantId);
  if (!sub) {
    // Free/open-source mode: workspaces can run without a paid subscription record.
    const tenant = db.findTenantById(tenantId);
    if (tenant && (tenant as any).subscriptionStatus && ['SUSPENDED', 'EXPIRED', 'CANCELLED'].includes((tenant as any).subscriptionStatus)) {
      throw new AppError(403, 'FORBIDDEN', `Workspace is not active (${(tenant as any).subscriptionStatus}).`);
    }
    next();
    return;
  }
  const blocked = ['SUSPENDED', 'EXPIRED', 'CANCELLED'];
  if (blocked.includes(sub.status)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Operational mutation blocked. Subscription status is '${sub.status}'. Please settle outstanding invoices.`
    );
  }
  next();
}

export function checkPlanLimits(tenantId: string, resource: 'outlets' | 'staff', requestedCount: number) {
  const sub = db.subscriptions.get(tenantId);
  const planId = sub?.planId || 'starter';
  const plan = db.plans.get(planId);
  if (!plan) return;

  if (resource === 'outlets' && requestedCount > plan.maxOutlets) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Plan limit exceeded. Plan '${plan.name}' allows up to ${plan.maxOutlets} outlets. Upgrade required.`
    );
  }
  if (resource === 'staff' && requestedCount > plan.maxStaff) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Plan limit exceeded. Plan '${plan.name}' allows up to ${plan.maxStaff} staff accounts. Upgrade required.`
    );
  }
}

export function checkPlanTier(tenantId: string, resource: 'inventory' | 'reports', required: string) {
  const sub = db.subscriptions.get(tenantId);
  const planId = sub?.planId || 'starter';
  const plan = db.plans.get(planId);
  if (!plan) return;
  const tiers = resource === 'inventory'
    ? ['BASIC', 'ADVANCED', 'ENTERPRISE']
    : ['DAILY', 'ADVANCED', 'CUSTOM_BI'];
  const current = resource === 'inventory' ? (plan.inventoryTier || 'BASIC') : (plan.reportsTier || 'DAILY');
  if (tiers.indexOf(current) < tiers.indexOf(required)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `This feature requires an ${required} plan or higher. Your plan '${plan.name}' is ${current}. Upgrade required.`
    );
  }
}

/** Legacy alias kept so existing route imports do not break during migration */
export const enforceTenantIsolation = resolveTenantMembership;
