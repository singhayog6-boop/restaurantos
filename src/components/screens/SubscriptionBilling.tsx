/**
 * Screen 10: Subscription & Billing Hub
 * Authoritative plan entitlements, usage limits, and server-loaded invoices (print/PDF on demand).
 */

import { useState, useEffect } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { formatMinorCurrency } from '../../lib/design-tokens';
import type { Invoice } from '../../types';
import { CreditCard, Download, ArrowUpRight, Check, AlertCircle, AlertTriangle, Clock } from 'lucide-react';

export function SubscriptionBilling() {
  const { subscription, activeTenant, invoices, plans, outlets, staff, billingStale, setCurrentScreen, pendingCheckoutOrder } = useStore();

  const [upgradeModalOpen, setUpgradeModalOpen] = useState<boolean>(false);
  const [invoiceMsg, setInvoiceMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Track pending manual payment submission so the UI shows "pending" and hides
  // the "Choose a plan / Upgrade" actions until the platform approves or rejects.
  // Browser storage covers the current tab; the server-reported order covers fresh
  // tabs and page reloads, so the full payment detail is always on this screen.
  const [pendingPayment, setPendingPayment] = useState<any>(null);
  useEffect(() => {
    let fromSession: any = null;
    try {
      const saved = sessionStorage.getItem('ros_manual_payment_submission');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.orderId && ['CREATED', 'PENDING_REVIEW', 'REVIEW_REJECTED'].includes(parsed.status)) {
          fromSession = parsed;
        }
      }
    } catch { /* ignore stale browser state */ }
    if (fromSession) setPendingPayment(fromSession);
    else if (pendingCheckoutOrder && ['PENDING_REVIEW', 'REVIEW_REJECTED'].includes(pendingCheckoutOrder.status)) setPendingPayment(pendingCheckoutOrder);
    else setPendingPayment(null);
  }, [pendingCheckoutOrder]);

  // Poll the manual payment status so the UI reflects approval/rejection.
  useEffect(() => {
    if (!pendingPayment?.orderId) return;
    let active = true;
    const refresh = async () => {
      try {
        const status = await api.manualPaymentStatus(pendingPayment.orderId);
        if (active) {
          const next = { ...pendingPayment, ...status };
          setPendingPayment(next);
          try { sessionStorage.setItem('ros_manual_payment_submission', JSON.stringify(next)); } catch { /* optional */ }
          // Approved (PAID): clear pending state and reload to pick up the new subscription.
          // Rejected/expired stay on screen so the owner can read the review note and act on it.
          if (next.status === 'PAID') {
            window.setTimeout(() => {
              if (active) {
                setPendingPayment(null);
                try { sessionStorage.removeItem('ros_manual_payment_submission'); sessionStorage.removeItem('ros_manual_checkout_order'); } catch { /* optional */ }
                // Reload billing to pick up the new subscription.
                window.location.reload();
              }
            }, 3000);
          }
        }
      } catch { /* temporary network failures should not clear the timer */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [pendingPayment?.orderId]);

  const activePlan = plans.find((p) => p.id === subscription?.planId) || plans[1];
  // The tier this modal advertises: the first catalog plan above the active one, else "professional".
  const upgradePlan =
    plans.find((p) => p.id === 'professional' && p.id !== subscription?.planId) ||
    plans.find((p) => p.id !== subscription?.planId && p.priceAnnualMinor > (activePlan?.priceAnnualMinor ?? 0)) ||
    undefined;

  /**
   * There is no PDF endpoint on the server, so the invoice is rendered from the record
   * returned by GET /tenant/billing into a print view — the browser's own
   * "Save as PDF" produces the file. Nothing is claimed as generated when it isn't.
   */
  const handlePrintInvoice = (inv: Invoice) => {
    setInvoiceMsg(null);
    const esc = (v: unknown) =>
      String(v ?? '').replace(
        /[&<>"]/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string)
      );
    const win = window.open('', '_blank', 'width=820,height=960');
    if (!win) {
      setInvoiceMsg({
        kind: 'err',
        text: 'Your browser blocked the print window. Allow pop-ups for this site, then try again.',
      });
      return;
    }
    const issued = inv.date ? new Date(inv.date).toLocaleDateString('en-IN') : '—';
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>${esc(inv.invoiceNumber)}</title>
<style>
  body{font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#171717;margin:0;padding:40px;background:#fff}
  .card{max-width:720px;margin:0 auto;border:1px solid #e5e5e5;border-radius:12px;padding:32px}
  h1{font-size:20px;margin:0 0 4px}
  .muted{color:#737373;font-size:12px}
  table{width:100%;border-collapse:collapse;margin:24px 0;font-size:13px}
  td{padding:8px 0;border-bottom:1px solid #f0f0f0}
  td:last-child{text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .total td{font-weight:700;border-bottom:none;font-size:15px}
  .pill{display:inline-block;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#065f46;font-size:11px;font-weight:600}
  footer{font-size:11px;color:#737373;margin-top:24px}
  @media print{body{padding:0}.card{border:none}}
</style></head>
<body><div class="card">
  <div class="muted">RestaurantOS · Invoice</div>
  <h1>${esc(activeTenant.name)}</h1>
  <div class="muted">Tenant ${esc(activeTenant.id)}${activeTenant.taxGstin ? ` · GSTIN ${esc(activeTenant.taxGstin)}` : ''}</div>
  <table>
    <tr><td>Invoice number</td><td>${esc(inv.invoiceNumber)}</td></tr>
    <tr><td>Issue date</td><td>${esc(issued)}</td></tr>
    <tr><td>Description</td><td>${esc(inv.planName)}</td></tr>
    <tr><td>Status</td><td>${esc(inv.status)}</td></tr>
    <tr class="total"><td>Amount (${esc(inv.currency)})</td><td>${esc(formatMinorCurrency(inv.amountMinor, inv.currency))}</td></tr>
  </table>
  <div><span class="pill">${esc(inv.status)}</span></div>
  <footer>Generated from this workspace's billing record on ${esc(new Date().toLocaleString('en-IN'))}.
  Use your browser's print dialog and choose "Save as PDF" to keep a copy.</footer>
</div></body></html>`;
    win.document.write(html);
    win.document.close();
    win.focus();
    window.setTimeout(() => {
      try {
        win.print();
      } catch {
        /* print dialog unavailable — the window stays open for manual printing */
      }
    }, 300);
    setInvoiceMsg({
      kind: 'ok',
      text: `Print view opened for ${inv.invoiceNumber} — choose "Save as PDF" in the print dialog.`,
    });
  };

  return (
    <div className="min-h-screen bg-canvas py-10 px-6">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-neutral-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-neutral-500 mb-1">
              <span>Tenant Billing</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{activeTenant.id}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900">
              Subscription &amp; Invoices
            </h1>
          </div>

          {!pendingPayment && (
            <button
              onClick={() => setUpgradeModalOpen(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Upgrade Plan Tier</span>
            </button>
          )}
        </div>

        {invoiceMsg && (
          <div
            className={`p-3 text-xs rounded-xl border flex items-center gap-2 ${
              invoiceMsg.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
            role="status"
          >
            {invoiceMsg.kind === 'ok' ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{invoiceMsg.text}</span>
          </div>
        )}

        {billingStale && (
          <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Billing could not be reloaded from the server right now — anything shown below is the
              last set of figures retrieved from the API, not a live reading.
            </span>
          </div>
        )}

        {/* Current Plan Overview Card — server-held subscription (null = none on record) */}
        {!subscription && !pendingPayment ? (
        <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <CreditCard className="w-6 h-6 text-neutral-400 mx-auto" />
            <h2 className="text-xl font-bold text-neutral-900">
              {billingStale ? 'Billing information unavailable' : 'No subscription on record'}
            </h2>
            <p className="text-xs text-neutral-500 max-w-lg mx-auto leading-5">
              {billingStale
                ? 'The billing endpoint did not respond, so no plan or invoice figures are shown here rather than filled in with placeholders.'
                : `The server holds no subscription for ${activeTenant.name} yet. Choose a plan to start billing for this workspace.`}
            </p>
            {!billingStale && (
              <button
                onClick={() => setCurrentScreen('pricing')}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors cursor-pointer"
              >
                Choose a plan
              </button>
            )}
          </div>
        ) : pendingPayment ? (
          <div className="bg-white rounded-2xl border border-amber-200 p-8 shadow-sm text-center space-y-3">
            <Clock className="w-6 h-6 text-amber-600 mx-auto" />
            <h2 className="text-xl font-bold text-amber-900">Payment pending review</h2>
            <p className="text-xs text-amber-800 max-w-lg mx-auto leading-5">
              Your payment for <strong>{pendingPayment.planName || pendingPayment.planId || 'your selected plan'}</strong>
              {pendingPayment.billingInterval ? ` (${String(pendingPayment.billingInterval).toLowerCase()})` : ''} is awaiting manual verification by the platform administrator.
              {pendingPayment.status === 'REVIEW_REJECTED' && pendingPayment.reviewNote && (
                <span className="block mt-2 text-rose-700 font-semibold">Review note: {pendingPayment.reviewNote}</span>
              )}
              {pendingPayment.status === 'REVIEW_REJECTED' && (
                <span className="block mt-2 text-xs text-neutral-600">
                  If you believe this was an error, please contact us and our team will help restore your access.
                </span>
              )}
            </p>
            {/* Submitted payment details — order, plan, amount and UTR straight from the server record. */}
            <dl className="mx-auto max-w-md rounded-xl border border-amber-100 bg-amber-50/70 p-4 text-left text-xs font-mono text-amber-900 space-y-1.5">
              <div className="flex justify-between gap-4"><dt className="text-amber-700">Order ID</dt><dd className="font-semibold text-right break-all">{pendingPayment.orderId}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-amber-700">Status</dt><dd className="font-semibold text-right">{pendingPayment.status}</dd></div>
              {pendingPayment.planName && (
                <div className="flex justify-between gap-4"><dt className="text-amber-700">Plan</dt><dd className="font-semibold text-right">{pendingPayment.planName}{pendingPayment.billingInterval ? ` · ${pendingPayment.billingInterval}` : ''}</dd></div>
              )}
              {pendingPayment.totalAmountMinor != null && (
                <div className="flex justify-between gap-4"><dt className="text-amber-700">Amount</dt><dd className="font-semibold text-right">{formatMinorCurrency(pendingPayment.totalAmountMinor, pendingPayment.currency || 'INR')}</dd></div>
              )}
              {pendingPayment.paymentReferenceMasked && (
                <div className="flex justify-between gap-4"><dt className="text-amber-700">UPI ref (UTR, masked)</dt><dd className="font-semibold text-right break-all">{pendingPayment.paymentReferenceMasked}</dd></div>
              )}
              {pendingPayment.paymentSubmittedAt && (
                <div className="flex justify-between gap-4"><dt className="text-amber-700">Submitted</dt><dd className="font-semibold text-right">{new Date(pendingPayment.paymentSubmittedAt).toLocaleString()}</dd></div>
              )}
              {pendingPayment.status === 'PENDING_REVIEW' && pendingPayment.reviewExpiresAt && (
                <div className="flex justify-between gap-4"><dt className="text-amber-700">Review by</dt><dd className="font-semibold text-right">{new Date(pendingPayment.reviewExpiresAt).toLocaleString()}</dd></div>
              )}
            </dl>
            {Array.isArray(pendingPayment.history) && pendingPayment.history.length > 1 && (
              <div className="mx-auto max-w-md text-left">
                <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-500">Status history</span>
                <ol className="mt-1 space-y-1">
                  {pendingPayment.history.slice().reverse().map((h: { status: string; at: string; note?: string }, i: number) => (
                    <li key={`${h.status}-${h.at}-${i}`} className="flex justify-between gap-4 text-[11px] font-mono text-neutral-600">
                      <span className="font-semibold text-neutral-800">{h.status}</span>
                      <span>{new Date(h.at).toLocaleString()}{h.note ? ` · ${h.note}` : ''}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {['REVIEW_REJECTED', 'EXPIRED'].includes(pendingPayment.status) && (
              <button
                onClick={() => { setPendingPayment(null); try { sessionStorage.removeItem('ros_manual_payment_submission'); sessionStorage.removeItem('ros_manual_checkout_order'); } catch { /* optional */ } }}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors cursor-pointer"
              >
                Start a new payment request
              </button>
            )}
          </div>
        ) : (
        <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-neutral-100">
            <div>
              <span className="text-xs font-semibold uppercase text-emerald-800 tracking-wider block">
                Active Software Tier
                <span className="ml-2 normal-case font-mono text-neutral-500">{subscription!.status}</span>
              </span>
              <h2 className="text-2xl font-bold text-neutral-900 mt-1">
                {activePlan.name} Plan ({subscription!.billingInterval.toLowerCase()})
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Next scheduled renewal:{' '}
                <span className="font-mono font-semibold text-neutral-800">
                  {new Date(subscription!.currentPeriodEnd).toLocaleDateString()}
                </span>
              </p>
            </div>

            <div className="text-right">
              <span className="text-xs text-neutral-500 block">Subscription Price</span>
              <span className="text-3xl font-bold font-mono tabular-nums text-neutral-900">
                {formatMinorCurrency(subscription!.amountMinor, subscription!.currency)}
              </span>
              <span className="text-xs text-neutral-500 block">
                /{subscription!.billingInterval === 'ANNUAL' ? 'year' : 'month'}
              </span>
            </div>
          </div>

          {/* Usage & Entitlement Capacity — counted from this workspace's own records */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">
              Enforced Entitlements & Resource Limits
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-neutral-600">Physical Outlets</span>
                  <span className="font-mono font-bold text-neutral-900">
                    {outlets.length} / {activePlan.maxOutlets} Used
                  </span>
                </div>
                <div className="w-full bg-neutral-200 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-800 h-full rounded-full"
                    style={{
                      width: `${Math.min((outlets.length / Math.max(activePlan.maxOutlets, 1)) * 100, 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-neutral-600">Staff Accounts</span>
                  <span className="font-mono font-bold text-neutral-900">
                    {staff.length} / {activePlan.maxStaff} Active
                  </span>
                </div>
                <div className="w-full bg-neutral-200 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-800 h-full rounded-full"
                    style={{
                      width: `${Math.min((staff.length / Math.max(activePlan.maxStaff, 1)) * 100, 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-neutral-600">KDS Stations</span>
                  <span className="font-mono font-bold text-neutral-900">
                    {activePlan.kdsStationsLimit} included
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500">
                  Live station occupancy isn&apos;t tracked by the server, so no usage figure is shown.
                </p>
              </div>
            </div>
          </div>
        </div>
        )}
        {/* Invoices History Table */}
        <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-sm">
          <div className="p-6 border-b border-neutral-200 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-neutral-900">Invoices &amp; Receipts</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Every invoice stored for this workspace on the server. Open the print view and choose
                &ldquo;Save as PDF&rdquo; to keep a copy.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                  <th className="py-3 px-6 font-semibold">Invoice Number</th>
                  <th className="py-3 px-6 font-semibold">Date</th>
                  <th className="py-3 px-6 font-semibold">Plan Description</th>
                  <th className="py-3 px-6 font-semibold text-right">Amount</th>
                  <th className="py-3 px-6 font-semibold">Status</th>
                  <th className="py-3 px-6 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-neutral-50/60 transition-colors">
                    <td className="py-3.5 px-6 font-mono font-bold text-neutral-900">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3.5 px-6 font-mono text-neutral-600">{inv.date}</td>
                    <td className="py-3.5 px-6 text-neutral-800">{inv.planName}</td>
                    <td className="py-3.5 px-6 font-mono font-bold text-neutral-900 text-right">
                      {formatMinorCurrency(inv.amountMinor, inv.currency)}
                    </td>
                    <td className="py-3.5 px-6">
                      <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded">
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        onClick={() => handlePrintInvoice(inv)}
                        className="text-xs text-emerald-800 font-semibold hover:underline inline-flex items-center gap-1 cursor-pointer"
                        title="Opens this invoice in a print view — choose Save as PDF in the print dialog"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Print / PDF</span>
                      </button>
                    </td>
                  </tr>
                ))}
                {invoices.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 px-6 text-center text-neutral-500">
                      {billingStale
                        ? 'Invoices could not be loaded right now, so none are listed rather than showing placeholders.'
                        : 'No invoices have been issued for this restaurant yet. They appear here once billing generates them.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Upgrade Plan Modal */}
      {upgradeModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
            <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
              <h3 className="font-bold text-base text-neutral-900">
                {upgradePlan ? `Upgrade to ${upgradePlan.name}` : 'Upgrade plan'}
              </h3>
              <button
                onClick={() => setUpgradeModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs text-neutral-600">
              <p>
                {upgradePlan ? (
                  <>
                    {upgradePlan.name} raises your limits to{' '}
                    <strong>{upgradePlan.maxOutlets} outlets</strong>,{' '}
                    <strong>{upgradePlan.maxStaff} staff accounts</strong>, and{' '}
                    <strong>{upgradePlan.kdsStationsLimit} KDS stations</strong>.
                  </>
                ) : (
                  'Plan details could not be loaded, so no entitlement figures are shown. Pick a plan on the pricing screen to see live limits and prices.'
                )}
              </p>
              {upgradePlan && (
                <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1.5 font-mono">
                  <div className="flex justify-between">
                    <span>{upgradePlan.name} · monthly</span>
                    <span>{formatMinorCurrency(upgradePlan.priceMonthlyMinor, upgradePlan.currency)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{upgradePlan.name} · annual</span>
                    <span>{formatMinorCurrency(upgradePlan.priceAnnualMinor, upgradePlan.currency)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-neutral-900 pt-1.5 border-t border-neutral-200">
                    <span>Billed by Razorpay on checkout</span>
                    <span className="text-emerald-800">Tax added at payment</span>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-neutral-500">
                Prices come from this workspace's plan catalog. No proration or credit is applied until checkout
                completes on the pricing screen.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-neutral-100">
              <button
                onClick={() => setUpgradeModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setUpgradeModalOpen(false);
                  setCurrentScreen('pricing');
                }}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer"
              >
                Go to Plan Selection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
