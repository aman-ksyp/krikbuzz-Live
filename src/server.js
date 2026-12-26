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
const { ensureAdminSeed } = require('./seed');

function ensureDemoMatch(store) {
  if (!store.getMatch(config.simulatorMatchId)) {
    store.createMatch({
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
  const auth = createAuth({ store });
  const hub = createHub({ store });
  const ai = createAI({ store });
  const matchService = createMatchService({ store, hub, ai, config: serverConfig });
  const simulator = createSimulator({ matchService, store, config: serverConfig });

  ensureDemoMatch(store);
  ensureAdminSeed(store, serverConfig);

  const app = createApp({ store, auth, matchService, simulator, ai, hub, config: serverConfig });
  const server = http.createServer(app);
  hub.attach(server);

  if (startSimulator) simulator.start();

  async function close() {
    simulator.stop();
    hub.close();
    await new Promise((resolve) => server.close(resolve));
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }

  return { server, app, store, auth, hub, ai, matchService, simulator, db, close };
}

if (require.main === module) {
  const ctx = createServer();
  ctx.server.listen(config.port, config.host, () => {
    console.log(`Krikbuzz Live listening on http://localhost:${config.port}`);
  });
  const shutdown = () => {
    ctx.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer, ensureDemoMatch };
