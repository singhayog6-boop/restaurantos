/**
 * Screen 2: Pricing & Plan Comparison
 * Strictly server-authoritative calculations with explicit minor currency precision.
 */

import { useStore } from '../../lib/store';
import { Plan } from '../../types';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { Check, X, ArrowRight, ArrowLeft } from 'lucide-react';

export function PricingComparison() {
  const { plans, billingInterval, setBillingInterval, setSelectedPlan, setCurrentScreen, platformConfig, authToken, memberships, qrPublic } = useStore();
  const backTarget = qrPublic ? 'customer_qr' : authToken && memberships.length ? 'overview' : 'home';
  const backLabel = qrPublic ? 'Back to menu' : authToken && memberships.length ? 'Back to dashboard' : 'Back to home';

  // Comparison matrix is server-managed via Super Admin CMS (platformConfig.comparisonMatrixJson).
  // Falls back to a sensible default if not configured.
  const defaultMatrix = [
    { capability: 'Touch-Optimized POS Terminal', values: plans.map(() => '✓') },
    { capability: 'Customer Digital QR Menu', values: plans.map(() => '✓') },
    { capability: 'Kitchen Display (KDS) Stations', values: plans.map((p) => (p.kdsStationsLimit >= 99 ? 'Unlimited' : `${p.kdsStationsLimit} Station${p.kdsStationsLimit === 1 ? '' : 's'}`)) },
    { capability: 'Stock Reorder Alerts & Purchase Orders', values: plans.map((_, i) => (i === 0 ? '—' : '✓')) },
    { capability: 'GST Tax & Product Mix Analytics', values: plans.map((_, i) => (i === 0 ? 'Basic Daily' : i === 1 ? 'Advanced 90-Day' : 'Real-Time BI')) },
    { capability: 'Support SLA', values: plans.map((_, i) => (i === 0 ? 'Email (48h)' : i === 1 ? 'Priority Email (12h)' : 'Phone & Chat (4h)')) },
  ];
  let matrixRows: Array<{ capability: string; values: string[] }> = defaultMatrix;
  try {
    const parsed = platformConfig?.comparisonMatrixJson ? JSON.parse(platformConfig.comparisonMatrixJson) : null;
    if (Array.isArray(parsed) && parsed.length) matrixRows = parsed;
  } catch { /* keep default */ }

  const handleSelectPlan = (plan: Plan) => {
    setSelectedPlan(plan);
    setCurrentScreen('checkout');
  };

  return (
    <div className="min-h-screen bg-canvas py-16 px-6">
      <div className="max-w-7xl mx-auto space-y-12">
        <button
          onClick={() => setCurrentScreen(backTarget)}
          className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
        </button>
        <div className="text-center max-w-3xl mx-auto space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-800 uppercase">
            <span>Configurable Commercial Terms</span>
            <span aria-hidden="true">·</span>
            <span>No Long-Term Contracts</span>
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-neutral-900">
            Predictable pricing for every kitchen scale.
          </h1>
          <p className="text-neutral-600 text-base leading-relaxed">
            All plans include unlimited menu items, dine-in table management, and real-time cloud synchronization.
          </p>

          {/* Billing Interval Toggle (Segmented control) */}
          <div className="inline-flex items-center p-1 bg-neutral-200/80 rounded-xl mt-6 border border-neutral-300">
            <button
              onClick={() => setBillingInterval('MONTHLY')}
              className={`px-5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                billingInterval === 'MONTHLY'
                  ? 'bg-white text-neutral-900 shadow-sm'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Monthly Billing
            </button>
            <button
              onClick={() => setBillingInterval('ANNUAL')}
              className={`flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                billingInterval === 'ANNUAL'
                  ? 'bg-white text-neutral-900 shadow-sm'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <span>Annual Billing</span>
              <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded">
                Save ~17%
              </span>
            </button>
          </div>
        </div>

        {/* Pricing Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {plans.map((plan) => {
            const normalizedMonthly =
              billingInterval === 'ANNUAL' ? Math.round(plan.priceAnnualMinor / 12) : plan.priceMonthlyMinor;

            return (
              <div
                key={plan.id}
                className={`rounded-2xl p-8 bg-white border flex flex-col justify-between transition-[border-color,box-shadow] ${
                  plan.recommended
                    ? 'border-emerald-800 ring-2 ring-emerald-800 shadow-lg'
                    : 'border-neutral-200 shadow-sm hover:border-neutral-300'
                }`}
              >
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xl font-bold text-neutral-900">{plan.name}</h3>
                      <p className="text-xs text-neutral-500 mt-1">{plan.badge}</p>
                    </div>
                    {plan.recommended && (
                      <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded">
                        Most Popular
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-neutral-600 leading-relaxed min-h-[36px]">
                    {plan.description}
                  </p>

                  <div className="pt-2 pb-4 border-b border-neutral-100">
                    <div className="flex items-baseline gap-1">
                      <span className="text-4xl font-bold font-mono tabular-nums text-neutral-900">
                        {formatMinorCurrency(normalizedMonthly, plan.currency)}
                      </span>
                      <span className="text-xs text-neutral-500 font-medium">/ month</span>
                    </div>
                    {billingInterval === 'ANNUAL' && (
                      <p className="text-xs text-emerald-800 font-medium mt-1">
                        Billed annually at {formatMinorCurrency(plan.priceAnnualMinor, plan.currency)}/yr
                      </p>
                    )}
                  </div>

                  {/* Core Limits */}
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between py-1 border-b border-neutral-50">
                      <span className="text-neutral-500">Physical Outlets</span>
                      <span className="font-semibold text-neutral-900 font-mono">
                        {plan.maxOutlets} {plan.maxOutlets === 1 ? 'Location' : 'Locations'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-neutral-50">
                      <span className="text-neutral-500">Staff Accounts</span>
                      <span className="font-semibold text-neutral-900 font-mono">{plan.maxStaff} Users</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-neutral-50">
                      <span className="text-neutral-500">KDS Stations</span>
                      <span className="font-semibold text-neutral-900 font-mono">
                        {plan.kdsStationsLimit === 1 ? '1 Station' : `Up to ${plan.kdsStationsLimit} Stations`}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-neutral-50">
                      <span className="text-neutral-500">Inventory Engine</span>
                      <span className="font-semibold text-neutral-900">{plan.inventoryTier}</span>
                    </div>
                  </div>

                  {/* Feature Checkmarks */}
                  <div className="space-y-2.5 pt-2">
                    <p className="text-xs font-semibold text-neutral-900 uppercase tracking-wider">
                      Included Capabilities
                    </p>
                    <ul className="space-y-2 text-xs text-neutral-700">
                      {plan.features.map((feat, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="pt-8">
                  <button
                    onClick={() => handleSelectPlan(plan)}
                    className={`w-full py-3 px-4 rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                      plan.recommended
                        ? 'bg-emerald-800 hover:bg-emerald-900 text-white shadow-sm'
                        : 'bg-neutral-900 hover:bg-black text-white'
                    }`}
                  >
                    <span>Choose {plan.name}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <p className="text-[11px] text-center text-neutral-400 mt-2">
                    Instant automated provisioning. Cancel anytime.
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Detailed Feature Comparison — columns follow the live plan catalog */}
      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-sm mt-16">
        <div className="p-6 border-b border-neutral-200">
          <h3 className="text-lg font-bold text-neutral-900">Detailed Feature Comparison</h3>
          <p className="text-xs text-neutral-500 mt-1">Verified capability matrix across software editions.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                <th className="py-3 px-6 font-semibold">Platform Capability</th>
                {plans.map((pl) => (
                  <th key={pl.id} className="py-3 px-6 font-semibold">{pl.name}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 text-neutral-700">
              {matrixRows.map((row, ri) => (
                <tr key={ri}>
                  <td className="py-3.5 px-6 font-medium text-neutral-900">{row.capability}</td>
                  {plans.map((pl, ci) => {
                    const v = row.values[ci];
                    return (
                      <td key={pl.id} className="py-3.5 px-6">
                        {v === '✓' ? <Check className="w-4 h-4 text-emerald-700" /> :
                         v === '✗' || v === '—' ? <X className="w-4 h-4 text-neutral-300" /> :
                         (v === undefined ? '' : v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
  );
}
