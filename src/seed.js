'use strict';

const { hashPassword } = require('./auth');

const DEV_ADMIN_EMAIL = 'admin@krikbuzz.local';
const DEV_ADMIN_PASSWORD = 'admin123';

const DEMO_EMAIL = 'test@krikbuzz.invalid';

function demoFan() {
  return { email: DEMO_EMAIL, name: 'test', passwordHash: hashPassword('test123'), role: 'fan' };
}

function isProduction(env = process.env) {
  return String(env.NODE_ENV || '').toLowerCase() === 'production';
}

/**
 * Resolve admin credentials from explicit args, env, then (non-production only)
 * the documented local development default.
 */
function resolveAdminCredentials({ email, password, env = process.env } = {}) {
  const resolvedEmail = String(email || env.ADMIN_EMAIL || DEV_ADMIN_EMAIL).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
    throw new Error(`Invalid admin email: ${resolvedEmail}`);
  }
  const explicit = password || env.ADMIN_PASSWORD || '';
  if (explicit) return { email: resolvedEmail, password: explicit, isDefault: false };
  if (isProduction(env)) {
    throw new Error('ADMIN_PASSWORD must be set to seed the admin account in production');
  }
  return { email: resolvedEmail, password: DEV_ADMIN_PASSWORD, isDefault: true };
}

/** Create or update an admin account (role `admin`, freshly hashed password). */
function seedAdmin(store, { email, password, name = 'Admin' }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail) throw new Error('Admin email is required');
  if (!password) throw new Error('Admin password is required');

  const passwordHash = hashPassword(password);
  const existing = store.getUserByEmail(normalizedEmail);
  if (!existing) {
    const user = store.createUser({ email: normalizedEmail, name, passwordHash, role: 'admin' });
    return { user, action: 'created' };
  }
  const user = store.updateUserAdmin(existing.id, {
    name: existing.name || name,
    passwordHash,
    role: 'admin',
  });
  return { user, action: 'updated' };
}

/**
 * First-boot convenience: create the configured admin only when the account is
 * missing. Existing accounts are never modified here (run `npm run seed`).
 */
function ensureAdminSeed(store, serverConfig = {}) {
  if (serverConfig.adminAutoSeed === false) return null;
  let credentials;
  try {
    credentials = resolveAdminCredentials({
      email: serverConfig.adminEmail,
      password: serverConfig.adminPassword,
    });
  } catch (err) {
    console.warn(`[seed] Admin account not auto-seeded: ${err.message}`);
    return null;
  }
  if (store.getUserByEmail(credentials.email)) return null;
  const { user, action } = seedAdmin(store, { email: credentials.email, password: credentials.password });
  return { user, action, usedDefaultPassword: credentials.isDefault };
}

async function seedCloudAdmin(store, credentials, createOnly = false) {
  const { email, password } = resolveAdminCredentials(credentials);
  if (password === DEV_ADMIN_PASSWORD) throw new Error('Set a unique ADMIN_PASSWORD before cloud seeding');
  const existing = await store.getUserByEmail(email);
  if (existing && createOnly) return null;
  const fields = { email, name: existing?.name || 'Admin', passwordHash: hashPassword(password), role: 'admin' };
  if (existing) {
    await store.updateUserAdmin(existing.id, fields);
    return { action: 'updated' };
  }
  await store.createUser(fields);
  return { action: 'created' };
}

module.exports = { DEMO_EMAIL, demoFan, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD, resolveAdminCredentials, seedAdmin, ensureAdminSeed, seedCloudAdmin };
