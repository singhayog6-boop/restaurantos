/**
 * RestaurantOS — Type Definitions & Domain Contracts
 */

export type Role = 'OWNER' | 'MANAGER' | 'CASHIER' | 'KITCHEN_STAFF' | 'INVENTORY_MGR' | 'SUPER_ADMIN';

export type SubscriptionStatus =
  | 'PENDING'
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'GRACE_PERIOD'
  | 'SUSPENDED'
  | 'CANCEL_SCHEDULED'
  | 'CANCELLED'
  | 'EXPIRED';

export type OrderStatus =
  | 'PLACED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';

export type PaymentMethod = 'CASH' | 'CARD' | 'UPI_QR' | 'NET_BANKING';

export type ProvisioningStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'RETRYABLE_FAILURE'
  | 'PERMANENT_FAILURE';

export type DietaryType = 'VEG' | 'NON_VEG' | 'VEGAN';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'BILL_PRINTED';

export type BillingInterval = 'MONTHLY' | 'ANNUAL';

/**
 * DPDP Act 2023 consent record captured on the signup form (and by the customer QR menu).
 * `necessary` is the only required purpose; the rest are opt-in tick boxes.
 */
export interface ConsentGranted {
  necessary: boolean;
  analytics: boolean;
  marketing: boolean;
  profile: boolean;
  timestamp: number;
}

export interface Plan {
  id: string;
  name: string;
  badge?: string;
  description: string;
  priceMonthlyMinor: number; // in paise (e.g. 149900 = ₹1,499)
  priceAnnualMinor: number;  // in paise (e.g. 1499000 = ₹14,990)
  currency: string;
  maxOutlets: number;
  maxStaff: number;
  kdsStationsLimit: number;
  inventoryTier: 'BASIC' | 'ADVANCED' | 'ENTERPRISE';
  reportsTier: 'DAILY' | 'ADVANCED' | 'CUSTOM_BI';
  features: string[];
  recommended?: boolean;
}

export interface User {
  passwordHash?: string;
  id: string;
  email: string;
  fullName: string;
  phone: string;
  isPlatformAdmin?: boolean;
  avatarUrl?: string;
  /** Account creation timestamp — drives the Super Admin signups list (date + time). */
  createdAt?: string;
  /** Set when a platform operator suspends the account. Suspended accounts cannot sign in. */
  suspendedAt?: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string;
  currency: string;
  timezone: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  taxGstin?: string;
  /** Optional per-tenant F&B tax rate override (percent, 0-100). Falls back to CONFIG.restaurantTaxRatePercent */
  taxRatePercent?: number;
  address?: string;
  phone?: string;
  createdAt: string;

  // Customer Page & Storefront Customization
  /** Optional custom domain for the public QR menu (e.g. menu.restaurant.com) */
  customDomain?: string;
  tagline?: string;
  bannerUrl?: string;
  logoUrl?: string;
  brandColor?: string;
  announcement?: string;
  announcementActive?: boolean;
  story?: string;
  openingHours?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  instagram?: string;
  googleMapsUrl?: string;
  themeStyle?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate' | 'violet';

  /** Owner-managed promo codes redeemable on guest QR orders & POS tickets */
  coupons?: TenantCoupon[];
  instagramUrl?: string;
  instagramQrUrl?: string;
  googleReviewUrl?: string;
  googleReviewQrUrl?: string;
  /** External ordering link shown in the guest QR "Order on Zomato" menu entry */
  zomatoUrl?: string;
  /** External ordering link shown in the guest QR "Order on Swiggy" menu entry */
  swiggyUrl?: string;
  /** Owner-managed promotions shown on the guest storefront */
  promotions?: TenantCoupon[];
  contactEmail?: string;
}

/** A tenant-scoped discount code. Percent-off (integer 1-100). Server-authoritative. */
export interface TenantCoupon {
  code: string;
  percentOff: number;
  active: boolean;
  expiresAt?: string;
}

