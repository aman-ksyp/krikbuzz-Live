'use strict';

const config = require('../config');
const mock = require('./mock');
const openai = require('./openai');
const { buildFacts, isGrounded } = require('./facts');

function provider() {
  if (config.aiProvider === 'openai-compatible' || config.aiProvider === 'openai') return openai;
  return mock;
}

/**
 * Public AI facade. Always grounded, always degrades to the deterministic provider.
 */
function createAI({ store }) {
  const impl = provider();
  const commentaryStyles = new Map();

  return {
    async moderate(text) {
      try {
        const res = await impl.moderate(text);
        if (res && typeof res.allowed === 'boolean') return res;
      } catch {
        /* fall through */
      }
      return mock.moderate(text);
    },

    async commentary(matchId, ball, score, facts = buildFacts(store, matchId, ball.innings)) {
      try {
        const text = await impl.commentary({ ball, score, facts, styles: commentaryStyles });
        if (text && isGrounded(text, facts)) return text;
      } catch {
        /* fall through */
      }
      return mock.commentary({ ball, score });
    },

    async answer(matchId, question) {
      const facts = buildFacts(store, matchId);
      if (!facts) return { answer: "I don't have that information in this match's data.", grounded: false };
      try {
        const res = await impl.answerQuestion(question, facts);
        if (res && typeof res.answer === 'string' && res.answer.trim()) return res;
      } catch {
        /* fall through */
      }
      return mock.answerQuestion(question, facts);
    },

    getFacts(matchId, innings) {
      return buildFacts(store, matchId, innings);
    },

    async summarizeInnings(matchId, innings) {
      const facts = buildFacts(store, matchId, innings);
      if (!facts || !facts.ballCount) return null;
      const valid = (list) =>
        Array.isArray(list) &&
        list.length === 3 &&
        list.every((h) => typeof h === 'string' && h.trim() && isGrounded(h, facts));
      try {
        if (impl !== mock && typeof impl.summarizeInnings === 'function') {
          const res = await impl.summarizeInnings({ facts });
          if (res && valid(res.highlights)) {
            return {
              highlights: res.highlights,
              provider: res.provider === 'openai-compatible' ? 'openai-compatible' : 'mock',
            };
          }
        }
      } catch {
        /* fall through */
      }
      const fallback = mock.summarizeInnings({ facts });
      if (!valid(fallback)) return null;
      return { highlights: fallback, provider: 'mock' };
    },
  };
}

module.exports = { createAI };
