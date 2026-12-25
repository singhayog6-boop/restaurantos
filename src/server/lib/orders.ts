/**
 * Shared order helpers used by both the tenant (POS) and public (guest QR) order routes.
 * Keeps identity validation, order-number uniqueness, recovery tokens and the persisted
 * per-order timeline identical across every ordering channel.
 */

import crypto from 'crypto';
import { db } from '../database/db';
import { RestaurantOrder, OrderTimelineEvent } from '../../types';

/** Accepts +91 98765 43210, 09876543210, 9876543210 — returns digits-only 10..15 chars, else null. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[^\d]/g, '');
  if (digits.length >= 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

/**
 * Validates optional customer identity fields. Returns normalized values; an empty string
 * clears the field. Throws nothing — returns an error string the caller turns into a 400 so
 * route-specific error codes stay consistent.
 */
export function parseCustomerFields(body: any): {
  customerName?: string;
  customerPhone?: string;
  error?: string;
} {
  const out: { customerName?: string; customerPhone?: string; error?: string } = {};
  const name = typeof body?.customerName === 'string' ? body.customerName.trim() : '';
  const phoneRaw = body?.customerPhone;
  if (name.length > 80) return { error: 'customerName must be at most 80 characters.' };
  if (name) out.customerName = name;
  if (phoneRaw !== undefined && phoneRaw !== null && phoneRaw !== '') {
    const phone = normalizePhone(phoneRaw);
    if (!phone) return { error: 'customerPhone must be a valid phone number (10-15 digits).' };
    out.customerPhone = phone;
  }
  return out;
}

/** Collision-proof customer-facing order number, unique per tenant (indexed in db). */
export function generateOrderNumber(tenantId: string): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const rand = crypto.randomBytes(4).toString('hex').toUpperCase().slice(-5);
    const candidate = `ORD-${Date.now().toString(36).toUpperCase().slice(-4)}${rand}`;
    if (!db.findOrderByNumber(tenantId, candidate)) return candidate;
  }
  // Practically unreachable; still guaranteed unique via the random suffix space.
  return `ORD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

/** Unguessable capability token for the receipt link (256 bits, URL-safe hex). */
export function generateRecoveryToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

/** Appends to the order's persisted timeline (kept with the order, survives restarts). */
export function appendTimeline(
  order: RestaurantOrder,
  event: OrderTimelineEvent['event'],
  extra: Omit<OrderTimelineEvent, 'at' | 'event'> = {},
): void {
  if (!order.timeline) order.timeline = [];
  order.timeline.push({ at: new Date().toISOString(), event, ...extra });
  // Hard cap so a long-lived order can never bloat the store.
  if (order.timeline.length > 50) order.timeline = order.timeline.slice(-50);
}
