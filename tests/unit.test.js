'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  bucketForOverTotal,
  pointsForPrediction,
  overTotal,
  deriveScoreboard,
  isValidBucket,
} = require('../src/scoring');
const { hashPassword, verifyPassword, signToken, verifyToken, issueToken } = require('../src/auth');
const { createRateLimiter } = require('../src/rateLimit');
const mockAi = require('../src/ai/mock');
const { isGrounded, collectNumbers } = require('../src/ai/facts');

test('scoring: bucketForOverTotal', () => {
  assert.equal(bucketForOverTotal(0), '0-5');
  assert.equal(bucketForOverTotal(5), '0-5');
  assert.equal(bucketForOverTotal(6), '6-10');
  assert.equal(bucketForOverTotal(10), '6-10');
  assert.equal(bucketForOverTotal(11), '11+');
  assert.equal(bucketForOverTotal(30), '11+');
});

test('scoring: pointsForPrediction (10 exact, 3 adjacent, 0 otherwise)', () => {
  assert.equal(pointsForPrediction('0-5', 3), 10);
  assert.equal(pointsForPrediction('0-5', 7), 3);
  assert.equal(pointsForPrediction('0-5', 20), 0);
  assert.equal(pointsForPrediction('6-10', 20), 3);
  assert.equal(pointsForPrediction('11+', 7), 3);
  assert.equal(pointsForPrediction('11+', 12), 10);
  assert.equal(pointsForPrediction('bogus', 3), 0);
});

test('scoring: isValidBucket', () => {
  assert.equal(isValidBucket('0-5'), true);
  assert.equal(isValidBucket('11+'), true);
  assert.equal(isValidBucket('5-10'), false);
});

test('scoring: overTotal includes extras', () => {
  assert.equal(overTotal([{ runs: 4 }, { runs: 1, extras: 1 }, { runs: 0, extras: 1 }]), 7);
});

test('scoring: deriveScoreboard counts legal balls only for overs', () => {
  const balls = [
    { runs: 4, extras: 0, legal: true, wicket: false },
    { runs: 1, extras: 0, legal: true, wicket: false },
    { runs: 0, extras: 1, legal: false, wicket: false }, // wide
    { runs: 0, extras: 0, legal: true, wicket: true }, // wicket on legal ball
    { runs: 6, extras: 0, legal: true, wicket: false },
    { runs: 2, extras: 0, legal: true, wicket: false },
    { runs: 0, extras: 1, legal: false, wicket: false }, // 6th legal not yet reached
  ];
  const s = deriveScoreboard(balls);
  assert.equal(s.legalBalls, 5);
  assert.equal(s.overText, '0.5');
  assert.equal(s.overs, 0);
  assert.equal(s.runs, 15);
  assert.equal(s.wickets, 1);
  assert.equal(s.fours, 1);
  assert.equal(s.sixes, 1);
  assert.equal(s.extras, 2);
  assert.equal(s.runRate, 18); // 15 runs / (5/6 overs) = 18
});

test('scoring: empty scoreboard', () => {
  const s = deriveScoreboard([]);
  assert.equal(s.runs, 0);
  assert.equal(s.overText, '0.0');
  assert.equal(s.runRate, 0);
});

test('auth: hashPassword / verifyPassword', () => {
  const h = hashPassword('secret123');
  assert.ok(h.includes(':'));
  assert.equal(verifyPassword('secret123', h), true);
  assert.equal(verifyPassword('wrong', h), false);
  assert.equal(verifyPassword('secret123', 'garbage'), false);
});

test('auth: token round-trip and tamper detection', () => {
  const token = signToken({ sub: 7, role: 'fan', exp: Date.now() + 60000 });
  const payload = verifyToken(token);
  assert.equal(payload.sub, 7);
  assert.equal(payload.role, 'fan');

  // tamper payload
  const [body, sig] = token.split('.');
  const tampered = Buffer.from(JSON.stringify({ sub: 1, role: 'admin', exp: Date.now() + 60000 })).toString('base64url');
  assert.equal(verifyToken(`${tampered}.${sig}`), null);

  // expiry
  const expired = signToken({ sub: 7, role: 'fan', exp: Date.now() - 1000 });
  assert.equal(verifyToken(expired), null);
});

test('auth: issueToken carries role', () => {
  const token = issueToken({ id: 5, role: 'admin' });
  const payload = verifyToken(token);
  assert.equal(payload.sub, 5);
  assert.equal(payload.role, 'admin');
});

test('moderation: blocks abuse, allows friendly banter', () => {
  assert.equal(mockAi.moderate('What a six!').allowed, true);
  assert.equal(mockAi.moderate('Great batting today, well played').allowed, true);
  assert.equal(mockAi.moderate('you are an idiot').allowed, false);
  assert.equal(mockAi.moderate('fuck this game').allowed, false);
  assert.equal(mockAi.moderate('kill yourself').allowed, false);
  assert.equal(mockAi.moderate('').allowed, true);
});

