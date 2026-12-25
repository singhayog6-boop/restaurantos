/**
 * Device-local "My orders" index.
 *
 * Guests don't have accounts, so when an order is placed from this browser we remember its
 * recovery token locally. The lookup screen can then reopen any of these orders with one tap
 * â€” no order number to remember, no OTP, no phone lookup. This is a convenience index only:
 * the server still authorizes every fetch via the unguessable token itself.
 */

const STORAGE_KEY = 'ros_my_orders';

export interface MyOrderEntry {
  orderNumber: string;
  /** Capability token â€” sufficient on its own to reopen the order (see /public/orders/recover/:token). */
  recoveryToken: string;
  slug: string;
  restaurantName: string;
  tableNumber?: string | null;
  totalMinor?: number;
  placedAt: string;
}

export function listMyOrders(): MyOrderEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e: any) => e && typeof e.recoveryToken === 'string' && typeof e.orderNumber === 'string',
    );
  } catch {
    return [];
  }
}
