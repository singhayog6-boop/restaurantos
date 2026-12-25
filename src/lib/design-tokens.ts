/**
 * RestaurantOS Design System Tokens & Formatting Utilities
 * Adheres to 60-30-10 palette, tabular numerals, and zero-pill typographic metadata.
 */

/**
 * Format integer minor units (paise) into standard INR or currency string.
 * e.g., 149900 -> "₹1,499.00"
 */
export function formatMinorCurrency(minorUnits: number, currency: string = 'INR'): string {
  const major = minorUnits / 100;
  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(major);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency,
  }).format(major);
}

/**
 * Clean typographic status text generator (Zero-Pill discipline)
 */
export function getStatusTextMeta(status: string): { label: string; dotColor: string; textColor: string } {
  switch (status) {
    case 'ACTIVE':
    case 'SUCCEEDED':
    case 'PAID':
    case 'COMPLETED':
    case 'AVAILABLE':
      return { label: status, dotColor: 'bg-emerald-600', textColor: 'text-emerald-700' };
    case 'PREPARING':
    case 'PAST_DUE':
    case 'OCCUPIED':
    case 'PROCESSING':
      return { label: status, dotColor: 'bg-amber-500', textColor: 'text-amber-700' };
    case 'QUEUED':
    case 'PLACED':
    case 'PENDING':
    case 'TRIALING':
      return { label: status, dotColor: 'bg-blue-500', textColor: 'text-blue-700' };
    case 'CANCELLED':
    case 'SUSPENDED':
    case 'RETRYABLE_FAILURE':
    case 'PERMANENT_FAILURE':
    case 'FAILED':
      return { label: status, dotColor: 'bg-rose-600', textColor: 'text-rose-700' };
    default:
      return { label: status, dotColor: 'bg-neutral-400', textColor: 'text-neutral-600' };
  }
}
