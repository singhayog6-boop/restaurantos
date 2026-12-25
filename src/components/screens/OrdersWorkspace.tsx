/**
 * OrdersWorkspace — the owner's universal order history & search.
 *
 * All data is fetched server-side (search + filters + pagination), so the browser never
 * downloads the whole order database. A failed request is surfaced as an error with Retry —
 * it is never presented as an empty success. Cancellation and refunds run against the
 * server's idempotent endpoints and leave the order in history (never deleted).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { formatMinorCurrency } from '../../lib/design-tokens';
import {
  Search,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ReceiptText,
  XCircle,
  Undo2,
  Download,
  RefreshCw,
  AlertTriangle,
  Filter,
} from 'lucide-react';

type Row = any;
type Meta = { page: number; pageSize: number; total: number; totalPages: number };

const STATUS_CHIP: Record<string, string> = {
  PLACED: 'bg-sky-100 text-sky-800 border-sky-200',
  PREPARING: 'bg-amber-100 text-amber-800 border-amber-200',
  READY: 'bg-violet-100 text-violet-800 border-violet-200',
  SERVED: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  COMPLETED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  CANCELLED: 'bg-rose-100 text-rose-800 border-rose-200',
};

const PAYMENT_CHIP: Record<string, string> = {
  PAID: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  UNPAID: 'bg-neutral-100 text-neutral-600 border-neutral-200',
  REFUNDED: 'bg-amber-100 text-amber-800 border-amber-200',
};

type QuickView =
  | 'ALL'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'PENDING'
  | 'PAID'
  | 'REFUNDED';

const QUICK_VIEW_FILTERS: Record<QuickView, { status?: string; paymentStatus?: string }> = {
  ALL: {},
  ACTIVE: { status: 'PLACED,PREPARING,READY,SERVED' },
  COMPLETED: { status: 'COMPLETED' },
  CANCELLED: { status: 'CANCELLED' },
  PENDING: { paymentStatus: 'UNPAID' },
  PAID: { paymentStatus: 'PAID' },
  REFUNDED: { paymentStatus: 'REFUNDED' },
};

export function OrdersWorkspace() {
  const { activeTenant, outlets, memberships } = useStore();
  const role = useMemo(
    () => memberships.find((m) => m.tenantId === activeTenant?.id)?.role || '',
    [memberships, activeTenant?.id],
  );
  const canRefund = role === 'OWNER' || role === 'MANAGER';

  const [quickView, setQuickView] = useState<QuickView>('ALL');
  const [query, setQuery] = useState('');
  const [sourceF, setSourceF] = useState('');
  const [typeF, setTypeF] = useState('');
  const [outletF, setOutletF] = useState('');
  const [fromD, setFromD] = useState('');
  const [toD, setToD] = useState('');
  const [page, setPage] = useState(1);
  const [reload] = useState(0);

  const [rows, setRows] = useState<Row[]>([]);
  const [meta, setMeta] = useState<Meta>({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);

  const quick = QUICK_VIEW_FILTERS[quickView];

  const fetchPage = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await api.tenantOrdersSearch({
          search: query.trim() || undefined,
          status: quick.status,
          paymentStatus: quick.paymentStatus,
          source: sourceF || undefined,
          orderType: typeF || undefined,
          outletId: outletF || undefined,
          from: fromD ? new Date(`${fromD}T00:00:00`).toISOString() : undefined,
          to: toD ? new Date(`${toD}T23:59:59.999`).toISOString() : undefined,
          page: targetPage,
          pageSize: 25,
        });
        setRows(res.rows);
        setMeta(res.meta);
        setPage(res.meta.page);
      } catch (e: any) {
        // A failed fetch must never look like "no orders".
        setRows([]);
        setMeta({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
        setLoadError(e?.message || 'Could not load orders. Check your connection and retry.');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, quick.status, quick.paymentStatus, sourceF, typeF, outletF, fromD, toD, reload],
  );

  // Debounced reload whenever a filter/search/page input changes (back to page 1).
  useEffect(() => {
    setPage(1);
    const t = setTimeout(() => void fetchPage(1), 300);
    return () => clearTimeout(t);
  }, [fetchPage]);

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    setActionNote(null);
    setActionError(null);
    setCancelReason('');
    setRefundReason('');
    try {
      const full = await api.tenantOrderDetail(id);
      setDetail(full);
    } catch (e: any) {
      setDetail(null);
      setActionError(e?.message || 'Could not load order details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (label: string, fn: () => Promise<any>) => {
    setActionBusy(true);
    setActionError(null);
    setActionNote(null);
    try {
      const updated = await fn();
      setActionNote(`${label} — done.`);
      if (updated?.id) setDetail(updated);
      void fetchPage(page); // refresh the list from the server
    } catch (e: any) {
      setActionError(e?.message || `${label} failed.`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = () => {
    if (!detail) return;
    void runAction('Order cancelled', () =>
      api.updateOrderStatus(detail.id, 'CANCELLED', cancelReason.trim() || 'Cancelled by owner'),
    );
  };

  const handleRefund = () => {
    if (!detail) return;
    void runAction('Order refunded', () => api.refundOrder(detail.id, refundReason.trim() || 'Refund issued by owner'));
  };

  const handleExportCsv = async () => {
    setCsvBusy(true);
    setActionError(null);
    try {
      const text = await api.reportsCsv();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `orders-${activeTenant?.slug || 'export'}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e: any) {
      setActionError(e?.message || 'CSV export failed.');
    } finally {
      setCsvBusy(false);
    }
  };

  const quickBtn = (id: QuickView, label: string) => (
    <button
      key={id}
      onClick={() => setQuickView(id)}
      className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
        quickView === id
          ? 'bg-neutral-900 text-white border-neutral-900'
          : 'bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50'
      }`}
    >
      {label}
    </button>
  );

  const inputCls =
    'px-3 py-2 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700';

  return (
    <div className="space-y-4">
      {/* Quick views + universal search */}
      <div className="flex flex-wrap items-center gap-2">
        {quickBtn('ALL', 'All')}
        {quickBtn('ACTIVE', 'Active')}
        {quickBtn('COMPLETED', 'Completed')}
        {quickBtn('CANCELLED', 'Cancelled')}
        {quickBtn('PENDING', 'Pending payment')}
        {quickBtn('PAID', 'Paid')}
        {quickBtn('REFUNDED', 'Refunds')}
        <button
          onClick={() => void handleExportCsv()}
          disabled={csvBusy}
          className="ml-auto px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {csvBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          Export CSV
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search order number, customer phone, customer name, item name, payment reference…"
            className="w-full pl-9 pr-3 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-500">
            <Filter className="w-3 h-3" /> Filters
          </span>
          <select value={sourceF} onChange={(e) => setSourceF(e.target.value)} className={inputCls}>
            <option value="">All sources</option>
            <option value="POS">Counter / POS</option>
            <option value="QR_GUEST">Guest QR</option>
          </select>
          <select value={typeF} onChange={(e) => setTypeF(e.target.value)} className={inputCls}>
            <option value="">All order types</option>
            <option value="DINE_IN">Dine in</option>
            <option value="TAKEAWAY">Takeaway</option>
            <option value="DELIVERY">Delivery</option>
          </select>
          {outlets.length > 1 && (
            <select value={outletF} onChange={(e) => setOutletF(e.target.value)} className={inputCls}>
              <option value="">All outlets</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
          <label className="text-[11px] text-neutral-500 inline-flex items-center gap-1">
            From
            <input type="date" value={fromD} onChange={(e) => setFromD(e.target.value)} className={inputCls} />
          </label>
          <label className="text-[11px] text-neutral-500 inline-flex items-center gap-1">
            To
            <input type="date" value={toD} onChange={(e) => setToD(e.target.value)} className={inputCls} />
          </label>
          <button
            onClick={() => {
              setQuery('');
              setSourceF('');
              setTypeF('');
              setOutletF('');
              setFromD('');
              setToD('');
              setQuickView('ALL');
            }}
            className="text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 underline cursor-pointer"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Results */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        {loadError ? (
          <div className="p-6 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
            <p className="text-sm text-rose-700">{loadError}</p>
            <button
              onClick={() => void fetchPage(page)}
              className="px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        ) : loading ? (
          <div className="p-8 text-center text-neutral-500 text-sm inline-flex items-center justify-center gap-2 w-full">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-700" /> Loading orders…
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center space-y-1">
            <ReceiptText className="w-6 h-6 text-neutral-300 mx-auto" />
            <p className="text-sm font-semibold text-neutral-700">No orders match this view</p>
            <p className="text-xs text-neutral-400">
              {query || sourceF || typeF || fromD || toD || quickView !== 'ALL'
                ? 'Try clearing filters or a different search term.'
                : 'Orders will appear here as soon as they are placed.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wide text-neutral-400 border-b border-neutral-100">
                  <th className="px-4 py-2.5 font-semibold">Order</th>
                  <th className="px-4 py-2.5 font-semibold">Placed</th>
                  <th className="px-4 py-2.5 font-semibold">Customer</th>
                  <th className="px-4 py-2.5 font-semibold">Items</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Payment</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => void openDetail(o.id)}
                    className="border-b border-neutral-50 hover:bg-emerald-50/40 cursor-pointer"
                  >
                    <td className="px-4 py-3">
                      <span className="font-mono font-bold text-neutral-900">#{o.orderNumber}</span>
                      <span className="block text-[10px] text-neutral-400">
                        {o.source === 'QR_GUEST' ? 'QR' : 'POS'} · {o.orderType}
                        {o.tableNumber ? ` · ${o.tableNumber}` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-600 whitespace-nowrap">{new Date(o.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-3 text-neutral-700">
                      {o.customerName || '—'}
                      {o.customerPhone && <span className="block text-[10px] text-neutral-400 font-mono">{o.customerPhone}</span>}
                    </td>
                    <td className="px-4 py-3 text-neutral-600 max-w-[220px]">
                      <span className="line-clamp-2">
                        {o.items.map((i: any) => `${i.quantity}× ${i.itemName}`).join(', ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-neutral-900 whitespace-nowrap">
                      {formatMinorCurrency(o.totalMinor, activeTenant?.currency || 'INR')}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${STATUS_CHIP[o.status] || ''}`}>
                        {o.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${PAYMENT_CHIP[o.paymentStatus] || ''}`}>
                        {o.paymentStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="text-[10px] text-emerald-700 font-semibold">Details →</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loadError && !loading && meta.total > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-neutral-100 text-xs text-neutral-500">
            <span>
              {meta.total} order{meta.total === 1 ? '' : 's'} · page {meta.page} of {meta.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void fetchPage(Math.max(meta.page - 1, 1))}
                disabled={meta.page <= 1}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                onClick={() => void fetchPage(Math.min(meta.page + 1, meta.totalPages))}
                disabled={meta.page >= meta.totalPages}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail drawer */}
      {(detail || detailLoading) && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => !actionBusy && setDetail(null)}>
          <div
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {detailLoading || !detail ? (
              <div className="p-6 text-center text-neutral-500 text-sm inline-flex items-center justify-center gap-2 w-full">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700" /> Loading details…
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between border-b border-neutral-100 pb-3">
                  <div>
                    <p className="text-lg font-bold font-mono text-neutral-900">#{detail.orderNumber}</p>
                    <p className="text-xs text-neutral-500">
                      {new Date(detail.createdAt).toLocaleString()} · {detail.source === 'QR_GUEST' ? 'Guest QR' : 'Counter POS'} · {detail.orderType}
                      {detail.tableNumber ? ` · Table ${detail.tableNumber}` : ''}
                    </p>
                  </div>
                  <button onClick={() => setDetail(null)} className="text-neutral-400 hover:text-neutral-700 cursor-pointer text-sm font-bold">
                    ✕
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${STATUS_CHIP[detail.status] || ''}`}>
                    {detail.status}
                  </span>
                  <span className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${PAYMENT_CHIP[detail.paymentStatus] || ''}`}>
                    {detail.paymentStatus}
                  </span>
                  {detail.paymentMethod && (
                    <span className="px-2.5 py-1 rounded-full border border-neutral-200 bg-neutral-100 text-neutral-600 text-[11px] font-semibold">
                      {detail.paymentMethod}
                      {detail.paymentReference ? ` · ${detail.paymentReference}` : ''}
                    </span>
                  )}
                </div>

                {(detail.customerName || detail.customerPhone) && (
                  <p className="text-xs text-neutral-600">
                    <span className="font-semibold">Customer:</span> {detail.customerName || '—'}
                    {detail.customerPhone ? ` · ${detail.customerPhone}` : ''}
                  </p>
                )}

                {/* Receipt */}
                <div className="rounded-xl border border-neutral-200 p-4 space-y-1.5 text-xs font-mono">
                  {detail.items.map((i: any, idx: number) => (
                    <div key={idx} className="flex justify-between text-neutral-700">
                      <span>
                        {i.quantity}× {i.itemName}
                      </span>
                      <span>{formatMinorCurrency(i.totalMinor, activeTenant?.currency || 'INR')}</span>
                    </div>
                  ))}
                  <div className="flex justify-between text-neutral-500 pt-2 border-t border-neutral-100">
                    <span>Subtotal</span>
                    <span>{formatMinorCurrency(detail.subtotalMinor, activeTenant?.currency || 'INR')}</span>
                  </div>
                  {detail.discountMinor > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount{detail.couponCode ? ` (${detail.couponCode})` : ''}</span>
                      <span>-{formatMinorCurrency(detail.discountMinor, activeTenant?.currency || 'INR')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-neutral-500">
                    <span>GST ({detail.taxRatePercent ?? 5}%)</span>
                    <span>{formatMinorCurrency(detail.taxMinor, activeTenant?.currency || 'INR')}</span>
                  </div>
                  <div className="flex justify-between font-bold text-sm text-neutral-900 pt-1.5 border-t border-neutral-200">
                    <span>Total</span>
                    <span className="text-emerald-800">{formatMinorCurrency(detail.totalMinor, activeTenant?.currency || 'INR')}</span>
                  </div>
                  {detail.refund && (
                    <div className="flex justify-between text-amber-700 text-[11px] font-sans pt-1">
                      <span>Refunded {new Date(detail.refund.at).toLocaleString()}</span>
                      <span>{detail.refund.reason}</span>
                    </div>
                  )}
                </div>

                {/* Audit timeline — persisted with the order */}
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-neutral-400 font-semibold mb-2">Audit timeline</p>
                  <div className="space-y-1.5">
                    {(detail.timeline || []).length === 0 && (
                      <p className="text-xs text-neutral-400">No recorded events for this order.</p>
                    )}
                    {(detail.timeline || []).map((ev: any, i: number) => (
                      <div key={i} className="flex items-start gap-2.5 text-xs">
                        <span className="font-mono text-[10px] text-neutral-400 w-32 shrink-0 pt-0.5">
                          {new Date(ev.at).toLocaleString()}
                        </span>
                        <span className="font-semibold text-neutral-700">
                          {ev.event}
                          {ev.from && ev.to ? `: ${ev.from} → ${ev.to}` : ''}
                        </span>
                        {ev.detail && <span className="text-neutral-500">— {ev.detail}</span>}
                      </div>
                    ))}
                  </div>
                </div>

                {actionNote && <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{actionNote}</p>}
                {actionError && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{actionError}</p>}

                {/* Actions */}
                <div className="border-t border-neutral-100 pt-4 space-y-3">
                  {detail.status !== 'CANCELLED' && detail.status !== 'COMPLETED' && (
                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-neutral-600 block">Cancel order (optional reason)</label>
                      <input
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="e.g. Guest changed their mind"
                        maxLength={300}
                        className="w-full px-3 py-2 text-xs border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-300"
                      />
                      <button
                        onClick={handleCancel}
                        disabled={actionBusy}
                        className="w-full py-2.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" /> Cancel this order
                      </button>
                    </div>
                  )}
                  {detail.paymentStatus === 'PAID' && canRefund && (
                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-neutral-600 block">Refund reason</label>
                      <input
                        value={refundReason}
                        onChange={(e) => setRefundReason(e.target.value)}
                        placeholder="e.g. Item unavailable after payment"
                        maxLength={300}
                        className="w-full px-3 py-2 text-xs border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-300"
                      />
                      <button
                        onClick={handleRefund}
                        disabled={actionBusy}
                        className="w-full py-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
                        Refund payment
                      </button>
                    </div>
                  )}
                  {detail.paymentStatus === 'PAID' && !canRefund && (
                    <p className="text-[11px] text-neutral-400">Refunds are limited to owners and managers.</p>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
