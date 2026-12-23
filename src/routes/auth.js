'use strict';

const express = require('express');
const { hashPassword, verifyPassword, issueToken } = require('../auth');

function isEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

function createAuthRoutes({ store, auth }) {
  const router = express.Router();

  router.post('/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    if (!isEmail(email)) return res.status(400).json({ error: 'Valid email required' });
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name required' });

    const normalized = email.toLowerCase().trim();
    if (store.getUserByEmail(normalized)) return res.status(409).json({ error: 'Email already registered' });

    // Role is always fan on signup; admins are seeded by script.
    const user = store.createUser({
      email: normalized,
      name: name.trim().slice(0, 60),
      passwordHash: hashPassword(password),
      role: 'fan',
    });
    const token = issueToken(user);
    res.status(201).json({ token, user: publicUser(user) });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!isEmail(email) || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password required' });
    }
    const user = store.getUserByEmail(email.toLowerCase().trim());
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    res.json({ token: issueToken(user), user: publicUser(user) });
  });

  router.get('/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}

module.exports = { createAuthRoutes };
