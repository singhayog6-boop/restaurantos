/**
 * Child-process helper for db-persistence.mjs (not run directly).
 * DATA_DIR is set by the runner. Prints one line: RESULT <json>. Exit code != 0 on startup failure.
 * Modes: first-run | write | read | failwrite
 */
import fs from 'fs';
import path from 'path';

const { db } = await import('../server/database/db.ts');
const mk = (id: string, t: string, k?: string) =>
  ({ id, tenantId: t, outletId: 'o', orderNumber: id, orderType: 'DINE_IN', items: [], status: 'PLACED',
     paymentStatus: 'UNPAID', subtotalMinor: 0, taxMinor: 0, discountMinor: 0, totalMinor: 0,
     createdAt: '', updatedAt: '', idempotencyKey: k }) as any;
const dir = process.env.DATA_DIR!;
const file = path.join(dir, 'restaurantos.json');
const out: Record<string, unknown> = {};

switch (process.argv[2]) {
  case 'first-run':
    out.plans = db.plans.size;
    out.fileExists = fs.existsSync(file);
    out.hasSuperAdmin = Array.from(db.users.values()).some((u: any) => u.isPlatformAdmin);
    break;
  case 'write':
    db.saveOrder(mk('o1', 'tA', 'k1'));
    db.saveOrder(mk('o2', 'tB', 'k1')); // same key, other tenant: allowed
    try { db.saveOrder(mk('o3', 'tA', 'k1')); out.conflict = false; }
    catch (e: any) { out.conflict = e.message === 'IDEMPOTENCY_KEY_CONFLICT'; }
    db.saveOrder(mk('o1', 'tA', 'k1')); // re-saving the owner of the key is fine
    out.flush1 = db.flushIfDirty();
    db.saveOrder(mk('o4', 'tA'));
    out.flush2 = db.flushIfDirty();
    out.bakExists = fs.existsSync(file + '.bak');
    try {
      const bak = JSON.parse(fs.readFileSync(file + '.bak', 'utf-8'));
      out.bakIsPreviousSnapshot = !!bak.orders.o1 && !bak.orders.o4; // o4 only in the newest file
    } catch { out.bakIsPreviousSnapshot = false; }
    out.noTmpLeft = !fs.existsSync(file + '.tmp');
    break;
  case 'read':
    out.orders = db.orders.size;
    out.tAk1 = db.findOrderByIdempotencyKey('tA', 'k1')?.id;
    out.tBk1 = db.findOrderByIdempotencyKey('tB', 'k1')?.id;
    out.none = db.findOrderByIdempotencyKey('tA', 'zz') ?? null;
    out.hasO4 = db.orders.has('o4');
    break;
  case 'failwrite': {
    const before = fs.readFileSync(file, 'utf-8');
    fs.mkdirSync(file + '.tmp'); // a directory where the temp file must go => write fails even as root
    db.saveOrder(mk('o9', 'tA', 'k9'));
    out.failedFlushReturned = db.flushIfDirty();
    out.stillDirty = db.hasUnsavedChanges();
    out.mainUntouched = fs.readFileSync(file, 'utf-8') === before;
    fs.rmdirSync(file + '.tmp');
    out.retryFlushReturned = db.flushIfDirty();
    out.cleanAfterRetry = !db.hasUnsavedChanges();
    out.persistedAfterRetry = !!JSON.parse(fs.readFileSync(file, 'utf-8')).orders.o9;
    break;
  }
}
console.log('RESULT ' + JSON.stringify(out));
process.exit(0);
