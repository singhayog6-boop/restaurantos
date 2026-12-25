/**
 * Public information screens - FAQ, About Us, Terms & Conditions.
 * Shared shell keeps the emerald theme, same copy tone and typography as MarketingHome.
 * All three are reachable without an account (see App.tsx guard allowlist).
 */

import React, { useState } from 'react';
import { useStore } from '../../lib/store';
import {
  ArrowLeft,
  ArrowRight,
  HelpCircle,
  HeartHandshake,
  Scale,
  ChevronDown,
  ShieldCheck,
  Monitor,
  CookingPot,
  QrCode,
  BarChart3,
  Layers3,
} from 'lucide-react';

function InfoShell({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const { setCurrentScreen, qrPublic, authToken, memberships } = useStore();
  const backTarget = qrPublic ? 'customer_qr' : authToken && memberships.length ? 'overview' : 'home';
  return (
    <div className="min-h-screen bg-canvas text-neutral-900">
      <div className="max-w-3xl mx-auto px-6 py-12 space-y-8">
        <button
          onClick={() => setCurrentScreen(backTarget)}
          className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> {qrPublic ? 'Back to menu' : authToken && memberships.length ? 'Back to dashboard' : 'Back to home'}
        </button>

        <header className="space-y-3">
          <span className="w-11 h-11 rounded-lg bg-emerald-800 text-white grid place-items-center">
            {icon}
          </span>
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          <p className="text-neutral-600 leading-relaxed">{subtitle}</p>
        </header>

        <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 sm:p-8 space-y-5">
          {children}
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => setCurrentScreen('faq')}
            className="px-4 py-2.5 text-sm font-medium bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            <HelpCircle className="w-4 h-4 text-emerald-700" /> FAQ
          </button>
          {!qrPublic && <button
            onClick={() => setCurrentScreen('about')}
            className="px-4 py-2.5 text-sm font-medium bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            <HeartHandshake className="w-4 h-4 text-emerald-700" /> About Us
          </button>}
          <button
            onClick={() => setCurrentScreen('terms')}
            className="px-4 py-2.5 text-sm font-medium bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            <Scale className="w-4 h-4 text-emerald-700" /> Terms
          </button>
          <button
            onClick={() => setCurrentScreen('privacy')}
            className="px-4 py-2.5 text-sm font-medium bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-700" /> Privacy
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ FAQ */

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'How does a customer order from my restaurant?',
    a: 'Download table QR codes from the QR Codes page and place one at each table. A guest scans with a phone camera, chooses currently available dishes, applies a coupon if eligible, and submits a server-priced order to the restaurant workspace and kitchen display. No app download is required.',
  },
  {
    q: 'Do I need a separate device or printer?',
    a: 'No. RestaurantOS runs in any modern browser on the counter device you already own. QR codes are downloadable PNGs - print them on any printer or get them printed as standees.',
  },
  {
    q: 'Is my restaurant data safe? What happens if I refresh?',
    a: 'Restaurant menus, tables, orders, billing and configured tax/storefront settings are saved in the server-backed workspace and scoped by tenant. Production data files are encrypted at rest. Inventory and staff management are available from the owner dashboard; review the help guides before going live.',
  },
  {
    q: 'Can I change my tax rate and add my GSTIN?',
    a: 'Yes. Open Dashboard â†’ Reports â†’ Tax settings. Set your GST rate (it applies to POS tickets and QR orders immediately) and add your GSTIN, which shows on the order ledger.',
  },
  {
    q: 'How do I find an old order?',
    a: 'After a guest order is accepted, the customer sees an order token. Open Track Order and enter the restaurant slug and token to see the order status and totals. Active orders refresh automatically while the page is open.',
  },
  {
    q: 'Can I run more than one outlet or restaurant?',
    a: 'Yes. Each restaurant gets its own workspace with separate menus, tables, orders and analytics. Switch between them from the account menu - your data never mixes.',
  },
  {
    q: 'Is RestaurantOS free?',
    a: 'Yes. RestaurantOS is free and open-source. You can self-host it on your own PC/server and use the core features without a paid subscription.',
  },
  {
    q: 'QR menu customers ke liye kaise kaam karega?',
    a: 'QR menu link tabhi customers ke phone par khulega jab RestaurantOS kisi reachable server par chal raha ho. Local desktop app same Wi-Fi/LAN par kaam kar sakta hai, lekin internet par customers ke liye aapko isse apne server/domain par deploy karna hoga (ya public URL expose karna hoga).',
  },
  {
    q: 'How do I customize how my customer menu looks?',
    a: 'Dashboard â†’ Customer Page & Branding. Upload your own banner and logo, change tagline, story, Wi-Fi details, opening hours and announcement - the guest QR page updates live once you save.',
  },
];

