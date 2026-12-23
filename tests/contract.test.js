'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, request, signup, createAdminToken, collectWs, WebSocket } = require('./helpers');

let srv;
let admin;
let fan;

test.before(async () => {
  srv = await startTestServer();
  admin = await createAdminToken(srv.store, srv.auth);
  fan = await signup(srv.baseUrl, 'Fan One');
});

test.after(async () => {
  await srv.close();
});

test('GET /api/health -> { status: "ok" }', async () => {
  const res = await request(srv.baseUrl, 'GET', '/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { status: 'ok' });
});

test('auth: signup returns token + user; login works; role cannot be escalated', async () => {
  const email = `escalate${Date.now()}@example.com`;
  const res = await request(srv.baseUrl, 'POST', '/api/auth/signup', {
    body: { email, password: 'secret123', name: 'Sneaky', role: 'admin' },
  });
  assert.equal(res.status, 201);
  assert.ok(res.data.token);
  assert.equal(res.data.user.role, 'fan');
  assert.equal(res.data.user.password_hash, undefined);

  const login = await request(srv.baseUrl, 'POST', '/api/auth/login', {
    body: { email, password: 'secret123' },
  });
  assert.equal(login.status, 200);
  assert.ok(login.data.token);

  const bad = await request(srv.baseUrl, 'POST', '/api/auth/login', {
    body: { email, password: 'wrong' },
  });
  assert.equal(bad.status, 401);

  const me = await request(srv.baseUrl, 'GET', '/api/auth/me', { token: res.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'fan');

  const noAuth = await request(srv.baseUrl, 'GET', '/api/auth/me');
  assert.equal(noAuth.status, 401);

  const dup = await request(srv.baseUrl, 'POST', '/api/auth/signup', {
    body: { email, password: 'secret123', name: 'Again' },
  });
  assert.equal(dup.status, 409);
});

test('matches: GET /api/matches includes demo', async () => {
  const res = await request(srv.baseUrl, 'GET', '/api/matches');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.matches));
  const demo = res.data.matches.find((m) => m.id === 'demo');
  assert.ok(demo, 'demo match exists');
  assert.equal(demo.scoreboard.runs, 0);
  assert.equal(demo.scoreboard.wickets, 0);
});

test('simulate: admin only; appends balls with increasing seq', async () => {
  const forbidden = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', {
    token: fan.token,
    body: {},
  });
  assert.equal(forbidden.status, 403);

  const unauth = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', { body: {} });
  assert.equal(unauth.status, 401);

  const first = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', {
    token: admin.token,
    body: {},
  });
  assert.equal(first.status, 201);
  assert.equal(first.data.ball.seq, 1);

  const second = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', {
    token: admin.token,
    body: {},
  });
  assert.equal(second.status, 201);
  assert.equal(second.data.ball.seq, 2);
  assert.equal(typeof second.data.score.runs, 'number');
  assert.ok(second.data.ball.commentary.length > 0, 'commentary generated');
});

