import { ArrowLeft, ShieldCheck, Database, Eye, Trash2, Mail } from 'lucide-react';
import { useStore } from '../../lib/store';

export function PrivacyPolicy() {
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
          <h1 className="text-3xl font-bold tracking-tight text-neutral-900">Privacy Policy</h1>
          <p className="mt-2 text-sm text-neutral-500">Open-source/self-hosted RestaurantOS</p>
        </div>

        <div className="prose-sm space-y-8 text-neutral-700 leading-relaxed">
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-emerald-700" />1. Who controls data</h2>
            <p>RestaurantOS is open-source software that can be self-hosted by a restaurant owner. When self-hosted, the restaurant owner/installer controls the server, database, and data stored in that installation. This project’s source code repository does not collect your restaurant data.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><Database className="w-5 h-5 text-emerald-700" />2. Data the app may store (on your installation)</h2>
            <ul className="list-disc list-inside space-y-1.5 text-sm">
              <li><strong>Account data:</strong> name, email, phone (if provided), role.</li>
              <li><strong>Restaurant data:</strong> menu, tables, orders, invoices/bills, inventory, staff records, settings.</li>
              <li><strong>Customer/order data:</strong> table number, items ordered, notes, totals, payment status, and contact details if entered.</li>
              <li><strong>Technical logs:</strong> basic server/app logs on the host machine (depends on hosting setup).</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><Eye className="w-5 h-5 text-emerald-700" />3. How data is used</h2>
            <p className="text-sm">Data is used to operate the restaurant workflow: login, POS, KDS, QR ordering, billing/invoices, reports, and inventory. The open-source project itself does not sell personal data.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><Trash2 className="w-5 h-5 text-emerald-700" />4. Retention & deletion</h2>
            <p className="text-sm">For self-hosted installs, the owner/admin controls retention and deletion. Back up data before deleting. If you use a third-party hosted deployment, contact that operator for data requests.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2"><Mail className="w-5 h-5 text-emerald-700" />5. Contact</h2>
            <p className="text-sm">For this installation, contact the restaurant owner/admin. Project/support contact: <a href={`mailto:${supportEmail}`} className="text-emerald-800 hover:underline">{supportEmail}</a>.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
