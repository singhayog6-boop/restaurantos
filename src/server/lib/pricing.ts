/**
 * Pure, dependency-free order pricing helpers. All money is integer minor units (paise).
 * Tax rates are percentages with at most 2 decimals and are converted to integer basis points,
 * so no floating-point arithmetic touches money.
 */

export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

/** Parses/validates a percentage into integer basis points (1% = 100 bp). Throws on invalid input. */
export function percentToBasisPoints(rate: unknown, label = 'tax rate'): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error(`Invalid ${label}: must be a number between 0 and 100`);
  }
  const bp = Math.round(rate * 100);
  if (Math.abs(rate * 100 - bp) > 1e-9) {
    throw new Error(`Invalid ${label}: at most 2 decimal places are supported`);
  }
  return bp;
}

/** Parses an env string (RESTAURANT_TAX_RATE_PERCENT). Unset/empty -> fallback; invalid -> throws. */
export function parseTaxRateEnv(raw: string | undefined, fallbackPercent: number): number {
  if (raw === undefined || raw.trim() === '') return fallbackPercent;
  const n = Number(raw);
  const label = `RESTAURANT_TAX_RATE_PERCENT '${raw}'`;
  percentToBasisPoints(n, label); // validates range + precision
  return n;
}

/**
 * Picks the effective rate: a tenant-specific rate if the field is present (and must then be valid),
 * otherwise the configured default. An invalid tenant rate throws instead of silently falling back.
 */
export function resolveTaxRatePercent(tenantRate: unknown, defaultPercent: number): number {
  if (tenantRate === undefined || tenantRate === null) return defaultPercent;
  percentToBasisPoints(tenantRate, 'tenant taxRatePercent');
  return tenantRate as number;
}

/** Tax in minor units, rounded half-up, using integer arithmetic only. */
export function computeTaxMinor(subtotalMinor: number, ratePercent: number): number {
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor < 0) {
    throw new Error('subtotalMinor must be a non-negative integer');
  }
  const bp = percentToBasisPoints(ratePercent);
  return Math.floor((subtotalMinor * bp + 5000) / 10000);
}

export function computeOrderTotals(subtotalMinor: number, ratePercent: number) {
  const taxMinor = computeTaxMinor(subtotalMinor, ratePercent);
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}

/**
 * Validates a tenant coupon code and computes the discount (integer minor units).
 * Returns null when the code is unknown/inactive/expired — callers decide how to surface it.
 * Money math is integer-only: discount = floor(subtotal * percentOff / 100), capped at subtotal.
 */
export function resolveCouponDiscount(
  coupons: Array<{ code: string; percentOff: number; active: boolean; expiresAt?: string }> | undefined,
  rawCode: unknown,
  subtotalMinor: number,
  now: Date = new Date()
): { code: string; percentOff: number; discountMinor: number } | null {
  if (typeof rawCode !== 'string') return null;
  const code = rawCode.trim().toUpperCase();
  if (!code || !Array.isArray(coupons)) return null;
  const coupon = coupons.find((c) => c && typeof c.code === 'string' && c.code.toUpperCase() === code);
  if (!coupon || coupon.active === false) return null;
  if (coupon.expiresAt) {
    const exp = Date.parse(coupon.expiresAt);
    if (Number.isFinite(exp) && now.getTime() > exp) return null;
  }
  const pct = Number(coupon.percentOff);
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) return null;
  const rawDiscount = Math.floor((subtotalMinor * pct) / 100);
  const discountMinor = Math.min(Math.max(rawDiscount, 0), Math.max(subtotalMinor, 0));
  return { code: coupon.code, percentOff: pct, discountMinor };
}
