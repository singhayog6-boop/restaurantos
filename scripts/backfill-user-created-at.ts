/**
 * Operator utility: backfill `createdAt` on accounts that were registered before the
 * signup timestamp was recorded.
 *
 * The audit trail already knows when every account was created (action
 * USER_REGISTERED, entityType User) — this copies that timestamp onto the user
 * record so the Super Admin signups ledger can show the exact date and time.
 *
 * Usage (stop the app first — a running instance keeps the store in memory and
 * would overwrite this change on its next flush):
 *
 *   DATA_DIR=/var/lib/restaurantos/data node --import tsx scripts/backfill-user-created-at.ts
 */
const dataDir = process.env.DATA_DIR;
if (!dataDir) {
  console.error('Set DATA_DIR (the folder that holds restaurantos.json).');
  process.exit(1);
}

// Imported after DATA_DIR is set: db.ts resolves its file from the env at module load.
const { db } = await import('../src/server/database/db');

const users = Array.from(db.users.values());
const events = Array.from(db.auditEvents.values());

// Earliest audit timestamp per user id (registration first, but any user-scoped
// event works as a fallback — it can only be later than the real signup).
const earliest = new Map<string, string>();
for (const e of events) {
  if (!e.entityId) continue;
  if (e.entityType !== 'User' && e.action !== 'USER_REGISTERED') continue;
  const prev = earliest.get(e.entityId);
  if (!prev || e.timestamp < prev) earliest.set(e.entityId, e.timestamp);
}

let updated = 0;
let fromAudit = 0;
let skipped = 0;

for (const user of users) {
  if ((user as any).createdAt) { skipped += 1; continue; }
  const stamp = earliest.get(user.id);
  if (!stamp) { skipped += 1; continue; }
  (user as any).createdAt = stamp;
  db.users.set(user.id, user);
  updated += 1;
  fromAudit += 1;
}

if (updated > 0) db.flushIfDirty();

console.log(`Backfill complete — ${updated} account(s) stamped from the audit trail, ${skipped} left as-is.`);
process.exit(0);
