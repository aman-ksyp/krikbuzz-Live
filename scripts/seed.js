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

const db = initDb(config.dbPath);
const store = createStore(db);

try {
  ensureDemoMatch(store);
  const { action } = seedAdmin(store, credentials);
  console.log(action === 'created' ? `Created admin ${credentials.email}` : `Updated admin ${credentials.email}`);
  if (credentials.isDefault) {
    console.log('Using the documented development default password (set ADMIN_PASSWORD to override).');
  }
  console.log(`Match "${config.simulatorMatchId}" ready. Start server with: npm start`);
} finally {
  db.close();
}
