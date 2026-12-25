/**
 * RestaurantOS — Durable Data Layer (File-backed + Tenant Isolation)
 * Persists to JSON files under data/ so state survives restarts.
 * Designed so a later Postgres/Prisma migration can replace the storage
 * engine while keeping the same public repository methods.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { moduleDir } from '../paths';
import {
  User,
  Tenant,
  Outlet,
  RestaurantTable,
  MenuCategory,
  MenuItem,
  RestaurantOrder,
  Subscription,
  CheckoutOrder,
  ProvisioningJob,
  AuditEvent,
  Plan,
  Invoice,
  Role,
  PublicReview,
  GuestMessage,
  PlatformContact,
  PlatformReview,
} from '../../types';
import { INITIAL_PLANS } from '../../lib/mock-data';

const __dirname = moduleDir(import.meta.url);
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '../../../data'); // <project-root>/data (was one level too high)
const DB_FILE = path.join(DATA_DIR, 'restaurantos.json');
const DB_BAK_FILE = DB_FILE + '.bak';

interface PersistedState {
  users: Record<string, User & { passwordHash?: string }>;
  tenants: Record<string, Tenant>;
  memberships: Record<string, { id: string; tenantId: string; userId: string; role: Role }>;
  outlets: Record<string, Outlet>;
  tables: Record<string, RestaurantTable>;
  categories: Record<string, MenuCategory>;
  menuItems: Record<string, MenuItem>;
  orders: Record<string, RestaurantOrder>;
  reviews: Record<string, PublicReview>;
  guestMessages: Record<string, GuestMessage>;
  platformContacts?: Record<string, PlatformContact>;
  platformReviews?: Record<string, PlatformReview>;
  plans: Record<string, Plan>;
  subscriptions: Record<string, Subscription>;
  checkoutOrders: Record<string, CheckoutOrder>;
  provisioningJobs: Record<string, ProvisioningJob>;
  invoices: Record<string, Invoice>;
  processedWebhookEvents: string[];
  auditEvents: AuditEvent[];
  passwordResetTokens: Record<string, { userId: string; expiresAt: string; used: boolean }>;
  refreshTokens: Record<string, { userId: string; expiresAt: string }>;
}

const REQUIRED_RECORDS = ['users', 'tenants', 'memberships', 'plans'] as const;
const OPTIONAL_RECORDS = [
  'outlets', 'tables', 'categories', 'menuItems', 'orders', 'reviews', 'guestMessages', 'platformContacts', 'platformReviews', 'subscriptions',
  'checkoutOrders', 'provisioningJobs', 'invoices', 'passwordResetTokens', 'refreshTokens',
] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Throws if the parsed JSON is not a structurally valid persisted state. */
export function validatePersistedState(data: unknown): PersistedState {
  if (!isPlainObject(data)) throw new Error('Persisted state is not a JSON object');
  for (const k of REQUIRED_RECORDS) {
    if (!isPlainObject(data[k])) throw new Error(`Persisted state: required record '${k}' missing or not an object`);
  }
  for (const k of OPTIONAL_RECORDS) {
    if (data[k] !== undefined && !isPlainObject(data[k])) throw new Error(`Persisted state: '${k}' is not an object`);
  }
  if (data.processedWebhookEvents !== undefined && !Array.isArray(data.processedWebhookEvents)) {
    throw new Error("Persisted state: 'processedWebhookEvents' is not an array");
  }
  if (data.auditEvents !== undefined && !Array.isArray(data.auditEvents)) {
    throw new Error("Persisted state: 'auditEvents' is not an array");
  }
  // Every record entry must itself be an object (a null/primitive entry would crash later requests)
  for (const k of [...REQUIRED_RECORDS, ...OPTIONAL_RECORDS]) {
    const rec = data[k];
    if (rec === undefined) continue;
    for (const [id, v] of Object.entries(rec as Record<string, unknown>)) {
      if (!isPlainObject(v)) throw new Error(`Persisted state: '${k}.${id}' is not an object`);
    }
  }
  return data as unknown as PersistedState;
}

