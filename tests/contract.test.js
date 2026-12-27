'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, request, signup, createAdminToken, collectWs, WebSocket } = require('./helpers');

let srv;
let admin;
let fan;

test.before(async () => {
  // Shared server: raise the signup allowance so the many signups across
  // contract tests do not hit the default 5/60s production limit.
  srv = await startTestServer({
    config: { ...require('../src/config'), signupRateLimit: { max: 100, windowMs: 60 * 1000 } },
  });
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

test('auth: shared demo login requires the password and grants only fan access', async () => {
  const login = password => request(srv.baseUrl, 'POST', '/api/auth/login', {
    body: { email: 'test@krikbuzz.invalid', password },
  });
  assert.equal((await login('wrong')).status, 401);
  const { status, data } = await login('test123');
  assert.equal(status, 200);
  assert.equal(data.user.name, 'test');
  assert.equal(data.user.role, 'fan');
  assert.ok(data.token);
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

function seedHistory(id, end, start = 1) {
  srv.store.createMatch({ id, title: id, teamA: 'IND', teamB: 'AUS' });
  srv.db.exec('BEGIN');
  try {
    for (let seq = start; seq <= end; seq++) {
      srv.store.insertBall(id, {
        seq, innings: seq <= 1050 ? 1 : 2, over: Math.floor((seq - 1) / 6), ballInOver: (seq - 1) % 6 + 1,
        batsman: id, bowler: 'Bowler', runs: seq % 7, extras: seq % 11 === 0 ? 1 : 0,
        legal: seq % 11 !== 0, wicket: seq % 301 === 0, commentary: `Delivery ${seq}`,
      });
    }
    srv.db.exec('COMMIT');
  } catch (err) {
    srv.db.exec('ROLLBACK');
    throw err;
  }
  srv.store.updateMatchProgress(id, { lastSeq: end, currentInnings: end <= 1050 ? 1 : 2, currentOver: 0, status: 'live' });
}

test('large gap: HTTP streams beyond 5000, snapshots concurrent writes and respects explicit limit', async (t) => {
  const id = 'http-gap';
  seedHistory(id, 5107);
  const page = srv.store.getBallsSince.bind(srv.store);
  const reads = [];
  t.mock.method(srv.store, 'getBallsSince', (...args) => {
    reads.push(args[2]);
    if (reads.length === 1) setImmediate(() => seedHistory(id, 5108, 5108));
    return page(...args);
  });
  const url = `/api/matches/${id}/balls?since=10`;
  const history = await request(srv.baseUrl, 'GET', url);
  assert.equal(history.headers.get('transfer-encoding'), 'chunked');
  assert.deepEqual(history.data.balls.map((b) => b.seq), Array.from({ length: 5097 }, (_, i) => i + 11));
  assert.ok(reads.length > 10 && reads.every((size) => size <= 500));
  const limited = await request(srv.baseUrl, 'GET', `${url}&limit=2`);
  assert.deepEqual(limited.data.balls, history.data.balls.slice(0, 2));
  const tail = await request(srv.baseUrl, 'GET', `/api/matches/${id}/balls?since=5107`);
  assert.deepEqual(tail.data.balls.map((b) => b.seq), [5108]);
});

test('large gap: HTTP reset interrupts incomplete history instead of mixing cycles', async (t) => {
  const id = 'http-reset';
  seedHistory(id, 1100);
  const page = srv.store.getBallsSince.bind(srv.store);
  t.mock.method(srv.store, 'getBallsSince', (...args) => {
    setImmediate(() => {
      srv.store.resetMatch(id);
      seedHistory(id, 1101, 1101);
    });
    return page(...args);
  }, { times: 1 });
  const path = `/api/matches/${id}/balls?since=0`;
  await assert.rejects(async () => (await fetch(srv.baseUrl + path)).json());
  const retry = await request(srv.baseUrl, 'GET', path);
  assert.deepEqual(retry.data.balls.map((b) => b.seq), [1101]);
});

test('large gap: WS scores each innings, isolates rooms and queues concurrent events after connected', async (t) => {
  const id = 'ws-gap';
  seedHistory(id, 1530);
  const history = srv.store.getBalls(id);
  const { deriveScoreboard } = require('../src/scoring');
  const page = srv.store.getBallsSince.bind(srv.store);
  const reads = [];
  t.mock.method(srv.store, 'getBallsSince', (...args) => {
    reads.push(args[2]);
    if (reads.length === 1) setImmediate(() => {
      seedHistory(id, 1531, 1531);
      srv.hub.publish('demo', { type: 'chat', message: { text: 'other room' } });
      srv.hub.publish(id, { type: 'ball', seq: 1531, ball: srv.store.getLastBall(id) });
      srv.hub.publish(id, { type: 'commentary_update', seq: 1531, commentary: 'updated' });
    });
    return page(...args);
  });
  const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=${id}&since=312`);
  t.after(() => ws.close());
  const { messages, waitFor } = collectWs(ws);
  await waitFor((events) => events.at(-1)?.type === 'commentary_update');
  assert.deepEqual(messages.slice(-3).map((m) => m.type), ['connected', 'ball', 'commentary_update']);
  assert.equal(messages.at(-2).seq, 1531);
  assert.deepEqual(messages.slice(0, -3).map((m) => m.seq), history.slice(312).map((b) => b.seq));
  assert.ok(reads.length >= 3 && reads.every((size) => size <= 500));
  for (const seq of [313, 813, 1050, 1051, 1530]) {
    const event = messages[seq - 313];
    assert.deepEqual(event.ball, history[seq - 1]);
    assert.deepEqual(event.score, deriveScoreboard(history.slice(0, seq).filter((b) => b.innings === event.ball.innings)));
  }
});

test('large gap: reset during WS replay supersedes deleted pages and survives reconnect', async (t) => {
  const id = 'reset-gap';
  seedHistory(id, 1200);
  const page = srv.store.getBallsSince.bind(srv.store);
  t.mock.method(srv.store, 'getBallsSince', (...args) => {
    setImmediate(() => {
      srv.matchService.resetMatch(id);
      seedHistory(id, 1201, 1201);
      srv.hub.publish(id, { type: 'ball', seq: 1201, ball: srv.store.getLastBall(id) });
    });
    return page(...args);
  }, { times: 1 });
  async function replay(since) {
    const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=${id}&since=${since}`);
    t.after(() => ws.close());
    const { messages, waitFor } = collectWs(ws);
    await waitFor((events) => events.some((e) => e.type === 'connected') && events.some((e) => e.seq === 1201));
    return messages;
  }
  const events = await replay(0);
  assert.deepEqual(events.slice(-3).map((e) => e.type), ['connected', 'match_reset', 'ball']);
  assert.equal(events.at(-2).seq, 1200);
  const recovered = await replay(100);
  assert.deepEqual(recovered.map((e) => e.type), ['match_reset', 'ball', 'connected']);
  assert.equal(recovered[1].score.legalBalls, 1);
});

test('large gap: fresh hub and store recover persisted scores and empty reset boundary', async (t) => {
  const id = 'restart-gap';
  seedHistory(id, 1002);
  const store = require('../src/store').createStore(srv.db);
  const hub = require('../src/realtime').createHub({ store });
  const server = require('node:http').createServer();
  hub.attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    hub.close();
    await new Promise((resolve) => server.close(resolve));
  });
  async function replay(since) {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws?matchId=${id}&since=${since}`);
    const { messages, waitFor } = collectWs(ws);
    await waitFor((events) => events.at(-1)?.type === 'connected');
    ws.close();
    return messages;
  }
  const events = await replay(1);
  assert.equal(events.length, 1002);
  assert.deepEqual(events.at(-2).score, require('../src/scoring').deriveScoreboard(store.getBalls(id)));
  srv.store.resetMatch(id);
  const empty = await replay(1002);
  assert.deepEqual(empty[0], { type: 'match_reset', seq: 1002 });
  assert.equal(empty[1].type, 'connected');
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

test('predictions: window stays open mid-over via HTTP and rejects late predictions', async () => {
  srv.store.createMatch({ id: 'predwin', title: 'Pred Window', teamA: 'IND', teamB: 'AUS' });
  const fanA = await signup(srv.baseUrl, 'Window A');
  const fanB = await signup(srv.baseUrl, 'Window B');
  const fanC = await signup(srv.baseUrl, 'Window C');

  const first = await request(srv.baseUrl, 'GET', '/api/matches/predwin/predictions/current', { token: fanA.token });
  assert.equal(first.status, 200);
  assert.deepEqual(
    { innings: first.data.innings, over: first.data.over, open: first.data.open },
    { innings: 1, over: 0, open: true },
  );

  // Predict over 0 -> 6-10 before it starts.
  const p0 = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanA.token,
    body: { innings: 1, over: 0, bucket: '6-10' },
  });
  assert.equal(p0.status, 201);

  // First ball of over 0 (4 runs): over 0 locks, over 1 becomes the open target.
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 4, innings: 1, over: 0, ballInOver: 1 });
  const midOver = await request(srv.baseUrl, 'GET', '/api/matches/predwin/predictions/current', { token: fanA.token });
  assert.deepEqual(
    { innings: midOver.data.innings, over: midOver.data.over, open: midOver.data.open },
    { innings: 1, over: 1, open: true },
  );
  assert.equal(midOver.data.myPrediction, null, 'over 1 has not been predicted yet');

  // Fan A predicts the upcoming over while over 0 is still being bowled.
  const p1a = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanA.token,
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  assert.equal(p1a.status, 201);
  const dup = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanA.token,
    body: { innings: 1, over: 1, bucket: '11+' },
  });
  assert.equal(dup.status, 409, 'one prediction per fan per over');

  // Over 0 has started -> 423; an over that is not the current target -> 423.
  const started = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanB.token,
    body: { innings: 1, over: 0, bucket: '0-5' },
  });
  assert.equal(started.status, 423);
  const tooFar = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanB.token,
    body: { innings: 1, over: 2, bucket: '0-5' },
  });
  assert.equal(tooFar.status, 423);

  // Over 1 stays open through the middle of over 0 (balls 2..5).
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 0, ballInOver: 2 });
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 0, ballInOver: 3 });
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 0, ballInOver: 4 });
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 0, ballInOver: 5 });
  const stillOpen = await request(srv.baseUrl, 'GET', '/api/matches/predwin/predictions/current', { token: fanB.token });
  assert.deepEqual(
    { over: stillOpen.data.over, open: stillOpen.data.open },
    { over: 1, open: true },
  );
  const p1b = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanB.token,
    body: { innings: 1, over: 1, bucket: '11+' },
  });
  assert.equal(p1b.status, 201, 'prediction for the upcoming over accepted mid-over');

  // 6th legal ball of over 0 (2 runs -> over total 6): over 0 closes, over 1 stays the target.
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 2, innings: 1, over: 0, ballInOver: 6 });
  const afterOver = await request(srv.baseUrl, 'GET', '/api/matches/predwin/predictions/current', { token: fanC.token });
  assert.deepEqual(
    { innings: afterOver.data.innings, over: afterOver.data.over, open: afterOver.data.open },
    { innings: 1, over: 1, open: true },
  );

  // First ball of over 1 starts it -> late prediction for over 1 rejected, over 2 opens.
  await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 1, ballInOver: 1 });
  const late = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanC.token,
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  assert.equal(late.status, 423);
  const p2 = await request(srv.baseUrl, 'POST', '/api/matches/predwin/predictions', {
    token: fanC.token,
    body: { innings: 1, over: 2, bucket: '6-10' },
  });
  assert.equal(p2.status, 201);

  // Over 1 is bowled for 0 runs -> fan A (predicted 0-5) scores 10, fan B (11+) scores 0.
  for (let i = 2; i <= 6; i++) {
    await srv.matchService.appendBall('predwin', { batsman: 'A', bowler: 'X', runs: 0, innings: 1, over: 1, ballInOver: i });
  }
  const lb = await request(srv.baseUrl, 'GET', '/api/matches/predwin/leaderboard');
  const byName = Object.fromEntries(lb.data.leaderboard.map((r) => [r.name, r]));
  assert.equal(byName['Window A'].points, 20, 'over 0 exact (6-10) + over 1 exact (0-5)');
  assert.equal(byName['Window A'].correct, 2);
  assert.equal(byName['Window B'].points, 0);
});

test('predictions: chase transition, partial-over scoring and completed match at server level', async () => {
  const baseConfig = require('../src/config');
  const srv2 = await startTestServer({ config: { ...baseConfig, matchMaxOvers: 1 } });
  try {
    assert.equal(srv2.matchService.maxOvers, 1);
    srv2.store.createMatch({ id: 'predchase', title: 'Pred Chase', teamA: 'IND', teamB: 'AUS' });
    const fan = await signup(srv2.baseUrl, 'Chase Fan');

    // Innings 1 over 0 is open before any ball.
    const first = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/predictions/current', { token: fan.token });
    assert.equal(first.data.open, true);
    assert.equal(first.data.innings, 1);
    assert.equal(first.data.over, 0);

    const pInn1 = await request(srv2.baseUrl, 'POST', '/api/matches/predchase/predictions', {
      token: fan.token,
      body: { innings: 1, over: 0, bucket: '0-5' },
    });
    assert.equal(pInn1.status, 201);

    // Innings 1's only over (MATCH_MAX_OVERS=1): 6 runs -> target 7.
    for (let i = 1; i <= 6; i++) {
      await srv2.matchService.appendBall('predchase', { batsman: 'A', bowler: 'X', runs: 1, innings: 1, over: 0, ballInOver: i });
      if (i === 1) {
        // During innings 1's final over the next over to be bowled is the chase's first.
        const mid = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/predictions/current', { token: fan.token });
        assert.deepEqual(
          { innings: mid.data.innings, over: mid.data.over, open: mid.data.open },
          { innings: 2, over: 0, open: true },
        );
        const lateInn1 = await request(srv2.baseUrl, 'POST', '/api/matches/predchase/predictions', {
          token: fan.token,
          body: { innings: 1, over: 0, bucket: '0-5' },
        });
        assert.equal(lateInn1.status, 409, 'already predicted innings 1 over 0');
      }
    }

    // Innings 1 closed at the over limit -> chase over 0 is the open target.
    const chase = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/predictions/current', { token: fan.token });
    assert.deepEqual(
      { innings: chase.data.innings, over: chase.data.over, open: chase.data.open },
      { innings: 2, over: 0, open: true },
    );

    const pChase = await request(srv2.baseUrl, 'POST', '/api/matches/predchase/predictions', {
      token: fan.token,
      body: { innings: 2, over: 0, bucket: '0-5' },
    });
    assert.equal(pChase.status, 201);

    // Chase ball 1: 6 runs -> one short of the 7-run target; the match is on its
    // final over, so no further prediction window exists.
    await srv2.matchService.appendBall('predchase', { batsman: 'A', bowler: 'X', runs: 6, innings: 2, over: 0, ballInOver: 1 });
    const finalOver = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/predictions/current', { token: fan.token });
    assert.equal(finalOver.data.open, false);
    const beyond = await request(srv2.baseUrl, 'POST', '/api/matches/predchase/predictions', {
      token: fan.token,
      body: { innings: 2, over: 1, bucket: '0-5' },
    });
    assert.equal(beyond.status, 423);

    // Chase ball 2: 1 run -> target reached mid-over, match completes.
    await srv2.matchService.appendBall('predchase', { batsman: 'A', bowler: 'X', runs: 1, innings: 2, over: 0, ballInOver: 2 });
    const done = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/predictions/current', { token: fan.token });
    assert.equal(done.data.open, false);

    // Partial over (7 runs -> 6-10) scored at match end: over 0 adjacent to 0-5 -> 3 pts,
    // plus innings 1 over 0 (6 runs -> 6-10) adjacent to 0-5 -> 3 pts.
    const lb = await request(srv2.baseUrl, 'GET', '/api/matches/predchase/leaderboard');
    const row = lb.data.leaderboard.find((r) => r.name === 'Chase Fan');
    assert.equal(row.points, 6);
    assert.equal(row.total, 2);
  } finally {
    await srv2.close();
  }
});

test('websocket: chat broadcast delivers persisted message to connected clients', async () => {
  srv.store.createMatch({ id: 'chatws', title: 'Chat WS', teamA: 'IND', teamB: 'AUS' });
  const user = await signup(srv.baseUrl, 'LiveFan');

  const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=chatws&since=0`);
  const collector = collectWs(ws, { timeoutMs: 4000 });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const connected = await collector.waitFor((msgs) => msgs.some((m) => m.type === 'connected'), 2000);
  assert.equal(connected.done, true, 'ws connected');

  const posted = await request(srv.baseUrl, 'POST', '/api/matches/chatws/chat', {
    token: user.token,
    body: { text: 'Live chat works!' },
  });
  assert.equal(posted.status, 201);

  const delivered = await collector.waitFor(
    (msgs) => msgs.some((m) => m.type === 'chat' && m.message && m.message.id === posted.data.message.id),
    2000
  );
  assert.equal(delivered.done, true, 'chat event delivered');
  const event = collector.messages.find((m) => m.type === 'chat');
  assert.equal(event.message.text, 'Live chat works!');
  assert.equal(event.message.userName, posted.data.message.userName);
  assert.equal(event.message.matchId, 'chatws');
  ws.close();

  const history = await request(srv.baseUrl, 'GET', '/api/matches/chatws/chat');
  assert.equal(history.status, 200);
  assert.ok(history.data.messages.some((m) => m.id === posted.data.message.id));
});

