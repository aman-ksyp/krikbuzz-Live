'use strict';

/**
 * Seed script: creates an admin user and the demo match.
 * Usage: node scripts/seed.js [adminEmail] [adminPassword]
 */
const config = require('../src/config');
const { initDb } = require('../src/db');
const { createStore } = require('../src/store');
const { hashPassword } = require('../src/auth');
const { ensureDemoMatch } = require('../src/server');

const email = (process.argv[2] || 'admin@krikbuzz.local').toLowerCase();
const password = process.argv[3] || 'admin123';

const db = initDb(config.dbPath);
const store = createStore(db);

ensureDemoMatch(store);

let admin = store.getUserByEmail(email);
if (!admin) {
  admin = store.createUser({
    email,
    name: 'Admin',
    passwordHash: hashPassword(password),
    role: 'admin',
  });
  console.log(`Created admin ${email} (password: ${password})`);
} else {
  console.log(`Admin ${email} already exists`);
}

console.log(`Match "${config.simulatorMatchId}" ready. Start server with: npm start`);
db.close();
