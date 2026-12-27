# AI usage log

This is an implementation and verification record, not a transcript of production traffic.

## Configuration and fallback

[Provider selection](../src/ai/index.js) defaults to `AI_PROVIDER=mock`, which runs locally. `openai-compatible` or `openai` selects the [chat completions adapter](../src/ai/openai.js). Configure `AI_BASE_URL`, `AI_MODEL` and `AI_API_KEY` on the server. The adapter posts to `<base>/chat/completions` with temperature 0.4, reads the first message's content and defaults to a 6000 ms timeout (`AI_TIMEOUT_MS`). See the [README](../README.md) for optional token-budget and reasoning settings.

Missing credentials, timeouts, request failures and unusable output generally fall back to [deterministic logic](../src/ai/mock.js). A successful application response alone does not prove external provider use. External mode sends the relevant facts and/or submitted text to the configured service, including chat text before acceptance.

## Use cases and prompt strategy

| Feature | Inputs and instruction | Application behavior |
|---|---|---|
| Ball commentary | System context includes match, score and leading performers. The user message supplies the structured delivery. Request one short line using only those facts. | Store and broadcast deterministic commentary immediately. Validate enrichment against the original innings snapshot; publish changed text by sequence only if the cycle is still current. |
| Ask the Match | Supply match facts as JSON and the question separately. Request one or two sentences or the exact refusal below. | A trimmed canonical refusal returns `grounded: false`. Empty or numerically unsupported output falls back to rule-based answers or refusal. |
| Chat moderation | Supply the submitted text and request JSON with a boolean `allowed` and a reason. Block abuse, hate, threats and spam; allow friendly banter. | Malformed decisions use local pattern checks, not a second model. Rejection returns HTTP 422 before insertion or broadcast. |
| Innings summary (optional G2) | Supply completed-innings facts and request a JSON array of exactly three short highlights without invented players, numbers or events. | Validate count, nonempty text and numbers. Try deterministic highlights on failure; skip if insufficient. Emit asynchronously with the actual provider label; suppress stale results after reset. |

## Grounding limits

[Fact construction and validation](../src/ai/facts.js) use stored match and ball records. Numeric validation checks whether numbers occur in the facts, not whether they describe the right player or event. Number-free claims are not independently verified. The canonical refusal is “I don't have that information in this match's data.”

## Verification evidence

- [Unit tests](../tests/unit.test.js): deterministic providers, stubbed HTTP responses and deferred provider promises cover request settings (including Groq GPT-OSS), fallback, refusal flags, numeric checks, innings scope and delayed completion.
- [Contract tests](../tests/contract.test.js): local HTTP and WebSocket tests cover chat decisions and delivery, Ask responses, asynchronous summaries and delayed commentary. The delayed provider is a stub.
- **Live evidence:** the project owner previously reported a successful direct Groq GPT-OSS request and a live Ask refusal with an incorrect grounding flag. The corrected flag was verified with stubs. No live provider was contacted for this submission check; end-to-end live results for all four features and compatibility with other providers are not asserted.