test('grounding: numbers must come from facts', () => {
  const facts = { score: { runs: 42, wickets: 2, runRate: 7.5 }, topScorer: { name: 'Rohit', runs: 21 } };
  assert.equal(isGrounded('Rohit has 21 runs and team is 42/2', facts), true);
  assert.equal(isGrounded('Rohit has 99 runs', facts), false);
  assert.equal(isGrounded('The run rate is 7.5', facts), true);
  assert.equal(isGrounded('The run rate is 12.4', facts), false);
  assert.ok(collectNumbers(facts).has(42));
});

test('mock AI: answers grounded questions and refuses unknown', () => {
  const facts = {
    match: { id: 'demo', title: 'T', teamA: 'IND', teamB: 'AUS', status: 'live' },
    innings: 1,
    over: 2,
    score: { runs: 42, wickets: 2, overs: '5.0', legalBalls: 30, runRate: 8.4, fours: 3, sixes: 2, extras: 4 },
    batsmen: [{ name: 'Rohit', runs: 21, balls: 15, fours: 2, sixes: 1, outs: 0 }],
    bowlers: [{ name: 'Starc', runs: 18, balls: 12, wickets: 2, extras: 1 }],
    topScorer: { name: 'Rohit', runs: 21, balls: 15, fours: 2, sixes: 1 },
    topWicketTaker: { name: 'Starc', runs: 18, balls: 12, wickets: 2 },
    lastBall: null,
    currentOverBalls: [],
    currentOverTotal: 0,
    recentBalls: [],
    oversSummary: [{ innings: 1, over: 0, total: 9, bucket: '6-10' }],
    ballCount: 30,
  };
  const score = mockAi.answerQuestion('What is the score?', facts);
  assert.equal(score.grounded, true);
  assert.match(score.answer, /42\/2/);
  assert.match(score.answer, /5\.0/);

  const top = mockAi.answerQuestion('Who is the top scorer?', facts);
  assert.equal(top.grounded, true);
  assert.match(top.answer, /Rohit/);
  assert.match(top.answer, /21/);

  const over = mockAi.answerQuestion('How many runs in over 1?', facts);
  assert.equal(over.grounded, true);
  assert.match(over.answer, /9 runs/);

  const unknown = mockAi.answerQuestion('Who will win the match?', facts);
  assert.equal(unknown.grounded, false);
  assert.match(unknown.answer, /don't have that information/i);

  const unknownPlayer = mockAi.answerQuestion('How many runs did Dhoni score?', facts);
  assert.equal(unknownPlayer.grounded, false);
});

// ---- P0 Fix #1: innings lifecycle regression tests ----

const { initDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createMatchService } = require('../src/services/matchService');
const { createSimulator } = require('../src/services/simulator');

function makeHarness(maxOvers) {
  const db = initDb(':memory:');
  const store = createStore(db);
  const events = [];
  const hub = { publish: (matchId, msg) => events.push(msg) };
  const ai = { commentary: async () => '' };
  const matchService = createMatchService({ store, hub, ai, config: { matchMaxOvers: maxOvers } });
  return { db, store, hub, ai, matchService, events };
}

function ballInput(over, ballInOver, innings, extra = {}) {
  return {
    innings,
    over,
    ballInOver,
    batsman: 'Rohit',
    bowler: 'Starc',
    runs: 1,
    extras: 0,
    extraType: null,
    wicket: false,
    ...extra,
  };
}

test('innings: over limit ends innings 1 and starts innings 2', async () => {
  const { store, matchService, events } = makeHarness(2);
  store.createMatch({ id: 'm1', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // 2 overs = 12 legal balls in innings 1 (6 per over).
  for (let o = 0; o < 2; o++) {
    for (let b = 1; b <= 6; b++) {
      await matchService.appendBall('m1', ballInput(o, b, 1));
    }
  }
  let match = store.getMatch('m1');
  assert.equal(match.current_innings, 2);
  assert.equal(match.current_over, 0);
  assert.equal(match.status, 'live');
  assert.equal(matchService.scoreboard('m1', 1).legalBalls, 12);
  assert.ok(events.some((e) => e.type === 'innings_end' && e.innings === 1 && e.nextInnings === 2));
});

test('innings: 10 wickets ends an innings early', async () => {
  const { store, matchService } = makeHarness(20);
  store.createMatch({ id: 'm2', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let i = 0; i < 10; i++) {
    await matchService.appendBall('m2', ballInput(Math.floor(i / 6), (i % 6) + 1, 1, { runs: 0, wicket: true }));
  }
  const match = store.getMatch('m2');
  assert.equal(match.current_innings, 2);
  assert.equal(matchService.scoreboard('m2', 1).wickets, 10);
});

test('innings: chase target completes the match and blocks further balls', async () => {
  const { store, matchService, events } = makeHarness(1);
  store.createMatch({ id: 'm3', title: 'T', teamA: 'IND', teamB: 'AUS' });
  // Innings 1: 6 legal balls, 6 runs.
  for (let b = 1; b <= 6; b++) await matchService.appendBall('m3', ballInput(0, b, 1));
  assert.equal(matchService.scoreboard('m3', 1).runs, 6);
  assert.equal(matchService.targetFor('m3'), 7);
  // Innings 2: chase 7 with a boundary sequence (6 then 1).
  await matchService.appendBall('m3', ballInput(0, 1, 2, { runs: 6 }));
  await matchService.appendBall('m3', ballInput(0, 2, 2, { runs: 1 }));
  const match = store.getMatch('m3');
  assert.equal(match.status, 'completed');
  assert.ok(events.some((e) => e.type === 'match_end'));
  assert.equal(matchService.nextSlot(match), null);
  await assert.rejects(() => matchService.appendBall('m3', ballInput(0, 3, 2)), /completed/i);
});

test('simulator: completes a match then restarts a fresh cycle with monotonic seq', async () => {
  const { store, matchService, events } = makeHarness(1);
  store.createMatch({ id: 'demo', title: 'T', teamA: 'IND', teamB: 'AUS' });
  const config = { simulatorMatchId: 'demo', simulatorEnabled: true, simulatorIntervalMs: 1000, matchMaxOvers: 1 };
  const simulator = createSimulator({ matchService, store, config });

  // Drive balls until the match completes.
  let completed = false;
  for (let i = 0; i < 400 && !completed; i++) {
    await simulator.tick(1);
    if (store.getMatch('demo').status === 'completed') completed = true;
  }
  assert.equal(completed, true, 'simulator should complete the match');
  const lastSeqAtEnd = store.getMatch('demo').last_seq;

  // Next tick must reset and bowl a fresh ball.
  const results = await simulator.tick(1);
  assert.equal(results.length, 1);
  const match = store.getMatch('demo');
  assert.equal(match.status, 'live');
  assert.equal(match.current_innings, 1);
  assert.equal(match.current_over, 0);
  assert.equal(results[0].ball.seq, lastSeqAtEnd + 1);
  assert.ok(events.some((e) => e.type === 'match_reset'));

  // No duplicate seqs in the log.
  const seqs = store.getBalls('demo').map((b) => b.seq);
  assert.equal(new Set(seqs).size, seqs.length);
});

test('resetMatch: clears balls/predictions but preserves monotonic seq', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'm4', title: 'T', teamA: 'IND', teamB: 'AUS' });
  const user = store.createUser({ email: 'a@b.com', name: 'A', passwordHash: 'x', role: 'fan' });
  await matchService.appendBall('m4', ballInput(0, 1, 1));
  store.createPrediction({ matchId: 'm4', userId: user.id, innings: 1, over: 1, bucket: '0-5' });

  const before = store.getMatch('m4').last_seq;
  matchService.resetMatch('m4');
  const after = store.getMatch('m4');
  assert.equal(after.last_seq, before);
  assert.equal(after.status, 'live');
  assert.equal(after.current_innings, 1);
  assert.equal(store.getBalls('m4').length, 0);
  assert.equal(store.getUnscoredPredictions('m4', 1, 1).length, 0);
});

// ---- P0 Fix #2: prediction window availability ----

test('predictions: upcoming over stays open during the over before it and locks when it starts', async () => {
  const { store, matchService } = makeHarness(3);
  store.createMatch({ id: 'p1', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // Before any ball the first over is the open target.
  assert.deepEqual(matchService.predictionTarget('p1'), { innings: 1, over: 0, open: true });
  assert.equal(matchService.isOverOpen('p1', 1, 0), true);
  assert.equal(matchService.isOverOpen('p1', 1, 1), false);

  // First ball of over 0 locks over 0 and opens over 1.
  await matchService.appendBall('p1', ballInput(0, 1, 1));
  assert.deepEqual(matchService.predictionTarget('p1'), { innings: 1, over: 1, open: true });
  assert.equal(matchService.isOverOpen('p1', 1, 0), false);
  assert.equal(matchService.isOverOpen('p1', 1, 1), true);

  // The upcoming over stays open right through the middle of the current over,
  // including after an illegal delivery.
  for (let b = 2; b <= 5; b++) await matchService.appendBall('p1', ballInput(0, b, 1));
  assert.equal(matchService.isOverOpen('p1', 1, 1), true);
  await matchService.appendBall('p1', ballInput(0, 6, 1, { extraType: 'wide', extras: 1, runs: 0 }));
  assert.deepEqual(matchService.predictionTarget('p1'), { innings: 1, over: 1, open: true });

  // The 6th legal ball closes over 0; over 1 is still upcoming and remains the target.
  await matchService.appendBall('p1', ballInput(0, 6, 1));
  assert.deepEqual(matchService.predictionTarget('p1'), { innings: 1, over: 1, open: true });
  assert.equal(matchService.isOverOpen('p1', 1, 0), false);
  assert.equal(matchService.isOverOpen('p1', 1, 1), true);

  // First ball of over 1 locks over 1 and opens over 2.
  await matchService.appendBall('p1', ballInput(1, 1, 1));
  assert.deepEqual(matchService.predictionTarget('p1'), { innings: 1, over: 2, open: true });
  assert.equal(matchService.isOverOpen('p1', 1, 1), false);
  assert.equal(matchService.isOverOpen('p1', 1, 2), true);

  // `currentOverIndex` stays a backwards-compatible alias.
  assert.deepEqual(matchService.currentOverIndex('p1'), matchService.predictionTarget('p1'));
});

test('predictions: target rolls into the chase at the end of innings 1 and closes in the last over', async () => {
  const { store, matchService } = makeHarness(2);
  store.createMatch({ id: 'p2', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // Innings 1, over 0: target is over 1 of the same innings.
  await matchService.appendBall('p2', ballInput(0, 1, 1));
  assert.deepEqual(matchService.predictionTarget('p2'), { innings: 1, over: 1, open: true });
  for (let b = 2; b <= 6; b++) await matchService.appendBall('p2', ballInput(0, b, 1));

  // Innings 1, over 1 is the last over of the innings: its first ball opens the
  // chase's first over as the target (nothing else follows in this innings).
  await matchService.appendBall('p2', ballInput(1, 1, 1));
  assert.deepEqual(matchService.predictionTarget('p2'), { innings: 2, over: 0, open: true });

  // Over limit ends innings 1; the chase's first over is still the open target.
  for (let b = 2; b <= 6; b++) await matchService.appendBall('p2', ballInput(1, b, 1));
  assert.equal(store.getMatch('p2').current_innings, 2);
  assert.deepEqual(matchService.predictionTarget('p2'), { innings: 2, over: 0, open: true });

  // Innings 2 over 0: target is over 1 (the final over of the match).
  await matchService.appendBall('p2', ballInput(0, 1, 2));
  assert.deepEqual(matchService.predictionTarget('p2'), { innings: 2, over: 1, open: true });

  // Innings 2 over 1 is the last over: its first ball leaves nothing to predict.
  await matchService.appendBall('p2', ballInput(1, 1, 2));
  const closed = matchService.predictionTarget('p2');
  assert.equal(closed.innings, 2);
  assert.equal(closed.over, 1);
  assert.equal(closed.open, false);
  assert.equal(matchService.isOverOpen('p2', 2, 1), false);
});

test('predictions: all-out mid-over opens the chase and a completed match is fully locked', async () => {
  const { store, matchService } = makeHarness(20);
  store.createMatch({ id: 'p3', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // 10 wickets inside over 0 (partial over) ends innings 1.
  await matchService.appendBall('p3', ballInput(0, 1, 1, { runs: 4 }));
  for (let i = 0; i < 10; i++) {
    await matchService.appendBall('p3', ballInput(0, 2, 1, { runs: 0, wicket: true }));
  }
  assert.equal(store.getMatch('p3').current_innings, 2);
  assert.deepEqual(matchService.predictionTarget('p3'), { innings: 2, over: 0, open: true });

  // Chase the 5-run target -> match completes and no prediction is accepted.
  await matchService.appendBall('p3', ballInput(0, 1, 2, { runs: 6 }));
  assert.equal(store.getMatch('p3').status, 'completed');
  const done = matchService.predictionTarget('p3');
  assert.equal(done.open, false);
  assert.equal(matchService.isOverOpen('p3', 1, 0), false);
  assert.equal(matchService.isOverOpen('p3', 2, 0), false);
  assert.equal(matchService.isOverOpen('p3', 2, 1), false);
});

test('predictions: unknown match and reset match targets', async () => {
  const { store, matchService } = makeHarness(2);
  assert.equal(matchService.predictionTarget('missing'), null);
  assert.equal(matchService.isOverOpen('missing', 1, 0), false);

  store.createMatch({ id: 'p4', title: 'T', teamA: 'IND', teamB: 'AUS' });
  await matchService.appendBall('p4', ballInput(0, 1, 1));
  assert.deepEqual(matchService.predictionTarget('p4'), { innings: 1, over: 1, open: true });

  // Reset clears the ball log, so the fresh cycle opens at over 0 again.
  matchService.resetMatch('p4');
  assert.deepEqual(matchService.predictionTarget('p4'), { innings: 1, over: 0, open: true });
});

test('predictions: scored for the upcoming over and for a partial over ended by all-out', async () => {
  const { store, matchService, events } = makeHarness(20);
  store.createMatch({ id: 'pscore', title: 'T', teamA: 'IND', teamB: 'AUS' });
  const u1 = store.createUser({ email: 'p1@example.com', name: 'P1', passwordHash: 'x', role: 'fan' });
  const u2 = store.createUser({ email: 'p2@example.com', name: 'P2', passwordHash: 'x', role: 'fan' });

  // Predictions placed before any ball for over 0, and during over 0 for over 1.
  store.createPrediction({ matchId: 'pscore', userId: u1.id, innings: 1, over: 0, bucket: '6-10' });
  await matchService.appendBall('pscore', ballInput(0, 1, 1, { runs: 4 }));
  store.createPrediction({ matchId: 'pscore', userId: u1.id, innings: 1, over: 1, bucket: '0-5' });
  store.createPrediction({ matchId: 'pscore', userId: u2.id, innings: 1, over: 1, bucket: '11+' });

  // Rest of over 0: 2 runs -> over total 6 -> u1 exact 10 pts; over 1 opens.
  for (let b = 2; b <= 6; b++) {
    await matchService.appendBall('pscore', ballInput(0, b, 1, { runs: b === 6 ? 2 : 0 }));
  }
  const afterOver0 = store.getLeaderboard('pscore');
  assert.equal(afterOver0.find((r) => r.name === 'P1').points, 10);
  assert.equal(afterOver0.find((r) => r.name === 'P2'), undefined, 'P2 unscored until over 1 closes');
  assert.ok(events.some((e) => e.type === 'over_end' && e.innings === 1 && e.over === 0 && e.total === 6));

  // Over 1 scores normally once it closes.
  for (let b = 1; b <= 6; b++) await matchService.appendBall('pscore', ballInput(1, b, 1, { runs: 0 }));
  let lb = store.getLeaderboard('pscore');
  assert.equal(lb.find((r) => r.name === 'P1').points, 20, 'over 1 total 0 -> 0-5 exact');
  assert.equal(lb.find((r) => r.name === 'P2').points, 0);

  // Innings 1 all out inside over 2 (a partial over): a prediction for that
  // partial over is scored when the innings ends.
  await matchService.appendBall('pscore', ballInput(2, 1, 1, { runs: 2 }));
  store.createPrediction({ matchId: 'pscore', userId: u2.id, innings: 1, over: 2, bucket: '6-10' });
  for (let i = 0; i < 10; i++) {
    await matchService.appendBall('pscore', ballInput(2, (i % 6) + 1, 1, { runs: 0, wicket: true }));
  }
  assert.equal(store.getMatch('pscore').current_innings, 2);
  lb = store.getLeaderboard('pscore');
  // Partial over 2 scored 2 runs (bucket 0-5); P2 predicted 6-10 -> adjacent -> 3 points.
  assert.equal(lb.find((r) => r.name === 'P2').points, 3);
  assert.ok(events.some((e) => e.type === 'innings_end' && e.innings === 1));
});

// ---- P0 Fix #1 Round 2: composition-root wiring ----

const { createServer } = require('../src/server');

test('composition root: createServer passes config to matchService', () => {
  const ctx = createServer({ dbPath: ':memory:', startSimulator: false });
  try {
    // Default config should yield default maxOvers (20).
    assert.equal(ctx.matchService.maxOvers, 20);
  } finally {
    ctx.close();
  }
});

test('composition root: createServer honours custom config.matchMaxOvers', () => {
  const customConfig = {
    ...require('../src/config'),
    matchMaxOvers: 5,
  };
  const ctx = createServer({ dbPath: ':memory:', startSimulator: false, config: customConfig });
  try {
    assert.equal(ctx.matchService.maxOvers, 5);
  } finally {
    ctx.close();
  }
});

// ---- Chunk 3: admin seed regression tests ----

const {
  DEV_ADMIN_EMAIL,
  DEV_ADMIN_PASSWORD,
  resolveAdminCredentials,
  seedAdmin,
  ensureAdminSeed,
} = require('../src/seed');
const { startTestServer, request } = require('./helpers');

test('seed: creates admin with hashed password and admin role', () => {
  const db = initDb(':memory:');
  const store = createStore(db);
  const { user, action } = seedAdmin(store, { email: 'seed-create@example.com', password: 'secret123' });
  assert.equal(action, 'created');
  assert.equal(user.email, 'seed-create@example.com');
  assert.equal(user.role, 'admin');
  assert.equal(user.name, 'Admin');
  assert.ok(user.password_hash.includes(':'));
  assert.equal(verifyPassword('secret123', user.password_hash), true);
  assert.equal(verifyPassword('wrong', user.password_hash), false);
  db.close();
});

test('seed: updates an existing fan to admin and rotates the password', () => {
  const db = initDb(':memory:');
  const store = createStore(db);
  store.createUser({
    email: 'seed-promote@example.com',
    name: 'Fan',
    passwordHash: hashPassword('oldpass'),
    role: 'fan',
  });

  const { user, action } = seedAdmin(store, { email: 'Seed-Promote@Example.com', password: 'newpass' });
  assert.equal(action, 'updated');
  assert.equal(user.id, 1);
  assert.equal(user.role, 'admin');
  assert.equal(user.name, 'Fan');
  assert.equal(verifyPassword('newpass', user.password_hash), true);
  assert.equal(verifyPassword('oldpass', user.password_hash), false);
  db.close();
});

test('seed: resolveAdminCredentials honours env and defaults only outside production', () => {
  const fromEnv = resolveAdminCredentials({
    env: { ADMIN_EMAIL: 'Boss@Example.com', ADMIN_PASSWORD: 'prodpass' },
  });
  assert.equal(fromEnv.email, 'boss@example.com');
  assert.equal(fromEnv.password, 'prodpass');
  assert.equal(fromEnv.isDefault, false);

  const defaults = resolveAdminCredentials({ env: {} });
  assert.equal(defaults.email, DEV_ADMIN_EMAIL);
  assert.equal(defaults.password, DEV_ADMIN_PASSWORD);
  assert.equal(defaults.isDefault, true);

  assert.throws(
    () => resolveAdminCredentials({ env: { NODE_ENV: 'production' } }),
    /ADMIN_PASSWORD must be set/
  );
  const prod = resolveAdminCredentials({ env: { NODE_ENV: 'production', ADMIN_PASSWORD: 'prodpass' } });
  assert.equal(prod.isDefault, false);
});

test('seed: auto-seed is create-only and never overwrites a changed password', () => {
  const db = initDb(':memory:');
  const store = createStore(db);
  const first = ensureAdminSeed(store, { adminEmail: 'boot@example.com', adminPassword: 'bootpass' });
  assert.equal(first.action, 'created');
  assert.equal(first.user.role, 'admin');

  store.updateUserAdmin(first.user.id, {
    name: first.user.name,
    passwordHash: hashPassword('changedpass'),
    role: 'admin',
  });
  assert.equal(ensureAdminSeed(store, { adminEmail: 'boot@example.com', adminPassword: 'bootpass' }), null);
  const user = store.getUserByEmail('boot@example.com');
  assert.equal(verifyPassword('changedpass', user.password_hash), true);
  assert.equal(verifyPassword('bootpass', user.password_hash), false);

  assert.equal(ensureAdminSeed(store, { adminAutoSeed: false }), null);
  db.close();
});

test('seed: server boot creates the documented admin and admin login can simulate', async () => {
  const srv = await startTestServer();
  try {
    const seeded = srv.store.getUserByEmail(DEV_ADMIN_EMAIL);
    assert.ok(seeded, 'admin account created on boot');
    assert.equal(seeded.role, 'admin');

    const login = await request(srv.baseUrl, 'POST', '/api/auth/login', {
      body: { email: DEV_ADMIN_EMAIL, password: DEV_ADMIN_PASSWORD },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'admin');
    assert.ok(login.data.token);

    const simulate = await request(srv.baseUrl, 'POST', '/api/matches/demo/simulate', {
      token: login.data.token,
      body: {},
    });
    assert.equal(simulate.status, 201);
  } finally {
    await srv.close();
  }
});

test('seed: production auto-seed without ADMIN_PASSWORD creates no admin and does not throw', () => {
  const db = initDb(':memory:');
  const store = createStore(db);
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAdminPassword = process.env.ADMIN_PASSWORD;
  const warnings = [];
  const originalWarn = console.warn;
  process.env.NODE_ENV = 'production';
  delete process.env.ADMIN_PASSWORD;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    let result;
    assert.doesNotThrow(() => {
      result = ensureAdminSeed(store, { adminEmail: 'prod-boot@example.com', adminPassword: '' });
    });
    assert.equal(result, null);
    assert.equal(store.getUserByEmail('prod-boot@example.com'), null);
    assert.ok(warnings.some((w) => /ADMIN_PASSWORD must be set/.test(w)));
  } finally {
    console.warn = originalWarn;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    if (prevAdminPassword === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prevAdminPassword;
    db.close();
  }
});

// ---- Chunk 4: production TOKEN_SECRET validation tests ----

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  resolveTokenSecret,
  DEV_TOKEN_SECRET,
  MIN_TOKEN_SECRET_LENGTH,
} = require('../src/config');

const CONFIG_MODULE_PATH = path.resolve(__dirname, '..', 'src', 'config.js');
const STRONG_TEST_SECRET = 'krikbuzz-unit-test-secret-0123456789abcdef';

function probeConfigLoad(envOverrides) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.TOKEN_SECRET;
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const script = `const cfg = require(${JSON.stringify(CONFIG_MODULE_PATH)}); process.stdout.write(String(cfg.tokenSecret));`;
  const res = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

test('config: production requires an explicit, non-default, strong TOKEN_SECRET', () => {
  assert.equal(DEV_TOKEN_SECRET, 'krikbuzz-dev-secret-change-me');
  assert.equal(MIN_TOKEN_SECRET_LENGTH, 32);
  assert.throws(
    () => resolveTokenSecret({ env: { NODE_ENV: 'production' } }),
    /TOKEN_SECRET is required in production/
  );
  assert.throws(
    () => resolveTokenSecret({ env: { NODE_ENV: 'production', TOKEN_SECRET: '' } }),
    /TOKEN_SECRET is required in production/
  );
  assert.throws(
    () => resolveTokenSecret({ env: { NODE_ENV: 'production', TOKEN_SECRET: DEV_TOKEN_SECRET } }),
    /TOKEN_SECRET must not use the development default/
  );
  assert.throws(
    () => resolveTokenSecret({ env: { NODE_ENV: 'production', TOKEN_SECRET: 'x'.repeat(31) } }),
    /TOKEN_SECRET must be at least 32 characters/
  );
  assert.equal(
    resolveTokenSecret({ env: { NODE_ENV: 'production', TOKEN_SECRET: STRONG_TEST_SECRET } }),
    STRONG_TEST_SECRET
  );
});

test('config: development TOKEN_SECRET behavior is preserved', () => {
  assert.equal(resolveTokenSecret({ env: {} }), DEV_TOKEN_SECRET);
  assert.equal(resolveTokenSecret({ env: { NODE_ENV: 'development' } }), DEV_TOKEN_SECRET);
  assert.equal(resolveTokenSecret({ env: { NODE_ENV: 'test' } }), DEV_TOKEN_SECRET);
  assert.equal(resolveTokenSecret({ env: { NODE_ENV: 'development', TOKEN_SECRET: 'short' } }), 'short');
});

test('config: production config load fails fast for missing, default and weak TOKEN_SECRET', () => {
  const cases = [
    [{ NODE_ENV: 'production' }, /TOKEN_SECRET is required in production/],
    [{ NODE_ENV: 'production', TOKEN_SECRET: 'krikbuzz-dev-secret-change-me' }, /TOKEN_SECRET must not use the development default/],
    [{ NODE_ENV: 'production', TOKEN_SECRET: 'too-short' }, /TOKEN_SECRET must be at least 32 characters/],
  ];
  for (const [envOverrides, expected] of cases) {
    const res = probeConfigLoad(envOverrides);
    assert.notEqual(res.status, 0, `expected config load to fail for ${JSON.stringify(envOverrides)}`);
    assert.match(res.stderr, expected);
  }
});

test('config: production config load accepts a strong TOKEN_SECRET and development keeps the default', () => {
  const prod = probeConfigLoad({ NODE_ENV: 'production', TOKEN_SECRET: STRONG_TEST_SECRET });
  assert.equal(prod.status, 0, prod.stderr);
  assert.equal(prod.stdout, STRONG_TEST_SECRET);

  const dev = probeConfigLoad({});
  assert.equal(dev.status, 0, dev.stderr);
  assert.equal(dev.stdout, 'krikbuzz-dev-secret-change-me');
});

// ---- Hotfix 1: atomic ball sequence recovery ----

test('hotfix: appendBallAtomic recovers when matches.last_seq is behind MAX(balls.seq)', async () => {
  const { store, matchService } = makeHarness(20);
  store.createMatch({ id: 'h1', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // Bowl two balls normally, then simulate drift: last_seq lags the ball log.
  await matchService.appendBall('h1', ballInput(0, 1, 1));
  await matchService.appendBall('h1', ballInput(0, 2, 1));
  store.updateMatchProgress('h1', { lastSeq: 0, currentInnings: 1, currentOver: 0, status: 'live' });

  // Next append must derive seq from MAX(balls.seq), not the stale counter.
  const result = await matchService.appendBall('h1', ballInput(0, 3, 1));
  assert.equal(result.ball.seq, 3);
  assert.equal(store.getMatch('h1').last_seq, 3);

  const seqs = store.getBalls('h1').map((b) => b.seq);
  assert.deepEqual(seqs, [1, 2, 3]);
});

test('hotfix: appendBallAtomic rolls back the ball insert when the progress update fails', () => {
  const { store } = makeHarness(20);
  store.createMatch({ id: 'h2', title: 'T', teamA: 'IND', teamB: 'AUS' });

  // First append succeeds and assigns seq 1.
  const seq = store.appendBallAtomic('h2', {
    innings: 1, over: 0, ballInOver: 1, batsman: 'Rohit', bowler: 'Starc',
    runs: 1, extras: 0, extraType: null, wicket: false, wicketType: null, legal: true,
  }, () => ({ currentInnings: 1, currentOver: 0, status: 'live' }));
  assert.equal(seq, 1);

  // A progress value SQLite cannot bind makes the UPDATE fail inside the transaction.
  assert.throws(() => store.appendBallAtomic('h2', {
    innings: 1, over: 0, ballInOver: 2, batsman: 'Gill', bowler: 'Starc',
    runs: 4, extras: 0, extraType: null, wicket: false, wicketType: null, legal: true,
  }, () => ({ currentInnings: 1, currentOver: 1, status: { bad: true } })), /SQLite/);

  // The failed ball must not have been persisted; the first one remains.
  const seqs = store.getBalls('h2').map((b) => b.seq);
  assert.deepEqual(seqs, [1]);
});

test('hotfix: sequence continues after recreating the simulator on the same database', async () => {
  const { store, matchService } = makeHarness(20);
  store.createMatch({ id: 'h3', title: 'T', teamA: 'IND', teamB: 'AUS' });
  const config = { simulatorMatchId: 'h3', simulatorEnabled: true, simulatorIntervalMs: 1000, matchMaxOvers: 20 };

  const simulator1 = createSimulator({ matchService, store, config });
  await simulator1.tick(4);
  const afterFirst = store.getMatch('h3').last_seq;
  assert.equal(afterFirst, 4);

  // Simulate a server restart: new simulator instance over the same store/db.
  const simulator2 = createSimulator({ matchService, store, config });
  await simulator2.tick(3);
  const match = store.getMatch('h3');
  assert.equal(match.last_seq, 7);

  const seqs = store.getBalls('h3').map((b) => b.seq);
  assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(new Set(seqs).size, seqs.length, 'no duplicate seqs after restart');
});

test('hotfix: sequence stays monotonic after resetMatch then append', async () => {
  const { store, matchService } = makeHarness(20);
  store.createMatch({ id: 'h4', title: 'T', teamA: 'IND', teamB: 'AUS' });
  await matchService.appendBall('h4', ballInput(0, 1, 1));
  await matchService.appendBall('h4', ballInput(0, 2, 1));
  assert.equal(store.getMatch('h4').last_seq, 2);

  // Reset clears the ball log but keeps last_seq monotonic.
  matchService.resetMatch('h4');
  assert.deepEqual(store.getBalls('h4').map((b) => b.seq), []);
  assert.equal(store.getMatch('h4').last_seq, 2);

  // Next append continues from MAX(last_seq), never reusing seq 1 or 2.
  const result = await matchService.appendBall('h4', ballInput(0, 1, 1));
  assert.equal(result.ball.seq, 3);
  assert.deepEqual(store.getBalls('h4').map((b) => b.seq), [3]);
  assert.equal(store.getMatch('h4').last_seq, 3);
});

// ---- Chunk 5: rate limiter memory cleanup ----

function fakeReq(key) {
  return { ip: key, user: null };
}
function runLimiter(limiter, key) {
  let status = 200;
  let payload = null;
  const res = {
    status(code) { status = code; return this; },
    json(body) { payload = body; return this; },
  };
  limiter(fakeReq(key), res, () => { status = 200; });
  return { status, payload };
}

test('rateLimit: normal sliding-window behavior unchanged', () => {
  const limiter = createRateLimiter({ max: 2, windowMs: 50, keyFn: (r) => r.ip, prefix: 't' });
  assert.equal(runLimiter(limiter, '1.1.1.1').status, 200);
  assert.equal(runLimiter(limiter, '1.1.1.1').status, 200);
  const blocked = runLimiter(limiter, '1.1.1.1');
  assert.equal(blocked.status, 429);
  assert.match(blocked.payload.error, /Rate limit exceeded/);
  // Other keys are independent.
  assert.equal(runLimiter(limiter, '2.2.2.2').status, 200);
});

test('rateLimit: expired buckets are pruned and Map does not grow unbounded', () => {
  const limiter = createRateLimiter({ max: 1, windowMs: 40, keyFn: (r) => r.ip, prefix: 'p' });
  for (let i = 0; i < 50; i++) runLimiter(limiter, `10.0.0.${i}`);
  assert.equal(limiter.bucketCount(), 50);

  // Force expiry and prune across all keys (not just the current request's key).
  const pruned = limiter.prune(Date.now() + 1000);
  assert.equal(pruned, 0);
  assert.equal(limiter.bucketCount(), 0);

  // The limiter still works after cleanup.
  assert.equal(runLimiter(limiter, '10.0.0.1').status, 200);
  assert.equal(runLimiter(limiter, '10.0.0.1').status, 429);
});

test('rateLimit: expired timestamps within a bucket are dropped and bucket deleted', () => {
  const limiter = createRateLimiter({ max: 2, windowMs: 40, keyFn: (r) => r.ip, prefix: 'q' });
  runLimiter(limiter, '9.9.9.9');
  assert.equal(limiter.bucketCount(), 1);

  // After the window, prune removes the empty bucket.
  assert.equal(limiter.prune(Date.now() + 1000), 0);
  assert.equal(limiter.bucketCount(), 0);

  // A request after expiry is allowed again (fresh window), and bucket is recreated.
  assert.equal(runLimiter(limiter, '9.9.9.9').status, 200);
  assert.equal(limiter.bucketCount(), 1);
});
