'use strict';

const config = require('../config');
const mock = require('./mock');
const { isGrounded } = require('./facts');

/**
 * OpenAI-compatible chat completions adapter.
 * Works with OpenAI, Gemini (OpenAI compat), Groq and OpenRouter.
 * Every call is grounded: the model only paraphrases the fact sheet.
 */
async function chat(messages, { maxTokens = 80 } = {}) {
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
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || '';
  } finally {
    clearTimeout(timer);
  }
}

function factPrompt(facts) {
  return `You are a cricket commentator for "${facts.match.title}". Use ONLY the facts below. Never invent numbers or events. Reply with one short line.\nFACTS: ${JSON.stringify({
    score: facts.score,
    match: facts.match,
    topScorer: facts.topScorer,
    topWicketTaker: facts.topWicketTaker,
  })}`;
}

async function commentary({ ball, score, facts }) {
  const deterministic = mock.commentary({ ball, score });
  if (!config.aiApiKey) return deterministic;
  try {
    const text = await chat(
      [
        { role: 'system', content: factPrompt(facts || { match: { title: 'match' }, score }) },
        { role: 'user', content: `Ball event: ${JSON.stringify(ball)}` },
      ],
      { maxTokens: 60 }
    );
    if (!text) return deterministic;
    if (facts && !isGrounded(text, facts)) return deterministic;
    return text;
  } catch {
    return deterministic;
  }
}

async function moderate(text) {
  const deterministic = mock.moderate(text);
  if (!config.aiApiKey) return deterministic;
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
  if (!config.aiApiKey) return deterministic;
  try {
    const out = await chat(
      [
        {
          role: 'system',
          content: `You are "Ask the Match". Answer ONLY from the FACTS JSON. If the answer is not in the facts, reply exactly: "I don't have that information in this match's data." Never invent stats. Keep it to one or two sentences.\nFACTS: ${JSON.stringify(
            facts
          )}`,
        },
        { role: 'user', content: question },
      ],
      { maxTokens: 120 }
    );
    if (!out) return deterministic;
    if (out.trim() === mock.refusal()) return { answer: mock.refusal(), grounded: false };
    if (!isGrounded(out, facts)) return deterministic;
    return { answer: out, grounded: true };
  } catch {
    return deterministic;
  }
}

async function summarizeInnings({ facts }) {
  const deterministic = mock.summarizeInnings({ facts });
  if (!deterministic) return null;
  if (!config.aiApiKey) return { highlights: deterministic, provider: 'mock' };
  try {
    const out = await chat(
      [
        {
          role: 'system',
          content: `You write a short cricket innings summary for "${facts.match.title}". Use ONLY the FACTS JSON. Never invent numbers, players or events. Reply with a JSON array of exactly 3 short highlight strings, each grounded in the facts.\nFACTS: ${JSON.stringify(
            facts
          )}`,
        },
        { role: 'user', content: 'Summarize this innings in exactly 3 highlights.' },
      ],
      { maxTokens: 200 }
    );
    const parsed = JSON.parse(out.replace(/```json|```/g, '').trim());
    if (!Array.isArray(parsed) || parsed.length !== 3) return { highlights: deterministic, provider: 'mock' };
    const highlights = parsed.map((h) => String(h || '').trim());
    if (highlights.some((h) => !h)) return { highlights: deterministic, provider: 'mock' };
    if (!highlights.every((h) => isGrounded(h, facts))) return { highlights: deterministic, provider: 'mock' };
    return { highlights, provider: 'openai-compatible' };
  } catch {
    return { highlights: deterministic, provider: 'mock' };
  }
}

module.exports = { commentary, moderate, answerQuestion, summarizeInnings };
