'use strict';

const { deriveScoreboard, overTotal, pointsForPrediction } = require('../scoring');
const { TEAMS } = require('../store');

/**
 * MatchService — the single place balls are appended and match state advances.
 *
 * Invariants:
 * - seq increments by exactly 1 per appended ball, per match.
 * - overs are counted in legal balls only; over_number is 0-based.
 * - When the 6th legal ball of an over is appended, the over is closed:
 *   predictions for that over are scored and the next over opens.
 * - Every appended ball is published on the hub as { type: "ball", seq, ball, score }.
 */
function createMatchService({ store, hub, ai }) {
  const closedOvers = new Set(); // `${matchId}:${innings}:${over}`

  function scoreboard(matchId) {
    return deriveScoreboard(store.getBalls(matchId));
  }

  /** Next delivery position for the match. */
  function nextSlot(match) {
    const last = store.getLastBall(match.id);
    if (!last) return { innings: 1, over: 0, ballInOver: 1 };
    if (!last.legal) {
      return { innings: last.innings, over: last.over, ballInOver: last.ballInOver };
    }
    if (last.ballInOver >= 6) {
      return { innings: last.innings, over: last.over + 1, ballInOver: 1 };
    }
    return { innings: last.innings, over: last.over, ballInOver: last.ballInOver + 1 };
  }

  async function appendBall(matchId, input) {
    const match = store.getMatch(matchId);
    if (!match) throw Object.assign(new Error('Match not found'), { status: 404 });

    const hasExplicitPosition = Number.isInteger(input.innings) && Number.isInteger(input.over) && Number.isInteger(input.ballInOver);
    const slot = hasExplicitPosition
      ? { innings: input.innings, over: input.over, ballInOver: input.ballInOver }
      : nextSlot(match);

    const extraType = input.extraType || null;
    const legal = extraType === 'wide' || extraType === 'noball' ? false : true;
    const wicket = !!input.wicket;
    const runs = Number.isFinite(input.runs) ? input.runs : 0;
    const extras = Number.isFinite(input.extras) ? input.extras : 0;

    const seq = match.last_seq + 1;
    const ball = {
      seq,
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

    store.insertBall(matchId, ball);

    // Advance match state.
    let currentOver = match.current_over;
    let currentInnings = match.current_innings;
    let status = match.status;

    if (legal) {
      if (ball.ballInOver >= 6) {
        currentOver = ball.over + 1;
      } else {
        currentOver = ball.over;
      }
    }

    store.updateMatchProgress(matchId, {
      lastSeq: seq,
      currentInnings,
      currentOver,
      status,
    });

    const score = scoreboard(matchId);

    // Commentary: grounded on ball + score; async provider, deterministic fallback.
    let commentary = '';
    try {
      commentary = await ai.commentary(matchId, ball, score);
    } catch {
      commentary = '';
    }
    if (commentary) {
      ball.commentary = commentary;
      store.setBallCommentary(matchId, seq, commentary);
    }

    // Over closed? Score predictions for that over.
    let scored = 0;
    if (legal && ball.ballInOver >= 6) {
      const key = `${matchId}:${ball.innings}:${ball.over}`;
      if (!closedOvers.has(key)) {
        closedOvers.add(key);
        const overBalls = store
          .getBalls(matchId)
          .filter((b) => b.innings === ball.innings && b.over === ball.over);
        const total = overTotal(overBalls);
        const pending = store.getUnscoredPredictions(matchId, ball.innings, ball.over);
        for (const p of pending) {
          const pts = pointsForPrediction(p.bucket, total);
          store.scorePrediction(p.id, pts);
          scored += 1;
        }
        hub.publish(matchId, {
          type: 'over_end',
          seq,
          over: ball.over,
          total,
          scored,
        });
      }
    }

    const event = { type: 'ball', seq, ball, score };
    hub.publish(matchId, event);
    return { ball, score, scored };
  }

  /** Is prediction open for a given innings/over? Only before that over's first ball. */
  function isOverOpen(matchId, innings, over) {
    const balls = store.getBalls(matchId);
    return !balls.some((b) => b.innings === innings && b.over === over);
  }

  function currentOverIndex(matchId) {
    const match = store.getMatch(matchId);
    if (!match) return null;
    const balls = store.getBalls(matchId);
    const last = balls[balls.length - 1];
    if (!last) return { innings: 1, over: 0, open: true };
    // Current over that predictions can target: the over after the last closed one,
    // or the in-progress over (closed for predictions) if any ball bowled.
    const inProgress = !last.legal || last.ballInOver < 6;
    return { innings: last.innings, over: last.over, open: !inProgress && last.legal && last.ballInOver >= 6 };
  }

  return { appendBall, scoreboard, nextSlot, isOverOpen, currentOverIndex };
}

module.exports = { createMatchService };