function writeFileDurably(file: string, content: string) {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeSync(fd, content, 0, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function mapToRecord<T>(map: Map<string, T>): Record<string, T> {
  const obj: Record<string, T> = {};
  for (const [k, v] of map.entries()) obj[k] = v;
  return obj;
}

function recordToMap<T>(rec: Record<string, T> | undefined): Map<string, T> {
  const m = new Map<string, T>();
  if (rec) for (const [k, v] of Object.entries(rec)) m.set(k, v);
  return m;
}

class DatabaseStore {
  public users: Map<string, User & { passwordHash?: string }> = new Map();
  public tenants: Map<string, Tenant> = new Map();
  public memberships: Map<string, { id: string; tenantId: string; userId: string; role: Role }> = new Map();
  public outlets: Map<string, Outlet> = new Map();
  public tables: Map<string, RestaurantTable> = new Map();
  public categories: Map<string, MenuCategory> = new Map();
  public menuItems: Map<string, MenuItem> = new Map();
  public orders: Map<string, RestaurantOrder> = new Map();
  public reviews: Map<string, PublicReview> = new Map();
  public guestMessages: Map<string, GuestMessage> = new Map();
  public platformContacts: Map<string, PlatformContact> = new Map();
  public platformReviews: Map<string, PlatformReview> = new Map();
  public plans: Map<string, Plan> = new Map();
  public subscriptions: Map<string, Subscription> = new Map();
  public checkoutOrders: Map<string, CheckoutOrder> = new Map();
  public provisioningJobs: Map<string, ProvisioningJob> = new Map();
  public invoices: Map<string, Invoice> = new Map();
  public processedWebhookEvents: Set<string> = new Set();
  public auditEvents: AuditEvent[] = [];
  public passwordResetTokens: Map<string, { userId: string; expiresAt: string; used: boolean }> = new Map();
  public refreshTokens: Map<string, { userId: string; expiresAt: string }> = new Map();

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor() {
    ensureDataDir();
    this.load();
    if (this.plans.size === 0) this.seedPlatform();
    else this.ensureSuperAdminSeeded();
    this.ensurePlatformReviewsSeeded();
    // Periodic safety flush
    setInterval(() => this.flushIfDirty(), 5000);
  }

  /**
   * Seed the marketing homepage reviews once. They live in the database (not the
   * frontend bundle) so Super Admin can edit, delete or add to them and the
   * public homepage always renders exactly what the server returns.
   */
  private ensurePlatformReviewsSeeded() {
    if (this.platformReviews.size > 0) return;
    const seed = [
      { name: 'Rahul Sharma', rating: 5, comment: 'Amazing POS system! Billing is super fast and the kitchen display stays in sync. Highly recommended for any restaurant.', createdAt: '2026-09-12T10:00:00.000Z' },
      { name: 'Priya Patel', rating: 5, comment: 'QR menu is a game changer. Customers love scanning and ordering from their phones. Setup took under 30 minutes.', createdAt: '2026-09-18T10:00:00.000Z' },
      { name: 'Amit Kumar', rating: 4, comment: 'Great inventory management. Stock alerts saved us from running out of key ingredients during rush hours.', createdAt: '2026-09-25T10:00:00.000Z' },
      { name: 'Sneha Reddy', rating: 5, comment: 'GST reporting is accurate and the CSV export makes accounting so much easier. Support team is responsive.', createdAt: '2026-10-02T10:00:00.000Z' },
      { name: 'Vikram Singh', rating: 5, comment: 'We run three outlets and RestaurantOS handles them all seamlessly. Best investment for our restaurant chain.', createdAt: '2026-10-08T10:00:00.000Z' },
      { name: 'Anjali Desai', rating: 4, comment: 'The customer QR menu looks beautiful. Guests compliment the smooth ordering experience every day.', createdAt: '2026-10-15T10:00:00.000Z' },
      { name: 'Karthik Nair', rating: 5, comment: 'Kitchen display stations keep our kitchen organised. Order status updates in real time, no more confusion.', createdAt: '2026-10-20T10:00:00.000Z' },
      { name: 'Meera Iyer', rating: 5, comment: 'Subscription billing with manual UPI QR is convenient for Indian businesses. Invoice generation is automatic.', createdAt: '2026-10-25T10:00:00.000Z' },
    ];
    let index = 0;
    for (const item of seed) {
      index += 1;
      const id = `pr_seed_${index}`;
      this.platformReviews.set(id, { id, ...item });
    }
    this.markDirty();
  }

  private ensureSuperAdminSeeded() {
    const superAdminId = 'usr_super_admin';
    if (this.users.has(superAdminId)) return;
    const defaultPassword = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'ChangeMeNow!2026');
    if (process.env.NODE_ENV === 'production' && defaultPassword.length < 16) {
      throw new Error('Production bootstrap requires SUPER_ADMIN_BOOTSTRAP_PASSWORD with at least 16 characters. Set it before first boot.');
    }
    this.users.set(superAdminId, {
      id: superAdminId,
      email: 'admin@restaurantos.platform',
      fullName: 'Platform Super Admin',
      phone: '',
      isPlatformAdmin: true,
      passwordHash: this.hashPassword(defaultPassword),
    });
    this.logAudit({ tenantId: null as any, actor: 'system', action: 'SUPER_ADMIN_BOOTSTRAPPED', entityType: 'User', entityId: superAdminId, details: 'Missing platform operator account restored during startup.' });
    this.markDirty();
    this.flushIfDirty();
  }

  private seedPlatform() {
    // Only platform-level seed data — NO fake restaurant tenant
    INITIAL_PLANS.forEach((p) => this.plans.set(p.id, p));

    // Bootstrap Super Admin. Production must explicitly provide a strong one-time password.
    const superAdminId = 'usr_super_admin';
    if (!this.users.has(superAdminId)) {
      const defaultPassword = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'ChangeMeNow!2026');
      if (process.env.NODE_ENV === 'production' && (defaultPassword.length < 16 || defaultPassword === 'ChangeMeNow!2026')) {
        throw new Error('Production bootstrap requires SUPER_ADMIN_BOOTSTRAP_PASSWORD with at least 16 characters. Set it before first boot.');
      }
      const passwordHash = this.hashPassword(defaultPassword);
      this.users.set(superAdminId, {
        id: superAdminId,
        email: 'admin@restaurantos.platform',
        fullName: 'Platform Super Admin',
        phone: '',
        isPlatformAdmin: true,
        passwordHash,
      });
    }

    this.logAudit({
      tenantId: null as any,
      actor: 'system',
      action: 'SYSTEM_BOOTSTRAP',
      entityType: 'System',
      entityId: 'root',
      details: 'Platform seed completed (plans + super admin). No demo restaurant created.',
    });
    this.markDirty();
    this.flushIfDirty();
  }

  // --- Simple password helpers (scrypt) so we don't require bcrypt native build ---
  public hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
  }

  public verifyPassword(password: string, stored: string): boolean {
    if (typeof password !== 'string' || typeof stored !== 'string') return false;
    const separator = stored.indexOf(':');
    if (separator <= 0 || separator !== stored.lastIndexOf(':')) return false;
    const salt = stored.slice(0, separator);
    const hash = stored.slice(separator + 1);
    // scrypt hashes produced by hashPassword use a 16-byte hex salt and 64-byte hex digest.
    // Reject malformed persisted values before timingSafeEqual (which throws on unequal lengths).
    if (!/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(hash)) return false;
    try {
      const expected = Buffer.from(hash, 'hex');
      const actual = crypto.scryptSync(password, salt, 64);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  // --- Persistence ---
  /**
   * Loads persisted state.
   *  - Data file missing AND no .bak  -> first run: start empty (caller seeds).
   *  - Data file missing BUT .bak exists -> refuse to start (someone deleted/moved the live file;
   *    silently seeding would shadow recoverable data).
   *  - File unreadable / malformed JSON / invalid structure -> refuse to start, never treat as
   *    empty, never overwrite; a timestamped recovery copy is made.
   * All validation and parsing happens into locals; in-memory state is replaced only on success.
   */
  private load() {
    if (!fs.existsSync(DB_FILE)) {
      if (fs.existsSync(DB_BAK_FILE)) {
        console.error(`[DB] FATAL: ${DB_FILE} is missing but a backup exists at ${DB_BAK_FILE}. Restore it manually (or delete the .bak to confirm a fresh start).`);
        throw new Error('Database load failed: data file missing while backup exists');
      }
      return; // genuine first run
    }
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const data = validatePersistedState(JSON.parse(raw));
      const orders = recordToMap(data.orders);
      // --- commit: nothing below can throw on malformed input ---
      this.users = recordToMap(data.users);
      this.tenants = recordToMap(data.tenants);
      this.memberships = recordToMap(data.memberships);
      this.outlets = recordToMap(data.outlets);
      this.tables = recordToMap(data.tables);
      this.categories = recordToMap(data.categories);
      this.menuItems = recordToMap(data.menuItems);
      this.orders = orders;
      this.reviews = recordToMap(data.reviews);
      this.guestMessages = recordToMap(data.guestMessages);
      this.platformContacts = recordToMap(data.platformContacts || {});
      this.platformReviews = recordToMap(data.platformReviews || {});
      this.plans = recordToMap(data.plans);
      this.subscriptions = recordToMap(data.subscriptions);
      this.checkoutOrders = recordToMap(data.checkoutOrders);
      this.provisioningJobs = recordToMap(data.provisioningJobs);
      this.invoices = recordToMap(data.invoices);
      this.processedWebhookEvents = new Set(data.processedWebhookEvents || []);
      this.auditEvents = data.auditEvents || [];
      this.passwordResetTokens = recordToMap(data.passwordResetTokens);
      this.refreshTokens = recordToMap(data.refreshTokens);
      this.rebuildIdempotencyIndex();
      console.log(`[DB] Loaded persisted state from ${DB_FILE}`);
    } catch (err) {
      // The original file is never modified. Make a timestamped recovery copy and fail startup.
      let preserved: string;
      try {
        preserved = `${DB_FILE}.corrupt-${Date.now()}`;
        fs.copyFileSync(DB_FILE, preserved);
      } catch {
        preserved = '(could not copy corrupt file)';
      }
      console.error(`[DB] FATAL: cannot trust ${DB_FILE}. Recovery copy: ${preserved}. Last good snapshot (if any): ${DB_BAK_FILE}`);
      throw new Error(`Database load failed: ${(err as Error).message}`);
    }
  }

  private markDirty() {
    this.dirty = true;
    if (!this.persistTimer) {
      this.persistTimer = setTimeout(() => {
        this.persistTimer = null;
        this.flushIfDirty();
      }, 300);
    }
  }

  /** True when in-memory changes have not been durably written (e.g. after a failed flush). */
  public hasUnsavedChanges(): boolean {
    return this.dirty;
  }

  /**
   * Durable write: temp file -> fsync -> refresh .bak (also via temp+rename) -> atomic rename.
   * The dirty flag is cleared ONLY after the new file is in place; on any failure the data stays
   * dirty and a retry is scheduled, so unsaved changes are never reported as clean.
   * Returns true when nothing is left unsaved.
   */
  public flushIfDirty(): boolean {
    if (!this.dirty) return true;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const tmp = DB_FILE + '.tmp';
    const bakTmp = DB_BAK_FILE + '.tmp';
    try {
      ensureDataDir();
      const state: PersistedState = {
        users: mapToRecord(this.users),
        tenants: mapToRecord(this.tenants),
        memberships: mapToRecord(this.memberships),
        outlets: mapToRecord(this.outlets),
        tables: mapToRecord(this.tables),
        categories: mapToRecord(this.categories),
        menuItems: mapToRecord(this.menuItems),
        orders: mapToRecord(this.orders),
        reviews: mapToRecord(this.reviews),
        guestMessages: mapToRecord(this.guestMessages),
        platformContacts: mapToRecord(this.platformContacts),
        platformReviews: mapToRecord(this.platformReviews),
        plans: mapToRecord(this.plans),
        subscriptions: mapToRecord(this.subscriptions),
        checkoutOrders: mapToRecord(this.checkoutOrders),
        provisioningJobs: mapToRecord(this.provisioningJobs),
        invoices: mapToRecord(this.invoices),
        processedWebhookEvents: Array.from(this.processedWebhookEvents).slice(-5000),
        auditEvents: this.auditEvents.slice(0, 5000),
        passwordResetTokens: mapToRecord(this.passwordResetTokens),
        refreshTokens: mapToRecord(this.refreshTokens),
      };
      const json = JSON.stringify(state);
      writeFileDurably(tmp, json);
      // The .bak refresh is best-effort on purpose: a sync client (OneDrive etc.) holding the
      // old backup must never block the live write below — otherwise a locked nicety stalls
      // every save of real data. Only the DB_FILE rename decides whether this flush succeeded.
      try {
        if (fs.existsSync(DB_FILE)) {
          fs.copyFileSync(DB_FILE, bakTmp);
          fs.renameSync(bakTmp, DB_BAK_FILE); // .bak always holds a complete previous snapshot
        }
      } catch (bakErr) {
        console.warn('[DB] Backup refresh skipped (live data still saves):', bakErr);
        try { fs.rmSync(bakTmp, { force: true }); } catch { /* leftover tmp is harmless */ }
      }
      fs.renameSync(tmp, DB_FILE);
      this.dirty = false;
      return true;
    } catch (err) {
      console.error('[DB] Persist failed (data remains unsaved, will retry):', err);
      this.dirty = true;
      if (!this.persistTimer) {
        this.persistTimer = setTimeout(() => {
          this.persistTimer = null;
          this.flushIfDirty();
        }, 1000);
        this.persistTimer.unref?.();
      }
      return false;
    }
  }

  // --- Identity ---
  public findUserByEmail(email: string): (User & { passwordHash?: string }) | undefined {
    return Array.from(this.users.values()).find((u) => u.email.toLowerCase() === email.toLowerCase());
  }

  public findUserById(id: string): (User & { passwordHash?: string }) | undefined {
    return this.users.get(id);
  }

  /**
   * Deletes an account that owns no restaurant (a pending signup). Memberships are
   * removed first so no orphan role rows survive. Platform admins are never deleted.
   */
  public deleteUserCompletely(userId: string): boolean {
    const user = this.users.get(userId);
    if (!user) return false;
    if (user.isPlatformAdmin) return false;
    for (const [id, membership] of this.memberships) {
      if (membership.userId === userId) this.memberships.delete(id);
    }
    this.users.delete(userId);
    this.markDirty();
    return true;
  }

  /** Suspends or reactivates an account. Suspended accounts cannot sign in. */
  public setUserSuspended(userId: string, suspended: boolean): boolean {
    const user = this.users.get(userId);
    if (!user) return false;
    if (suspended) (user as any).suspendedAt = new Date().toISOString();
    else delete (user as any).suspendedAt;
    this.users.set(userId, user);
    this.markDirty();
    return true;
  }

  public createUser(user: User & { passwordHash?: string }): User & { passwordHash?: string } {
    this.users.set(user.id, user);
    this.markDirty();
    return user;
  }

  public findTenantBySlug(slug: string): Tenant | undefined {
    return Array.from(this.tenants.values()).find((t) => t.slug.toLowerCase() === slug.toLowerCase());
  }

  public findTenantById(tenantId: string): Tenant | undefined {
    return this.tenants.get(tenantId);
  }

  public createTenant(tenant: Tenant): Tenant {
    this.tenants.set(tenant.id, tenant);
    this.markDirty();
    return tenant;
  }

  public getMembershipsForUser(userId: string) {
    return Array.from(this.memberships.values()).filter((m) => m.userId === userId);
  }

  public getMembership(tenantId: string, userId: string) {
    return Array.from(this.memberships.values()).find(
      (m) => m.tenantId === tenantId && m.userId === userId
    );
  }

  public addMembership(m: { id: string; tenantId: string; userId: string; role: Role }) {
    this.memberships.set(m.id, m);
    this.markDirty();
  }

  public removeMembership(membershipId: string): boolean {
    const removed = this.memberships.delete(membershipId);
    if (removed) this.markDirty();
    return removed;
  }

  public saveTenant(tenant: Tenant): Tenant {
    this.tenants.set(tenant.id, tenant);
    this.markDirty();
    return tenant;
  }

  // --- Tenant-scoped queries ---
  public getTenantTables(tenantId: string): RestaurantTable[] {
    return Array.from(this.tables.values()).filter((t) => t.tenantId === tenantId);
  }

  public removeTable(tableId: string): boolean {
    const removed = this.tables.delete(tableId);
    if (removed) this.markDirty();
    return removed;
  }

  public removeOutlet(outletId: string): boolean {
    const removed = this.outlets.delete(outletId);
    if (removed) this.markDirty();
    return removed;
  }

  public getTenantMenuCategories(tenantId: string): MenuCategory[] {
    return Array.from(this.categories.values())
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  public getTenantMenuItems(tenantId: string): MenuItem[] {
    return Array.from(this.menuItems.values()).filter((m) => m.tenantId === tenantId);
  }

  public getTenantOrders(tenantId: string): RestaurantOrder[] {
    return Array.from(this.orders.values())
      .filter((o) => o.tenantId === tenantId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Owner order-history query: server-side filtering, free-text search and pagination so the
   * browser never downloads the whole order database. Returns matching rows for the requested
   * page plus the total match count.
   */
  public getTenantOrdersPage(
    tenantId: string,
    opts: {
      search?: string;
      status?: string[];
      paymentStatus?: string[];
      source?: string[];
      orderType?: string[];
      outletId?: string;
      from?: string;
      to?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ): { rows: RestaurantOrder[]; total: number; page: number; pageSize: number } {
    const search = (opts.search || '').trim().toLowerCase();
    const searchDigits = search.replace(/\D/g, '');
    const fromMs = opts.from ? Date.parse(opts.from) : NaN;
    const toMs = opts.to ? Date.parse(opts.to) : NaN;

    const matches = (o: RestaurantOrder): boolean => {
      if (opts.status?.length && !opts.status.includes(o.status)) return false;
      if (opts.paymentStatus?.length && !opts.paymentStatus.includes(o.paymentStatus)) return false;
      if (opts.source?.length && !(o.source && opts.source.includes(o.source))) return false;
      if (opts.orderType?.length && !opts.orderType.includes(o.orderType)) return false;
      if (opts.outletId && o.outletId !== opts.outletId) return false;
      const createdMs = Date.parse(o.createdAt);
      if (!Number.isNaN(fromMs) && createdMs < fromMs) return false;
      if (!Number.isNaN(toMs) && createdMs > toMs) return false;
      if (search) {
        const phoneDigits = (o.customerPhone || '').replace(/\D/g, '');
        const hit =
          o.orderNumber.toLowerCase().includes(search) ||
          (o.customerName || '').toLowerCase().includes(search) ||
          (o.paymentReference || '').toLowerCase().includes(search) ||
          o.items.some((i) => i.itemName.toLowerCase().includes(search)) ||
          (searchDigits.length >= 3 && phoneDigits.includes(searchDigits));
        if (!hit) return false;
      }
      return true;
    };

    const all = Array.from(this.orders.values())
      .filter((o) => o.tenantId === tenantId && matches(o))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const pageSize = Math.min(Math.max(Number(opts.pageSize) || 25, 1), 100);
    const totalPages = Math.max(Math.ceil(all.length / pageSize), 1);
    const page = Math.min(Math.max(Number(opts.page) || 1, 1), totalPages);
    const start = (page - 1) * pageSize;
    return { rows: all.slice(start, start + pageSize), total: all.length, page, pageSize };
  }

  public getTenantOutlets(tenantId: string): Outlet[] {
    return Array.from(this.outlets.values()).filter((o) => o.tenantId === tenantId);
  }

  /** Unique index (tenantId, orderNumber) -> orderId and (recoveryToken) -> orderId.
   *  Rebuilt from persisted orders on load. */
  private idempotencyIndex = new Map<string, string>();
  private orderNumberIndex = new Map<string, string>();
  private recoveryIndex = new Map<string, string>();

  private idemKey(tenantId: string, key: string) {
    return `${tenantId}\u0000${key}`;
  }

  private rebuildIdempotencyIndex() {
    this.idempotencyIndex.clear();
    this.orderNumberIndex.clear();
    this.recoveryIndex.clear();
    for (const o of this.orders.values()) {
      if (o.idempotencyKey) this.idempotencyIndex.set(this.idemKey(o.tenantId, o.idempotencyKey), o.id);
      if (o.orderNumber) this.orderNumberIndex.set(this.idemKey(o.tenantId, o.orderNumber.toUpperCase()), o.id);
      if (o.recoveryToken) this.recoveryIndex.set(o.recoveryToken, o.id);
    }
  }

  public findOrderByIdempotencyKey(tenantId: string, key: string): RestaurantOrder | undefined {
    const id = this.idempotencyIndex.get(this.idemKey(tenantId, key));
    return id ? this.orders.get(id) : undefined;
  }

  /** Fast exact lookup by customer-facing order number (case-insensitive), tenant-scoped. */
  public findOrderByNumber(tenantId: string, orderNumber: string): RestaurantOrder | undefined {
    const id = this.orderNumberIndex.get(this.idemKey(tenantId, String(orderNumber || '').trim().toUpperCase()));
    return id ? this.orders.get(id) : undefined;
  }

  /** Capability lookup by unguessable recovery token (receipt link). Not tenant-scoped by
   *  design — the token itself is the authorization; the response is still tenant-limited. */
  public findOrderByRecoveryToken(token: string): RestaurantOrder | undefined {
    const id = this.recoveryIndex.get(String(token || '').trim());
    return id ? this.orders.get(id) : undefined;
  }

  public saveOrder(order: RestaurantOrder): RestaurantOrder {
    if (order.idempotencyKey) {
      const k = this.idemKey(order.tenantId, order.idempotencyKey);
      const owner = this.idempotencyIndex.get(k);
      if (owner && owner !== order.id) {
        // Unique-constraint equivalent: a different order already owns this key
        throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      }
      this.idempotencyIndex.set(k, order.id);
    }
    if (order.orderNumber) this.orderNumberIndex.set(this.idemKey(order.tenantId, order.orderNumber.toUpperCase()), order.id);
    if (order.recoveryToken) this.recoveryIndex.set(order.recoveryToken, order.id);
    this.orders.set(order.id, order);
    this.markDirty();
    return order;
  }

  public saveMenuItem(item: MenuItem): MenuItem {
    this.menuItems.set(item.id, item);
    this.markDirty();
    return item;
  }

  public saveCategory(cat: MenuCategory): MenuCategory {
    this.categories.set(cat.id, cat);
    this.markDirty();
    return cat;
  }

  public updateCategory(tenantId: string, categoryId: string, patch: { name?: string }): MenuCategory | null {
    const cat = this.categories.get(categoryId);
    if (!cat || cat.tenantId !== tenantId) return null;
    if (patch.name !== undefined) cat.name = String(patch.name).trim();
    this.categories.set(categoryId, cat);
    this.markDirty();
    return cat;
  }

  public deleteCategory(tenantId: string, categoryId: string): boolean {
    const cat = this.categories.get(categoryId);
    if (!cat || cat.tenantId !== tenantId) return false;
    // Cascade: remove items in this category.
    for (const [id, item] of this.menuItems) {
      if (item?.tenantId === tenantId && item.categoryId === categoryId) this.menuItems.delete(id);
    }
    this.categories.delete(categoryId);
    this.markDirty();
    return true;
  }

  public saveOutlet(outlet: Outlet): Outlet {
    this.outlets.set(outlet.id, outlet);
    this.markDirty();
    return outlet;
  }

  public saveTable(table: RestaurantTable): RestaurantTable {
    this.tables.set(table.id, table);
    this.markDirty();
    return table;
  }

  public saveSubscription(sub: Subscription): Subscription {
    this.subscriptions.set(sub.tenantId, sub);
    this.markDirty();
    return sub;
  }

  public saveInvoice(invoice: Invoice): Invoice {
    this.invoices.set(invoice.id, invoice);
    this.markDirty();
    return invoice;
  }

  public saveCheckoutOrder(order: CheckoutOrder): CheckoutOrder {
    this.checkoutOrders.set(order.id, order);
    this.markDirty();
    return order;
  }

  public saveProvisioningJob(job: ProvisioningJob): ProvisioningJob {
    this.provisioningJobs.set(job.id, job);
    this.markDirty();
    return job;
  }

  /** Creates a durable timestamped snapshot before destructive admin actions. */
  public createManualBackup(): string {
    if (!this.flushIfDirty()) throw new Error('Could not flush pending data before creating backup.');
    if (!fs.existsSync(DB_FILE)) throw new Error('Cannot create backup because the current data file does not exist.');
    const backupPath = path.join(DATA_DIR, `restaurantos.admin-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.copyFileSync(DB_FILE, backupPath, fs.constants.COPYFILE_EXCL);
    return path.basename(backupPath);
  }

  /**
   * Daily rotating snapshot into data/backups/, keeping the newest KEEP_DAILY_BACKUPS files.
   * Unlike the .bak file (previous single snapshot), this gives a week of recovery points
   * against data corruption or accidental destructive operations.
   */
  public createRotatingDailyBackup(keep = 7): { file: string; pruned: number } | null {
    try {
      if (!this.flushIfDirty()) return null;
      if (!fs.existsSync(DB_FILE)) return null;
      const backupsDir = path.join(DATA_DIR, 'backups');
      fs.mkdirSync(backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(backupsDir, `restaurantos-daily-${stamp}.json`);
      fs.copyFileSync(DB_FILE, file, fs.constants.COPYFILE_EXCL);
      const existing = fs
        .readdirSync(backupsDir)
        .filter((f) => f.startsWith('restaurantos-daily-') && f.endsWith('.json'))
        .sort()
        .reverse();
      let pruned = 0;
      for (const stale of existing.slice(keep)) {
        try {
          fs.rmSync(path.join(backupsDir, stale), { force: true });
          pruned += 1;
        } catch { /* a locked backup is harmless; it just outlives the window */ }
      }
      return { file: path.basename(file), pruned };
    } catch (err) {
      // Backups must never take the server down.
      console.warn('[DB] Daily backup skipped:', err);
      return null;
    }
  }

  /** Clears only tenant-owned operational data. Keeps tenant, owner/staff identities, plan and subscription. */
  public deleteTenantOperationalData(tenantId: string, types?: string[]) {
    const owned = (value: any) => value?.tenantId === tenantId;
    const deleteAll = !types || types.length === 0;
    const typesSet = new Set(types);

    if (deleteAll || typesSet.has('outlets')) {
      for (const [id, value] of this.outlets) if (owned(value)) this.outlets.delete(id);
    }
    if (deleteAll || typesSet.has('tables')) {
      for (const [id, value] of this.tables) if (owned(value)) this.tables.delete(id);
    }
    if (deleteAll || typesSet.has('categories')) {
      for (const [id, value] of this.categories) if (owned(value)) this.categories.delete(id);
    }
    if (deleteAll || typesSet.has('menuItems')) {
      for (const [id, value] of this.menuItems) if (owned(value)) this.menuItems.delete(id);
    }
    if (deleteAll || typesSet.has('orders')) {
      for (const [id, value] of this.orders) if (owned(value)) this.orders.delete(id);
    }
    if (deleteAll || typesSet.has('reviews')) {
      for (const [id, value] of this.reviews) if (owned(value)) this.reviews.delete(id);
    }
    if (deleteAll || typesSet.has('guestMessages')) {
      for (const [id, value] of this.guestMessages) if (owned(value)) this.guestMessages.delete(id);
    }
    if (deleteAll || typesSet.has('staff')) {
      for (const [id, membership] of this.memberships) {
        if (membership.tenantId === tenantId) this.memberships.delete(id);
      }
    }
    this.rebuildIdempotencyIndex();
    // Financial invoices are retained as accounting history.
    this.markDirty();
  }

  /**
   * Clears ONLY this restaurant's order history — the safe "start fresh" action.
   * Menu, categories, tables, outlets, branding, coupons, staff, tenant profile and billing
   * are all left untouched. `deleteTenantOperationalData` is the destructive variant that also
   * wipes the menu/setup.
   * @returns how many orders were removed
   */
  public clearTenantOrderHistory(tenantId: string): number {
    let removed = 0;
    for (const [id, order] of this.orders) {
      if (order?.tenantId === tenantId) {
        this.orders.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.rebuildIdempotencyIndex();
      this.markDirty();
    }
    return removed;
  }

  /**
   * Persist a guest message submitted through the QR menu (contact or privacy form).
   * Tenant-scoped so the restaurant owner's inbox can list and archive them;
   * the platform never surfaces these to anyone but the tenant staff.
   */
  public addGuestMessage(message: GuestMessage) {
    this.guestMessages.set(message.id, message);
    this.markDirty();
  }

  /** Guest messages for one restaurant, newest first. */
  public findGuestMessagesForTenant(tenantId: string): GuestMessage[] {
    return Array.from(this.guestMessages.values())
      .filter((m) => m.tenantId === tenantId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  public addPlatformContact(contact: PlatformContact) {
    this.platformContacts.set(contact.id, contact);
    this.markDirty();
  }

  public deletePlatformContact(id: string): boolean {
    const ok = this.platformContacts.delete(id);
    if (ok) this.markDirty();
    return ok;
  }

  public listPlatformContacts(): PlatformContact[] {
    return Array.from(this.platformContacts.values()).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  public addPlatformReview(review: PlatformReview) {
    this.platformReviews.set(review.id, review);
    this.markDirty();
  }

  /** Existing review written by this signed-in account, if any (one review per account). */
  public findPlatformReviewByUser(userId: string): PlatformReview | undefined {
    if (!userId) return undefined;
    return Array.from(this.platformReviews.values()).find((r) => r.userId === userId);
  }

  /** Keeps the newest `max` reviews so a single store cannot grow without bound. */
  public trimPlatformReviews(max: number): void {
    const all = this.listPlatformReviews();
    if (all.length <= max) return;
    for (const stale of all.slice(max)) this.platformReviews.delete(stale.id);
    this.markDirty();
  }

  public listPlatformReviews(): PlatformReview[] {
    return Array.from(this.platformReviews.values()).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  public deletePlatformReview(id: string): boolean {
    const ok = this.platformReviews.delete(id);
    if (ok) this.markDirty();
    return ok;
  }

  /** Marks a guest message open/done; false for unknown ids or foreign tenants. */
  public setGuestMessageStatus(tenantId: string, messageId: string, status: 'open' | 'done'): boolean {
    const message = this.guestMessages.get(messageId);
    if (!message || message.tenantId !== tenantId) return false;
    message.status = status;
    this.markDirty();
    return true;
  }

  /** Deletes one restaurant and all associated tenant-scoped records; keeps platform plans and audit history. */
  public deleteTenantCompletely(tenantId: string) {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return false;
    const affectedUserIds = new Set<string>();
    for (const [id, membership] of this.memberships) {
      if (membership.tenantId === tenantId) {
        affectedUserIds.add(membership.userId);
        this.memberships.delete(id);
      }
    }
    for (const collection of [this.outlets, this.tables, this.categories, this.menuItems, this.orders, this.invoices] as Array<Map<string, any>>) {
      for (const [id, value] of collection) if (value?.tenantId === tenantId) collection.delete(id);
    }
    this.subscriptions.delete(tenantId);
    const deletedCheckoutIds = new Set(Array.from(this.checkoutOrders.values()).filter((o) => o.restaurantSlug === tenant.slug).map((o) => o.id));
    for (const id of deletedCheckoutIds) this.checkoutOrders.delete(id);
    for (const [id, message] of this.guestMessages) if (message?.tenantId === tenantId) this.guestMessages.delete(id);
    for (const [id, job] of this.provisioningJobs) if (job.tenantId === tenantId || deletedCheckoutIds.has(job.checkoutOrderId) || job.restaurantSlug === tenant.slug) this.provisioningJobs.delete(id);
    this.tenants.delete(tenantId);
    this.rebuildIdempotencyIndex();
    for (const userId of affectedUserIds) {
      const user = this.users.get(userId);
      const hasMembership = Array.from(this.memberships.values()).some((m) => m.userId === userId);
      if (user && !user.isPlatformAdmin && !hasMembership) {
        this.users.delete(userId);
        for (const [tokenId, token] of this.passwordResetTokens) if (token.userId === userId) this.passwordResetTokens.delete(tokenId);
        for (const [tokenId, token] of this.refreshTokens) if (token.userId === userId) this.refreshTokens.delete(tokenId);
      }
    }
    this.markDirty();
    return true;
  }

  /** Platform-wide restaurant-data wipe. Deliberately preserves plans, platform admins, and audit history. */
  public deleteAllRestaurantData() {
    const tenantIds = Array.from(this.tenants.keys());
    for (const tenantId of tenantIds) this.deleteTenantCompletely(tenantId);
    this.outlets.clear(); this.tables.clear(); this.categories.clear(); this.menuItems.clear(); this.orders.clear();
    this.subscriptions.clear(); this.invoices.clear(); this.checkoutOrders.clear(); this.provisioningJobs.clear();
    this.guestMessages.clear();
    this.memberships.clear();
    this.rebuildIdempotencyIndex();
    for (const [id, user] of this.users) if (!user.isPlatformAdmin) this.users.delete(id);
    this.passwordResetTokens.clear(); this.refreshTokens.clear(); this.processedWebhookEvents.clear();
    this.markDirty();
  }

  public clearAllOrders(tenantId?: string) {
    if (tenantId) {
      for (const [id, order] of this.orders.entries()) {
        if (order.tenantId === tenantId) this.orders.delete(id);
      }
    } else {
      this.orders.clear();
    }
    this.rebuildIdempotencyIndex();
    this.markDirty();
  }

  public logAudit(event: Omit<AuditEvent, 'id' | 'timestamp'>) {
    const record: AuditEvent = {
      ...event,
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
    };
    this.auditEvents.unshift(record);
    this.markDirty();
  }
}

export const db = new DatabaseStore();
