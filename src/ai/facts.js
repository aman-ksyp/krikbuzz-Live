'use strict';

const { deriveScoreboard, bucketForOverTotal, overTotal } = require('../scoring');

/**
 * Compute a compact, structured fact sheet from stored data only.
 * Everything an AI answer is allowed to say must be derivable from this.
 */
function buildFacts(store, matchId, innings) {
  const match = store.getMatch(matchId);
  if (!match) return null;
  const balls = store.getBalls(matchId);
  const currentInnings = innings || match.current_innings || 1;
  const inningsBalls = balls.filter((b) => b.innings === currentInnings);
  const score = deriveScoreboard(inningsBalls);
  const firstInningsRuns = deriveScoreboard(balls.filter((b) => b.innings === 1)).runs;
  const battingTeam = currentInnings === 1 ? match.team_a : match.team_b;
  const target = currentInnings === 2 ? firstInningsRuns + 1 : null;

  const batsmen = new Map();
  const bowlers = new Map();
  for (const b of inningsBalls) {
    const bt = batsmen.get(b.batsman) || { name: b.batsman, runs: 0, balls: 0, fours: 0, sixes: 0, outs: 0 };
    bt.runs += b.runs;
    if (b.legal) bt.balls += 1;
    if (b.runs === 4) bt.fours += 1;
    if (b.runs === 6) bt.sixes += 1;
    if (b.wicket) bt.outs += 1;
    batsmen.set(b.batsman, bt);

    const bw = bowlers.get(b.bowler) || { name: b.bowler, runs: 0, balls: 0, wickets: 0, extras: 0 };
    bw.runs += b.runs + b.extras;
    if (b.legal) bw.balls += 1;
    if (b.wicket) bw.wickets += 1;
    bw.extras += b.extras;
    bowlers.set(b.bowler, bw);
  }

  const lastBall = inningsBalls[inningsBalls.length - 1] || null;
  const currentOver = currentInnings === match.current_innings && match.status !== 'completed'
    ? match.current_over : lastBall?.over ?? 0;
  const currentOverBalls = inningsBalls.filter((b) => b.over === currentOver);
  const recentBalls = inningsBalls.slice(-12).map((b) => ({
    seq: b.seq,
    over: b.over,
    ballInOver: b.ballInOver,
    batsman: b.batsman,
    bowler: b.bowler,
    runs: b.runs,
    extras: b.extras,
    wicket: b.wicket,
    legal: b.legal,
    text: describeBall(b),
  }));

  // Over-by-over totals (for "how many runs in over X" style questions).
  const overTotals = new Map();
  for (const b of inningsBalls) {
    const key = `${b.innings}:${b.over}`;
    if (!overTotals.has(key)) overTotals.set(key, []);
    overTotals.get(key).push(b);
  }
  const oversSummary = [...overTotals.entries()].map(([key, list]) => {
    const [innings, over] = key.split(':').map(Number);
    const total = overTotal(list);
    return { innings, over, total, bucket: bucketForOverTotal(total) };
  });

  return {
    match: { id: match.id, title: match.title, teamA: match.team_a, teamB: match.team_b, status: match.status },
    innings: currentInnings,
    over: currentOver,
    battingTeam,
    target,
    lastSeq: match.last_seq,
    score: {
      runs: score.runs,
      wickets: score.wickets,
      overs: score.overText,
      legalBalls: score.legalBalls,
      runRate: score.runRate,
      fours: score.fours,
      sixes: score.sixes,
      extras: score.extras,
    },
    batsmen: [...batsmen.values()].sort((a, b) => b.runs - a.runs),
    bowlers: [...bowlers.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs),
    topScorer: [...batsmen.values()].sort((a, b) => b.runs - a.runs)[0] || null,
    topWicketTaker: [...bowlers.values()].sort((a, b) => b.wickets - a.wickets)[0] || null,
    lastBall,
    currentOverBalls,
    currentOverTotal: overTotal(currentOverBalls),
    recentBalls,
    oversSummary,
    ballCount: inningsBalls.length,
  };
}

function describeBall(b) {
  if (b.wicket) return `WICKET! ${b.batsman} out${b.wicketType ? ` (${b.wicketType})` : ''}`;
  if (b.extraType === 'wide') return `Wide, ${b.extras} run${b.extras === 1 ? '' : 's'}`;
  if (b.extraType === 'noball') return `No ball, ${b.runs + b.extras} run${b.runs + b.extras === 1 ? '' : 's'}`;
  if (b.runs === 6) return `SIX! ${b.batsman} smashes ${b.bowler} for 6`;
  if (b.runs === 4) return `FOUR! ${b.batsman} finds the boundary off ${b.bowler}`;
  if (b.runs === 0) return `Dot ball, ${b.bowler} beats ${b.batsman}`;
  return `${b.batsman} takes ${b.runs} off ${b.bowler}`;
}

/** All numbers present in the facts (used to validate LLM output). */
function collectNumbers(value, out = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(value);
  } else if (typeof value === 'string') {
    for (const m of value.match(/\d+(?:\.\d+)?/g) || []) out.add(Number(m));
  } else if (Array.isArray(value)) {
    for (const v of value) collectNumbers(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectNumbers(v, out);
  }
  return out;
}

/** Returns true if every number in `text` appears in the facts. */
function isGrounded(text, facts) {
  const allowed = collectNumbers(facts);
  // Structural numbers that are always safe (e.g. "1 run", "2 wickets" phrasing).
  const nums = (String(text).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  return nums.every((n) => allowed.has(n));
}

module.exports = { buildFacts, collectNumbers, isGrounded, describeBall };
