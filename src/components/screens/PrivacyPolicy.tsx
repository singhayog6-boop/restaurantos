/**
 * Screen: Privacy Policy — DPDP Act 2023 (India)
 */

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { ShieldCheck, Mail, Phone, Clock, Delete, UserCheck, ArrowLeft } from 'lucide-react';
import { useStore } from '../../lib/store';

export function PrivacyPolicy() {
  const { setCurrentScreen, platformConfig, authToken, memberships, qrPublic } = useStore();
  const backTarget = qrPublic ? 'customer_qr' : authToken && memberships.length ? 'overview' : 'home';
  const backLabel = qrPublic ? 'Back to menu' : authToken && memberships.length ? 'Back to dashboard' : 'Back to home';
  const supportEmail = platformConfig.supportEmail || 'support@restaurantos.app';
  const supportOffice = platformConfig.supportOffice || 'As listed on the restaurant premise';

  return (
    <div className="min-h-screen bg-canvas text-neutral-900 p-6 md:p-12">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentScreen(backTarget)}
            className="text-xs font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </Button>
        </div>

        <Card className="border-neutral-200">
          <CardHeader>
            <CardTitle className="text-2xl font-bold text-neutral-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              Privacy Policy
            </CardTitle>
            <p className="text-sm text-neutral-500">
              RestaurantOS · Effective date: {new Date().toLocaleDateString('en-IN')}
            </p>
          </CardHeader>
          <CardContent className="space-y-6">
            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-700" />
                1. Who we are
              </h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                RestaurantOS is a restaurant operations platform (POS, kitchen display, QR menu,
                and subscription platform). When you scan a table QR code or place an order
                through our digital menu, the restaurant (the "data fiduciary" under the DPDP
                Act 2023) collects your personal data to fulfil your order.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <Mail className="w-4 h-4 text-emerald-700" />
                2. What personal data we collect
              </h2>
              <ul className="space-y-2 text-sm text-neutral-600 list-disc pl-5 leading-relaxed">
                <li><strong>Required:</strong> Table number (to route your order to the right table).</li>
                <li><strong>Optional:</strong> Your name and phone number — used so the restaurant can find your order and speed up future reordering. You may leave these blank.</li>
                <li><strong>Order data:</strong> Dishes ordered, quantities, coupon codes, totals, and payment status.</li>
                <li><strong>Technical data:</strong> Device type, browser, and anonymised interaction data (only if you consent to analytics).</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-700" />
                3. How we use your data
              </h2>
              <ul className="space-y-2 text-sm text-neutral-600 list-disc pl-5 leading-relaxed">
                <li>To prepare and deliver your order to your table.</li>
                <li>To send order confirmations and recovery links (saved on your device).</li>
                <li>To pre-fill your name/phone on future visits (only if you consent to profile storage).</li>
                <li>To improve the menu experience (only if you consent to analytics).</li>
              </ul>
              <p className="text-sm text-neutral-500 mt-2">
                We <strong>never sell your personal data</strong>. We do not use it for profiling
                or automated decision-making that affects you.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <Phone className="w-4 h-4 text-emerald-700" />
                4. Your rights under the DPDP Act 2023
              </h2>
              <ul className="space-y-2 text-sm text-neutral-600 list-disc pl-5 leading-relaxed">
                <li><strong>Access:</strong> Request a copy of your personal data.</li>
                <li><strong>Correct:</strong> Request correction of inaccurate data.</li>
                <li><strong>Erase:</strong> Request deletion of your personal data.</li>
                <li><strong>Withdraw consent:</strong> Withdraw any optional consent at any time.</li>
                <li><strong>Grievance redressal:</strong> Contact the Data Protection Officer below.</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <Delete className="w-4 h-4 text-emerald-700" />
                5. Data retention
              </h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                Order records are retained as required by tax and accounting law. Your optional
                name/phone profile is stored only on your device unless you submit an order, in
                which case it is retained with the order record. You may request erasure of
                optional profile data at any time.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900 flex items-center gap-2">
                <Mail className="w-4 h-4 text-emerald-700" />
                6. Contact the Data Protection Officer
              </h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                To exercise your rights or raise a grievance, contact the restaurant's Data Protection Officer:
              </p>
              <Card className="bg-neutral-50 border border-neutral-100 p-4 rounded-xl">
                <p className="text-sm font-medium text-neutral-900 mb-1">Data Protection Officer</p>
                <p className="text-xs text-neutral-500 font-mono">
                  Email: {supportEmail}<br />
                  Address: {supportOffice}
                </p>
                <p className="text-xs text-neutral-400 mt-2">
                  We will respond to genuine requests within a reasonable time. If you are not
                satisfied, you may approach the Data Protection Board of India.
              </p>
              </Card>
            </section>
          </CardContent>
        </Card>

        <div className="text-center">
          <Button variant="outline" onClick={() => setCurrentScreen(backTarget)} className="text-sm">
            {backLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
