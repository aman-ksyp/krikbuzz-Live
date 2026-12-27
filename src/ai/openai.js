'use strict';

const config = require('../config');
const mock = require('./mock');
const { describeBall } = require('./facts');

let retryAt = 0;
let backoffMs = 60000;

function pauseProvider(header) {
  const now = Date.now();
  const delay = header && /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  retryAt = Math.max(retryAt, now + backoffMs, Number.isFinite(delay) ? now + delay : 0);
  backoffMs = Math.min(backoffMs * 2, 3600000);
}

/**
 * OpenAI-compatible chat completions adapter.
 * Works with OpenAI, Gemini (OpenAI compat), Groq and OpenRouter.
 * Every call is grounded: the model only paraphrases the fact sheet.
 */
async function chat(messages, { maxTokens = 80 } = {}) {
  if (Date.now() < retryAt) throw new Error('AI provider cooling down');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.aiTimeoutMs);
  try {
    const body = {
      model: config.aiModel,
      messages,
      temperature: 0.4,
    };
    body[config.aiTokenField || 'max_tokens'] = Math.max(maxTokens, config.aiMinTokens || 0);
    if (config.aiReasoningEffort) body.reasoning_effort = config.aiReasoningEffort;
    if (config.aiIncludeReasoning !== undefined) body.include_reasoning = config.aiIncludeReasoning;

    const res = await fetch(`${config.aiBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.aiApiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status === 429) pauseProvider(res.headers?.get('retry-after'));
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    if (Date.now() >= retryAt) {
      retryAt = 0;
      backoffMs = 60000;
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || '';
  } finally {
    clearTimeout(timer);
  }
}

// Selection, not free-form generation: every accepted claim is constructed from
// the relevant delivery or query result, never a bag of numbers from the match.
async function chooseLine(choices, request, maxTokens) {
  return chat([
    { role: 'system', content: `Select one suitable line verbatim. Return only that line. Choices: ${JSON.stringify(choices)}` },
    { role: 'user', content: request },
  ], { maxTokens });
}

async function commentary({ ball, score, styles }) {
  const deterministic = mock.commentary({ ball, score });
  if (!config.aiApiKey) return deterministic;
  const choices = [deterministic, describeBall(ball)];
  const kind = ball.wicket ? 'wicket' : ['wide', 'noball'].includes(ball.extraType) ? ball.extraType
    : [0, 4, 6].includes(ball.runs) ? ball.runs : 'runs';
  const cached = styles?.get(kind);
  // Only reuse a choice index. Both lines are rebuilt from this delivery.
  if (cached && cached.until > Date.now()) return choices[cached.index];
  if (Date.now() < retryAt) return deterministic;
  styles?.set(kind, { index: 0, until: Date.now() + 300000 });
  try {
    const text = await chooseLine(choices, 'Pick concise live cricket commentary for this delivery.', 60);
    const index = choices.indexOf(text);
    if (index < 0) return deterministic;
    styles?.set(kind, { index, until: Date.now() + 3600000 });
    return choices[index];
  } catch {
    return deterministic;
  }
}

async function moderate(text) {
  const deterministic = mock.moderate(text);
  if (!deterministic.allowed || !config.aiApiKey) return deterministic;
  try {
    const out = await chat(
      [
        {
          role: 'system',
          content:
            'You are a chat moderator for a cricket fan chat. Reply strictly with JSON: {"allowed": true|false, "reason": "..."}. Block abuse, hate, threats, spam. Allow friendly banter.',
        },
        { role: 'user', content: text },
      ],
      { maxTokens: 60 }
    );
    const parsed = JSON.parse(out.replace(/```json|```/g, '').trim());
    if (typeof parsed.allowed !== 'boolean') return deterministic;
    return { allowed: parsed.allowed, reason: parsed.reason || null };
  } catch {
    return deterministic;
  }
}

async function answerQuestion(question, facts) {
  const deterministic = mock.answerQuestion(question, facts);
  if (!deterministic.grounded || !config.aiApiKey) return deterministic;
  try {
    const choices = [deterministic.answer];
    if (deterministic.answer === mock.answerQuestion('What is the score?', facts).answer) {
      const team = facts.battingTeam || facts.match.teamA;
      const runs = facts.score.runs;
      choices.push(`${team} have ${runs} run${runs === 1 ? '' : 's'}.`);
    }
    const out = await chooseLine(choices, question, 120);
    if (out === mock.refusal()) return { answer: out, grounded: false };
    return choices.includes(out) ? { answer: out, grounded: true } : deterministic;
  } catch {
    return deterministic;
  }
}

async function summarizeInnings({ facts }) {
  const deterministic = mock.summarizeInnings({ facts });
  if (!deterministic) return null;
  if (!config.aiApiKey) return { highlights: deterministic, provider: 'mock' };
  try {
    const { score, topScorer } = facts;
    const choices = [
      ...deterministic,
      `${facts.battingTeam} finished on ${score.runs}/${score.wickets} in ${score.overs} overs.`,
      `${topScorer.name} top-scored with ${topScorer.runs} runs.`,
      `Run rate was ${score.runRate}.`,
    ];
    const out = await chat([
      { role: 'system', content: `Return a JSON array of three distinct highlights selected verbatim from ${JSON.stringify(choices)}` },
      { role: 'user', content: 'Summarize this innings.' },
    ], { maxTokens: 200 });
    const highlights = JSON.parse(out.replace(/```json|```/g, '').trim());
    if (!Array.isArray(highlights) || highlights.length !== 3 || new Set(highlights).size !== 3 ||
        !highlights.every((line) => choices.includes(line))) {
      return { highlights: deterministic, provider: 'mock' };
    }
    return { highlights, provider: 'openai-compatible' };
  } catch {
    return { highlights: deterministic, provider: 'mock' };
  }
}

module.exports = { commentary, moderate, answerQuestion, summarizeInnings };
