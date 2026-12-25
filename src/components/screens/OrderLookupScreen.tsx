/**
 * OrderLookupScreen — reopen an order without an account.
 * Entry modes (all server-authorized, nothing phone-only):
 *  - Receipt token: guest enters restaurant slug + order number (public endpoint).
 *  - Saved receipt link: /m/<slug>#/order-lookup?link=<recoveryToken> auto-recovers via the
 *    capability token — nothing to remember or retype.
 *  - "My orders (this device)": orders placed from this browser are indexed locally and
 *    reopen with one tap (each fetch is still authorized by its unguessable token).
 */

import React, { useState, useEffect } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { listMyOrders, MyOrderEntry } from '../../lib/myOrders';
import { Search, Loader2, ArrowLeft, ReceiptText, CheckCircle2, ChefHat, Bell, UtensilsCrossed, Link2, Smartphone, RotateCcw, CreditCard } from 'lucide-react';

type TrackedOrder = {
  orderNumber: string;
  status: string;
  paymentStatus: string;
  orderType: string;
  source?: string | null;
  tableNumber: string | null;
  restaurantSlug?: string | null;
  restaurantName?: string | null;
  customerName?: string | null;
  recoveryToken?: string | null;
  items: Array<{ itemName: string; quantity: number; kdsStatus?: string }>;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  taxRatePercent?: number;
  totalMinor: number;
  currency: string;
  couponCode: string | null;
  createdAt: string;
  updatedAt: string;
};

const STATUS_STEPS: Array<{ key: string; label: string; icon: React.ReactNode }> = [
  { key: 'PLACED', label: 'Order placed', icon: <ReceiptText className="w-4 h-4" /> },
  { key: 'PREPARING', label: 'Preparing', icon: <ChefHat className="w-4 h-4" /> },
  { key: 'READY', label: 'Ready', icon: <Bell className="w-4 h-4" /> },
  { key: 'SERVED', label: 'Served', icon: <UtensilsCrossed className="w-4 h-4" /> },
  { key: 'COMPLETED', label: 'Completed', icon: <CheckCircle2 className="w-4 h-4" /> },
];

function stepIndex(status: string): number {
  const i = STATUS_STEPS.findIndex((s) => s.key === status);
  if (status === 'CANCELLED') return -1;
  return i;
}

