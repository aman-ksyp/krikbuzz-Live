# AI usage log

This is an implementation and verification record, not a transcript of production traffic.

## Configuration and fallback

[Provider selection](../src/ai/index.js) defaults to `AI_PROVIDER=mock`, which runs locally. `openai-compatible` or `openai` selects the [chat completions adapter](../src/ai/openai.js). Configure `AI_BASE_URL`, `AI_MODEL` and `AI_API_KEY` on the server. The adapter posts to `<base>/chat/completions` with temperature 0.4, reads the first message's content and defaults to a 6000 ms timeout (`AI_TIMEOUT_MS`). See the [README](../README.md) for optional token-budget and reasoning settings.

Missing credentials, timeouts, request failures and unusable output generally fall back to [deterministic logic](../src/ai/mock.js). A successful application response alone does not prove external provider use. External mode sends the relevant facts and/or submitted text to the configured service, including chat text before acceptance.

## Optional Gemini primary

In external mode, setting both `GEMINI_API_KEY` and `GEMINI_MODEL` sends requests first to Google's OpenAI-compatible endpoint. On timeout, HTTP failure, network failure or empty content, the existing `AI_*` endpoint (e.g. Groq) can receive the same inputs within the shared timeout. Keys and model options are separate. Nonempty but unsupported claims still fall back locally. The public `openai-compatible` summary label does not identify which vendor answered.

Match facts, supported questions and chat text may reach both providers. Check [Google's free-tier data terms](https://ai.google.dev/gemini-api/docs/pricing) before enabling. Do not submit sensitive text. Gemini attempts fresh selection per delivery while available; at 2.5 seconds per ball this can consume about 24 requests/minute before interactive features. Predictions remain fan-only. Provider routing has been tested with stubs, not live credentials.

## Quota handling

Each ball gets fresh grounded commentary. When Gemini is disabled or cooling down, the server remembers only the fallback provider's choice of concise vs. score-inclusive style for one hour per category (wickets, wides, no-balls, dots, fours, sixes and other runs). It never reuses player text, scores or match facts. While waiting or after unusable output, the category uses deterministic commentary for up to five minutes. This reduces calls; it does not guarantee quota availability.

HTTP 429 pauses only the affected provider across features in this process for at least one minute, doubling on consecutive limits up to one hour, or longer if Retry-After requires it. During a pause, local checks and grounded fallback remain active. The next eligible request after expiry can use the provider again; no queued retries. Restarting clears this in-memory state.

## Use cases and prompt strategy

| Feature | Inputs and instruction | Application behavior |
|---|---|---|
| Ball commentary | Select one of two lines derived from the delivery and its scoreboard. | Store and broadcast deterministic commentary immediately. Validate enrichment against the original innings snapshot; publish changed text by sequence only if the cycle is still current. |
| Ask the Match | Classify locally first. Send only supported questions and matching answer choices. | A trimmed canonical refusal returns `grounded: false`. Empty or nonmatching output falls back to rule-based answers or refusal. |
| Chat moderation | Supply the submitted text and request JSON with a boolean `allowed` and a reason. Block abuse, hate, threats and spam; allow friendly banter. | Local blocks are final. Malformed decisions fall back to local checks. Rejection returns HTTP 422 before insertion or broadcast. |
| Innings summary (optional G2) | Request a JSON array selecting three highlights from completed-innings lines. | Verify distinct lines against the supplied choices. Try deterministic highlights on failure; skip if insufficient. Emit asynchronously with the actual provider label; suppress stale results after reset. |

## Grounding limits

[Fact construction and validation](../src/ai/facts.js) use stored match and ball records. A number appearing elsewhere is not evidence for a claim. The adapter checks exact lines derived from the requested context, including number-free answers. The parser intentionally refuses unrecognized phrasing and historical context; external selection is not free-form generation. The canonical refusal is “I don't have that information in this match's data.”

## Verification evidence

- [Unit tests](../tests/unit.test.js): deterministic providers, stubbed HTTP responses and deferred provider promises cover request settings (including Groq GPT-OSS), fallback, refusal flags, numeric checks, innings scope and delayed completion.
- [Contract tests](../tests/contract.test.js): local HTTP and WebSocket tests cover chat decisions and delivery, Ask responses, asynchronous summaries and delayed commentary. The delayed provider is a stub.
- **Live evidence:** the owner previously reported a successful direct Groq GPT-OSS request. During the Render check, Ask grounded a score and refused a weather question, and friendly chat was accepted. The first-innings summary reported `mock`; the owner reported a Groq rate limit or exhausted quota. These results demonstrate app behavior, not successful external generation. These observations predate style caching and 429 backoff. The new behavior was tested with stubbed responses, not live provider quota.
