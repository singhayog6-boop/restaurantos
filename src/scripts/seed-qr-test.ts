import { db } from '../server/database/db';

// Seed a minimal restaurant for E2E-testing the public guest QR flow.
const slug = 'qr-test';
let tenant = db.findTenantBySlug(slug);
if (!tenant) {
  tenant = db.createTenant({
    id: 'ten_qrtest',
    name: 'QR Test Kitchen',
    slug,
    ownerUserId: 'usr_qrtest_owner',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    coupons: [
      { code: 'WELCOME10', percentOff: 10, active: true },
      { code: 'EXPIRED5', percentOff: 5, active: false },
    ],
  } as any);
}
db.saveOutlet({
  id: 'out_qrtest',
  tenantId: tenant.id,
  name: 'Test Outlet',
  code: 'TST-01',
  address: '1 Test Street',
  phone: '+91 11 00000000',
  isActive: true,
} as any);
db.saveTable({
  id: 'tbl_qrtest_t4',
  tenantId: tenant.id,
  outletId: 'out_qrtest',
  tableNumber: 'T4',
  seatingCapacity: 4,
  section: 'Main',
  status: 'AVAILABLE',
} as any);
if (!db.getTenantMenuCategories(tenant.id).length) {
  db.saveCategory({ id: 'cat_qr_starters', tenantId: tenant.id, name: 'Starters', sortOrder: 1 } as any);
}
if (!db.getTenantMenuItems(tenant.id).length) {
  db.saveMenuItem({
    id: 'mi_qr_test_dish',
    tenantId: tenant.id,
    categoryId: 'cat_qr_starters',
    name: 'Test Paneer Tikka',
    description: 'A test dish.',
    priceMinor: 20000,
    dietaryType: 'VEG',
    isAvailable: true,
    tags: ['Test'],
  } as any);
}
db.flushIfDirty();
console.log(`Seeded restaurant '${slug}' with table T4, coupon WELCOME10, and one menu item.`);
process.exit(0);
