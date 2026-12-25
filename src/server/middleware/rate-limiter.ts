/**
 * RestaurantOS â€” In-Memory Sliding-Window Rate Limiter
 * Throttles abuse-prone authentication, checkout, and webhook endpoints.
 */

import { Request, Response, NextFunction } from 'express';
import { AppError } from '../errors';

interface RateLimitRecord {
  timestamps: number[];
}

const clientRequestBuckets = new Map<string, RateLimitRecord>();
let limiterSeq = 0;

export function rateLimiter(options: { windowMs: number; maxRequests: number }) {
  const { windowMs, maxRequests } = options;
  // Each limiter instance gets its own bucket namespace so a route-level limiter
  // (e.g. login) never double-counts requests already seen by an app-level
  // limiter, and public-read traffic never shares quota with public-writes.
  const limiterId = `rl${++limiterSeq}`;

  return (req: Request, res: Response, next: NextFunction) => {
    // Identify client by IP or forwarding header
    const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
    const key = `${limiterId}:${ip}:${req.baseUrl || req.path}`;
    const now = Date.now();

    let record = clientRequestBuckets.get(key);
    if (!record) {
      record = { timestamps: [] };
      clientRequestBuckets.set(key, record);
    }

    // Filter out timestamps outside the active sliding window
    record.timestamps = record.timestamps.filter((ts) => now - ts < windowMs);

    if (record.timestamps.length >= maxRequests) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000).toString());
      throw new AppError(
        429,
        'INVALID_PARAMETERS',
        'Too many requests from this client. Please slow down.'
      );
    }

    record.timestamps.push(now);
    res.setHeader('X-RateLimit-Limit', maxRequests.toString());
    res.setHeader('X-RateLimit-Remaining', (maxRequests - record.timestamps.length).toString());

    next();
  };
}
