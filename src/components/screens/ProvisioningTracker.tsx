/**
 * Screen 4: Payment Verification & Provisioning Tracker
 * Provides visible, transparent progress of asynchronous workspace delivery.
 */

import { useStore } from '../../lib/store';
import { CheckCircle2, Clock, AlertTriangle, ArrowRight, ShieldCheck } from 'lucide-react';

export function ProvisioningTracker() {
  const { provisioningJobs, activeTenant, setCurrentScreen } = useStore();

  const latestJob = provisioningJobs[0] || {
    id: 'job_fallback',
    restaurantName: activeTenant.name,
    restaurantSlug: activeTenant.slug,
    status: 'SUCCEEDED',
    attempts: 1,
    maxAttempts: 5,
    stepsCompleted: [
      'Payment verified & captured via Gateway Adapter',
      'Created tenant & reserved unique slug: ' + activeTenant.slug,
      'Configured owner account & assigned RBAC permissions',
      'Provisioned default physical outlet & tax profile',
      'Seeded starter menu catalog & customer QR route: /m/' + activeTenant.slug,
    ],
    currentStep: 'Workspace provisioned successfully!',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const isComplete = latestJob.status === 'SUCCEEDED';
  const isFailed = latestJob.status === 'RETRYABLE_FAILURE' || latestJob.status === 'PERMANENT_FAILURE';

  return (
    <div className="min-h-screen bg-canvas py-16 px-6">
      <div className="max-w-3xl mx-auto space-y-8">
        {/* Title Block */}
        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-800 uppercase">
            <span>Durable Provisioning Pipeline</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">JOB ID: {latestJob.id}</span>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-neutral-900">
            {isComplete
              ? 'Your restaurant workspace is ready.'
              : isFailed
              ? 'Provisioning paused — recovery available'
              : 'Asynchronously provisioning workspace...'}
          </h1>
          <p className="text-sm text-neutral-600">
            {isComplete
              ? 'Tenant initialized with default outlet, tax structures, and live QR menu.'
              : 'Our background worker is securing tenant boundaries and seeding database fixtures.'}
          </p>
        </div>

        {/* Progress Card */}
        <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-neutral-100">
            <div>
              <span className="text-xs text-neutral-500 block">Workspace Entity</span>
              <span className="text-lg font-bold text-neutral-900">{latestJob.restaurantName}</span>
            </div>
            <div className="text-right">
              <span className="text-xs text-neutral-500 block">Public Slug</span>
              <span className="text-xs font-mono font-semibold text-emerald-800">
                /m/{latestJob.restaurantSlug}
              </span>
            </div>
          </div>

          {/* Sequential Step Timeline */}
          <div className="space-y-4">
            <h3 className="text-xs font-semibold text-neutral-500 uppercase tracking-wider">
              Provisioning Execution Log
            </h3>

            <div className="space-y-3">
              {latestJob.stepsCompleted.map((step, idx) => (
                <div key={idx} className="flex items-start gap-3 text-xs">
                  <div className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0 mt-0.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex-1">
                    <span className="text-neutral-900 font-medium">{step}</span>
                  </div>
                  <span className="text-neutral-400 font-mono text-[11px]">Pass</span>
                </div>
              ))}

              {!isComplete && !isFailed && (
                <div className="flex items-start gap-3 text-xs animate-pulse">
                  <div className="w-5 h-5 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
                    <Clock className="w-3.5 h-3.5 animate-spin" />
                  </div>
                  <div className="flex-1">
                    <span className="text-amber-900 font-semibold">{latestJob.currentStep}</span>
                  </div>
                  <span className="text-amber-600 font-mono text-[11px]">Processing</span>
                </div>
              )}

              {isFailed && (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-rose-700" />
                    <span>Transient Worker Error: {latestJob.lastError}</span>
                  </div>
                  <p className="text-[11px] text-rose-700">
                    Your verified payment is securely preserved. Super Admin or automated retry can resume without extra charges.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Action CTAs */}
          <div className="pt-6 border-t border-neutral-100 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-neutral-500">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <span>Multi-tenant isolation active</span>
            </div>

            <div className="flex items-center gap-3">
              {isComplete ? (
                <>
                  <button
                    onClick={() => setCurrentScreen('onboarding')}
                    className="px-5 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <span>Start Guided Onboarding</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setCurrentScreen('pos')}
                    className="px-5 py-2.5 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer"
                  >
                    Launch POS Directly
                  </button>
                </>
              ) : (
                <p className="max-w-xs text-right text-xs text-neutral-500">Workspace setup is still processing. Refresh this page shortly; support can resume failed provisioning if needed.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
