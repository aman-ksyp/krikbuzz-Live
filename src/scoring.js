'use strict';

/**
 * Scoring rules shared by server, simulator, store and tests.
 * Pure functions only.
 */

const BUCKETS = ['0-5', '6-10', '11+'];

function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

/** Which bucket an over total falls into. */
function bucketForOverTotal(total) {
  if (total <= 5) return '0-5';
  if (total <= 10) return '6-10';
  return '11+';
}

/** 10 for exact bucket, 3 for adjacent bucket, 0 otherwise. */
function pointsForPrediction(predictedBucket, actualTotal) {
  if (!isValidBucket(predictedBucket)) return 0;
  const actual = bucketForOverTotal(actualTotal);
  if (predictedBucket === actual) return 10;
  const pi = BUCKETS.indexOf(predictedBucket);
  const ai = BUCKETS.indexOf(actual);
  return Math.abs(pi - ai) === 1 ? 3 : 0;
}

/** Total runs credited in an over, including extras. */
function overTotal(balls) {
  return balls.reduce((sum, b) => sum + (b.runs || 0) + (b.extras || 0), 0);
}

/**
 * Derive a scoreboard from an ordered ball list.
 * Overs count legal balls only.
 */
function deriveScoreboard(balls) {
  const state = {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    fours: 0,
    sixes: 0,
    extras: 0,
    overs: 0,
    overText: '0.0',
    runRate: 0,
  };
  for (const b of balls) {
    state.runs += (b.runs || 0) + (b.extras || 0);
    state.extras += b.extras || 0;
    if (b.wicket) state.wickets += 1;
    if (b.runs === 4) state.fours += 1;
    if (b.runs === 6) state.sixes += 1;
    if (b.legal) state.legalBalls += 1;
  }
  state.overs = Math.floor(state.legalBalls / 6);
  state.overText = `${Math.floor(state.legalBalls / 6)}.${state.legalBalls % 6}`;
  state.runs = state.runs; // total team score
  state.runRate = state.legalBalls > 0 ? +(state.runs / (state.legalBalls / 6)).toFixed(2) : 0;
  return state;
}

module.exports = {
  BUCKETS,
  isValidBucket,
  bucketForOverTotal,
  pointsForPrediction,
  overTotal,
  deriveScoreboard,
};
