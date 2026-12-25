/**
 * Background auto-cancel sweep for stale PLACED orders.
 *
 * An order that stays in PLACED (never confirmed by the kitchen) for longer than
 * PLACED_ORDER_AUTO_CANCEL_MS (2 hours) is cancelled here without needing a human
 * to PATCH it — so it disappears from the kitchen board and the POS bill
 * settlement queue on its own. Orders that already moved past PLACED
 * (PREPARING / READY / SERVED) are NEVER touched: the kitchen has acknowledged
 * them and only staff decide their fate.
 */

import { db } from '../database/db';
import { appendTimeline } from './orders';
import { isPlacedOrderStale } from './billing-state';

/** Cancels every stale PLACED order across all tenants. Returns how many were cancelled. */
export function sweepStalePlacedOrders(now = Date.now()): number {
  let cancelled = 0;
  for (const order of db.orders.values()) {
    // isPlacedOrderStale() itself checks status === 'PLACED' + 2h age.
    if (!isPlacedOrderStale(order, now)) continue;

    const prev = order.status;
    order.status = 'CANCELLED';
    order.updatedAt = new Date().toISOString();
    order.cancelledAt = order.updatedAt;
    order.cancellationReason = 'Auto-cancelled: not confirmed by the kitchen within 2 hours';
    appendTimeline(order, 'STATUS', {
      from: prev,
      to: 'CANCELLED',
      actor: 'system',
      detail: 'Auto-cancel after 2-hour unconfirmed period',
    });
    db.saveOrder(order);

    // Free the dine-in table so the QR menu can seat the next guest.
    if (order.tableId) {
      const table = db.tables.get(order.tableId);
      if (table && table.activeOrderId === order.id) {
        table.status = 'AVAILABLE';
        table.activeOrderId = undefined;
        db.saveTable(table);
      }
    }

    db.logAudit({
      tenantId: order.tenantId,
      actor: 'system',
      action: 'ORDER_STATUS_CHANGED',
      entityType: 'RestaurantOrder',
      entityId: order.id,
      details: `${order.orderNumber} → CANCELLED (auto-after 2h sweep)`,
    });
    cancelled += 1;
  }
  return cancelled;
}
