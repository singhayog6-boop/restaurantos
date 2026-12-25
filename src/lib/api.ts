/**
 * RestaurantOS API client
 * - Attaches Bearer token from localStorage
 * - Sends X-Tenant-Id when set
 * - Never treats client flags as payment/subscription truth
 */

export type ApiErrorBody = {
  success: false;
  error: { code: string; message: string; details?: unknown };
  meta?: { timestamp?: string; path?: string };
};

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
// The SuperAdmin app can be served from the SAME origin as the owner client
// (/platform path). Namespace its session keys so an operator login never
// overwrites a signed-in owner session in the same browser.
const TOKEN_KEY = String(import.meta.env.VITE_APP_MODE || '') === 'superadmin' ? 'ros_platform_token' : 'ros_access_token';
const TENANT_KEY = String(import.meta.env.VITE_APP_MODE || '') === 'superadmin' ? 'ros_platform_tenant_id' : 'ros_tenant_id';

export type PublicMenuRestaurant = {
  name: string;
  slug: string;
  currency: string;
  // The server copies these straight from the tenant record, where they are all
  // optional — a restaurant that never filled its profile returns undefined here.
  // The type mirrors that reality so callers must null-check before rendering.
  address?: string;
  phone?: string;
  tagline?: string;
  bannerUrl?: string;
  story?: string;
  openingHours?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  instagram?: string;
  instagramUrl?: string;
  instagramQrUrl?: string;
  googleReviewUrl?: string;
  googleReviewQrUrl?: string;
  zomatoUrl?: string;
  swiggyUrl?: string;
  announcement?: string;
  announcementActive?: boolean;
  termsAndConditions?: string;
  taxRatePercent?: number;
  taxGstin?: string;
  googleMapsUrl?: string;
  logoUrl?: string;
  contactEmail?: string;
  promotions?: Array<{ code: string; percentOff: number; active: boolean; expiresAt?: string }>;
};

export type PublicMenuDto = {
  restaurant: PublicMenuRestaurant;
  categories: any[];
  items: any[];
  tables: Array<{ tableNumber: string }>;
};

export type PublicOrderReceiptDto = {
  orderNumber: string;
  tableNumber: string;
  status: string;
  paymentStatus: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  couponCode: string | null;
  customerName: string | null;
  recoveryToken: string;
  estimatedMinutes: number;
  items: Array<{ itemName: string; quantity: number; kdsStatus: string; totalMinor: number }>;
  paymentMethod?: string;
};

export type CustomerOrderHistoryDto = {
  orderNumber: string;
  status: string;
  paymentStatus: string;
  /** Present when the order was paid through a channel (UPI / CARD / CASH...). */
  paymentMethod?: string | null;
  orderType: string;
  source: string;
  tableNumber: string;
  restaurantSlug: string;
  restaurantName: string;
  recoveryToken: string | null;
  customerName: string | null;
  items: Array<{ itemName: string; quantity: number; kdsStatus: string }>;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  taxRatePercent: number;
  totalMinor: number;
  currency: string;
  couponCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PublicReviewDto = {
  id: string;
  rating: number;
  comment: string;
  createdAt: string;
  customerName?: string | null;
};

export type PublicServiceRequestDto = {
  id: string;
  type: 'CONTACT' | 'PRIVACY' | 'WAITER';
  status: string;
  restaurantSlug: string;
  tableNumber?: string;
  customerName?: string;
  message?: string;
  createdAt: string;
};

/** Guest message from the QR menu contact form — read by the owner's inbox. */
export type GuestMessageDto = {
  id: string;
  tenantId: string;
  kind: 'CONTACT' | 'DATA';
  topic?: string;
  message: string;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  createdAt: string;
  status?: 'open' | 'done';
};

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export function getStoredTenantId(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export function setStoredTenantId(tenantId: string | null) {
  try {
    if (tenantId) localStorage.setItem(TENANT_KEY, tenantId);
    else localStorage.removeItem(TENANT_KEY);
  } catch {
    /* ignore */
  }
}

type RequestOpts = {
  method?: string;
  body?: unknown;
  token?: string | null;
  tenantId?: string | null;
  auth?: boolean; // default true for non-GET public endpoints — caller decides
};

export async function apiRequest<T = unknown>(path: string, opts: RequestOpts = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  const token = opts.token !== undefined ? opts.token : getStoredToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const tenantId = opts.tenantId !== undefined ? opts.tenantId : getStoredTenantId();
  if (tenantId) headers['X-Tenant-Id'] = tenantId;

  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  const res = await fetch(`${API_BASE_URL}/api${path}`, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers,
    body,
  });

  let json: any = null;
  const text = await res.text();
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiError(res.status, 'INVALID_RESPONSE', 'Server returned non-JSON response');
    }
  }

  if (!res.ok || json?.success === false) {
    const code = json?.error?.code || 'HTTP_ERROR';
    const message = json?.error?.message || res.statusText || 'Request failed';
    throw new ApiError(res.status, code, message, json?.error?.details);
  }

  return (json?.data !== undefined ? json.data : json) as T;
}

