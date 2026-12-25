/**
 * RestaurantOS (Open Source) — root component.
 * Signup/login stays. Pricing/checkout/subscription commercial gating removed.
 */
import React, { Suspense, useEffect } from 'react';
import { StoreProvider, useStore } from './lib/store';
import { MarketingHome } from './components/screens/MarketingHome';
import { AuthPortal } from './components/screens/AuthPortal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
const APP_MODE = ((import.meta as any).env?.VITE_APP_MODE || 'client') as string;

const lazyNamed = <T extends React.ComponentType<any>>(loader: () => Promise<Record<string, T>>, exportName: string) =>
  React.lazy(() => loader().then((m) => ({ default: m[exportName] })));

const OnboardingWizard = lazyNamed(() => import('./components/screens/OnboardingWizard'), 'OnboardingWizard');
const OwnerDashboard = lazyNamed(() => import('./components/screens/OwnerDashboard'), 'OwnerDashboard');
const POSTerminal = lazyNamed(() => import('./components/screens/POSTerminal'), 'POSTerminal');
const KDSBoard = lazyNamed(() => import('./components/screens/KDSBoard'), 'KDSBoard');
const OrdersWorkspace = lazyNamed(() => import('./components/screens/OrdersWorkspace'), 'OrdersWorkspace');
const QRCodesScreen = lazyNamed(() => import('./components/screens/QRCodesScreen'), 'QRCodesScreen');
const StoresScreen = lazyNamed(() => import('./components/screens/StoresScreen'), 'StoresScreen');
const ProfileScreen = lazyNamed(() => import('./components/screens/ProfileScreen'), 'ProfileScreen');
const TermsOfService = lazyNamed(() => import('./components/screens/TermsOfService'), 'TermsOfService');
const PrivacyPolicy = lazyNamed(() => import('./components/screens/PrivacyPolicy'), 'PrivacyPolicy');
const CustomerQRMenu = lazyNamed(() => import('./components/screens/CustomerQRMenu'), 'CustomerQRMenu');
const FAQScreen = lazyNamed(() => import('./components/screens/PublicInfoScreens'), 'FAQScreen');
const AboutScreen = lazyNamed(() => import('./components/screens/PublicInfoScreens'), 'AboutScreen');
const FeaturesScreen = lazyNamed(() => import('./components/screens/PublicInfoScreens'), 'FeaturesScreen');
const OrderLookupScreen = lazyNamed(() => import('./components/screens/OrderLookupScreen'), 'OrderLookupScreen');
const SuperAdminLoader = APP_MODE === 'superadmin'
  ? lazyNamed(() => import('./components/screens/SuperAdminGate'), 'SuperAdminGate')
  : null;

function RouteFallback() {
  return <main className="min-h-screen bg-mist flex items-center justify-center px-6"><div className="w-full max-w-sm text-center"><div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-emerald-100 border-t-emerald-700" /><p className="text-sm font-medium text-neutral-800">Loading…</p></div></main>;
}
function SessionErrorState({ onRetry }: { onRetry: () => void }) {
  return <main className="min-h-screen bg-mist flex items-center justify-center px-6"><div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-8 text-center shadow-sm"><p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700">Connection issue</p><h1 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900">Couldn’t confirm your session</h1><p className="mt-3 text-sm leading-6 text-neutral-600">The server may be starting up. Your sign-in is not lost.</p><button type="button" onClick={onRetry} className="mt-6 inline-flex items-center justify-center rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900 cursor-pointer">Try again</button></div></main>;
}

function SuperAdminScreen() {
  const Gate = SuperAdminLoader;
  if (!Gate) return <main className="min-h-screen bg-mist flex items-center justify-center px-6"><p className="text-sm text-neutral-600">Super Admin console is not enabled in this build.</p></main>;
  return <ErrorBoundary><Suspense fallback={<RouteFallback />}><Gate /></Suspense></ErrorBoundary>;
}

const LOCAL_DESKTOP = (import.meta as any).env?.VITE_LOCAL_DESKTOP === '1';

