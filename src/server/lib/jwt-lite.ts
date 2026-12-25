/**
 * Minimal HMAC-SHA256 JWT implementation (no external dependency).
 * Sufficient for access tokens. Prefer full jsonwebtoken in production once installed.
 */
import crypto from 'crypto';
import { CONFIG } from '../config';

function b64url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input) : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64urlJson(obj: unknown): string {
  return b64url(JSON.stringify(obj));
}

export function sign(payload: Record<string, unknown>, expiresInSeconds = 8 * 3600): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSeconds };
  const data = `${b64urlJson(header)}.${b64urlJson(body)}`;
  const sig = crypto.createHmac('sha256', CONFIG.jwtSecret).update(data).digest();
  return `${data}.${b64url(sig)}`;
}

export function verify(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token format');
  const [h, p, s] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  let suppliedSignature: Buffer;
  try {
    header = JSON.parse(Buffer.from(h.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    payload = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    suppliedSignature = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  } catch {
    throw new Error('Invalid token encoding');
  }
  if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new Error('Unsupported token algorithm');
  const data = `${h}.${p}`;
  const expectedSignature = crypto.createHmac('sha256', CONFIG.jwtSecret).update(data).digest();
  // Compare decoded bytes in constant time. Check lengths first because timingSafeEqual throws
  // when buffer lengths differ.
  if (suppliedSignature.length !== expectedSignature.length || !crypto.timingSafeEqual(suppliedSignature, expectedSignature)) {
    throw new Error('Invalid signature');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('Token expiry is missing or invalid');
  }
  if (Math.floor(Date.now() / 1000) >= payload.exp) {
    const err: any = new Error('Token expired');
    err.name = 'TokenExpiredError';
    throw err;
  }
  return payload;
}