// ---- Typed helpers ----

export const api = {
  register: (body: { email: string; fullName: string; password: string; phone?: string; consent?: { necessary: boolean; analytics: boolean; marketing: boolean; profile: boolean; timestamp: number } }) =>
    apiRequest<{ user: any; token: string; memberships: any[] }>('/auth/register', {
      method: 'POST',
      body,
      token: null,
    }),

  login: (body: { email: string; password: string }) =>
    apiRequest<{ user: any; token: string; memberships: any[] }>('/auth/login', {
      method: 'POST',
      body,
      token: null,
    }),

  me: () => apiRequest<{ user: any; memberships: any[] }>('/auth/me'),

  logout: () => apiRequest('/auth/logout', { method: 'POST' }),

  updateProfile: (body: { fullName?: string; phone?: string }) =>
    apiRequest<any>('/auth/profile', { method: 'PATCH', body }),

  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ changed: boolean }>('/auth/change-password', { method: 'POST', body }),

  /**
   * Password reset, step 1 — the server always answers the same way (no account
   * enumeration). This build has no mail transport: the reset token is written to the
   * SERVER CONSOLE (`[AUTH] Password reset token for …`), so the UI must say that
   * rather than claim "check your inbox".
   */
  requestPasswordReset: (body: { email: string }) =>
    apiRequest<{ message: string; serviceAvailable?: boolean }>('/auth/password-reset/request', {
      method: 'POST',
      body,
      token: null,
      tenantId: null,
    }),

  /** Password reset, step 2 — exchanges a single-use token (valid 1h) for a new password. */
  confirmPasswordReset: (body: { token: string; newPassword: string }) =>
    apiRequest<{ message: string }>('/auth/password-reset/confirm', {
      method: 'POST',
      body,
      token: null,
      tenantId: null,
    }),

  deleteAccount: () =>
    apiRequest<{ ok: boolean }>('/auth/delete-account', { method: 'DELETE' }),

  listPlans: () => apiRequest<any[]>('/plans', { token: null }),

  createCheckoutOrder: (body: {
    planId: string;
    billingInterval: 'MONTHLY' | 'ANNUAL';
    restaurantName: string;
    restaurantSlug: string;
    userEmail?: string;
    paymentMode?: 'GATEWAY' | 'MANUAL_QR';
  }) =>
    apiRequest<{
      orderId: string;
      restaurantName: string;
      restaurantSlug: string;
      subtotalMinor: number;
      taxAmountMinor: number;
      totalAmountMinor: number;
      currency: string;
      provider: string;
      providerOrderId: string;
      status: string;
      paymentMode?: 'GATEWAY' | 'MANUAL_QR';
      manualPayment?: { qrImageUrl: string; upiId: string } | null;
    }>('/checkout/create-order', { method: 'POST', body }),

  /** Fetch a checkout order's current status (used by checkout wizard to poll/create-order result). */
  getCheckoutOrder: (orderId: string) =>
    apiRequest<any>(`/checkout/orders/${encodeURIComponent(orderId)}`),

  submitManualPayment: (body: { orderId: string; paymentReference: string }) =>
    apiRequest<{ orderId: string; status: string; paymentSubmittedAt: string; reviewExpiresAt: string }>('/payments/manual-submit', { method: 'POST', body }),

  manualPaymentStatus: (orderId: string) => apiRequest<any>(`/payments/manual-status/${encodeURIComponent(orderId)}`),

  getManualPaymentSettings: () => apiRequest<{ upiId: string; qrImageUrl: string; updatedAt?: string }>('/admin/manual-payment-settings'),

  saveManualPaymentSettings: (body: { upiId: string; qrImageUrl: string }) =>
    apiRequest<{ upiId: string; qrImageUrl: string; updatedAt?: string }>('/admin/manual-payment-settings', { method: 'PUT', body }),

  getPlatformHealth: () => apiRequest<any>('/admin/health'),

  /** Public liveness probe (GET /api/health) — safe for any signed-in role. */
  health: () => apiRequest<any>('/health', { token: null, tenantId: null }),

  /** Superadmin: retry a failed provisioning job — real server execution, idempotent. */
  retryProvisioningJob: (jobId: string) =>
    apiRequest<any>(`/admin/provisioning/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }),

  /** Superadmin: browse issued tax invoices (optionally per tenant), newest first. */
  listAdminInvoices: (tenantId?: string) =>
    apiRequest<any[]>(`/admin/invoices${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''}`),

  /** Superadmin: edit an issued invoice's details (number, date, amount, currency, status, plan, notes). */
  updateInvoice: (invoiceId: string, patch: Record<string, unknown>) =>
    apiRequest<any>(`/admin/invoices/${encodeURIComponent(invoiceId)}`, { method: 'PUT', body: patch }),

  getPlatformAnalytics: () =>
    apiRequest<{
      totals: {
        tenants: number;
        activeTenants: number;
        activeSubscriptions: number;
        orders: number;
        paidOrders: number;
        revenueMinor: number;
        taxMinor: number;
      };
      statusBreakdown: Record<string, number>;
      typeBreakdown: Record<string, number>;
      revenueTrend: Array<{ date: string; revenueMinor: number; orders: number }>;
      topRestaurants: Array<{ id: string; name: string; slug: string; status: string; revenueMinor: number; orders: number }>;
    }>('/admin/analytics'),

  listPlatformTenants: () => apiRequest<any[]>('/admin/tenants'),
  listPlatformUsers: () => apiRequest<any[]>('/admin/users'),

  // Signups — full signup ledger (date + time + restaurant details) with suspend/delete.
  listSignups: () => apiRequest<any>('/admin/signups'),
  setSignupStatus: (tenantId: string, status: 'ACTIVE' | 'SUSPENDED') =>
    apiRequest<any>(`/admin/signups/${encodeURIComponent(tenantId)}/status`, { method: 'PATCH', body: { status } }),
  deleteSignup: (tenantId: string) =>
    apiRequest<any>(`/admin/signups/${encodeURIComponent(tenantId)}`, { method: 'DELETE' }),
  setSignupAccountStatus: (userId: string, suspended: boolean) =>
    apiRequest<any>(`/admin/signups/account/${encodeURIComponent(userId)}/status`, { method: 'PATCH', body: { suspended } }),
  deleteSignupAccount: (userId: string) =>
    apiRequest<any>(`/admin/signups/account/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  // Super Admin Feature Pack
  getRevenue: () => apiRequest<any>('/admin/revenue'),
  getTenantHealth: () => apiRequest<any>('/admin/tenant-health'),
  getFeatureFlags: () => apiRequest<any[]>('/admin/feature-flags'),
  saveFeatureFlag: (body: Record<string, unknown>) => apiRequest<any>('/admin/feature-flags', { method: 'POST', body }),
  deleteFeatureFlag: (key: string, tenantId?: string) => apiRequest<any>(`/admin/feature-flags/${encodeURIComponent(key)}${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''}`, { method: 'DELETE' }),
  getSupportTickets: () => apiRequest<any[]>('/admin/support-tickets'),
  createSupportTicket: (body: Record<string, unknown>) => apiRequest<any>('/admin/support-tickets', { method: 'POST', body }),
  updateSupportTicket: (id: string, body: Record<string, unknown>) => apiRequest<any>(`/admin/support-tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  getBillingRecon: () => apiRequest<any>('/admin/billing-reconciliation'),
  getUsageAnalytics: () => apiRequest<any>('/admin/usage-analytics'),
  listBackups: () => apiRequest<any>('/admin/backups'),
  createBackup: () => apiRequest<any>('/admin/backups', { method: 'POST' }),
  getRateLimits: () => apiRequest<any>('/admin/rate-limits'),
  impersonateTenant: (tenantId: string) => apiRequest<any>(`/admin/impersonate/${encodeURIComponent(tenantId)}`, { method: 'POST' }),
  getChangelog: () => apiRequest<any[]>('/admin/changelog'),
  createChangelog: (body: Record<string, unknown>) => apiRequest<any>('/admin/changelog', { method: 'POST', body }),
  deleteChangelog: (id: string) => apiRequest<any>(`/admin/changelog/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getTenantDomains: () => apiRequest<any[]>('/admin/tenant-domains'),
  updateTenantDomain: (tenantId: string, body: Record<string, unknown>) => apiRequest<any>(`/admin/tenant-domains/${encodeURIComponent(tenantId)}`, { method: 'PATCH', body }),

  listPlatformPlans: () => apiRequest<any[]>('/admin/plans'),

  createPlan: (plan: Record<string, unknown>) =>
    apiRequest<any>('/admin/plans', { method: 'POST', body: plan }),

  updatePlan: (planId: string, patch: Record<string, unknown>) =>
    apiRequest<any>(`/admin/plans/${encodeURIComponent(planId)}`, { method: 'PATCH', body: patch }),

  deletePlan: (planId: string) =>
    apiRequest<any>(`/admin/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' }),

  /** Superadmin: list all tenant subscriptions (typed helper replacing raw apiRequest). */
  listPlatformSubscriptions: () => apiRequest<any[]>('/admin/subscriptions'),

  /** Superadmin: read the persisted platform CMS/config. */
  getPlatformConfig: () => apiRequest<any>('/admin/platform-config'),

  /** Superadmin: update the persisted platform CMS/config. */
  savePlatformConfig: (body: Record<string, unknown>) =>
    apiRequest<any>('/admin/platform-config', { method: 'PATCH', body }),

  deletePlatformTenant: (tenantId: string, confirmation: string) =>
    apiRequest<any>(`/admin/tenants/${encodeURIComponent(tenantId)}/data`, { method: 'DELETE', body: { confirmation } }),

  /**
   * Super Admin assigns a paid plan to a tenant (offline payment recorded outside
   * the app). Activates the subscription and issues a PAID tax invoice server-side.
   */
  assignTenantSubscription: (tenantId: string, body: { planId: string; billingInterval: 'MONTHLY' | 'ANNUAL' }) =>
    apiRequest<{ subscription: any; invoice: any; invoiceIssued: boolean }>(
      `/admin/tenants/${encodeURIComponent(tenantId)}/subscription`,
      { method: 'POST', body }
    ),

  wipePlatformRestaurantData: (confirmation: string) =>
    apiRequest<any>('/admin/restaurant-data', { method: 'DELETE', body: { confirmation } }),

  clearCurrentRestaurantOperationalData: (confirmation: string, types?: string[]) =>
    apiRequest<any>('/tenant/data/operational', { method: 'DELETE', body: { confirmation, types } }),

  listManualPayments: () => apiRequest<any[]>('/admin/manual-payments'),

  approveManualPayment: (orderId: string, note?: string) =>
    apiRequest<any>(`/admin/manual-payments/${encodeURIComponent(orderId)}/approve`, { method: 'POST', body: { note } }),

  rejectManualPayment: (orderId: string, note: string) =>
    apiRequest<any>(`/admin/manual-payments/${encodeURIComponent(orderId)}/reject`, { method: 'POST', body: { note } }),

  sandboxSign: (body: { orderId: string; providerPaymentId: string; providerOrderId?: string }) =>
    apiRequest<{ providerSignature: string; providerOrderId: string }>('/payments/sandbox/sign', {
      method: 'POST',
      body,
    }),

  verifyPayment: (body: {
    orderId: string;
    providerPaymentId: string;
    providerSignature: string;
    providerOrderId?: string;
  }) =>
    apiRequest<{
      paymentStatus: string;
      orderStatus: string;
      jobId: string | null;
      jobStatus: string | null;
    }>('/payments/verify', { method: 'POST', body, token: null }),

  provisioningStatus: (jobId: string) =>
    apiRequest<{
      id: string;
      status: string;
      attempts: number;
      maxAttempts: number;
      stepsCompleted: string[];
      currentStep: string;
      tenantId?: string;
      restaurantSlug: string;
      lastError?: string;
      updatedAt: string;
    }>(`/provisioning/${jobId}/status`, { token: null }),

  publicMenu: (slug: string) => apiRequest<any>(`/public/menu/${slug}`, { token: null }),

  // Public order tracking by receipt token (order number), scoped to a restaurant slug.
  publicOrderByToken: (slug: string, token: string) =>
    apiRequest<any>(`/public/orders/${encodeURIComponent(slug)}/${encodeURIComponent(token.trim().toUpperCase())}`, {
      token: null,
      tenantId: null,
    }),

  /** Guest declares "I've paid at the counter" → order awaits staff confirmation in the POS. */
  publicDeclarePayment: (slug: string, token: string) =>
    apiRequest<any>(`/public/orders/${encodeURIComponent(slug)}/${encodeURIComponent(token.trim().toUpperCase())}/declare-payment`, {
      method: 'POST',
      body: {},
      token: null,
      tenantId: null,
    }),

  // Guest QR order (unauthenticated, server-priced). Returns a lightweight confirmation payload.
  publicValidateCoupon: (slug: string, body: { couponCode: string; subtotalMinor: number }) =>
    apiRequest<{ valid: boolean; code?: string; percentOff?: number; discountMinor: number }>(
      `/public/coupons/${encodeURIComponent(slug)}/validate`,
      { method: 'POST', body, token: null, tenantId: null }
    ),

  publicPlaceOrder: (
    slug: string,
    body: {
      tableNumber: string;
      items: Array<{ menuItemId: string; quantity: number }>;
      couponCode?: string;
      notes?: string;
      idempotencyKey?: string;
      customerName?: string;
      customerPhone?: string;
      customerHistoryToken?: string;
    }
  ) =>
    apiRequest<any>(`/public/orders/${encodeURIComponent(slug)}`, {
      method: 'POST',
      body,
      token: null,
      tenantId: null,
    }),

  /** Reopen an order from its capability receipt link (no login, no order number). */
  publicOrderRecover: (token: string) =>
    apiRequest<any>(`/public/orders/recover/${encodeURIComponent(token)}`, { token: null, tenantId: null }),

  /** Per-device guest order history — orders placed from this browser for this restaurant. */
  publicCustomerOrderHistory: (slug: string, token: string) =>
    apiRequest<any[]>(`/public/orders/history/${encodeURIComponent(slug)}?token=${encodeURIComponent(token)}`),

  /** Public guest reviews for a restaurant menu. */
  publicReviews: (slug: string) =>
    apiRequest<any[]>(`/public/reviews/${encodeURIComponent(slug)}`),

  /** Anonymous menu analytics tracking (opt-in via guest consent). */
  publicTrackMenuEvent: (_slug: string, body: { event: string; itemIds?: string[] }) =>
    apiRequest<any>(`/public/analytics/track`, { method: 'POST', body, token: null, tenantId: null }),

  platformContact: (body: { name: string; phone: string; email: string; subject?: string; message: string }) =>
    apiRequest<any>(`/public/contact`, { method: 'POST', body, token: null, tenantId: null }),

  /** Platform marketing homepage: read the persisted CMS config (support contact, announcement, etc.). */
  platformConfigPublic: () =>
    apiRequest<any>(`/public/platform-config`, { token: null, tenantId: null }),

  /** Platform marketing homepage: list published reviews (sends the session token when present so the author sees `isMine`). */
  platformReviews: () =>
    apiRequest<any[]>(`/public/reviews`, { tenantId: null }),

  /** Platform marketing homepage: submit a review (name from account). */
  platformSubmitReview: (body: { rating: number; comment?: string }) =>
    apiRequest<any>(`/public/reviews`, { method: 'POST', body }),

  /** SSRF-safe image proxy for guest-uploaded menu/banner images. */
  publicImageProxy: (src: string) =>
    apiRequest<any>(`/public/image-proxy?src=${encodeURIComponent(src)}`, { token: null, tenantId: null }),

  /** Submit a guest rating/review for a placed order. */
  publicSubmitReview: (slug: string, body: { orderNumber: string; rating: number; comment: string; customerName?: string }) =>
    apiRequest<any>(`/public/orders/${encodeURIComponent(slug)}/reviews`, { method: 'POST', body, token: null, tenantId: null }),

  /** Guest contact / privacy / waiter service requests from the QR menu. */
  publicSubmitServiceRequest: (slug: string, body: { type: string; tableNumber?: string; tableToken?: string; name?: string; email?: string; phone?: string; message?: string }) =>
    apiRequest<{ id: string; type: string; status: string; restaurantSlug: string; createdAt: string }>(
      '/public/service-requests',
      { method: 'POST', body: { slug, ...body }, token: null, tenantId: null },
    ),

  // Coupon codes (owner-managed)
  listCoupons: () => apiRequest<Array<{ code: string; percentOff: number; active: boolean; expiresAt?: string }>>('/tenant/coupons'),
  createCoupon: (body: { code: string; percentOff: number; expiresAt?: string }) =>
    apiRequest<any>('/tenant/coupons', { method: 'POST', body }),
  deleteCoupon: (code: string) =>
    apiRequest<any>(`/tenant/coupons/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  tenantMenu: () => apiRequest<{ categories: any[]; items: any[] }>('/tenant/menu'),

  createMenuCategory: (body: { name: string; sortOrder?: number }) =>
    apiRequest<any>('/tenant/menu/categories', { method: 'POST', body }),

  updateMenuCategory: (id: string, body: { name?: string; sortOrder?: number; isActive?: boolean }) =>
    apiRequest<any>(`/tenant/menu/categories/${encodeURIComponent(id)}`, { method: 'PATCH', body }),

  deleteMenuCategory: (id: string) =>
    apiRequest<any>(`/tenant/menu/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createMenuItem: (body: {
    categoryId: string;
    name: string;
    description?: string;
    priceMinor: number;
    dietaryType?: string;
    imageUrl?: string;
    tags?: string[];
    optionGroups?: Array<{ name: string; required: boolean; choices: Array<{ name: string; priceMinor: number }> }>;
  }) => apiRequest<any>('/tenant/menu/items', { method: 'POST', body }),

  updateMenuItem: (id: string, body: Record<string, unknown>) =>
    apiRequest<any>(`/tenant/menu/items/${id}`, { method: 'PATCH', body }),

  setMenuItemAvailability: (id: string, isAvailable?: boolean) =>
    apiRequest<any>(`/tenant/menu/items/${id}/availability`, {
      method: 'PATCH',
      body: isAvailable === undefined ? {} : { isAvailable },
    }),

  deleteMenuItem: (id: string) =>
    apiRequest<any>(`/tenant/menu/items/${id}`, { method: 'DELETE' }),

  tenantOrders: (status?: string) =>
    apiRequest<any[]>(status ? `/tenant/orders?status=${encodeURIComponent(status)}` : '/tenant/orders'),

  createOrder: (body: {
    orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
    tableId?: string | null;
    items: Array<{ menuItemId: string; quantity: number; notes?: string }>;
    idempotencyKey?: string;
    couponCode?: string;
    notes?: string;
    customerName?: string;
    customerPhone?: string;
  }) => apiRequest<any>('/tenant/orders', { method: 'POST', body }),

  updateOrderStatus: (id: string, status: string, reason?: string) =>
    apiRequest<any>(`/tenant/orders/${id}/status`, { method: 'PATCH', body: { status, reason } }),

  settleOrder: (id: string, paymentMethod: string, paymentReference?: string, confirm = true) =>
    apiRequest<any>(`/tenant/orders/${id}/settle`, { method: 'POST', body: { paymentMethod, paymentReference, paymentConfirmed: confirm } }),

  /** POS decision on an order awaiting payment confirmation (approve → PAID, send back → UNPAID). */
  confirmOrderPayment: (id: string, approve: boolean) =>
    apiRequest<any>(`/tenant/orders/${id}/confirm-payment`, { method: 'POST', body: { approve } }),

  /** Refund a settled order (owner/manager). Idempotent on the server. */
  refundOrder: (id: string, reason: string) =>
    apiRequest<any>(`/tenant/orders/${id}/refund`, { method: 'POST', body: { reason } }),

  /** Owner Orders workspace: server-side search + filters + pagination (keeps meta). */
  tenantOrdersSearch: async (params: {
    search?: string;
    status?: string;
    paymentStatus?: string;
    source?: string;
    orderType?: string;
    outletId?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ rows: any[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }> => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
    const qs = q.toString();
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getStoredToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const tenantId = getStoredTenantId();
    if (tenantId) headers['X-Tenant-Id'] = tenantId;
    const res = await fetch(`${API_BASE_URL}/api/tenant/orders/search${qs ? `?${qs}` : ''}`, { headers });
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.success === false) {
      throw new ApiError(res.status, json?.error?.code || 'SEARCH_FAILED', json?.error?.message || 'Order search failed.');
    }
    return { rows: json.data || [], meta: json.meta || { page: 1, pageSize: 25, total: (json.data || []).length, totalPages: 1 } };
  },

  /** Full order detail incl. persisted per-order timeline. */
  tenantOrderDetail: (id: string) =>
    apiRequest<any>(`/tenant/orders/${encodeURIComponent(id)}/detail`),

  /** Owner reports (server-computed from persisted orders). */
  reportsSummary: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return apiRequest<any>(`/tenant/reports/summary${qs ? `?${qs}` : ''}`);
  },

  /** Probe a dish-photo link before publishing (soft check — never blocks a save). */
  checkMenuImageUrl: (url: string) =>
    apiRequest<any>(`/tenant/menu/image-check?url=${encodeURIComponent(url)}`),

  /** Day-end closing sheet (Z-Report) for one business day. */  dayEndReport: (date?: string, outletId?: string) => {
    const q = new URLSearchParams();
    if (date) q.set('date', date);
    if (outletId) q.set('outletId', outletId);
    const qs = q.toString();
    return apiRequest<any>(`/tenant/reports/day-end${qs ? `?${qs}` : ''}`);
  },
  closeDayEnd: (body: { date: string; openingCashMinor: number; countedCashMinor: number; notes?: string }) =>
    apiRequest<any>('/tenant/reports/day-end/close', { method: 'POST', body }),
  dayEndCsv: async (date?: string): Promise<string> => {
    const headers: Record<string, string> = {};
    const token = getStoredToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const tenantId = getStoredTenantId();
    if (tenantId) headers['X-Tenant-Id'] = tenantId;
    const q = date ? `?date=${encodeURIComponent(date)}` : '';
    const res = await fetch(`${API_BASE_URL}/api/tenant/reports/day-end/csv${q}`, { headers });
    if (!res.ok) throw new ApiError(res.status, 'CSV_EXPORT_FAILED', `Day-end CSV export failed (HTTP ${res.status}).`);
    return res.text();
  },

  /** CSV export — returns raw text (not JSON), auth still via Bearer + tenant header. */
  reportsCsv: async (): Promise<string> => {
    const headers: Record<string, string> = {};
    const token = getStoredToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const tenantId = getStoredTenantId();
    if (tenantId) headers['X-Tenant-Id'] = tenantId;
    const res = await fetch(`${API_BASE_URL}/api/tenant/reports/sales.csv`, { headers });
    if (!res.ok) throw new ApiError(res.status, 'CSV_EXPORT_FAILED', `CSV export failed (HTTP ${res.status}).`);
    return res.text();
  },

  tenantTables: () => apiRequest<any[]>('/tenant/tables'),

  createTable: (body: { tableNumber: string; seatingCapacity: number; section?: string; outletId?: string }) =>
    apiRequest<any>('/tenant/tables', { method: 'POST', body }),

  deleteTable: (id: string) => apiRequest<any>(`/tenant/tables/${id}`, { method: 'DELETE' }),

  // Outlets (multi-location, plan-limited)
  listOutlets: () => apiRequest<any[]>('/tenant/outlets'),

  createOutlet: (body: { name: string; address?: string; phone?: string }) =>
    apiRequest<any>('/tenant/outlets', { method: 'POST', body }),

  deleteOutlet: (id: string) => apiRequest<any>(`/tenant/outlets/${id}`, { method: 'DELETE' }),

  updateOutlet: (id: string, body: { name?: string; address?: string; phone?: string }) =>
    apiRequest<any>(`/tenant/outlets/${id}`, { method: 'PATCH', body }),

  // Storefront profile (branding / customer-page customization) — persisted server-side
  tenantProfile: () => apiRequest<any>('/tenant/profile'),

  updateTenantProfile: (body: Record<string, unknown>) =>
    apiRequest<any>('/tenant/profile', { method: 'PATCH', body }),

  // Guest messages — the "Contact us" form on the QR menu lands here; the
  // restaurant owner reads and closes them from the dashboard inbox.
  listGuestMessages: () => apiRequest<GuestMessageDto[]>('/tenant/guest-messages'),

  setGuestMessageStatus: (id: string, status: 'open' | 'done') =>
    apiRequest<{ id: string; status: 'open' | 'done' }>(`/tenant/guest-messages/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: { status },
    }),

  // Tax settings (rate + tax ID / GSTIN)
  getTaxSettings: () => apiRequest<{ taxRatePercent: number; usesTenantOverride: boolean }>('/tenant/settings/tax'),

  updateTaxSettings: (body: { taxRatePercent: number | null }) =>
    apiRequest<{ taxRatePercent: number; usesTenantOverride: boolean }>('/tenant/settings/tax', {
      method: 'PATCH',
      body,
    }),

  /**
   * Staff & RBAC — server routes: GET/POST/DELETE /tenant/staff (tenant.routes.ts).
   * GET requires OWNER or MANAGER; POST and DELETE are OWNER-only.
   * Rows come back as `{ membershipId, role, user }` (user has no password hash).
   */
  listStaff: () =>
    apiRequest<Array<{ membershipId: string; role: string; user: { id: string; email: string; fullName: string; phone?: string; isPlatformAdmin?: boolean } }>>(
      '/tenant/staff'
    ),

  inviteStaff: (body: {
    email: string;
    fullName: string;
    phone?: string;
    role: 'MANAGER' | 'CASHIER' | 'KITCHEN_STAFF' | 'INVENTORY_MGR';
    /** Required only when the email has no account yet (12-128 chars). */
    password?: string;
  }) =>
    apiRequest<{ membershipId: string; role: string; user: any }>('/tenant/staff', {
      method: 'POST',
      body,
    }),

  removeStaff: (membershipId: string) =>
    apiRequest<{ membershipId: string; removed: boolean }>(
      `/tenant/staff/${encodeURIComponent(membershipId)}`,
      { method: 'DELETE' }
    ),

  /**
   * Inventory — persisted on the tenant record (owner/manager/inventory-lead managed).
   * Stock is maintained by hand: there is no automatic recipe depletion on the server.
   */
  listInventory: () => apiRequest<any[]>('/tenant/inventory'),

  createInventoryItem: (body: {
    name: string;
    category?: string;
    unit?: string;
    currentStock?: number;
    reorderThreshold?: number;
    costPerUnitMinor?: number;
    supplierName?: string;
  }) => apiRequest<any>('/tenant/inventory', { method: 'POST', body }),

  adjustInventoryStock: (itemId: string, body: { currentStock: number }) =>
    apiRequest<any>(`/tenant/inventory/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body,
    }),

  tenantBilling: () => apiRequest<{ subscription: any; invoices: any[] }>('/tenant/billing'),

  adminTenants: () => apiRequest<any[]>('/admin/tenants'),

  adminJobs: () => apiRequest<any[]>('/admin/provisioning/jobs'),

  adminAudit: (limit = 50) => apiRequest<any[]>(`/admin/audit?limit=${limit}`),
  adminPlatformContacts: () => apiRequest<any[]>(`/admin/platform-contacts`),
  adminDeletePlatformContact: (id: string) => apiRequest<any>(`/admin/platform-contacts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  adminPlatformReviews: () => apiRequest<any[]>(`/admin/platform-reviews`),
  adminCreatePlatformReview: (body: { name: string; rating: number; comment?: string }) => apiRequest<any>(`/admin/platform-reviews`, { method: 'POST', body }),
  adminUpdatePlatformReview: (id: string, body: { name?: string; rating?: number; comment?: string }) => apiRequest<any>(`/admin/platform-reviews/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  adminDeletePlatformReview: (id: string) => apiRequest<any>(`/admin/platform-reviews/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
