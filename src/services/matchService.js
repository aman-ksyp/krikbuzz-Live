'use strict';

const { deriveScoreboard, overTotal, pointsForPrediction } = require('../scoring');
const mock = require('../ai/mock');
const { buildFacts, isGrounded } = require('../ai/facts');

const MAX_WICKETS = 10;

/**
 * MatchService — the single place balls are appended and match state advances.
 *
 * Invariants:
 * - seq increments by exactly 1 per appended ball, per match (never reused, even after reset).
 * - overs are counted in legal balls only; over_number is 0-based.
 * - When the 6th legal ball of an over is appended, the over is closed:
 *   predictions for that over are scored and the next over opens.
 * - An innings ends at 10 wickets, the configured over limit, or (innings 2) when the target is reached.
 * - After innings 1 ends the match moves to innings 2; after innings 2 ends status becomes 'completed'.
 * - Every appended ball is published on the hub as { type: "ball", seq, ball, score }.
 */
function createMatchService({ store, hub, ai, config }) {
  const closedOvers = new Set(); // `${matchId}:${innings}:${over}`
  const summarizedInnings = new Set(); // `${matchId}:${innings}:${seq}`
  const resetVersions = new Map(); // matchId -> incremented on resetMatch
  const maxOvers = (config && Number.isInteger(config.matchMaxOvers) && config.matchMaxOvers > 0)
    ? config.matchMaxOvers
    : 20;
  const maxLegalBalls = maxOvers * 6;

  function inningsBalls(matchId, innings) {
    return store.getBalls(matchId).filter((b) => b.innings === innings);
  }

  function scoreboard(matchId, innings) {
    const match = store.getMatch(matchId);
    const targetInnings = innings || (match ? match.current_innings : 1);
    return deriveScoreboard(inningsBalls(matchId, targetInnings));
  }

  function targetFor(matchId) {
    const first = deriveScoreboard(inningsBalls(matchId, 1));
    return first.runs + 1;
  }

  function inningsComplete(matchId, innings, score = deriveScoreboard(inningsBalls(matchId, innings))) {
    if (score.wickets >= MAX_WICKETS) return true;
    if (score.legalBalls >= maxLegalBalls) return true;
    if (innings === 2 && score.runs >= targetFor(matchId)) return true;
    return false;
  }

  /** Next delivery position for the match, or null when the match is completed. */
  function nextSlot(match) {
    if (!match || match.status === 'completed') return null;
    const last = store.getLastBall(match.id);
    if (!last) return { innings: 1, over: 0, ballInOver: 1 };

    // If the last ball ended its innings, move to the next innings (or finish).
    if (inningsComplete(match.id, last.innings)) {
      if (last.innings === 1) return { innings: 2, over: 0, ballInOver: 1 };
      return null;
    }

    if (!last.legal) {
      return { innings: last.innings, over: last.over, ballInOver: last.ballInOver };
    }
    if (last.ballInOver >= 6) {
      return { innings: last.innings, over: last.over + 1, ballInOver: 1 };
    }
    return { innings: last.innings, over: last.over, ballInOver: last.ballInOver + 1 };
  }

  function scoreOverPredictions(matchId, innings, over, seq) {
    const key = `${matchId}:${innings}:${over}`;
    if (closedOvers.has(key)) return 0;
    closedOvers.add(key);
    const overBalls = store
      .getBalls(matchId)
      .filter((b) => b.innings === innings && b.over === over);
    const total = overTotal(overBalls);
    const pending = store.getUnscoredPredictions(matchId, innings, over);
    let scored = 0;
    for (const p of pending) {
      const pts = pointsForPrediction(p.bucket, total);
      store.scorePrediction(p.id, pts);
      scored += 1;
    }
    hub.publish(matchId, {
      type: 'over_end',
      seq,
      innings,
      over,
      total,
      scored,
    });
    return scored;
  }

  /** Best-effort, async innings summary; never blocks appendBall or simulator cadence. */
  async function generateInningsSummary(matchId, innings, seq, score) {
    if (!ai || typeof ai.summarizeInnings !== 'function') return;
    const key = `${matchId}:${innings}:${seq}`;
    if (summarizedInnings.has(key)) return;
    summarizedInnings.add(key);
    const version = resetVersions.get(matchId) || 0;
    try {
      const res = await ai.summarizeInnings(matchId, innings);
      if ((resetVersions.get(matchId) || 0) !== version) return;
      if (!res || !Array.isArray(res.highlights) || res.highlights.length !== 3) return;
      hub.publish(matchId, {
        type: 'innings_summary',
        innings,
        seq,
        score,
        highlights: res.highlights,
        provider: res.provider || 'mock',
      });
    } catch {
      /* summary is best-effort */
    }
  }

  async function enrichCommentary(matchId, ball, score) {
    const version = resetVersions.get(matchId) || 0;
    const { commentary: fallback, ...delivery } = ball;
    try {
      // Snapshot before yielding: match progress may already point at the next innings.
      const facts = buildFacts(store, matchId, delivery.innings);
      const result = await ai.commentary(matchId, delivery, score, facts);
      const text = typeof result === 'string' ? result.trim() : '';
      if (!text || text === fallback || !isGrounded(text, facts)) return fallback;
      if ((resetVersions.get(matchId) || 0) !== version) return fallback;
      await store.setBallCommentary(matchId, ball.seq, text);
      if ((resetVersions.get(matchId) || 0) !== version) return fallback;
      hub.publish(matchId, { type: 'commentary_update', seq: ball.seq, commentary: text });
      return text;
    } catch {
      return fallback;
    }
  }

  async function appendBall(matchId, input, { waitForCommentary = true, onEnrichment } = {}) {
    const match = store.getMatch(matchId);
    if (!match) throw Object.assign(new Error('Match not found'), { status: 404 });
    if (match.status === 'completed') {
      throw Object.assign(new Error('Match is completed'), { status: 409 });
    }

    const hasExplicitPosition = Number.isInteger(input.innings) && Number.isInteger(input.over) && Number.isInteger(input.ballInOver);
    const slot = hasExplicitPosition
      ? { innings: input.innings, over: input.over, ballInOver: input.ballInOver }
      : nextSlot(match);
    if (!slot) throw Object.assign(new Error('Match is completed'), { status: 409 });

    const extraType = input.extraType || null;
    const legal = extraType === 'wide' || extraType === 'noball' ? false : true;
    const wicket = !!input.wicket;
    const runs = Number.isFinite(input.runs) ? input.runs : 0;
    const extras = Number.isFinite(input.extras) ? input.extras : 0;

    const ball = {
      seq: 0, // assigned atomically by store.appendBallAtomic from MAX(balls.seq)
      innings: slot.innings,
      over: slot.over,
      ballInOver: slot.ballInOver,
      batsman: input.batsman || 'Batter',
      bowler: input.bowler || 'Bowler',
      runs,
      extras,
      extraType,
      wicket,
      wicketType: wicket ? input.wicketType || 'caught' : null,
      legal,
    };

    // Advance match state.
    let currentOver = match.current_over;
    let currentInnings = match.current_innings;
    let status = match.status;

    if (legal) {
      currentOver = ball.ballInOver >= 6 ? ball.over + 1 : ball.over;
    }

    const deliveries = [...inningsBalls(matchId, ball.innings), ball];
    const score = deriveScoreboard(deliveries);
    const inningsEnded = inningsComplete(matchId, ball.innings, score);
    const matchEnded = inningsEnded && ball.innings === 2;
    if (matchEnded) status = 'completed';
    else if (inningsEnded) {
      currentInnings = 2;
      currentOver = 0;
    }
    const progress = { currentInnings, currentOver, status };
    const closed = (legal && ball.ballInOver >= 6) || inningsEnded;
    let scored = 0;
    let seq;
    if (store.persistDelivery) {
      const total = closed ? overTotal(deliveries.filter(b => b.over === ball.over)) : null;
      ball.commentary = mock.commentary({ ball, score });
      ({ seq, scored } = await store.persistDelivery(matchId, ball, progress, total));
      ball.seq = seq;
      if (closed) hub.publish(matchId, { type: 'over_end', seq, innings: ball.innings, over: ball.over, total, scored });
    } else {
      seq = store.appendBallAtomic(matchId, ball, () => progress);
      ball.seq = seq;
      ball.commentary = mock.commentary({ ball, score });
      store.setBallCommentary(matchId, seq, ball.commentary);
      if (closed) scored = scoreOverPredictions(matchId, ball.innings, ball.over, seq);
    }

    const event = { type: 'ball', seq, ball: { ...ball }, score };
    hub.publish(matchId, event);

    if (inningsEnded) {
      hub.publish(matchId, {
        type: 'innings_end',
        seq,
        innings: ball.innings,
        score,
        nextInnings: ball.innings === 1 ? 2 : null,
        target: ball.innings === 1 ? score.runs + 1 : null,
      });
      void generateInningsSummary(matchId, ball.innings, seq, score);
    }
    if (matchEnded) {
      hub.publish(matchId, {
        type: 'match_end',
        seq,
        innings: ball.innings,
        score,
      });
    }

    const enrichment = enrichCommentary(matchId, ball, score);
    if (waitForCommentary) ball.commentary = await enrichment;
    else onEnrichment?.(enrichment);
    return { ball, score, scored, inningsEnded, matchEnded };
  }

  /** Clear the ball log and restart the match at innings 1, keeping seq monotonic. */
  function resetMatch(matchId) {
    const match = store.getMatch(matchId);
    if (!match) throw Object.assign(new Error('Match not found'), { status: 404 });
    const pending = store.resetMatch(matchId);
    if (pending) return pending.then(() => finishReset(matchId, match));
    return finishReset(matchId, match);
  }

  function finishReset(matchId, match) {
    for (const key of [...closedOvers]) {
      if (key.startsWith(`${matchId}:`)) closedOvers.delete(key);
    }
    for (const key of [...summarizedInnings]) {
      if (key.startsWith(`${matchId}:`)) summarizedInnings.delete(key);
    }
    resetVersions.set(matchId, (resetVersions.get(matchId) || 0) + 1);
    hub.publish(matchId, { type: 'match_reset', seq: match.last_seq });
    return store.getMatch(matchId);
  }

  /**
   * Canonical prediction window: the upcoming over predictions target, and whether
   * it is still open.
   *
   * The target is always the next over to be bowled and stays open for the whole
   * over before it. It locks as soon as that over's first ball (legal or not) is
   * appended, at which point the target advances to the following over, so a
   * window is open on every live delivery instead of only in the gap between overs.
   */
  function predictionTarget(matchId) {
    const match = store.getMatch(matchId);
    if (!match) return null;
    if (match.status === 'completed') {
      return { innings: match.current_innings, over: match.current_over, open: false };
    }
    const last = store.getLastBall(matchId);
    if (!last) return { innings: 1, over: 0, open: true };
    if (inningsComplete(matchId, last.innings)) {
      // Innings 1 is done: the first over of the chase is the open target.
      if (last.innings === 1) return { innings: 2, over: 0, open: true };
      return { innings: 2, over: last.over, open: false };
    }
    const nextOver = last.over + 1;
    if (nextOver >= maxOvers) {
      // This innings has no further over: innings 1 rolls into the chase's first
      // over, while innings 2 is on its final over and nothing follows it.
      if (last.innings === 1) return { innings: 2, over: 0, open: true };
      return { innings: 2, over: last.over, open: false };
    }
    return { innings: last.innings, over: nextOver, open: true };
  }

  /** Is a prediction accepted for a given innings/over? Only the open upcoming over. */
  function isOverOpen(matchId, innings, over) {
    const target = predictionTarget(matchId);
    return !!target && target.open && target.innings === innings && target.over === over;
  }

  /** Backwards-compatible alias for `predictionTarget`. */
  function currentOverIndex(matchId) {
    return predictionTarget(matchId);
  }

  return {
    appendBall,
    scoreboard,
    nextSlot,
    isOverOpen,
    predictionTarget,
    currentOverIndex,
    resetMatch,
    inningsComplete,
    targetFor,
    maxOvers,
  };
}

module.exports = { createMatchService, MAX_WICKETS };
