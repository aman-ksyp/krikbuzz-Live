'use strict';

const path = require('path');

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

const config = {
  port: toInt(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'krikbuzz.db'),
  tokenSecret: process.env.TOKEN_SECRET || 'krikbuzz-dev-secret-change-me',
  tokenTtlSec: toInt(process.env.TOKEN_TTL_SEC, 60 * 60 * 24 * 30),

  aiProvider: (process.env.AI_PROVIDER || 'mock').toLowerCase(),
  aiBaseUrl: (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  aiApiKey: process.env.AI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  aiTimeoutMs: toInt(process.env.AI_TIMEOUT_MS, 6000),

  simulatorEnabled: toBool(process.env.SIMULATOR_ENABLED, true),
  simulatorIntervalMs: Math.min(toInt(process.env.SIMULATOR_INTERVAL_MS, 2500), 3000),
  simulatorMatchId: process.env.SIMULATOR_MATCH_ID || 'demo',
  matchMaxOvers: toInt(process.env.MATCH_MAX_OVERS, 20),

  chatRateLimit: { max: 5, windowMs: 10 * 1000 },
  replayLimit: 500,

  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.local').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminAutoSeed: toBool(process.env.ADMIN_AUTO_SEED, true),
};

module.exports = config;
