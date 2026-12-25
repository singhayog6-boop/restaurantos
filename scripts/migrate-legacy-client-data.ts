/**
 * One-time merge of a legacy per-app data store into the platform store.
 *
 * Historically the Restaurant Client app and the Super Admin console each ran their own
 * server against their own JSON database, so accounts, checkout orders and audit history
 * created in one app were invisible in the other. The client app is now a proxy in front
 * of the platform, which owns the single store — so anything captured in the old client
 * database has to be merged across once.
 *
 * Usage:
 *   node --import tsx scripts/migrate-legacy-client-data.ts <legacy-data-dir> <platform-data-dir>
 *
 * Merge rules (never clobber the platform's copy):
 *   - Records keyed by id are copied only when the platform has no such id.
 *   - `plans` and anything the platform already defines are left untouched.
 *   - Audit events are appended, de-duplicated on their composite identity.
 *   - The platform store is backed up before it is rewritten.
 */
import fs from 'node:fs';
import path from 'node:path';

const [legacyDir, platformDir] = process.argv.slice(2);
if (!legacyDir || !platformDir) {
  console.error('Usage: node --import tsx scripts/migrate-legacy-client-data.ts <legacy-data-dir> <platform-data-dir>');
  process.exit(1);
}

const legacyFile = path.join(legacyDir, 'restaurantos.json');
const platformFile = path.join(platformDir, 'restaurantos.json');

if (!fs.existsSync(legacyFile)) {
  console.error(`No data file at ${legacyFile}`);
  process.exit(1);
}
if (!fs.existsSync(platformFile)) {
  console.error(`No data file at ${platformFile}. Start the Super Admin app once so it creates its store, then retry.`);
  process.exit(1);
}

const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
const platform = JSON.parse(fs.readFileSync(platformFile, 'utf8'));

/** Copy id-keyed records that the platform does not already have. */
function mergeMap(key: string): { copied: number; skipped: number } {
  const source = legacy[key];
  const target = platform[key];
  if (!source || typeof source !== 'object' || Array.isArray(source)) return { copied: 0, skipped: 0 };
  if (!target || typeof target !== 'object' || Array.isArray(target)) platform[key] = {};

  let copied = 0;
  let skipped = 0;
  for (const [id, record] of Object.entries(source)) {
    if (platform[key][id]) {
      skipped++;
      continue;
    }
    platform[key][id] = record;
    copied++;
  }
  return { copied, skipped };
}

const report: Array<[string, number, number]> = [];
// Users, tenants, memberships, subscriptions, checkout orders, provisioning jobs,
// menu data, orders, tables, inventory, staff — all id-keyed.
for (const key of [
  'users',
  'tenants',
  'memberships',
  'subscriptions',
  'checkoutOrders',
  'provisioningJobs',
  'outlets',
  'categories',
  'menuItems',
  'orders',
  'tables',
  'inventory',
  'staff',
  'processedWebhookEvents',
]) {
  const { copied, skipped } = mergeMap(key);
  if (copied || skipped) report.push([key, copied, skipped]);
}

// Audit events are an array, not a map — append with de-duplication.
if (Array.isArray(legacy.auditEvents) && Array.isArray(platform.auditEvents)) {
  const seen = new Set(platform.auditEvents.map((e: any) => `${e?.action}|${e?.entityId}|${e?.timestamp}|${e?.actor}`));
  let appended = 0;
  for (const e of legacy.auditEvents) {
    const id = `${e?.action}|${e?.entityId}|${e?.timestamp}|${e?.actor}`;
    if (seen.has(id)) continue;
    seen.add(id);
    platform.auditEvents.push(e);
    appended++;
  }
  report.push(['auditEvents', appended, 0]);
  if (platform.auditEvents.length > 5000) platform.auditEvents = platform.auditEvents.slice(-5000);
}

if (report.length === 0) {
  console.log('Nothing to migrate — the legacy store held no mergeable records.');
  process.exit(0);
}

// Back up the platform store before rewriting it.
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = `${platformFile}.pre-migration-${stamp}`;
fs.copyFileSync(platformFile, backup);

fs.writeFileSync(platformFile, JSON.stringify(platform), 'utf8');

console.log('\nMerged legacy client data into the platform store:\n');
for (const [key, copied, skipped] of report) {
  console.log(`  ${key.padEnd(20)} +${String(copied).padStart(3)} copied   ${skipped ? `${skipped} already present (kept platform copy)` : ''}`);
}
console.log(`\nBackup written to: ${backup}`);
console.log('Start the Super Admin app to pick up the merged records.\n');
