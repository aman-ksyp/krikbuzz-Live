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
