'use strict';

/**
 * Deterministic, offline AI provider.
 * - Commentary: one line built only from the ball record.
 * - Moderation: blocklist + simple abuse heuristics.
 * - Q&A: answers from the fact sheet only; refuses when data is absent.
 * - Innings summary: exactly 3 highlights derived only from the fact sheet.
 */

const BLOCKED_PATTERNS = [
  /\b(fuck|fucking|fck|shit|bitch|bastard|asshole|dick|cunt|whore|slut)\b/i,
  /\b(idiot|stupid|moron|loser|retard|scum|trash)\b/i,
  /\b(kill yourself|kys|die)\b/i,
];

function moderate(text) {
  const t = String(text || '');
  for (const re of BLOCKED_PATTERNS) {
    if (re.test(t)) return { allowed: false, reason: 'Abusive language is not allowed' };
  }
  // Shouting: mostly caps and long enough to be meaningful.
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 12 && letters === letters.toUpperCase()) {
    return { allowed: true, reason: null };
  }
  return { allowed: true, reason: null };
}

function commentary({ ball, score }) {
  const parts = [];
  if (ball.wicket) {
    parts.push(`WICKET! ${ball.batsman} falls${ball.wicketType ? ` to ${ball.wicketType}` : ''} to ${ball.bowler}.`);
  } else if (ball.extraType === 'wide') {
    parts.push(`Wide from ${ball.bowler}, ${ball.extras} extra run${ball.extras === 1 ? '' : 's'}.`);
  } else if (ball.extraType === 'noball') {
    parts.push(`No ball! ${ball.batsman} scores ${ball.runs} off ${ball.bowler}, plus ${ball.extras} extra${ball.extras === 1 ? '' : 's'}.`);
  } else if (ball.runs === 6) {
    parts.push(`SIX! ${ball.batsman} launches ${ball.bowler} over the ropes.`);
  } else if (ball.runs === 4) {
    parts.push(`FOUR! ${ball.batsman} times ${ball.bowler} through the gap.`);
  } else if (ball.runs === 0) {
    parts.push(`Dot ball: ${ball.bowler} keeps ${ball.batsman} quiet.`);
  } else {
    parts.push(`${ball.batsman} nudges ${ball.bowler} for ${ball.runs}.`);
  }
  parts.push(`Score ${score.runs}/${score.wickets} in ${score.overText ?? score.overs} overs, run rate ${score.runRate}.`);
  return parts.join(' ');
}

function refusal() {
  return "I don't have that information in this match's data.";
}

