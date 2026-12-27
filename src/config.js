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

const DEV_TOKEN_SECRET = 'krikbuzz-dev-secret-change-me';
const MIN_TOKEN_SECRET_LENGTH = 32;
const AI_TOKEN_FIELDS = ['max_tokens', 'max_completion_tokens'];

const AI_TOKEN_FIELD_ERROR = `AI_TOKEN_FIELD must be one of: ${AI_TOKEN_FIELDS.join(', ')}`;

function resolveAiTokenField(value) {
  const raw = value === undefined || value === null ? '' : String(value).trim();
  if (!raw) return 'max_tokens';
  if (!AI_TOKEN_FIELDS.includes(raw)) {
    throw new Error(`${AI_TOKEN_FIELD_ERROR} (got "${raw}")`);
  }
  return raw;
}

function isProduction(env) {
  return String((env && env.NODE_ENV) || '').trim().toLowerCase() === 'production';
}

function resolveTokenSecret({ secret, env = process.env } = {}) {
  const raw = secret !== undefined ? String(secret || '') : String(env.TOKEN_SECRET || '');
  if (!isProduction(env)) return raw || DEV_TOKEN_SECRET;

  const value = raw.trim();
  if (!value) {
    throw new Error('TOKEN_SECRET is required in production (NODE_ENV=production)');
  }
  if (value === DEV_TOKEN_SECRET) {
    throw new Error('TOKEN_SECRET must not use the development default in production');
  }
  if (value.length < MIN_TOKEN_SECRET_LENGTH) {
    throw new Error(`TOKEN_SECRET must be at least ${MIN_TOKEN_SECRET_LENGTH} characters in production`);
  }
  return value;
}

const config = {
  port: toInt(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'krikbuzz.db'),
  tokenSecret: resolveTokenSecret({ env: process.env }),
  tokenTtlSec: toInt(process.env.TOKEN_TTL_SEC, 60 * 60 * 24 * 30),

  aiProvider: (process.env.AI_PROVIDER || 'mock').toLowerCase(),
  aiBaseUrl: (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  aiApiKey: process.env.AI_API_KEY || '',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || '').trim().replace(/^models\//, ''),
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  aiTimeoutMs: toInt(process.env.AI_TIMEOUT_MS, 6000),
  aiTokenField: resolveAiTokenField(process.env.AI_TOKEN_FIELD),
  aiMinTokens: toInt(process.env.AI_MIN_TOKENS, 0),
  aiReasoningEffort: process.env.AI_REASONING_EFFORT || '',
  aiIncludeReasoning:
    process.env.AI_INCLUDE_REASONING === undefined || process.env.AI_INCLUDE_REASONING === ''
      ? undefined
      : toBool(process.env.AI_INCLUDE_REASONING, false),

  simulatorEnabled: toBool(process.env.SIMULATOR_ENABLED, true),
  simulatorIntervalMs: Math.min(toInt(process.env.SIMULATOR_INTERVAL_MS, 2500), 3000),
  simulatorMatchId: process.env.SIMULATOR_MATCH_ID || 'demo',
  matchMaxOvers: toInt(process.env.MATCH_MAX_OVERS, 20),

  chatRateLimit: { max: 5, windowMs: 10 * 1000 },
  loginRateLimit: { max: 10, windowMs: 60 * 1000 },
  signupRateLimit: { max: 5, windowMs: 60 * 1000 },
  askRateLimit: { max: 10, windowMs: 60 * 1000 },
  replayLimit: 500,

  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.local').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminAutoSeed: toBool(process.env.ADMIN_AUTO_SEED, true),
};

module.exports = config;
module.exports.DEV_TOKEN_SECRET = DEV_TOKEN_SECRET;
module.exports.MIN_TOKEN_SECRET_LENGTH = MIN_TOKEN_SECRET_LENGTH;
module.exports.resolveTokenSecret = resolveTokenSecret;
module.exports.AI_TOKEN_FIELDS = AI_TOKEN_FIELDS;
module.exports.resolveAiTokenField = resolveAiTokenField;
