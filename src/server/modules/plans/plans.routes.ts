/**
 * Plan Catalog & Entitlements Router
 */

import { Router } from 'express';
import { db } from '../../database/db';

export const plansRouter = Router();

plansRouter.get('/', (_req, res) => {
  const allPlans = Array.from(db.plans.values());
  res.json({
    success: true,
    data: allPlans,
    meta: {
      timestamp: new Date().toISOString(),
      currency: 'INR',
    },
  });
});
