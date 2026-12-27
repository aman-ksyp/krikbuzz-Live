'use strict';

/**
 * Seed script: creates or updates an admin user and ensures the demo match.
 * Usage: node scripts/seed.js [adminEmail] [adminPassword]
 * Credentials fall back to ADMIN_EMAIL / ADMIN_PASSWORD, then (non-production
 * only) the documented local development default.
 */
const config = require('../src/config');
const { initDb } = require('../src/db');
const { createStore } = require('../src/store');
const { ensureDemoMatch } = require('../src/server');
const { resolveAdminCredentials, seedAdmin } = require('../src/seed');

const credentials = resolveAdminCredentials({
  email: process.argv[2] || config.adminEmail,
  password: process.argv[3] || config.adminPassword,
});

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.RENDER === 'true') throw new Error('DATABASE_URL required');
  const { openPool, createPostgresStore } = require('../src/postgres');
  const { seedCloudAdmin } = require('../src/seed');
  const db = url ? openPool(url) : initDb(config.dbPath);
  try {
    const store = url ? await createPostgresStore(db) : createStore(db);
    await ensureDemoMatch(store);
    const { action } = url ? await seedCloudAdmin(store, credentials) : seedAdmin(store, credentials);
    console.log(action === 'created' ? `Created admin ${credentials.email}` : `Updated admin ${credentials.email}`);
    if (credentials.isDefault) console.log('Using the documented development default password (set ADMIN_PASSWORD to override).');
    console.log(`Match "${config.simulatorMatchId}" ready. Start server with: npm start`);
  } finally {
    if (url) await db.end();
    else db.close();
  }
}

main().catch(err => {
  console.error('Seed failed. Check database settings and custom admin credentials.', err.code || err.name);
  process.exitCode = 1;
});
