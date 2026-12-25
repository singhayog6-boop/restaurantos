import { ArrowLeft, FileText, CheckCircle2, XCircle, AlertTriangle, Scale } from 'lucide-react';
import { useStore } from '../../lib/store';

export function TermsOfService() {
  const { setCurrentScreen, platformConfig } = useStore();
  const supportEmail = platformConfig.supportEmail || 'support@restaurantos.local';

  return (
    <main className="min-h-screen bg-mist text-neutral-900">
      <div className="max-w-3xl mx-auto px-6 py-16">
        <button onClick={() => setCurrentScreen('home')} className="flex items-center gap-2 text-sm text-emerald-800 font-medium mb-8 hover:text-emerald-900 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        <div className="mb-10">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-800 mb-2 font-mono">Legal</p>
          <h1 className="text-3xl font-bold tracking-tight text-neutral-900">Terms of Service</h1>
          <p className="mt-2 text-sm text-neutral-500">For RestaurantOS software and this installation</p>
        </div>

        <div className="prose-sm space-y-8 text-neutral-700 leading-relaxed">
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><FileText className="w-5 h-5 text-emerald-700" />1. About the software</h2>
            <p>RestaurantOS is open-source restaurant management software. It can be used locally (desktop) or self-hosted on a server. The owner/operator of the installation is responsible for how it is configured and used.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-emerald-700" />2. Acceptable use</h2>
            <ul className="list-disc list-inside space-y-1.5 text-sm">
              <li>Use the app for lawful restaurant operations.</li>
              <li>Keep login credentials secure.</li>
              <li>Do not attempt to disrupt or misuse the installation.</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><Scale className="w-5 h-5 text-emerald-700" />3. Orders, payments, and invoices</h2>
            <p className="text-sm">Orders, bills, taxes, and payment handling are managed by the restaurant/operator using this software. The software helps generate records/invoices, but the restaurant/operator is responsible for verifying prices, taxes, compliance, and payment settlement.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-amber-600" />4. Disclaimer</h2>
            <p className="text-sm">The software is provided “as is”, without warranties, as described in the MIT License. Always keep backups and verify critical billing/tax outputs before relying on them.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><XCircle className="w-5 h-5 text-rose-600" />5. Contact</h2>
            <p className="text-sm">For this installation, contact the restaurant owner/admin. Project contact: <a href={`mailto:${supportEmail}`} className="text-emerald-800 hover:underline">{supportEmail}</a>.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
