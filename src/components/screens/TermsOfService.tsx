/**
 * Screen: Terms of Service
 */

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { useStore } from '../../lib/store';

export function TermsOfService() {
  const { setCurrentScreen, platformConfig, authToken, memberships, qrPublic } = useStore();
  const backTarget = qrPublic ? 'customer_qr' : authToken && memberships.length ? 'overview' : 'home';
  const backLabel = qrPublic ? 'Back to menu' : authToken && memberships.length ? 'Back to dashboard' : 'Back to home';
  const supportEmail = platformConfig.supportEmail || 'support@restaurantos.app';
  const supportPhone = platformConfig.supportPhone || '';
  const supportOffice = platformConfig.supportOffice || 'Ambikapur, Chhattisgarh, India';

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
              Terms of Service
            </CardTitle>
            <p className="text-sm text-neutral-500">
              RestaurantOS · Effective date: {new Date().toLocaleDateString('en-IN')}
            </p>
          </CardHeader>
          <CardContent className="space-y-6">
            <section>
              <h2 className="text-lg font-semibold text-neutral-900">1. Acceptance of terms</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                By accessing or using RestaurantOS (the "Platform"), including the QR menu,
                POS terminal, kitchen display, and subscription services, you agree to these
                Terms of Service. If you do not agree, you may not use the Platform.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">2. Use of the Platform</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                You may use the Platform to place orders, view menus, and manage your restaurant
                operations only for lawful purposes. You must not misuse the Platform, attempt
                to reverse-engineer it, or access it through automated means without permission.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">3. Orders and payments</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                Orders placed through the QR menu are sent to the restaurant for preparation.
                Payment is handled directly between you and the restaurant (manual QR/UPI or
                cash). RestaurantOS does not process payments and is not a party to the
                transaction. All prices include applicable GST as set by the restaurant.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">4. User accounts</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                Restaurant owners may create an account to access the POS, kitchen display,
                and dashboard. You are responsible for keeping your credentials secure and for
                all activity under your account.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">5. Data and privacy</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                Your personal data is processed in accordance with our{' '}
                <a href="#/privacy" className="text-emerald-700 hover:underline font-medium">
                  Privacy Policy
                </a>
                , which complies with the Digital Personal Data Protection Act 2023 (India).
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">6. Limitation of liability</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                RestaurantOS is provided "as is" without warranties of any kind. To the extent
                permitted by law, RestaurantOS and its operators are not liable for indirect,
                incidental, or consequential damages arising from your use of the Platform,
                including order errors, downtime, or payment disputes with the restaurant.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">7. Termination</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                We may suspend or terminate your access to the Platform at any time, without
                notice, for violation of these Terms. Upon termination, your right to use the
                Platform ceases immediately.
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-lg font-semibold text-neutral-900">8. Contact</h2>
              <p className="text-sm text-neutral-600 leading-relaxed">
                For questions about these Terms, contact us:
              </p>
              <Card className="bg-neutral-50 border border-neutral-100 p-4 rounded-lg">
                <p className="text-sm font-medium text-neutral-900 mb-1">RestaurantOS Support</p>
                <p className="text-xs text-neutral-500 font-mono">
                  Email: {supportEmail}<br />
                  {supportPhone ? <>Phone: {supportPhone}<br /></> : null}
                  Address: {supportOffice}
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