test('chat: persist before one broadcast per room socket; never publish failed writes', async (t) => {
  const room = 'chat-fanout';
  srv.store.createMatch({ id: room, title: 'Fan-out', teamA: 'IND', teamB: 'AUS' });
  const clients = [room, room, 'demo'].map((id) => {
    const ws = new WebSocket(`${srv.wsUrl}/ws?matchId=${id}`);
    t.after(() => ws.close());
    return { ws, log: collectWs(ws) };
  });
  for (const { log } of clients) {
    assert.ok((await log.waitFor((msgs) => msgs.some((m) => m.type === 'connected'))).done);
  }
  const publish = srv.hub.publish;
  const persisted = [];
  t.mock.method(srv.hub, 'publish', (id, event) => {
    if (event.type === 'chat') persisted.push(srv.store.getChat(id).map((m) => m.id));
    publish(id, event);
  });
  const post = () => request(srv.baseUrl, 'POST', `/api/matches/${room}/chat`, {
    token: fan.token, body: { text: 'Great fielding!' },
  });
  const accepted = await post();
  assert.equal(accepted.status, 201);
  t.mock.method(srv.store, 'addChat', () => { throw new Error('write failed'); });
  assert.equal((await post()).status, 500);
  assert.deepEqual(persisted, [[accepted.data.message.id]]);
  // A pong follows all earlier frames on each socket, including the unrelated room.
  for (const [i, { ws, log }] of clients.entries()) {
    ws.send(JSON.stringify({ type: 'ping' }));
    assert.ok((await log.waitFor((msgs) => msgs.some((m) => m.type === 'pong'))).done);
    assert.deepEqual(log.messages.filter((m) => m.type === 'chat'),
      i < 2 ? [{ type: 'chat', message: accepted.data.message }] : []);
  }
});

