/**
 * Role / tenant authorization tests at the MIDDLEWARE level (no express, no HTTP).
 *
 *  - Runs the real `requireAuth` -> `resolveTenantMembership` -> `requireRole` chain from
 *    src/server/middleware/auth.ts against the real db (isolated temp DATA_DIR) with real
 *    memberships for OWNER / MANAGER / CASHIER / KITCHEN_STAFF in two tenants.
 *  - The role lists are EXTRACTED from the actual route declarations in tenant.routes.ts, so the
 *    test fails if an endpoint loses (or loosens) its requireRole(...) guard.
 *
 * Limits (also recorded in TEST_RESULTS.md): this does not execute the Express router or any HTTP
 * handler; the HTTP scenarios live in ops-http.mjs and need a running server. If `dotenv` is not
 * installed, a resolve hook stubs it for this test process only (config.ts is otherwise unchanged).
 *
 * Run: npm run test:authz   (tsx)
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { register } from 'node:module';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ros-authz-'));
process.env.DATA_DIR = dataDir;

let dotenvShimmed = false;
try { import.meta.resolve('dotenv'); } catch {
  register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve(s, c, n) {
      if (s === 'dotenv') return { url: 'data:text/javascript,export default {config(){}}', shortCircuit: true };
      return n(s, c);
    }`));
  dotenvShimmed = true;
}

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} [${ok ? 'PASS' : 'FAIL'}] ${name}${!ok && detail ? ' — ' + detail : ''}`); };
if (dotenvShimmed) console.log("  note: 'dotenv' not installed -> stubbed for this test process only");

const { db } = await import('../server/database/db.ts');
const { requireAuth, resolveTenantMembership, requireRole } = await import('../server/middleware/auth.ts');

// ---- extract the declared guards from the real route file ----
const routesSrc = fs.readFileSync(path.resolve(here, '../server/modules/tenant/tenant.routes.ts'), 'utf-8');
function declaredRoles(method: string, routePath: string): string[] | null {
  const esc = routePath.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const m = new RegExp(`tenantRouter\\.${method}\\(\\s*'${esc}'\\s*,\\s*requireRole\\(\\[([^\\]]*)\\]\\)`).exec(routesSrc);
  return m ? m[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean) : null;
}

// ---- fixtures ----
const mkUser = (id: string) => ({ id, email: `${id}@t.local`, fullName: id, phone: '', isPlatformAdmin: false }) as any;
for (const [tid, owner] of [['tenA', 'ownerA'], ['tenB', 'ownerB']] as const) {
  db.createTenant({ id: tid, name: tid, slug: tid, ownerUserId: owner, currency: 'INR', timezone: 'Asia/Kolkata', status: 'ACTIVE', createdAt: new Date().toISOString() } as any);
}
const members: [string, string, string][] = [
  ['ownerA', 'tenA', 'OWNER'], ['managerA', 'tenA', 'MANAGER'], ['cashierA', 'tenA', 'CASHIER'],
  ['kitchenA', 'tenA', 'KITCHEN_STAFF'], ['ownerB', 'tenB', 'OWNER'],
];
for (const [u, t, role] of members) { db.createUser(mkUser(u)); db.addMembership({ id: `m_${u}`, tenantId: t, userId: u, role: role as any }); }

/** Runs the same middleware order as the router; returns the HTTP status that would result. */
function chain(userId: string | null, roles: string[], tenantHeader?: string): { status: number; tenantId?: string } {
  const req: any = { user: userId ? mkUser(userId) : undefined, headers: tenantHeader ? { 'x-tenant-id': tenantHeader } : {}, query: {}, body: {}, path: '/x' };
  try {
    for (const mw of [requireAuth, resolveTenantMembership, requireRole(roles as any)]) {
      let called = false;
      (mw as any)(req, {}, () => { called = true; });
      if (!called) return { status: 500 };
    }
    return { status: 200, tenantId: req.tenantId };
  } catch (e: any) { return { status: e.statusCode ?? 500 }; }
}

console.log('\n=== route wiring (static, from tenant.routes.ts) ===');
const availability = declaredRoles('patch', '/menu/items/:id/availability');
const settle = declaredRoles('post', '/orders/:id/settle');
check('availability endpoint declares requireRole', availability !== null);
check('availability roles are exactly OWNER+MANAGER', JSON.stringify(availability?.slice().sort()) === JSON.stringify(['MANAGER', 'OWNER']), String(availability));
check('settle endpoint declares requireRole', settle !== null);
check('settle roles are exactly OWNER+MANAGER+CASHIER', JSON.stringify(settle?.slice().sort()) === JSON.stringify(['CASHIER', 'MANAGER', 'OWNER']), String(settle));

console.log('\n=== availability guard (roles taken from the route declaration) ===');
const av = availability ?? [];
check('OWNER allowed (200)', chain('ownerA', av).status === 200);
check('MANAGER allowed (200)', chain('managerA', av).status === 200);
check('CASHIER denied (403)', chain('cashierA', av).status === 403);
check('KITCHEN_STAFF denied (403)', chain('kitchenA', av).status === 403);
check('unauthenticated -> 401', chain(null, av).status === 401);
check("tenant A's OWNER forging X-Tenant-Id=tenB -> 403", chain('ownerA', av, 'tenB').status === 403);
check("tenant B's OWNER forging X-Tenant-Id=tenA -> 403", chain('ownerB', av, 'tenA').status === 403);
check('OWNER resolves ONLY to their own tenant', chain('ownerA', av).tenantId === 'tenA' && chain('ownerB', av).tenantId === 'tenB');

console.log('\n=== settlement guard ===');
const st = settle ?? [];
check('OWNER / MANAGER / CASHIER allowed', ['ownerA', 'managerA', 'cashierA'].every((u) => chain(u, st).status === 200));
check('KITCHEN_STAFF denied (403)', chain('kitchenA', st).status === 403);
check('unauthenticated -> 401', chain(null, st).status === 401);
check('cross-tenant header forgery -> 403', chain('cashierA', st, 'tenB').status === 403);

fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`\nPASS: ${pass}  FAIL: ${fail}`);
process.exit(fail ? 1 : 0);
