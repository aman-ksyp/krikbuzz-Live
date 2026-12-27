'use strict';

const asyncHandler = require('./asyncHandler');

const crypto = require('crypto');
const config = require('./config');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const actual = crypto.scryptSync(password, salt, 32);
  const expectedBuf = Buffer.from(expected, 'hex');
  if (expectedBuf.length !== actual.length) return false;
  return crypto.timingSafeEqual(actual, expectedBuf);
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', config.tokenSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', config.tokenSecret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function issueToken(user) {
  return signToken({ sub: user.id, role: user.role, exp: Date.now() + config.tokenTtlSec * 1000 });
}

function createAuth({ store }) {
  async function authenticate(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) return null;
    const payload = verifyToken(token);
    if (!payload || !payload.sub) return null;
    const user = await store.getUserById(payload.sub);
    if (!user) return null;
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }

  async function requireAuth(req, res, next) {
    const user = await authenticate(req);
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    req.user = user;
    next();
  }

  async function optionalAuth(req, res, next) {
    req.user = await authenticate(req);
    next();
  }

  async function requireAdmin(req, res, next) {
    const user = await authenticate(req);
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    req.user = user;
    next();
  }

  return {
    authenticate,
    requireAuth: asyncHandler(requireAuth),
    optionalAuth: asyncHandler(optionalAuth),
    requireAdmin: asyncHandler(requireAdmin),
  };
}

module.exports = { hashPassword, verifyPassword, signToken, verifyToken, issueToken, createAuth };
