/**
 * RestaurantOS Context & Local State Engine
 * Enforces server-authoritative calculations, role-based access, and resilient state.
 */

import React, { createContext, useContext, useState, useRef } from 'react';
import {
  Role,
  Plan,
  User,
  Tenant,
  Outlet,
  RestaurantTable,
  MenuCategory,
  MenuItem,
  RestaurantOrder,
  Subscription,
  ProvisioningJob,
  Invoice,
  AuditEvent,
  BillingInterval,
  OrderStatus,
  PaymentMethod,
  InventoryItem,
  StaffMember,
  PlatformConfig,
} from '../types';
import {
  INITIAL_PLANS,
  INITIAL_USER,
  INITIAL_TENANT,
  INITIAL_TABLES,
  INITIAL_MENU_ITEMS,
  INITIAL_ORDERS,
  INITIAL_PROVISIONING_JOBS,
  INITIAL_PLATFORM_CONFIG,
} from './mock-data';
import { api, setStoredToken, getStoredToken, setStoredTenantId, getStoredTenantId } from './api';

interface CartItem {
  menuItem: MenuItem;
  quantity: number;
  notes?: string;
}

/** The SuperAdmin build serves platform operators, not tenant users. Its operator
 *  token is a platform JWT that the server (correctly) rejects for /tenant/* routes;
 *  the tenant store must not treat it as a tenant session or poll tenant APIs. */
const IS_PLATFORM_BUILD = String(import.meta.env.VITE_APP_MODE || '') === 'superadmin';

