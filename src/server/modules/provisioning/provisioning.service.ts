/**
 * Durable Provisioning Service
 * Idempotent, restart-safe, never marks SUCCEEDED until all steps persist.
 */

import crypto from 'crypto';
import { db } from '../../database/db';
import { CheckoutOrder, ProvisioningJob, Tenant, Outlet, MenuCategory, Invoice } from '../../../types';
import { assertSubscriptionTransition } from '../../lib/billing-state';

const PROCESSING_LOCK_MS = 60_000; // if stuck in PROCESSING longer than this, allow reclaim

/**
 * Failures that retrying cannot fix (e.g. the restaurant URL belongs to a
 * different account). Classified as PERMANENT_FAILURE immediately instead of
 * burning the whole attempt budget, with an actionable operator message.
 */
export class PermanentProvisioningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentProvisioningError';
  }
}

/**
 * Issues the tax invoice for a paid subscription event (new signup or plan/interval
 * change). Idempotent on the checkout order: job retries never duplicate invoices.
 */
function issueSubscriptionInvoice(order: CheckoutOrder, tenantId: string): Invoice {
  const invoiceId = `inv_${order.id}`;
  const existing = db.invoices.get(invoiceId);
  if (existing) return existing;
  const plan = db.plans.get(order.planId);
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const invoice: Invoice = {
    id: invoiceId,
    tenantId,
    invoiceNumber: `INV-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    date: now.toISOString(),
    amountMinor: order.totalAmountMinor ?? order.subtotalMinor,
    currency: order.currency || 'INR',
    status: 'PAID',
    planName: plan?.name || order.planId,
  };
  db.saveInvoice(invoice);
  return invoice;
}

export function enqueueProvisioningJob(order: CheckoutOrder): ProvisioningJob {
  // Duplicate protection: one active/succeeded job per checkout order
  const existing = Array.from(db.provisioningJobs.values()).find(
    (j) => j.checkoutOrderId === order.id && j.status !== 'PERMANENT_FAILURE'
  );
  if (existing) {
    return existing;
  }

  const job: ProvisioningJob = {
    id: `job_prov_${crypto.randomBytes(8).toString('hex')}`,
    checkoutOrderId: order.id,
    restaurantName: order.restaurantName,
    restaurantSlug: order.restaurantSlug,
    status: 'QUEUED',
    attempts: 0,
    maxAttempts: 5,
    stepsCompleted: [],
    currentStep: 'Queued after verified payment',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  db.saveProvisioningJob(job);
  db.logAudit({
    tenantId: null as any,
    actor: 'provisioning_service',
    action: 'PROVISIONING_JOB_QUEUED',
    entityType: 'ProvisioningJob',
    entityId: job.id,
    details: `Queued for slug=${order.restaurantSlug} order=${order.id}`,
  });
  return job;
}

/**
 * Process a single job. Safe to call concurrently for different jobs;
 * for the same job, status transitions prevent double-success.
 */
export async function processProvisioningJob(jobId: string): Promise<ProvisioningJob> {
  const job = db.provisioningJobs.get(jobId);
  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }

  if (job.status === 'SUCCEEDED') {
    return job;
  }

  if (job.status === 'PERMANENT_FAILURE') {
    return job;
  }

  // Reclaim stuck PROCESSING jobs after lock timeout
  if (job.status === 'PROCESSING') {
    const updated = new Date(job.updatedAt).getTime();
    if (Date.now() - updated < PROCESSING_LOCK_MS) {
      return job; // still being worked
    }
    // reclaim
    job.currentStep = 'Reclaimed stuck PROCESSING job after lock timeout';
  }

  if (job.attempts >= job.maxAttempts) {
    job.status = 'PERMANENT_FAILURE';
    job.lastError = 'Max attempts exceeded';
    job.updatedAt = new Date().toISOString();
    db.saveProvisioningJob(job);
    return job;
  }

  job.status = 'PROCESSING';
  job.attempts += 1;
  job.updatedAt = new Date().toISOString();
  job.lastError = undefined;
  db.saveProvisioningJob(job);

  try {
    const order = db.checkoutOrders.get(job.checkoutOrderId);
    if (!order || order.status !== 'PAID') {
      throw new Error('Checkout order not in PAID state');
    }

    // --- Step 1: Resolve or create tenant (idempotent by slug) ---
    let tenant = db.findTenantBySlug(job.restaurantSlug);
    // Tenant association guard: never adopt a workspace that belongs to a
    // different account — that would hand the buyer OWNER of someone else's
    // restaurant. Same owner (retry / re-provision) and this job's own tenant
    // (job.tenantId already assigned) are legitimate idempotent reuses.
    if (tenant && !job.tenantId && tenant.ownerUserId !== order.userId) {
      throw new PermanentProvisioningError(
        `SLUG_TAKEN: restaurant URL '${job.restaurantSlug}' belongs to a workspace owned by a different account. ` +
          `Resolve the conflict (rename the workspace or the checkout order), then approve the payment again to queue a fresh job.`,
      );
    }
    if (!tenant) {
      const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
      tenant = {
        id: tenantId,
        name: job.restaurantName,
        slug: job.restaurantSlug,
        ownerUserId: order.userId,
        currency: order.currency || 'INR',
        timezone: 'Asia/Kolkata',
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      } as Tenant;
      db.createTenant(tenant);
      job.stepsCompleted.push('Tenant created');
    } else {
      job.stepsCompleted.push('Tenant reused (idempotent)');
    }
    job.tenantId = tenant.id;
    job.currentStep = 'Tenant resolved';
    db.saveProvisioningJob(job);

    // --- Step 2: Owner membership ---
    const ownerUserId = order.userId;
    let membership = db.getMembership(tenant.id, ownerUserId);
    if (!membership && ownerUserId && !ownerUserId.startsWith('usr_temp_')) {
      membership = {
        id: `mem_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: tenant.id,
        userId: ownerUserId,
        role: 'OWNER',
      };
      db.addMembership(membership);
      job.stepsCompleted.push('Owner membership created');
    } else if (membership) {
      job.stepsCompleted.push('Owner membership already present');
    } else {
      job.stepsCompleted.push('Owner membership deferred (temp user)');
    }
    db.saveProvisioningJob(job);

    // --- Step 3: Subscription ---
    let sub = db.subscriptions.get(tenant.id);
    if (!sub) {
      const now = new Date();
      const periodEnd = new Date(now);
      if (order.billingInterval === 'ANNUAL') {
        periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      } else {
        periodEnd.setMonth(periodEnd.getMonth() + 1);
      }
      sub = {
        id: `sub_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: tenant.id,
        planId: order.planId,
        billingInterval: order.billingInterval,
        status: 'ACTIVE',
        currentPeriodStart: now.toISOString(),
        currentPeriodEnd: periodEnd.toISOString(),
        cancelAtPeriodEnd: false,
        amountMinor: order.subtotalMinor,
        currency: order.currency,
      };
      db.saveSubscription(sub);
      issueSubscriptionInvoice(order, tenant.id);
      job.stepsCompleted.push('Subscription activated + tax invoice issued');
    } else {
      // Reactivation is only legal after an explicitly approved payment.
      if (sub.status !== 'ACTIVE' && sub.status !== 'TRIALING') {
        assertSubscriptionTransition(sub.status, 'ACTIVE');
        sub.status = 'ACTIVE';
      }
      if (sub.planId !== order.planId || sub.billingInterval !== order.billingInterval) {
        // The customer just paid for a different plan/interval — the paid
        // entitlement must win over whatever the tenant had before.
        const now = new Date();
        const periodEnd = new Date(now);
        if (order.billingInterval === 'ANNUAL') {
          periodEnd.setFullYear(periodEnd.getFullYear() + 1);
        } else {
          periodEnd.setMonth(periodEnd.getMonth() + 1);
        }
        sub.planId = order.planId;
        sub.billingInterval = order.billingInterval;
        sub.amountMinor = order.subtotalMinor;
        sub.currency = order.currency;
        sub.currentPeriodStart = now.toISOString();
        sub.currentPeriodEnd = periodEnd.toISOString();
        issueSubscriptionInvoice(order, tenant.id);
        job.stepsCompleted.push('Subscription updated to the paid plan + tax invoice issued');
      } else {
        job.stepsCompleted.push('Subscription already present');
      }
      db.saveSubscription(sub);
    }
    db.saveProvisioningJob(job);

    // --- Step 4: Default outlet ---
    const outlets = db.getTenantOutlets(tenant.id);
    if (outlets.length === 0) {
      const outlet: Outlet = {
        id: `out_${crypto.randomBytes(6).toString('hex')}`,
        tenantId: tenant.id,
        name: `${job.restaurantName} - Main`,
        code: 'MAIN-01',
        address: '',
        phone: '',
        isActive: true,
      };
      db.saveOutlet(outlet);
      job.stepsCompleted.push('Default outlet created');
    } else {
      job.stepsCompleted.push('Outlet already present');
    }
    db.saveProvisioningJob(job);

    // --- Step 5: Starter menu (empty categories ok; seed minimal if none) ---
    const cats = db.getTenantMenuCategories(tenant.id);
    if (cats.length === 0) {
      const cat: MenuCategory = {
        id: `cat_${crypto.randomBytes(4).toString('hex')}`,
        tenantId: tenant.id,
        name: 'Starters',
        sortOrder: 1,
        isActive: true,
      };
      db.saveCategory(cat);
      job.stepsCompleted.push('Starter category created');
    } else {
      job.stepsCompleted.push('Menu categories already present');
    }

    // Final success — only after all steps
    job.status = 'SUCCEEDED';
    job.currentStep = 'Workspace ready';
    job.updatedAt = new Date().toISOString();
    job.lastError = undefined;
    db.saveProvisioningJob(job);

    db.logAudit({
      tenantId: tenant.id,
      actor: 'provisioning_service',
      action: 'PROVISIONING_SUCCEEDED',
      entityType: 'ProvisioningJob',
      entityId: job.id,
      details: `Tenant ${tenant.id} slug=${tenant.slug} provisioned`,
    });

    db.flushIfDirty();
    return job;
  } catch (err: any) {
    const message = err?.message || String(err);
    job.lastError = message;
    job.updatedAt = new Date().toISOString();
    if (err instanceof PermanentProvisioningError) {
      job.status = 'PERMANENT_FAILURE';
      job.currentStep = `Permanent failure: ${message}`;
    } else if (job.attempts >= job.maxAttempts) {
      job.status = 'PERMANENT_FAILURE';
      job.currentStep = 'Permanent failure';
    } else {
      job.status = 'RETRYABLE_FAILURE';
      job.currentStep = `Retryable failure: ${message}`;
    }
    db.saveProvisioningJob(job);
    db.logAudit({
      tenantId: (job.tenantId as any) || null,
      actor: 'provisioning_service',
      action: 'PROVISIONING_FAILED',
      entityType: 'ProvisioningJob',
      entityId: job.id,
      details: message,
    });
    db.flushIfDirty();
    return job;
  }
}

/**
 * Recover QUEUED / RETRYABLE_FAILURE / stuck PROCESSING jobs on startup.
 */
export function recoverProvisioningJobs() {
  const now = Date.now();
  for (const job of db.provisioningJobs.values()) {
    if (job.status === 'QUEUED' || job.status === 'RETRYABLE_FAILURE') {
      setImmediate(() => processProvisioningJob(job.id).catch(console.error));
    } else if (job.status === 'PROCESSING') {
      const age = now - new Date(job.updatedAt).getTime();
      if (age > PROCESSING_LOCK_MS) {
        setImmediate(() => processProvisioningJob(job.id).catch(console.error));
      }
    }
  }
}
