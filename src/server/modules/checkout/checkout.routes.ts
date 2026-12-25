/**
 * Checkout Order & Authoritative Price Calculation Router
 *
 * The customer journey requires an authenticated account *before* a checkout
 * order exists: ownership is always the signed-in user — never a client-supplied
 * email, never an anonymous temp id. Prices, taxes and eligibility are computed
 * from the server-side plan catalog only.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import { CONFIG } from '../../config';
import { CheckoutOrder } from '../../../types';
import { AuthenticatedRequest, requireAuth } from '../../middleware/auth';
import { assertCheckoutTransition } from '../../lib/billing-state';
import { getManualPaymentSettings } from '../payments/manual-payment-settings';

export const checkoutRouter = Router();

/** Checkout states that still "hold" a restaurant URL against an account. */
const OPEN_CLAIM_STATES = ['CREATED', 'PENDING_REVIEW', 'REVIEW_REJECTED', 'PAID'];

checkoutRouter.post('/create-order', requireAuth, (req: AuthenticatedRequest, res) => {
  const { planId, billingInterval, restaurantName, restaurantSlug, userEmail, paymentMode } = req.body;

  if (!planId || !restaurantName || !restaurantSlug) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Plan, restaurant name, and slug are required.');
  }
  if (billingInterval !== 'MONTHLY' && billingInterval !== 'ANNUAL') {
    throw new AppError(400, 'INVALID_PARAMETERS', "Billing interval must be 'MONTHLY' or 'ANNUAL'.");
  }

  const slug = String(restaurantSlug)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (slug.length < 2) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Slug must be at least 2 characters after normalization.');
  }

  const me = req.user!;

  // Ownership check: a supplied email may never point the order at another account.
  if (userEmail) {
    const claimed = db.findUserByEmail(String(userEmail).toLowerCase());
    if (claimed && claimed.id !== me.id) {
      throw new AppError(
        403,
        'ACCOUNT_MISMATCH',
        'The email on this checkout belongs to a different account. Sign in with that account or clear the email field.',
      );
    }
  }

  // Server-authoritative eligibility: the plan must exist in the platform catalog.
  const plan = db.plans.get(planId);
  if (!plan) {
    throw new AppError(404, 'NOT_FOUND', `Plan '${planId}' does not exist. Choose a plan from the current catalog.`);
  }

  // Restaurant URL claim: one workspace per slug — ever.
  const existingTenant = db.findTenantBySlug(slug);
  if (existingTenant) {
    throw new AppError(
      409,
      'SLUG_ALREADY_EXISTS',
      `Restaurant URL '${slug}' is already taken. Choose a different URL for your workspace.`,
    );
  }

  // Open checkout claims: prevent duplicate checkouts (and therefore duplicate
  // tenants/jobs) for the same URL, across accounts and within one account.
  let idempotentOrder: CheckoutOrder | undefined;
  const claims = Array.from(db.checkoutOrders.values()).filter(
    (o) => o.restaurantSlug === slug && OPEN_CLAIM_STATES.includes(o.status),
  );
  for (const other of claims) {
    if (other.userId !== me.id) {
      throw new AppError(
        409,
        'SLUG_CHECKOUT_IN_PROGRESS',
        `Restaurant URL '${slug}' already has an open checkout on another account. Choose a different URL.`,
      );
    }
    if (other.status === 'PENDING_REVIEW') {
      throw new AppError(
        409,
        'PAYMENT_UNDER_REVIEW',
        `A payment for '${slug}' is already awaiting review. Wait for the approval or rejection before starting another checkout.`,
      );
    }
    if (other.status === 'PAID') {
      throw new AppError(
        409,
        'DUPLICATE_PURCHASE',
        `Restaurant URL '${slug}' was already purchased. Its workspace is being provisioned or is already live.`,
      );
    }
    if (other.status === 'CREATED') {
      if (other.planId === planId && other.billingInterval === billingInterval) {
        idempotentOrder = other; // same open draft (double-click / refresh) → reuse it
        break;
      }
      // A newer checkout with a different plan supersedes the stale draft.
      assertCheckoutTransition(other.status, 'EXPIRED');
      other.status = 'EXPIRED';
      db.saveCheckoutOrder(other);
      db.logAudit({
        tenantId: null as any,
        actor: me.id,
        action: 'CHECKOUT_ORDER_SUPERSEDED',
        entityType: 'CheckoutOrder',
        entityId: other.id,
        details: `Draft for slug=${slug} superseded by a newer checkout (plan change).`,
      });
    }
    // REVIEW_REJECTED coexists on purpose: its submitted reference stays
    // reviewable, and the customer may open a fresh request in parallel.
  }

  if (idempotentOrder) {
    return res.status(201).json({
      success: true,
      data: buildCreateResponse(idempotentOrder, plan.currency),
      meta: { timestamp: new Date().toISOString(), idempotent: true },
    });
  }

  // Server-Authoritative Price Calculation (never from the client)
  const isAnnual = billingInterval === 'ANNUAL';
  const subtotalMinor = isAnnual ? plan.priceAnnualMinor : plan.priceMonthlyMinor;
  const taxRate = CONFIG.defaultTaxRatePercent / 100;
  const taxAmountMinor = Math.round(subtotalMinor * taxRate);
  const totalAmountMinor = subtotalMinor + taxAmountMinor;

  const orderId = `chk_${crypto.randomBytes(8).toString('hex')}`;

  const checkoutOrder: CheckoutOrder = {
    id: orderId,
    userId: me.id,
    planId,
    billingInterval: isAnnual ? 'ANNUAL' : 'MONTHLY',
    restaurantName: String(restaurantName).trim(),
    restaurantSlug: slug,
    currency: plan.currency,
    subtotalMinor,
    taxAmountMinor,
    totalAmountMinor,
    status: 'CREATED',
    createdAt: new Date().toISOString(),
    paymentMode: CONFIG.nodeEnv !== 'production' && paymentMode === 'GATEWAY' ? 'GATEWAY' : 'MANUAL_QR',
  };

  db.saveCheckoutOrder(checkoutOrder);

  db.logAudit({
    tenantId: null as any,
    actor: me.id,
    action: 'CHECKOUT_ORDER_CREATED',
    entityType: 'CheckoutOrder',
    entityId: orderId,
    details: `Plan ${planId} ${isAnnual ? 'ANNUAL' : 'MONTHLY'} total=${totalAmountMinor} ${plan.currency}`,
  });

  res.status(201).json({
    success: true,
    data: buildCreateResponse(checkoutOrder, plan.currency),
    meta: { timestamp: new Date().toISOString() },
  });
});

