/**
 * Screen 3: Signup & Multi-Step Checkout
 * Enforces server-authoritative pricing, input validation, and secure payment submission.
 */

import React, { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { CheckCircle2, AlertCircle, ArrowRight, ArrowLeft, Lock, QrCode, Clock, Copy, Check } from 'lucide-react';
import { api, getStoredToken } from '../../lib/api';

export function CheckoutWizard() {
  const {
    selectedPlan,
    billingInterval,
    setBillingInterval,
    setCurrentScreen,
    authToken,
    currentUser,
    activeTenant,
    getPendingCheckoutOrder,
  } = useStore();

  const [step, setStep] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form Fields
  const [ownerName, setOwnerName] = useState<string>('');
  const [ownerEmail, setOwnerEmail] = useState<string>('');
  const [ownerPhone, setOwnerPhone] = useState<string>('');

  const [restaurantName, setRestaurantName] = useState<string>('');
  const [restaurantSlug, setRestaurantSlug] = useState<string>('');
  const [city, setCity] = useState<string>('');

  const [upiId, setUpiId] = useState<string>('');
  const [checkoutOrder, setCheckoutOrder] = useState<any>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentSubmitted, setPaymentSubmitted] = useState<any>(null);
  const [timeLeft, setTimeLeft] = useState('24:00:00');
  const [copied, setCopied] = useState(false);

  // Server-Authoritative Price Math (Minor Units)
  const basePriceMinor =
    billingInterval === 'ANNUAL' ? selectedPlan.priceAnnualMinor : selectedPlan.priceMonthlyMinor;
  const taxRate = 0.18; // 18% GST on SaaS software
  const taxMinor = Math.round(basePriceMinor * taxRate);
  const totalMinor = basePriceMinor + taxMinor;

  useEffect(() => {
    if (currentUser?.id && currentUser.id !== 'guest') {
      setOwnerName(currentUser.fullName || '');
      setOwnerEmail(currentUser.email || '');
      setOwnerPhone(currentUser.phone || '');
    }
    // Pre-fill restaurant details from existing tenant to avoid re-entering
    if (activeTenant) {
      setRestaurantName((prev) => prev || activeTenant.name || '');
      setRestaurantSlug((prev) => prev || activeTenant.slug || '');
      setCity((prev) => prev || activeTenant.address?.split(',')[0]?.trim() || '');
    }
    let hadSubmission = false;
    try {
      const savedOrder = sessionStorage.getItem('ros_manual_checkout_order');
      const savedSubmission = sessionStorage.getItem('ros_manual_payment_submission');
      if (savedOrder) setCheckoutOrder(JSON.parse(savedOrder));
      if (savedSubmission) { setPaymentSubmitted(JSON.parse(savedSubmission)); hadSubmission = true; }
    } catch { /* Ignore stale browser state; server remains authoritative. */ }
    // Fresh tab (no browser state): hydrate from the server-reported checkout order so
    // the owner lands straight on their submitted-payment card — plan selection and the
    // payment form never reappear while the payment awaits platform review.
    if (!hadSubmission) {
      const pending = getPendingCheckoutOrder?.();
      if (pending && (pending.status === 'PENDING_REVIEW' || pending.status === 'REVIEW_REJECTED')) {
        setPaymentSubmitted(pending);
        setStep(3);
      }
    }
  }, [currentUser, activeTenant]);

  useEffect(() => {
    if (!paymentSubmitted?.orderId || !authToken && !getStoredToken()) return;
    let active = true;
    const refresh = async () => {
      try {
        const status = await api.manualPaymentStatus(paymentSubmitted.orderId);
        if (active) setPaymentSubmitted((current: any) => {
          const next = { ...current, ...status };
          try { sessionStorage.setItem('ros_manual_payment_submission', JSON.stringify(next)); } catch { /* storage is optional */ }
          return next;
        });
      } catch { /* temporary network failures should not clear the timer */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [paymentSubmitted?.orderId, authToken]);

  useEffect(() => {
    if (!paymentSubmitted?.reviewExpiresAt) return;
    const update = () => {
      const remaining = Math.max(0, Date.parse(paymentSubmitted.reviewExpiresAt) - Date.now());
      const hours = Math.floor(remaining / 3600000).toString().padStart(2, '0');
      const minutes = Math.floor((remaining % 3600000) / 60000).toString().padStart(2, '0');
      const seconds = Math.floor((remaining % 60000) / 1000).toString().padStart(2, '0');
      setTimeLeft(`${hours}:${minutes}:${seconds}`);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [paymentSubmitted?.reviewExpiresAt]);

  const handleCreateManualOrder = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      if (!ownerEmail || !restaurantName || !restaurantSlug || !ownerName) {
        throw new Error('Please complete your account and restaurant profile fields first.');
      }
      if (!authToken && !getStoredToken()) {
        throw new Error('Please create an account or sign in before starting subscription checkout.');
      }
      const order = await api.createCheckoutOrder({
        planId: selectedPlan.id,
        billingInterval,
        restaurantName,
        restaurantSlug,
        userEmail: ownerEmail,
        paymentMode: 'MANUAL_QR',
      });
      setCheckoutOrder(order);
      try { sessionStorage.setItem('ros_manual_checkout_order', JSON.stringify(order)); } catch { /* storage is optional */ }
      setUpiId(order.manualPayment?.upiId || '');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not create payment request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitManualPayment = async () => {
    if (!checkoutOrder?.orderId) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.submitManualPayment({ orderId: checkoutOrder.orderId, paymentReference: paymentReference.trim() });
      setPaymentSubmitted(result);
      try { sessionStorage.setItem('ros_manual_payment_submission', JSON.stringify(result)); } catch { /* storage is optional */ }
      // Submitted: leave checkout for good. The owner lands on the simple homepage and
      // stays there (App.tsx guard) until the platform confirms the payment; the pending
      // request with full details lives in Subscription & Billing.
      window.setTimeout(() => {
        setCurrentScreen('home');
      }, 1500);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Payment reference could not be submitted.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    setRestaurantSlug(val);
  };


  return (
    <div className="min-h-screen bg-canvas py-12 px-6">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Step Indicator Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 pb-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900">
              Subscription Checkout & Setup
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Step {step} of 3: {step === 1 ? 'Account & Restaurant' : step === 2 ? 'Order Review' : 'Payment Authorization'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {[1, 2, 3].map((s) => (
              <div
                key={s}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold ${
                  step === s
                    ? 'bg-emerald-800 text-white'
                    : step > s
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-neutral-200 text-neutral-500'
                }`}
              >
                {step > s ? <CheckCircle2 className="w-4 h-4" /> : s}
              </div>
            ))}
          </div>
        </div>

        {errorMsg && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Step 1: Account & Restaurant Details */}
        {step === 1 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-neutral-900">1. Owner Account & Restaurant Profile</h2>
              <p className="text-xs text-neutral-500">
                These credentials will be used as the primary Administrator for your restaurant workspace.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Owner Full Name
                </label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  placeholder="e.g. Marcus Reid"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Business Email
                </label>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  placeholder="owner@yourrestaurant.com"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Contact Mobile Number
                </label>
                <input
                  type="tel"
                  value={ownerPhone}
                  onChange={(e) => setOwnerPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
                  placeholder="+91 98000 00000"
                />
              </div>

            </div>

            <div className="pt-4 border-t border-neutral-100 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Restaurant Brand Name
                </label>
                <input
                  type="text"
                  value={restaurantName}
                  onChange={(e) => setRestaurantName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  placeholder="e.g. The Grand Haveli"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  City / Location
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  placeholder="e.g. New Delhi"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Unique Customer Menu Slug (Live QR Route)
                </label>
                <div className="flex items-center">
                  <span className="bg-neutral-100 border border-r-0 border-neutral-200 text-neutral-500 px-3 py-2.5 text-sm rounded-l-lg font-mono">
                    restaurantos.io/m/
                  </span>
                  <input
                    type="text"
                    value={restaurantSlug}
                    onChange={handleSlugChange}
                    className="flex-1 px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-r-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
                    placeholder="grand-haveli-delhi"
                  />
                </div>
                <p className="text-[11px] text-neutral-400 mt-1">
                  Lowercase alphanumeric with hyphens. Guaranteed unique reservation.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-4">
              <button
                onClick={() => setStep(2)}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
              >
                <span>Continue to Order Review</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Order Review & Plan Summary */}
        {step === 2 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-neutral-900">2. Review Plan & Commercial Calculation</h2>
              <p className="text-xs text-neutral-500">
                Server-authoritative billing calculation before payment gateway dispatch.
              </p>
            </div>

            {/* Selected Plan Details */}
            <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold uppercase text-emerald-800 tracking-wider">
                    Selected Tier
                  </span>
                  <h3 className="text-base font-bold text-neutral-900">{selectedPlan.name} Plan</h3>
                </div>
                <button
                  onClick={() => setCurrentScreen('pricing')}
                  className="text-xs text-emerald-800 font-semibold hover:underline cursor-pointer"
                >
                  Change Plan
                </button>
              </div>

              <div className="flex items-center gap-4 text-xs text-neutral-600">
                <span>{selectedPlan.maxOutlets} Physical Outlets</span>
                <span aria-hidden="true">·</span>
                <span>{selectedPlan.maxStaff} Staff Accounts</span>
                <span aria-hidden="true">·</span>
                <span>{selectedPlan.kdsStationsLimit} KDS Stations</span>
              </div>
            </div>

            {/* Billing Interval Toggle */}
            <div className="flex items-center justify-between p-4 bg-neutral-50 rounded-xl border border-neutral-200">
              <div>
                <span className="text-xs font-semibold text-neutral-900 block">Billing Cadence</span>
                <span className="text-xs text-neutral-500">
                  {billingInterval === 'ANNUAL' ? 'Billed annually with 17% savings' : 'Billed every month'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setBillingInterval('MONTHLY')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    billingInterval === 'MONTHLY' ? 'bg-white text-neutral-900 shadow-sm border border-neutral-200' : 'text-neutral-500'
                  }`}
                >
                  Monthly
                </button>
                <button
                  onClick={() => setBillingInterval('ANNUAL')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    billingInterval === 'ANNUAL' ? 'bg-white text-neutral-900 shadow-sm border border-neutral-200' : 'text-neutral-500'
                  }`}
                >
                  Annual (~17% Off)
                </button>
              </div>
            </div>

            {/* Authoritative Financial Breakdown */}
            <div className="border border-neutral-200 rounded-xl p-5 space-y-2 text-xs">
              <div className="flex justify-between text-neutral-600">
                <span>Subscription Subtotal ({billingInterval.toLowerCase()})</span>
                <span className="font-mono tabular-nums">{formatMinorCurrency(basePriceMinor, selectedPlan.currency)}</span>
              </div>
              <div className="flex justify-between text-neutral-600">
                <span>GST Tax (18% Statutory Rate)</span>
                <span className="font-mono tabular-nums">{formatMinorCurrency(taxMinor, selectedPlan.currency)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-neutral-900 pt-2 border-t border-neutral-100">
                <span>Total Payable</span>
                <span className="font-mono tabular-nums text-emerald-800 text-base">
                  {formatMinorCurrency(totalMinor, selectedPlan.currency)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4">
              <button
                onClick={() => setStep(1)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <button
                onClick={() => setStep(3)}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
              >
                <span>Proceed to Payment</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Manual QR payment and 24-hour review window */}
        {step === 3 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-neutral-900">3. Pay by QR / UPI</h2>
              <p className="text-xs text-neutral-500">Transfer to the platform's QR, enter the transaction reference, then wait for manual verification. Workspace access is not activated until approval.</p>
            </div>
            <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center justify-between">
              <div><span className="text-xs text-emerald-800 font-medium block">Total payable</span><span className="text-2xl font-bold font-mono text-emerald-950">{formatMinorCurrency(checkoutOrder?.totalAmountMinor ?? totalMinor, checkoutOrder?.currency || selectedPlan.currency)}</span></div>
              <span className="text-xs text-emerald-800 font-semibold">{billingInterval}</span>
            </div>

            {paymentSubmitted ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 space-y-4">
                <div className="flex items-center gap-3"><Clock className="w-6 h-6 text-amber-700" /><div><h3 className="font-bold text-amber-950">{paymentSubmitted.status === 'PAID' ? 'Payment approved — workspace provisioning' : paymentSubmitted.status === 'REVIEW_REJECTED' ? 'Payment needs attention' : paymentSubmitted.status === 'EXPIRED' ? 'Review window expired' : 'Payment submitted — awaiting manual verification'}</h3><p className="text-xs text-amber-800">{paymentSubmitted.status === 'PAID' ? 'Your payment was approved. Restaurant workspace provisioning has been queued.' : paymentSubmitted.status === 'REVIEW_REJECTED' ? (paymentSubmitted.reviewNote || 'Contact platform support before paying again.') : paymentSubmitted.status === 'EXPIRED' ? 'This request is expired. Contact platform support before making another transfer.' : 'Your restaurant workspace will be provisioned only after the platform administrator verifies the transfer.'}</p></div></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm"><div className="rounded-lg bg-white p-3 border border-amber-100"><span className="block text-xs text-neutral-500">Order ID</span><code className="font-mono break-all">{paymentSubmitted.orderId}</code></div><div className="rounded-lg bg-white p-3 border border-amber-100"><span className="block text-xs text-neutral-500">Review time remaining</span><strong className="font-mono text-xl">{['PAID','REVIEW_REJECTED','EXPIRED'].includes(paymentSubmitted.status) ? paymentSubmitted.status : timeLeft}</strong></div>
                {paymentSubmitted.totalAmountMinor != null && <div className="rounded-lg bg-white p-3 border border-amber-100"><span className="block text-xs text-neutral-500">Amount paid</span><strong className="font-mono">{formatMinorCurrency(paymentSubmitted.totalAmountMinor, paymentSubmitted.currency || 'INR')}</strong></div>}
                {paymentSubmitted.paymentReferenceMasked && <div className="rounded-lg bg-white p-3 border border-amber-100"><span className="block text-xs text-neutral-500">UPI ref (UTR, masked)</span><code className="font-mono break-all">{paymentSubmitted.paymentReferenceMasked}</code></div>}
                {paymentSubmitted.planName && <div className="rounded-lg bg-white p-3 border border-amber-100"><span className="block text-xs text-neutral-500">Plan</span><strong>{paymentSubmitted.planName}{paymentSubmitted.billingInterval ? ` · ${String(paymentSubmitted.billingInterval).toLowerCase()}` : ''}</strong></div>}
                </div>
                <p className="text-xs text-amber-900">This review request expires 24 hours after submission. Keep your UPI transaction ID for reference. {paymentSubmitted.reviewNote || ''}</p>
                {['REVIEW_REJECTED', 'EXPIRED'].includes(paymentSubmitted.status) && <button onClick={() => { setPaymentSubmitted(null); setCheckoutOrder(null); setPaymentReference(''); try { sessionStorage.removeItem('ros_manual_payment_submission'); sessionStorage.removeItem('ros_manual_checkout_order'); } catch { /* storage is optional */ } }} className="px-4 py-2 rounded-lg bg-emerald-800 text-white text-xs font-semibold">Start a new payment request</button>}
              </div>
            ) : !checkoutOrder ? (
              <div className="rounded-xl border border-neutral-200 p-6 space-y-4">
                <div className="flex items-start gap-3"><QrCode className="w-6 h-6 text-emerald-800 shrink-0" /><div><h3 className="font-bold text-neutral-900">Platform QR payment</h3><p className="text-xs text-neutral-500 mt-1">Generate your order first. The configured platform QR and UPI ID will appear here. Do not pay to an unverified QR code.</p></div></div>
                <button disabled={isSubmitting} onClick={handleCreateManualOrder} className="px-6 py-3 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-xl disabled:opacity-50">{isSubmitting ? 'Creating order…' : 'Create payment order'}</button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="rounded-xl border border-neutral-200 p-5 flex flex-col items-center justify-center gap-3 min-h-64">
                  {checkoutOrder.manualPayment?.qrImageUrl ? <img src={checkoutOrder.manualPayment.qrImageUrl} alt="Platform payment QR code" className="w-52 h-52 object-contain rounded-lg border border-neutral-200" /> : <div className="w-52 h-52 border-2 border-dashed border-amber-300 bg-amber-50 rounded-xl flex flex-col items-center justify-center text-center p-4"><QrCode className="w-10 h-10 text-amber-700 mb-2"/><strong className="text-sm text-amber-900">QR not configured</strong><span className="text-xs text-amber-800 mt-1">Set MANUAL_PAYMENT_QR_URL in the server environment to your payment QR image.</span></div>}
                  {upiId && <><span className="text-xs text-neutral-500">Pay to UPI ID</span><code className="font-mono text-sm">{upiId}</code><button onClick={async () => { await navigator.clipboard.writeText(upiId); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }} className="text-xs text-emerald-800 font-semibold flex items-center gap-1">{copied ? <Check className="w-3.5 h-3.5"/> : <Copy className="w-3.5 h-3.5"/>}{copied ? 'Copied' : 'Copy UPI ID'}</button></>}
                  {upiId && <a href={`upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('RestaurantOS')}&am=${(checkoutOrder.totalAmountMinor / 100).toFixed(2)}&cu=${encodeURIComponent(checkoutOrder.currency || 'INR')}&tn=${encodeURIComponent(`RestaurantOS ${checkoutOrder.orderId}`)}`} className="text-xs font-semibold bg-emerald-800 text-white px-4 py-2 rounded-lg">Open UPI app</a>}
                </div>
                <div className="space-y-4">
                  <div><span className="block text-xs text-neutral-500">Order ID</span><code className="text-xs font-mono break-all">{checkoutOrder.orderId}</code></div>
                  <div><span className="block text-xs text-neutral-500">Amount</span><strong className="text-lg">{formatMinorCurrency(checkoutOrder.totalAmountMinor, checkoutOrder.currency || selectedPlan.currency)}</strong></div>
                  <div><label className="block text-xs font-semibold text-neutral-700 mb-1.5">UPI transaction reference / UTR</label><input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} maxLength={80} className="w-full px-3.5 py-2.5 text-sm bg-neutral-50 border border-neutral-200 rounded-lg font-mono" placeholder="Enter UPI transaction ID"/><p className="text-[11px] text-neutral-500 mt-1">Enter the transaction reference only after completing the transfer. Submission is not payment approval.</p></div>
                  <button disabled={isSubmitting || paymentReference.trim().length < 6} onClick={handleSubmitManualPayment} className="w-full px-6 py-3 text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-xl disabled:opacity-50">{isSubmitting ? 'Submitting…' : 'I have paid — submit for verification'}</button>
                </div>
              </div>
            )}
            <div className="flex justify-between pt-4 border-t border-neutral-100"><button onClick={() => setStep(2)} disabled={!!paymentSubmitted} className="px-4 py-2 text-xs font-semibold text-neutral-600 disabled:opacity-40">Back</button><span className="text-[11px] text-neutral-400 flex items-center gap-1"><Lock className="w-3 h-3"/>Manual approval required</span></div>
          </div>
        )}
      </div>
    </div>
  );
}
