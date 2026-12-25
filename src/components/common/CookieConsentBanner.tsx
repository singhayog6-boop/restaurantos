/**
 * CookieConsentBanner — bottom banner like typical websites
 * No popup, no blocking. Just a small bar at bottom with accept/decline + privacy link.
 */

import { Button } from '@/components/ui/button';
import { ShieldCheck } from 'lucide-react';

type CookieConsentBannerProps = {
  onGrant: () => void;
  onDecline: () => void;
};

export function CookieConsentBanner({ onGrant, onDecline }: CookieConsentBannerProps) {
  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-neutral-200 px-4 py-3 sm:px-6 shadow-lg backdrop-blur-md">
      <div className="max-w-2xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2 text-sm text-neutral-700">
          <ShieldCheck className="w-4 h-4 mt-0.5 text-emerald-700 shrink-0" />
          <span className="leading-relaxed">
            We use cookies to improve your experience.{' '}
            <a href="#/privacy" className="text-emerald-800 hover:underline font-medium underline-offset-2">
              Privacy Policy
            </a>
          </span>
        </div>
        <div className="flex items-center gap-2 sm:justify-end">
          <Button variant="outline" size="sm" onClick={onDecline} className="text-neutral-700 border-neutral-300 hover:bg-neutral-100">
            Decline
          </Button>
          <Button size="sm" onClick={onGrant} className="bg-emerald-800 hover:bg-emerald-900 text-white">
            Accept
          </Button>
        </div>
      </div>
    </div>
  );
}