export function FAQScreen() {
  const [open, setOpen] = useState<number | null>(0);
  const { qrPublic, platformConfig, setCurrentScreen } = useStore();
  const customerFaqs = [
    { q: 'How do I place an order?', a: 'Choose dishes from the menu, add them to your cart, review the total, and send your order. The restaurant team will receive it directly.' },
    { q: 'How do I make sure my order goes to the right table?', a: 'A table QR code selects its assigned table. If you opened the main menu QR, choose your table before checkout.' },
    { q: 'Can I change an order after sending it?', a: 'Please speak to a member of the restaurant team as soon as possible. Preparation may already have started.' },
    { q: 'Who do I contact about an allergy or dietary need?', a: 'Please confirm ingredients and allergy information directly with the restaurant team before placing your order.' },
    { q: 'How do I check my order status?', a: 'Keep the order number shown after checkout and use the Track Order option, or ask the restaurant team.' },
    { q: 'When does my review appear?', a: 'Reviews are linked to a valid order and are shown publicly only after the restaurant or platform moderator approves them.' },
  ];
  return (
    <InfoShell
      title="Frequently asked questions"
      subtitle={qrPublic ? 'Ordering help for guests at this restaurant.' : 'Straight answers about running your restaurant on RestaurantOS - ordering, data, billing and customization.'}
      icon={<HelpCircle className="w-5 h-5" />}
    >
      <div className="divide-y divide-neutral-100">
        {(qrPublic ? customerFaqs : FAQ_ITEMS).map((item, i) => (
          <div key={i} className="py-1">
            <button
              onClick={() => setOpen(open === i ? null : i)}
              className="w-full flex items-center justify-between gap-4 py-3 text-left cursor-pointer group"
              aria-expanded={open === i}
            >
              <span className="text-sm font-semibold text-neutral-900 group-hover:text-emerald-800 transition-colors">
                {item.q}
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-neutral-400 transition-transform ${open === i ? 'rotate-180 text-emerald-700' : ''}`}
              />
            </button>
            {open === i && (
              <p className="pb-4 pr-8 text-sm text-neutral-600 leading-relaxed">{item.a}</p>
            )}
          </div>
        ))}
      </div>
      <div className="border-t border-neutral-200 pt-3 text-sm text-neutral-700">
        {qrPublic ? <p>For help with this order, contact the restaurant team using the QR menuâ€™s Contact us option.</p> : <p>For an account, billing, or platform privacy question, use the <button onClick={() => setCurrentScreen('privacy')} className="font-semibold text-emerald-800 underline">Privacy notice</button>{platformConfig.supportEmail ? <> or email <a className="font-semibold text-emerald-800 underline" href={`mailto:${platformConfig.supportEmail}`}>{platformConfig.supportEmail}</a></> : '. The platform operator has not configured a support email yet.'}</p>}
      </div>
    </InfoShell>
  );
}

/* -------------------------------------------------------------- ABOUT US */

export function AboutScreen() {
  const { setCurrentScreen, platformConfig } = useStore();
  return (
    <InfoShell
      title="About RestaurantOS"
      subtitle="We build the operating system for restaurants that want modern service without modern chaos."
      icon={<HeartHandshake className="w-5 h-5" />}
    >
      <div className="space-y-4 text-sm text-neutral-700 leading-relaxed">
        <p>
          RestaurantOS brings the restaurant menu, table orders, point of sale, kitchen tickets
          and operating reports into one workspace.
        </p>
        <p>
          Guests can browse a restaurant's menu and place an order from a QR code. Owners can
          review paid sales and tax totals, while authenticated staff access is scoped by their
          assigned restaurant role.
        </p>
        <section className="border-y border-neutral-200 py-4">
          <h2 className="text-sm font-bold text-neutral-900">What the current application supports</h2>
          <p className="mt-2">Restaurant workspaces are separated by server-side membership. Reports use recorded orders. Setup time depends on menu size and the operator's configuration.</p>
        </section>
        <p>
          Whether you run a single counter-service cafÃ© or a multi-outlet group, the goal stays
          the same: less time on operations, more time on the plate.
        </p>
        <p className="text-xs text-neutral-500 font-mono pt-2">
          {platformConfig.headline || 'RestaurantOS for restaurant service and operations.'}
        </p>
        <button
          onClick={() => setCurrentScreen('auth')}
          className="mt-2 px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer inline-flex items-center gap-2"
        >
          Get started free <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </InfoShell>
  );
}


/* ------------------------------------------------------------- FEATURES */

export function FeaturesScreen() {
  const { setCurrentScreen, platformConfig } = useStore();
  const features = [
    { icon: Monitor, title: 'Point of sale', text: 'Take orders, apply taxes and coupons, and send confirmed tickets to the kitchen from one screen.' },
    { icon: CookingPot, title: 'Kitchen display', text: 'Track new, preparing and ready tickets with elapsed time so service stays in sync.' },
    { icon: QrCode, title: 'Guest QR menu', text: 'Publish a branded menu with availability, photos, prices and coupons for every table.' },
    { icon: BarChart3, title: 'Reports & analytics', text: 'Review sales, tax totals and product mix from recorded orders.' },
    { icon: ShieldCheck, title: 'Tenant isolation', text: 'Each restaurant workspace is scoped by server-side membership â€” data never mixes.' },
    { icon: HeartHandshake, title: 'Customer branding', text: 'Upload your banner and logo, set tagline, story, Wi-Fi and opening hours.' },
  ];
  return (
    <InfoShell
      title="Features"
      subtitle="Everything your floor and kitchen need to run service from one workspace."
      icon={<Layers3 className="w-5 h-5" />}
    >
      <div className="space-y-5 text-sm text-neutral-700 leading-relaxed">
        <p>
          RestaurantOS brings the menu, table orders, point of sale, kitchen tickets and operating
          reports into one workspace. Below is what the platform supports today.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {features.map((f) => (
            <div key={f.title} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
              <div className="flex items-center gap-2 mb-1.5">
                <f.icon className="w-4 h-4 text-emerald-700" />
                <h3 className="text-sm font-bold text-neutral-900">{f.title}</h3>
              </div>
              <p className="text-xs text-neutral-600 leading-relaxed">{f.text}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            onClick={() => setCurrentScreen('auth')}
            className="px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            Get started free <ArrowRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => setCurrentScreen('auth')}
            className="px-5 py-2.5 text-sm font-medium text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            Get started <ArrowRight className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-neutral-500 font-mono pt-2">
          {platformConfig.headline || 'RestaurantOS for restaurant service and operations.'}
        </p>
      </div>
    </InfoShell>
  );
}
