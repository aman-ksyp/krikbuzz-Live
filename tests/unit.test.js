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

  for (const question of [
    'Where was Rohit born?',
    'Who won the 2011 World Cup final?',
    'What is Starc’s favorite food?',
  ]) {
    assert.deepEqual(mockAi.answerQuestion(question, facts), {
      answer: mockAi.refusal(),
      grounded: false,
    }, question);
  }

  assert.deepEqual(mockAi.answerQuestion('How many runs did Rohit score?', facts), {
    answer: 'Rohit has 21 runs from 15 balls (2 fours, 1 sixes).',
    grounded: true,
  });
  assert.deepEqual(mockAi.answerQuestion('How many wickets has Starc taken?', facts), {
    answer: 'Starc has 2 wickets and conceded 18 runs in 12 legal balls.',
    grounded: true,
  });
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
  resolveAiTokenField,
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

function probeConfigTokenField(value) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  if (value === undefined) delete env.AI_TOKEN_FIELD;
  else env.AI_TOKEN_FIELD = value;
  const script = `const cfg = require(${JSON.stringify(CONFIG_MODULE_PATH)}); process.stdout.write(String(cfg.aiTokenField));`;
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

// ---- Chunk 8: G2 AI innings-end summary ----

const { buildFacts } = require('../src/ai/facts');
const { createAI } = require('../src/ai/index');

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

function g2Harness({ aiOverrides = {}, maxOvers = 1 } = {}) {
  const db = initDb(':memory:');
  const store = createStore(db);
  const events = [];
  const hub = { publish: (matchId, msg) => events.push(msg) };
  let calls = 0;
  const baseAi = {
    commentary: async () => '',
    summarizeInnings: async (matchId, innings) => {
      calls += 1;
      const facts = buildFacts(store, matchId, innings);
      return { highlights: mockAi.summarizeInnings({ facts }), provider: 'mock' };
    },
  };
  const ai = { ...baseAi, ...aiOverrides };
  // Re-wrap counting when caller overrides summarizeInnings.
  if (aiOverrides.summarizeInnings) {
    const custom = aiOverrides.summarizeInnings;
    ai.summarizeInnings = async (matchId, innings) => {
      calls += 1;
      return custom(matchId, innings);
    };
  }
  const matchService = createMatchService({ store, hub, ai, config: { matchMaxOvers: maxOvers } });
  return { db, store, hub, ai, matchService, events, calls: () => calls };
}

test('g2: buildFacts scopes to the requested innings and preserves no-arg behavior', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'f1', title: 'T', teamA: 'IND', teamB: 'AUS' });
  await matchService.appendBall('f1', ballInput(0, 1, 1, { batsman: 'Rohit', bowler: 'Starc', runs: 4 }));
  await matchService.appendBall('f1', ballInput(0, 2, 1, { batsman: 'Rohit', bowler: 'Starc', runs: 1 }));
  for (let b = 3; b <= 6; b++) await matchService.appendBall('f1', ballInput(0, b, 1));

  const first = buildFacts(store, 'f1', 1);
  assert.equal(first.innings, 1);
  assert.equal(first.battingTeam, 'IND');
  assert.equal(first.ballCount, 6);
  assert.equal(first.batsmen.length, 1);
  assert.equal(first.batsmen[0].name, 'Rohit');
  assert.equal(first.oversSummary.length, 1);
  assert.equal(first.oversSummary[0].innings, 1);

  // Innings 2 has its own scoped facts (no overlap with innings 1).
  await matchService.appendBall('f1', ballInput(0, 1, 2, { batsman: 'Smith', bowler: 'Bumrah', runs: 2 }));
  const second = buildFacts(store, 'f1', 2);
  assert.equal(second.innings, 2);
  assert.equal(second.battingTeam, 'AUS');
  assert.equal(second.ballCount, 1);
  assert.equal(second.batsmen[0].name, 'Smith');
  assert.equal(second.score.runs, 2);

  // No-arg still defaults to the match's current innings.
  const current = buildFacts(store, 'f1');
  assert.equal(current.innings, 2);
  assert.equal(current.ballCount, 1);
});

test('g2: mock.summarizeInnings returns exactly 3 grounded highlights, or null when data is absent', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'f2', title: 'T', teamA: 'IND', teamB: 'AUS' });
  assert.equal(mockAi.summarizeInnings({ facts: buildFacts(store, 'f2', 1) }), null);

  for (let b = 1; b <= 6; b++) {
    await matchService.appendBall('f2', ballInput(0, b, 1, { batsman: 'Rohit', bowler: 'Starc', runs: 1 }));
  }
  const facts = buildFacts(store, 'f2', 1);
  const highlights = mockAi.summarizeInnings({ facts });
  assert.equal(highlights.length, 3);
  assert.ok(highlights.every((h) => typeof h === 'string' && h.trim().length > 0));
  assert.ok(highlights.every((h) => isGrounded(h, facts)), `ungrounded highlight: ${highlights}`);
  assert.match(highlights[0], /6\/0/);
});

test('g2: openai provider falls back to deterministic highlights on invented numbers or provider failure', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'f3', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) {
    await matchService.appendBall('f3', ballInput(0, b, 1, { runs: 1 }));
  }
  const facts = buildFacts(store, 'f3', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prevKey = config.aiApiKey;
  const prevFetch = global.fetch;
  const reply = (content) => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  });
  config.aiApiKey = 'test-key';
  try {
    global.fetch = async () =>
      reply(
        JSON.stringify([
          'IND finished on 6/0 in 1.0 overs.',
          'Rohit top-scored with 6 runs.',
          'Run rate was 6.',
        ])
      );
    const ok = await openai.summarizeInnings({ facts });
    assert.equal(ok.provider, 'openai-compatible');
    assert.equal(ok.highlights.length, 3);
    assert.ok(ok.highlights.every((h) => isGrounded(h, facts)));

    global.fetch = async () => reply(JSON.stringify(['Invented 99 runs', 'Also 123 wickets', 'Third highlight']));
    const invented = await openai.summarizeInnings({ facts });
    assert.equal(invented.provider, 'mock');
    assert.equal(invented.highlights.length, 3);
    assert.ok(invented.highlights.every((h) => isGrounded(h, facts)));
    assert.ok(!invented.highlights.includes('Invented 99 runs'));

    global.fetch = async () => reply(JSON.stringify(['Only one highlight']));
    const wrongCount = await openai.summarizeInnings({ facts });
    assert.equal(wrongCount.provider, 'mock');
    assert.equal(wrongCount.highlights.length, 3);
    assert.ok(wrongCount.highlights.every((h) => isGrounded(h, facts)));

    global.fetch = async () => reply('not json');
    const invalidJson = await openai.summarizeInnings({ facts });
    assert.equal(invalidJson.provider, 'mock');
    assert.equal(invalidJson.highlights.length, 3);

    global.fetch = async () => {
      throw new Error('provider down');
    };
    const down = await openai.summarizeInnings({ facts });
    assert.equal(down.provider, 'mock');
    assert.equal(down.highlights.length, 3);
    assert.ok(down.highlights.every((h) => isGrounded(h, facts)));
  } finally {
    config.aiApiKey = prevKey;
    global.fetch = prevFetch;
  }
});

