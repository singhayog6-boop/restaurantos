/**
 * RestaurantOS — Server Environment & Configuration
 */

import dotenv from 'dotenv';
import { parseTaxRateEnv } from './lib/pricing';
dotenv.config();

// In production, refuse to boot with the built-in development secrets.
if ((process.env.NODE_ENV || 'development') === 'production') {
  const required = ['JWT_SECRET', 'WEBHOOK_SECRET'];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables in production: ${missing.join(', ')}`);
  }
  const weak = required.filter((key) => {
    const value = process.env[key] || '';
    return value.length < 32 || /change.?me|example|placeholder|test.?secret|dev.?secret/i.test(value);
  });
  if (weak.length > 0) {
    throw new Error(`Production secrets are too weak or look like placeholders: ${weak.join(', ')}. Use independent random values of at least 32 characters.`);
  }
  if (process.env.JWT_SECRET === process.env.WEBHOOK_SECRET) {
    throw new Error('JWT_SECRET and WEBHOOK_SECRET must be different values in production.');
  }
}

import crypto from 'crypto';

const isProduction = (process.env.NODE_ENV || 'development') === 'production';
const isTest = (process.env.NODE_ENV || 'development') === 'test';
function resolveSecret(name: 'JWT_SECRET' | 'WEBHOOK_SECRET'): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (isProduction) throw new Error(`Missing required environment variable in production: ${name}`);
  const generated = crypto.randomBytes(32).toString('hex');
  if (!isTest) console.warn(`[config] ${name} not set; using an ephemeral dev secret. Set ${name} in .env for stable sessions.`);
  return generated;
}
export const CONFIG = {
  port: parseInt(process.env.PORT || '3000', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: resolveSecret('JWT_SECRET'),
  webhookSecret: resolveSecret('WEBHOOK_SECRET'),
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  manualPaymentUpiId: process.env.MANUAL_PAYMENT_UPI_ID || '',
  manualPaymentQrUrl: process.env.MANUAL_PAYMENT_QR_URL || '',
  defaultCurrency: 'INR',
  defaultTaxRatePercent: 18, // SaaS Subscription GST
  restaurantTaxRatePercent: parseTaxRateEnv(process.env.RESTAURANT_TAX_RATE_PERCENT, 5), // Restaurant F&B GST (env-overridable)
  dataDir: process.env.DATA_DIR || './data',
  localDesktop: process.env.LOCAL_DESKTOP === '1',
};
