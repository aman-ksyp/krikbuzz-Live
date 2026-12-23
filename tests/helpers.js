'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const { createServer } = require('../src/server');

async function startTestServer(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-test-'));
  const dbPath = path.join(dir, 'test.db');
  const ctx = createServer({ dbPath, startSimulator: false, ...options });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}`;

  async function close() {
    await ctx.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  return { ...ctx, port, baseUrl, wsUrl, close, dbPath };
}

async function request(baseUrl, method, urlPath, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, data, headers: res.headers };
}

let emailCounter = 0;
async function signup(baseUrl, name = 'Fan') {
  emailCounter += 1;
  const email = `fan${Date.now()}_${emailCounter}@example.com`;
  const res = await request(baseUrl, 'POST', '/api/auth/signup', {
    body: { email, password: 'secret123', name },
  });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

async function createAdminToken(store, auth) {
  const { hashPassword } = require('../src/auth');
  emailCounter += 1;
  const user = store.createUser({
    email: `admin${Date.now()}_${emailCounter}@example.com`,
    name: 'Admin',
    passwordHash: hashPassword('secret123'),
    role: 'admin',
  });
  const { issueToken } = require('../src/auth');
  return { token: issueToken(user), user };
}

/** Collect WS messages until predicate or timeout. */
function collectWs(ws, { timeoutMs = 4000 } = {}) {
  const messages = [];
  const waiters = [];
  const timer = setTimeout(() => {
    while (waiters.length) waiters.shift()({ done: true, messages });
  }, timeoutMs);

  ws.on('message', (data) => {
    try {
      messages.push(JSON.parse(data.toString()));
    } catch {
      /* ignore */
    }
    while (waiters.length) {
      const w = waiters[0];
      if (w.predicate(messages)) {
        waiters.shift();
        clearTimeout(timer);
        w.resolve({ done: true, messages });
      } else break;
    }
  });

  function waitFor(predicate, timeout = timeoutMs) {
    if (predicate(messages)) return Promise.resolve({ done: true, messages });
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve({ done: false, messages }), timeout);
      waiters.push({
        predicate,
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
      });
    });
  }

  return { messages, waitFor };
}

module.exports = { startTestServer, request, signup, createAdminToken, collectWs, WebSocket };
