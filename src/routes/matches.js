'use strict';

const asyncHandler = require('../asyncHandler');

const express = require('express');
const { pipeline } = require('node:stream');
const { isValidBucket, BUCKETS } = require('../scoring');
const { createRateLimiter } = require('../rateLimit');

function createMatchRoutes({ store, auth, matchService, simulator, ai, hub, config = require('../config') }) {
  const router = express.Router();

  // In-memory chat rate limit: `${matchId}:${userId}` -> [timestamps]
  const rateBuckets = new Map();
  const RATE_MAX = config.chatRateLimit.max;
  const RATE_WINDOW_MS = config.chatRateLimit.windowMs;

  function checkRate(matchId, userId) {
    const key = `${matchId}:${userId}`;
    const now = Date.now();
    const list = (rateBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (list.length >= RATE_MAX) {
      rateBuckets.set(key, list);
      return false;
    }
    list.push(now);
    rateBuckets.set(key, list);
    return true;
  }

  function matchSummary(m) {
    return {
      id: m.id,
      title: m.title,
      teamA: m.team_a,
      teamB: m.team_b,
      status: m.status,
      currentInnings: m.current_innings,
      currentOver: m.current_over,
      lastSeq: m.last_seq,
      scoreboard: matchService.scoreboard(m.id),
    };
  }

  // GET /api/matches
  router.get('/matches', (req, res) => {
    const matches = store.listMatches().map(matchSummary);
    res.json({ matches });
  });

  // GET /api/matches/:id
  router.get('/matches/:id', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ match, scoreboard: matchService.scoreboard(match.id) });
  });

  // GET /api/matches/:id/balls?since=<seq>&limit=<n>
  router.get('/matches/:id/balls', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const since = Number.isFinite(parseInt(req.query.since, 10)) ? parseInt(req.query.since, 10) : 0;
    const limitRaw = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 5000) : Infinity;
    const { boundary, through } = store.ballRange(match.id);
    const pages = store.ballPages(match.id, Math.max(since, boundary), through, config.replayLimit, limit);
    async function* history() {
      yield '{"balls":[';
      let separator = '';
      for await (const page of pages) {
        yield separator + JSON.stringify(page).slice(1, -1);
        separator = ',';
      }
      yield ']}';
    }
    res.type('json');
    // Pipeline observes backpressure and destroys incomplete responses on reset or disconnect.
    pipeline(history(), res, () => {});
  });

  // GET /api/matches/:id/leaderboard
  router.get('/matches/:id/leaderboard', asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const leaderboard = (await store.getLeaderboard(match.id)).map((r) => ({
      userId: r.userId,
      name: r.name,
      points: r.points || 0,
      correct: r.correct || 0,
      total: r.total || 0,
    }));
    res.json({ leaderboard });
  }));

  // GET /api/matches/:id/predictions/current
  router.get('/matches/:id/predictions/current', auth.optionalAuth, asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const target = matchService.predictionTarget(match.id);
    const innings = target ? target.innings : match.current_innings;
    const over = target ? target.over : match.current_over;
    const open = target ? target.open : false;
    const myPrediction = req.user ? await store.getPrediction(match.id, req.user.id, innings, over) : null;
    res.json({ innings, over, open, buckets: BUCKETS, myPrediction });
  }));

  // POST /api/matches/:id/predictions { innings, over, bucket }
  router.post('/matches/:id/predictions', auth.requireAuth, asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const { innings, over, bucket } = req.body || {};
    if (!Number.isInteger(innings) || !Number.isInteger(over) || over < 0) {
      return res.status(400).json({ error: 'innings and over must be integers' });
    }
    if (!isValidBucket(bucket)) {
      return res.status(400).json({ error: `bucket must be one of ${BUCKETS.join(', ')}` });
    }
    const existing = await store.getPrediction(match.id, req.user.id, innings, over);
    if (existing) return res.status(409).json({ error: 'You already predicted this over' });
    if (!matchService.isOverOpen(match.id, innings, over)) {
      return res.status(423).json({ error: 'Predictions are locked for this over' });
    }

    const prediction = await store.createPrediction({
      matchId: match.id,
      userId: req.user.id,
      innings,
      over,
      bucket,
    });
    res.status(201).json({ prediction });
  }));

  // GET /api/matches/:id/chat?limit=50
  router.get('/matches/:id/chat', asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const limitRaw = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    res.json({ messages: await store.getChat(match.id, limit) });
  }));

  // POST /api/matches/:id/chat { text }
  router.post('/matches/:id/chat', auth.requireAuth, asyncHandler(async (req, res) => {
    try {
      const match = store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: 'Match not found' });
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) return res.status(400).json({ error: 'Message text required' });
      if (text.length > 300) return res.status(400).json({ error: 'Message too long (max 300 chars)' });

      const moderation = await ai.moderate(text);
      if (!moderation.allowed) {
        return res.status(422).json({ error: moderation.reason || 'Message blocked by moderation' });
      }

      if (!checkRate(match.id, req.user.id)) {
        return res.status(429).json({ error: 'Rate limit exceeded: 5 messages per 10 seconds' });
      }

      const message = await store.addChat({
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        text,
      });
      if (hub) hub.publish(match.id, { type: 'chat', message });
      res.status(201).json({ message });
    } catch (err) {
      res.status(500).json({ error: 'Chat failed' });
    }
  }));

  // POST /api/matches/:id/ask { question } -> { answer }
  const askLimit = createRateLimiter({
    max: config.askRateLimit.max,
    windowMs: config.askRateLimit.windowMs,
    keyFn: (req) => (req.user ? `u:${req.user.id}` : `ip:${req.ip}`),
    prefix: 'ask',
    message: 'Too many questions, try again later',
  });

  router.post('/matches/:id/ask', auth.optionalAuth, askLimit, asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) return res.status(400).json({ error: 'Question required' });
    if (question.length > 400) return res.status(400).json({ error: 'Question too long' });
    const result = await ai.answer(match.id, question);
    res.json(result);
  }));

  // POST /api/matches/:id/simulate (admin only)
  router.post('/matches/:id/simulate', auth.requireAdmin, asyncHandler(async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const countRaw = req.body?.count;
    const count = Number.isInteger(countRaw) ? Math.min(Math.max(countRaw, 1), 20) : 1;

    if (simulator && match.id === simulatorMatchId()) {
      const results = await simulator.tick(count);
      if (!results.length) return res.status(409).json({ error: 'Match is completed' });
      const last = results[results.length - 1];
      return res.status(201).json({ ball: last.ball, score: last.score });
    }

    // Simulate a ball via matchService for non-demo matches.
    const slot = matchService.nextSlot(match);
    if (!slot) return res.status(409).json({ error: 'Match is completed' });
    const result = await matchService.appendBall(match.id, {
      batsman: 'Batter',
      bowler: 'Bowler',
      runs: count % 2 === 0 ? 4 : 1,
      ...slot,
    });
    res.status(201).json({ ball: result.ball, score: result.score });
  }));

  function simulatorMatchId() {
    return require('../config').simulatorMatchId;
  }

  return router;
}

module.exports = { createMatchRoutes };