test('balls: GET /api/matches/:id/balls?since=<seq> returns only balls after seq ascending', async () => {
  const all = await request(srv.baseUrl, 'GET', '/api/matches/demo/balls?since=0');
  assert.equal(all.status, 200);
  const seqs = all.data.balls.map((b) => b.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  assert.ok(seqs.length >= 2);

  const since = await request(srv.baseUrl, 'GET', `/api/matches/demo/balls?since=${seqs[0]}`);
  assert.ok(since.data.balls.every((b) => b.seq > seqs[0]));
  assert.equal(since.data.balls.length, seqs.length - 1);
});

test('websocket: replay since, then live ball within 1s, increasing seq', async () => {
  const current = await request(srv.baseUrl, 'GET', '/api/matches/demo/balls?since=0');
  const lastSeq = current.data.balls[current.data.balls.length - 1].seq;

  const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=0`);
  const collector = collectWs(ws, { timeoutMs: 4000 });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  // Replay should arrive (all balls from 0) before any live ball.
  const replayed = await collector.waitFor((msgs) => msgs.filter((m) => m.type === 'ball').length >= lastSeq, 2000);
  assert.equal(replayed.done, true, 'replay delivered');
  const replayBalls = collector.messages.filter((m) => m.type === 'ball');
  assert.deepEqual(
    replayBalls.map((m) => m.seq),
    [...Array(lastSeq).keys()].map((i) => i + 1)
  );

  // Trigger a live ball; it must arrive within 1s.
  const started = Date.now();
  const sim = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', { token: admin.token, body: {} });
  assert.equal(sim.status, 201);
  const liveSeq = sim.data.ball.seq;

  const live = await collector.waitFor((msgs) => msgs.some((m) => m.type === 'ball' && m.seq === liveSeq), 1000);
  assert.equal(live.done, true, 'live ball arrived within 1s');
  assert.ok(Date.now() - started < 1000);
  const msg = collector.messages.find((m) => m.type === 'ball' && m.seq === liveSeq);
  assert.equal(msg.ball.seq, liveSeq);
  assert.equal(typeof msg.seq, 'number');

  // Reconnect with since=lastSeq-1 must replay exactly the missed ball, in order, before live.
  ws.close();
  const ws2 = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=${liveSeq - 1}`);
  const c2 = collectWs(ws2, { timeoutMs: 3000 });
  await new Promise((resolve, reject) => {
    ws2.once('open', resolve);
    ws2.once('error', reject);
  });
  const again = await c2.waitFor((msgs) => msgs.some((m) => m.type === 'ball' && m.seq === liveSeq), 2000);
  assert.equal(again.done, true);
  const seqs = c2.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
  assert.deepEqual(seqs, [liveSeq]);
  ws2.close();
});

