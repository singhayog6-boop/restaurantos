/**
 * TopBar Component
 * 3-Zone layout: Brand · Nav · Account. When signed in, Zone 3 shows the
 * account holder's avatar with a dropdown (Profile, Billing, Sign out).
 */

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import { UtensilsCrossed, ChevronDown, LayoutDashboard, UserRound, LogOut, Check, Plus, Store, BookOpen } from 'lucide-react';

function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function TopBar() {
  const { currentScreen, setCurrentScreen, authToken, currentUser, logout, activeTenant, memberships, switchTenant } = useStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const storeRef = useRef<HTMLDivElement>(null);

  // Close the account dropdown on outside click / Escape
  useEffect(() => {
    if (!menuOpen && !storeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (storeRef.current && !storeRef.current.contains(e.target as Node)) setStoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); setStoreOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, storeOpen]);

  const go = (screen: string) => { setMenuOpen(false); setStoreOpen(false); setCurrentScreen(screen); };

  const handleSwitchStore = async (tenantId: string) => {
    if (tenantId === activeTenant?.id || switching) return;
    setStoreOpen(false);
    setSwitching(true);
    try {
      await switchTenant(tenantId);
    } finally {
      setSwitching(false);
    }
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
  };

  const navLinks = authToken
    ? [
        { key: 'overview', label: 'Dashboard' },
        { key: 'pos', label: 'POS' },
        { key: 'kds', label: 'Kitchen' },
      ]
    : [
        { key: 'home', label: 'Home' },
      ];

  return (
    <header className="w-full bg-white border-b border-neutral-200 sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand */}
        <button
          onClick={() => setCurrentScreen(authToken ? 'overview' : 'home')}
          className="flex items-center gap-2.5 text-neutral-900 hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0 group text-left cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-emerald-800 text-white flex items-center justify-center font-bold text-base shadow-sm">
            <UtensilsCrossed className="w-4 h-4 text-white" />
          </div>
          <span className="font-bold text-lg tracking-tight font-sans text-neutral-900">RestaurantOS</span>
        </button>

        {/* Zone 2: Nav */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-600">
          {navLinks.map((l) => (
            <button
              key={l.key}
              onClick={() => setCurrentScreen(l.key)}
              className={`min-h-8 flex items-center whitespace-nowrap shrink-0 transition-colors hover:text-neutral-900 cursor-pointer ${
                currentScreen === l.key ? 'text-emerald-800 font-semibold border-b-2 border-emerald-800 py-1' : ''
              }`}
            >
              {l.label}
            </button>
          ))}
        </nav>

        {/* Zone 2.5: Store switcher (multi-store accounts) */}
        {authToken && memberships.length > 0 && (
          <div className="relative" ref={storeRef}>
            <button
              onClick={() => setStoreOpen((v) => !v)}
              disabled={switching}
              aria-haspopup="menu"
              aria-expanded={storeOpen}
              title="Switch between your restaurants"
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 hover:border-emerald-300 hover:bg-emerald-50/60 transition-colors cursor-pointer disabled:opacity-60"
            >
              <span className="w-6 h-6 rounded-md bg-emerald-100 text-emerald-800 grid place-items-center text-[10px] font-bold shrink-0">
                {(activeTenant?.name || '?').slice(0, 2).toUpperCase()}
              </span>
              <span className="hidden md:block text-xs font-semibold text-neutral-800 max-w-[130px] truncate">
                {switching ? 'Switching…' : activeTenant?.name || 'Select store'}
              </span>
              {memberships.length > 1 && (
                <ChevronDown className={`w-3.5 h-3.5 text-neutral-400 transition-transform ${storeOpen ? 'rotate-180' : ''}`} />
              )}
            </button>

            {storeOpen && (
              <div role="menu" className="absolute left-0 md:left-auto md:right-0 mt-2 w-64 bg-white rounded-xl border border-neutral-200 shadow-lg py-1.5 z-50 overflow-hidden">
                <div className="px-4 py-2 border-b border-neutral-100">
                  <p className="text-[10px] uppercase tracking-wide font-semibold text-neutral-400">Your stores</p>
                </div>
                {memberships.map((m) => {
                  const isActive = m.tenantId === activeTenant?.id;
                  const name = m.tenant?.name || m.tenantId;
                  return (
                    <button
                      key={m.tenantId}
                      role="menuitem"
                      onClick={() => handleSwitchStore(m.tenantId)}
                      className={`w-full flex items-center gap-2.5 px-4 py-2.5 text-sm cursor-pointer text-left transition-colors ${
                        isActive ? 'bg-emerald-50 text-emerald-900 font-semibold' : 'text-neutral-700 hover:bg-neutral-50'
                      }`}
                    >
                      <span className={`w-6 h-6 rounded-md grid place-items-center text-[10px] font-bold shrink-0 ${isActive ? 'bg-emerald-800 text-white' : 'bg-neutral-100 text-neutral-500'}`}>
                        {name.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="truncate flex-1">{name}</span>
                      {isActive && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                    </button>
                  );
                })}
                <div className="my-1 border-t border-neutral-100" />
                <button
                  role="menuitem"
                  onClick={() => go('onboarding')}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-emerald-800 hover:bg-emerald-50 cursor-pointer text-left font-medium"
                >
                  <Plus className="w-4 h-4" /> Add another restaurant
                </button>
              </div>
            )}
          </div>
        )}

        {/* Zone 3: Account */}
        <div className="flex items-center gap-3 shrink-0">
          {authToken ? (
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-full border border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50 transition-colors cursor-pointer"
              >
                <span className="w-8 h-8 rounded-full bg-emerald-800 text-white grid place-items-center text-xs font-bold select-none">
                  {initials(currentUser.fullName)}
                </span>
                <span className="hidden sm:block text-left leading-tight">
                  <span className="block text-sm font-semibold text-neutral-900 max-w-[140px] truncate">{currentUser.fullName}</span>
                  <span className="block text-[11px] text-neutral-500 max-w-[140px] truncate">{activeTenant?.name || currentUser.email}</span>
                </span>
                <ChevronDown className={`w-4 h-4 text-neutral-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
              </button>

              {menuOpen && (
                <div role="menu" className="absolute right-0 mt-2 w-60 bg-white rounded-xl border border-neutral-200 shadow-lg py-1.5 z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-neutral-100">
                    <p className="text-sm font-semibold text-neutral-900 truncate">{currentUser.fullName}</p>
                    <p className="text-xs text-neutral-500 truncate">{currentUser.email}</p>
                  </div>
                  <button role="menuitem" onClick={() => go('profile')} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-neutral-700 hover:bg-neutral-50 cursor-pointer text-left">
                    <UserRound className="w-4 h-4 text-neutral-400" /> Profile
                  </button>
                  <button role="menuitem" onClick={() => window.open('/manual', '_blank', 'noopener,noreferrer')} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-neutral-700 hover:bg-neutral-50 cursor-pointer text-left">
                    <BookOpen className="w-4 h-4 text-neutral-400" /> Owner Manual
                  </button>
                  <button role="menuitem" onClick={() => go('overview')} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-neutral-700 hover:bg-neutral-50 cursor-pointer text-left">
                    <LayoutDashboard className="w-4 h-4 text-neutral-400" /> Dashboard
                  </button>

                  <button role="menuitem" onClick={() => go('stores')} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-neutral-700 hover:bg-neutral-50 cursor-pointer text-left">
                    <Store className="w-4 h-4 text-neutral-400" /> Stores & Outlets
                  </button>
                  <div className="my-1 border-t border-neutral-100" />
                  <button role="menuitem" onClick={handleLogout} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-rose-600 hover:bg-rose-50 cursor-pointer text-left">
                    <LogOut className="w-4 h-4 text-rose-500" /> Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button onClick={() => setCurrentScreen('auth')} className="px-4 py-2 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer">Sign up / Sign in</button>
          )}
        </div>
      </div>
    </header>
  );
}
