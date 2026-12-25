/**
 * Screen 7: High-Throughput POS Terminal
 * Sub-100ms response time, touch-friendly grid, cart calculations, and instant KOT dispatch.
 */

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { PaymentMethod, RestaurantOrder } from '../../types';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { errorMessage } from '../../lib/session-workspace';
import { DishImage } from '../common/DishImage';
import {
  announceOrder,
  clipForReady,
  loadKitchenVoiceSettings,
  playVoiceClip,
  saveKitchenVoiceSettings,
  type KitchenVoiceSettings,
} from '../../lib/kitchen-voice';
import {
  UtensilsCrossed,
  Search,
  Plus,
  Minus,
  Trash2,
  CookingPot,
  Volume2,
  VolumeX,
  CreditCard,
  QrCode,
  Banknote,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  CornerUpLeft,
  History,
  TicketPercent,
} from 'lucide-react';

export function POSTerminal() {
  const {
    activeTenant: activeTenantValue,
    tables,
    categories,
    menuItems,
    selectedTableId,
    setSelectedTableId,
    posCart,
    addToCart,
    updateCartQuantity,
    clearCart,
    placeOrder,
    opsError,
    opsBusy,
    clearOpsError,
    settleOrder,
    confirmOrderPayment,
    orders,
    setCurrentScreen,
  } = useStore();
  const activeTenant = activeTenantValue!;

  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [diningMode, setDiningMode] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [settleModalOpen, setSettleModalOpen] = useState<boolean>(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentMethod>('UPI_QR');
  /** Uncheck to settle the bill while the money itself awaits a staff confirmation. */
  const [settleConfirmNow, setSettleConfirmNow] = useState<boolean>(true);
  /** Order the settle modal acts on - the rail's selected table OR an open-bill card. */
  const [settleTargetId, setSettleTargetId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [historyQuery, setHistoryQuery] = useState<string>('');
  const [notification, setNotification] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState<string>('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentOff: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState<boolean>(false);

  // ---- Voice announcements on the counter screen -------------------------------
  // The counter hears a new order land, and hears the kitchen call a ready table.
  const [voiceSettings, setVoiceSettings] = useState<KitchenVoiceSettings>(() => loadKitchenVoiceSettings());
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const [voiceBlocked, setVoiceBlocked] = useState<boolean>(false);
  const voiceSettingsRef = useRef<KitchenVoiceSettings>(voiceSettings);
  const seenOrdersRef = useRef<Set<string> | null>(null);
  const readySeenRef = useRef<Set<string> | null>(null);
  const posBootAtRef = useRef<number>(Date.now());

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
    saveKitchenVoiceSettings(voiceSettings);
  }, [voiceSettings]);

  // Any tap/keypress unlocks browser audio for the rest of the session.
  useEffect(() => {
    const unlock = () => {
      try {
        const probe = new Audio('/voice/hi-counter.mp3');
        probe.volume = 0;
        void probe.play().catch(() => undefined);
      } catch { /* ignore */ }
      setVoiceBlocked(false);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'mousedown', 'touchstart', 'keydown'];
    events.forEach((e) => window.addEventListener(e, unlock, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, unlock as EventListener));
  }, []);

  // New order -> announce; order becomes READY -> call the table to the counter.
  useEffect(() => {
    if (!orders.length) return;
    const settings = voiceSettingsRef.current;
    if (seenOrdersRef.current === null) {
      seenOrdersRef.current = new Set(orders.map((o) => o.id));
      readySeenRef.current = new Set(orders.filter((o) => o.status === 'READY' || o.status === 'SERVED').map((o) => o.id));
      return;
    }
    const seen = seenOrdersRef.current;
    const readySeen = readySeenRef.current!;

    for (const o of orders) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      const created = Date.parse(o.createdAt || '');
      if (!Number.isNaN(created) && created < posBootAtRef.current) continue;
      if (!settings.enabled) continue;
      void announceOrder(o, settings).then((how) => { if (how === 'none') setVoiceBlocked(true); });
    }

    for (const o of orders) {
      if (readySeen.has(o.id)) continue;
      if (o.status !== 'READY' && o.status !== 'SERVED') continue;
      readySeen.add(o.id);
      if (!settings.enabled) continue;
      const clip = clipForReady(o.tableNumber, o.orderType, settings.language);
      if (clip) {
        void playVoiceClip(clip, settings).then((ok) => { if (!ok) setVoiceBlocked(true); });
      } else {
        void playVoiceClip(`/voice/${settings.language}-counter.mp3`, settings).then((ok) => { if (!ok) setVoiceBlocked(true); });
      }
    }
  }, [orders]);


  const selectedTable = tables.find((t) => t.id === selectedTableId);
  const existingTableOrder = orders.find((o) => o.tableId === selectedTableId && o.status !== 'COMPLETED' && o.status !== 'CANCELLED');
  // Settled bills whose money is still unverified (cash not handed over / guest-declared UPI).
  const pendingConfirmations = orders.filter((o) => o.paymentStatus === 'PENDING_CONFIRMATION').slice(0, 4);
  // Every ticket that still needs action - settle or add dishes without pre-selecting a table.
  const openBills = orders
    .filter((o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const settleTargetOrder: RestaurantOrder | null = settleTargetId ? orders.find((o) => o.id === settleTargetId) || null : null;
  const startSettle = (orderId: string) => { setSettleTargetId(orderId); setSettleModalOpen(true); };
  // Order & payment history: each ticket keeps its own dishes and payment state, never merged.
  const historyOrders = useMemo(() => {
    const needle = historyQuery.trim().toLowerCase();
    return [...orders]
      .filter((o) => !needle
        || o.orderNumber.toLowerCase().includes(needle)
        || (o.tableNumber || '').toLowerCase().includes(needle))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 60);
  }, [orders, historyQuery]);

  // Filter items - deferred so keystrokes paint the input immediately while the
  // menu grid re-filter runs at a lower priority.
  const deferredQuery = useDeferredValue(searchQuery);
  const filteredItems = useMemo(
    () =>
      menuItems.filter((item) => {
        // 86'd dishes are hidden from the order catalog entirely; the owner restores
        // them from the dashboard (Mark 86 / Restore toggle).
        if (!item.isAvailable) return false;
        const matchesCategory = activeCategory === 'ALL' || item.categoryId === activeCategory;
        const matchesSearch = item.name.toLowerCase().includes(deferredQuery.toLowerCase());
        return matchesCategory && matchesSearch;
      }),
    [menuItems, activeCategory, deferredQuery]
  );

  // Authoritative Cart Math (Paise minor units)
  const cartSubtotalMinor = posCart.reduce((acc, ci) => acc + ci.menuItem.priceMinor * ci.quantity, 0);
  const cartDiscountMinor = appliedCoupon ? Math.floor((cartSubtotalMinor * appliedCoupon.percentOff) / 100) : 0;
  const cartTaxableMinor = Math.max(cartSubtotalMinor - cartDiscountMinor, 0);
  const taxRatePercent = activeTenant.taxRatePercent ?? 5;
  const cartTaxMinor = Math.round((cartTaxableMinor * taxRatePercent) / 100);
  const cartTotalMinor = cartTaxableMinor + cartTaxMinor;

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const result = await api.publicValidateCoupon(activeTenant.slug, { couponCode: code, subtotalMinor: cartSubtotalMinor });
      if (result.valid && result.code) {
        setAppliedCoupon({ code: result.code, percentOff: result.percentOff || 0 });
        setCouponError(null);
      } else {
        setAppliedCoupon(null);
        setCouponError('Invalid or expired code.');
      }
    } catch (e: unknown) {
      setAppliedCoupon(null);
      setCouponError(errorMessage(e, 'Could not validate code.'));
    } finally {
      setCouponBusy(false);
    }
  };
  const clearCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
  };

  const handleSendKOT = async () => {
    if (posCart.length === 0) return;
    if (diningMode === 'DINE_IN' && !selectedTableId) {
      setNotification('Select a table before sending the KOT (or switch to Takeaway).');
      setTimeout(() => setNotification(null), 3500);
      return;
    }
    const order = await placeOrder(diningMode, appliedCoupon?.code);
    if (order) {
      setNotification(`KOT Ticket Dispatched: #${order.orderNumber} to Kitchen Display!`);
      setCouponInput('');
      setAppliedCoupon(null);
      setTimeout(() => setNotification(null), 3000);
    }
  };

  const handleSettleOrder = () => {
    if (!settleTargetOrder) return;
    settleOrder(settleTargetOrder.id, selectedPaymentMethod, { confirm: settleConfirmNow });
    setSettleModalOpen(false);
    setSettleTargetId(null);
    setNotification(
      settleConfirmNow
        ? `Order #${settleTargetOrder.orderNumber} settled via ${selectedPaymentMethod}!`
        : `Order #${settleTargetOrder.orderNumber} cleared - payment awaiting confirmation.`
    );
    setTimeout(() => setNotification(null), 3000);
  };

  // Load an open ticket's dishes straight into the cart, so follow-up items join the
  // same table without re-picking every dish from the catalog.
  const recallOrderToCart = (order: RestaurantOrder) => {
    clearCart();
    for (const line of order.items) {
      const menuItem = menuItems.find((m) => m.id === line.menuItemId);
      if (!menuItem || !menuItem.isAvailable) continue;
      addToCart(menuItem, line.notes);
      if (line.quantity > 1) updateCartQuantity(menuItem.id, line.quantity - 1);
    }
    if (order.orderType === 'DINE_IN' && order.tableId) {
      setDiningMode('DINE_IN');
      setSelectedTableId(order.tableId);
    }
    setNotification(`Dishes of order #${order.orderNumber} loaded into the ticket - adjust and send KOT.`);
    setTimeout(() => setNotification(null), 3000);
  };

  return (
    <div className="h-[calc(100vh-6rem)] bg-canvas flex flex-col overflow-hidden">
      {opsError && (
        <div className="mx-4 mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 flex items-center justify-between gap-3">
          <span>{opsError}</span>
          <button type="button" className="underline text-xs" onClick={() => clearOpsError?.()}>Dismiss</button>
        </div>
      )}
      {/* Top Banner: Mode & Table Bar */}
      <div className="bg-white border-b border-neutral-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 shrink-0 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setCurrentScreen('overview')}
            className="flex min-h-8 items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          {/* Dining Mode Toggle */}
          <div className="inline-flex items-center p-1 bg-neutral-100 rounded-lg text-xs font-semibold">
            <button
              onClick={() => setDiningMode('DINE_IN')}
              className={`px-3 py-1 min-h-9 rounded-md transition-colors cursor-pointer ${
                diningMode === 'DINE_IN' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-600'
              }`}
            >
              Dine In
            </button>
            <button
              onClick={() => setDiningMode('TAKEAWAY')}
              className={`px-3 py-1 min-h-9 rounded-md transition-colors cursor-pointer ${
                diningMode === 'TAKEAWAY' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-600'
              }`}
            >
              Takeaway
            </button>
          </div>

          {/* Table Selector Pills */}
          {diningMode === 'DINE_IN' && (
            tables.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-neutral-500">
                <span>No tables configured.</span>
                <button
                  onClick={() => setCurrentScreen('onboarding')}
                  className="text-emerald-800 font-semibold underline cursor-pointer"
                >
                  Configure Tables
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-xl py-0.5 no-scrollbar">
                {tables.map((t) => {
                  const isSelected = selectedTableId === t.id;
                  const isOccupied = t.status === 'OCCUPIED' || t.status === 'BILL_PRINTED';
                  return (
                    <button
                      key={t.id}
                      onClick={() => setSelectedTableId(t.id)}
                      className={`px-3 py-1 min-h-9 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                        isSelected
                          ? 'bg-emerald-800 text-white shadow-xs'
                          : isOccupied
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                      }`}
                    >
                      <span>{t.tableNumber}</span>
                      {isOccupied && <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />}
                    </button>
                  );
                })}
              </div>
            )
          )}
        </div>

        {/* Voice needs one tap before the browser allows sound on this screen. */}
        {voiceBlocked && voiceSettings.enabled && (
          <div className="text-xs bg-amber-100 text-amber-900 font-semibold px-3 py-1 rounded-md flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
            <span>Tap anywhere once to allow voice announcements.</span>
          </div>
        )}

        {/* Live Notification Banner */}
        {notification && (
          <div className="text-xs bg-emerald-100 text-emerald-900 font-semibold px-3 py-1 rounded-md flex items-center gap-1.5 animate-fadeIn">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
            <span>{notification}</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          {/* Voice announcements: new order + kitchen calling a ready table */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setVoicePanelOpen((v) => !v)}
              aria-expanded={voicePanelOpen}
              aria-pressed={voiceSettings.enabled}
              title={voiceSettings.enabled
                ? `Voice announcements on \u2014 speaks in ${voiceSettings.language === 'hi' ? 'Hindi' : 'English'}`
                : 'Voice announcements are off'}
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                voiceSettings.enabled
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                  : 'bg-white border-neutral-300 text-neutral-500'
              }`}
            >
              {voiceSettings.enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            {voicePanelOpen && (
              <div className="absolute right-0 top-11 z-40 w-72 rounded-xl border border-neutral-200 bg-white p-4 space-y-3 text-xs shadow-xl">
                <div>
                  <p className="font-bold text-neutral-900 text-sm">Voice announcements</p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Speaks a new order and calls a table when the kitchen marks it ready.
                  </p>
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceSettings.enabled}
                    onChange={(e) => setVoiceSettings((p) => ({ ...p, enabled: e.target.checked }))}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span className="font-semibold">Voice announcements</span>
                </label>

                <div>
                  <p className="text-[11px] text-neutral-500 mb-1">Language</p>
                  <div className="flex gap-1.5">
                    {([['hi', 'Hindi'], ['en', 'English']] as const).map(([code, label]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setVoiceSettings((p) => ({ ...p, language: code }))}
                        className={`flex-1 px-2 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                          voiceSettings.language === code
                            ? 'bg-emerald-700 text-white border-emerald-600'
                            : 'bg-white text-neutral-600 border-neutral-300 hover:bg-neutral-50'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] text-neutral-500">Volume</p>
                    <span className="font-mono text-[11px] text-emerald-700">{Math.round(voiceSettings.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(voiceSettings.volume * 100)}
                    onChange={(e) => setVoiceSettings((p) => ({ ...p, volume: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-600"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => { void announceOrder({ tableNumber: '7', orderType: 'DINE_IN' }, voiceSettings); }}
                  className="w-full px-3 py-2 rounded-lg font-semibold bg-emerald-700 text-white hover:bg-emerald-600 cursor-pointer"
                >
                  Test announcement
                </button>

                <button
                  type="button"
                  onClick={() => setVoicePanelOpen(false)}
                  className="w-full text-[11px] text-neutral-500 hover:text-neutral-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
            )}
          </div>

          <button
            onClick={() => setCurrentScreen('kds')}
            className="text-xs font-semibold text-emerald-800 hover:underline flex min-h-8 items-center gap-1 cursor-pointer"
          >
            <CookingPot className="w-3.5 h-3.5" />
            <span>View KDS Screen</span>
          </button>
        </div>
      </div>

      {/* Main Terminal Workspace: Items (Left) + Cart/Ticket (Right) */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Left Section: Menu Catalog & Categories */}
        <div className="flex-1 flex flex-col p-6 overflow-hidden">
          {/* Open bills - one-tap settle / dish-recall without pre-selecting a table */}
          {openBills.length > 0 && (
            <div className="mb-4 shrink-0 space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                  Open bills ({openBills.length})
                </p>
                <button
                  onClick={() => setHistoryOpen(true)}
                  className="text-xs font-semibold text-emerald-800 hover:underline flex min-h-8 items-center gap-1 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Order & payment history</span>
                </button>
              </div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {openBills.map((o) => (
                  <div key={o.id} className="min-w-[220px] max-w-[240px] rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 space-y-1.5 shrink-0">
                    <p className="text-xs font-bold text-neutral-900 truncate">
                      {o.tableNumber ? `Table ${o.tableNumber}` : 'Takeaway'} · #{o.orderNumber}
                    </p>
                    <p className="text-[11px] text-neutral-600 line-clamp-2 leading-snug">
                      {o.items.map((i) => `${i.quantity}× ${i.itemName}`).join(', ')}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-neutral-900">
                        {formatMinorCurrency(o.totalMinor, activeTenant.currency)}
                      </span>
                      <div className="flex gap-1">
                        <button
                          onClick={() => recallOrderToCart(o)}
                          title="Load this ticket's dishes into the cart"
                          className="px-2 py-1 min-h-8 rounded-md bg-white border border-neutral-300 text-neutral-600 hover:text-emerald-800 hover:border-emerald-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <CornerUpLeft className="w-3 h-3" />
                          <span>Dishes</span>
                        </button>
                        <button
                          onClick={() => startSettle(o.id)}
                          className="px-2 py-1 min-h-8 rounded-md bg-neutral-900 text-white text-[11px] font-semibold hover:bg-black cursor-pointer"
                        >
                          Settle
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Search & Category Filter */}
          <div className="space-y-3 mb-4 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3" />
              <input
                type="text"
                aria-label="Search menu dishes"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search menu dishes, starters, curries, beverages..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700 shadow-xs"
              />
            </div>

            {/* Category Segmented Bar */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                onClick={() => setActiveCategory('ALL')}
                className={`px-3.5 py-1.5 min-h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeCategory === 'ALL'
                    ? 'bg-neutral-900 text-white'
                    : 'bg-white text-neutral-600 hover:bg-neutral-100 border border-neutral-200'
                }`}
              >
                All Categories
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setActiveCategory(c.id)}
                  className={`px-3.5 py-1.5 min-h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    activeCategory === c.id
                      ? 'bg-neutral-900 text-white'
                      : 'bg-white text-neutral-600 hover:bg-neutral-100 border border-neutral-200'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {/* Item Grid */}
          <div className="flex-1 overflow-y-auto pr-1">
            {filteredItems.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center p-6 bg-white rounded-xl border border-neutral-200 space-y-3">
                <UtensilsCrossed className="w-8 h-8 text-neutral-400" />
                <div>
                  <p className="font-semibold text-neutral-800 text-sm">No dishes found</p>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {searchQuery ? `No results matching "${searchQuery}"` : 'Your menu catalog is empty.'}
                  </p>
                </div>
                <button
                  onClick={() => setCurrentScreen('overview')}
                  className="px-3.5 py-1.5 min-h-8 text-xs font-semibold text-emerald-800 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                >
                  Manage Menu Catalog &rarr;
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                {filteredItems.map((item) => (
                  <button
                    key={item.id}
                    disabled={!item.isAvailable}
                    onClick={() => addToCart(item)}
                    className={`text-left p-3 rounded-xl border bg-white flex flex-col justify-between transition-[opacity,border-color,box-shadow] cursor-pointer relative overflow-hidden group ${
                      !item.isAvailable
                        ? 'opacity-40 cursor-not-allowed border-neutral-200'
                        : 'border-neutral-200 hover:border-emerald-700 hover:shadow-md'
                    }`}
                  >
                    {item.imageUrl ? (
                      <DishImage
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-24 object-cover rounded-lg mb-2"
                        placeholderClassName="w-full h-24 bg-neutral-100 rounded-lg mb-2"
                      />
                    ) : (
                      <div className="w-full h-24 bg-neutral-100 rounded-lg mb-2 flex items-center justify-center text-neutral-400">
                        <UtensilsCrossed className="w-6 h-6" />
                      </div>
                    )}

                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            item.dietaryType === 'VEG' ? 'bg-emerald-600' : 'bg-rose-600'
                          }`}
                          title={item.dietaryType}
                        />
                        <span className="text-xs font-bold text-neutral-900 truncate block">
                          {item.name}
                        </span>
                      </div>

                      <p className="text-[11px] text-neutral-500 line-clamp-1">{item.description}</p>
                    </div>

                    <div className="flex items-center justify-between pt-2 mt-2 border-t border-neutral-100">
                      <span className="font-mono font-bold text-sm text-neutral-900">
                        {formatMinorCurrency(item.priceMinor, activeTenant.currency)}
                      </span>
                      <span className="w-6 h-6 rounded-md bg-emerald-50 text-emerald-800 flex items-center justify-center text-xs font-bold group-hover:bg-emerald-800 group-hover:text-white transition-colors">
                        +
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Section: Order Ticket Cart */}
        <div className="w-full md:w-96 bg-white border-l border-neutral-200 flex flex-col justify-between shadow-lg">
          {/* Cart Header */}
          <div className="p-4 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider block">
                Active Order Ticket
              </span>
              <span className="font-bold text-neutral-900 text-sm">
                {diningMode === 'DINE_IN' ? `Table ${selectedTable?.tableNumber || 'None'}` : 'Takeaway Order'}
              </span>
            </div>

            {posCart.length > 0 && (
              <button
                onClick={clearCart}
                className="text-xs text-rose-700 hover:underline flex min-h-8 items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {/* Cart Items List */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {posCart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-neutral-500 space-y-2 py-12">
                <UtensilsCrossed className="w-8 h-8 stroke-[1.5]" />
                <p className="text-xs">Ticket cart is empty</p>
                <p className="text-[11px] text-neutral-500">Select dishes from the catalog to build an order.</p>
              </div>
            ) : (
              posCart.map((ci) => (
                <div
                  key={ci.menuItem.id}
                  className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-neutral-900 truncate max-w-[180px]">
                      {ci.menuItem.name}
                    </span>
                    <span className="font-mono font-bold text-neutral-900">
                      {formatMinorCurrency(ci.menuItem.priceMinor * ci.quantity, activeTenant.currency)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-neutral-500 font-mono text-[11px]">
                      {formatMinorCurrency(ci.menuItem.priceMinor, activeTenant.currency)} each
                    </span>

                    <div className="flex items-center gap-2 bg-white rounded border border-neutral-200 px-1 py-0.5">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${ci.menuItem.name}`}
                        onClick={() => updateCartQuantity(ci.menuItem.id, -1)}
                        className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-700"
                      >
                        <Minus className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span aria-live="polite" aria-label={`${ci.quantity} items`} className="font-mono font-bold px-1">{ci.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${ci.menuItem.name}`}
                        onClick={() => updateCartQuantity(ci.menuItem.id, 1)}
                        className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-700"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Cart Financial Summary & Action Buttons */}
          <div className="p-4 border-t border-neutral-200 bg-neutral-50/50 space-y-3">
            {/* Coupon */}
            {appliedCoupon ? (
              <div className="flex items-center justify-between p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-900">
                  <TicketPercent className="w-3.5 h-3.5" />
                  {appliedCoupon.code} · {appliedCoupon.percentOff}% off
                </span>
                <button onClick={clearCoupon} className="text-[11px] text-emerald-800 underline cursor-pointer">Remove</button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="Coupon code"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Coupon code (optional)"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
                />
                <button
                  onClick={applyCoupon}
                  disabled={couponBusy || !couponInput.trim() || posCart.length === 0}
                  className="px-3 py-1.5 min-h-8 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
                >
                  {couponBusy ? '…' : 'Apply'}
                </button>
              </div>
            )}
            {couponError && <p className="text-[11px] text-rose-600">{couponError}</p>}

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-neutral-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatMinorCurrency(cartSubtotalMinor, activeTenant.currency)}
                </span>
              </div>
              {cartDiscountMinor > 0 && (
                <div className="flex justify-between text-emerald-800">
                  <span>Coupon discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatMinorCurrency(cartDiscountMinor, activeTenant.currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-neutral-600">
                <span>Restaurant GST ({taxRatePercent}%)</span>
                <span className="font-mono tabular-nums">
                  {formatMinorCurrency(cartTaxMinor, activeTenant.currency)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-sm text-neutral-900 pt-1.5 border-t border-neutral-200">
                <span>Total Amount</span>
                <span className="font-mono tabular-nums text-emerald-800">
                  {formatMinorCurrency(cartTotalMinor, activeTenant.currency)}
                </span>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              {pendingConfirmations.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900 uppercase tracking-wide">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Payments awaiting confirmation</span>
                  </div>
                  {pendingConfirmations.map((o) => (
                    <div key={o.id} className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-neutral-800">#{o.orderNumber}</span>
                        <span className="block text-neutral-500 truncate">
                          {o.tableNumber ? `Table ${o.tableNumber} · ` : ''}
                          {formatMinorCurrency(o.totalMinor, activeTenant.currency)}
                          {o.paymentReference ? ` · ref ${o.paymentReference}` : ''}
                        </span>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <button
                          disabled={opsBusy}
                          onClick={() => confirmOrderPayment(o.id, true)}
                          className="px-2 py-1 min-h-8 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                        >
                          Confirm
                        </button>
                        <button
                          disabled={opsBusy}
                          onClick={() => confirmOrderPayment(o.id, false)}
                          className="px-2 py-1 min-h-8 rounded-md border border-neutral-300 text-neutral-600 hover:bg-white text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                        >
                          Send back
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <button
                disabled={posCart.length === 0 || (diningMode === 'DINE_IN' && !selectedTableId)}
                onClick={handleSendKOT}
                className="w-full py-3 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm disabled:opacity-40"
              >
                <CookingPot className="w-4 h-4" />
                <span>
                  {diningMode === 'DINE_IN' && !selectedTableId
                    ? 'Select a table to send KOT'
                    : 'Send KOT to Kitchen'}
                </span>
              </button>

              {existingTableOrder && (
                <button
                  onClick={() => startSettle(existingTableOrder.id)}
                  className="w-full py-2.5 rounded-xl bg-neutral-900 hover:bg-black text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Settle Bill for Table {selectedTable?.tableNumber} ({formatMinorCurrency(existingTableOrder.totalMinor, activeTenant.currency)})</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Settlement Payment Modal */}
      {settleModalOpen && settleTargetOrder && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
<div className="bg-white rounded-xl max-w-md w-full p-6 space-y-5 shadow-xl">
            <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
              <div>
                <h3 className="font-bold text-base text-neutral-900">Settle Bill</h3>
                <p className="text-xs text-neutral-500 font-mono">
                  Order #{settleTargetOrder.orderNumber} · {settleTargetOrder.tableNumber ? `Table ${settleTargetOrder.tableNumber}` : 'Takeaway'}
                </p>
              </div>
              <button
                onClick={() => setSettleModalOpen(false)}
                aria-label="Close settle bill"
                className="min-h-8 min-w-8 flex items-center justify-center text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 text-center space-y-1">
              <span className="text-xs text-neutral-500 block">Total Payable</span>
              <span className="text-3xl font-bold font-mono text-emerald-800">
                {formatMinorCurrency(settleTargetOrder.totalMinor, activeTenant.currency)}
              </span>
            </div>

            {/* Bill breakdown - actual stored figures, tenant GST rate */}
            <div className="space-y-1.5 text-xs font-mono">
              <div className="flex justify-between text-neutral-500">
                <span>Subtotal</span>
                <span>{formatMinorCurrency(settleTargetOrder.subtotalMinor, activeTenant.currency)}</span>
              </div>
              {settleTargetOrder.discountMinor > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount{settleTargetOrder.couponCode ? ` (${settleTargetOrder.couponCode})` : ''}</span>
                  <span>-{formatMinorCurrency(settleTargetOrder.discountMinor, activeTenant.currency)}</span>
                </div>
              )}
              <div className="flex justify-between text-neutral-500">
                <span>GST ({settleTargetOrder.taxRatePercent ?? activeTenant.taxRatePercent ?? 5}%)</span>
                <span>{formatMinorCurrency(settleTargetOrder.taxMinor, activeTenant.currency)}</span>
              </div>
              {activeTenant.taxGstin && (
                <div className="flex justify-between text-neutral-400 text-[11px] pt-1 border-t border-neutral-200">
                  <span>GSTIN</span>
                  <span>{activeTenant.taxGstin}</span>
                </div>
              )}
            </div>

            {/* Payment Method Selector */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'UPI_QR' as PaymentMethod, label: 'UPI QR', icon: <QrCode className="w-4 h-4" /> },
                { id: 'CARD' as PaymentMethod, label: 'Card', icon: <CreditCard className="w-4 h-4" /> },
                { id: 'CASH' as PaymentMethod, label: 'Cash', icon: <Banknote className="w-4 h-4" /> },
              ].map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelectedPaymentMethod(m.id)}
                  className={`p-3 rounded-xl border text-xs font-semibold flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                    selectedPaymentMethod === m.id
                      ? 'border-emerald-800 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-800'
                      : 'border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              ))}
            </div>

            {/* Money received right now? */}
            <label className="flex items-start gap-2.5 text-xs text-neutral-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={settleConfirmNow}
                onChange={(e) => setSettleConfirmNow(e.target.checked)}
                className="mt-0.5 accent-emerald-700"
              />
              <span>
                <span className="font-semibold">Money received - confirm payment now</span>
                <span className="block text-neutral-500 leading-relaxed">
                  Uncheck when the cash / UPI credit is not verified yet. The table clears, but the
                  bill stays "awaiting confirmation" until staff confirm it.
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-3 pt-3 border-t border-neutral-100">
              <button
                onClick={() => setSettleModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSettleOrder}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors cursor-pointer shadow-sm"
              >
                {settleConfirmNow ? 'Confirm Payment & Settle Bill' : 'Settle Bill - Payment Pending'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order & Payment History Sheet - every ticket separately, never merged */}
      {historyOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
<div className="bg-white rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="flex items-center justify-between border-b border-neutral-100 p-4">
              <div>
                <h3 className="font-bold text-base text-neutral-900">Order & payment history</h3>
                <p className="text-xs text-neutral-500">Each order shows its own dishes and payment state - nothing merged.</p>
              </div>
              <button onClick={() => setHistoryOpen(false)} aria-label="Close order history" className="min-h-8 min-w-8 flex items-center justify-center text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer">✕</button>
            </div>
            <div className="p-3 border-b border-neutral-100">
              <input
                type="text"
                aria-label="Search order history"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Search by order number or table..."
                className="w-full px-3 py-2 text-sm bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-neutral-100">
              {historyOrders.length === 0 && <p className="p-8 text-center text-sm text-neutral-500">No orders match this search.</p>}
              {historyOrders.map((o) => (
                <div key={o.id} className="p-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-neutral-900">#{o.orderNumber}</span>
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                      o.paymentStatus === 'PAID' ? 'bg-emerald-50 text-emerald-800'
                        : o.paymentStatus === 'PENDING_CONFIRMATION' ? 'bg-blue-50 text-blue-800'
                        : o.paymentStatus === 'REFUNDED' ? 'bg-slate-100 text-slate-700'
                        : 'bg-amber-50 text-amber-900'}`}>
                      {o.paymentStatus === 'PAID'
                        ? `Paid${o.paymentMethod ? ` · ${o.paymentMethod === 'UPI_QR' ? 'UPI QR' : o.paymentMethod}` : ''}`
                        : o.paymentStatus === 'PENDING_CONFIRMATION' ? 'Awaiting confirmation'
                        : o.paymentStatus === 'REFUNDED' ? 'Refunded' : 'Unpaid'}
                    </span>
                  </div>
                  <p className="text-neutral-600">
                    {o.tableNumber ? `Table ${o.tableNumber}` : o.orderType === 'TAKEAWAY' ? 'Takeaway' : o.orderType}
                    {' · '}{new Date(o.createdAt).toLocaleString()}
                    {o.checkedOutAt ? ` · checked out ${new Date(o.checkedOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                  </p>
                  <ul className="text-neutral-800 space-y-0.5">
                    {o.items.map((i, idx) => <li key={`${o.id}-${idx}`}>{i.quantity}× {i.itemName}</li>)}
                  </ul>
                  <div className="flex justify-between items-center pt-1">
                    <span className="text-neutral-500">{o.status}</span>
                    <span className="font-mono font-bold text-neutral-900">{formatMinorCurrency(o.totalMinor, activeTenant.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