function AppContent() {
  const { currentScreen, setCurrentScreen, authToken, authLoading, sessionRestored, sessionError, refreshSession, memberships, currentUser } = useStore();

  useEffect(() => {
    if (!LOCAL_DESKTOP) return;
    if (authToken) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/local-desktop-session', { method: 'POST' });
        const json = await res.json();
        if (!res.ok || !json?.success) return;
        const token = json.data?.token;
        if (!token) return;
        localStorage.setItem(String((import.meta as any).env?.VITE_APP_MODE || '') === 'superadmin' ? 'ros_platform_token' : 'ros_access_token', token);
        if (json.data?.memberships?.[0]?.tenantId) localStorage.setItem('ros_tenant_id', json.data.memberships[0].tenantId);
        if (!cancelled) window.location.reload();
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [authToken]);

  useEffect(() => {
    if (authToken && !currentUser?.isPlatformAdmin && memberships.length > 0 && ['auth', 'home'].includes(currentScreen)) setCurrentScreen('overview');
  }, [authToken, currentUser?.isPlatformAdmin, memberships.length, currentScreen, setCurrentScreen]);

  useEffect(() => {
    const suffix = 'RestaurantOS';
    const titles: Record<string, string> = { home: `${suffix} — Open Source Restaurant Platform`, auth: `Sign in — ${suffix}`, onboarding: `Setup — ${suffix}`, overview: `Dashboard — ${suffix}`, pos: `POS — ${suffix}`, kds: `Kitchen Display — ${suffix}`, orders: `Orders — ${suffix}`, 'qr-menu': `QR Menu — ${suffix}`, customer_qr: `Menu — ${suffix}`, stores: `Stores — ${suffix}`, profile: `Profile — ${suffix}`, terms: `Terms — ${suffix}`, privacy: `Privacy — ${suffix}`, faq: `FAQ — ${suffix}`, about: `About — ${suffix}`, features: `Features — ${suffix}`, 'order-lookup': `Track order — ${suffix}` };
    document.title = titles[currentScreen] || suffix;
  }, [currentScreen]);

  const publicScreens = ['home', 'auth', 'order-lookup', 'faq', 'about', 'features', 'terms', 'privacy', 'onboarding', 'customer_qr'];
  const zeroMemberScreens = ['home', 'auth', 'onboarding', 'profile', 'order-lookup', 'faq', 'about', 'features', 'terms', 'privacy'];

  if (LOCAL_DESKTOP && !authToken) return <RouteFallback />;
  if (!sessionRestored || authLoading) return <RouteFallback />;
  if (sessionError && !authToken) return <SessionErrorState onRetry={() => { void refreshSession(); }} />;
  if (authToken && memberships.length === 0 && !currentUser?.isPlatformAdmin && !zeroMemberScreens.includes(currentScreen)) { setCurrentScreen('onboarding'); return <RouteFallback />; }
  if (currentScreen === 'customer_qr') return <ErrorBoundary><Suspense fallback={<RouteFallback />}><CustomerQRMenu /></Suspense></ErrorBoundary>;
  if (currentScreen === 'order-lookup') return <ErrorBoundary><Suspense fallback={<RouteFallback />}><OrderLookupScreen /></Suspense></ErrorBoundary>;
  if (!authToken && !publicScreens.includes(currentScreen)) { setCurrentScreen(LOCAL_DESKTOP ? 'overview' : 'home'); return <RouteFallback />; }
  if (LOCAL_DESKTOP && authToken && (currentScreen === 'home' || currentScreen === 'auth')) { setCurrentScreen('overview'); return <RouteFallback />; }

  let screen: React.ReactNode;
  switch (currentScreen) {
    case 'home': screen = <MarketingHome />; break;
    case 'auth': screen = <AuthPortal />; break;
    case 'onboarding': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><OnboardingWizard /></Suspense></ErrorBoundary>; break;
    case 'overview': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><OwnerDashboard /></Suspense></ErrorBoundary>; break;
    case 'pos': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><POSTerminal /></Suspense></ErrorBoundary>; break;
    case 'kds': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><KDSBoard /></Suspense></ErrorBoundary>; break;
    case 'orders': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><OrdersWorkspace /></Suspense></ErrorBoundary>; break;
    case 'qr-menu': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><QRCodesScreen /></Suspense></ErrorBoundary>; break;
    case 'stores': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><StoresScreen /></Suspense></ErrorBoundary>; break;
    case 'profile': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><ProfileScreen /></Suspense></ErrorBoundary>; break;
    case 'faq': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><FAQScreen /></Suspense></ErrorBoundary>; break;
    case 'about': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><AboutScreen /></Suspense></ErrorBoundary>; break;
    case 'features': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><FeaturesScreen /></Suspense></ErrorBoundary>; break;
    case 'terms': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><TermsOfService /></Suspense></ErrorBoundary>; break;
    case 'privacy': screen = <ErrorBoundary><Suspense fallback={<RouteFallback />}><PrivacyPolicy /></Suspense></ErrorBoundary>; break;
    default: screen = <MarketingHome />;
  }
  return <>{screen}</>;
}

export default function App() {
  return <StoreProvider><ErrorBoundary>{APP_MODE === 'superadmin' ? <SuperAdminScreen /> : <AppContent />}</ErrorBoundary></StoreProvider>;
}

