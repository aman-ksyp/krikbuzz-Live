'use strict';

const path = require('path');
const express = require('express');
const { createAuthRoutes } = require('./routes/auth');
const { createMatchRoutes } = require('./routes/matches');

function createApp({ store, auth, matchService, simulator, ai, hub, config = require('./config') }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  app.use('/api/auth', createAuthRoutes({ store, auth, config }));
  app.use('/api', createMatchRoutes({ store, auth, matchService, simulator, ai, hub, config }));

  // Static client
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // Error handler (including malformed JSON bodies)
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err && err.status) return res.status(err.status).json({ error: err.message });
    console.error('[error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