test('websocket: 50 clients all receive a live ball within 1 second', async () => {
  const CLIENTS = 50;
  const sockets = [];
  const collectors = [];
  for (let i = 0; i < CLIENTS; i++) {
    const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=demo&since=999999`);
    sockets.push(ws);
    collectors.push(collectWs(ws, { timeoutMs: 4000 }));
  }
  await Promise.all(
    sockets.map(
      (ws) =>
        new Promise((resolve, reject) => {
          ws.once('open', resolve);
          ws.once('error', reject);
        })
    )
  );

  const started = Date.now();
  const sim = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', { token: admin.token, body: {} });
  const seq = sim.data.ball.seq;

  const results = await Promise.all(
    collectors.map((c) => c.waitFor((msgs) => msgs.some((m) => m.type === 'ball' && m.seq === seq), 1000))
  );
  const elapsed = Date.now() - started;
  assert.ok(results.every((r) => r.done), `all clients got ball, got ${results.filter((r) => r.done).length}/${CLIENTS}`);
  assert.ok(elapsed < 1000, `fan-out took ${elapsed}ms`);

  sockets.forEach((ws) => ws.close());
});

test('predictions: lock after over starts, one per fan per over, scored at over end', async () => {
  // Create a dedicated match for clean prediction state.
  srv.store.createMatch({ id: 'predtest', title: 'Pred Test', teamA: 'IND', teamB: 'AUS' });

  // Over 0 is open before any ball.
  const current = await request(srv.baseUrl, 'GET', '/api/matches/predtest/predictions/current', {
    token: fan.token,
  });
  assert.equal(current.status, 200);
  assert.equal(current.data.open, true);
  assert.equal(current.data.over, 0);
  assert.equal(current.data.innings, 1);

  // Predict over 0 -> 6-10.
  const pred1 = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan.token,
    body: { innings: 1, over: 0, bucket: '6-10' },
  });
  assert.equal(pred1.status, 201);

  // Duplicate -> 409.
  const dup = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan.token,
    body: { innings: 1, over: 0, bucket: '0-5' },
  });
  assert.equal(dup.status, 409);

  // Invalid bucket -> 400.
  const bad = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan.token,
    body: { innings: 1, over: 1, bucket: '99' },
  });
  assert.equal(bad.status, 400);

  // Another fan predicts over 0 -> 0-5.
  const fan2 = await signup(srv.baseUrl, 'Fan Two');
  const pred2 = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan2.token,
    body: { innings: 1, over: 0, bucket: '0-5' },
  });
  assert.equal(pred2.status, 201);

  // Simulate the first ball of over 0 -> predictions for over 0 lock.
  await srv.matchService.appendBall('predtest', { batsman: 'A', bowler: 'X', runs: 4, innings: 1, over: 0, ballInOver: 1 });
  const late = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan2.token,
    body: { innings: 1, over: 0, bucket: '11+' },
  });
  assert.equal(late.status, 409, 'fan2 already predicted');

  const fan3 = await signup(srv.baseUrl, 'Fan Three');
  const locked = await request(srv.baseUrl, 'POST', '/api/matches/predtest/predictions', {
    token: fan3.token,
    body: { innings: 1, over: 0, bucket: '11+' },
  });
  assert.equal(locked.status, 423, 'over has started, predictions locked');

  // Finish the over with 1 more run (total 5 + extras 2 = 7 -> bucket 6-10).
  for (let i = 2; i <= 6; i++) {
    await srv.matchService.appendBall('predtest', {
      batsman: 'A', bowler: 'X', runs: i === 2 ? 1 : 0, extras: i === 2 ? 2 : 0, innings: 1, over: 0, ballInOver: i,
    });
  }
  // fan1 exact (6-10) = 10, fan2 adjacent (0-5) = 3.
  const lb = await request(srv.baseUrl, 'GET', '/api/matches/predtest/leaderboard');
  assert.equal(lb.status, 200);
  const byName = Object.fromEntries(lb.data.leaderboard.map((r) => [r.name, r]));
  assert.equal(byName['Fan One'].points, 10);
  assert.equal(byName['Fan Two'].points, 3);
  assert.equal(byName['Fan One'].correct, 1);

  // Next over is open for predictions now (over 1).
  const next = await request(srv.baseUrl, 'GET', '/api/matches/predtest/predictions/current', {
    token: fan.token,
  });
  assert.equal(next.data.open, true);
  assert.equal(next.data.over, 1);
});

test('chat: persists, blocks abuse (422), rate limits (429)', async () => {
  srv.store.createMatch({ id: 'chattest', title: 'Chat Test', teamA: 'IND', teamB: 'AUS' });
  const user = await signup(srv.baseUrl, 'Chatter');

  const ok = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
    token: user.token,
    body: { text: 'What a match!' },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.message.text, 'What a match!');

  const abuse = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
    token: user.token,
    body: { text: 'you are an idiot' },
  });
  assert.equal(abuse.status, 422);

  const unauth = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
    body: { text: 'hello' },
  });
  assert.equal(unauth.status, 401);

  const empty = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
    token: user.token,
    body: { text: '   ' },
  });
  assert.equal(empty.status, 400);

  // 4 more allowed (total 5 in window), 6th -> 429.
  for (let i = 0; i < 4; i++) {
    const res = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
      token: user.token,
      body: { text: `Message ${i}` },
    });
    assert.equal(res.status, 201, `message ${i} allowed`);
  }
  const limited = await request(srv.baseUrl, 'POST', '/api/matches/chattest/chat', {
    token: user.token,
    body: { text: 'One too many' },
  });
  assert.equal(limited.status, 429);

  const history = await request(srv.baseUrl, 'GET', '/api/matches/chattest/chat');
  assert.equal(history.status, 200);
  assert.equal(history.data.messages.length, 5);
});

test('ask: grounded answer from stored data, refuses unknown', async () => {
  const score = await request(srv.baseUrl, 'POST', '/api/matches/demo/ask', {
    body: { question: 'What is the score?' },
  });
  assert.equal(score.status, 200);
  assert.equal(score.data.grounded, true);
  assert.match(score.data.answer, /\d+\/\d+/);

  const top = await request(srv.baseUrl, 'POST', '/api/matches/demo/ask', {
    body: { question: 'Who is the top scorer?' },
  });
  assert.equal(top.status, 200);
  assert.equal(top.data.grounded, true);

  const unknown = await request(srv.baseUrl, 'POST', '/api/matches/demo/ask', {
    body: { question: 'Who will win the match?' },
  });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.data.grounded, false);
  assert.match(unknown.data.answer, /don't have that information/i);

  const empty = await request(srv.baseUrl, 'POST', '/api/matches/demo/ask', { body: { question: '' } });
  assert.equal(empty.status, 400);
});

test('validation: malformed JSON and missing match return correct errors', async () => {
  const badJson = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(badJson.status, 400);

  const missing = await request(srv.baseUrl, 'GET', '/api/matches/nope/balls');
  assert.equal(missing.status, 404);

  const notFound = await request(srv.baseUrl, 'GET', '/api/nope');
  assert.equal(notFound.status, 404);
});