function buildCreateResponse(order: CheckoutOrder, fallbackCurrency: string) {
  const isGateway = order.paymentMode !== 'MANUAL_QR';
  return {
    orderId: order.id,
    restaurantName: order.restaurantName,
    restaurantSlug: order.restaurantSlug,
    subtotalMinor: order.subtotalMinor,
    taxAmountMinor: order.taxAmountMinor,
    totalAmountMinor: order.totalAmountMinor,
    currency: order.currency || fallbackCurrency,
    provider: isGateway ? (CONFIG.razorpayKeyId ? 'RAZORPAY' : 'RAZORPAY_SANDBOX') : 'MANUAL_QR',
    // No fabricated gateway identifiers for manual orders.
    providerOrderId: isGateway ? `order_rzp_${order.id}` : null,
    paymentMode: order.paymentMode,
    manualPayment: order.paymentMode === 'MANUAL_QR'
      ? (() => { const settings = getManualPaymentSettings(); return { qrImageUrl: settings.qrImageUrl, upiId: settings.upiId }; })()
      : null,
    // Client must never treat this as payment success
    status: order.status,
  };
}

checkoutRouter.get('/orders/:orderId', requireAuth, (req: AuthenticatedRequest, res) => {
  const order = db.checkoutOrders.get(req.params.orderId);
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', 'Checkout order not found.');
  }
  // Only the owning account or a platform admin may view — never anonymous callers.
  if (order.userId !== req.user!.id && !req.user!.isPlatformAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'This checkout order does not belong to your account.');
  }
  res.json({
    success: true,
    data: order,
    meta: { timestamp: new Date().toISOString() },
  });
});
