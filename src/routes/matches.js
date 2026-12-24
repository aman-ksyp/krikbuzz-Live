'use strict';

const express = require('express');
const { isValidBucket, BUCKETS } = require('../scoring');

function createMatchRoutes({ store, auth, matchService, simulator, ai }) {
  const router = express.Router();

  // In-memory chat rate limit: `${matchId}:${userId}` -> [timestamps]
  const rateBuckets = new Map();
  const RATE_MAX = 5;
  const RATE_WINDOW_MS = 10 * 1000;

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
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 5000) : 1000;
    const balls = store.getBallsSince(match.id, since, limit);
    res.json({ balls });
  });

  // GET /api/matches/:id/leaderboard
  router.get('/matches/:id/leaderboard', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const leaderboard = store.getLeaderboard(match.id).map((r) => ({
      userId: r.userId,
      name: r.name,
      points: r.points || 0,
      correct: r.correct || 0,
      total: r.total || 0,
    }));
    res.json({ leaderboard });
  });

  // GET /api/matches/:id/predictions/current
  router.get('/matches/:id/predictions/current', auth.optionalAuth, (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const balls = store.getBalls(match.id);
    const last = balls[balls.length - 1];
    let innings = match.current_innings;
    let over = match.current_over;
    let open = true;
    if (last) {
      // An illegal ball (wide/no-ball) does not end the over; the over stays in progress.
      const inProgress = !last.legal || last.ballInOver < 6;
      if (inProgress) {
        innings = last.innings;
        over = last.over;
        open = false; // over has started
      } else {
        innings = last.innings;
        over = last.over + 1;
        open = true;
      }
    }
    const myPrediction = req.user ? store.getPrediction(match.id, req.user.id, innings, over) : null;
    res.json({ innings, over, open, buckets: BUCKETS, myPrediction });
  });

  // POST /api/matches/:id/predictions { innings, over, bucket }
  router.post('/matches/:id/predictions', auth.requireAuth, (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const { innings, over, bucket } = req.body || {};
    if (!Number.isInteger(innings) || !Number.isInteger(over) || over < 0) {
      return res.status(400).json({ error: 'innings and over must be integers' });
    }
    if (!isValidBucket(bucket)) {
      return res.status(400).json({ error: `bucket must be one of ${BUCKETS.join(', ')}` });
    }
    const existing = store.getPrediction(match.id, req.user.id, innings, over);
    if (existing) return res.status(409).json({ error: 'You already predicted this over' });
    if (!matchService.isOverOpen(match.id, innings, over)) {
      return res.status(423).json({ error: 'Predictions are locked for this over' });
    }

    const prediction = store.createPrediction({
      matchId: match.id,
      userId: req.user.id,
      innings,
      over,
      bucket,
    });
    res.status(201).json({ prediction });
  });

  // GET /api/matches/:id/chat?limit=50
  router.get('/matches/:id/chat', (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const limitRaw = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;
    res.json({ messages: store.getChat(match.id, limit) });
  });

  // POST /api/matches/:id/chat { text }
  router.post('/matches/:id/chat', auth.requireAuth, async (req, res) => {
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

      const message = store.addChat({
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        text,
      });
      res.status(201).json({ message });
    } catch (err) {
      res.status(500).json({ error: 'Chat failed' });
    }
  });

  // POST /api/matches/:id/ask { question } -> { answer }
  router.post('/matches/:id/ask', auth.optionalAuth, async (req, res) => {
    const match = store.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) return res.status(400).json({ error: 'Question required' });
    if (question.length > 400) return res.status(400).json({ error: 'Question too long' });
    const result = await ai.answer(match.id, question);
    res.json(result);
  });

  // POST /api/matches/:id/simulate (admin only)
  router.post('/matches/:id/simulate', auth.requireAdmin, async (req, res) => {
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
  });

  function simulatorMatchId() {
    return require('../config').simulatorMatchId;
  }

  return router;
}

module.exports = { createMatchRoutes };
