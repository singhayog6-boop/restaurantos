/**
 * RestaurantOS — Structured Error Conventions & Envelopes
 */

import { Request, Response, NextFunction } from 'express';

export type ErrorCode =
  | 'INVALID_PARAMETERS'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ACCOUNT_SUSPENDED'
  | 'NOT_FOUND'
  | 'TENANT_NOT_FOUND'
  | 'TENANT_SUSPENDED'
  | 'SLUG_ALREADY_EXISTS'
  | 'PAYMENT_VERIFICATION_FAILED'
  | 'DUPLICATE_WEBHOOK_EVENT'
  | 'INTERNAL_SERVER_ERROR'
  | 'TENANT_REQUIRED'
  | 'TENANT_TAX_CONFIG_INVALID'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'DUPLICATE_RESOURCE'
  | 'CHECKOUT_EXPIRED'
  | 'DUPLICATE_PAYMENT_REFERENCE'
  | 'INVALID_QR_IMAGE'
  | 'INVALID_STATE'
  | 'INVALID_UPI_ID'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'QR_IMAGE_TOO_LARGE'
  | 'INVALID_COUPON'
  | 'COUPON_EXISTS'
  | 'TABLE_EXISTS'
  | 'ACCOUNT_MISMATCH'
  | 'SLUG_CHECKOUT_IN_PROGRESS'
  | 'PAYMENT_UNDER_REVIEW'
  | 'DUPLICATE_PURCHASE'
  | 'PLAN_EXISTS'
  | 'PLAN_NOT_FOUND'
  | 'PLAN_IN_USE'
  | 'LAST_PLAN'
  | 'MESSAGE_NOT_FOUND';

export class AppError extends Error {
  public statusCode: number;
  public errorCode: ErrorCode;
  public details?: any;

  constructor(statusCode: number, errorCode: ErrorCode, message: string, details?: any) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function errorHandler(
  err: Error | AppError,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.errorCode,
        message: err.message,
        details: err.details,
      },
      meta: {
        timestamp: new Date().toISOString(),
        path: req.path,
      },
    });
  }

  // Unexpected failure: log the full error server-side only. The response is a
  // friendly maintenance notice — never a stack trace, file path, SQL/driver text,
  // hostname or any personal data (emails, tokens, tenant names) that could leak
  // through an error page or a third-party error-monitoring breadcrumb.
  console.error('[UNHANDLED SERVER ERROR]', err);
  const incidentId = `srv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message:
        'We are carrying out scheduled maintenance on this section. Your data is safe — please try again in a moment.',
      incidentId,
    },
    meta: {
      timestamp: new Date().toISOString(),
      path: req.path,
    },
  });
}
