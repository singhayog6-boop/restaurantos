/**
 * Screen 9: Public Customer QR Menu (Guest Storefront)
 * Mobile-first contactless menu hosted at /m/:slug?table=T4.
 *
 * Two entry modes:
 *  - Guest (scanned a table QR): boots straight here with no login. The table number is baked
 *    into the QR, the menu is fetched from the public API, and the guest can build a cart, apply
 *    a coupon, and place a real DINE_IN order that lands on the KDS/POS.
 *  - Owner preview (opened from the dashboard): shows the same storefront with a "Preview" bar
 *    and a back button so the owner is never stuck.
 *
 * Phone-first contract (the QR menu is almost always opened from a scanned phone):
 *  - Every tap target >= 44px, inputs stay at 16px so iOS Safari never auto-zooms.
 *  - One sticky "control deck" (search + category rail) with safe-area insets; a persistent
 *    bottom action bar carries the cart total, so ordering never requires scrolling back up.
 *  - Sheets use dvh + overscroll containment so the page behind cannot rubber-band on touch.
 *  - Offline guests see an explicit banner instead of a silently stale menu.
 */

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import { api, type CustomerOrderHistoryDto, type PublicMenuDto, type PublicOrderReceiptDto, type PublicReviewDto } from '../../lib/api';
import { parseGuestCartSnapshot, type GuestCartLine, type GuestCartOption } from '../../lib/guest-cart-storage';
import type { MenuItem } from '../../types';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { resolveRestaurantImageUrl } from '../../lib/menu-image-url';
import {
  UtensilsCrossed,
  Leaf,
  Sprout,
  Beef,
  Search,
  MapPin,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  Megaphone,
  X,
  ChevronRight,
  TicketPercent,
  ReceiptText,
  ShoppingBag,
  Loader2,
  HelpCircle,
  Scale,
  Star,
  MoreVertical,
  Info,
  WifiOff,
  Phone,
  Mail,
  BellRing,
  ExternalLink,
  ArrowLeft,
  RefreshCw,
  Instagram,
  Wifi,
  Clock,
} from 'lucide-react';


type PublicRestaurant = PublicMenuDto['restaurant'];

type PublicMenuData = PublicMenuDto;

type GuestOption = GuestCartOption;
type CartLine = GuestCartLine;
type PublicReview = PublicReviewDto;
type GuestHistoryOrder = CustomerOrderHistoryDto;

const DEFAULT_RESTAURANT_PHOTO = '/restaurantos/menu/hero_restaurant_interior_1792382622730.webp';

/**
 * Local bundled dish photos ship a 480px short-edge thumbnail (menu/thumbs/). Offering it
 * via srcset keeps guest QR scrolling light (~40KB vs ~130KB per photo) while the original
 * stays available for high-DPR zoom; external URLs keep their single src unchanged.
 */
function photoSrcSet(url: string): { srcset?: string; sizes?: string } {
  if (!/^\/restaurantos\/menu\/[^/]+\.(?:jpe?g|png)$/i.test(url)) return {};
  const thumb = url.replace('/restaurantos/menu/', '/restaurantos/menu/thumbs/');
  return { srcset: `${thumb} 480w, ${url} 1600w`, sizes: '(min-width: 1280px) 400px, 112px' };
}

function MenuPhoto({ src, alt, className, iconClassName = 'h-7 w-7' }: { src: string; alt: string; className: string; iconClassName?: string }) {
  const [failed, setFailed] = useState(!src);
  useEffect(() => setFailed(!src), [src]);
  if (!src || failed) {
    return (
      <div className={`${className} flex shrink-0 flex-col items-center justify-center gap-1 bg-qr-green-9-8 text-qr-neutral-4-3`} role={alt ? 'img' : undefined} aria-label={alt ? `${alt} photo unavailable` : undefined} aria-hidden={alt ? undefined : true}>
        <UtensilsCrossed className={iconClassName} aria-hidden="true" />
        {alt && <span className="sr-only">Photo unavailable</span>}
      </div>
    );
  }
  return <img src={src} {...photoSrcSet(src)} alt={alt} loading="eager" decoding="async" referrerPolicy="no-referrer" className={className} onError={() => setFailed(true)} />;
}

/** Shared shell for every full-screen overlay: stops background scroll + rubber-banding on touch. */
function useSheetScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [active]);
}

