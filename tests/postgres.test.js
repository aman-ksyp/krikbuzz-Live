'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { WebSocket } = require('ws');
const { initDb } = require('../src/db');
const { createStore } = require('../src/store');
const { openPool } = require('../src/postgres');
const { createCloudServer } = require('../src/server');
const { migrate } = require('../scripts/migrate-neon');
const { hashPassword } = require('../src/auth');
const config = require('../src/config');

const local = process.env.TEST_POSTGRES_URL;
test('PostgreSQL: import, replay, atomic scoring, restart and reset', { skip: !local, timeout: 60000 }, async t => {
  const url = new URL(local);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Local test instance only');
  const admin = openPool(local);
  const dbName = 'krikbuzz_' + randomUUID().replaceAll('-', '');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'krikbuzz-import-'));
  const source = path.join(dir, 'source.db');
  let ctx;
  t.after(async () => {
    if (ctx) await ctx.close();
    try { await admin.query(`DROP DATABASE IF EXISTS ${dbName}`); }
    finally {
      await admin.end();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  await admin.query(`CREATE DATABASE ${dbName}`);
  url.pathname = '/' + dbName;
  const db = initDb(source);
  const store = createStore(db);
  const id = config.simulatorMatchId;
  const user = store.createUser({ name: 'Fan', email: 'fan@example.org', passwordHash: hashPassword('test-password') });
  store.createMatch({ id, title: 'Demo', teamA: 'IND', teamB: 'AUS' });
  store.createPrediction({ matchId: id, userId: user.id, innings: 1, over: 0, bucket: '0-5' });
  store.addChat({ matchId: id, userId: user.id, userName: user.name, text: 'Hello' });
  store.appendBallAtomic(id, { innings: 1, over: 0, ballInOver: 1, batsman: 'Gill', bowler: 'Starc', runs: 1, extras: 0, legal: true },
    () => ({ currentInnings: 1, currentOver: 0, status: 'live' }));
  db.close();
  const original = fs.readFileSync(source);
  assert.deepEqual(await migrate(source, url.href), { users: 1, matches: 1, balls: 1, predictions: 1, chat_messages: 1 });
  await assert.rejects(migrate(source, url.href), /not empty/);
  assert.deepEqual(fs.readFileSync(source), original);
  const settings = { ...config, simulatorEnabled: false, adminAutoSeed: false };
  ctx = await createCloudServer(url.href, settings);
  ctx.server.listen(0, '127.0.0.1');
  await once(ctx.server, 'listening');
  const host = `127.0.0.1:${ctx.server.address().port}`;
  const post = async (route, body, token) => {
    const response = await fetch(`http://${host}/api/${route}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    assert.ok(response.ok, `${route}: ${response.status}`);
    return response.json();
  };
  const { token } = await post('auth/login', { email: user.email, password: 'test-password' });
  const signup = await post('auth/signup', { email: 'new@example.org', name: 'New', password: 'test-password' });
  assert.ok(signup.user.id > user.id);
  const { message } = await post(`matches/${id}/chat`, { text: 'Great shot' }, token);
  assert.equal(message.id, 2);
  const socket = new WebSocket(`ws://${host}/ws?matchId=${id}&since=0`);
  const [frame] = await once(socket, 'message');
  socket.close();
  assert.equal(JSON.parse(frame).ball.seq, 1);
  await post(`matches/${id}/predictions`, { innings: 1, over: 1, bucket: '6-10' }, token);
  for (let i = 0; i < 5; i++) await ctx.matchService.appendBall(id, { runs: 0 });
  assert.equal((await ctx.store.getLeaderboard(id))[0].points, 10);
  await ctx.close();
  ctx = await createCloudServer(url.href, settings);
  assert.equal(ctx.store.getMatch(id).last_seq, 6);
  assert.equal(ctx.matchService.scoreboard(id).runs, 1);
  assert.equal((await ctx.store.getChat(id)).length, 2);
  const stale = await createCloudServer(url.href, settings);
  try {
    await ctx.matchService.resetMatch(id);
    assert.deepEqual(await ctx.store.getLeaderboard(id), []);
    assert.equal((await ctx.simulator.tick())[0].ball.seq, 7);
    await assert.rejects(stale.matchService.appendBall(id, { runs: 2 }), { status: 409 });
    assert.equal(stale.store.getLastBall(id).seq, 7);
    assert.equal((await stale.simulator.tick())[0].ball.seq, 8);
  } finally {
    await stale.close();
  }
});