test('chat: persists, blocks abuse (422), rate limits (429)', async (t) => {
  const broadcasts = t.mock.method(srv.hub, 'publish');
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
  const published = broadcasts.mock.calls.map((call) => call.arguments[1]);
  assert.deepEqual(published.map((event) => event.message.id), history.data.messages.map((m) => m.id));
});

test('chat: a full five-message window reopens at exactly ten seconds', async (t) => {
  srv.store.createMatch({ id: 'window', title: 'Window', teamA: 'IND', teamB: 'AUS' });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const send = () => request(srv.baseUrl, 'POST', '/api/matches/window/chat', {
    token: fan.token, body: { text: 'Good over' },
  });
  for (let i = 0; i < 5; i++) assert.equal((await send()).status, 201);
  now += 9999;
  assert.equal((await send()).status, 429);
  now += 1;
  assert.equal((await send()).status, 201);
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

// ---- Chunk 5: auth & AI rate limiting (isolated servers) ----

test('rate limit: login allows 10 per 60s per IP then 429, recovers after window', async () => {
  const s = await startTestServer();
  try {
    const email = `rl${Date.now()}@example.com`;
    const signup = await request(s.baseUrl, 'POST', '/api/auth/signup', {
      body: { email, password: 'secret123', name: 'RL Fan' },
    });
    assert.equal(signup.status, 201);

    // 10 logins allowed (signup does not count against the login bucket).
    for (let i = 0; i < 10; i++) {
      const res = await request(s.baseUrl, 'POST', '/api/auth/login', {
        body: { email, password: 'secret123' },
      });
      assert.equal(res.status, 200, `login ${i} allowed`);
    }
    const limited = await request(s.baseUrl, 'POST', '/api/auth/login', {
      body: { email, password: 'secret123' },
    });
    assert.equal(limited.status, 429);
    assert.match(limited.data.error, /too many login attempts/i);

    // Recovery after the 60s window: bucket entries expire, login works again.
    await new Promise((r) => setTimeout(r, 61000));
    const after = await request(s.baseUrl, 'POST', '/api/auth/login', {
      body: { email, password: 'secret123' },
    });
    assert.equal(after.status, 200);
  } finally {
    await s.close();
  }
});

test('rate limit: signup allows 5 per 60s per IP then 429, recovers after window', async () => {
  const s = await startTestServer();
  try {
    for (let i = 0; i < 5; i++) {
      const res = await request(s.baseUrl, 'POST', '/api/auth/signup', {
        body: { email: `rls${Date.now()}_${i}@example.com`, password: 'secret123', name: `RL ${i}` },
      });
      assert.equal(res.status, 201, `signup ${i} allowed`);
    }
    const limited = await request(s.baseUrl, 'POST', '/api/auth/signup', {
      body: { email: `rls${Date.now()}_x@example.com`, password: 'secret123', name: 'RL X' },
    });
    assert.equal(limited.status, 429);
    assert.match(limited.data.error, /too many signups/i);

    // Recovery after the 60s window.
    await new Promise((r) => setTimeout(r, 61000));
    const after = await request(s.baseUrl, 'POST', '/api/auth/signup', {
      body: { email: `rls${Date.now()}_y@example.com`, password: 'secret123', name: 'RL Y' },
    });
    assert.equal(after.status, 201);
  } finally {
    await s.close();
  }
});

test('rate limit: ask allows 10 per 60s (anonymous keyed by IP) then 429, recovers after window', async () => {
  const s = await startTestServer();
  try {
    s.store.createMatch({ id: 'rlask', title: 'RL Ask', teamA: 'IND', teamB: 'AUS' });

    for (let i = 0; i < 10; i++) {
      const res = await request(s.baseUrl, 'POST', '/api/matches/rlask/ask', {
        body: { question: 'What is the score?' },
      });
      assert.equal(res.status, 200, `ask ${i} allowed`);
    }
    const limited = await request(s.baseUrl, 'POST', '/api/matches/rlask/ask', {
      body: { question: 'What is the score?' },
    });
    assert.equal(limited.status, 429);
    assert.match(limited.data.error, /too many questions/i);

    // Recovery after the 60s window.
    await new Promise((r) => setTimeout(r, 61000));
    const after = await request(s.baseUrl, 'POST', '/api/matches/rlask/ask', {
      body: { question: 'What is the score?' },
    });
    assert.equal(after.status, 200);
  } finally {
    await s.close();
  }
});

test('websocket: live ball precedes provider completion; REST and replay retain enriched commentary', async () => {
  const config = require('../src/config');
  const adapter = require('../src/ai/openai');
  const previous = { provider: config.aiProvider, commentary: adapter.commentary };
  const gate = Promise.withResolvers();
  let s, ws, replay;
  try {
    config.aiProvider = 'openai-compatible';
    adapter.commentary = () => gate.promise;
    s = await startTestServer();
    const user = await createAdminToken(s.store, s.auth);
    ws = new WebSocket(`${s.wsUrl}/ws?matchId=demo&since=0`);
    const live = collectWs(ws);
    await live.waitFor((msgs) => msgs.some((m) => m.type === 'connected'));
    let responded = false;
    const response = request(s.baseUrl, 'POST', '/api/matches/demo/simulate', {
      token: user.token, body: { count: 1 },
    }).then((res) => { responded = true; return res; });
    await live.waitFor((msgs) => msgs.some((m) => m.type === 'ball'));
    const event = live.messages.find((m) => m.type === 'ball');
    assert.deepEqual(Object.keys(event).sort(), ['ball', 'score', 'seq', 'type']);
    assert.ok(event.ball.commentary);
    assert.equal(s.store.getLastBall('demo').commentary, event.ball.commentary);
    assert.equal(responded, false);

    const commentary = 'A lively start to the innings.';
    gate.resolve(commentary);
    const res = await response;
    assert.equal(res.status, 201);
    assert.deepEqual(res.data, { ball: { ...event.ball, commentary }, score: event.score });
    await live.waitFor((msgs) => msgs.some((m) => m.type === 'commentary_update'));
    assert.deepEqual(live.messages.filter((m) => m.type === 'commentary_update'), [
      { type: 'commentary_update', seq: event.seq, commentary },
    ]);
    replay = new WebSocket(`${s.wsUrl}/ws?matchId=demo&since=0`);
    const history = collectWs(replay);
    await history.waitFor((msgs) => msgs.some((m) => m.type === 'connected'));
    assert.equal(history.messages.find((m) => m.type === 'ball').ball.commentary, commentary);
    const saved = await request(s.baseUrl, 'GET', '/api/matches/demo/balls?since=0&limit=5000');
    assert.equal(saved.data.balls[0].commentary, commentary);
  } finally {
    gate.resolve('');
    config.aiProvider = previous.provider;
    adapter.commentary = previous.commentary;
    ws?.close();
    replay?.close();
    if (s) await s.close();
  }
});

test('websocket: innings_summary is emitted additively after innings_end without changing existing events', async () => {
  const baseConfig = require('../src/config');
  const s = await startTestServer({ config: { ...baseConfig, matchMaxOvers: 1 } });
  try {
    s.store.createMatch({ id: 'g2ws', title: 'G2 WS', teamA: 'IND', teamB: 'AUS' });
    const ws = new WebSocket(`${s.wsUrl}/ws?matchId=g2ws&since=0`);
    const collector = collectWs(ws, { timeoutMs: 4000 });
    await collector.waitFor((msgs) => msgs.some((m) => m.type === 'connected'));

    for (let b = 1; b <= 6; b++) {
      await s.matchService.appendBall('g2ws', {
        innings: 1,
        over: 0,
        ballInOver: b,
        batsman: 'Rohit',
        bowler: 'Starc',
        runs: 1,
        extras: 0,
        extraType: null,
        wicket: false,
      });
    }

    await collector.waitFor((msgs) => msgs.some((m) => m.type === 'innings_summary'));

    const ballMsgs = collector.messages.filter((m) => m.type === 'ball');
    assert.equal(ballMsgs.length, 6);
    assert.deepEqual(Object.keys(ballMsgs[0]).sort(), ['ball', 'score', 'seq', 'type']);

    const overEnd = collector.messages.find((m) => m.type === 'over_end');
    assert.ok(overEnd, 'over_end still emitted');
    assert.deepEqual(Object.keys(overEnd).sort(), ['innings', 'over', 'scored', 'seq', 'total', 'type']);

    const inningsEnd = collector.messages.find((m) => m.type === 'innings_end');
    assert.ok(inningsEnd, 'innings_end still emitted');
    assert.deepEqual(
      Object.keys(inningsEnd).sort(),
      ['innings', 'nextInnings', 'score', 'seq', 'target', 'type']
    );

    const summary = collector.messages.find((m) => m.type === 'innings_summary');
    assert.equal(summary.innings, 1);
    assert.equal(summary.seq, 6);
    assert.equal(summary.provider, 'mock');
    assert.equal(summary.score.runs, 6);
    assert.equal(summary.highlights.length, 3);
    assert.ok(summary.highlights.every((h) => typeof h === 'string' && h.trim().length > 0));
    ws.close();
  } finally {
    await s.close();
  }
});
