import { db } from '../server/database/db';

const isProduction = process.env.NODE_ENV === 'production';
// Temporary local-development convenience only. Production must always supply a secret via env.
const password = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD || (isProduction ? '' : 'RestaurantOS@12345');
if (password.length < 16) {
  console.error('Set SUPER_ADMIN_BOOTSTRAP_PASSWORD to a password of at least 16 characters, then rerun this command.');
  process.exit(1);
}
const user = db.findUserByEmail('admin@restaurantos.platform');
if (!user) {
  console.error('Super Admin account was not found. Start the server once to initialize the platform account, then retry.');
  process.exit(1);
}
user.passwordHash = db.hashPassword(password);
db.users.set(user.id, user);
db.logAudit({ tenantId: null as any, actor: 'system', action: 'SUPER_ADMIN_PASSWORD_RESET', entityType: 'User', entityId: user.id, details: 'Super Admin password reset using the local operator utility.' });
db.flushIfDirty();
console.log(`Super Admin password updated. Sign in with admin@restaurantos.platform. ${process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD ? 'Use the password supplied through SUPER_ADMIN_BOOTSTRAP_PASSWORD.' : 'Temporary development password: RestaurantOS@12345 (change it before any public/production deployment).'}`);
process.exit(0);