/** Parses a public guest-menu URL (/m/<slug>?table=<T4>) at boot so a scanned QR opens the menu instantly. */
function parseGuestQrUrl(): { slug: string; table: string | null; tableToken?: string } | null {
  if (typeof window === 'undefined') return null;
  const m = window.location.pathname.match(/^\/m\/([^/?#]+)/i);
  if (!m) return null;
  const slug = decodeURIComponent(m[1]).trim();
  if (!slug) return null;
  const table = new URLSearchParams(window.location.search).get('table');
  const tableToken = new URLSearchParams(window.location.search).get('tableToken');
  return {
    slug,
    table: table && table.trim() ? table.trim() : null,
    tableToken: tableToken && tableToken.trim() ? tableToken.trim() : undefined,
  };
}

interface StoreContextType {
  // Navigation & Role Context
  currentScreen: string;
  setCurrentScreen: (screen: string) => void;
  activeRole: Role;
  setActiveRole: (role: Role) => void;
  currentUser: User;
  setCurrentUser: (user: User) => void;
  /** Authenticated user, or null when nobody is signed in (guest). */
  user: User | null;
  authToken: string | null;
  authLoading: boolean;
  /** True once the stored session has been checked on boot (prevents guard flashes). */
  sessionRestored: boolean;
  authError: string | null;
  /** Non-auth restore failure (network / 5xx). The stored token is kept, not wiped. */
  sessionError: string | null;
  memberships: Array<{ id: string; tenantId: string; role: string; tenant?: any }>;
  /**
   * Server-reported checkout order still awaiting platform review (or rejected) for a
   * pre-approval account. Survives fresh tabs/page reloads so the pricing → checkout →
   * setup loop can never come back until the payment is confirmed.
   */
  pendingCheckoutOrder: any;
  /** Synchronous read for callers that need the value right after login() resolves. */
  getPendingCheckoutOrder: () => any;
  register: (email: string, fullName: string, password: string, phone?: string, consent?: { necessary: boolean; analytics: boolean; marketing: boolean; profile: boolean; timestamp: number }) => Promise<Array<{ id: string; tenantId: string; role: string; tenant?: any }>>;
  login: (email: string, password: string) => Promise<Array<{ id: string; tenantId: string; role: string; tenant?: any }>>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateProfile: (updates: { fullName?: string; phone?: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteAccount: () => Promise<{ ok: true } | { ok: false; error: string }>;
  loadPlansFromApi: () => Promise<void>;
  plansLoading: boolean;
  checkoutError: string | null;
  activeJobId: string | null;
  opsError: string | null;
  opsBusy: boolean;
  clearOpsError: () => void;

  // Domain Entities
  plans: Plan[];
  activeTenant: Tenant;
  setActiveTenant: (t: Tenant) => void;
  /** Multi-store: switch the active restaurant workspace (reloads its data server-side). */
  switchTenant: (tenantId: string) => Promise<void>;
  outlets: Outlet[];
  tables: RestaurantTable[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  orders: RestaurantOrder[];
  /** Server-backed billing. null = no subscription on record for this workspace. */
  subscription: Subscription | null;
  invoices: Invoice[];
  /** True when the last billing read failed — any subscription/invoices shown are last-known, not live. */
  billingStale: boolean;
  provisioningJobs: ProvisioningJob[];
  auditEvents: AuditEvent[];
  inventory: InventoryItem[];
  inventoryLoading: boolean;
  inventoryError: string | null;
  staff: StaffMember[];
  staffLoading: boolean;
  staffError: string | null;
  /** Manual stock adjustment — persists to the server, rolls back and reports on failure. */
  updateInventoryStock: (itemId: string, newStock: number) => Promise<{ ok: true } | { ok: false; error: string }>;
  addInventoryItem: (data: {
    name: string;
    category?: string;
    unit?: string;
    currentStock?: number;
    reorderThreshold?: number;
    costPerUnitMinor?: number;
    supplierName?: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Owner-only: creates the membership server-side (never a local-only row). */
  inviteStaff: (
    fullName: string,
    email: string,
    phone: string,
    role: Role,
    password?: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  removeStaff: (membershipId: string) => Promise<{ ok: true } | { ok: false; error: string }>;

  // Table & Floor Management
  addTable: (table: Omit<RestaurantTable, 'id' | 'tenantId' | 'outletId'>) => Promise<string | null>;
  deleteTable: (tableId: string) => void;
  addOutlet: (data: { name: string; address?: string; phone?: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteOutlet: (outletId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  updateOutlet: (outletId: string, body: { name?: string; address?: string; phone?: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  // Tenant Settings
  updateTenantTaxSettings: (
    taxGstin: string,
    currency: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;

  // POS Working State
  selectedTableId: string | null;
  setSelectedTableId: (id: string | null) => void;
  posCart: CartItem[];
  addToCart: (item: MenuItem, notes?: string) => void;
  removeFromCart: (itemId: string) => void;
  updateCartQuantity: (itemId: string, delta: number) => void;
  clearCart: () => void;
  placeOrder: (
    orderType: 'DINE_IN' | 'TAKEAWAY',
    couponCode?: string,
    customer?: { name?: string; phone?: string },
  ) => Promise<RestaurantOrder | null>;
  settleOrder: (orderId: string, method: PaymentMethod, paymentReference?: string | { confirm?: boolean }) => Promise<void>;
  confirmOrderPayment: (orderId: string, confirm: boolean) => Promise<void>;
  refreshOrders: () => Promise<void>;

  // Guest QR menu context (set when the app boots on a /m/:slug?table= URL, or previewed by owner)
  qrPublic: { slug: string; table: string | null; tableToken?: string } | null;
  setQrPublic: (v: { slug: string; table: string | null; tableToken?: string } | null) => void;

  // KDS Working State
  updateOrderStatus: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;

  // Menu Management
  toggleItemAvailability: (itemId: string) => Promise<void>;
  addMenuItem: (item: Omit<MenuItem, 'id' | 'tenantId'>) => Promise<void>;
  updateMenuItem: (itemId: string, updated: Partial<MenuItem>) => Promise<void>;
  deleteMenuItem: (itemId: string) => void;

  // Tenant Customization & Customer Storefront
  updateTenantProfile: (updated: Partial<Tenant>) => void;

  // Platform Website CMS (Super Admin)
  platformConfig: PlatformConfig;
  updatePlatformConfig: (updated: Partial<PlatformConfig>) => void;

  // Checkout & Provisioning
  selectedPlan: Plan;
  setSelectedPlan: (p: Plan) => void;
  billingInterval: BillingInterval;
  setBillingInterval: (bi: BillingInterval) => void;
  runCheckoutAndProvisioning: (
    restaurantName: string,
    slug: string,
    ownerEmail: string,
    ownerName: string,
    onSuccess: (job: ProvisioningJob) => void
  ) => Promise<ProvisioningJob>;
  retryProvisioningJob: (jobId: string) => void;

  // Reset & Production Clean Slate
  resetToDefault: () => void;
  clearAllDemoData: () => void;
}

const StoreContext = createContext<StoreContextType | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const bootQr = parseGuestQrUrl();
  // ---- Hash routing: the active screen survives refresh & deep-links (#/overview) ----
  const readScreenHash = (): string | null => {
    if (typeof window === 'undefined') return null;
    const m = /^#\/?([a-z0-9_-]+)$/i.exec(window.location.hash || '');
    return m ? m[1] : null;
  };
  const [currentScreen, setCurrentScreenState] = useState<string>(
    bootQr ? 'customer_qr' : readScreenHash() || 'home'
  );
  const [activeRole, setActiveRole] = useState<Role>('OWNER');
  const [currentUser, setCurrentUser] = useState<User>({ id: '', email: '', fullName: 'Guest', phone: '', isPlatformAdmin: false });
  const [authToken, setAuthToken] = useState<string | null>(() => getStoredToken());
  const [authLoading, setAuthLoading] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<Array<{ id: string; tenantId: string; role: string; tenant?: any }>>([]);
  const [pendingCheckoutOrder, setPendingCheckoutOrderState] = useState<any>(null);
  // Ref mirror so login()/AuthPortal can read the fresh value in the same tick
  // (React state is still stale inside the calling closure).
  const pendingCheckoutRef = useRef<any>(null);
  const setPendingCheckoutOrder = (value: any) => {
    pendingCheckoutRef.current = value || null;
    setPendingCheckoutOrderState(value || null);
  };
  const [plansLoading, setPlansLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [opsError, setOpsError] = useState<string | null>(null);
  const [opsBusy, setOpsBusy] = useState(false);
  const [plans, setPlans] = useState<Plan[]>(INITIAL_PLANS);
  // Guard: while a menu mutation (add/edit/delete) is in flight, loadWorkspaceData
  // must NOT replace menuItems with stale server data — otherwise the freshly
  // created item gets wiped by a focus/visibilitychange/60s-timer reload.
  const menuMutatingRef = useRef(false);


  // Persistence keys
  const [activeTenant, setActiveTenant] = useState<Tenant>(INITIAL_TENANT);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);

  // Cross-tab real-time order sync: when any tab (guest QR menu, POS, KDS) places
  // or refreshes orders, broadcast them so every open tab in the same browser
  // updates instantly instead of waiting for the poll interval. Cross-device
  // (phone QR + laptop POS) still relies on the poll below.
  let orderBroadcast: BroadcastChannel | null = null;
  function getOrderBroadcastChannel(): BroadcastChannel | null {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
    if (!orderBroadcast) orderBroadcast = new BroadcastChannel('restaurantos-orders');
    return orderBroadcast;
  }
  function broadcastOrders(ordersList: RestaurantOrder[]) {
    const ch = getOrderBroadcastChannel();
    if (ch) {
      try { ch.postMessage({ type: 'ROS_ORDERS_UPDATE', orders: ordersList }); } catch { /* channel closed / blocked */ }
    }
  }
  // Server-backed billing (GET /tenant/billing). subscription=null means "no subscription on record".
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [billingStale, setBillingStale] = useState(false);
  const [provisioningJobs, setProvisioningJobs] = useState<ProvisioningJob[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(INITIAL_PLATFORM_CONFIG);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  // Pull the persisted platform CMS config from the server so the public homepage
  // reflects SuperAdmin edits (support email/phone/hours/office, announcement, etc.).
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await (await import('./api')).api.platformConfigPublic();
        if (cancelled || !cfg || typeof cfg !== 'object') return;
        setPlatformConfig((prev) => ({ ...prev, ...cfg }));
      } catch { /* keep defaults */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Checkout configuration
  const [selectedPlan, setSelectedPlan] = useState<Plan>(INITIAL_PLANS[1]); // Default to Growth
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('ANNUAL');

  // POS State
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [posCart, setPosCart] = useState<CartItem[]>([]);

  // Guest QR context (which restaurant + table a scanned QR points at)
  const [qrPublic, setQrPublic] = useState<{ slug: string; table: string | null; tableToken?: string } | null>(bootQr);

  // Screen navigation with hash sync — refresh keeps you on the same screen and
  // back/forward buttons behave like a real multi-page app.
  const setCurrentScreen = React.useCallback((screen: string) => {
    setCurrentScreenState(screen);
    if (typeof window !== 'undefined') {
      const next = `#/${screen}`;
      if (window.location.hash !== next) window.history.replaceState(null, '', next);
    }
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = () => {
      const h = readScreenHash();
      if (h) setCurrentScreenState((prev) => (prev === h ? prev : h));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cart operations
  const addToCart = (item: MenuItem, notes?: string) => {
    setPosCart((prev) => {
      const existing = prev.find((i) => i.menuItem.id === item.id);
      if (existing) {
        return prev.map((i) =>
          i.menuItem.id === item.id ? { ...i, quantity: i.quantity + 1, notes: notes || i.notes } : i
        );
      }
      return [...prev, { menuItem: item, quantity: 1, notes }];
    });
  };

  const removeFromCart = (itemId: string) => {
    setPosCart((prev) => prev.filter((i) => i.menuItem.id !== itemId));
  };

  const updateCartQuantity = (itemId: string, delta: number) => {
    setPosCart((prev) => {
      return prev
        .map((i) => {
          if (i.menuItem.id === itemId) {
            const newQty = i.quantity + delta;
            return newQty > 0 ? { ...i, quantity: newQty } : null;
          }
          return i;
        })
        .filter(Boolean) as CartItem[];
    });
  };

  const clearCart = () => {
    setPosCart([]);
  };

  // Place Order on POS — server-authoritative prices & persistence
  const placeOrder = async (
    orderType: 'DINE_IN' | 'TAKEAWAY',
    couponCode?: string,
    customer?: { name?: string; phone?: string },
  ): Promise<RestaurantOrder | null> => {
    if (posCart.length === 0) {
      setOpsError('Cart is empty');
      return null;
    }
    if (!authToken && !getStoredToken()) {
      setOpsError('You must be signed in to place an order');
      return null;
    }
    if (opsBusy) {
      setOpsError('Another operation is in progress');
      return null;
    }
    const idempotencyKey = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    setOpsBusy(true);
    setOpsError(null);
    try {
      const order = await api.createOrder({
        orderType,
        tableId: orderType === 'DINE_IN' ? selectedTableId : null,
        items: posCart.map((ci) => ({
          menuItemId: ci.menuItem.id,
          quantity: ci.quantity,
          notes: ci.notes,
        })),
        couponCode: couponCode || undefined,
        idempotencyKey,
        customerName: customer?.name?.trim() || undefined,
        customerPhone: customer?.phone?.trim() || undefined,
      });
      const nextOrders = [order, ...orders.filter((o) => o.id !== order.id)];
      setOrders(nextOrders);
      broadcastOrders(nextOrders);
      if (orderType === 'DINE_IN' && selectedTableId) {
        setTables((prev) =>
          prev.map((t) =>
            t.id === selectedTableId ? { ...t, status: 'OCCUPIED', activeOrderId: order.id } : t
          )
        );
      }
      clearCart();
      return order as RestaurantOrder;
    } catch (e: any) {
      const msg = e?.message || 'Failed to place order';
      setOpsError(msg);
      console.error('placeOrder failed', msg);
      return null;
    } finally {
      setOpsBusy(false);
    }
  };

  // Settle Order Payment — server authoritative.
  // paymentReference may be `{ confirm: false }` to clear the bill WITHOUT taking money:
  // the server records PENDING_CONFIRMATION (money awaiting counter confirmation) instead
  // of PAID — the order then shows in the POS "Payments awaiting confirmation" panel.
  const settleOrder = async (orderId: string, method: PaymentMethod, paymentReference?: string | { confirm?: boolean }) => {
    const confirm = typeof paymentReference === 'object' ? paymentReference.confirm !== false : true;
    if (opsBusy) {
      setOpsError('Another operation is in progress');
      return;
    }
    setOpsBusy(true);
    setOpsError(null);
    try {
      const order = await api.settleOrder(orderId, method, typeof paymentReference === 'object' ? undefined : paymentReference, confirm);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
      setTables((prev) =>
        prev.map((t) =>
          t.activeOrderId === orderId ? { ...t, status: 'AVAILABLE', activeOrderId: undefined } : t
        )
      );
    } catch (e: any) {
      const msg = e?.message || 'Settlement failed';
      setOpsError(msg);
      console.error('settleOrder failed', msg);
    } finally {
      setOpsBusy(false);
    }
  };

  const confirmOrderPayment = async (orderId: string, confirm: boolean) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    setOpsBusy(true);
    setOpsError(null);
    try {
      // Server decides the payment status: approve → PAID, send back → UNPAID.
      const updated = await api.confirmOrderPayment(orderId, confirm);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      if (confirm) {
        setTables((prev) =>
          prev.map((t) => (t.activeOrderId === orderId ? { ...t, status: 'AVAILABLE', activeOrderId: undefined } : t))
        );
      }
    } catch (e: any) {
      const msg = e?.message || 'Payment confirmation failed';
      setOpsError(msg);
      console.error('confirmOrderPayment failed', msg);
    } finally {
      setOpsBusy(false);
    }
  };

  // KDS Status Transition
  const updateOrderStatus = async (orderId: string, status: OrderStatus, reason?: string) => {
    if (opsBusy) {
      setOpsError('Another operation is in progress');
      return;
    }
    setOpsBusy(true);
    setOpsError(null);
    // Optimistic UI avoided — wait for server
    try {
      const order = await api.updateOrderStatus(orderId, status, reason);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
      setTables((prev) =>
        // A cancelled dine-in order frees its table on the server — mirror it here.
        status === 'CANCELLED'
          ? prev.map((t) => (t.activeOrderId === orderId ? { ...t, status: 'AVAILABLE' as const, activeOrderId: undefined } : t))
          : prev,
      );
    } catch (e: any) {
      const msg = e?.message || 'Status update failed';
      setOpsError(msg);
      console.error('updateOrderStatus failed', msg);
    } finally {
      setOpsBusy(false);
    }
  };


  const toggleItemAvailability = async (itemId: string) => {
    setOpsError(null);
    try {
      // Server expects an explicit boolean — send the flipped value, not an empty body.
      const current = menuItems.find((m) => m.id === itemId);
      const next = !(current?.isAvailable ?? true);
      const item = await api.setMenuItemAvailability(itemId, next);
      setMenuItems((prev) => prev.map((m) => (m.id === itemId ? item : m)));
    } catch (e: any) {
      const msg = e?.message || 'Could not update availability';
      setOpsError(msg);
      console.error('toggleItemAvailability failed', msg);
    }
  };

  const clearOpsError = () => setOpsError(null);


  const addTable = async (tableData: Omit<RestaurantTable, 'id' | 'tenantId' | 'outletId'> & { outletId?: string }) => {
    try {
      const created = await api.createTable({
        tableNumber: tableData.tableNumber,
        seatingCapacity: tableData.seatingCapacity,
        section: tableData.section,
        outletId: tableData.outletId,
      });
      setTables((prev) => [...prev, created]);
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'TABLE_CREATED',
          entityType: 'RestaurantTable',
          entityId: created.id,
          details: `Configured Table ${created.tableNumber} in ${created.section} (${created.seatingCapacity} seats)`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (e: any) {
      const msg = e?.message || 'Could not add table';
      setOpsError(msg);
      console.error('addTable failed', msg);
      return msg;
    }
    return null;
  };

  const deleteTable = async (tableId: string) => {
    const snapshot = tables;
    setTables((prev) => prev.filter((t) => t.id !== tableId));
    if (selectedTableId === tableId) {
      setSelectedTableId(null);
    }
    try {
      await api.deleteTable(tableId);
    } catch (e: any) {
      setTables(snapshot);
      const msg = e?.message || 'Could not delete table';
      setOpsError(msg);
      console.error('deleteTable failed', msg);
    }
  };

  const updateTenantTaxSettings = async (taxGstin: string, currency: string) => {
    const snapshot = activeTenant;
    setActiveTenant((prev) => ({
      ...prev,
      taxGstin,
      currency,
    }));
    try {
      // Both fields are in the server's PROFILE_FIELDS whitelist, so the PATCH persists them.
      await api.updateTenantProfile({ taxGstin: taxGstin || null, currency });
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'TENANT_TAX_SETTINGS_UPDATED',
          entityType: 'Tenant',
          entityId: activeTenant.id,
          details: `Updated tax ID (GSTIN) and currency`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
      return { ok: true as const };
    } catch (e: any) {
      setActiveTenant(snapshot);
      const msg = e?.message || 'Could not save tax settings';
      setOpsError(msg);
      console.error('updateTenantTaxSettings failed', msg);
      return { ok: false as const, error: msg };
    }
  };

  // --- Outlets (multi-location, plan-limited) ---
  const addOutlet = async (data: { name: string; address?: string; phone?: string }) => {
    try {
      const created = await api.createOutlet(data);
      setOutlets((prev) => [...prev, created]);
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not add outlet';
      setOpsError(msg);
      return { ok: false as const, error: msg };
    }
  };

  const deleteOutlet = async (outletId: string) => {
    try {
      await api.deleteOutlet(outletId);
      setOutlets((prev) => prev.filter((o) => o.id !== outletId));
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not remove outlet';
      setOpsError(msg);
      return { ok: false as const, error: msg };
    }
  };

  const updateOutlet = async (outletId: string, body: { name?: string; address?: string; phone?: string }) => {
    try {
      const updated = await api.updateOutlet(outletId, body);
      setOutlets((prev) => prev.map((o) => (o.id === outletId ? { ...o, ...updated } : o)));
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not update outlet';
      setOpsError(msg);
      return { ok: false as const, error: msg };
    }
  };

  const addMenuItem = async (itemData: Omit<MenuItem, 'id' | 'tenantId'>) => {
    menuMutatingRef.current = true;
    try {
      const created = await api.createMenuItem({
        categoryId: itemData.categoryId,
        name: itemData.name,
        description: itemData.description,
        priceMinor: itemData.priceMinor,
        dietaryType: itemData.dietaryType,
        imageUrl: itemData.imageUrl,
        tags: itemData.tags,
        optionGroups: itemData.optionGroups,
      });
      setMenuItems((prev) => [...prev, created]);
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'MENU_ITEM_CREATED',
          entityType: 'MenuItem',
          entityId: created.id,
          details: `Created dish "${created.name}" with image and price`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (e: any) {
      const msg = e?.message || 'Could not add dish';
      setOpsError(msg);
      console.error('addMenuItem failed', msg);
      throw e;
    } finally {
      menuMutatingRef.current = false;
    }
  };

  const updateMenuItem = async (itemId: string, updated: Partial<MenuItem>) => {
    menuMutatingRef.current = true;
    try {
      const saved = await api.updateMenuItem(itemId, updated as Record<string, unknown>);
      setMenuItems((prev) => prev.map((item) => (item.id === itemId ? saved : item)));
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'MENU_ITEM_UPDATED',
          entityType: 'MenuItem',
          entityId: itemId,
          details: `Updated dish properties/image`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (e: any) {
      const msg = e?.message || 'Could not update dish';
      setOpsError(msg);
      console.error('updateMenuItem failed', msg);
      throw e;
    } finally {
      menuMutatingRef.current = false;
    }
  };

  const deleteMenuItem = async (itemId: string) => {
    const snapshot = menuItems;
    menuMutatingRef.current = true;
    setMenuItems((prev) => prev.filter((item) => item.id !== itemId));
    try {
      await api.deleteMenuItem(itemId);
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'MENU_ITEM_DELETED',
          entityType: 'MenuItem',
          entityId: itemId,
          details: `Removed dish from catalog`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (e: any) {
      setMenuItems(snapshot); // roll back on failure
      const msg = e?.message || 'Could not delete dish';
      setOpsError(msg);
      console.error('deleteMenuItem failed', msg);
    } finally {
      menuMutatingRef.current = false;
    }
  };

  const updateTenantProfile = async (updated: Partial<Tenant>) => {
    const snapshot = activeTenant;
    setActiveTenant((prev) => ({
      ...prev,
      ...updated,
    }));
    try {
      const saved = await api.updateTenantProfile(updated as Record<string, unknown>);
      setActiveTenant(saved);
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'TENANT_PROFILE_CUSTOMIZED',
          entityType: 'Tenant',
          entityId: activeTenant.id,
          details: `Customized customer page branding, images, and presentation`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (e: any) {
      setActiveTenant(snapshot);
      const msg = e?.message || 'Could not save storefront settings';
      setOpsError(msg);
      console.error('updateTenantProfile failed', msg);
    }
  };

  const updatePlatformConfig = (updated: Partial<PlatformConfig>) => {
    setPlatformConfig((prev) => ({
      ...prev,
      ...updated,
    }));
    setAuditEvents((prev) => [
      {
        id: `aud_${Date.now()}`,
        actor: currentUser.fullName,
        action: 'PLATFORM_CMS_UPDATED',
        entityType: 'PlatformConfig',
        entityId: 'global_cms',
        details: `Updated platform marketing copy, banners, and media`,
        timestamp: new Date().toISOString(),
      },
      ...prev,
    ]);
  };

  /**
   * Manual stock adjustment — the number is written to the server (PATCH /tenant/inventory/:id)
   * and only kept locally once the server confirms it. A failed save rolls back and surfaces opsError.
   */
  const updateInventoryStock = async (itemId: string, newStock: number) => {
    if (!Number.isFinite(newStock) || newStock < 0) {
      const error = 'Stock must be a number of 0 or more.';
      setOpsError(error);
      return { ok: false as const, error };
    }
    try {
      const saved = await api.adjustInventoryStock(itemId, { currentStock: newStock });
      setInventory((prev) => prev.map((i) => (i.id === itemId ? saved : i)));
      setInventoryError(null);
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not save the stock change';
      setInventoryError(msg);
      setOpsError(msg);
      console.error('updateInventoryStock failed', msg);
      return { ok: false as const, error: msg };
    }
  };

  /** Add an ingredient to the persisted stock ledger (server creates the record). */
  const addInventoryItem = async (data: {
    name: string;
    category?: string;
    unit?: string;
    currentStock?: number;
    reorderThreshold?: number;
    costPerUnitMinor?: number;
    supplierName?: string;
  }) => {
    try {
      const created = await api.createInventoryItem(data);
      setInventory((prev) => [...prev, created]);
      setInventoryError(null);
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not add the ingredient';
      setInventoryError(msg);
      setOpsError(msg);
      console.error('addInventoryItem failed', msg);
      return { ok: false as const, error: msg };
    }
  };

  /**
   * Owner invite → real membership on the server (POST /tenant/staff), then the list is
   * re-read so the table always reflects what the server actually stored.
   * A brand-new email also needs a temporary password (12+ chars) — the server enforces that.
   */
  const inviteStaff = async (fullName: string, email: string, phone: string, role: Role, password?: string) => {
    const allowed: Role[] = ['MANAGER', 'CASHIER', 'KITCHEN_STAFF', 'INVENTORY_MGR'];
    if (!fullName.trim() || !email.trim()) {
      return { ok: false as const, error: 'Name and email are required.' };
    }
    if (!allowed.includes(role)) {
      return { ok: false as const, error: 'Pick one of the staff roles (owner cannot be assigned).' };
    }
    try {
      await api.inviteStaff({
        email: email.trim(),
        fullName: fullName.trim(),
        phone: phone.trim() || undefined,
        role: role as 'MANAGER' | 'CASHIER' | 'KITCHEN_STAFF' | 'INVENTORY_MGR',
        password: password || undefined,
      });
      await loadStaff();
      setAuditEvents((prev) => [
        {
          id: `aud_${Date.now()}`,
          tenantId: activeTenant.id,
          actor: currentUser.fullName,
          action: 'STAFF_INVITED',
          entityType: 'StaffMember',
          entityId: activeTenant.id,
          details: `Invited ${fullName} (${email}) with role ${role}`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not invite the staff member';
      setOpsError(msg);
      console.error('inviteStaff failed', msg);
      return { ok: false as const, error: msg };
    }
  };

  /** Owner-only membership removal (DELETE /tenant/staff/:membershipId). */
  const removeStaff = async (membershipId: string) => {
    try {
      await api.removeStaff(membershipId);
      await loadStaff();
      return { ok: true as const };
    } catch (e: any) {
      const msg = e?.message || 'Could not remove this staff member';
      setOpsError(msg);
      console.error('removeStaff failed', msg);
      return { ok: false as const, error: msg };
    }
  };

  // Real checkout → sandbox sign → verify → poll provisioning (server-authoritative)
  const runCheckoutAndProvisioning = async (
    restaurantName: string,
    slug: string,
    ownerEmail: string,
    _ownerName: string,
    onSuccess: (job: ProvisioningJob) => void
  ): Promise<ProvisioningJob> => {
    setCheckoutError(null);
    setAuthError(null);

    // Checkout requires an authenticated account created with the owner's own password.
    let token = authToken || getStoredToken();
    if (!token) {
      const message = 'Please create an account or sign in before starting subscription checkout.';
      setCheckoutError(message);
      throw new Error(message);
    }

    // 1. Server-priced checkout order
    const order = await api.createCheckoutOrder({
      planId: selectedPlan.id,
      billingInterval,
      restaurantName,
      restaurantSlug: slug,
      userEmail: ownerEmail,
      paymentMode: 'GATEWAY',
    });

    // 2. Sandbox signature (dev only — server rejects in production)
    const providerPaymentId = `pay_sand_${Date.now()}`;
    const signed = await api.sandboxSign({
      orderId: order.orderId,
      providerPaymentId,
      providerOrderId: order.providerOrderId,
    });

    // 3. Verify — server checks HMAC; will not mark PAID on bad signature
    const verified = await api.verifyPayment({
      orderId: order.orderId,
      providerPaymentId,
      providerSignature: signed.providerSignature,
      providerOrderId: signed.providerOrderId || order.providerOrderId,
    });

    if (!verified.jobId) {
      throw new Error('Payment verified but no provisioning job was returned');
    }

    setActiveJobId(verified.jobId);

    // Seed local job for UI while polling
    const seedJob: ProvisioningJob = {
      id: verified.jobId,
      checkoutOrderId: order.orderId,
      restaurantName,
      restaurantSlug: slug,
      status: (verified.jobStatus as any) || 'QUEUED',
      attempts: 1,
      maxAttempts: 5,
      stepsCompleted: [],
      currentStep: 'Payment verified — provisioning queued',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setProvisioningJobs((prev) => [seedJob, ...prev.filter((j) => j.id !== seedJob.id)]);

    // 4. Poll until terminal state
    let finalJob: ProvisioningJob = seedJob;
    for (let attempt = 0; attempt < 40; attempt++) {
      await new Promise((r) => setTimeout(r, 500));
      const st = await api.provisioningStatus(verified.jobId);
      finalJob = {
        id: st.id,
        checkoutOrderId: order.orderId,
        tenantId: st.tenantId,
        restaurantName,
        restaurantSlug: st.restaurantSlug || slug,
        status: st.status as any,
        attempts: st.attempts,
        maxAttempts: st.maxAttempts,
        stepsCompleted: st.stepsCompleted || [],
        currentStep: st.currentStep,
        lastError: st.lastError,
        createdAt: seedJob.createdAt,
        updatedAt: st.updatedAt,
      };
      setProvisioningJobs((prev) => [finalJob, ...prev.filter((j) => j.id !== finalJob.id)]);

      if (st.status === 'SUCCEEDED' || st.status === 'PERMANENT_FAILURE') break;
    }

    if (finalJob.status === 'SUCCEEDED' && finalJob.tenantId) {
      setStoredTenantId(finalJob.tenantId);
      // Refresh memberships from server
      try {
        const me = await api.me();
        setCurrentUser(me.user);
        setMemberships(me.memberships || []);
        const mem = (me.memberships || []).find((m: any) => m.tenantId === finalJob.tenantId);
        if (mem?.tenant) {
          setActiveTenant(mem.tenant);
        } else {
          setActiveTenant({
            id: finalJob.tenantId,
            name: restaurantName,
            slug,
            ownerUserId: currentUser.id,
            currency: selectedPlan.currency,
            timezone: 'Asia/Kolkata',
            status: 'ACTIVE',
            createdAt: new Date().toISOString(),
          });
        }
      } catch {
        /* non-fatal */
      }
      // Clear fabricated operational data for new workspace
      setOrders([]);
      setTables([]);
      setStaff([]);
      setStaffError(null);
      setInventory([]);
      setInventoryError(null);
      setSubscription(null);
      setInvoices([]);
      setBillingStale(false);
      clearCart();
      // Read the new workspace's server-owned data (staff, inventory, billing) too.
      void loadWorkspaceData();
      onSuccess(finalJob);
    } else if (finalJob.status !== 'SUCCEEDED') {
      setCheckoutError(finalJob.lastError || 'Provisioning did not complete successfully');
    }

    return finalJob;
  };



  const register = async (email: string, fullName: string, password: string, phone?: string, consent?: { necessary: boolean; analytics: boolean; marketing: boolean; profile: boolean; timestamp: number }) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await api.register({ email, fullName, password, phone, consent });
      setStoredToken(res.token);
      setAuthToken(res.token);
      setCurrentUser(res.user);
      setMemberships(res.memberships || []);
      setPendingCheckoutOrder(null);
      // Persist DPDP consent so it survives page reloads and is available to the
      // customer-facing QR menu and profile screens.
      if (consent) {
        try { localStorage.setItem('ros_dpdp_consent', JSON.stringify({ ...consent, v: 1 })); } catch { /* ignore */ }
      }
      // New account: no tenant yet — clear ALL workspace-scoped state (incl. billing
      // and the active tenant) so a previous account's restaurant/billing never
      // leaks into this session.
      if (!(res.memberships || []).length) {
        setActiveTenant(INITIAL_TENANT);
        setOrders([]);
        setTables([]);
        setMenuItems([]);
        setCategories([]);
        setOutlets([]);
        setStaff([]);
        setStaffError(null);
        setInventory([]);
        setInventoryError(null);
        setSubscription(null);
        setInvoices([]);
        setBillingStale(false);
        clearCart();
      }
      // Returned so the caller can route to the workspace instead of the plan picker
      // when the account already has a membership.
      return res.memberships || [];
    } catch (e: any) {
      setAuthError(e?.message || 'Registration failed');
      throw e;
    } finally {
      setAuthLoading(false);
    }
  };

  const login = async (email: string, password: string) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await api.login({ email, password });
      setStoredToken(res.token);
      setAuthToken(res.token);
      setCurrentUser(res.user);
      setMemberships(res.memberships || []);
      setPendingCheckoutOrder((res as any).pendingCheckoutOrder || null);
      if ((res.memberships || []).length) {
        // Restore the last-active store (multi-store accounts) or fall back to the first.
        const stored = getStoredTenantId();
        const m =
          (res.memberships || []).find((x: any) => x.tenantId === stored) || (res.memberships as any[])[0];
        setStoredTenantId(m.tenantId);
        if (m.tenant) setActiveTenant(m.tenant);
        else setActiveTenant(INITIAL_TENANT);
        setActiveRole((m.role as Role) || 'OWNER');
        await loadWorkspaceData();
      } else {
        // No membership: pre-approval / pending-payment account. Clear every
        // workspace-scoped collection (including billing + active tenant) so the
        // previous account's restaurant, subscription and invoices never leak.
        setStoredTenantId(null);
        setActiveTenant(INITIAL_TENANT);
        setOrders([]);
        setTables([]);
        setMenuItems([]);
        setCategories([]);
        setOutlets([]);
        setStaff([]);
        setStaffError(null);
        setInventory([]);
        setInventoryError(null);
        setSubscription(null);
        setInvoices([]);
        setBillingStale(false);
        clearCart();
      }
      // Returned so the caller can route an existing workspace owner to their dashboard
      // rather than dropping them back into the plan picker.
      return res.memberships || [];
    } catch (e: any) {
      setAuthError(e?.message || 'Login failed');
      throw e;
    } finally {
      setAuthLoading(false);
    }
  };

  /**
   * Multi-store switch — points the X-Tenant-Id header at another membership's tenant,
   * swaps the active workspace, and reloads all data for that restaurant so menus,
   * orders and tables never mix between stores.
   */
  const switchTenant = async (tenantId: string) => {
    const mem = memberships.find((m) => m.tenantId === tenantId);
    if (!mem) return;
    setStoredTenantId(tenantId);
    if (mem.tenant) setActiveTenant(mem.tenant);
    setActiveRole((mem.role as Role) || 'OWNER');
    // Clear the previous store's data immediately, then fetch the new store's workspace.
    setOrders([]);
    setTables([]);
    setMenuItems([]);
    setCategories([]);
    setOutlets([]);
    setStaff([]);
    setStaffError(null);
    setInventory([]);
    setInventoryError(null);
    setSubscription(null);
    setInvoices([]);
    setBillingStale(false);
    try {
      const [menu, orders, tables, outletsRes] = await Promise.all([
        api.tenantMenu().catch(() => null),
        api.tenantOrders().catch(() => null),
        api.tenantTables().catch(() => null),
        api.listOutlets().catch(() => null),
      ]);
      if (menu && !menuMutatingRef.current) {
        setCategories(menu.categories || []);
        setMenuItems(menu.items || []);
      }
      if (orders) setOrders(orders);
      if (tables) setTables(tables);
      if (outletsRes) setOutlets(outletsRes);
    } catch (e) {
      console.warn('switchTenant workspace load failed', e);
    }
    // Staff, inventory and billing belong to the newly selected workspace too.
    await Promise.all([loadStaff(), loadInventory(), loadBilling()]);
    setCurrentScreen('overview');
  };

  const logout = async () => {
    try {
      if (authToken) await api.logout();
    } catch {
      /* ignore */
    }
    setStoredToken(null);
    setStoredTenantId(null);
    setAuthToken(null);
    setMemberships([]);
    setPendingCheckoutOrder(null);
    setCurrentUser({ id: '', email: '', fullName: 'Guest', phone: '', isPlatformAdmin: false });
    setOrders([]);
    setTables([]);
    setMenuItems([]);
    setCategories([]);
    setOutlets([]);
    setStaff([]);
    setStaffError(null);
    setInventory([]);
    setInventoryError(null);
    setSubscription(null);
    setInvoices([]);
    setBillingStale(false);
    setCurrentScreen('home');
  };

  const updateProfile = async (updates: { fullName?: string; phone?: string }) => {
    try {
      const updated = await api.updateProfile(updates);
      setCurrentUser((prev) => ({ ...prev, ...updated }));
      return { ok: true as const };
    } catch (e: any) {
      return { ok: false as const, error: e?.message || 'Could not update profile' };
    }
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    try {
      await api.changePassword({ currentPassword, newPassword });
      return { ok: true as const };
    } catch (e: any) {
      return { ok: false as const, error: e?.message || 'Could not change password' };
    }
  };

  const deleteAccount = async () => {
    try {
      await api.deleteAccount();
      return { ok: true as const };
    } catch (e: any) {
      return { ok: false as const, error: e?.message || 'Could not delete account' };
    }
  };

  const refreshSession = async () => {
    let token = getStoredToken();
    if (!token) {
      // Desktop/local mode: auto-create local owner session (no signup/login).
      try {
        const res = await fetch('/api/auth/desktop-session', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        if (res.ok) {
          const data = await res.json();
          const d = data?.data;
          if (d?.token) {
            token = d.token;
            setStoredToken(token);
            if (d.memberships?.[0]?.tenantId) setStoredTenantId(d.memberships[0].tenantId);
            setAuthToken(token);
            setCurrentUser(d.user);
            setMemberships(d.memberships || []);
            const mem = d.memberships?.[0];
            if (mem?.tenant) setActiveTenant(mem.tenant);
            if (mem?.role) setActiveRole((mem.role as Role) || 'OWNER');
            setCurrentScreen('overview');
            setSessionRestored(true);
            return;
          }
        }
      } catch { /* not desktop mode */ }
      setSessionRestored(true);
      return;
    }
    setAuthLoading(true);
    let failure: unknown = null;
    // Retry transient failures (dev-server restart, brief network loss). An explicit
    // 401/403 is not worth retrying — the credentials really were rejected.
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const me = await api.me();
        setAuthToken(token);
        setCurrentUser(me.user);
        setMemberships(me.memberships || []);
        setPendingCheckoutOrder((me as any).pendingCheckoutOrder || null);
        const tid = getStoredTenantId();
        const mem = (me.memberships || []).find((m: any) => m.tenantId === tid) || me.memberships?.[0];
        if (mem) {
          setStoredTenantId(mem.tenantId);
          if (mem.tenant) setActiveTenant(mem.tenant);
          else setActiveTenant(INITIAL_TENANT);
          setActiveRole((mem.role as Role) || 'OWNER');
        } else {
          // Session restored but no membership: reset workspace + tenant so no
          // stale restaurant/billing leaks from a previous account.
          setStoredTenantId(null);
          setActiveTenant(INITIAL_TENANT);
          setOrders([]);
          setTables([]);
          setMenuItems([]);
          setCategories([]);
          setOutlets([]);
          setStaff([]);
          setStaffError(null);
          setInventory([]);
          setInventoryError(null);
          setSubscription(null);
          setInvoices([]);
          setBillingStale(false);
        }
        setSessionError(null);
        failure = null;
        break;
      } catch (e) {
        failure = e;
        const status = (e as { status?: number })?.status;
        if (status === 401 || status === 403) break;
        if (attempt < 3) await new Promise((resolve) => window.setTimeout(resolve, 350 * attempt));
      }
    }
    if (failure) {
      const status = (failure as { status?: number })?.status;
      if (status === 401 || status === 403) {
        setStoredToken(null);
        setAuthToken(null);
        setSessionError(null);
        setAuthError('Your session has expired. Please sign in again.');
      } else {
        // Keep the token. Wiping it on a blip used to silently sign the owner out.
        console.warn('[session] restore failed transiently — stored session kept', failure);
        setSessionError("Can't reach the RestaurantOS server right now. Your session is saved on this device — retry in a moment.");
      }
    }
    setAuthLoading(false);
    setSessionRestored(true);
  };

  const loadPlansFromApi = async () => {
    setPlansLoading(true);
    try {
      const list = await api.listPlans();
      if (Array.isArray(list) && list.length) {
        setPlans(list);
        // Keep selectedPlan valid
        setSelectedPlan((prev) => list.find((p: Plan) => p.id === prev.id) || list[0]);
      }
    } catch (e) {
      console.warn('Failed to load plans from API, keeping local catalog', e);
    } finally {
      setPlansLoading(false);
    }
  };


  /**
   * Server staff row ({membershipId, role, user}) → the StaffMember shape the UI renders.
   * Memberships are restaurant-wide (not outlet-scoped), so the outlet column reports that
   * honestly instead of an invented outlet name.
   */
  const mapStaffRow = (row: {
    membershipId: string;
    role: string;
    user?: { id?: string; email?: string; fullName?: string; phone?: string };
  }): StaffMember => ({
    id: row.membershipId,
    tenantId: getStoredTenantId() || activeTenant.id,
    fullName: row.user?.fullName || row.user?.email || 'Unnamed member',
    email: row.user?.email || '',
    phone: row.user?.phone || '',
    role: row.role as Role,
    outletName: 'All outlets',
    status: 'ACTIVE',
    joinedDate: '',
  });

  /**
   * Staff & RBAC list — read straight from GET /tenant/staff. On failure the previous
   * (server-loaded) rows are kept and the error is exposed so the tab can say the list
   * could not be refreshed instead of inventing rows.
   */
  const loadStaff = async () => {
    if (!getStoredToken()) return;
    // Staff list is OWNER/MANAGER-only on the server (GET /tenant/staff).
    // Avoid a 403 + "Staff list unavailable" noise for other roles.
    if (!['OWNER', 'MANAGER'].includes(String(activeRole))) {
      setStaff([]);
      setStaffLoading(false);
      setStaffError(null);
      return;
    }
    setStaffLoading(true);
    try {
      const rows = await api.listStaff();
      if (Array.isArray(rows)) setStaff(rows.map(mapStaffRow));
      setStaffError(null);
    } catch (e: any) {
      setStaffError(e?.message || 'Could not load staff from the server.');
      console.warn('loadStaff failed', e);
    } finally {
      setStaffLoading(false);
    }
  };

  /** Ingredient stock ledger — GET /tenant/inventory (manual counts, no auto depletion). */
  const loadInventory = async () => {
    if (!getStoredToken()) return;
    setInventoryLoading(true);
    const tryFetch = async () => {
      const rows = await api.listInventory();
      if (Array.isArray(rows)) setInventory(rows);
      setInventoryError(null);
    };
    try {
      await tryFetch();
    } catch {
      // One automatic retry after a short delay — network blips on mobile are common
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await tryFetch();
      } catch (e: any) {
        setInventoryError(e?.message || 'Could not load inventory from the server.');
        console.warn('loadInventory failed (retried):', e);
      }
    } finally {
      setInventoryLoading(false);
    }
  };

  /**
   * Subscription + invoices — GET /tenant/billing. A failed read never blanks what we
   * already know; it marks it stale so the billing screen can label it as last-known.
   * One automatic retry is attempted first so transient network blips don't flag stale.
   */
  const loadBilling = async () => {
    if (!getStoredToken()) return;
    const tryFetch = async () => {
      const data = await api.tenantBilling();
      setSubscription((data?.subscription as Subscription) || null);
      setInvoices(Array.isArray(data?.invoices) ? data.invoices : []);
      setBillingStale(false);
    };
    try {
      await tryFetch();
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await tryFetch();
      } catch (e: any) {
        setBillingStale(true);
        console.warn('loadBilling failed (retried):', e);
      }
    }
  };

  const loadWorkspaceData = async () => {
    if (!getStoredToken()) return;
    try {
      const [menu, orders, tables, outletsRes] = await Promise.all([
        api.tenantMenu().catch(() => null),
        api.tenantOrders().catch(() => null),
        api.tenantTables().catch(() => null),
        api.listOutlets().catch(() => null),
      ]);
      if (menu && !menuMutatingRef.current) {
        setCategories(menu.categories || []);
        setMenuItems(menu.items || []);
      }
      if (orders) setOrders(orders);
      if (tables) setTables(tables);
      if (outletsRes) setOutlets(outletsRes);
    } catch (e) {
      console.warn('loadWorkspaceData failed', e);
    }
    // Server-owned collections load on their own schedule so one failure never hides the rest.
    await Promise.all([loadStaff(), loadInventory(), loadBilling()]);
  };

  // Lightweight order-only refresh (used by POS/KDS polling so guest QR orders appear live)
  const refreshOrders = async () => {
    if (!getStoredToken()) return;
    try {
      const fresh = await api.tenantOrders();
      if (Array.isArray(fresh)) {
        setOrders(fresh);
        broadcastOrders(fresh);
      }
    } catch (e) {
      /* transient — keep last-known orders */
    }
  };

  // Session restore on mount
  React.useEffect(() => {
    (async () => {
      await refreshSession();
      // Plans and workspace data are independent of each other — fetch them together
      // so guest QR loads are not delayed by sequential round-trips.
      // Guest QR scans must open the menu as fast as possible: skip the pricing
      // plans round-trip (irrelevant without a tenant session) and the workspace
      // load (no-ops without a token). Only restore the session (fast, local-only
      // when there's no token) and let CustomerQRMenu fetch the public menu directly.
      const isGuestQr = Boolean(bootQr);
      await Promise.all([
        isGuestQr ? Promise.resolve() : loadPlansFromApi(),
        ...(IS_PLATFORM_BUILD || isGuestQr ? [] : [loadWorkspaceData()]),
      ]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live workspace sync — no manual browser refresh needed.
  // - orders refresh every 15s (guest QR + POS activity stay current)
  // - full workspace (menu/tables) every 60s
  // - immediate resync whenever the tab regains focus or becomes visible
  React.useEffect(() => {
    // Guest QR menu: never run owner workspace polling here. A signed-in operator
    // who opens a QR link would otherwise poll /tenant/* every 5s and get 403 noise
    // (wrong role/tenant for this page); guests fetch the public menu directly.
    if (!authToken || IS_PLATFORM_BUILD || bootQr) return;
    const ordersTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshOrders();
    }, 5_000);
    const workspaceTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadWorkspaceData();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshOrders();
        void loadWorkspaceData();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(ordersTimer);
      window.clearInterval(workspaceTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  // Listen for order updates broadcast from other tabs (guest QR menu, POS, KDS)
  // so this tab reflects them instantly without waiting for the poll.
  React.useEffect(() => {
    const ch = getOrderBroadcastChannel();
    if (!ch) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ROS_ORDERS_UPDATE' && Array.isArray(event.data.orders)) {
        setOrders(event.data.orders);
      }
    };
    ch.addEventListener('message', onMessage);
    return () => ch.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setOrders]);


  // Super Admin: Retry Provisioning Job — real server execution
  // (POST /api/admin/provisioning/jobs/:jobId/retry; audited and idempotent).
  // The console re-reads the queue afterwards, so the UI always shows the
  // job's actual persisted state — never a client-side guess.
  const retryProvisioningJob = async (jobId: string) => {
    setProvisioningJobs((prev) =>
      prev.map((j) =>
        j.id === jobId
          ? {
              ...j,
              status: 'PROCESSING' as const,
              attempts: j.attempts + 1,
              currentStep: 'Retrying provisioning pipeline...',
              lastError: undefined,
            }
          : j
      )
    );
    try {
      const res = await api.retryProvisioningJob(jobId);
      const job = (res as any)?.data?.job;
      if (job?.id) {
        setProvisioningJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, ...job } : j)));
      }
    } catch (e) {
      // Surface the real server error and restore honest state — the console
      // refreshes the queue right after this call either way.
      setProvisioningJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, status: 'RETRYABLE_FAILURE' as const, currentStep: 'Retry request failed.', lastError: (e as Error)?.message } : j))
      );
      throw e;
    }
  };

  // Complete clean slate: Purges all fake/demo orders, clears tables, and establishes 0-order baseline
  const clearAllDemoData = () => {
    setOrders([]);
    setTables((prev) => prev.map((t) => ({ ...t, status: 'AVAILABLE', activeOrderId: undefined })));
    clearCart();
    setAuditEvents((prev) => [
      {
        id: `aud_${Date.now()}`,
        tenantId: activeTenant.id,
        actor: currentUser.fullName,
        action: 'DATA_PURGED',
        entityType: 'System',
        entityId: 'root',
        details: 'Purged all demo orders and freed all tables to establish clean production state.',
        timestamp: new Date().toISOString(),
      },
      ...prev,
    ]);
  };

  const resetToDefault = () => {
    setActiveTenant(INITIAL_TENANT);
    setTables(INITIAL_TABLES);
    setMenuItems(INITIAL_MENU_ITEMS);
    setOrders(INITIAL_ORDERS);
    setProvisioningJobs(INITIAL_PROVISIONING_JOBS);
    // subscription / invoices / inventory / staff are server-owned — they are only ever
    // seeded and refreshed from the API, so this demo reset never plants fake rows in them.
    setCurrentUser(INITIAL_USER);
    setActiveRole('OWNER');
    setCurrentScreen('home');
    clearCart();
  };

  return (
    <StoreContext.Provider
      value={{
        currentScreen,
        setCurrentScreen,
        activeRole,
        setActiveRole,
        currentUser,
        setCurrentUser,
        user: currentUser.id ? currentUser : null,
        authToken,
        authLoading,
        sessionRestored,
        authError,
        sessionError,
        memberships,
        pendingCheckoutOrder,
        getPendingCheckoutOrder: () => pendingCheckoutRef.current,
        register,
        login,
        logout,
        refreshSession,
        updateProfile,
        changePassword,
        deleteAccount,
        loadPlansFromApi,
        plansLoading,
        checkoutError,
        activeJobId,
        opsError,
        opsBusy,
        clearOpsError,
        plans,
        activeTenant,
        setActiveTenant,
        switchTenant,
        outlets,
        tables,
        categories,
        menuItems,
        orders,
        subscription,
        invoices,
        billingStale,
        provisioningJobs,
        auditEvents,
        inventory,
        inventoryLoading,
        inventoryError,
        staff,
        staffLoading,
        staffError,
        updateInventoryStock,
        addInventoryItem,
        inviteStaff,
        removeStaff,
        addTable,
        deleteTable,
        addOutlet,
        deleteOutlet,
        updateOutlet,        updateTenantTaxSettings,
        selectedTableId,
        setSelectedTableId,
        posCart,
        addToCart,
        removeFromCart,
        updateCartQuantity,
        clearCart,
        placeOrder,
        settleOrder,
        confirmOrderPayment,
        refreshOrders,
        qrPublic,
        setQrPublic,
        updateOrderStatus,
        toggleItemAvailability,
        addMenuItem,
        updateMenuItem,
        deleteMenuItem,
        updateTenantProfile,
        platformConfig,
        updatePlatformConfig,
        selectedPlan,
        setSelectedPlan,
        billingInterval,
        setBillingInterval,
        runCheckoutAndProvisioning,
        retryProvisioningJob,
        resetToDefault,
        clearAllDemoData,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
}