export function CustomerQRMenu() {
  const { activeTenant, categories, menuItems, tables, setCurrentScreen, qrPublic } = useStore();

  const isGuest = !!qrPublic;
  const slug = qrPublic?.slug || activeTenant?.slug || '';

  useEffect(() => {
    if (!isGuest || !slug) return;
    try { localStorage.setItem('restaurantos_last_public_slug', slug); } catch { /* history remains available while this route is active */ }
  }, [isGuest, slug]);

  const [publicData, setPublicData] = useState<PublicMenuData | null>(null);
  const [bannerImageFailed, setBannerImageFailed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [publicReviews, setPublicReviews] = useState<PublicReview[]>([]);
  const [loading, setLoading] = useState<boolean>(isGuest);
  const [menuRetry, setMenuRetry] = useState(0);
  const viewedMenuSlug = useRef('');
  const [online, setOnline] = useState<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);
  // Menu analytics stay OFF on the guest side - no toggle is offered.
  const [analyticsConsent] = useState<boolean>(false);

  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [dietaryFilter, setDietaryFilter] = useState<'ALL' | 'VEG' | 'VEGAN' | 'NON_VEG'>('ALL');
  const [excludedAllergens, setExcludedAllergens] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showStoryModal, setShowStoryModal] = useState<boolean>(false);
  // Header kebab menu + the in-page info sheets it opens (About reuses the story modal below).
  const [showMoreMenu, setShowMoreMenu] = useState<boolean>(false);
  const [infoSheet, setInfoSheet] = useState<'FAQS' | 'TERMS' | null>(null);
  const [expandedDishName, setExpandedDishName] = useState<string | null>(null);
  const [confirmDeviceDataClear, setConfirmDeviceDataClear] = useState(false);
  const [deviceDataMessage, setDeviceDataMessage] = useState<string | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [contactResult, setContactResult] = useState<string | null>(null);
  const [waiterBusy, setWaiterBusy] = useState(false);
  const [waiterCooldown, setWaiterCooldown] = useState(false);
  const [waiterResult, setWaiterResult] = useState<string | null>(null);
  const [customizingItem, setCustomizingItem] = useState<Omit<MenuItem, 'tenantId'> | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});

  // Connectivity: guests on restaurant Wi-Fi drop often - say so instead of failing silently.
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
  }, []);

  // Guest cart (local - the shared POS cart belongs to the staff terminal, not the guest)
  const [cart, setCart] = useState<CartLine[]>(() => {
    if (typeof window === 'undefined' || !slug) return [];
    try {
      const raw = window.localStorage.getItem(`restaurantos_cart_${slug}`);
      return parseGuestCartSnapshot(raw);
    } catch { return []; }
  });
  const [cartOpen, setCartOpen] = useState<boolean>(false);

  // Preserve an in-progress guest cart across refreshes. The server still re-prices and
  // re-validates item availability when an order is submitted.
  useEffect(() => {
    if (!isGuest || !slug) return;
    try {
      if (cart.length) window.localStorage.setItem(`restaurantos_cart_${slug}`, JSON.stringify(cart));
      else window.localStorage.removeItem(`restaurantos_cart_${slug}`);
    } catch { /* cart remains usable for the current page session */ }
  }, [cart, isGuest, slug]);

  // Close the header "More" (kebab) dropdown when tapping anywhere outside it.
  useEffect(() => {
    if (!showMoreMenu) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function' || !target.closest('[data-guest-more-menu]')) setShowMoreMenu(false);
    };
    const handleScroll = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const insidePanel = !!target && typeof target.closest === 'function' && !!target.closest('.qr-menu-more-panel');
      if (insidePanel) return;
      setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('scroll', handleScroll, true);
    };
  }, [showMoreMenu]);

  const [couponInput, setCouponInput] = useState<string>('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentOff: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState<boolean>(false);
  const [pendingPromoCode, setPendingPromoCode] = useState<string | null>(null);
  const [promoNotice, setPromoNotice] = useState<string | null>(null);

  // Table + submit state
  const [tableNumber, setTableNumber] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [tableTouched, setTableTouched] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<PublicOrderReceiptDto | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewName, setReviewName] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const idempotencyKeys = useRef(new Map<string, string>());
  const getCustomerHistoryToken = () => {
    const key = `restaurantos_customer_history_${slug}`;
    try {
      const stored = window.localStorage.getItem(key);
      if (stored && /^[A-Za-z0-9_-]{40,100}$/.test(stored)) return stored;
      const bytes = new Uint8Array(32);
      window.crypto.getRandomValues(bytes);
      const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      window.localStorage.setItem(key, token);
      return token;
    } catch {
      throw new Error('This browser could not securely save your order-history access. Enable local storage and try again.');
    }
  };

  // Guest "My orders" history - keyed to the per-device history token above, so a guest
  // sees only orders placed from this browser. No phone number or login is ever asked.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyOrders, setHistoryOrders] = useState<GuestHistoryOrder[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  // Detail view for one past order (status tracking). Derived from historyOrders so a
  // refresh updates the timeline live without closing the sheet.
  const [orderDetailNumber, setOrderDetailNumber] = useState<string | null>(null);
  const orderDetail = orderDetailNumber ? historyOrders.find((o) => o.orderNumber === orderDetailNumber) || null : null;
  // Any open overlay freezes the page behind it (native feel on touch).
  useSheetScrollLock(cartOpen || historyOpen || showStoryModal || infoSheet !== null || contactOpen || !!customizingItem || !!expandedDishName || confirmDeviceDataClear || showMoreMenu);

  // Keep keyboard focus inside the topmost guest sheet and return it to its opener.
  // Several sheets can be stacked (for example, confirm-clear over the privacy sheet),
  // so operate on the last rendered modal dialog.
  useEffect(() => {
    const hasDialog = cartOpen || historyOpen || showStoryModal || infoSheet !== null || contactOpen || !!customizingItem || !!expandedDishName || confirmDeviceDataClear;
    if (!hasDialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
    const dialog = dialogs.at(-1);
    if (!dialog) return;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter((el) => el.getAttribute('aria-hidden') !== 'true');
    (focusable()[0] || dialog).focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmDeviceDataClear) setConfirmDeviceDataClear(false);
        else if (contactOpen) setContactOpen(false);
        else if (expandedDishName) setExpandedDishName(null);
        else if (customizingItem) setCustomizingItem(null);
        else if (infoSheet) setInfoSheet(null);
        else if (showStoryModal) setShowStoryModal(false);
        else if (historyOpen) setHistoryOpen(false);
        else if (cartOpen) setCartOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); dialog.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [cartOpen, historyOpen, showStoryModal, infoSheet, contactOpen, customizingItem, expandedDishName, confirmDeviceDataClear]);
  // Auto-refresh order status while the detail sheet is open.
  useEffect(() => {
    if (!orderDetailNumber) return;
    const timer = window.setInterval(() => { void openOrderHistory(); }, 15000);
    return () => window.clearInterval(timer);
  }, [orderDetailNumber]);
  const openOrderHistory = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      let token: string | null = null;
      try { token = window.localStorage.getItem(`restaurantos_customer_history_${slug}`); } catch { token = null; }
      if (!token || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) { setHistoryOrders([]); return; }
      const rows = await api.publicCustomerOrderHistory(slug, token);
      setHistoryOrders(rows);
    } catch (e: unknown) {
      setHistoryError('Your order history could not load because the server is updating - please try again shortly.');
    } finally { setHistoryLoading(false); }
  };

  // Owner preview uses the live workspace data (already in the store); guest fetches the public API.
  const restaurant: PublicRestaurant | null = isGuest
    ? publicData?.restaurant || null
    : activeTenant ? {
        ...activeTenant,
        currency: activeTenant?.currency,
      } : null;
  const menuCategories = isGuest ? publicData?.categories || [] : categories;
  const menuList: Array<Omit<MenuItem, 'tenantId'>> = isGuest
    ? (publicData?.items || []).filter((item) => item.isAvailable !== false)
    : menuItems.map(({ tenantId: _tenantId, ...item }) => item);
  const tableList: Array<{ tableNumber: string; qrToken?: string }> = isGuest
    ? publicData?.tables || []
    : activeTenant
    ? tables.map((table) => ({ tableNumber: table.tableNumber }))
    : [];

  useEffect(() => {
    if (!isGuest) return;
    let cancelled = false;
    const loadMenu = async (initial = false) => {
      if (initial) setLoading(true);
      const cacheKey = `restaurantos_menu_cache_${slug}`;
      // Serve a cached copy instantly so QR scans feel fast, then refresh in background.
      if (initial) {
        try {
          const raw = window.sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.data && Date.now() - (parsed.ts || 0) < 5000) {
              setPublicData(parsed.data);
              if (parsed.data?.restaurant?.name) document.title = `${parsed.data.restaurant.name} — Menu`;
              setLoadError(null);
              setLoading(false);
              void api.publicMenu(slug).then((fresh) => {
                if (cancelled) return;
                setPublicData(fresh);
                if (fresh?.restaurant?.name) document.title = `${fresh.restaurant.name} — Menu`;
                try { window.sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: fresh })); } catch {}
                void api.publicReviews(slug).then(setPublicReviews).catch(() => setPublicReviews([]));
              }).catch(() => {});
              return;
            }
          }
        } catch {}
      }
      try {
        const data = await api.publicMenu(slug);
        if (cancelled) return;
        setPublicData(data);
        // The storefront owns its own tab title (guests see the restaurant's name,
        // not the platform brand).
        if (isGuest && data?.restaurant?.name) document.title = `${data.restaurant.name} — Menu`;
        setLoadError(null);
        try { window.sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data })); } catch {}
        void api.publicReviews(slug).then(setPublicReviews).catch(() => setPublicReviews([]));
      } catch (e: unknown) {
        if (!cancelled) setLoadError(online ? 'Our server is being updated right now - the menu will be back in a minute. Please try again.' : 'You appear to be offline - reconnect, then retry.');
      } finally {
        if (!cancelled && initial) setLoading(false);
      }
    };
    void loadMenu(true);
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadMenu();
    }, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(refreshTimer);
    };
  }, [isGuest, slug, menuRetry]);

  // A new table scan (or a different table on the same device) must never inherit a
  // leftover cart from a previous guest - clear it so dishes don't "auto-appear".
  useEffect(() => {
    if (!isGuest) return;
    setCart([]);
    try { if (slug) window.localStorage.removeItem(`restaurantos_cart_${slug}`); } catch {}
  }, [isGuest, slug, qrPublic?.table, qrPublic?.tableToken]);

  useEffect(() => {
    if (isGuest && slug && analyticsConsent) void api.publicTrackMenuEvent(slug, { event: 'view' }).catch(() => { /* analytics never blocks menu use */ });
  }, [isGuest, slug, analyticsConsent]);
  useEffect(() => {
    if (!isGuest || !analyticsConsent || !publicData || viewedMenuSlug.current === slug) return;
    viewedMenuSlug.current = slug;
    const itemIds = publicData.items.map((item) => item.id);
    if (itemIds.length) void api.publicTrackMenuEvent(slug, { event: 'item_view', itemIds }).catch(() => { /* analytics never blocks menu use */ });
  }, [isGuest, analyticsConsent, publicData, slug]);

  // A table-specific QR may prefill only after the restaurant confirms that table exists.
  useEffect(() => {
    if (tableTouched || !qrPublic?.table || !publicData) return;
    const confirmed = tableList.some((table) => table.tableNumber.toLowerCase() === qrPublic.table!.toLowerCase());
    setTableNumber(confirmed ? tableList.find((table) => table.tableNumber.toLowerCase() === qrPublic.table!.toLowerCase())!.tableNumber : '');
  }, [qrPublic?.table, tableTouched, publicData, tableList]);

  const bannerImage = resolveRestaurantImageUrl(restaurant?.bannerUrl) || DEFAULT_RESTAURANT_PHOTO;
  useEffect(() => setBannerImageFailed(false), [bannerImage]);
  const announcement = restaurant?.announcement;
  const isAnnouncementActive = restaurant?.announcementActive ?? true;
  const openingHours = restaurant?.openingHours || '';
  const wifiSsid = restaurant?.wifiSsid || '';
  const wifiPass = restaurant?.wifiPassword || '';
  const aboutAddress = restaurant?.address || (!isGuest ? activeTenant?.address : '') || '';
  const hasAboutInfo = !!(aboutAddress || openingHours || wifiSsid || wifiPass || restaurant?.phone || restaurant?.contactEmail || restaurant?.instagram || restaurant?.googleMapsUrl || restaurant?.taxGstin);
  const currency = restaurant?.currency || activeTenant?.currency || 'INR';
  // Server-authoritative tax rate: guest payload -> owner preview tenant -> 5% platform default.
  const taxRatePercent =
    restaurant?.taxRatePercent ?? (isGuest ? 5 : activeTenant?.taxRatePercent ?? 5);
  const gstLabel = `GST (${taxRatePercent}%)`;
  const averageRating = publicReviews.length ? publicReviews.reduce((sum, review) => sum + review.rating, 0) / publicReviews.length : 0;

  const restaurantName = restaurant?.name || activeTenant?.name || 'our restaurant';
  // Short guest-facing FAQ, tailored to QR table dining.
  const guestFaqs: Array<{ question: string; answer: string }> = [
    { question: 'How do I order from my table?', answer: `Browse ${restaurantName}'s menu, tap Add on the dishes you want, then open "Your order" at the bottom of the screen to review everything and place it. Your order goes straight to the kitchen.` },
    { question: 'Is ordering by QR free?', answer: 'Yes - scanning and ordering with your phone is completely free. You only pay for what you order.' },
    { question: 'How do I pay?', answer: 'Pay at the counter when you are ready to leave. If you have already settled the bill, let staff know or use the "I\'ve paid at the counter" option with your order so the team can confirm it.' },
    { question: 'How do I track my order?', answer: 'Tap the "My orders" button in the bottom-right corner to see live status updates for orders placed from this device - no login needed.' },
    { question: 'Where do I find my order number?', answer: 'It is printed on your receipt and shown on the confirmation screen - a 6-digit number like #104572. Keep it handy for tracking or when you pay at the counter.' },
    { question: 'I need help with my order.', answer: `Raise a hand and ask any staff member, or add a note (allergies, special requests) with your order - the kitchen sees it. ${restaurant?.phone ? `You can also call the restaurant on ${restaurant.phone}.` : ''}`.trim() },
  ];

  const submitReview = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!placedOrder?.orderNumber || reviewBusy) return;
    if (!reviewName.trim()) return;
    setReviewBusy(true);
    setReviewMessage(null);
    try {
      await api.publicSubmitReview(slug, { orderNumber: placedOrder.orderNumber, rating: reviewRating, comment: reviewComment, customerName: reviewName.trim() });
      setReviewMessage('Thanks for your feedback. It will appear here after restaurant moderation.');
      setReviewComment('');
      setReviewName('');
    } catch (error: unknown) {
      setReviewMessage('The server is being updated right now - your review will save in a moment. Please try again.');
    } finally {
      setReviewBusy(false);
    }
  };

  const deferredQuery = useDeferredValue(searchQuery);
  const filteredItems = useMemo(
    () =>
      menuList.filter((item) => {
        const matchesCat = deferredQuery ? true : (activeCategory === 'ALL' || item.categoryId === activeCategory);
        const matchesDiet = dietaryFilter === 'ALL' || item.dietaryType === dietaryFilter;
        const matchesAllergens = !(item.allergens || []).some((allergen) => excludedAllergens.includes(allergen.toLocaleLowerCase()));
        const matchesSearch = item.name.toLowerCase().includes(deferredQuery.toLowerCase());
        return matchesCat && matchesDiet && matchesAllergens && matchesSearch;
      }),
    [menuList, activeCategory, dietaryFilter, excludedAllergens, deferredQuery]
  );
  const availableAllergens = Array.from(new Set(menuList.flatMap((item) => item.allergens || []).map((allergen) => allergen.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));

  // Chef's Special carousel: owner-marked dishes (isPopular / isRecommended) shown first.
  const chefSpecials = menuList.filter((item) => (item.isPopular || item.isRecommended));

  // ---- Cart math (display only; the server re-prices authoritatively on submit) ----
  const cartCount = cart.reduce((acc, l) => acc + l.quantity, 0);
  const optionUpcharge = (item: Omit<MenuItem, 'tenantId'>, options: GuestOption[]) => options.reduce((sum, selection) => sum + (item.optionGroups?.find((group) => group.name === selection.groupName)?.choices.find((choice) => choice.name === selection.choiceName)?.priceMinor || 0), 0);
  const linePriceMinor = (line: CartLine) => line.item.priceMinor + optionUpcharge(line.item, line.options);

  // Customize sheet: live price next to the dish name + chosen variants, so the
  // guest sees the total the moment they pick variants.
  const customizingSelections: GuestOption[] = customizingItem
    ? Object.entries(selectedOptions).filter(([, n]) => !!n).map(([groupName, choiceName]) => ({ groupName, choiceName }))
    : [];
  const customizingPrice = customizingItem ? customizingItem.priceMinor + optionUpcharge(customizingItem, customizingSelections) : 0;
  const subtotalMinor = cart.reduce((acc, line) => acc + linePriceMinor(line) * line.quantity, 0);
  const discountMinor = appliedCoupon ? Math.floor((subtotalMinor * appliedCoupon.percentOff) / 100) : 0;
  const taxableMinor = Math.max(subtotalMinor - discountMinor, 0);
  const taxMinor = Math.round((taxableMinor * taxRatePercent) / 100);
  const totalMinor = taxableMinor + taxMinor;

  const addToCart = (item: Omit<MenuItem, 'tenantId'>, options: GuestOption[] = []) => {
    const key = `${item.id}:${options.map((option) => `${option.groupName}=${option.choiceName}`).sort().join('|')}`;
    setCart((prev) => {
      const existing = prev.find((line) => line.key === key);
      if (existing) return prev.map((line) => (line.key === key ? { ...line, quantity: Math.min(99, line.quantity + 1) } : line));
      return [...prev, { key, item, quantity: 1, options }];
    });
  };
  const changeQty = (lineKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((line) => (line.key === lineKey ? { ...line, quantity: Math.min(99, line.quantity + delta) } : line))
        .filter((l) => l.quantity > 0)
    );
  };
  const removeLine = (lineKey: string) => setCart((prev) => prev.filter((line) => line.key !== lineKey));

  const beginItemOptions = (item: Omit<MenuItem, 'tenantId'>) => {
    // Nothing is pre-chosen: the guest must actively pick required choices themselves.
    setSelectedOptions({});
    setCustomizingItem(item);
  };
  const addConfiguredItem = () => {
    if (!customizingItem) return;
    if ((customizingItem.optionGroups || []).some((group) => group.required && !selectedOptions[group.name])) return;
    const options: GuestOption[] = Object.entries(selectedOptions).filter(([, choiceName]) => !!choiceName).map(([groupName, choiceName]) => ({ groupName, choiceName }));
    addToCart(customizingItem, options);
    setCustomizingItem(null);
  };

  const validateAndApplyCoupon = async (inputCode: string) => {
    const code = inputCode.trim();
    if (!code) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const result = await api.publicValidateCoupon(slug, { couponCode: code, subtotalMinor });
      if (result.valid && result.code) {
        setAppliedCoupon({ code: result.code, percentOff: result.percentOff || 0 });
        setCouponError(null);
      } else {
        setAppliedCoupon(null);
        setCouponError('That code is not valid right now. It may be expired or the server may be updating - please try again shortly.');
      }
    } catch {
      setAppliedCoupon(null);
      setCouponError('Coupon check is unavailable because the server is updating - please try again shortly.');
    } finally {
      setCouponBusy(false);
    }
  };
  const applyCoupon = async () => validateAndApplyCoupon(couponInput);

  useEffect(() => {
    if (!pendingPromoCode || subtotalMinor <= 0) return;
    const code = pendingPromoCode;
    setPendingPromoCode(null);
    void validateAndApplyCoupon(code);
  }, [pendingPromoCode, subtotalMinor]);
  const clearCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
  };

  // The clear-data confirmation closes itself, so its outcome is surfaced as a
  // short-lived toast below; auto-dismiss keeps the menu uncluttered.
  useEffect(() => {
    if (!deviceDataMessage) return;
    const timer = window.setTimeout(() => setDeviceDataMessage(null), 8000);
    return () => window.clearTimeout(timer);
  }, [deviceDataMessage]);

  const clearGuestDeviceData = () => {
    try {
      if (slug) {
        window.localStorage.removeItem(`restaurantos_cart_${slug}`);
        window.localStorage.removeItem(`restaurantos_customer_history_${slug}`);
      }
      window.localStorage.removeItem('restaurantos_last_public_slug');
      setCart([]);
      setHistoryOpen(false);
      setConfirmDeviceDataClear(false);
      setDeviceDataMessage('This device’s saved cart and order-history access have been cleared. Completed order records at the restaurant remain subject to its legal retention duties.');
    } catch {
      setDeviceDataMessage('This browser could not clear saved menu data. Check its storage settings and try again.');
    }
  };

  const submitContactRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!contactMessage.trim() || (!contactEmail.trim() && !contactPhone.trim()) || contactBusy) return;
    setContactBusy(true); setContactResult(null);
    try {
      await api.publicSubmitServiceRequest(slug, { type: 'CONTACT', name: contactName, email: contactEmail, phone: contactPhone, message: contactMessage });
      setContactResult('Your message was sent to the restaurant. The team can reply using the contact details you provided.');
      setContactMessage('');
    } catch { setContactResult('The message could not be sent because the server is updating - please try again shortly.'); }
    finally { setContactBusy(false); }
  };

  const callWaiter = async () => {
    if (!isGuest || !tableNumber || waiterBusy || waiterCooldown) return;
    setWaiterBusy(true); setWaiterResult(null);
    try {
      await api.publicSubmitServiceRequest(slug, { type: 'WAITER', tableNumber, tableToken: selectedTableQrToken || undefined });
      setWaiterCooldown(true);
      window.setTimeout(() => setWaiterCooldown(false), 30_000);
      setWaiterResult(`Staff has been notified for Table ${tableNumber}.`);
    } catch { setWaiterResult('Could not notify staff because the server is updating - please ask someone near your table.'); }
    finally { setWaiterBusy(false); }
  };

  // The QR's table token is only present for table-scoped links; a plain /m/:slug visit
  // still has to be orderable, so fall back to the same opaque token the owner preview uses.
  // (The server matches the table by number — this token only scopes waiter service calls.)
  const selectedTableQrToken =
    (isGuest ? qrPublic?.tableToken : tableList.find((table) => table.tableNumber.toLowerCase() === tableNumber.trim().toLowerCase())?.qrToken) ||
    `tbl_${tableNumber.trim().toLowerCase()}`;
  const canSubmit = cart.length > 0 && !!tableNumber.trim() && !!selectedTableQrToken && !submitting;

  const handlePlaceOrder = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = {
        tableNumber: tableNumber.trim(),
        tableToken: selectedTableQrToken,
        items: cart.map((line) => ({ menuItemId: line.item.id, quantity: line.quantity, options: line.options })),
        couponCode: appliedCoupon?.code,
        notes: orderNotes.trim() || undefined,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        customerHistoryToken: getCustomerHistoryToken(),
      };
      const fingerprint = JSON.stringify({ slug, ...payload });
      let idempotencyKey = idempotencyKeys.current.get(fingerprint);
      if (!idempotencyKey) {
        idempotencyKey = `qr_${window.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`}`;
        idempotencyKeys.current.set(fingerprint, idempotencyKey);
      }
      const confirmation = await api.publicPlaceOrder(slug, {
        ...payload,
        idempotencyKey,
      });
      idempotencyKeys.current.delete(fingerprint);
      setPlacedOrder(confirmation);
      setCart([]);
      setCouponInput('');
      setAppliedCoupon(null);
      setOrderNotes('');
      setCartOpen(false);
    } catch (e: unknown) {
      setSubmitError('Our kitchen server is being updated right now - the order was not sent. Please try again in a moment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartNewOrder = () => {
    setPlacedOrder(null);
    setSubmitError(null);
    setReviewMessage(null);
    setReviewRating(5);
    setReviewComment('');
  };

  // ---- Load / error shells (guest only) ----
  if (isGuest && loading) {
    return (
      <div className="qr-menu-root min-h-dvh bg-qr-amber-9-3 pb-16" aria-busy="true" aria-label="Loading menu">
        {/* Header skeleton */}
        <div className="h-44 w-full bg-qr-green-1-3 sm:h-64" />
        <div className="mx-auto max-w-3xl px-4 -mt-8 space-y-4">
          <div className="h-24 rounded-2xl bg-white shadow-sm border border-qr-yellow-9-5" />
          <div className="h-12 rounded-xl bg-white/80 border border-qr-yellow-9-5" />
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex gap-3 rounded-2xl bg-white p-3 border border-qr-yellow-9-5 animate-pulse">
              <div className="h-24 w-24 shrink-0 rounded-xl bg-qr-yellow-9-8" />
              <div className="min-w-0 flex-1 space-y-2 py-1">
                <div className="h-4 w-2/3 rounded bg-qr-yellow-9-8" />
                <div className="h-3 w-1/2 rounded bg-qr-yellow-9-11" />
                <div className="h-8 w-24 rounded-lg bg-qr-yellow-9-11" />
              </div>
            </div>
          ))}
          <p className="pt-1 text-center text-xs text-qr-neutral-5-7">Loading menu…</p>
        </div>
      </div>
    );
  }
  if (isGuest && loadError) {
    return (
      <div className="qr-menu-root min-h-dvh bg-qr-amber-9-3 grid place-items-center p-6">
        <div className="max-w-sm text-center space-y-3">
          <UtensilsCrossed className="w-10 h-10 text-neutral-300 mx-auto" />
          <h1 className="font-bold text-neutral-900">Menu unavailable</h1>
          <p className="text-xs text-neutral-500">{loadError}</p>
          {!online && <p className="text-xs font-semibold text-amber-700">You appear to be offline - reconnect, then retry.</p>}
          <button type="button" onClick={() => setMenuRetry((attempt) => attempt + 1)} className="mt-2 min-h-[48px] rounded-xl bg-emerald-800 px-6 py-3 text-sm font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2">
            Try again
          </button>
        </div>
      </div>
    );
  }

  // ---- Order confirmation ----
  if (placedOrder) {
    return (
      <div className="qr-menu-root min-h-dvh bg-qr-amber-9-3 text-neutral-900">
        <div className="absolute right-3 top-3 z-40 flex items-center gap-2" data-guest-more-menu>
          <button type="button" onClick={() => void openOrderHistory()} aria-label="My orders" className="grid h-11 w-11 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-700 shadow-sm"><ShoppingBag className="h-5 w-5" /></button>
          <button type="button" onClick={() => setShowMoreMenu((o) => !o)} aria-haspopup="menu" aria-expanded={showMoreMenu} aria-label="More options" className="grid h-11 w-11 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-700 shadow-sm"><MoreVertical className="h-5 w-5" /></button>
        </div>
        {showMoreMenu && (
          <>
            <div className="fixed inset-0 z-30 bg-black/30" onClick={() => setShowMoreMenu(false)} aria-hidden="true" />
            <div role="menu" aria-label="Restaurant information" className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl border-t border-neutral-200 bg-white p-3 shadow-xl sm:inset-x-auto sm:bottom-auto sm:right-8 sm:top-20 sm:w-[min(20rem,calc(100vw-4rem))] sm:rounded-xl sm:border">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-[0.12em] text-neutral-500">Menu &amp; info</span>
                <button type="button" onClick={() => setShowMoreMenu(false)} aria-label="Close menu" className="grid h-9 w-9 place-items-center rounded-full border border-neutral-200 bg-white text-neutral-500"><X className="h-4 w-4" /></button>
              </div>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setShowStoryModal(true); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><Info className="h-4 w-4 shrink-0 text-emerald-700" />About Us</button>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setInfoSheet('FAQS'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><HelpCircle className="h-4 w-4 shrink-0 text-emerald-700" />FAQs</button>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setInfoSheet('TERMS'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><Scale className="h-4 w-4 shrink-0 text-emerald-700" />Terms &amp; Conditions</button>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setCurrentScreen('privacy'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><Scale className="h-4 w-4 shrink-0 text-emerald-700" />Privacy Policy</button>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setContactOpen(true); setContactResult(null); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><Mail className="h-4 w-4 shrink-0 text-emerald-700" />Contact restaurant</button>
              <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); void openOrderHistory(); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><ReceiptText className="h-4 w-4 shrink-0 text-emerald-700" />My orders</button>
              {restaurant?.swiggyUrl && <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); window.open(restaurant.swiggyUrl, '_blank', 'noopener,noreferrer'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><ExternalLink className="h-4 w-4 shrink-0 text-emerald-700" />Order on Swiggy</button>}
              {restaurant?.zomatoUrl && <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); window.open(restaurant.zomatoUrl, '_blank', 'noopener,noreferrer'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-neutral-800 transition hover:bg-neutral-100"><ExternalLink className="h-4 w-4 shrink-0 text-emerald-700" />Order on Zomato</button>}
            </div>
          </>
        )}
        <div className="max-w-2xl mx-auto bg-white min-h-dvh sm:border-x sm:border-neutral-200 sm:shadow-sm p-4 pb-12 sm:p-6 space-y-5">
          <div className="pt-8 text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 grid place-items-center mx-auto">
              <CheckCircle2 className="w-8 h-8 text-emerald-700" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Order placed!</h1>
            <p className="text-xs text-neutral-500">
              Your order is with the kitchen. A server will bring it to your table.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-2.5 text-xs font-mono sm:p-5">
            <div className="flex justify-between"><span className="text-neutral-500">Order number</span><span className="font-bold"># {placedOrder.orderNumber}</span></div>
            {customerName.trim() && <div className="flex justify-between"><span className="text-neutral-500">Name</span><span>{customerName.trim()}</span></div>}
            {customerPhone.trim() && <div className="flex justify-between"><span className="text-neutral-500">Phone</span><span>{customerPhone.trim()}</span></div>}
            <p className="text-[10px] text-neutral-400 font-sans leading-relaxed">
              Keep this order number to check the kitchen status later.
            </p>
            <div className="border-t border-neutral-200 pt-2">
              {placedOrder.items.map((item, index) => <div key={`${item.itemName}-${index}`} className="flex justify-between gap-3 py-1 font-sans"><span className="min-w-0 break-words text-neutral-700">{item.quantity} × {item.itemName}</span><span className="shrink-0 tabular-nums">{formatMinorCurrency(item.totalMinor, currency)}</span></div>)}
            </div>
            {placedOrder.couponCode && (
              <div className="flex justify-between text-emerald-800"><span>Coupon</span><span>{placedOrder.couponCode} applied</span></div>
            )}
            <div className="flex justify-between"><span className="text-neutral-500">Subtotal</span><span>{formatMinorCurrency(placedOrder.subtotalMinor, currency)}</span></div>
            {placedOrder.discountMinor > 0 && (
              <div className="flex justify-between text-emerald-800"><span>Discount</span><span>-{formatMinorCurrency(placedOrder.discountMinor, currency)}</span></div>
            )}
            <div className="flex justify-between"><span className="text-neutral-500">{gstLabel}</span><span>{formatMinorCurrency(placedOrder.taxMinor, currency)}</span></div>
            <div className="flex justify-between text-base font-bold border-t border-neutral-200 pt-2"><span>Total</span><span className="text-emerald-800">{formatMinorCurrency(placedOrder.totalMinor, currency)}</span></div>
            <div className={`flex justify-between rounded-lg px-3 py-2 font-sans text-xs ${placedOrder.paymentStatus === 'PENDING_CONFIRMATION' ? 'bg-blue-50' : 'bg-amber-50'}`}><span className={placedOrder.paymentStatus === 'PENDING_CONFIRMATION' ? 'text-blue-900' : 'text-amber-900'}>Payment</span><strong className={placedOrder.paymentStatus === 'PENDING_CONFIRMATION' ? 'text-blue-900' : 'text-amber-900'}>{placedOrder.paymentStatus === 'PAID' ? `Paid${placedOrder.paymentMethod ? ` · ${placedOrder.paymentMethod}` : ''}` : placedOrder.paymentStatus === 'PENDING_CONFIRMATION' ? 'Declared - awaiting counter confirmation' : placedOrder.paymentStatus === 'REFUNDED' ? 'Refunded' : 'Not paid · Pay at counter'}</strong></div>
            <p className="text-[11px] text-neutral-500 pt-1">Follow the live status for preparation and serving updates.</p>
            {restaurant?.taxGstin && (
              <div className="flex justify-between text-[10px] text-neutral-400 pt-1 border-t border-neutral-200 font-sans">
                <span>GSTIN</span>
                <span className="font-mono">{restaurant.taxGstin}</span>
              </div>
            )}
          </div>

          {!reviewMessage?.startsWith('Thanks') && <form onSubmit={(event) => void submitReview(event)} className="rounded-2xl border border-neutral-200 p-4 space-y-3 sm:p-5">
            <div><h2 className="text-sm font-bold text-neutral-900">How was your experience?</h2><p className="mt-1 text-xs text-neutral-500">Share feedback for this restaurant. Reviews are checked before they appear publicly.</p></div>
            <label className="block text-xs font-semibold text-qr-green-3-8">Your name <input required value={reviewName} onChange={(event) => setReviewName(event.target.value)} maxLength={80} autoComplete="name" placeholder="Name shown with your review" className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base outline-none focus:border-qr-neutral-5-3" /></label>
            <div className="flex items-center gap-1" role="group" aria-label="Your rating">
              {[1, 2, 3, 4, 5].map((star) => <button key={star} type="button" onClick={() => setReviewRating(star)} aria-label={`${star} star${star > 1 ? 's' : ''}`} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-neutral-100"><Star className={`h-6 w-6 ${star <= reviewRating ? 'fill-amber-400 text-amber-500' : 'text-neutral-300'}`} /></button>)}
            </div>
            <textarea value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} maxLength={500} placeholder="Optional comment" className="w-full rounded-lg border border-neutral-300 px-3 py-3 text-base outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/25" rows={3} />
            <button disabled={reviewBusy} className="min-h-[48px] rounded-xl bg-emerald-800 px-6 py-3 text-sm font-bold text-white disabled:opacity-50">{reviewBusy ? 'Sending…' : 'Submit review'}</button>
            {reviewMessage && <p role="status" className="text-xs text-neutral-600">{reviewMessage}</p>}
          </form>}
          {reviewMessage?.startsWith('Thanks') && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{reviewMessage}</p>}

          <div className="flex flex-col gap-2">
            <button
              onClick={handleStartNewOrder}
              className="w-full min-h-[52px] py-3.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-sm transition-colors cursor-pointer"
            >
              Order more
            </button>
            <button
              onClick={handleStartNewOrder}
              className="w-full min-h-[48px] py-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-semibold text-xs transition-colors cursor-pointer"
            >
              Back to menu
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="qr-menu-root min-h-screen bg-qr-green-10-4 text-qr-green-1-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
      {/* Offline notice - the menu stays browsable from the last successful fetch */}
      {!online && (
        <div role="status" className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-qr-amber-7 px-4 py-2 text-center text-xs font-semibold text-qr-amber-2">
          <WifiOff className="h-3.5 w-3.5" /> You're offline - showing the last loaded menu. Reconnecting…
        </div>
      )}

      {/* The restaurant's own cover photo leads the menu. */}
      <div className="qr-menu-hero relative z-40 isolate bg-qr-green-2-5 min-h-[280px] sm:min-h-[320px]">
        {!bannerImageFailed && <img src={bannerImage} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" onError={() => setBannerImageFailed(true)} />}
        <div className="qr-menu-hero-shade absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-black/10" />
        <header className="qr-menu-hero-content relative mx-auto flex min-h-[220px] max-w-6xl items-end px-4 pb-6 pt-16 sm:min-h-[330px] sm:px-8 sm:pb-9 sm:pt-20 lg:px-10">
          {/* Back to dashboard (owner preview only) */}
          {!isGuest && (
            <button
              type="button"
              onClick={() => setCurrentScreen('overview')}
              className="absolute left-3 top-3 z-40 inline-flex h-11 items-center gap-1.5 rounded-lg border border-white/45 bg-black/25 px-3 text-sm font-semibold text-white transition-colors hover:bg-black/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:left-8 sm:top-6"
              aria-label="Back to dashboard"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Back to dashboard</span>
            </button>
          )}
          {/* Guest header actions: My orders icon + More menu */}
          <div className="absolute right-3 top-3 z-40 flex items-center gap-2 sm:right-8 sm:top-6 lg:right-10" data-guest-more-menu>
            {isGuest && (
              <button
                type="button"
                onClick={() => void openOrderHistory()}
                aria-label="My orders"
                className="qr-menu-more-trigger grid h-11 w-11 place-items-center rounded-lg border border-white/45 bg-black/25 text-white transition-colors hover:bg-black/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <ReceiptText className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMoreMenu((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={showMoreMenu}
              aria-label="More options"
              className="qr-menu-more-trigger grid h-11 w-11 place-items-center rounded-lg border border-white/45 bg-black/25 text-white transition-colors hover:bg-black/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <MoreVertical className="h-5 w-5" />
            </button>
            {showMoreMenu && (
              <>
                <div
                  className="fixed inset-0 z-30 bg-black/30"
                  onClick={() => setShowMoreMenu(false)}
                  aria-hidden="true"
                />
                <div
                  role="menu"
                  aria-label="Restaurant information"
                  className="qr-menu-more-panel fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border-t border-qr-green-9-5 bg-white p-3 shadow-xl sm:inset-x-auto sm:bottom-auto sm:right-8 sm:top-20 sm:w-[min(20rem,calc(100vw-4rem))] sm:rounded-xl sm:border"
                  style={{ touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' }}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-[0.12em] text-qr-neutral-4-4">Menu &amp; info</span>
                    <button type="button" onClick={() => setShowMoreMenu(false)} aria-label="Close menu" className="grid h-9 w-9 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9">
                      <X className="h-4 w-4" />
                    </button>
                  </div>                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setShowStoryModal(true); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <Info className="h-4 w-4 shrink-0 text-qr-green-4-3" />About Us
                </button>
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setInfoSheet('FAQS'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <HelpCircle className="h-4 w-4 shrink-0 text-qr-green-4-3" />FAQs
                </button>
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setInfoSheet('TERMS'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <Scale className="h-4 w-4 shrink-0 text-qr-green-4-3" />Terms &amp; Conditions
                </button>
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setConnectOpen(true); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <Wifi className="h-4 w-4 shrink-0 text-qr-green-4-3" />Connect restaurant
                </button>
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setContactOpen(true); setContactResult(null); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <Mail className="h-4 w-4 shrink-0 text-qr-green-4-3" />Contact restaurant
                </button>
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); void openOrderHistory(); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <ReceiptText className="h-4 w-4 shrink-0 text-qr-green-4-3" />My orders
                </button>
                {restaurant?.swiggyUrl && (
                  <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); window.open(restaurant.swiggyUrl, '_blank', 'noopener,noreferrer'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                    <ExternalLink className="h-4 w-4 shrink-0 text-qr-green-4-3" />Order on Swiggy
                  </button>
                )}
                {restaurant?.zomatoUrl && (
                  <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); window.open(restaurant.zomatoUrl, '_blank', 'noopener,noreferrer'); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                    <ExternalLink className="h-4 w-4 shrink-0 text-qr-green-4-3" />Order on Zomato
                  </button>
                )}
                <div role="presentation" className="mx-3 my-1 border-t border-qr-green-9-7 pt-2 text-[10px] font-bold uppercase tracking-[0.12em] text-qr-neutral-4-4">Offers &amp; coupons</div>
                {restaurant?.promotions?.map((promotion) => <button key={promotion.code} type="button" role="menuitem" onClick={() => {
                  setShowMoreMenu(false);
                  setCouponInput(promotion.code);
                  setCouponError(null);
                  setPromoNotice(null);
                  if (subtotalMinor > 0) { setCartOpen(true); void validateAndApplyCoupon(promotion.code); }
                  else { setPendingPromoCode(promotion.code); setPromoNotice(`${promotion.code} saved. Add a dish and it will be checked at checkout.`); }
                }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <TicketPercent className="h-4 w-4 shrink-0 text-qr-green-4-3" /><span className="min-w-0 flex-1 truncate">{promotion.percentOff}% off · {promotion.code}</span>
                </button>)}
                <button type="button" role="menuitem" onClick={() => { setShowMoreMenu(false); setCartOpen(true); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2">
                  <TicketPercent className="h-4 w-4 shrink-0 text-qr-green-4-3" />Enter coupon code
                </button>
                {isGuest && qrPublic?.table && <button type="button" role="menuitem" disabled={waiterBusy || waiterCooldown || !tableNumber || !selectedTableQrToken} onClick={() => { setShowMoreMenu(false); void callWaiter(); }} className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-qr-green-2-13 transition hover:bg-qr-green-10-2 disabled:opacity-50">
                  <BellRing className="h-4 w-4 shrink-0 text-qr-green-4-3" />{waiterBusy ? 'Calling…' : waiterCooldown ? 'Request sent' : 'Call staff'}
                </button>}
              </div>
              </>
            )}
          </div>
          <div className="w-full max-w-3xl min-w-0 text-white">
            {restaurant?.logoUrl && <MenuPhoto src={resolveRestaurantImageUrl(restaurant.logoUrl)} alt={`${restaurantName} logo`} className="mb-3 h-11 w-11 rounded-lg border border-white/50 bg-white object-cover sm:mb-4 sm:h-14 sm:w-14" iconClassName="h-5 w-5" />}
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/85 sm:mb-2">Restaurant menu</p>
            <h1 title={restaurant?.name || activeTenant?.name || 'Our Kitchen'} className="max-w-full truncate font-sans text-[clamp(1.1rem,5vw,1.5rem)] font-bold leading-[1.1] tracking-tight sm:text-4xl">{restaurant?.name || activeTenant?.name || 'Our Kitchen'}</h1>
            {restaurant?.tagline && <p className="mt-2 line-clamp-2 max-w-xl text-sm leading-5 text-white/90 sm:mt-3 sm:text-base sm:leading-6">{restaurant.tagline}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/85 sm:mt-4">
              {(restaurant?.address || (!isGuest ? activeTenant?.address : '')) && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0" /><span className="break-words">{restaurant?.address || activeTenant?.address}</span></span>}
              {qrPublic?.table && <span className="font-semibold">Table {qrPublic.table}</span>}
              {(restaurant?.story || activeTenant?.story) && <button type="button" onClick={() => setShowStoryModal(true)} className="inline-flex min-h-[40px] items-center py-1 font-semibold underline underline-offset-4 hover:text-white/75">Our story</button>}
            </div>
          </div>
        </header>
      </div>

      {/* Compact search and category navigation - sticks to top after the hero scrolls away.
          While the "More" sheet is open the controls drop below the hero's stacking context
          (z-30 < hero z-40) so the sheet/backdrop paint OVER the search bar instead of
          sliding behind it. */}
      <div className={`qr-menu-controls sticky top-0 border-b border-qr-green-9-5 bg-qr-green-10-4 px-4 pb-2 pt-2 sm:px-8 lg:px-10 ${showMoreMenu ? 'z-30' : 'z-40'}`}>
        <div className="mx-auto max-w-6xl space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-qr-neutral-5-2" />
              <input aria-label="Search menu dishes" type="search" enterKeyHint="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search dishes" className="min-h-[44px] w-full rounded-lg border border-qr-green-9-2 bg-white py-2.5 pl-10 pr-3 text-sm outline-none transition focus:border-qr-green-4-2 focus:ring-2 focus:ring-qr-green-4-2/15" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setDietaryFilter(dietaryFilter === 'ALL' ? 'VEG' : dietaryFilter === 'VEG' ? 'VEGAN' : dietaryFilter === 'VEGAN' ? 'NON_VEG' : 'ALL')}
                aria-label={`Dietary filter: ${dietaryFilter === 'ALL' ? 'All diets' : dietaryFilter === 'VEG' ? 'Vegetarian' : dietaryFilter === 'VEGAN' ? 'Vegan' : 'Non-vegetarian'}. Tap to change.`}
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg border transition ${dietaryFilter === 'ALL' ? 'border-qr-green-2-3 bg-qr-green-2-3 text-white' : 'border-qr-green-9-2 bg-white text-qr-green-3-7 hover:bg-qr-green-10-2'}`}
              >
                {dietaryFilter === 'ALL' && <UtensilsCrossed className="h-5 w-5" />}
                {dietaryFilter === 'VEG' && <Leaf className="h-5 w-5" />}
                {dietaryFilter === 'VEGAN' && <Sprout className="h-5 w-5" />}
                {dietaryFilter === 'NON_VEG' && <Beef className="h-5 w-5" />}
              </button>
            </div>
          </div>
          <div className="-mx-1 flex gap-5 overflow-x-auto px-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden" style={{ WebkitOverflowScrolling: 'touch' }}>
            <button type="button" aria-pressed={activeCategory === 'ALL'} onClick={() => setActiveCategory('ALL')} className={`min-h-[32px] shrink-0 whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition ${activeCategory === 'ALL' ? 'border-qr-green-3-6 text-qr-green-2-8' : 'border-transparent text-qr-neutral-4-8'}`}>All</button>
            {menuCategories.map((category) => <button key={category.id} type="button" aria-pressed={activeCategory === category.id} onClick={() => setActiveCategory(category.id)} className={`min-h-[32px] shrink-0 whitespace-nowrap border-b-2 px-0.5 text-sm font-semibold transition ${activeCategory === category.id ? 'border-qr-green-3-6 text-qr-green-2-8' : 'border-transparent text-qr-neutral-4-8'}`}>{category.name}</button>)}
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-6xl px-4 sm:px-8 lg:px-10">
        {chefSpecials.length > 0 && (
          /* Chef's Special - horizontal strip of hand-picked dishes (professional card style) */
          <section aria-label="Chef's picks" className="pb-4 pt-2">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-qr-amber-4-2">Kitchen's hand-picked</p>
                <h2 className="mt-1 font-serif text-xl font-medium tracking-tight text-qr-green-1-4">Chef's Special</h2>
              </div>
            </div>
            <div className="mt-3 flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden" style={{ WebkitOverflowScrolling: 'touch' }}>
              {chefSpecials.map((item) => {
                const line = cart.find((entry) => entry.item.id === item.id);
                return (
                  <article key={`special-${item.id}`} className={`shrink-0 w-44 rounded-2xl border bg-white p-3 space-y-2.5 shadow-sm transition ${item.isAvailable ? 'border-qr-yellow-9-2' : 'border-qr-yellow-9-2 opacity-60'}`}>
                    <div className="relative">
                      <MenuPhoto src={resolveRestaurantImageUrl(item.imageUrl)} alt={item.name} className="h-32 w-full rounded-xl object-cover" iconClassName="h-5 w-5" />
                      {(item.isPopular || item.isRecommended) && (
                        <span className="absolute top-2 left-2 rounded-md bg-qr-amber-6 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow-sm">
                          {item.isRecommended ? "Chef's Pick" : 'Popular'}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-start gap-1.5">
                        <span role="img" aria-label={item.dietaryType === 'VEG' ? 'Vegetarian' : 'Non vegetarian'} className={`mt-0.5 h-3 w-3 shrink-0 rounded-sm border p-[1.5px] ${item.dietaryType === 'VEG' ? 'border-qr-green-4' : 'border-qr-red-5-3'}`}>
                          <span className={`block h-full w-full rounded-full ${item.dietaryType === 'VEG' ? 'bg-qr-green-4' : 'bg-qr-red-5-3'}`} />
                        </span>
                        <span className="min-w-0 flex-1 text-sm font-semibold leading-snug text-qr-green-2-9 line-clamp-2" title={item.name}>{item.name}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className={`text-sm font-bold tabular-nums ${item.isAvailable ? 'text-qr-green-2-7' : 'text-qr-neutral-6 line-through'}`}>
                          {formatMinorCurrency(item.priceMinor, currency)}
                        </p>
                      </div>
                    </div>
                    <div className="min-h-[34px]">
                      {!item.isAvailable ? (
                        <span className="text-[11px] font-semibold text-qr-red-5-2">Unavailable</span>
                      ) : item.optionGroups?.length ? (
                        <button type="button" onClick={() => beginItemOptions(item)} className="flex w-full min-h-[34px] items-center justify-center gap-1 rounded-xl bg-qr-green-2-12 px-3 text-xs font-semibold text-white transition active:bg-qr-green-2">
                          <Plus className="h-3.5 w-3.5" /> Add +
                        </button>
                      ) : line ? (
                        <div className="inline-flex w-full items-center justify-between gap-1 border border-qr-green-9 bg-qr-green-10-5 p-1">
                          <button type="button" onClick={() => changeQty(line.key, -1)} aria-label={`Remove one ${item.name}`} className="grid h-8 w-8 place-items-center text-qr-green-2-20 active:bg-white"><Minus className="h-3.5 w-3.5" /></button>
                          <span className="text-xs font-semibold tabular-nums text-qr-green-2-11">{line.quantity}</span>
                          <button type="button" onClick={() => changeQty(line.key, 1)} disabled={line.quantity >= 99} aria-label={`Add one ${item.name}`} className="grid h-8 w-8 place-items-center text-qr-green-2-20 active:bg-white disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => addToCart(item)} className="flex w-full min-h-[34px] items-center justify-center gap-1 rounded-xl bg-qr-green-2-12 px-3 text-xs font-semibold text-white transition active:bg-qr-green-2">
                          <Plus className="h-3.5 w-3.5" /> Add
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {isAnnouncementActive && announcement && (
          <div className="mt-4 flex items-start gap-3 border-l-2 border-qr-green-4-6 bg-white px-4 py-3 text-sm text-qr-green-2-22">
            <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-6" />
            <p className="min-w-0 break-words">{announcement}</p>
          </div>
        )}



        {promoNotice && <p role="status" className="mt-3 border-l-2 border-qr-green-5 bg-white px-3 py-2 text-xs text-qr-green-3-8">{promoNotice}</p>}
        {waiterResult && <p role="status" className="mt-2 border-l-2 border-qr-green-5 bg-white px-3 py-2 text-xs text-qr-green-3-8">{waiterResult}</p>}

        {availableAllergens.length > 0 && <details className="mt-3 border border-qr-green-9-4 bg-white px-3 py-2.5">
          <summary className="min-h-9 cursor-pointer py-2 text-xs font-semibold text-qr-green-3-9">Filter out allergens</summary>
          <p className="mb-2 text-[10px] leading-4 text-qr-red-4">For severe allergies, confirm with staff before ordering.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">{availableAllergens.map((allergen) => { const key = allergen.toLocaleLowerCase(); const checked = excludedAllergens.includes(key); return <label key={key} className="inline-flex min-h-9 items-center gap-2 text-xs text-qr-green-3-14"><input type="checkbox" checked={checked} onChange={(event) => setExcludedAllergens((current) => event.target.checked ? [...current, key] : current.filter((value) => value !== key))}/>{allergen}</label>; })}</div>
        </details>}

        <section aria-label="Browse menu" className="qr-menu-section-title pb-4 pt-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-qr-amber-4-2">From our kitchen</p>
              <h2 className="mt-1 font-serif text-2xl font-medium tracking-tight text-qr-green-1-4 sm:text-4xl">{activeCategory !== 'ALL' ? (menuCategories.find((category) => category.id === activeCategory)?.name || 'The menu') : 'The menu'}</h2>
            </div>
            <span className="text-xs font-medium text-qr-neutral-4-7">{filteredItems.length} {filteredItems.length === 1 ? 'dish' : 'dishes'}</span>
          </div>
        </section>

        {/* Menu items - one column on phones (thumb-reachable Add), two from sm up */}
        <div className="qr-menu-item-list grid grid-cols-1 gap-3 pb-6 lg:grid-cols-2 xl:gap-5">
          {filteredItems.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-qr-green-8-2 bg-white/70 px-6 py-12 text-center text-sm text-qr-neutral-4-9">
              <UtensilsCrossed className="mx-auto h-8 w-8 text-qr-neutral-6-6" />
              <p className="mt-3 font-semibold text-qr-green-2-9">{menuList.length ? 'No dishes match your search' : 'Menu coming soon'}</p>
              <p className="mt-1 text-xs">{menuList.length ? 'Try another name or clear your filters.' : 'The restaurant is preparing its menu. Please ask the team for today\'s options.'}</p>
              {menuList.length > 0 && <button type="button" onClick={() => { setSearchQuery(''); setActiveCategory('ALL'); setDietaryFilter('ALL'); setExcludedAllergens([]); }} className="mt-4 min-h-[44px] rounded-lg border border-qr-green-8 bg-white px-5 py-2.5 text-xs font-semibold text-qr-green-2-15">Clear filters</button>}
            </div>
          ) : filteredItems.map((item) => {
            const line = cart.find((entry) => entry.item.id === item.id);
            return (
              <React.Fragment key={item.id}>
              <article className={`qr-menu-item qr-menu-desktop-item group relative overflow-hidden rounded-2xl border bg-white transition duration-200 ${item.isAvailable ? 'border-qr-yellow-9-2' : 'border-qr-yellow-9-2 opacity-65'}`}>
                <div className="guest-menu-card-layout flex min-h-[132px] gap-3 p-3 max-[380px]:gap-2 max-[380px]:p-2 xl:block xl:p-0">
                  {!item.isAvailable && <span className="absolute top-2 left-2 z-10 rounded-md bg-qr-red-5-2 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-sm">Unavailable</span>}
                  <MenuPhoto src={resolveRestaurantImageUrl(item.imageUrl)} alt={item.name} className="guest-menu-photo h-28 w-28 shrink-0 rounded-lg object-contain max-[380px]:h-20 max-[380px]:w-20 xl:h-44 xl:w-full xl:rounded-none" iconClassName="h-6 w-6" />
                  <div className="guest-menu-card-content flex min-w-0 flex-1 flex-col justify-between gap-2 py-0.5 xl:p-5">
                    <div>
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <span role="img" aria-label={item.dietaryType === 'VEG' ? 'Vegetarian' : 'Non vegetarian'} className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded-sm border p-[2px] ${item.dietaryType === 'VEG' ? 'border-qr-green-4' : 'border-qr-red-5-3'}`}><span className={`block h-full w-full rounded-full ${item.dietaryType === 'VEG' ? 'bg-qr-green-4' : 'bg-qr-red-5-3'}`} /></span>
                          <button type="button" title={item.name} aria-label={`Show full dish name: ${item.name}`} onClick={() => setExpandedDishName(item.name)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm font-semibold leading-snug text-qr-green-2-4 sm:text-base"><span className="min-w-0 flex-1 truncate whitespace-nowrap">{item.name}</span><Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-qr-neutral-5-10" /></button>
                        </div>
                        <span className={`shrink-0 text-sm font-semibold tabular-nums ${item.isAvailable ? 'text-qr-green-2-7' : 'text-qr-neutral-6 line-through'}`}>{formatMinorCurrency(item.priceMinor, currency)}</span>
                      </div>
                      {item.description && <p className="mt-1 line-clamp-2 text-xs leading-5 text-qr-neutral-4-10">{item.description}</p>}
                      {item.portionSize && <p className="mt-1 text-[11px] font-medium text-qr-neutral-3-3">Portion: {item.portionSize}</p>}
                      {(item.isPopular || item.isRecommended) && <div className="mt-1 flex flex-wrap gap-2 text-[10px] font-semibold text-qr-green-3-12">{item.isPopular && <span>Popular</span>}{item.isRecommended && <span>Chef’s pick</span>}</div>}
                      {!!item.tags?.length && <div className="mt-2 flex flex-wrap gap-1.5">{item.tags.map((tag, index) => <span key={`${tag}-${index}`} className="border border-qr-green-9-6 bg-qr-green-10-6 px-2 py-1 text-[10px] font-medium text-qr-neutral-4">{tag}</span>)}</div>}
                      {!!item.ingredients?.length && <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-qr-neutral-4-10"><strong className="font-semibold text-qr-green-3-13">Ingredients:</strong> {item.ingredients.join(', ')}</p>}
                      {!!item.allergens?.length && <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-qr-red-4-3"><strong className="font-semibold">Contains:</strong> {item.allergens.join(', ')}</p>}
                      {!!item.optionGroups?.length && <p className="mt-1 text-[10px] text-qr-neutral-4-5">Options available at checkout</p>}
                    </div>
                    {/* Add / stepper row - 44px+ targets, always visible without hover. Single line only: no wrapping. */}
                    <div className="flex items-center justify-between gap-2">
                      {!item.isAvailable ? (
                  <span className="text-[11px] font-semibold text-qr-red-5-2">Currently unavailable</span>
                ) : item.optionGroups?.length ? <button type="button" onClick={() => beginItemOptions(item)} className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-qr-green-2-12 px-4 text-xs font-semibold text-white"><Plus className="h-4 w-4"/>{line ? 'Add' : 'Add +'}</button> : line ? (
                        <div className="inline-flex items-center gap-1 border border-qr-green-9 bg-qr-green-10-5 p-1">
                          <button type="button" onClick={() => changeQty(line.key, -1)} aria-label={`Remove one ${item.name}`} className="grid h-11 w-11 place-items-center text-qr-green-2-20 active:bg-white"><Minus className="h-4 w-4" /></button>
                          <span className="min-w-5 text-center text-sm font-semibold tabular-nums text-qr-green-2-11">{line.quantity}</span>
                          <button type="button" onClick={() => changeQty(line.key, 1)} disabled={line.quantity >= 99} aria-label={`Add one ${item.name}`} className="grid h-11 w-11 place-items-center text-qr-green-2-20 active:bg-white disabled:opacity-40"><Plus className="h-4 w-4" /></button>
                        </div>
                      ) : <span className="text-[10px] text-qr-neutral-4-11">Made to order</span>}
                      {item.isAvailable && !item.optionGroups?.length && !line && <button type="button" onClick={() => addToCart(item)} className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg bg-qr-green-2-12 px-3 sm:px-5 text-xs font-semibold text-white transition active:bg-qr-green-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-qr-green-4-5"><Plus className="h-4 w-4" />Add</button>}
                    </div>
                  </div>
                </div>
              </article>
              <article className={`qr-menu-mobile-item relative${item.isAvailable ? '' : ' is-unavailable'}`}>
                {!item.isAvailable && <span className="absolute top-2 right-0 z-10 rounded-md bg-qr-red-5-2 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Unavailable</span>}
                <div className="qr-mobile-item-main">
                  <div className="qr-mobile-item-copy">
                    <div className="qr-mobile-item-heading">
                      <span role="img" aria-label={item.dietaryType === 'VEG' ? 'Vegetarian' : 'Non vegetarian'} className={`guest-diet-mark ${item.dietaryType === 'VEG' ? 'is-veg' : 'is-non-veg'}`}><span /></span>
                      <button type="button" title={item.name} aria-label={`Show full dish name: ${item.name}`} onClick={() => setExpandedDishName(item.name)}>{item.name}</button>
                    </div>
                    <p className={`qr-mobile-item-price ${item.isAvailable ? '' : 'is-unavailable'}`}>{formatMinorCurrency(item.priceMinor, currency)}</p>
                    {item.description && <p className="qr-mobile-item-description">{item.description}</p>}
                    {item.portionSize && <p className="qr-mobile-item-portion">{item.portionSize}</p>}
                    {(item.isPopular || item.isRecommended) && <p className="qr-mobile-item-badge">{item.isPopular ? 'Popular' : ''}{item.isPopular && item.isRecommended ? ' · ' : ''}{item.isRecommended ? 'Chef’s Special' : ''}</p>}
                    {!!item.ingredients?.length && <p className="qr-mobile-item-detail"><strong>Ingredients:</strong> {item.ingredients.join(', ')}</p>}
                    {!!item.allergens?.length && <p className="qr-mobile-item-allergens"><strong>Contains:</strong> {item.allergens.join(', ')}</p>}
                  </div>
                  <div className="qr-mobile-item-side">
                    <MenuPhoto src={resolveRestaurantImageUrl(item.imageUrl)} alt={item.name} className="guest-menu-photo qr-mobile-item-photo" iconClassName="h-5 w-5" />
                    <div className="qr-mobile-item-actions">
                      {!item.isAvailable ? <span className="qr-mobile-unavailable">Unavailable</span> : item.optionGroups?.length ? <button type="button" onClick={() => beginItemOptions(item)} className="qr-mobile-add-action">{line ? 'Add' : 'Add +'}</button> : line ? (
                        <div className="qr-mobile-quantity" aria-label={`${line.quantity} ${item.name} in your order`}>
                          <button type="button" onClick={() => changeQty(line.key, -1)} aria-label={`Remove one ${item.name}`}><Minus className="h-4 w-4" /></button>
                          <span>{line.quantity}</span>
                          <button type="button" onClick={() => changeQty(line.key, 1)} disabled={line.quantity >= 99} aria-label={`Add one ${item.name}`}><Plus className="h-4 w-4" /></button>
                        </div>
                      ) : <button type="button" onClick={() => addToCart(item)} className="qr-mobile-add-action"><Plus className="h-4 w-4" />Add</button>}
                    </div>
                  </div>
                </div>
              </article>
              </React.Fragment>
            );
          })}
        </div>

        {isGuest && publicReviews.length > 0 && <section className="mb-6 rounded-2xl border border-qr-yellow-9-2 bg-white p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-serif text-xl text-qr-green-2-9">A few kind words</h2><p className="mt-1 text-xs text-qr-neutral-4-4">Reviews from recent guests</p></div><div className="inline-flex items-center gap-1.5 rounded-lg bg-qr-amber-9-4 px-3 py-2 text-sm font-semibold text-qr-amber-2-2"><Star className="h-4 w-4 fill-qr-amber-6 text-qr-amber-6" />{averageRating.toFixed(1)}<span className="text-xs font-normal text-qr-amber-4">({publicReviews.length})</span></div></div>
          <div className="mt-4 overflow-hidden">
            <style>{`@keyframes qrReviewMarquee { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } } .qr-review-track { display: flex; gap: 0.75rem; animation: qrReviewMarquee 30s linear infinite; width: max-content; } .qr-review-track:hover { animation-play-state: paused; }`}</style>
            <div className="qr-review-track">
              {[...publicReviews, ...publicReviews].map((review, index) => (
                <article key={`${review.createdAt}-${index}`} aria-hidden={index >= publicReviews.length ? 'true' : undefined} className="w-72 shrink-0 rounded-xl bg-qr-yellow-10-2 p-4">
                  <div className="flex gap-0.5" aria-label={`${review.rating} out of 5 stars`}>{[1, 2, 3, 4, 5].map((star) => <Star key={star} className={`h-3.5 w-3.5 ${star <= review.rating ? 'fill-qr-amber-6 text-qr-amber-6' : 'text-qr-amber-8-3'}`} />)}</div>
                  {review.comment && <p className="mt-2 break-words text-xs leading-5 text-qr-neutral-3-2 line-clamp-4">{review.comment}</p>}
                  <p className="mt-3 text-xs font-semibold text-qr-green-2-9">{review.customerName || 'Guest'}</p>
                  <p className="text-[10px] text-qr-neutral-6-4">{new Date(review.createdAt).toLocaleDateString()}</p>
                </article>
              ))}
            </div>
          </div>
        </section>}



        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-qr-amber-8-4 py-5 text-xs text-qr-neutral-4-4">
          <span>{restaurant?.name || activeTenant?.name} · Hospitality with care</span>
          <div className="-my-2 flex flex-wrap items-center gap-x-4 gap-y-0">{restaurant?.story && <button type="button" onClick={() => setShowStoryModal(true)} className="inline-flex min-h-[44px] items-center gap-1.5 py-2 hover:text-qr-green-2-12">About us</button>}</div>
        </footer>
      </main>

      {/* Persistent bottom dock (safe-area aware): cart CTA + My orders */}
      {cartCount > 0 && (
        <div className="qr-menu-cart-dock fixed inset-x-0 bottom-0 z-40 border-t border-qr-yellow-9-4 bg-qr-amber-9-3 px-3 pb-[calc(0.65rem+env(safe-area-inset-bottom))] pt-2.5 sm:px-5 animate-slide-up">
          <div className="mx-auto flex max-w-3xl items-center gap-2.5">
            <button type="button" onClick={() => setCartOpen(true)} className="flex min-h-[56px] min-w-0 flex-1 items-center justify-between rounded-xl bg-qr-green-2-3 px-4 text-white transition active:bg-qr-green-1-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-qr-amber-6-2 max-[380px]:px-2.5">
              <span className="flex min-w-0 items-center gap-3 max-[380px]:gap-1"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 max-[380px]:hidden"><ShoppingBag className="h-4 w-4" /></span><span className="min-w-0 text-left"><span className="block truncate text-sm font-semibold">Your order</span><span className="mt-0.5 block truncate text-[11px] text-white/70">{cartCount} item{cartCount === 1 ? '' : 's'}</span></span></span>
              <span className="ml-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-sm font-bold tabular-nums max-[380px]:text-xs">{formatMinorCurrency(totalMinor, currency)}<ChevronRight className="h-4 w-4 shrink-0" /></span>
            </button>
          </div>
        </div>
      )}

      {/* Order history sheet */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="My past orders" onClick={() => setHistoryOpen(false)}>
          <div onClick={(event) => event.stopPropagation()} className="cart-sheet-enter max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[26px] bg-qr-yellow-10-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-[26px] sm:p-6">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-qr-amber-8-2 sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">This device</p>
                <h3 className="mt-0.5 font-serif text-2xl text-qr-green-2-2">Your past orders</h3>
                <p className="mt-1 text-xs text-qr-neutral-4-4">Placed from this phone or browser - no login needed, and only you can see them.</p>
              </div>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close my orders" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-4 space-y-3">
              {historyLoading && <p className="py-8 text-center text-sm text-qr-neutral-4-4">Loading your orders…</p>}
              {!historyLoading && historyError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{historyError}</p>}
              {!historyLoading && !historyError && historyOrders.length === 0 && (
                <p className="rounded-xl border border-qr-yellow-9-7 bg-white p-5 text-center text-sm text-qr-neutral-4-4">No orders from this device yet. Place an order and it appears here automatically.</p>
              )}
              {!historyLoading && !historyError && historyOrders.map((row) => (
                <article key={row.orderNumber} className="rounded-xl border border-qr-yellow-9-7 bg-white p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-bold text-qr-green-2-2">#{row.orderNumber}</p>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${row.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-800' : row.status === 'CANCELLED' ? 'bg-neutral-100 text-neutral-500' : 'bg-amber-50 text-amber-800'}`}>{row.status}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-qr-neutral-6-4">{new Date(row.createdAt).toLocaleString()}</p>
                  <div className="mt-2 space-y-1 border-t border-qr-yellow-9-9 pt-2">
                    {row.items.map((it, i) => <p key={`${row.orderNumber}-${i}`} className="break-words text-xs text-qr-neutral-3-2">{it.quantity} × {it.itemName}</p>)}
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-qr-yellow-9-9 pt-2 text-xs">
                    <span className={`font-semibold ${row.paymentStatus === 'PAID' ? 'text-emerald-700' : row.paymentStatus === 'PENDING_CONFIRMATION' ? 'text-blue-800' : 'text-amber-700'}`}>{row.paymentStatus === 'PAID' ? `Paid${row.paymentMethod ? ` · ${row.paymentMethod}` : ''}` : row.paymentStatus === 'PENDING_CONFIRMATION' ? 'Payment declared' : 'Pay at counter'}</span>
                    <span className="text-sm font-bold text-qr-green-2-2">{formatMinorCurrency(row.totalMinor, row.currency || currency)}</span>
                  </div>
                  <button type="button" onClick={() => setOrderDetailNumber(row.orderNumber)} className="mt-3 min-h-[44px] w-full rounded-lg border border-qr-green-8 bg-white px-5 py-2.5 text-xs font-semibold text-qr-green-2-15">View details</button>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Order detail + live status timeline (opened from My orders) */}
      {orderDetail && (
        <div className="fixed inset-0 z-[55] flex items-end justify-center bg-black/45 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`Order ${orderDetail.orderNumber} details`} onClick={() => setOrderDetailNumber(null)}>
          <div onClick={(event) => event.stopPropagation()} className="cart-sheet-enter max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[26px] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-[26px] sm:p-6">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-qr-amber-8-2 sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">Order details</p>
                <h3 className="mt-0.5 font-serif text-2xl text-qr-green-2-2">#{orderDetail.orderNumber}</h3>
                <p className="mt-1 text-xs text-qr-neutral-4-4">{new Date(orderDetail.createdAt).toLocaleString()}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => void openOrderHistory()} aria-label="Refresh status" className="grid h-11 w-11 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><RefreshCw className={`h-4 w-4 ${historyLoading ? 'animate-spin' : ''}`} /></button>
                <button type="button" onClick={() => setOrderDetailNumber(null)} aria-label="Close order details" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
              </div>
            </div>

            {orderDetail.status === 'CANCELLED' ? (
              <p role="status" className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-600">This order was cancelled. Please place a new order if you still want these dishes.</p>
            ) : (
              (() => {
                const kds = orderDetail.items.map((it) => it.kdsStatus || 'QUEUED');
                const anyPreparing = kds.some((k) => k === 'PREPARING');
                const allReady = kds.length > 0 && kds.every((k) => k === 'READY');
                const stage = orderDetail.status === 'COMPLETED' || allReady ? 2 : anyPreparing || orderDetail.status === 'PREPARING' || orderDetail.status === 'READY' ? 1 : 0;
                const steps = [
                  { title: 'Order received', desc: `Kitchen has your order #${orderDetail.orderNumber}` },
                  { title: 'Being prepared', desc: 'Your dishes are in the kitchen' },
                  { title: 'Served at table', desc: `Waiter will bring it to your table` },
                ];
                return (
                  <div className="mt-4 rounded-xl border border-qr-yellow-9-7 bg-qr-yellow-10-3 p-4">
                    {steps.map((step, i) => {
                      const done = i < stage || stage === 2;
                      return (
                        <div key={step.title} className="flex items-start gap-3 py-2">
                          <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-bold ${done ? 'border-emerald-600 bg-emerald-600 text-white' : i === stage ? 'border-amber-500 bg-amber-50 text-amber-600' : 'border-neutral-300 bg-white text-neutral-400'}`}>{done ? '✓' : i + 1}</span>
                          <div className="min-w-0">
                            <p className={`text-sm font-semibold ${done ? 'text-emerald-800' : i === stage ? 'text-amber-800' : 'text-neutral-500'}`}>{step.title}{i === stage && stage < 2 ? ' · in progress' : i === 2 && stage === 2 ? ' · done' : ''}</p>
                            <p className="text-xs text-neutral-500">{step.desc}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()
            )}

            <div className="mt-4 rounded-xl border border-qr-yellow-9-7 bg-white p-4">
              <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Items</h4>
              <div className="mt-2 space-y-1.5">
                {orderDetail.items.map((it, i) => (
                  <div key={`${orderDetail.orderNumber}-${i}`} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words font-medium text-qr-green-2-9">{it.quantity} × {it.itemName}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${it.kdsStatus === 'READY' ? 'bg-emerald-50 text-emerald-800' : it.kdsStatus === 'PREPARING' ? 'bg-amber-50 text-amber-800' : 'bg-neutral-100 text-neutral-500'}`}>{it.kdsStatus === 'READY' ? 'Ready' : it.kdsStatus === 'PREPARING' ? 'Preparing' : 'Queued'}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 space-y-1 border-t border-qr-yellow-9-9 pt-3 text-sm">
                <div className="flex justify-between text-qr-neutral-5"><span>Subtotal</span><span className="tabular-nums">{formatMinorCurrency(orderDetail.subtotalMinor, orderDetail.currency || currency)}</span></div>
                {orderDetail.discountMinor > 0 && <div className="flex justify-between text-emerald-700"><span>Coupon discount</span><span className="tabular-nums">−{formatMinorCurrency(orderDetail.discountMinor, orderDetail.currency || currency)}</span></div>}
                <div className="flex justify-between text-qr-neutral-5"><span>{gstLabel}</span><span className="tabular-nums">{formatMinorCurrency(orderDetail.taxMinor, orderDetail.currency || currency)}</span></div>
                <div className="flex justify-between border-t border-qr-yellow-9-9 pt-2 text-base font-bold text-qr-green-2-6"><span>Total</span><span className="tabular-nums">{formatMinorCurrency(orderDetail.totalMinor, orderDetail.currency || currency)}</span></div>
              </div>
              <p className={`mt-3 text-xs font-semibold ${orderDetail.paymentStatus === 'PAID' ? 'text-emerald-700' : orderDetail.paymentStatus === 'PENDING_CONFIRMATION' ? 'text-blue-800' : 'text-amber-700'}`}>
                {orderDetail.paymentStatus === 'PAID' ? `Paid${orderDetail.paymentMethod ? ` · ${orderDetail.paymentMethod}` : ''}` : orderDetail.paymentStatus === 'PENDING_CONFIRMATION' ? 'Payment declared - awaiting counter confirmation' : 'Not paid · Pay at counter'}
              </p>
            </div>
          </div>
        </div>
      )}

      {connectOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Connect with the restaurant" onClick={() => setConnectOpen(false)}>
          <div onClick={(event) => event.stopPropagation()} className="cart-sheet-enter max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[26px] bg-qr-yellow-10-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-[26px] sm:p-6">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-qr-amber-8-2 sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">Connect</p>
                <h3 className="mt-0.5 font-serif text-2xl text-qr-green-2-2">{restaurant?.name || activeTenant?.name || 'Our Kitchen'}</h3>
                <p className="mt-1 text-xs text-qr-neutral-4-4">Restaurant details and quick links</p>
              </div>
              <button type="button" onClick={() => setConnectOpen(false)} aria-label="Close connect sheet" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-4 space-y-3">
              {(restaurant?.address || activeTenant?.address) && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-3" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Address</p>
                    <p className="mt-0.5 break-words text-sm text-qr-green-2-9">{restaurant?.address || activeTenant?.address}</p>
                    {restaurant?.googleMapsUrl && <a href={restaurant.googleMapsUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-qr-green-3-5 underline underline-offset-2">Open in Google Maps <ExternalLink className="h-3 w-3" /></a>}
                  </div>
                </div>
              )}
              {(restaurant?.contactEmail || restaurant?.phone || activeTenant?.phone) && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-3" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Contact</p>
                    {(restaurant?.phone || activeTenant?.phone) && <p className="mt-0.5 text-sm text-qr-green-2-9">{restaurant?.phone || activeTenant?.phone}</p>}
                    {restaurant?.contactEmail && <p className="mt-0.5 break-all text-sm text-qr-green-2-9">{restaurant.contactEmail}</p>}
                  </div>
                </div>
              )}
              {restaurant?.instagram && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <Instagram className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-3" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Instagram</p>
                    <a href={restaurant.instagramUrl || restaurant.instagram} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold text-qr-green-3-5 underline underline-offset-2 break-all">
                      {restaurant.instagram} <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}
              {restaurant?.googleReviewUrl && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <Star className="mt-0.5 h-4 w-4 shrink-0 text-qr-amber-6" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Google review</p>
                    <a href={restaurant.googleReviewUrl} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold text-qr-green-3-5 underline underline-offset-2">
                      Leave a review on Google <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}
              {restaurant?.wifiSsid && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <Wifi className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-3" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Wi-Fi</p>
                    <p className="mt-0.5 text-sm font-semibold text-qr-green-2-9">Network: {restaurant.wifiSsid}</p>
                    {restaurant.wifiPassword && <p className="text-sm text-qr-neutral-5-8">Password: {restaurant.wifiPassword}</p>}
                    {!restaurant.wifiPassword && <p className="text-[11px] text-qr-neutral-4-4">No password required.</p>}
                  </div>
                </div>
              )}
              {restaurant?.openingHours && (
                <div className="flex items-start gap-3 rounded-xl border border-qr-yellow-9-7 bg-white p-3.5">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-qr-green-4-3" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-qr-neutral-4-4">Opening hours</p>
                    <p className="mt-0.5 text-sm text-qr-green-2-9">{restaurant.openingHours}</p>
                  </div>
                </div>
              )}
              {!restaurant?.address && !restaurant?.phone && !activeTenant?.phone && !restaurant?.instagram && !restaurant?.googleReviewUrl && !restaurant?.wifiSsid && !restaurant?.openingHours && (
                <p className="rounded-xl border border-dashed border-qr-yellow-9-7 bg-white p-5 text-center text-sm text-qr-neutral-4-4">No restaurant details configured yet. The owner can add them from the dashboard.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {cartOpen && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-qr-green-1/60 sm:items-center sm:p-5" onClick={() => setCartOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="guest-cart-title" onClick={(event) => event.stopPropagation()} className="cart-sheet-enter flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[26px] bg-qr-yellow-10-3 shadow-xl sm:rounded-[26px]">
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-qr-amber-8-2 sm:hidden" />
            <div className="flex shrink-0 items-center justify-between border-b border-qr-yellow-9-6 bg-qr-yellow-10-3 px-5 py-3.5 sm:px-7">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">Review</p><h3 id="guest-cart-title" className="mt-0.5 font-serif text-2xl text-qr-green-2-2">Your order</h3></div>
              <button type="button" onClick={() => setCartOpen(false)} aria-label="Close cart" className="grid h-11 w-11 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
              <p className="text-xs text-qr-neutral-5-6">{restaurant?.name || activeTenant?.name}</p>
              {cart.length === 0 && <p className="rounded-xl border border-dashed border-qr-yellow-8 bg-white p-5 text-center text-sm text-qr-neutral-4-4">Your order is empty - add dishes from the menu.</p>}
              {cart.map((line) => (
                <div key={line.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-qr-yellow-9-6 pb-4">
                  <MenuPhoto src={resolveRestaurantImageUrl(line.item.imageUrl)} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" iconClassName="h-5 w-5" />
                  <div className="min-w-[7rem] flex-1"><p className="truncate text-sm font-semibold text-qr-green-2-9">{line.item.name}</p>{line.options.map((option) => <p key={option.groupName} className="mt-0.5 text-[10px] text-qr-neutral-4-8">{option.groupName}: {option.choiceName}</p>)}<p className="mt-1 text-xs text-qr-neutral-4-4">{formatMinorCurrency(linePriceMinor(line), currency)} each</p></div>
                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    <div className="inline-flex items-center gap-1 border border-qr-yellow-9 bg-white p-1"><button type="button" onClick={() => changeQty(line.key, -1)} aria-label={`Remove one ${line.item.name}`} className="grid h-10 w-10 place-items-center text-qr-green-2-18 active:bg-qr-amber-9-2"><Minus className="h-3.5 w-3.5" /></button><span className="min-w-4 text-center text-xs font-semibold tabular-nums">{line.quantity}</span><button type="button" onClick={() => changeQty(line.key, 1)} aria-label={`Add one ${line.item.name}`} className="grid h-10 w-10 place-items-center text-qr-green-2-18 active:bg-qr-amber-9-2"><Plus className="h-3.5 w-3.5" /></button></div>
                    <span className="w-20 text-right text-xs font-semibold tabular-nums text-qr-green-2-10">{formatMinorCurrency(linePriceMinor(line) * line.quantity, currency)}</span>
                    <button type="button" onClick={() => removeLine(line.key)} className="grid h-10 w-10 place-items-center text-qr-red-5 active:text-qr-red-3" aria-label={`Remove ${line.item.name}`}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}

              <div className="space-y-2">
                <label htmlFor="guest-order-notes" className="text-xs font-semibold text-qr-green-3-8">Notes for the kitchen <span className="font-normal text-qr-neutral-6-3">(optional)</span></label>
                <textarea id="guest-order-notes" value={orderNotes} onChange={(e) => setOrderNotes(e.target.value.slice(0, 500))} maxLength={500} rows={2} placeholder="Allergies or preparation requests" className="w-full resize-y rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base outline-none focus:border-qr-neutral-5-3 focus:ring-2 focus:ring-qr-neutral-5-3/15" />
                <p className="text-right text-[10px] text-qr-neutral-6-5">{orderNotes.length}/500</p>
              </div>

              {appliedCoupon ? <div className="flex items-center justify-between rounded-xl border border-qr-green-9 bg-qr-green-10 p-3"><span className="inline-flex items-center gap-2 text-xs font-semibold text-qr-green-3-2"><TicketPercent className="h-4 w-4" />{appliedCoupon.code} · {appliedCoupon.percentOff}% off</span><button type="button" onClick={clearCoupon} className="min-h-[40px] text-xs font-semibold text-qr-green-3-5 underline underline-offset-2">Remove</button></div> : <div className="flex gap-2"><input type="text" inputMode="text" autoCapitalize="characters" value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="Add a coupon code" className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base uppercase outline-none focus:border-qr-neutral-5-3" /><button type="button" onClick={applyCoupon} disabled={couponBusy || !couponInput.trim()} className="min-h-[48px] rounded-xl border border-qr-green-8-3 bg-white px-5 text-xs font-semibold text-qr-green-3-3 disabled:opacity-45">{couponBusy ? 'Checking…' : 'Apply'}</button></div>}
              {couponError && <p role="alert" className="text-xs text-qr-red-4-5">{couponError}</p>}

              <section className="rounded-2xl border border-qr-yellow-9 bg-white p-4">
                <div className="flex items-center justify-between gap-3"><div><h4 className="text-sm font-semibold text-qr-green-2-14">Where should we serve?</h4><p className="mt-0.5 text-[11px] text-qr-neutral-5-8">Your table stays with this order.</p></div><ShoppingBag className="h-4 w-4 text-qr-amber-4-2" /></div>
                {qrPublic?.table ? <div className="mt-3 rounded-xl bg-qr-yellow-9-12 px-3.5 py-3 text-sm font-semibold text-qr-green-2-17">Table {tableNumber || qrPublic.table}</div> : tableList.length > 0 ? <div className="mt-3 flex flex-wrap gap-2">{tableList.map((table) => <button key={table.tableNumber} type="button" onClick={() => { setTableNumber(table.tableNumber); setTableTouched(true); }} aria-pressed={tableNumber === table.tableNumber} className={`min-h-[44px] min-w-12 rounded-xl border px-4 text-sm font-semibold transition ${tableNumber === table.tableNumber ? 'border-qr-green-2-16 bg-qr-green-2-16 text-white' : 'border-qr-yellow-9 bg-white text-qr-green-3-11'}`}>{table.tableNumber}</button>)}</div> : <input type="text" value={tableNumber} onChange={(e) => { setTableNumber(e.target.value); setTableTouched(true); }} placeholder="Enter table number" aria-label="Table number" className="mt-3 min-h-[48px] w-full rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base outline-none focus:border-qr-neutral-5-3" />}
              </section>

              <section className="flex flex-col gap-3 rounded-2xl border border-qr-yellow-9 bg-white p-4">
                <label className="text-xs font-semibold text-qr-green-3-15">Your name <span className="font-normal text-qr-neutral-4-11">(optional)</span><input value={customerName} onChange={(event) => setCustomerName(event.target.value)} maxLength={100} autoComplete="name" placeholder="Name for the order" className="mt-1.5 block min-h-[48px] w-full rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base outline-none focus:border-qr-neutral-5-3" /></label>
                <label className="text-xs font-semibold text-qr-green-3-15">Phone number <span className="font-normal text-qr-neutral-4-11">(optional)</span><input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={24} autoComplete="tel" inputMode="tel" placeholder="For staff order follow-up" className="mt-1.5 block min-h-[48px] w-full rounded-xl border border-qr-yellow-9 bg-white px-3.5 py-3 text-base outline-none focus:border-qr-neutral-5-3" /></label>
                <p className="text-[10px] leading-4 text-qr-neutral-4-11 sm:col-span-2">Name and phone are optional and are attached to this order only to help restaurant staff serve or follow up with you. Payment is unpaid until staff confirms it.</p>
              </section>

              <div className="space-y-2 border-t border-qr-amber-9 pt-4 text-sm">
                <div className="flex justify-between text-qr-neutral-5"><span>Subtotal</span><span className="tabular-nums">{formatMinorCurrency(subtotalMinor, currency)}</span></div>
                {discountMinor > 0 && <div className="flex justify-between text-qr-green-3-10"><span>Coupon discount</span><span className="tabular-nums">−{formatMinorCurrency(discountMinor, currency)}</span></div>}
                <div className="flex justify-between text-qr-neutral-5"><span>{gstLabel}</span><span className="tabular-nums">{formatMinorCurrency(taxMinor, currency)}</span></div>
                <div className="flex justify-between border-t border-qr-amber-9 pt-3 text-base font-semibold text-qr-green-2-6"><span>Total</span><span className="tabular-nums">{formatMinorCurrency(totalMinor, currency)}</span></div>
              </div>

              {submitError && <div role="alert" className="rounded-xl border border-qr-red-8 bg-qr-red-10 p-3 text-xs text-qr-red-4-2">{submitError}</div>}
              {!tableNumber.trim() && <p className="text-center text-xs text-qr-amber-4-3">Choose your table to continue.</p>}
              {tableNumber.trim() && !selectedTableQrToken && <p className="text-center text-xs text-qr-amber-4-3">To place an order, scan the table’s ordering QR.</p>}
            </div>

            {/* Sticky footer CTA - total is always visible while scrolling */}
            <div className="shrink-0 border-t border-qr-amber-9 bg-qr-yellow-10-3 px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-7">
              <button type="button" onClick={handlePlaceOrder} disabled={!canSubmit} className="flex min-h-[56px] w-full items-center justify-between rounded-xl bg-qr-green-2-12 px-5 text-sm font-semibold text-white transition active:bg-qr-green-2 disabled:cursor-not-allowed disabled:opacity-45">
                <span className="inline-flex items-center gap-2">{submitting && <Loader2 className="h-4 w-4 animate-spin" />}{submitting ? 'Sending to the kitchen…' : 'Place order'}</span><span className="inline-flex items-center gap-1.5 tabular-nums">{formatMinorCurrency(totalMinor, currency)}<ChevronRight className="h-4 w-4" /></span>
              </button>
            </div>
          </div>
        </div>
      )}

      {customizingItem && <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="item-options-title" onClick={() => setCustomizingItem(null)}>
        <div onClick={(event) => event.stopPropagation()} className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:p-6">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-qr-neutral-5-4">Customize dish</p><h2 id="item-options-title" className="mt-1 text-xl font-semibold text-qr-green-2-4">{customizingItem.name}</h2><p className="mt-1 text-xs text-qr-neutral-5-5"><span className="font-semibold text-qr-green-2-7 tabular-nums">{formatMinorCurrency(customizingPrice, currency)}</span>{customizingSelections.length > 0 ? ` · ${customizingSelections.map((s) => s.choiceName).join(', ')}` : ` · Base price ${formatMinorCurrency(customizingItem.priceMinor, currency)}`}</p></div><button type="button" onClick={() => setCustomizingItem(null)} aria-label="Close options" className="grid h-11 w-11 place-items-center border border-qr-green-9-5"><X className="h-4 w-4"/></button></div>
          <div className="mt-5 space-y-4">{(customizingItem.optionGroups || []).map((group) => <fieldset key={group.name}><legend className="text-sm font-semibold text-qr-green-2-21">{group.name} {group.required && <span className="text-[10px] font-normal text-qr-red-4">Required</span>}</legend><div className="mt-2 divide-y divide-qr-green-9-8 border border-qr-green-9-5">{(!group.required ? [{ name: 'No preference', priceMinor: 0 }, ...group.choices] : group.choices).map((choice) => <label key={choice.name} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 text-sm"><span className="flex items-center gap-2"><input type="radio" name={`option-${customizingItem.id}-${group.name}`} checked={selectedOptions[group.name] === (choice.name === 'No preference' ? '' : choice.name)} onChange={() => setSelectedOptions((current) => ({ ...current, [group.name]: choice.name === 'No preference' ? '' : choice.name }))} />{choice.name}</span><span className="text-xs tabular-nums text-qr-neutral-4-6">{choice.priceMinor ? `+${formatMinorCurrency(choice.priceMinor, currency)}` : 'Included'}</span></label>)}</div></fieldset>)}</div>
          <div className="mt-5 flex items-center justify-between gap-3 border-t border-qr-green-9-8 pt-4"><p className="text-sm font-semibold text-qr-green-2-19">Price {formatMinorCurrency(customizingPrice, currency)}</p><button type="button" onClick={addConfiguredItem} disabled={(customizingItem.optionGroups || []).some((group) => group.required && !selectedOptions[group.name])} className="min-h-12 bg-qr-green-2-12 px-5 text-sm font-semibold text-white disabled:opacity-45">Add to order · {formatMinorCurrency(customizingPrice, currency)}</button></div>
        </div>
      </div>}

      {contactOpen && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="guest-contact-title" onClick={() => setContactOpen(false)}>
          <div onClick={(event) => event.stopPropagation()} className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:p-6">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-qr-neutral-5-4">{restaurantName}</p><h2 id="guest-contact-title" className="mt-1 text-xl font-semibold text-qr-green-2-4">'Contact us'</h2><p className="mt-1 text-xs text-qr-neutral-5-5">'The restaurant team will reply using the contact details you provided.'</p></div><button type="button" onClick={() => setContactOpen(false)} aria-label="Close contact form" className="grid h-11 w-11 shrink-0 place-items-center border border-qr-green-9-5 text-qr-neutral-3"><X className="h-4 w-4"/></button></div>
            {contactResult?.startsWith('Your message') || contactResult?.startsWith('Your privacy request') ? <p role="status" className="mt-4 border-l-2 border-qr-green-4-4 bg-qr-green-10-3 px-3 py-3 text-sm text-qr-green-3">{contactResult}</p> : <form onSubmit={(event) => void submitContactRequest(event)} className="mt-5 space-y-3">
              <label className="block text-xs font-semibold text-qr-green-3-14">Name <span className="font-normal text-qr-neutral-5-9">(optional)</span><input value={contactName} onChange={(event) => setContactName(event.target.value)} maxLength={100} autoComplete="name" className="mt-1 block min-h-12 w-full border border-qr-green-9-3 px-3 text-base outline-none focus:border-qr-green-4-2"/></label>
              <div className="grid gap-3"><label className="block text-xs font-semibold text-qr-green-3-14">Email<input type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} maxLength={200} autoComplete="email" className="mt-1 block min-h-12 w-full border border-qr-green-9-3 px-3 text-base outline-none focus:border-qr-green-4-2"/></label><label className="block text-xs font-semibold text-qr-green-3-14">Phone<input type="tel" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} maxLength={24} autoComplete="tel" className="mt-1 block min-h-12 w-full border border-qr-green-9-3 px-3 text-base outline-none focus:border-qr-green-4-2"/></label></div>
              <p className="text-[11px] text-qr-neutral-4-4">Add at least one contact method so the restaurant can reply.</p>
              <label className="block text-xs font-semibold text-qr-green-3-14">Message<textarea required value={contactMessage} onChange={(event) => setContactMessage(event.target.value.slice(0, 1000))} maxLength={1000} rows={4} className="mt-1 block w-full border border-qr-green-9-3 px-3 py-2 text-base outline-none focus:border-qr-green-4-2" placeholder="How can we help?"/></label>
              {contactResult && <p role="alert" className="text-xs text-qr-red-4-4">{contactResult}</p>}
              <button type="submit" disabled={contactBusy || !contactMessage.trim() || (!contactEmail.trim() && !contactPhone.trim())} className="flex min-h-12 w-full items-center justify-center gap-2 bg-qr-green-2-12 px-4 text-sm font-semibold text-white disabled:opacity-50">{contactBusy ? <Loader2 className="h-4 w-4 animate-spin"/> : <Mail className="h-4 w-4"/>}{contactBusy ? 'Sending…' : 'Send message'}</button>
            </form>}
            {(restaurant?.phone || restaurant?.contactEmail) && <div className="mt-4 flex flex-wrap gap-4 border-t border-qr-green-9-8 pt-3 text-xs">{restaurant.phone && <a className="inline-flex min-h-10 items-center gap-1.5 text-qr-green-3-4 underline" href={`tel:${restaurant.phone.replace(/[^+\d]/g, '')}`}><Phone className="h-3.5 w-3.5"/>Call restaurant</a>}{restaurant.contactEmail && <a className="inline-flex min-h-10 items-center gap-1.5 text-qr-green-3-4 underline" href={`mailto:${restaurant.contactEmail}`}><Mail className="h-3.5 w-3.5"/>Email directly</a>}</div>}
          </div>
        </div>
      )}

      {/* SHEET: Culinary Story & About Us (also opened from the header kebab menu) */}
      {showStoryModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-qr-green-1/55 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="guest-story-title" onClick={() => setShowStoryModal(false)}>
          <div onClick={(event) => event.stopPropagation()} className="cart-sheet-enter max-h-[85dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[26px] bg-qr-yellow-10-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-[26px] sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-qr-yellow-9-6 pb-3">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">Our philosophy</p><h3 id="guest-story-title" className="mt-0.5 font-serif text-2xl text-qr-green-2-6">About {restaurantName}</h3></div>
              <button type="button" onClick={() => setShowStoryModal(false)} aria-label="Close restaurant story" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 py-4 text-sm leading-6 text-qr-neutral-4-2">
              {restaurant?.tagline && <p className="font-medium text-qr-green-2-17">{restaurant.tagline}</p>}
              <p className="break-words">{restaurant?.story || activeTenant?.story || `Welcome to ${restaurantName} - scan, browse and order from your table.`}</p>
              {hasAboutInfo && <div className="space-y-1.5 rounded-xl bg-qr-yellow-9-11 p-4 text-xs leading-5">
                {aboutAddress && <p><strong className="text-qr-green-2-17">Address:</strong> {aboutAddress}</p>}
                {openingHours && <p><strong className="text-qr-green-2-17">Hours:</strong> {openingHours}</p>}
                {wifiSsid && <p><strong className="text-qr-green-2-17">Wi-Fi:</strong> {wifiSsid}{wifiPass ? ` · ${wifiPass}` : ''}</p>}
                {restaurant?.phone && <p><strong className="text-qr-green-2-17">Phone:</strong> <a href={`tel:${restaurant.phone.replace(/[^+\d]/g, '')}`} className="underline underline-offset-2">{restaurant.phone}</a></p>}
                {restaurant?.contactEmail && <p><strong className="text-qr-green-2-17">Email:</strong> <a href={`mailto:${restaurant.contactEmail}`} className="underline underline-offset-2">{restaurant.contactEmail}</a></p>}
                {restaurant?.instagram && <p><strong className="text-qr-green-2-17">Instagram:</strong> {restaurant.instagram}</p>}
                {restaurant?.googleMapsUrl && <p><a href={restaurant.googleMapsUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">Get directions</a></p>}
                {restaurant?.taxGstin && <p><strong className="text-qr-green-2-17">GSTIN:</strong> <span className="font-mono">{restaurant.taxGstin}</span></p>}
              </div>}
            </div>
            <div className="flex justify-end border-t border-qr-yellow-9-6 pt-3"><button type="button" onClick={() => setShowStoryModal(false)} className="min-h-[44px] rounded-lg bg-qr-green-2-12 px-5 py-2.5 text-xs font-semibold text-white">Close</button></div>
          </div>
        </div>
      )}

      {/* SHEETS: Guest FAQs & Terms (opened from the header kebab menu) */}
      {infoSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-qr-green-1/55 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="guest-info-sheet-title" onClick={() => setInfoSheet(null)}>
          <div onClick={(event) => event.stopPropagation()} className="cart-sheet-enter max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[26px] bg-qr-yellow-10-3 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-[26px] sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-qr-amber-4-2">Good to know</p>
                <h3 id="guest-info-sheet-title" className="mt-0.5 font-serif text-2xl text-qr-green-2-2">{infoSheet === 'FAQS' ? 'Frequently asked questions' : 'Terms & Conditions'}</h3>
              </div>
              <button type="button" onClick={() => setInfoSheet(null)} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-qr-yellow-9-3 bg-white text-qr-neutral-3 active:bg-qr-yellow-9-9"><X className="h-4 w-4" /></button>
            </div>

            {infoSheet === 'FAQS' ? (
              <div className="mt-4 space-y-2.5">
                {guestFaqs.map((faq) => (
                  <details key={faq.question} className="group rounded-xl border border-qr-yellow-9-7 bg-white px-4">
                    <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-semibold text-qr-green-2-13 [&::-webkit-details-marker]:hidden">{faq.question}<ChevronRight className="h-4 w-4 shrink-0 text-qr-amber-4-2 transition-transform group-open:rotate-90" /></summary>
                    <p className="break-words pb-3 text-xs leading-5 text-qr-neutral-4-12">{faq.answer}</p>
                  </details>
                ))}
                <p className="px-1 pt-1 text-[11px] text-qr-neutral-6-2">Still need a hand? Ask any staff member - we're happy to help.</p>
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-xs leading-5 text-qr-neutral-4-2">
                {restaurant?.termsAndConditions && (
                  <section className="rounded-xl border border-qr-yellow-9-7 bg-white p-4">
                    <h4 className="text-sm font-semibold text-qr-green-2-13">From {restaurantName}</h4>
                    <p className="mt-1.5 break-words whitespace-pre-line">{restaurant.termsAndConditions}</p>
                  </section>
                )}
                <section className="rounded-xl border border-qr-yellow-9-7 bg-white p-4">
                  <h4 className="text-sm font-semibold text-qr-green-2-13">Ordering at your table</h4>
                  <ul className="mt-2 space-y-2">
                    <li className="flex gap-2"><span className="text-qr-amber-4-2">•</span><span className="min-w-0 break-words"><strong className="text-qr-green-2-17">Orders are final once sent.</strong> After you tap "Place order" it reaches the kitchen immediately - changes or cancellations must be requested from staff as soon as possible.</span></li>
                    <li className="flex gap-2"><span className="text-qr-amber-4-2">•</span><span className="min-w-0 break-words"><strong className="text-qr-green-2-17">Prices and taxes.</strong> All prices are shown on the menu, with {gstLabel.toLowerCase()} added at checkout as displayed before you confirm.</span></li>
                    <li className="flex gap-2"><span className="text-qr-amber-4-2">•</span><span className="min-w-0 break-words"><strong className="text-qr-green-2-17">Payment.</strong> Pay at the counter after ordering. If you have already paid, declare it with your order ("I've paid at the counter") and staff will confirm it.</span></li>
                    <li className="flex gap-2"><span className="text-qr-amber-4-2">•</span><span className="min-w-0 break-words"><strong className="text-qr-green-2-17">Allergies &amp; dietary needs.</strong> Add a note with your order and speak to staff - our kitchen handles common allergens, so please check before ordering if you have a severe allergy.</span></li>
                    <li className="flex gap-2"><span className="text-qr-amber-4-2">•</span><span className="min-w-0 break-words"><strong className="text-qr-green-2-17">Dine-in QR ordering.</strong> This menu is offered for guests dining at {restaurantName}. Misuse of the ordering system may lead to an order being cancelled by staff.</span></li>
                  </ul>
                </section>
              </div>
            )}
          </div>
        </div>
      )}
      {expandedDishName && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="full-dish-name" onClick={() => setExpandedDishName(null)}>
<div onClick={(event) => event.stopPropagation()} className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-qr-neutral-5-4">Full dish name</p>
            <h2 id="full-dish-name" className="mt-2 break-words text-xl font-semibold leading-snug text-qr-green-2-4">{expandedDishName}</h2>
            <button type="button" onClick={() => setExpandedDishName(null)} className="mt-5 min-h-11 w-full rounded-lg bg-qr-green-2-12 px-4 text-sm font-semibold text-white">Close</button>
          </div>
        </div>
      )}
      {confirmDeviceDataClear && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" role="alertdialog" aria-modal="true" aria-labelledby="clear-device-data-title" onClick={() => setConfirmDeviceDataClear(false)}>
<div onClick={(event) => event.stopPropagation()} className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <h2 id="clear-device-data-title" className="text-lg font-semibold text-qr-green-2-4">Clear saved data on this device?</h2>
            <p className="mt-2 text-sm leading-5 text-qr-neutral-4-8">This removes the current cart and this browser’s access to its QR order history. Completed orders and transaction records held by the restaurant are not removed.</p>
            <div className="mt-5 flex gap-2"><button type="button" onClick={() => setConfirmDeviceDataClear(false)} className="min-h-11 flex-1 rounded-lg border border-qr-green-9-2 px-3 text-sm font-semibold text-qr-green-2-20">Cancel</button><button type="button" onClick={clearGuestDeviceData} className="min-h-11 flex-1 rounded-lg bg-qr-green-2-12 px-3 text-sm font-semibold text-white">Clear device data</button></div>
          </div>
        </div>
      )}
      {deviceDataMessage && (
        <div role="status" className="fixed bottom-28 left-1/2 z-[90] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-xl border border-qr-green-9-2 bg-white px-4 py-3 text-center shadow-xl">
          <p className="text-xs leading-5 text-qr-green-2-20">{deviceDataMessage}</p>
          <button type="button" onClick={() => setDeviceDataMessage(null)} className="mt-1 min-h-[44px] w-full rounded-lg bg-qr-green-2-12 px-3 text-xs font-bold text-white">Dismiss</button>
        </div>
      )}
        </div>
  );
}
