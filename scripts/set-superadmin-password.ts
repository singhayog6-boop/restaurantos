/**
 * Operator utility: set the Super Admin sign-in password for a RestaurantOS data store.
 *
 * Usage (stop the app first — a running instance keeps the store in memory and would
 * overwrite this change on its next flush):
 *
 *   DATA_DIR=<...>\data NEW_PASSWORD=<new pw> node --import tsx scripts/set-superadmin-password.ts
 *
 * The packaged apps keep data at:
 *   %LOCALAPPDATA%\RestaurantOS\client\data      (RestaurantOS Client.exe, port 3000)
 *   %LOCALAPPDATA%\RestaurantOS\superadmin\data  (RestaurantOS SuperAdmin.exe, port 3001)
 *
 * Note: SUPER_ADMIN_BOOTSTRAP_PASSWORD in server.env is only the recovery value used if the
 * account record is ever missing (production boot requires it to be 16+ characters); this
 * script changes the actual sign-in password.
 */
const dataDir = process.env.DATA_DIR;
const password = process.env.NEW_PASSWORD;

if (!dataDir || !password) {
  console.error('Set DATA_DIR and NEW_PASSWORD.');
  process.exit(1);
}

// Imported after DATA_DIR is set: db.ts resolves its file from the env at module load.
const { db } = await import('../src/server/database/db');

const user = db.findUserByEmail('admin@restaurantos.platform');
if (!user) {
  console.error(`Super Admin account not found in ${dataDir}. Start the app once to create it, then retry.`);
  process.exit(1);
}

user.passwordHash = db.hashPassword(password);
db.users.set(user.id, user);
db.logAudit({
  tenantId: null as never,
  actor: 'system',
  action: 'SUPER_ADMIN_PASSWORD_RESET',
  entityType: 'User',
  entityId: user.id,
  details: 'Super Admin password updated via scripts/set-superadmin-password.ts.',
});
db.flushIfDirty();

console.log(`Super Admin password updated for ${dataDir} — sign in with admin@restaurantos.platform.`);
process.exit(0);
