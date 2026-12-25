/**
 * Provisioning Status & Controlled Retry Routes
 */

import { Router, Response } from 'express';
import { db } from '../../database/db';
import { AppError } from '../../errors';
import {
  AuthenticatedRequest,
  requireAuth,
  requireRole,
} from '../../middleware/auth';
import { processProvisioningJob } from './provisioning.service';

export const provisioningRouter = Router();

// Public-ish status poll by job id (needed during onboarding before full session)
// Still requires knowledge of opaque job id; does not leak other tenants' data.
provisioningRouter.get('/:jobId/status', (req, res) => {
  const { jobId } = req.params;
  const job = db.provisioningJobs.get(jobId);

  if (!job) {
    throw new AppError(404, 'NOT_FOUND', `Provisioning job '${jobId}' not found.`);
  }

  res.json({
    success: true,
    data: {
      id: job.id,
      status: job.status,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      stepsCompleted: job.stepsCompleted,
      currentStep: job.currentStep,
      tenantId: job.status === 'SUCCEEDED' ? job.tenantId : undefined,
      restaurantSlug: job.restaurantSlug,
      lastError: job.status === 'SUCCEEDED' ? undefined : job.lastError,
      updatedAt: job.updatedAt,
    },
    meta: { timestamp: new Date().toISOString() },
  });
});

// Controlled Super Admin retry — must be authenticated platform admin
provisioningRouter.post(
  '/:jobId/retry',
  requireAuth,
  requireRole(['SUPER_ADMIN']),
  async (req: AuthenticatedRequest, res: Response) => {
    const { jobId } = req.params;
    const job = db.provisioningJobs.get(jobId);

    if (!job) {
      throw new AppError(404, 'NOT_FOUND', `Provisioning job '${jobId}' not found.`);
    }

    if (job.status === 'SUCCEEDED') {
      return res.json({
        success: true,
        data: job,
        meta: { message: 'Job already succeeded', timestamp: new Date().toISOString() },
      });
    }

    // Reset to QUEUED and process
    if (job.status === 'PERMANENT_FAILURE') {
      // Super Admin explicitly authorized a fresh attempt cycle.
      job.attempts = 0;
    }
    job.status = 'QUEUED';
    job.lastError = undefined;
    job.currentStep = 'Manual Super Admin retry requested';
    job.updatedAt = new Date().toISOString();
    // Do not increment attempts here; processProvisioningJob will
    db.saveProvisioningJob(job);

    db.logAudit({
      tenantId: (job.tenantId as any) || null,
      actor: req.user!.id,
      action: 'PROVISIONING_JOB_RETRY_REQUESTED',
      entityType: 'ProvisioningJob',
      entityId: job.id,
      details: `Super Admin retry for ${job.restaurantName}${job.attempts === 0 ? ' (fresh attempt cycle after permanent failure)' : ''}`,
    });

    const result = await processProvisioningJob(job.id);

    res.json({
      success: true,
      data: result,
      meta: { timestamp: new Date().toISOString() },
    });
  }
);