test('g2: openai provider reports mock when the API key is missing', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'f3b', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) {
    await matchService.appendBall('f3b', ballInput(0, b, 1, { runs: 1 }));
  }
  const facts = buildFacts(store, 'f3b', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prevKey = config.aiApiKey;
  config.aiApiKey = '';
  try {
    const res = await openai.summarizeInnings({ facts });
    assert.equal(res.provider, 'mock');
    assert.equal(res.highlights.length, 3);
    assert.ok(res.highlights.every((h) => isGrounded(h, facts)));
  } finally {
    config.aiApiKey = prevKey;
  }
});

test('g2: facade uses mock provider by default and validates its output', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'f4', title: 'T', teamA: 'IND', teamB: 'AUS' });
  assert.equal(await createAI({ store }).summarizeInnings('f4', 1), null);
  for (let b = 1; b <= 6; b++) {
    await matchService.appendBall('f4', ballInput(0, b, 1, { runs: 1 }));
  }
  const config = require('../src/config');
  const prevProvider = config.aiProvider;
  config.aiProvider = 'mock';
  try {
    const res = await createAI({ store }).summarizeInnings('f4', 1);
    assert.equal(res.provider, 'mock');
    assert.equal(res.highlights.length, 3);
    assert.ok(res.highlights.every((h) => isGrounded(h, buildFacts(store, 'f4', 1))));
  } finally {
    config.aiProvider = prevProvider;
  }
});

