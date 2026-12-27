'use strict';

const http = require('http');
const config = require('./config');
const { initDb } = require('./db');
const { createStore } = require('./store');
const { createAuth } = require('./auth');
const { createHub } = require('./realtime');
const { createAI } = require('./ai');
const { createMatchService } = require('./services/matchService');
const { createSimulator } = require('./services/simulator');
const { createApp } = require('./app');
const { ensureAdminSeed, DEMO_EMAIL, demoFan } = require('./seed');

function ensureDemoMatch(store) {
  if (!store.getMatch(config.simulatorMatchId)) {
    return store.createMatch({
      id: config.simulatorMatchId,
      title: 'India vs Australia — Live Demo',
      teamA: 'IND',
      teamB: 'AUS',
    });
  }
}

function createServer({ dbPath = config.dbPath, startSimulator = config.simulatorEnabled, config: serverConfig = config } = {}) {
  const db = initDb(dbPath);
  const store = createStore(db);
  ensureDemoMatch(store);
  ensureAdminSeed(store, serverConfig);
  if (!store.getUserByEmail(DEMO_EMAIL)) store.createUser(demoFan());
  return assembleServer(db, store, serverConfig, startSimulator);
}

async function createCloudServer(databaseUrl, serverConfig = config) {
  const { openPool, createPostgresStore } = require('./postgres');
  const { seedCloudAdmin } = require('./seed');
  const pool = openPool(databaseUrl);
  try {
    const store = await createPostgresStore(pool);
    await ensureDemoMatch(store);
    if (serverConfig.adminAutoSeed && serverConfig.adminPassword) {
      await seedCloudAdmin(store, { email: serverConfig.adminEmail, password: serverConfig.adminPassword }, true);
    }
    if (!await store.getUserByEmail(DEMO_EMAIL)) {
      try {
        await store.createUser(demoFan());
      } catch (err) {
        // Another instance may have seeded the same fan during a rolling deploy.
        if (err.code !== '23505' || !await store.getUserByEmail(DEMO_EMAIL)) throw err;
      }
    }
    return assembleServer({ close: () => pool.end() }, store, serverConfig, serverConfig.simulatorEnabled);
  } catch (err) {
    await pool.end();
    throw err;
  }
}

function assembleServer(db, store, serverConfig, startSimulator) {
  const auth = createAuth({ store });
  const hub = createHub({ store });
  const ai = createAI({ store });
  const matchService = createMatchService({ store, hub, ai, config: serverConfig });
  const simulator = createSimulator({ matchService, store, config: serverConfig });

  const app = createApp({ store, auth, matchService, simulator, ai, hub, config: serverConfig });
  const server = http.createServer(app);
  hub.attach(server);

  if (startSimulator) simulator.start();

  async function close() {
    simulator.stop();
    hub.close();
    await new Promise((resolve) => server.close(resolve));
    try {
      await db.close();
    } catch {
      /* already closed */
    }
  }

  return { server, app, store, auth, hub, ai, matchService, simulator, db, close };
}

async function start() {
  if (process.env.RENDER === 'true' && !process.env.DATABASE_URL) throw new Error('DATABASE_URL required on Render');
  const ctx = process.env.DATABASE_URL ? await createCloudServer(process.env.DATABASE_URL) : createServer();
  ctx.server.listen(config.port, config.host, () => {
    console.log(`Krikbuzz Live listening on http://localhost:${config.port}`);
  });
  const shutdown = () => {
    ctx.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) start().catch(err => {
  console.error('Startup failed. Check DATABASE_URL and server configuration.', err.code || err.name);
  process.exitCode = 1;
});

module.exports = { createServer, createCloudServer, ensureDemoMatch };