export interface PlatformConfig {
  brandName: string;
  tagline: string;
  headline: string;
  description: string;
  heroImageUrl: string;
  logoUrl: string;
  badgeText: string;
  announcement: string;
  announcementActive: boolean;
  supportEmail: string;
  supportPhone: string;
  supportHours: string;
  supportOffice: string;
  stat1Label: string;
  stat1Value: string;
  stat2Label: string;
  stat2Value: string;
  stat3Label: string;
  stat3Value: string;
  ctaText: string;
  promotionalOffer?: string;
  comparisonMatrixJson?: string;
}

export interface Outlet {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  isActive: boolean;
}

export interface RestaurantTable {
  id: string;
  tenantId: string;
  outletId: string;
  tableNumber: string;
  seatingCapacity: number;
  section: string;
  status: TableStatus;
  activeOrderId?: string;
}

export interface MenuCategory {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface MenuItem {
  id: string;
  tenantId: string;
  categoryId: string;
  name: string;
  description: string;
  priceMinor: number; // stored in paise
  dietaryType: DietaryType;
  isAvailable: boolean;
  imageUrl?: string;
  tags?: string[];
  spiceLevel?: 0 | 1 | 2 | 3;
  ingredients?: string[];
  allergens?: string[];
  portionSize?: string;
  isPopular?: boolean;
  isRecommended?: boolean;
  optionGroups?: Array<{ name: string; required: boolean; choices: Array<{ name: string; priceMinor: number }> }>;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  itemName: string;
  dietaryType: DietaryType;
  /** Historical price snapshot — never re-read from the live menu. */
  unitPriceMinor: number;
  quantity: number;
  totalMinor: number;
  notes?: string;
  kdsStatus: 'QUEUED' | 'PREPARING' | 'READY';
}

/** One entry in the persisted, per-order audit timeline (survives restarts with the order). */
export interface OrderTimelineEvent {
  at: string;
  event: 'PLACED' | 'STATUS' | 'SETTLED' | 'CANCELLED' | 'REFUNDED' | 'NOTE';
  from?: string;
  to?: string;
  actor?: string;
  detail?: string;
}

export type OrderSource = 'POS' | 'QR_GUEST';

export interface RestaurantOrder {
  id: string;
  tenantId: string;
  outletId: string;
  orderNumber: string;
  orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  /** Which surface created the order — POS terminal or guest QR menu. */
  source?: OrderSource;
  tableId?: string;
  tableNumber?: string;
  customerName?: string;
  /** Customer reference (digits only, normalized) — used for owner search + customer history. */
  customerPhone?: string;
  /** Per-device guest history token — links a guest order to this browser's order history. */
  customerHistoryToken?: string;
  items: OrderItem[];
  status: OrderStatus;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED' | 'PENDING_CONFIRMATION' | 'CAPTURED';
  paymentMethod?: PaymentMethod;
  /** Free-text reference from the payment rail (UPI ref, card last4, manual note). */
  paymentReference?: string;
  subtotalMinor: number;
  taxMinor: number; // 5% GST on restaurants
  discountMinor: number;
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
  /** Set when the order reaches COMPLETED. */
  completedAt?: string;
  /** Set when the guest/owner checked out (payment settled) the table or order. */
  checkedOutAt?: string;
  /** Set when the order is CANCELLED. */
  cancelledAt?: string;
  cancellationReason?: string;
  refund?: { at: string; reason: string; by: string };
  /** Unguessable capability token — the "receipt link" that reopens tracking without a login. */
  recoveryToken?: string;
  /** Persisted per-order audit timeline (status changes, settlement, cancellation, refund). */
  timeline?: OrderTimelineEvent[];
  elapsedMinutes?: number;
  /** Client-supplied dedupe key (max 128 chars), unique per tenant */
  idempotencyKey?: string;
  /** SHA-256 of the canonical request payload; a reused key with a different payload => 409 */
  idempotencyFingerprint?: string;
  /** Tax rate (percent) applied when the order was priced */
  taxRatePercent?: number;
  /** Tenant coupon code redeemed on this order (validated server-side) */
  couponCode?: string;
  notes?: string;
}

export interface PublicReview {
  id: string;
  tenantId: string;
  orderNumber: string;
  rating: number;
  comment: string;
  createdAt: string;
  customerName?: string | null;
}

/** A contact-us submission from the platform marketing homepage. */
export interface PlatformContact {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  subject?: string;
  message: string;
  createdAt: string;
  status: 'open' | 'done';
}

/** A review submitted on the platform marketing homepage (just name + rating + comment). */
export interface PlatformReview {
  id: string;
  name: string;
  rating: number;
  comment: string;
  createdAt: string;
  /** Last edit time (set when an account re-submits its review or an admin edits it). */
  updatedAt?: string;
  /** Set when the review was submitted by a signed-in account. */
  userId?: string;
  email?: string;
}

/**
 * A message a guest submits from the QR menu (About/contact forms land here) —
 * the restaurant owner lists and closes these in their inbox; platform branding
 * never appears around them.
 */
export interface GuestMessage {
  id: string;
  tenantId: string;
  /** CONTACT = a guest's question/request; DATA = a data-rights request. */
  kind: 'CONTACT' | 'DATA';
  topic?: string;
  message: string;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  createdAt: string;
  status?: 'open' | 'done';
}

export interface Subscription {
  id: string;
  tenantId: string;
  planId: string;
  billingInterval: BillingInterval;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  amountMinor: number;
  currency: string;
}

export interface CheckoutOrder {
  id: string;
  userId: string;
  planId: string;
  billingInterval: BillingInterval;
  restaurantName: string;
  restaurantSlug: string;
  currency: string;
  subtotalMinor: number;
  taxAmountMinor: number;
  totalAmountMinor: number;
  status: 'CREATED' | 'PENDING_REVIEW' | 'REVIEW_REJECTED' | 'PAID' | 'FAILED' | 'EXPIRED';
  createdAt: string;
  paymentMode?: 'GATEWAY' | 'MANUAL_QR';
  paymentReference?: string;
  paymentSubmittedAt?: string;
  reviewExpiresAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
}

export interface ProvisioningJob {
  id: string;
  checkoutOrderId: string;
  tenantId?: string;
  restaurantName: string;
  restaurantSlug: string;
  status: ProvisioningStatus;
  attempts: number;
  maxAttempts: number;
  stepsCompleted: string[];
  currentStep: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Invoice {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  date: string;
  amountMinor: number;
  currency: string;
  status: 'PAID' | 'OPEN' | 'VOID';
  planName: string;
  pdfUrl?: string;
  /** Free-text accounting note; editable by the platform operator (super admin). */
  notes?: string;
  /** Last time a platform operator edited this invoice. */
  updatedAt?: string;
}

export interface AuditEvent {
  id: string;
  tenantId?: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  timestamp: string;
  ip?: string;
}

export interface InventoryItem {
  id: string;
  tenantId: string;
  name: string;
  category: string;
  currentStock: number;
  unit: string; // kg, liters, units
  reorderThreshold: number;
  costPerUnitMinor: number;
  supplierName: string;
  lastUpdated: string;
  /** Optional explicit links for auto inventory deduction when orders are placed. */
  linkedMenuItemIds?: string[];
}

export interface StaffMember {
  id: string;
  tenantId: string;
  fullName: string;
  email: string;
  phone: string;
  role: Role;
  outletName: string;
  status: 'ACTIVE' | 'INVITED' | 'DISABLED';
  joinedDate: string;
}

export interface PurchaseOrder {
  id: string;
  tenantId: string;
  poNumber: string;
  supplierName: string;
  items: { itemName: string; quantity: number; unit: string; totalMinor: number }[];
  totalMinor: number;
  status: 'DRAFT' | 'SENT' | 'RECEIVED';
  createdAt: string;
}

