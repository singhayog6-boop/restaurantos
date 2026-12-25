/**
 * Payments & Webhook Verification Gateway
 * Server-authoritative: no client can mark an order PAID without valid provider proof.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import { CONFIG } from '../../config';
import type { CheckoutOrder } from '../../../types';

/**
 * Full payment-detail payload for a manual QR checkout order so the owner's
 * Subscription & Billing screen can show plan, amount, a MASKED UTR reference
 * and a status history without a second round trip.
 *
 * The raw payment reference is never returned on any owner-facing payload —
 * a UPI/bank reference is sensitive operational data (it exposes the payer's
 * bank trail). Only Super Admin reconciliation endpoints return it in full.
 */
export function manualPaymentDetail(order: CheckoutOrder) {
  const plan = db.plans.get(order.planId);
  const history: Array<{ status: string; at: string; note?: string }> = [
    { status: 'CREATED', at: order.createdAt },
  ];
  if (order.paymentSubmittedAt) history.push({ status: 'PENDING_REVIEW', at: order.paymentSubmittedAt });
  if (order.reviewedAt) history.push({ status: order.status, at: order.reviewedAt, note: order.reviewNote || undefined });
  return {
    planId: order.planId,
    planName: plan?.name || order.planId,
    billingInterval: order.billingInterval,
    currency: order.currency,
    subtotalMinor: order.subtotalMinor,
    taxAmountMinor: order.taxAmountMinor,
    totalAmountMinor: order.totalAmountMinor,
    paymentReferenceMasked: order.paymentReference ? maskReference(order.paymentReference) : null,
    createdAt: order.createdAt,
    history,
  };
}
import { AuthenticatedRequest } from '../../middleware/auth';
import {
  assertCheckoutTransition,
  isCreatedOrderStale,
  isReviewWindowExpired,
  maskReference,
} from '../../lib/billing-state';
import { enqueueProvisioningJob, processProvisioningJob } from '../provisioning/provisioning.service';

export const paymentsRouter = Router();

/**
 * Build the Razorpay-style expected signature body.
 * Official docs: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
 * For sandbox without real keys we accept a deterministic sandbox signature
 * derived from WEBHOOK_SECRET so tests remain reproducible.
 */
function computeRazorpaySignature(orderId: string, paymentId: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function computeWebhookSignature(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * GET /api/payments/manual-status/:orderId
 * Owner-facing status refresh so the review timer survives page reloads.
 */
paymentsRouter.get('/manual-status/:orderId', (req: AuthenticatedRequest, res) => {
  if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Sign in to view payment status.');
  const order = db.checkoutOrders.get(req.params.orderId);
  if (!order || order.paymentMode !== 'MANUAL_QR') throw new AppError(404, 'NOT_FOUND', 'Manual payment request not found.');
  if (order.userId !== req.user.id && !req.user.isPlatformAdmin) throw new AppError(403, 'FORBIDDEN', 'This checkout order does not belong to your account.');
  if (isCreatedOrderStale(order)) {
    order.status = 'EXPIRED';
    db.saveCheckoutOrder(order);
    db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'CHECKOUT_ORDER_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Checkout order not submitted for review within 48 hours.' });
  } else if (order.status === 'PENDING_REVIEW' && isReviewWindowExpired(order)) {
    order.status = 'EXPIRED';
    db.saveCheckoutOrder(order);
    db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'MANUAL_PAYMENT_REVIEW_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Manual payment review window exceeded 24 hours.' });
  }
  const job = Array.from(db.provisioningJobs.values()).find((j) => j.checkoutOrderId === order.id);
  res.json({ success: true, data: { orderId: order.id, status: order.status, paymentSubmittedAt: order.paymentSubmittedAt || null, reviewExpiresAt: order.reviewExpiresAt || null, reviewNote: order.reviewNote || null, provisioningJobId: job?.id || null, provisioningStatus: job?.status || null, ...manualPaymentDetail(order) }, meta: { timestamp: new Date().toISOString() } });
});

/**
 * POST /api/payments/manual-submit
 * Customer reports a QR/UPI transfer. This only queues manual review; it never marks paid.
 */