test('g2: appendBall publishes one innings_summary after innings_end and survives provider failure', async () => {
  const h = g2Harness({ maxOvers: 1 });
  h.store.createMatch({ id: 's1', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) {
    await h.matchService.appendBall('s1', ballInput(0, b, 1, { runs: 1 }));
  }
  await flush();
  const endIdx = h.events.findIndex((e) => e.type === 'innings_end');
  const sumIdx = h.events.findIndex((e) => e.type === 'innings_summary');
  assert.ok(endIdx >= 0 && sumIdx > endIdx, 'summary event printed after innings_end');
  const summary = h.events[sumIdx];
  assert.equal(summary.innings, 1);
  assert.equal(summary.seq, 6);
  assert.equal(summary.provider, 'mock');
  assert.equal(summary.highlights.length, 3);
  assert.ok(summary.highlights.every((x) => isGrounded(x, buildFacts(h.store, 's1', 1))));
  assert.equal(h.calls(), 1);
});

test('g2: provider failure does not break appendBall or other events', async () => {
  const h = g2Harness({
    maxOvers: 1,
    aiOverrides: {
      summarizeInnings: async () => {
        throw new Error('boom');
      },
    },
  });
  h.store.createMatch({ id: 's2', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) {
    const res = await h.matchService.appendBall('s2', ballInput(0, b, 1));
    assert.equal(res.ball.seq, b);
  }
  await flush();
  assert.ok(h.events.some((e) => e.type === 'innings_end'));
  assert.ok(!h.events.some((e) => e.type === 'innings_summary'));
});

test('g2: harness without ai.summarizeInnings stays safe (no throw, no event)', async () => {
  const { store, matchService, events } = makeHarness(1);
  store.createMatch({ id: 's3', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await matchService.appendBall('s3', ballInput(0, b, 1));
  await flush();
  assert.ok(events.some((e) => e.type === 'innings_end'));
  assert.ok(!events.some((e) => e.type === 'innings_summary'));
});

test('g2: all-out and chase endings emit their own scoped summaries without duplicates', async () => {
  // All-out in innings 1.
  const allOut = g2Harness({ maxOvers: 20 });
  allOut.store.createMatch({ id: 's4', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let i = 0; i < 10; i++) {
    await allOut.matchService.appendBall(
      's4',
      ballInput(Math.floor(i / 6), (i % 6) + 1, 1, { runs: 0, wicket: true })
    );
  }
  await flush();
  const s4 = allOut.events.filter((e) => e.type === 'innings_summary');
  assert.equal(s4.length, 1);
  assert.equal(s4[0].innings, 1);
  assert.equal(s4[0].score.wickets, 10);

  // Chase completion in innings 2.
  const chase = g2Harness({ maxOvers: 1 });
  chase.store.createMatch({ id: 's5', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await chase.matchService.appendBall('s5', ballInput(0, b, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 1, 2, { runs: 6 }));
  await chase.matchService.appendBall('s5', ballInput(0, 2, 2, { runs: 1 }));
  await flush();
  const summaries = chase.events.filter((e) => e.type === 'innings_summary');
  assert.equal(summaries.length, 2);
  assert.deepEqual(summaries.map((s) => s.innings), [1, 2]);
  assert.equal(summaries[1].score.runs, 7);

  // Opening a summary for the same match/innings/seq twice is deduplicated.
  chase.matchService.resetMatch('s5');
  await chase.matchService.appendBall('s5', ballInput(0, 1, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 2, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 3, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 4, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 5, 1, { runs: 1 }));
  await flush();
  await chase.matchService.appendBall('s5', ballInput(0, 6, 1, { runs: 1 }));
  await flush();
  const afterReset = chase.events.filter((e) => e.type === 'innings_summary' && e.seq > 8);
  assert.equal(afterReset.length, 1, 'exactly one summary after reset is allowed');
});

test('g2: resetMatch clears summary dedupe state', async () => {
  const h = g2Harness({ maxOvers: 1 });
  h.store.createMatch({ id: 's6', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await h.matchService.appendBall('s6', ballInput(0, b, 1));
  await flush();
  assert.equal(h.events.filter((e) => e.type === 'innings_summary').length, 1);
  h.matchService.resetMatch('s6');
  for (let b = 1; b <= 6; b++) await h.matchService.appendBall('s6', ballInput(0, b, 1));
  await flush();
  assert.equal(h.events.filter((e) => e.type === 'innings_summary').length, 2);
});

test('g2: resetMatch while a summary is awaiting AI suppresses the stale summary', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const h = g2Harness({
    maxOvers: 1,
    aiOverrides: {
      summarizeInnings: async (matchId, innings) => {
        // Precompute a valid 3-highlight summary before waiting so the result
        // would be publishable if the reset-version guard were absent.
        const facts = buildFacts(h.store, matchId, innings);
        const highlights = mockAi.summarizeInnings({ facts });
        assert.equal(highlights.length, 3);
        await gate;
        return { highlights, provider: 'mock' };
      },
    },
  });
  h.store.createMatch({ id: 's7', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await h.matchService.appendBall('s7', ballInput(0, b, 1));
  await flush();
  assert.equal(h.calls(), 1);

  // Reset while the summary promise is still pending.
  h.matchService.resetMatch('s7');
  assert.ok(h.events.some((e) => e.type === 'match_reset'));
  const resetIdx = h.events.findIndex((e) => e.type === 'match_reset');

  release();
  await flush();
  const stale = h.events.filter((e) => e.type === 'innings_summary');
  assert.equal(stale.length, 0, 'stale summary must not publish after match_reset');
  assert.ok(!h.events.slice(resetIdx + 1).some((e) => e.type === 'innings_summary'));

  // Normal delivery still works for the fresh cycle after reset.
  for (let b = 1; b <= 6; b++) await h.matchService.appendBall('s7', ballInput(0, b, 1));
  await flush();
  const fresh = h.events.filter((e) => e.type === 'innings_summary');
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].innings, 1);
  assert.equal(fresh[0].seq, 12);
  assert.equal(h.calls(), 2);
});

/* ---------- Realtime commentary ---------- */

function commentaryHarness(commentary) {
  const h = g2Harness({ aiOverrides: { commentary } });
  h.store.createMatch({ id: 'demo', title: 'T', teamA: 'IND', teamB: 'AUS' });
  return h;
}

test('commentary: scoring and lifecycle finish before AI, with original innings facts', async () => {
  const gate = Promise.withResolvers();
  const contexts = [];
  const { store, matchService, events } = commentaryHarness((id, ball, score, facts) => {
    contexts.push(facts);
    return gate.promise;
  });
  const user = store.createUser({ email: 'pick@example.com', name: 'Fan', passwordHash: 'x', role: 'fan' });
  store.createPrediction({ matchId: 'demo', userId: user.id, innings: 1, over: 0, bucket: '6-10' });
  const pending = [];
  for (let b = 1; b <= 6; b++) pending.push(matchService.appendBall('demo', ballInput(0, b, 1)));
  assert.equal(store.getLeaderboard('demo')[0].points, 10);
  assert.deepEqual(events.slice(-3).map((e) => e.type), ['over_end', 'ball', 'innings_end']);
  pending.push(matchService.appendBall('demo', ballInput(0, 1, 2, { runs: 4 })));
  pending.push(matchService.appendBall('demo', ballInput(0, 2, 2, { runs: 4 })));
  assert.deepEqual(events.slice(-4).map((e) => e.type), ['over_end', 'ball', 'innings_end', 'match_end']);
  assert.equal(contexts[0].ballCount, 1);
  assert.equal(contexts[5].innings, 1);
  assert.equal(contexts[5].score.runs, 6);
  assert.equal(contexts[5].lastSeq, 6);
  assert.equal(contexts[6].innings, 2);
  assert.equal(contexts[6].score.runs, 4);
  gate.resolve('Good running.');
  await Promise.all(pending);
});

test('commentary: reverse completion updates only the original delivery, not published snapshots', async () => {
  const gates = [Promise.withResolvers(), Promise.withResolvers()];
  const { store, matchService, events } = commentaryHarness((id, ball) => gates[ball.seq - 1].promise);
  const first = matchService.appendBall('demo', ballInput(0, 1, 1));
  const second = matchService.appendBall('demo', ballInput(0, 2, 1));
  const initial = structuredClone(events);
  assert.deepEqual(initial.map((e) => e.seq), [1, 2]);
  assert.equal(initial[0].ball.commentary, mockAi.commentary(initial[0]));
  assert.equal(store.getBalls('demo')[0].commentary, initial[0].ball.commentary);
  gates[1].resolve('Two on the board.');
  await second;
  gates[0].resolve('A single.');
  assert.equal((await first).ball.commentary, 'A single.');
  assert.deepEqual(events.slice(0, 2), initial);
  assert.deepEqual(events.slice(2), [
    { type: 'commentary_update', seq: 2, commentary: 'Two on the board.' },
    { type: 'commentary_update', seq: 1, commentary: 'A single.' },
  ]);
  assert.deepEqual(store.getBalls('demo').map((b) => b.commentary), ['A single.', 'Two on the board.']);
});

test('commentary: automatic ticks advance while enrichment is pending', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const gate = Promise.withResolvers();
  const { store, matchService, events } = commentaryHarness(() => gate.promise);
  const simulator = createSimulator({ store, matchService, config: {
    simulatorMatchId: 'demo', simulatorEnabled: true, simulatorIntervalMs: 2500,
  } });
  simulator.start();
  try {
    t.mock.timers.tick(2500);
    await new Promise(setImmediate);
    t.mock.timers.tick(2500);
    assert.deepEqual(events.map((e) => e.seq), [1, 2]);
    assert.equal(store.getLastBall('demo').seq, 2);
  } finally {
    simulator.stop();
    gate.resolve('');
  }
});

test('commentary: reset prevents stale writes and publications, including after a fresh ball', async (t) => {
  const gate = Promise.withResolvers();
  const { store, matchService, events } = commentaryHarness((id, ball) => ball.seq === 1 ? gate.promise : 'Fresh.');
  const writes = t.mock.method(store, 'setBallCommentary');
  const pending = matchService.appendBall('demo', ballInput(0, 1, 1));
  matchService.resetMatch('demo');
  await matchService.appendBall('demo', ballInput(0, 1, 1));
  const before = writes.mock.callCount();
  gate.resolve('Stale.');
  await pending;
  assert.equal(writes.mock.callCount(), before);
  assert.deepEqual(events.filter((e) => e.type === 'commentary_update').map((e) => e.seq), [2]);
  assert.equal(store.getLastBall('demo').commentary, 'Fresh.');
});

test('commentary: failed, blank, malformed, ungrounded or identical results retain the fallback', async (t) => {
  const { store, matchService, events } = commentaryHarness((id, ball, score) => {
    if (ball.seq === 1) throw new Error('offline');
    return ['  ', {}, 'Scored 999 runs.', mockAi.commentary({ ball, score })][ball.seq - 2];
  });
  const writes = t.mock.method(store, 'setBallCommentary');
  for (let b = 1; b <= 5; b++) {
    const res = await matchService.appendBall('demo', ballInput(0, b, 1));
    assert.equal(res.ball.commentary, mockAi.commentary(res));
    assert.equal(store.getLastBall('demo').commentary, res.ball.commentary);
  }
  assert.equal(writes.mock.callCount(), 5);
  assert.ok(events.every((e) => e.type === 'ball'));
});

test('simulator: restart skips a pending delivery and releases the guard after success and failure', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { store, matchService } = commentaryHarness(() => '');
  const gate = Promise.withResolvers();
  const append = matchService.appendBall;
  let calls = 0;
  t.mock.method(matchService, 'appendBall', async (...args) => {
    const call = ++calls;
    if (call === 2) throw new Error('tick failed');
    const result = await append(...args);
    if (call === 1) await gate.promise;
    return result;
  });
  const errors = t.mock.method(console, 'error', () => {});
  const simulator = createSimulator({ store, matchService, config: {
    simulatorMatchId: 'demo', simulatorEnabled: true, simulatorIntervalMs: 1000,
  } });
  t.after(() => simulator.stop());
  simulator.start();
  t.mock.timers.tick(1000);
  assert.equal(store.getLastBall('demo').seq, 1);
  simulator.stop();
  simulator.start();
  t.mock.timers.tick(1000);
  assert.equal(calls, 1);
  gate.resolve();
  await new Promise(setImmediate);
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(errors.mock.callCount(), 1);
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.deepEqual(store.getBalls('demo').map((b) => b.seq), [1, 2]);
});

test('simulator: manual delivery queues behind automatic work but its AI wait does not block ticks', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const delivery = Promise.withResolvers();
  const ai = Promise.withResolvers();
  const { store, matchService } = commentaryHarness((id, ball) => ball.seq === 2 ? ai.promise : '');
  const append = matchService.appendBall;
  t.mock.method(matchService, 'appendBall', async (...args) => {
    const result = await append(...args);
    if (result.ball.seq === 1) await delivery.promise;
    return result;
  });
  const simulator = createSimulator({ store, matchService, config: {
    simulatorMatchId: 'demo', simulatorEnabled: true, simulatorIntervalMs: 1000,
  } });
  t.after(() => simulator.stop());
  simulator.start();
  t.mock.timers.tick(1000);
  const manual = simulator.tick();
  assert.equal(store.getLastBall('demo').seq, 1);
  delivery.resolve();
  await new Promise(setImmediate);
  assert.equal(store.getLastBall('demo').seq, 2);
  t.mock.timers.tick(1000);
  assert.equal(store.getLastBall('demo').seq, 3);
  ai.resolve('Good running.');
  assert.equal((await manual)[0].ball.commentary, 'Good running.');
});

function clientHarness(fetch) {
  const element = () => ({ addEventListener() {}, append() {}, appendChild() {}, classList: { add() {} } });
  const context = {
    window: {}, localStorage: { getItem: () => null }, location: { host: 'localhost' },
    document: { getElementById: element, querySelectorAll: () => [], createElement: element, createDocumentFragment: element },
    WebSocket: class { constructor(url) { this.url = url; } },
    fetch,
  };
  const source = require('node:fs').readFileSync(require.resolve('../public/app.js'), 'utf8');
  require('node:vm').runInNewContext(source, context);
  return context;
}

test('client: delivery filters distinguish boundaries from extras and keep the full feed intact', () => {
  const client = clientHarness(() => new Promise(() => {}));
  const balls = [{ runs: 4 }, { runs: 0, extras: 4 }, { runs: 6, extras: 1 }, { wicket: true }];
  assert.deepEqual(client.filteredDeliveries(balls, 'boundaries'), [balls[0], balls[2]]);
  assert.deepEqual(client.filteredDeliveries(balls, 'wickets'), [balls[3]]);
  assert.equal(client.filteredDeliveries(balls, 'all').length, 4);
  assert.equal(client.deliveryRuns(balls[2]), 7);
});

test('client: delayed chat history merges sender echoes and live messages once in ID order', async () => {
  const history = Promise.withResolvers();
  const context = clientHarness((url) => url.endsWith('/chat?limit=50') ? history.promise : new Promise(() => {}));
  const { state } = context.window.__krikbuzz;
  const rows = [];
  const list = { set innerHTML(value) { rows.length = 0; }, appendChild: (li) => rows.push(li.body) };
  context.document.getElementById = (id) => id === 'chat-list' ? list : {};
  context.document.createElement = () => ({ append(user, text) { this.body = text.textContent; } });
  context.connectWs();
  state.ws.onopen();
  const message = (id) => ({ id, userName: 'Fan', text: `Message ${id}` });
  const receive = (id) => state.ws.onmessage({ data: JSON.stringify({ type: 'chat', message: message(id) }) });
  receive(2);
  context.appendChatItem(message(2));
  context.appendChatItem(message(3));
  receive(3);
  assert.deepEqual(rows, ['Message 2', 'Message 3']);
  history.resolve({ ok: true, json: async () => ({ messages: [message(1), message(2)] }) });
  await new Promise(setImmediate);
  receive(3);
  assert.deepEqual(rows, ['Message 1', 'Message 2', 'Message 3']);
  assert.deepEqual([...state.chatSeen], [1, 2, 3]);
});

test('client: failed truncated replay retries on ordinary reconnect and merges live updates', async () => {
  const retry = Promise.withResolvers();
  let requests = 0;
  const context = clientHarness((url) => {
    if (!url.includes('/balls?')) return new Promise(() => {});
    if (++requests === 1) return Promise.reject(new Error('offline'));
    return retry.promise;
  });
  const { state } = context.window.__krikbuzz;
  const send = (msg) => state.ws.onmessage({ data: JSON.stringify(msg) });
  const ball = (seq) => ({ seq, innings: 1, runs: 1, legal: true, commentary: 'Initial' });
  context.addBall(ball(1), { runs: 1 });
  context.connectWs();
  send({ type: 'replay_truncated', from: 3 });
  send({ type: 'ball', ball: ball(3), score: { runs: 3 } });
  send({ type: 'connected' });
  await new Promise(setImmediate);
  assert.equal(state.fullHistoryPending, true);
  assert.deepEqual([...state.seen], [1, 3]);

  context.connectWs();
  assert.match(state.ws.url, /since=3$/);
  send({ type: 'connected' });
  send({ type: 'commentary_update', seq: 2, commentary: 'Recovered' });
  send({ type: 'ball', ball: ball(4), score: { runs: 4 } });
  send({ type: 'commentary_update', seq: 4, commentary: 'Live' });
  const score = state.score;
  retry.resolve({ ok: true, json: async () => ({ balls: [ball(1), ball(2), ball(3)] }) });
  await new Promise(setImmediate);
  assert.equal(requests, 2);
  assert.deepEqual(Array.from(state.balls, (b) => b.seq), [1, 2, 3, 4]);
  assert.deepEqual([...state.seen], [1, 2, 3, 4]);
  assert.equal(state.balls[1].commentary, 'Recovered');
  assert.equal(state.balls[3].commentary, 'Live');
  assert.equal(state.score, score);
  assert.equal(state.lastSeq, 4);
  assert.equal(state.fullHistoryPending, false);
});

test('client: empty, invalid, incomplete and superseded history cannot finish pending recovery', async () => {
  const pending = [];
  const context = clientHarness((url) => {
    if (!url.includes('/balls?')) return new Promise(() => {});
    const gate = Promise.withResolvers();
    pending.push(gate);
    return gate.promise;
  });
  const { state } = context.window.__krikbuzz;
  const connect = (truncated = false) => {
    context.connectWs();
    if (truncated) state.ws.onmessage({ data: JSON.stringify({ type: 'replay_truncated', from: 3 }) });
    state.ws.onmessage({ data: JSON.stringify({ type: 'connected' }) });
    return pending.shift();
  };
  const reply = async (gate, balls) => {
    gate.resolve({ ok: true, json: async () => ({ balls }) });
    await new Promise(setImmediate);
  };
  context.addBall({ seq: 1 }, { runs: 1 });
  context.addBall({ seq: 3 }, { runs: 3 });
  state.summary = { seq: 1 };
  const stale = connect(true);
  const current = connect();
  await reply(stale, [{ seq: 10 }]);
  assert.equal(state.lastSeq, 3);
  assert.equal(state.fullHistoryPending, true);
  await reply(current, []);
  assert.equal(state.fullHistoryPending, true);
  await reply(connect(), [{ seq: 4 }, null]);
  assert.equal(state.fullHistoryPending, true);
  await reply(connect(), [{ seq: 1 }]);
  assert.equal(state.fullHistoryPending, true);
  assert.equal(state.summary.seq, 1);
  await reply(connect(), [{ seq: 1 }, { seq: 2 }, { seq: 3 }]);
  assert.equal(state.fullHistoryPending, false);
  assert.deepEqual([...state.seen], [1, 2, 3]);
});

test('client: reconnect at 100 removes the old cycle and preserves replay, live balls and updates', async () => {
  const history = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const response = (data) => ({ ok: true, json: async () => data });
  let predictions = 0, boards = 0;
  const context = clientHarness((url) => {
    if (url.endsWith('/balls?since=0&limit=5000')) return history.promise;
    if (url.endsWith('/predictions/current')) return ++predictions === 1 ? stale.promise : response({ innings: 1, over: 1 });
    if (url.endsWith('/leaderboard')) { boards++; return response({ leaderboard: [] }); }
    return new Promise(() => {});
  });
  const { state } = context.window.__krikbuzz;
  state.chatSeen.add(7);
  context.addBall({ seq: 100, innings: 2, runs: 6 }, { runs: 88 });
  state.summary = { seq: 99, innings: 1 };
  context.connectWs();
  assert.match(state.ws.url, /since=100$/);
  const send = (msg) => state.ws.onmessage({ data: JSON.stringify(msg) });
  const ball = (seq) => ({ seq, innings: 1, legal: true, runs: 1, commentary: 'Initial' });
  send({ type: 'ball', ball: ball(121), score: { runs: 1 } });
  send({ type: 'connected', connections: 1 });
  send({ type: 'commentary_update', seq: 121, commentary: 'Improved' });
  send({ type: 'ball', ball: ball(122), score: { runs: 2 } });
  send({ type: 'commentary_update', seq: 122, commentary: 'Live' });
  history.resolve(response({ balls: [ball(121)] }));
  await new Promise(setImmediate);
  stale.resolve(response({ innings: 2, over: 18 }));
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(state.balls, (b) => [b.seq, b.commentary]), [[121, 'Improved'], [122, 'Live']]);
  assert.deepEqual([...state.seen], [121, 122]);
  assert.equal(state.summary, null);
  assert.equal(state.lastSeq, 122);
  assert.equal(state.score.runs, 2);
  assert.equal(state.pred.innings, 1);
  assert.equal(boards, 1);
  assert.ok(state.chatSeen.has(7));
});

test('client: empty history and ordinary truncated replay do not reset the cycle', async () => {
  for (const balls of [[], [{ seq: 1 }]]) {
    const context = clientHarness((url) => url.includes('/balls?')
      ? { ok: true, json: async () => ({ balls }) } : new Promise(() => {}));
    const { state } = context.window.__krikbuzz;
    context.addBall({ seq: 1 }, { runs: 1 });
    context.addBall({ seq: 100 }, { runs: 90 });
    state.summary = { seq: 60 };
    context.connectWs();
    for (const type of ['replay_truncated', 'connected']) state.ws.onmessage({ data: JSON.stringify({ type }) });
    await new Promise(setImmediate);
    assert.deepEqual(Array.from(state.balls, (b) => b.seq), [1, 100]);
    assert.equal(state.summary.seq, 60);
    assert.equal(state.score.runs, 90);
  }
});

test('client: reconnect merges missed commentary without rolling back live text or scoreboard', async () => {
  let history = Promise.withResolvers();
  const context = clientHarness((url) => url.includes('/balls?') ? history.promise : new Promise(() => {}));
  const { state } = context.window.__krikbuzz;
  const score = { runs: 7 };
  const pred = { over: 1 };
  Object.assign(state, { score, pred, lastSeq: 2, balls: [
    { seq: 1, commentary: 'Fallback' }, { seq: 2, commentary: 'Fallback' },
  ] });
  context.connectWs();
  assert.match(state.ws.url, /since=2$/);
  const send = (msg) => state.ws.onmessage({ data: JSON.stringify(msg) });
  send({ type: 'connected', connections: 1 });
  send({ type: 'commentary_update', seq: 1, commentary: 'Live' });
  send({ type: 'commentary_update', seq: 9, commentary: 'Unknown' });
  history.resolve({ ok: true, json: async () => ({ balls: [
    { seq: 1, commentary: 'Fallback' }, { seq: 2, commentary: 'Missed' },
  ] }) });
  await new Promise(setImmediate);
  assert.deepEqual(state.balls, [{ seq: 1, commentary: 'Live' }, { seq: 2, commentary: 'Missed' }]);
  assert.equal(state.score, score);
  assert.equal(state.pred, pred);
  assert.equal(state.lastSeq, 2);

  // A truncated replay can receive enrichment for a ball still missing locally.
  history = Promise.withResolvers();
  context.connectWs();
  send({ type: 'replay_truncated', from: 4 });
  send({ type: 'connected', connections: 1 });
  send({ type: 'commentary_update', seq: 3, commentary: 'Recovered' });
  history.resolve({ ok: true, json: async () => ({ balls: [
    ...state.balls, { seq: 3, commentary: 'Fallback' }, { seq: 4, commentary: 'Latest' },
  ] }) });
  await new Promise(setImmediate);
  assert.equal(state.balls[2].commentary, 'Recovered');
  assert.equal(state.lastSeq, 4);
});

/* ---------- OpenAI-compatible request tuning (Groq GPT-OSS) ---------- */

function stubAiFetch(content, capture = []) {
  global.fetch = async (url, init) => {
    capture.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  return capture;
}

function saveAiConfig(config) {
  return {
    aiApiKey: config.aiApiKey,
    aiTokenField: config.aiTokenField,
    aiMinTokens: config.aiMinTokens,
    aiReasoningEffort: config.aiReasoningEffort,
    aiIncludeReasoning: config.aiIncludeReasoning,
    fetch: global.fetch,
  };
}

function restoreAiConfig(config, prev) {
  config.aiApiKey = prev.aiApiKey;
  config.aiTokenField = prev.aiTokenField;
  config.aiMinTokens = prev.aiMinTokens;
  config.aiReasoningEffort = prev.aiReasoningEffort;
  config.aiIncludeReasoning = prev.aiIncludeReasoning;
  global.fetch = prev.fetch;
}

test('ai: Ask distinguishes provider refusals from grounded answers and rejects invented scores', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'ai-ask', title: 'T', teamA: 'IND', teamB: 'AUS' });
  await matchService.appendBall('ai-ask', ballInput(0, 1, 1, { runs: 1 }));
  const facts = buildFacts(store, 'ai-ask', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    const unknown = 'Who won the 2011 World Cup final?';
    const refusal = mockAi.refusal();
    for (const text of [refusal, ` \n${refusal}\t `]) {
      stubAiFetch(text);
      assert.deepEqual(await openai.answerQuestion(unknown, facts), { answer: refusal, grounded: false });
    }

    const score = 'What is the score?';
    const numerical = 'IND have 1 run.';
    stubAiFetch(numerical);
    assert.deepEqual(await openai.answerQuestion(score, facts), { answer: numerical, grounded: true });

    const team = 'IND are batting.';
    stubAiFetch(team);
    assert.deepEqual(await openai.answerQuestion('Who is batting?', facts), { answer: team, grounded: true });

    stubAiFetch('IND have 999 runs.');
    assert.deepEqual(await openai.answerQuestion(score, facts), mockAi.answerQuestion(score, facts));
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: only complete, innings-scoped questions can select stored player and team facts', async () => {
  const { store, matchService } = makeHarness(2);
  store.createMatch({ id: 'scope', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) {
    await matchService.appendBall('scope', ballInput(0, b, 1, { runs: b === 1 ? 4 : 0, wicket: b === 2 }));
  }
  const facts = buildFacts(store, 'scope');
  for (const question of ['Rohit', 'Rohit career runs?', 'Who took the most wickets in 2011?',
    'How many wickets did Gill take?', 'How many sixes did Dhoni hit?', 'What is the score for AUS?',
    'Who is the top scorer in the second innings?', 'Who won over 1?', 'What is the required rate?',
    'Is Starc married?', 'How many runs did Rohit and Gill score?']) {
    assert.deepEqual(mockAi.answerQuestion(question, facts), { answer: mockAi.refusal(), grounded: false }, question);
  }
  for (const [question, expected] of [
    ['What is IND’s score?', /IND are 4\/1/], ['Who took the most wickets?', /Starc leads.*1 wicket/],
    ['How did Rohit perform in this match?', /Rohit has 4 runs/], ['How many runs in over 1?', /produced 4 runs/],
    ['How many runs this over?', /over 2\) has 0 runs/], ['What is the run rate?', /rate is 4\./],
  ]) {
    const result = mockAi.answerQuestion(question, facts);
    assert.equal(result.grounded, true, question);
    assert.match(result.answer, expected);
  }
});

test('ai: provider cannot swap players, reuse unrelated numbers or assert unsupported events', async () => {
  const { store, matchService } = makeHarness(2);
  store.createMatch({ id: 'claims', title: 'T', teamA: 'IND', teamB: 'AUS' });
  await matchService.appendBall('claims', ballInput(0, 1, 1, { runs: 4 }));
  await matchService.appendBall('claims', ballInput(0, 2, 1, { batsman: 'Gill', runs: 2 }));
  const facts = buildFacts(store, 'claims');
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    for (const [question, text] of [
      ['Rohit runs?', 'Rohit has 2 runs.'], ['Rohit runs?', 'Gill has 4 runs.'],
      ['Who is batting?', 'AUS are batting.'], ['What is the score?', 'IND have won.'],
      ['Where was Rohit born?', 'Rohit was born in Mumbai.'], ['Starc wickets?', 'Starc took 2 wickets.'],
    ]) {
      stubAiFetch(text);
      assert.deepEqual(await openai.answerQuestion(question, facts), mockAi.answerQuestion(question, facts), text);
    }
    const delivery = { ball: facts.lastBall, score: facts.score, facts };
    stubAiFetch('WICKET! Gill is out.');
    assert.equal(await openai.commentary(delivery), mockAi.commentary(delivery));
    stubAiFetch('Gill takes 2 off Starc');
    assert.equal(await openai.commentary(delivery), 'Gill takes 2 off Starc');
    stubAiFetch(JSON.stringify(['Gill top-scored with 4 runs.', 'IND won.', 'Run rate was 2.']));
    assert.equal((await openai.summarizeInnings({ facts })).provider, 'mock');
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: Groq GPT-OSS request uses max_completion_tokens and reasoning options', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'ai-groq', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await matchService.appendBall('ai-groq', ballInput(0, b, 1, { runs: 1 }));
  const facts = buildFacts(store, 'ai-groq', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    config.aiTokenField = 'max_completion_tokens';
    config.aiMinTokens = 256;
    config.aiReasoningEffort = 'low';
    config.aiIncludeReasoning = false;
    const capture = stubAiFetch(
      JSON.stringify(['IND finished on 6/0 in 1.0 overs.', 'Rohit top-scored with 6 runs.', 'Run rate was 6.']),
    );
    const res = await openai.summarizeInnings({ facts });
    assert.equal(res.provider, 'openai-compatible');
    assert.equal(capture.length, 1);
    const body = capture[0].body;
    assert.equal(body.max_completion_tokens, 256);
    assert.equal(body.max_tokens, undefined);
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.include_reasoning, false);
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: default request shape stays max_tokens with no reasoning fields', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'ai-default', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await matchService.appendBall('ai-default', ballInput(0, b, 1, { runs: 1 }));
  const facts = buildFacts(store, 'ai-default', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    config.aiTokenField = 'max_tokens';
    config.aiMinTokens = 0;
    config.aiReasoningEffort = '';
    config.aiIncludeReasoning = undefined;
    const capture = stubAiFetch(
      JSON.stringify(['IND finished on 6/0 in 1.0 overs.', 'Rohit top-scored with 6 runs.', 'Run rate was 6.']),
    );
    await openai.summarizeInnings({ facts });
    assert.equal(capture[0].body.max_tokens, 200);
    assert.equal(capture[0].body.max_completion_tokens, undefined);
    assert.equal('reasoning_effort' in capture[0].body, false);
    assert.equal('include_reasoning' in capture[0].body, false);

    const ball = { seq: 1, over: 0, ballInOver: 1, batsman: 'Rohit', bowler: 'Starc', runs: 1, extras: 0, wicket: false };
    await openai.commentary({ ball, score: facts.score, facts });
    assert.equal(capture[1].body.max_tokens, 60);
    assert.equal('reasoning_effort' in capture[1].body, false);
    assert.equal('include_reasoning' in capture[1].body, false);
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: configured token floor applies to every feature budget', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'ai-floor', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await matchService.appendBall('ai-floor', ballInput(0, b, 1, { runs: 1 }));
  const facts = buildFacts(store, 'ai-floor', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    config.aiTokenField = 'max_completion_tokens';
    config.aiMinTokens = 256;
    const capture = stubAiFetch(JSON.stringify(['ok']));
    const ball = { seq: 1, over: 0, ballInOver: 1, batsman: 'Rohit', bowler: 'Starc', runs: 1, extras: 0, wicket: false };
    await openai.commentary({ ball, score: facts.score, facts });
    await openai.moderate('What a match!');
    await openai.answerQuestion('What is the score?', facts);
    await openai.summarizeInnings({ facts });
    assert.deepEqual(
      capture.map((c) => c.body.max_completion_tokens),
      [256, 256, 256, 256]
    );
    assert.ok(capture.every((c) => c.body.max_tokens === undefined));
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: empty model content falls back to deterministic responses', async () => {
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'ai-empty', title: 'T', teamA: 'IND', teamB: 'AUS' });
  for (let b = 1; b <= 6; b++) await matchService.appendBall('ai-empty', ballInput(0, b, 1, { runs: 1 }));
  const facts = buildFacts(store, 'ai-empty', 1);
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const mockAi = require('../src/ai/mock');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    stubAiFetch('');
    const summary = await openai.summarizeInnings({ facts });
    assert.equal(summary.provider, 'mock');
    assert.equal(summary.highlights.length, 3);
    assert.ok(summary.highlights.every((h) => isGrounded(h, facts)));

    const ball = { seq: 1, over: 0, ballInOver: 1, batsman: 'Rohit', bowler: 'Starc', runs: 1, extras: 0, wicket: false };
    assert.equal(await openai.commentary({ ball, score: facts.score, facts }), mockAi.commentary({ ball, score: facts.score }));

    const answer = await openai.answerQuestion('What is the score?', facts);
    assert.deepEqual(answer, mockAi.answerQuestion('What is the score?', facts));

    const mod = await openai.moderate('What a match!');
    assert.deepEqual(mod, mockAi.moderate('What a match!'));
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: include_reasoning is sent only when explicitly configured', async () => {
  const config = require('../src/config');
  const openai = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  try {
    config.aiApiKey = 'test-key';
    config.aiTokenField = 'max_completion_tokens';
    config.aiMinTokens = 256;
    config.aiReasoningEffort = '';
    const capture = stubAiFetch('hello');

    config.aiIncludeReasoning = true;
    await openai.moderate('hello');
    assert.equal(capture[0].body.include_reasoning, true);

    config.aiIncludeReasoning = false;
    await openai.moderate('hello');
    assert.equal(capture[1].body.include_reasoning, false);

    config.aiIncludeReasoning = undefined;
    await openai.moderate('hello');
    assert.equal('include_reasoning' in capture[2].body, false);
    assert.equal(capture[2].body.reasoning_effort, undefined);
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('config: AI_TOKEN_FIELD accepts only max_tokens and max_completion_tokens', () => {
  assert.equal(resolveAiTokenField(undefined), 'max_tokens');
  assert.equal(resolveAiTokenField(''), 'max_tokens');
  assert.equal(resolveAiTokenField('   '), 'max_tokens');
  assert.equal(resolveAiTokenField('max_tokens'), 'max_tokens');
  assert.equal(resolveAiTokenField('max_completion_tokens'), 'max_completion_tokens');
  assert.throws(() => resolveAiTokenField('tokens'), /AI_TOKEN_FIELD must be one of: max_tokens, max_completion_tokens/);
  assert.throws(() => resolveAiTokenField('MAX_TOKENS'), /AI_TOKEN_FIELD must be one of/);
});

test('config: invalid AI_TOKEN_FIELD fails fast when loading config', () => {
  const ok = probeConfigTokenField('max_completion_tokens');
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, 'max_completion_tokens');

  const empty = probeConfigTokenField('');
  assert.equal(empty.status, 0);
  assert.equal(empty.stdout, 'max_tokens');

  const bad = probeConfigTokenField('bogus_tokens');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /AI_TOKEN_FIELD must be one of: max_tokens, max_completion_tokens/);
});

test('persistence: users, balls, scored predictions and chat survive SQLite close/reopen', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'krikbuzz-reopen-'));
  const dbPath = path.join(dir, 'test.sqlite');
  let db;
  try {
    db = initDb(dbPath);
    const store = createStore(db);
    const events = [];
    const service = createMatchService({
      store,
      hub: { publish: (matchId, message) => events.push({ matchId, message }) },
      ai: { commentary: async () => '' },
      config: { matchMaxOvers: 2 },
    });
    const user = store.createUser({ email: 'persist@example.com', name: 'Persisted', passwordHash: 'hash' });
    store.createMatch({ id: 'persist', title: 'Persist', teamA: 'IND', teamB: 'AUS' });
    store.createPrediction({ matchId: 'persist', userId: user.id, innings: 1, over: 0, bucket: '6-10' });
    store.addChat({ matchId: 'persist', userId: user.id, userName: user.name, text: 'Go team' });
    for (let ball = 1; ball <= 6; ball++) {
      await service.appendBall('persist', ballInput(0, ball, 1, { runs: 1 }));
    }
    assert.equal(store.getPrediction('persist', user.id, 1, 0).points, 10);
    assert.equal(service.scoreboard('persist', 1).runs, 6);
    db.close();
    db = null;

    db = initDb(dbPath);
    const reopened = createStore(db);
    assert.equal(reopened.getUserByEmail('persist@example.com').name, 'Persisted');
    assert.deepEqual(reopened.getBalls('persist').map((ball) => ball.seq), [1, 2, 3, 4, 5, 6]);
    assert.equal(reopened.getPrediction('persist', user.id, 1, 0).points, 10);
    assert.deepEqual(reopened.getChat('persist').map((message) => message.text), ['Go team']);
    assert.equal(reopened.getMatch('persist').last_seq, 6);
    assert.ok(events.some(({ message }) => message.type === 'over_end' && message.scored === 1));
  } finally {
    if (db) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('simulator: automatic cadence emits balls and tick reset restarts innings', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { store, matchService } = makeHarness(1);
  store.createMatch({ id: 'demo', title: 'T', teamA: 'IND', teamB: 'AUS' });
  const config = { ...require('../src/config'), simulatorMatchId: 'demo', simulatorEnabled: true };
  const simulator = createSimulator({ matchService, store, config });
  let completed = false;
  simulator.start();
  try {
    assert.equal(simulator.isRunning(), true);
    assert.ok(config.simulatorIntervalMs > 0 && config.simulatorIntervalMs <= 3000);
    for (let seq = 1; seq <= 30; seq++) {
      t.mock.timers.tick(config.simulatorIntervalMs);
      await new Promise(setImmediate);
      const ball = store.getLastBall('demo');
      assert.equal(ball.seq, seq);
      assert.ok(ball.commentary && !/[\r\n]/.test(ball.commentary));
      if (completed) {
        assert.deepEqual([ball.innings, ball.over, ball.ballInOver], [1, 0, 1]);
        assert.equal(store.getBalls('demo').length, 1);
        break;
      }
      completed = store.getMatch('demo').status === 'completed';
    }
    assert.ok(completed && store.getMatch('demo').status === 'live');
  } finally {
    simulator.stop();
  }
  assert.equal(simulator.isRunning(), false);
});

test('client: history crosses 5000 without dropping early runs or replaying duplicates', async () => {
  const requests = [];
  const context = clientHarness((url) => {
    if (!url.includes('/balls?')) return new Promise(() => {});
    const cursor = Number(new URL(url, 'http://localhost').searchParams.get('since'));
    requests.push(cursor);
    const balls = Array.from({ length: cursor ? 3 : 5000 }, (_, i) => ({
      seq: cursor + i + 1, innings: 1, legal: true, runs: 1,
    }));
    return { ok: true, json: async () => ({ balls }) };
  });
  const { state } = context.window.__krikbuzz;
  context.connectWs();
  await context.refreshHistory(state.ws, true, new Map());
  assert.deepEqual(requests, [0, 5000]);
  assert.equal(state.score.runs, 5003);
  assert.equal(state.lastSeq, 5003);
  assert.equal(state.balls.length, 200);
  assert.equal(state.fullHistoryPending, false);
  context.addBall({ seq: 1 }, { runs: 1 });
  assert.equal(state.score.runs, 5003);
  context.addBall({ seq: 5004, innings: 1, legal: true, runs: 2 });
  assert.equal(state.score.runs, 5005);
  assert.equal(state.balls.length, 200);
});

test('client: panel failures show retry instead of empty and successful retries clear errors', async () => {
  let offline = true;
  const context = clientHarness((url) => {
    if (url === '/api/matches') return new Promise(() => {});
    if (offline) throw new Error('offline');
    return { ok: true, json: async () => ({ leaderboard: [], messages: [] }) };
  });
  const elements = {};
  context.document.getElementById = (id) => elements[id] ??= {};
  const reload = () => Promise.all([context.loadChat(), context.loadLeaderboard()]);
  await reload();
  for (const panel of ['lb', 'chat']) {
    assert.match(elements[`${panel}-error`].textContent, /offline/);
    assert.equal(elements[`${panel}-retry`].hidden, false);
    assert.equal(elements[`${panel}-empty`].hidden, true);
  }
  offline = false;
  await reload();
  for (const panel of ['lb', 'chat']) {
    assert.equal(elements[`${panel}-loading`].hidden, true);
    assert.equal(elements[`${panel}-retry`].hidden, true);
    assert.equal(elements[`${panel}-empty`].hidden, false);
  }
  assert.equal(elements['lb-error'].hidden, true);
  assert.equal(elements['chat-error'].textContent, '');
});

test('client: ignores stale WebSocket messages after reconnect', () => {
  const context = clientHarness(() => new Promise(() => {}));
  const { state } = context.window.__krikbuzz;
  context.connectWs();
  const oldWs = state.ws;
  context.connectWs();
  const currentWs = state.ws;
  oldWs.onmessage({ data: JSON.stringify({ type: 'ball', ball: { seq: 1, innings: 1, runs: 4 }, score: { runs: 4 } }) });
  assert.equal(state.balls.length, 0);
  currentWs.onmessage({ data: JSON.stringify({ type: 'ball', ball: { seq: 1, innings: 1, runs: 1 }, score: { runs: 1 } }) });
  assert.deepEqual(Array.from(state.balls, (ball) => ball.seq), [1]);
  assert.equal(state.score.runs, 1);
});

test('client: stale WebSocket events are ignored before reading data or updating the UI', () => {
  const context = clientHarness(() => new Promise(() => {}));
  const { state } = context.window.__krikbuzz;
  const connection = {};
  const element = context.document.getElementById;
  context.document.getElementById = (id) => id === 'conn-dot' ? connection : element(id);
  context.connectWs();
  const stale = state.ws;
  context.connectWs();
  const active = state.ws;
  active.onmessage({ data: JSON.stringify({
    type: 'ball', ball: { seq: 1, commentary: 'Live' }, score: { runs: 1 },
  }) });
  const before = { ...connection };
  let reads = 0;
  for (const message of [
    { type: 'commentary_update', seq: 1, commentary: 'Stale' },
    { type: 'connected', connections: 99 },
    { type: 'chat', message: { id: 7, text: 'Stale' } },
    { type: 'innings_summary', highlights: ['Stale'] },
    { type: 'replay_truncated' },
    { type: 'match_reset', seq: 10 },
  ]) {
    stale.onmessage({ get data() { reads++; return JSON.stringify(message); } });
  }
  assert.equal(reads, 0);
  assert.equal(state.ws, active);
  assert.deepEqual(connection, before);
  assert.equal(state.lastSeq, 1);
  assert.equal(state.balls[0].commentary, 'Live');
  assert.equal(state.score.runs, 1);
  assert.equal(state.chatSeen.size, 0);
  assert.equal(state.summary, null);
  assert.equal(state.fullHistoryPending, false);
});

test('ai: reuse a commentary choice without reusing player or score data', async () => {
  const config = require('../src/config');
  const prev = saveAiConfig(config);
  const original = config.aiProvider;
  try {
    const { store, matchService } = makeHarness(2);
    store.createMatch({ id: 'styles', title: 'T', teamA: 'IND', teamB: 'AUS' });
    config.aiProvider = 'openai-compatible';
    config.aiApiKey = 'test-key';
    const ai = require('../src/ai').createAI({ store });
    const calls = stubAiFetch('Rohit takes 1 off Starc');
    async function line(n, runs, batsman) {
      const { ball, score } = await matchService.appendBall('styles', ballInput(0, n, 1, { runs, batsman }));
      return ai.commentary('styles', ball, score);
    }
    assert.equal(await line(1, 1, 'Rohit'), 'Rohit takes 1 off Starc');
    assert.equal(await line(2, 2, 'Gill'), 'Gill takes 2 off Starc');
    assert.equal(calls.length, 1);
    assert.match(await line(3, 4, 'Gill'), /FOUR! Gill/);
    assert.equal(calls.length, 2);
  } finally {
    config.aiProvider = original;
    restoreAiConfig(config, prev);
  }
});

test('ai: 429 pauses other features until Retry-After and recovers without retries', async t => {
  const config = require('../src/config');
  const adapter = require('../src/ai/openai');
  const prev = saveAiConfig(config);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  try {
    config.aiApiKey = 'test-key';
    let calls = 0;
    global.fetch = async () => {
      calls++;
      return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    };
    const delivery = { ball: ballInput(0, 1, 1, { runs: 1 }), score: { runs: 1, wickets: 0, overs: 0.1, runRate: 6 } };
    assert.equal(await adapter.commentary(delivery), mockAi.commentary(delivery));
    assert.equal(calls, 1);
    const resumed = stubAiFetch(JSON.stringify({ allowed: true, reason: 'ok' }));
    now += 119999;
    assert.deepEqual(await adapter.moderate('Great shot!'), mockAi.moderate('Great shot!'));
    assert.equal(resumed.length, 0);
    now++;
    assert.equal((await adapter.moderate('Great shot!')).reason, 'ok');
    assert.equal(resumed.length, 1);
  } finally {
    restoreAiConfig(config, prev);
  }
});

test('ai: Gemini selects fresh lines, then only its own 429 pauses it; Groq stays available', async t => {
  const config = require('../src/config');
  const adapter = require('../src/ai/openai');
  const prev = { ...config };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  t.after(() => Object.assign(config, prev));
  Object.assign(config, {
    geminiApiKey: 'test-google', geminiModel: 'test-flash', aiApiKey: 'test-groq',
    aiBaseUrl: 'https://api.groq.com/openai/v1', aiModel: 'test-oss', aiReasoningEffort: 'low',
  });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    calls.push([new URL(url).hostname, init.headers.Authorization, JSON.parse(init.body)]);
    if (calls.length === 3) return new Response(null, { status: 429 });
    const content = calls.length < 3 ? `Gill takes ${calls.length} off Starc` : '{"allowed":true,"reason":"ok"}';
    return Response.json({ choices: [{ message: { content } }] });
  });
  const styles = new Map();
  for (const runs of [1, 2]) {
    const ball = { batsman: 'Gill', bowler: 'Starc', runs };
    assert.equal(await adapter.commentary({ ball, score: {}, styles }), `Gill takes ${runs} off Starc`);
  }
  assert.equal(calls[0][2].model, 'test-flash');
  assert.equal(calls[0][2].reasoning_effort, undefined);
  for (let i = 0; i < 2; i++) assert.equal((await adapter.moderate('Great shot!')).reason, 'ok');
  now += 60001;
  assert.equal((await adapter.moderate('Nice!')).reason, 'ok');
  const google = ['generativelanguage.googleapis.com', 'Bearer test-google'];
  const groq = ['api.groq.com', 'Bearer test-groq'];
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [google, google, google, groq, groq, google]);
  assert.equal(calls[3][2].model, 'test-oss');
  assert.equal(calls[3][2].reasoning_effort, 'low');
});

test('ai: Gemini alone can moderate and provider failure retains local checks', async t => {
  const config = require('../src/config');
  const prev = { ...config };
  t.after(() => Object.assign(config, prev));
  Object.assign(config, { geminiApiKey: 'test-google', geminiModel: 'test-flash', aiApiKey: '' });
  const adapter = require('../src/ai/openai');
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({
    choices: [{ message: { content: '{"allowed":false,"reason":"spam"}' } }],
  }));
  assert.equal((await adapter.moderate('sample')).allowed, false);
  fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.deepEqual(await adapter.moderate('sample'), mockAi.moderate('sample'));
  assert.equal(fetch.mock.callCount(), 2);
});