export function OrderLookupScreen() {
  const { activeTenant, authToken, qrPublic, setCurrentScreen } = useStore();

  // Owner preview: prefill with the signed-in restaurant. Guest QR session: prefill from the
  // public menu payload so the diner only has to type the receipt token.
  const prefilledSlug = authToken ? activeTenant.slug : qrPublic?.slug || '';
  // Receipt handoff: the guest confirmation's "Track this order live" stores the token here
  // so tracking opens pre-filled and searches immediately — no retyping.
  const [handoff] = useState<{ slug?: string; token?: string } | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem('ros_lookup_prefill') || 'null');
    } catch {
      return null;
    }
  });
  const [slug, setSlug] = useState(prefilledSlug || handoff?.slug || '');
  const [token, setToken] = useState(handoff?.token || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [myOrders] = useState<MyOrderEntry[]>(() => listMyOrders());
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderNote, setReorderNote] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = slug.trim().toLowerCase().replace(/^\/+/, '').replace(/^m\//, '');
    const t = token.trim();
    if (!s || !t) return;
    setBusy(true);
    setError(null);
    setOrder(null);
    try {
      const data = await api.publicOrderByToken(s, t);
      setOrder(data);
    } catch (err: any) {
      setError(err?.message || 'No order found for that token.');
    } finally {
      setBusy(false);
    }
  };

  /** Reopen an order from its capability receipt link — no slug/number needed. */
  const recoverByLink = async (t: string) => {
    if (!t) return;
    setBusy(true);
    setError(null);
    setOrder(null);
    try {
      const data = await api.publicOrderRecover(t);
      setOrder(data);
      if (data?.restaurantSlug) setSlug(data.restaurantSlug);
    } catch (err: any) {
      setError(err?.message || 'This order link is no longer valid.');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Reorder: rebuild the cart from this order's items using the restaurant's live menu
   * (only items still available on the menu are carried over), then jump to the menu.
   */
  const handleReorder = async () => {
    if (!order) return;
    setReorderBusy(true);
    setReorderNote(null);
    try {
      const s = order.restaurantSlug || slug.trim().toLowerCase().replace(/^\/+/, '').replace(/^m\//, '');
      if (!s) throw new Error('Restaurant not found for this order.');
      const menu = await api.publicMenu(s);
      const byName = new Map<string, any>();
      for (const item of menu?.items || []) {
        if (item.isAvailable !== false) byName.set(String(item.name || '').trim().toLowerCase(), item);
      }
      const lines: Array<{ menuItemId: string; quantity: number }> = [];
      for (const li of order.items) {
        const match = byName.get(String(li.itemName || '').trim().toLowerCase());
        if (match) lines.push({ menuItemId: match.id, quantity: li.quantity });
      }
      if (lines.length === 0) throw new Error('Those dishes are not on the menu right now.');
      sessionStorage.setItem('ros_reorder', JSON.stringify({ slug: s, items: lines }));
      if (qrPublic?.slug !== s) {
        // Land on the guest menu for this restaurant; it seeds the cart from ros_reorder.
        window.location.hash = `/m/${s}`;
        window.location.reload();
      } else {
        setCurrentScreen('customer_qr');
      }
    } catch (err: any) {
      setReorderNote(err?.message || 'Could not reorder these items.');
    } finally {
      setReorderBusy(false);
    }
  };

  // Arrived with a receipt token → run the lookup immediately.
  const autoSearched = React.useRef(false);
  useEffect(() => {
    if (autoSearched.current) return;
    // 1) Permanent receipt link pasted/opened: ?link=<recoveryToken> in the hash.
    const linkMatch = /[?&]link=([a-f0-9]{16,128})/i.exec(window.location.hash);
    if (linkMatch?.[1]) {
      autoSearched.current = true;
      void recoverByLink(linkMatch[1]);
      return;
    }
    // 2) Handoff from the confirmation page.
    if (handoff?.token) {
      autoSearched.current = true;
      void handleSearch({ preventDefault: () => {} } as React.FormEvent);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goBack = () => {
    if (qrPublic) setCurrentScreen('customer_qr'); // guest came from the QR menu — return there
    else setCurrentScreen(authToken ? 'overview' : 'home');
  };
  const activeIdx = order ? stepIndex(order.status) : -1;
  const cancelled = order?.status === 'CANCELLED';

  const inputCls = 'w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 transition';

  return (
    <div className="min-h-screen bg-canvas">
      <div className="max-w-xl mx-auto px-6 py-10 space-y-6">
        <div>
          <button onClick={goBack} className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer inline-flex items-center gap-1 mb-3">
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-lg bg-emerald-800 text-white grid place-items-center">
              <Search className="w-4 h-4" />
            </span>
            Track your order
          </h1>
          <p className="text-sm text-neutral-500 mt-1.5">
            Enter the restaurant and the order token printed on your receipt to see live status.
          </p>
        </div>

        <form onSubmit={handleSearch} className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-4">
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="lookup-slug">Restaurant</label>
            <input
              id="lookup-slug"
              className={inputCls}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. grand-haveli-delhi"
              disabled={!!authToken}
            />
            {!authToken && <p className="text-[11px] text-neutral-400 mt-1">The short name from the menu link (after /m/).</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="lookup-token">Order token</label>
            <input
              id="lookup-token"
              className={`${inputCls} font-mono uppercase`}
              value={token}
              onChange={(e) => setToken(e.target.value.toUpperCase())}
              placeholder="ORD-XXXXXX"
              autoComplete="off"
            />
          </div>
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button
            type="submit"
            disabled={busy || !slug.trim() || !token.trim()}
            className="w-full py-3 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {busy ? 'Looking up…' : 'Find my order'}
          </button>

          {/* Receipt-link recovery: paste the saved link (or its token) — no order number needed */}
          <div className="pt-3 border-t border-neutral-100 space-y-2">
            <label className="block text-sm font-medium text-neutral-700" htmlFor="lookup-link">
              Or open your saved receipt link
            </label>
            <div className="flex gap-2">
              <input
                id="lookup-link"
                className={`${inputCls} flex-1 font-mono text-xs`}
                placeholder="Paste the saved link (…?link=…) here"
                disabled={busy}
                onKeyDown={async (e) => {
                  if (e.key !== 'Enter') return;
                  const raw = (e.target as HTMLInputElement).value.trim();
                  const m = /[?&]link=([a-f0-9]{16,128})/i.exec(raw) || /^([a-f0-9]{16,128})$/i.exec(raw);
                  if (m) await recoverByLink(m[1]);
                  else setError('That does not look like a valid order link.');
                }}
              />
            </div>
          </div>
        </form>

        {/* Orders placed from this device */}
        {!order && myOrders.length > 0 && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-800">
              <Smartphone className="w-4 h-4 text-emerald-700" />
              My orders on this device
            </div>
            <div className="space-y-2">
              {myOrders.map((m) => (
                <button
                  key={m.recoveryToken}
                  onClick={() => void recoverByLink(m.recoveryToken)}
                  disabled={busy}
                  className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border border-neutral-200 hover:border-emerald-300 hover:bg-emerald-50/50 text-left transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-bold font-mono text-neutral-900 truncate">#{m.orderNumber}</span>
                    <span className="block text-[11px] text-neutral-500 truncate">
                      {m.restaurantName} · {m.tableNumber ? `Table ${m.tableNumber} · ` : ''}
                      {new Date(m.placedAt).toLocaleString()}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                    Open <Link2 className="w-3 h-3" />
                  </span>
                </button>
              ))}
            </div>
            <p className="text-[10px] text-neutral-400 leading-snug">
              Stored only in this browser. Every open is verified by the order's private link token.
            </p>
          </div>
        )}

        {myOrders.length === 0 && !order && (
          <p className="text-[11px] text-neutral-400 text-center">
            Orders you place from this device will appear here for one-tap reopening.
          </p>
        )}

        {/* Status timeline */}
        {order && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-neutral-400 font-semibold">Order token</p>
                <p className="text-lg font-bold font-mono text-neutral-900">{order.orderNumber}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-wide text-neutral-400 font-semibold">Table</p>
                <p className="text-lg font-bold font-mono text-neutral-900">{order.tableNumber || order.orderType}</p>
              </div>
            </div>

            {/* Payment + customer reference (identity only if the guest provided it) */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                  order.paymentStatus === 'PAID'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : order.paymentStatus === 'REFUNDED'
                    ? 'bg-amber-100 text-amber-800 border border-amber-200'
                    : 'bg-neutral-100 text-neutral-600 border border-neutral-200'
                }`}
              >
                <CreditCard className="w-3 h-3" />
                {order.paymentStatus === 'PAID' ? 'Paid' : order.paymentStatus === 'REFUNDED' ? 'Refunded' : 'Pay at counter'}
              </span>
              {order.source && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-neutral-100 text-neutral-500 border border-neutral-200">
                  {order.source === 'QR_GUEST' ? 'Ordered via QR' : 'Ordered at counter'}
                </span>
              )}
              {order.customerName && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-neutral-100 text-neutral-500 border border-neutral-200">
                  {order.customerName}
                </span>
              )}
            </div>

            {cancelled ? (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700 font-medium text-center">
                This order was cancelled.
              </div>
            ) : (
              <div className="space-y-2">
                {STATUS_STEPS.map((step, i) => {
                  const done = activeIdx >= i;
                  const current = activeIdx === i;
                  return (
                    <div
                      key={step.key}
                      className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border transition-colors ${
                        current
                          ? 'border-emerald-300 bg-emerald-50'
                          : done
                          ? 'border-emerald-100 bg-emerald-50/40'
                          : 'border-neutral-100 bg-neutral-50/50'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full grid place-items-center ${
                          done ? 'bg-emerald-700 text-white' : 'bg-neutral-200 text-neutral-400'
                        }`}
                      >
                        {step.icon}
                      </span>
                      <span className={`text-sm font-medium ${current ? 'text-emerald-900' : done ? 'text-emerald-800' : 'text-neutral-400'}`}>
                        {step.label}
                      </span>
                      {current && (
                        <span className="ml-auto text-[10px] font-semibold uppercase tracking-wide text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                          Now
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Items + totals */}
            <div className="space-y-2 pt-1 border-t border-neutral-100">
              {order.items.map((it, i) => (
                <div key={i} className="flex justify-between text-xs text-neutral-700">
                  <span>{it.quantity}× {it.itemName}</span>
                  {it.kdsStatus && <span className="text-neutral-400 font-mono text-[10px]">{it.kdsStatus}</span>}
                </div>
              ))}
              <div className="flex justify-between text-xs text-neutral-500 pt-2 border-t border-neutral-100">
                <span>Subtotal</span>
                <span className="font-mono">{formatMinorCurrency(order.subtotalMinor, order.currency)}</span>
              </div>
              {order.discountMinor > 0 && (
                <div className="flex justify-between text-xs text-emerald-700">
                  <span>Coupon {order.couponCode ? `(${order.couponCode})` : ''} discount</span>
                  <span className="font-mono">-{formatMinorCurrency(order.discountMinor, order.currency)}</span>
                </div>
              )}
              <div className="flex justify-between text-xs text-neutral-500">
                <span>GST ({order.taxRatePercent ?? 5}%)</span>
                <span className="font-mono">{formatMinorCurrency(order.taxMinor, order.currency)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-neutral-900 pt-1.5 border-t border-neutral-200">
                <span>Total</span>
                <span className="font-mono text-emerald-800">{formatMinorCurrency(order.totalMinor, order.currency)}</span>
              </div>
            </div>

            {/* Reorder: rebuilds the cart from live menu availability */}
            {order.status !== 'CANCELLED' && (
              <div className="pt-1 space-y-2">
                <button
                  onClick={() => void handleReorder()}
                  disabled={reorderBusy}
                  className="w-full py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {reorderBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  {reorderBusy ? 'Checking the menu…' : 'Order these again'}
                </button>
                {reorderNote && <p className="text-[11px] text-rose-600 text-center">{reorderNote}</p>}
              </div>
            )}

            <p className="text-[11px] text-neutral-400 text-center">
              Status updates live from the kitchen display — no need to refresh.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
