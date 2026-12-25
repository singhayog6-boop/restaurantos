/**
 * Billing & Subscription State Machines (server-authoritative)
 *
 * Every payment/subscription status change in the checkout, manual-review and
 * provisioning flows must go through these helpers. Client input never decides
 * which transition is legal — callers only *request* a target state and this
 * module enforces the matrix.
 *
 * CheckoutOrder (manual QR/UPI journey):
 *
 *   CREATED ──submit──▶ PENDING_REVIEW ──approve──▶ PAID            (terminal)
 *      │                     │  └──reject──▶ REVIEW_REJECTED ──resubmit──▶ PENDING_REVIEW
 *      └──48h TTL──▶ EXPIRED (terminal)      └──24h review timeout──▶ EXPIRED (terminal)
 *
 *   FAILED is terminal (gateway flow, non-production only).
 */

import { AppError } from '../errors';
import { SubscriptionStatus } from '../../types';

export type CheckoutStatus = 'CREATED' | 'PENDING_REVIEW' | 'REVIEW_REJECTED' | 'PAID' | 'FAILED' | 'EXPIRED';

/** Allowed forward transitions for checkout orders. */
export const CHECKOUT_TRANSITIONS: Record<CheckoutStatus, readonly CheckoutStatus[]> = {
  CREATED: ['PENDING_REVIEW', 'EXPIRED'],
  PENDING_REVIEW: ['PAID', 'REVIEW_REJECTED', 'EXPIRED'],
  REVIEW_REJECTED: ['PENDING_REVIEW', 'EXPIRED'],
  PAID: [],
  FAILED: [],
  EXPIRED: [],
};

export function canCheckoutTransition(from: CheckoutStatus, to: CheckoutStatus): boolean {
  return CHECKOUT_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Throws 409 with an actionable message when a transition is not allowed. */
export function assertCheckoutTransition(from: CheckoutStatus, to: CheckoutStatus): void {
  if (from === to) return; // callers treat same-state as idempotent before reaching here
  if (!canCheckoutTransition(from, to)) {
    const allowed = CHECKOUT_TRANSITIONS[from]?.length
      ? CHECKOUT_TRANSITIONS[from].join(', ')
      : 'none (terminal state)';
    throw new AppError(
      409,
      'INVALID_STATE',
      `Checkout order cannot move from '${from}' to '${to}'. Allowed next state(s): ${allowed}.`,
    );
  }
}

/**
 * Allowed subscription transitions. 'ACTIVE' is reachable from every non-ACTIVE
 * state because an explicitly approved payment (or re-provisioning after one)
 * is a legitimate reactivation trigger; nothing else may resurrect a
 * cancelled/expired subscription.
 */
export const SUBSCRIPTION_TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  PENDING: ['TRIALING', 'ACTIVE', 'CANCELLED', 'EXPIRED'],
  TRIALING: ['ACTIVE', 'PAST_DUE', 'CANCEL_SCHEDULED', 'CANCELLED', 'EXPIRED'],
  ACTIVE: ['PAST_DUE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  PAST_DUE: ['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  GRACE_PERIOD: ['ACTIVE', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  SUSPENDED: ['ACTIVE', 'CANCELLED', 'EXPIRED'],
  CANCEL_SCHEDULED: ['ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED'],
  CANCELLED: ['ACTIVE', 'EXPIRED'],
  EXPIRED: ['ACTIVE'],
};

export function canSubscriptionTransition(from: SubscriptionStatus, to: SubscriptionStatus): boolean {
  return SUBSCRIPTION_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Throws 409 with an actionable message when a subscription transition is not allowed. */
export function assertSubscriptionTransition(from: SubscriptionStatus, to: SubscriptionStatus): void {
  if (from === to) return;
  if (!canSubscriptionTransition(from, to)) {
    const allowed = SUBSCRIPTION_TRANSITIONS[from]?.length
      ? SUBSCRIPTION_TRANSITIONS[from].join(', ')
      : 'none (terminal state)';
    throw new AppError(
      409,
      'INVALID_STATE',
      `Subscription cannot move from '${from}' to '${to}'. Allowed next state(s): ${allowed}.`,
    );
  }
}

/** A checkout order that was never submitted to review expires after 48 hours. */
export const CHECKOUT_CREATED_TTL_MS = 48 * 60 * 60 * 1000;

/** A submitted payment request must be reconciled within 24 hours. */
export const MANUAL_REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000;

/** An order placed at POS but not moved to PREPARING within 2 hours auto-cancels. */
export const PLACED_ORDER_AUTO_CANCEL_MS = 2 * 60 * 60 * 1000;

/** An order placed at POS but not moved to PREPARING within 2 hours auto-cancels. */
export function isPlacedOrderStale(order: { status: string; createdAt?: string }, now = Date.now()): boolean {
  if (order.status !== 'PLACED' || !order.createdAt) return false;
  return now - Date.parse(order.createdAt) > PLACED_ORDER_AUTO_CANCEL_MS;
}

export function isCreatedOrderStale(order: { status: string; createdAt?: string }, now = Date.now()): boolean {
  if (order.status !== 'CREATED' || !order.createdAt) return false;
  return now - Date.parse(order.createdAt) > CHECKOUT_CREATED_TTL_MS;
}

export function isReviewWindowExpired(order: { reviewExpiresAt?: string }, now = Date.now()): boolean {
  return !!order.reviewExpiresAt && Date.parse(order.reviewExpiresAt) <= now;
}

/**
 * Payment references are sensitive operational data (bank/UPI trail).
 * They are shown in full only to authorized Super Admins performing manual
 * reconciliation; everywhere else (audit details, logs, client errors) they
 * are masked to the last four characters.
 */
export function maskReference(ref?: string | null): string {
  const value = String(ref || '').trim();
  if (!value) return 'n/a';
  if (value.length <= 4) return '****';
  return `****${value.slice(-4)}`;
}