paymentsRouter.post('/manual-submit', (req: AuthenticatedRequest, res) => {
  const { orderId, paymentReference } = req.body || {};
  if (!req.user) throw new AppError(401, 'UNAUTHORIZED', 'Sign in before submitting payment proof.');
  const reference = String(paymentReference || '').trim();
  if (!orderId || !/^[A-Za-z0-9-]{6,80}$/.test(reference)) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'Order ID and a valid UPI transaction reference (6–80 letters/numbers/hyphens) are required.');
  }
  const order = db.checkoutOrders.get(String(orderId));
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Checkout order not found.');
  if (order.userId !== req.user.id && !req.user.isPlatformAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'This checkout order does not belong to your account.');
  }
  if (order.paymentMode !== 'MANUAL_QR') {
    throw new AppError(409, 'INVALID_STATE', 'This order is not configured for manual QR payment.');
  }
  if (order.status === 'PAID') {
    throw new AppError(409, 'INVALID_STATE', 'This order is already approved as paid. No further submission is needed.');
  }
  if (order.status === 'PENDING_REVIEW') {
    if (order.paymentReference === reference) {
      // Idempotent duplicate tap: same reference, still under review — return current state.
      return res.status(202).json({
        success: true,
        data: { orderId: order.id, status: order.status, paymentSubmittedAt: order.paymentSubmittedAt, reviewExpiresAt: order.reviewExpiresAt, idempotent: true, ...manualPaymentDetail(order) },
        meta: { timestamp: new Date().toISOString(), idempotent: true },
      });
    }
    throw new AppError(409, 'INVALID_STATE', 'This payment is already awaiting review with a different reference. Do not resubmit — wait for the review decision.');
  }
  const duplicateReference = Array.from(db.checkoutOrders.values()).find((candidate) =>
    candidate.id !== order.id && candidate.paymentReference === reference &&
    ['PENDING_REVIEW', 'PAID'].includes(candidate.status)
  );
  if (duplicateReference) throw new AppError(409, 'DUPLICATE_PAYMENT_REFERENCE', 'This transaction reference is already attached to another pending or approved order.');
  // A draft that was never submitted expires after 48 hours; submitted requests
  // that reached EXPIRED/FAILED are terminal.
  if (isCreatedOrderStale(order)) {
    order.status = 'EXPIRED';
    db.saveCheckoutOrder(order);
    db.logAudit({ tenantId: null as any, actor: 'system_expiry', action: 'CHECKOUT_ORDER_EXPIRED', entityType: 'CheckoutOrder', entityId: order.id, details: 'Checkout order not submitted for review within 48 hours.' });
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'This checkout order expired before a payment was submitted. Create a new checkout order.');
  }
  if (order.status === 'EXPIRED' || order.status === 'FAILED') {
    throw new AppError(410, 'CHECKOUT_EXPIRED', 'This checkout order has expired or was closed. Create a new checkout order.');
  }
  // Enforce the state matrix (CREATED | REVIEW_REJECTED → PENDING_REVIEW).
  assertCheckoutTransition(order.status, 'PENDING_REVIEW');
  const submittedAt = new Date().toISOString();
  order.status = 'PENDING_REVIEW';
  order.paymentReference = reference;
  order.paymentSubmittedAt = submittedAt;
  order.reviewExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  order.reviewNote = undefined;
  order.reviewedAt = undefined;
  order.reviewedBy = undefined;
  db.saveCheckoutOrder(order);
  db.logAudit({ tenantId: null as any, actor: req.user.id, action: 'MANUAL_PAYMENT_SUBMITTED', entityType: 'CheckoutOrder', entityId: order.id, details: `Manual QR payment submitted for review; reference=${maskReference(reference)}` });
  res.status(202).json({ success: true, data: { orderId: order.id, status: order.status, paymentSubmittedAt: order.paymentSubmittedAt, reviewExpiresAt: order.reviewExpiresAt, ...manualPaymentDetail(order) }, meta: { timestamp: submittedAt } });
});

