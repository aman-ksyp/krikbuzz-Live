'use strict';

const asyncHandler = require('../asyncHandler');

const express = require('express');
const { hashPassword, verifyPassword, issueToken } = require('../auth');
const { createRateLimiter } = require('../rateLimit');

function isEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

function createAuthRoutes({ store, auth, config = require('../config') }) {
  const router = express.Router();

  const loginLimit = createRateLimiter({
    max: config.loginRateLimit.max,
    windowMs: config.loginRateLimit.windowMs,
    keyFn: (req) => req.ip,
    prefix: 'login',
    message: 'Too many login attempts, try again later',
  });
  const signupLimit = createRateLimiter({
    max: config.signupRateLimit.max,
    windowMs: config.signupRateLimit.windowMs,
    keyFn: (req) => req.ip,
    prefix: 'signup',
    message: 'Too many signups, try again later',
  });

  router.post('/signup', signupLimit, asyncHandler(async (req, res) => {
    const { email, password, name } = req.body || {};
    if (!isEmail(email)) return res.status(400).json({ error: 'Valid email required' });
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name required' });

    const normalized = email.toLowerCase().trim();
    if (await store.getUserByEmail(normalized)) return res.status(409).json({ error: 'Email already registered' });

    // Role is always fan on signup; admins are seeded by script.
    const user = await store.createUser({
      email: normalized,
      name: name.trim().slice(0, 60),
      passwordHash: hashPassword(password),
      role: 'fan',
    });
    const token = issueToken(user);
    res.status(201).json({ token, user: publicUser(user) });
  }));

  router.post('/login', loginLimit, asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!isEmail(email) || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password required' });
    }
    const user = await store.getUserByEmail(email.toLowerCase().trim());
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    res.json({ token: issueToken(user), user: publicUser(user) });
  }));

  router.get('/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}

module.exports = { createAuthRoutes };