function answerQuestion(question, facts) {
  const q = String(question || '').toLowerCase().trim();
  if (!facts || facts.ballCount === 0) return { answer: refusal(), grounded: false };

  const { score } = facts;
  const team = facts.battingTeam || facts.match.teamA;
  // Match the whole player request before broad team keywords such as "wickets".
  const words = q.replace(/’/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  const names = ` ${words.replace(/'s\b/g, '')} `;
  const named = (p) => names.includes(` ${p.name.toLowerCase()} `);
  const batter = facts.batsmen.find(named);
  const bowler = facts.bowlers.find(named);
  if (batter || bowler) {
    const intent = words.replace((batter || bowler).name.toLowerCase(), '@')
      .replace(/ (?:so far|today|(?:in |for )?(?:this|the) (?:match|innings|game))$/g, '')
      .replace(/^(?:what is |what's |what are |show me |give me |tell me )/, '');
    const performance = /^(?:@(?:'s)? (?:stats|statistics|performance|figures)|(?:stats|statistics|performance|figures) (?:for|of) @|how (?:is @ (?:doing|performing)|did @ (?:do|perform)|has @ (?:done|performed)))$/.test(intent);
    if (batter && (performance || /^(?:@(?:'s)? (?:batting (?:stats|figures|performance)|score|runs|balls faced|fours|sixes|boundaries)|(?:score|runs|fours|sixes) (?:for|of|by) @|how (?:is @ batting|did @ bat|has @ batted|much (?:did|has) @ (?:score|scored))|how many (?:runs|balls|fours|sixes|boundaries) (?:did|has) @(?: (?:score|scored|make|made|get|got|hit|face|faced))?)$/.test(intent))) {
      const b = batter;
      return { answer: `${b.name} has ${b.runs} runs from ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes).`, grounded: true };
    }
    if (bowler && (performance || /^(?:@(?:'s)? (?:bowling (?:stats|figures|performance)|wickets|runs conceded|balls bowled)|(?:wickets|bowling figures) (?:for|of|by) @|how (?:is @ bowling|did @ bowl|has @ bowled)|how many (?:wickets|runs|balls) (?:did|has) @ (?:take|taken|get|got|concede|conceded|bowl|bowled))$/.test(intent))) {
      const b = bowler;
      return { answer: `${b.name} has ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} and conceded ${b.runs} runs in ${b.balls} legal balls.`, grounded: true };
    }
    return { answer: refusal(), grounded: false };
  }

  // Parse a complete request, not a keyword in a different claim or time period.
  const intent = words.replace(/^(?:what is|what's|show me|tell me) /, '')
    .replace(/^the /, '')
    .replace(/ (?:so far|(?:in |for )?(?:this|the) (?:match|innings|game))$/, '');
  if (/^(?:who is|who's|which team is) batting(?: now)?$/.test(intent)) {
    return { answer: `${team} are batting.`, grounded: true };
  }
  if (/^(?:(?:current|live|team|match) )?(?:score|scoreboard|scorecard)$/.test(intent) ||
      [team, `${team}'s`].some((name) => intent === `${name.toLowerCase()} score`)) {
    return {
      answer: `${team} are ${score.runs}/${score.wickets} after ${score.overs} overs, run rate ${score.runRate}.`,
      grounded: true,
    };
  }

  if (/^(?:current )?(?:run rate|rr)$/.test(intent)) {
    return { answer: `The run rate is ${score.runRate}.`, grounded: true };
  }

  if (/^(?:wickets(?: lost| down)?|how many wickets(?: (?:have fallen|have been lost|lost|down|are down))?)$/.test(intent)) {
    return {
      answer: `${team} have lost ${score.wickets} wicket${score.wickets === 1 ? '' : 's'} in ${score.overs} overs.`,
      grounded: true,
    };
  }

  if (/^(?:(?:who is|who's|who was) (?:the )?(?:current )?)?(?:top scorer|highest scorer|best batsman|top batsman|top batter|most runs)$|^who (?:has )?(?:scored|made) (?:the )?most runs$|^who has (?:the )?most runs$/.test(intent)) {
    const t = facts.topScorer;
    if (!t) return { answer: refusal(), grounded: false };
    return {
      answer: `Top scorer is ${t.name} with ${t.runs} runs from ${t.balls} balls (${t.fours} fours, ${t.sixes} sixes).`,
      grounded: true,
    };
  }

  if (/^(?:(?:who is|who's|who was) (?:the )?)?(?:top wicket taker|leading wicket taker|best bowler|top bowler|most wickets)$|^who (?:has (?:taken |got )?|took )(?:the )?most wickets$/.test(intent)) {
    const t = facts.topWicketTaker;
    if (!t) return { answer: refusal(), grounded: false };
    return {
      answer: `${t.name} leads the bowling with ${t.wickets} wicket${t.wickets === 1 ? '' : 's'} in ${t.balls} legal balls.`,
      grounded: true,
    };
  }

  if (/^how many fours?(?: (?:have been )?hit)?$/.test(intent)) {
    return { answer: `${team} have hit ${score.fours} four${score.fours === 1 ? '' : 's'}.`, grounded: true };
  }
  if (/^how many (?:six|sixes)(?: (?:have been )?hit)?$/.test(intent)) {
    return { answer: `${team} have hit ${score.sixes} six${score.sixes === 1 ? '' : 'es'}.`, grounded: true };
  }
  if (/^(?:what happened (?:on|off) (?:the )?)?(?:last|previous|most recent) ball$/.test(intent)) {
    const last = facts.recentBalls[facts.recentBalls.length - 1];
    if (!last) return { answer: refusal(), grounded: false };
    return { answer: `Most recent ball: ${last.text}.`, grounded: true };
  }
  if (/^(?:(?:how many )?runs (?:in |from )?)?(?:this|current) over$/.test(intent)) {
    return {
      answer: `The current over (over ${facts.over + 1}) has ${facts.currentOverTotal} runs so far.`,
      grounded: true,
    };
  }
  if (/^how many (?:balls|deliveries)(?: (?:have been )?bowled)?$/.test(intent)) {
    return { answer: `${facts.ballCount} balls have been bowled.`, grounded: true };
  }

  // Named over query: "how many runs in over 3"
  const overMatch = intent.match(/^(?:(?:how many )?runs (?:in|from) )?over\s*(\d+)$/);
  if (overMatch) {
    const n = parseInt(overMatch[1], 10);
    const entry = facts.oversSummary.find((o) => o.innings === facts.innings && o.over === n - 1);
    if (!entry) return { answer: refusal(), grounded: false };
    return { answer: `Over ${n} produced ${entry.total} runs (bucket ${entry.bucket}).`, grounded: true };
  }

  return { answer: refusal(), grounded: false };
}

function summarizeInnings({ facts }) {
  if (!facts || !facts.ballCount) return null;
  const { score, topScorer, topWicketTaker, match } = facts;
  const team = facts.battingTeam || match.teamA;
  const highlights = [];
  highlights.push(
    `${team} finished on ${score.runs}/${score.wickets} in ${score.overs} overs (run rate ${score.runRate}).`
  );
  if (topScorer) {
    highlights.push(
      `${topScorer.name} top-scored with ${topScorer.runs} from ${topScorer.balls} balls (${topScorer.fours} fours, ${topScorer.sixes} sixes).`
    );
  }
  if (highlights.length < 3 && topWicketTaker) {
    highlights.push(
      `${topWicketTaker.name} took ${topWicketTaker.wickets} wicket${topWicketTaker.wickets === 1 ? '' : 's'} for ${topWicketTaker.runs} runs.`
    );
  }
  if (highlights.length < 3) {
    highlights.push(
      `${team} hit ${score.fours} four${score.fours === 1 ? '' : 's'} and ${score.sixes} six${score.sixes === 1 ? '' : 'es'} in ${score.legalBalls} legal balls.`
    );
  }
  if (highlights.length < 3) return null;
  return highlights.slice(0, 3);
}

module.exports = { moderate, commentary, answerQuestion, refusal, summarizeInnings };