/**
 * POST /api/payments/verify
 * Called after client receives provider redirect / callback.
 * MUST verify signature. Never trust client-only success flags.
 */
paymentsRouter.post('/verify', (req, res) => {
  const { orderId, providerPaymentId, providerSignature, providerOrderId } = req.body;

  if (!orderId || !providerPaymentId || !providerSignature) {
    throw new AppError(
      400,
      'INVALID_PARAMETERS',
      'orderId, providerPaymentId, and providerSignature are required.'
    );
  }

  const order = db.checkoutOrders.get(orderId);
  if (!order) {
    throw new AppError(404, 'NOT_FOUND', `Checkout order '${orderId}' not found.`);
  }

  if (order.paymentMode === 'MANUAL_QR') {
    throw new AppError(409, 'MANUAL_REVIEW_REQUIRED', 'This order uses QR payment and must be approved manually by the platform administrator.');
  }

  // Idempotency: already paid
  if (order.status === 'PAID') {
    const existingJob = Array.from(db.provisioningJobs.values()).find(
      (j) => j.checkoutOrderId === orderId
    );
    return res.json({
      success: true,
      data: {
        paymentStatus: 'CAPTURED',
        orderStatus: order.status,
        jobId: existingJob?.id || null,
        jobStatus: existingJob?.status || null,
      },
      meta: { timestamp: new Date().toISOString(), idempotent: true },
    });
  }

  if (order.status === 'FAILED' || order.status === 'EXPIRED') {
    throw new AppError(400, 'INVALID_PARAMETERS', `Checkout order is in terminal state '${order.status}'.`);
  }

  // --- Signature verification ---
  // Prefer real Razorpay key secret when configured; fall back to webhook secret for sandbox.
  const signingSecret = CONFIG.razorpayKeySecret || CONFIG.webhookSecret;
  const expected = computeRazorpaySignature(
    providerOrderId || `order_rzp_${order.id}`,
    providerPaymentId,
    signingSecret
  );

  if (!safeEqualHex(expected, String(providerSignature))) {
    db.logAudit({
      tenantId: null as any,
      actor: 'payment_gateway',
      action: 'PAYMENT_SIGNATURE_FAILED',
      entityType: 'CheckoutOrder',
      entityId: orderId,
      details: `Invalid provider signature for payment ${providerPaymentId}`,
    });
    throw new AppError(401, 'PAYMENT_VERIFICATION_FAILED', 'Payment signature verification failed.');
  }

  // Mark paid only after verified signature
  order.status = 'PAID';
  (order as any).providerPaymentId = providerPaymentId;
  (order as any).paidAt = new Date().toISOString();
  db.saveCheckoutOrder(order);

  db.logAudit({
    tenantId: null as any,
    actor: 'payment_gateway',
    action: 'PAYMENT_CAPTURED',
    entityType: 'CheckoutOrder',
    entityId: order.id,
    details: `Payment ${providerPaymentId} verified and captured for ${order.totalAmountMinor} ${order.currency}`,
  });

  // Enqueue durable provisioning job (idempotent)
  const job = enqueueProvisioningJob(order);

  // Kick async processing (non-blocking)
  setImmediate(() => {
    processProvisioningJob(job.id).catch((err) => {
      console.error('[PROVISIONING] Background process error:', err);
    });
  });

  res.status(200).json({
    success: true,
    data: {
      paymentStatus: 'CAPTURED',
      orderStatus: order.status,
      jobId: job.id,
      jobStatus: job.status,
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

/**
 * POST /api/payments/webhook
 * Razorpay webhook with HMAC verification + event deduplication.
 */
paymentsRouter.post('/webhook', (req, res) => {
  const signature = req.headers['x-razorpay-signature'] as string;
  // Note: for production use express.raw() on this route so body is the exact bytes.
  // In this sandbox we re-serialize JSON; document the limitation.
  const rawBody = JSON.stringify(req.body);

  if (!signature) {
    throw new AppError(401, 'PAYMENT_VERIFICATION_FAILED', 'Missing x-razorpay-signature header.');
  }

  const expected = computeWebhookSignature(rawBody, CONFIG.webhookSecret);
  if (!safeEqualHex(expected, signature)) {
    db.logAudit({
      tenantId: null as any,
      actor: 'webhook_gateway',
      action: 'WEBHOOK_SIGNATURE_FAILED',
      entityType: 'Security',
      entityId: 'webhook',
      details: 'HMAC SHA-256 signature mismatch detected.',
    });
    throw new AppError(401, 'PAYMENT_VERIFICATION_FAILED', 'Invalid HMAC signature.');
  }

  const eventId =
    req.body?.payload?.payment?.entity?.id ||
    req.body?.id ||
    `evt_${crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 16)}`;

  if (db.processedWebhookEvents.has(eventId)) {
    return res.status(200).json({ success: true, message: 'Event already processed', eventId });
  }

  db.processedWebhookEvents.add(eventId);
  db.flushIfDirty();

  const event = req.body?.event;
  const paymentEntity = req.body?.payload?.payment?.entity;
  const notes = paymentEntity?.notes || {};
  const checkoutOrderId = notes.checkout_order_id || notes.orderId;

  if (event === 'payment.captured' && checkoutOrderId) {
    const order = db.checkoutOrders.get(checkoutOrderId);
    if (order && order.paymentMode !== 'MANUAL_QR' && order.status !== 'PAID') {
      // Validate amount if provided
      const paidAmount = paymentEntity.amount; // paise
      if (typeof paidAmount === 'number' && paidAmount !== order.totalAmountMinor) {
        db.logAudit({
          tenantId: null as any,
          actor: 'webhook_gateway',
          action: 'PAYMENT_AMOUNT_MISMATCH',
          entityType: 'CheckoutOrder',
          entityId: order.id,
          details: `Expected ${order.totalAmountMinor}, got ${paidAmount}`,
        });
        // Do not mark paid
      } else {
        order.status = 'PAID';
        (order as any).providerPaymentId = paymentEntity.id;
        (order as any).paidAt = new Date().toISOString();
        db.saveCheckoutOrder(order);
        const job = enqueueProvisioningJob(order);
        setImmediate(() => processProvisioningJob(job.id).catch(console.error));
        db.logAudit({
          tenantId: null as any,
          actor: 'webhook_gateway',
          action: 'PAYMENT_CAPTURED_VIA_WEBHOOK',
          entityType: 'CheckoutOrder',
          entityId: order.id,
          details: `Webhook payment.captured for ${paymentEntity.id}`,
        });
      }
    }
  }

  res.status(200).json({
    success: true,
    message: 'Webhook processed',
    eventId,
  });
});

/**
 * Sandbox helper: generate a valid signature for a known order (dev / test only).
 * Disabled when NODE_ENV=production.
 */
paymentsRouter.post('/sandbox/sign', (req, res) => {
  if (CONFIG.nodeEnv === 'production') {
    throw new AppError(404, 'NOT_FOUND', 'Not found');
  }
  const { orderId, providerPaymentId, providerOrderId } = req.body;
  if (!orderId || !providerPaymentId) {
    throw new AppError(400, 'INVALID_PARAMETERS', 'orderId and providerPaymentId required');
  }
  const order = db.checkoutOrders.get(orderId);
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  const signingSecret = CONFIG.razorpayKeySecret || CONFIG.webhookSecret;
  const sig = computeRazorpaySignature(
    providerOrderId || `order_rzp_${order.id}`,
    providerPaymentId,
    signingSecret
  );
  // Dev/test-only signature minting stays visible in the audit trail.
  db.logAudit({
    tenantId: null as any,
    actor: 'sandbox',
    action: 'SANDBOX_SIGNATURE_ISSUED',
    entityType: 'CheckoutOrder',
    entityId: order.id,
    details: 'Development sandbox issued a provider signature (endpoint is disabled in production).',
  });
  res.json({
    success: true,
    data: {
      providerSignature: sig,
      providerOrderId: providerOrderId || `order_rzp_${order.id}`,
      note: 'Sandbox only — never available in production',
    },
  });
});
