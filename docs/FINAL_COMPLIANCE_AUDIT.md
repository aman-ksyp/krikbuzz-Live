# FINAL_COMPLIANCE_AUDIT

**Audit date:** 2026-12-26
**Repository:** `aman-ksyp/krikbuzz-Live`, branch `main`, HEAD `8994870` (chore: align Node runtime requirement and project docs)
**Scope:** read-only verification against the original assignment (`docs/PROJECT_CONTEXT.md`, `docs/source-notes.md`). No application code, tests, dependencies, database or existing docs were changed. This file is the only addition.
**Test evidence re-run during audit:**
- `npm run test:unit` → **52 / 52 pass** (0 fail, ~6.5 s)
- `npm test` (contract + WS) → **17 / 17 pass** (0 fail, ~192 s; three 60 s rate-limit recovery windows)

---

## 1. Mandatory requirements

| ID | Requirement | Verdict | Evidence |
|---|---|---|---|
| M1 | Auth + roles, `fan` & `admin` enforced server-side | **PASS** | `src/routes/auth.js` (`/signup` always role `fan`, `/login`, `/me`), `src/auth.js` (`hashPassword` scrypt+salt, `issueToken`/`verifyToken` HMAC-SHA256, `requireAuth`, `requireAdmin`, `optionalAuth`). Tests: unit `auth: …` (4), seed admin tests, contract `auth: signup returns token + user; login works; role cannot be escalated`, `simulate: admin only…` (fan 403). |
| M2 | Live feed: every delivery stored with `seq`; scoreboard runs/wickets/legal-ball overs/run rate | **PASS** | `src/store.js` `appendBallAtomic` (`seq = max(MAX(balls.seq), matches.last_seq) + 1` inside `BEGIN IMMEDIATE`), `src/scoring.js` `deriveScoreboard` (overs from legal balls only, run rate), `src/services/matchService.js` `appendBall`, `GET /api/matches/:id/balls`. Tests: unit `scoring: deriveScoreboard counts legal balls only for overs`, `hotfix: appendBallAtomic …` (4), contract `balls: GET … ?since=<seq> returns only balls after seq ascending`, `simulate: … increasing seq`. |
| M3 | WS fan-out to every fan ≤ 1 s; reconnect with `last seq` replays missed balls in order before live | **PASS** | `src/realtime.js` `createHub` (`send`, `publish`, room per match; replay of `seq > since` ascending **before** `room.add(ws)`; `replay_truncated` marker; `REPLAY_LIMIT` 500 via `config.replayLimit`); client reconnect `/ws?matchId=…&since=lastSeq` in `public/app.js` `connectWs` + dedupe by `state.seen`. Tests: contract `websocket: replay since, then live ball within 1s, increasing seq`; `websocket: 50 clients all receive a live ball within 1 second` (passes, ~595 ms). |
| M4 | Predictions: runs bucket for next over, locked at over start, one per fan per over, 10/3/0, live leaderboard | **PASS** | `src/scoring.js` `bucketForOverTotal`, `pointsForPrediction` (10 exact / 3 adjacent / 0), `src/services/matchService.js` `predictionTarget`, `isOverOpen`, `scoreOverPredictions`; `src/routes/matches.js` `/predictions/current`, `POST /predictions` (400/409/423), `/leaderboard`; `src/store.js` `leaderboard`. Tests: unit `scoring: pointsForPrediction`, `predictions: …` (5), contract `predictions: …` (3). |
| M5 | Fan chat: per-match chat, rate limit 5 msgs / 10 s, AI moderation → 422 | **PARTIAL** | Persistence, auth, rate limit (`checkRate` in `src/routes/matches.js` using `config.chatRateLimit` 5/10 s → 429) and moderation (`ai.moderate`, 422) implemented and tested. **Gap:** chat is **not realtime** — `POST /chat` stores the message and returns it, but nothing calls `hub.publish` for chat (`hub.publish` only for `ball`, `over_end`, `innings_end`, `innings_summary`, `match_end`, `match_reset`); the client polls `GET /chat` every 15 s (`public/app.js` `setInterval(loadChat, 15000)`). `docs/API_REFERENCE.md` still lists a `{ "type": "chat" }` WS event that does not exist. Tests: contract `chat: persists, blocks abuse (422), rate limits (429)`; unit `moderation: blocks abuse, allows friendly banter`. |
| M6 | AI: one-line grounded commentary per ball; grounded "Ask the match" with refusal on unknown | **PASS** | `src/ai/facts.js` `buildFacts`, `isGrounded`; `src/ai/index.js` `createAI` (`commentary`, `answer`, grounding validation, mock fallback); `src/ai/mock.js` `commentary`, `answerQuestion`, `refusal`; `src/ai/openai.js` `commentary`, `answerQuestion` (facts-only prompt, refusal instruction, grounding check, timeout via `AbortController` + `config.aiTimeoutMs`); wired in `matchService.appendBall`. Tests: unit `grounding: numbers must come from facts`, `mock AI: answers grounded questions and refuses unknown`; contract `ask: grounded answer from stored data, refuses unknown`. |
| M7 | Product quality: responsive mobile UI, loading/empty/error states, keyboard & screen-reader basics | **PASS** (source-verified; no automated UI tests) | `public/index.html` viewport meta, landmarks (`aria-labelledby` per section), `role="status"`/`aria-live`, `role="alert"`, `sr-only` labels for chat/ask inputs, `<dialog>` auth; loading/empty/error elements (`score-loading`, `score-error`, `feed-empty`, `chat-empty`, `lb-empty`, `ask-loading`, `pred-msg`); `public/styles.css` mobile-first single column with `@media (min-width: 820px)`, `:focus-visible`, `.skip-link`, `prefers-reduced-motion`. Client reconnect/backoff and error handling in `public/app.js`. |

---

## 2. Required API contract

| Endpoint | Verdict | Actual implementation / contract | Test evidence |
|---|---|---|---|
| `GET /api/health` → `{ "status": "ok" }` | **PASS** | `src/app.js`: `res.json({ status: 'ok' })` | contract `GET /api/health -> { status: "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` → `{ token, user }` | **PASS** | `src/routes/auth.js` → `201 { token, user:{id,email,name,role} }`; role forced `fan`; `400/409/429` | contract `auth: signup returns token + user…`; `rate limit: signup …` |
| `POST /api/auth/login` `{email,password}` → `{ token, user }` | **PASS** | `src/routes/auth.js` → `200 { token, user }`; `400/401/429` | contract `auth: … login works`; `rate limit: login …` |
| Bearer token auth | **PASS** | `src/auth.js` `authenticate` reads `Authorization: Bearer` | contract auth + `simulate` tests |
| `GET /api/matches` | **PASS** | `src/routes/matches.js` → `{ matches: [ { id, title, teamA, teamB, status, currentInnings, currentOver, lastSeq, scoreboard } ] }` (superset of documented fields) | contract `matches: GET /api/matches includes demo` |
| `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }` | **PASS** (doc drift) | `src/routes/matches.js` + `store.getBallsSince` ascending, optional `limit` (default 1000, max 5000). **Doc drift:** `docs/API_REFERENCE.md` claims each ball carries `score`; actual ball objects from `rowToBall` have no `score` (score is sent in WS `ball` messages only). | contract `balls: GET /api/matches/:id/balls?since=<seq> …` |
| WS `/ws?matchId=<id>&since=<seq>`: every ball `{type:"ball", seq, ball, score}` increasing | **PASS** | `src/realtime.js` + `matchService.appendBall` `hub.publish(matchId, { type:'ball', seq, ball, score })`; matches WS events are additive (`over_end`, `innings_end`, `innings_summary`, `match_end`, `match_reset`, `replay_truncated`, `connected`, `error`, `pong`) | contract WS tests (replay/live, 50-client fan-out, `innings_summary` additive) |
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` (401 unauth, 400/409/423) | **PASS** | `src/routes/matches.js` `requireAuth`, `isValidBucket`, `store.getPrediction` → 409, `isOverOpen` → 423, `201 { prediction }` | unit + contract prediction tests |
| `GET /api/matches/:id/leaderboard` | **PASS** | `{ leaderboard: [ { userId, name, points, correct, total } ] }` sorted by `points DESC, correct DESC, name ASC` | contract prediction scoring + leaderboard assertions |
| `POST /api/matches/:id/chat` `{text}` | **PARTIAL** | `201 { message }`; `400`, `422` moderation, `429` rate limit implemented/tested. Realtime broadcast missing (see M5). | contract `chat: …` |
| `POST /api/matches/:id/ask` `{question}` → `{ answer }` | **PASS** | `optionalAuth` + `askLimit`; `ai.answer` → `{ answer, grounded }` (superset); `400/404/429` | contract `ask: grounded answer …`; `rate limit: ask …` |
| `POST /api/matches/:id/simulate` admin only | **PASS** | `requireAdmin` (401/403); demo match ticks simulator, other matches append via `matchService`; `201 { ball, score }`, `409` completed | contract `simulate: admin only; appends balls with increasing seq`; unit `seed: … admin login can simulate` |
| Additive, non-breaking | **PASS** | Extra routes (`GET /api/matches/:id`, `/predictions/current`, `GET /chat`, `GET /api/auth/me`) and WS events are additive; existing payload shapes unchanged (verified by contract tests). | contract suite |

---

## 3. WebSocket fan-out and reconnect replay

- **PASS.** `src/realtime.js` `createHub`: one room per `matchId`; `publish` serialises once and writes to every open socket (`readyState === 1`); connect with `since` replays `seq > since` in ascending order **before** the socket joins the room, then live balls follow. `replay_truncated` + `REPLAY_LIMIT` (500) guard oversized gaps; client calls `resyncAll()` on truncation.
- Evidence: contract `websocket: replay since, then live ball within 1s, increasing seq` and `websocket: 50 clients all receive a live ball within 1 second` (elapsed < 1000 ms asserted; measured ~595 ms).

## 4. Simulator interval and continuous restart

- **PASS.** `src/config.js` `simulatorIntervalMs: Math.min(toInt(env.SIMULATOR_INTERVAL_MS, 2500), 3000)` → default 2500 ms, hard-capped at 3000 ms (≤ 3 s requirement). `src/services/simulator.js` `start()` `setInterval(tick, config.simulatorIntervalMs)`; `tick()` resets a `completed` match via `matchService.resetMatch` and restarts a fresh cycle; `matchService` ends innings at 10 wickets, `MATCH_MAX_OVERS` (20) or chase target; `resetMatch` keeps `seq` monotonic; simulator outcome seed comes from persisted `getLastBall`, not cached `last_seq`.
- Evidence: unit `simulator: completes a match then restarts a fresh cycle with monotonic seq`, `innings: over limit ends innings 1 and starts innings 2`, `innings: 10 wickets ends an innings early`, `innings: chase target completes the match and blocks further balls`, `resetMatch: clears balls/predictions but preserves monotonic seq`, `hotfix: sequence continues after recreating the simulator on the same database`.

## 5. Persistent storage for the four required categories

| Category | Table | Verdict | Evidence |
|---|---|---|---|
| Users | `users` | **PASS** | `src/db.js` schema; `src/store.js` `createUser`, `getUserByEmail`, `updateUserAdmin`; SQLite file via `node:sqlite` (`config.dbPath`, `data/krikbuzz.db`, WAL) |
| Balls | `balls` (with `UNIQUE(match_id, seq)` + index) | **PASS** | `store.insertBall`, `appendBallAtomic`, `getBalls`, `getBallsSince`, `getLastBall`; commentary persisted via `setBallCommentary` |
| Predictions | `predictions` (`UNIQUE(match_id, user_id, innings, over_number)`) | **PASS** | `store.createPrediction`, `getPrediction`, `getUnscoredPredictions`, `scorePrediction`, `getLeaderboard` |
| Chat | `chat_messages` | **PASS** | `store.addChat`, `getChat`; contract test verifies persistence via `GET /chat` |

Persistence verified through the store layer in unit/contract tests and via the SQLite schema (`src/db.js`); `data/` is gitignored (runtime DB, not committed).

## 6. AI provider and fallback behavior

- **Provider selection:** `src/config.js` `aiProvider` (`AI_PROVIDER`, default `mock`); `src/ai/index.js` `provider()` returns `openai` only for `openai-compatible` / `openai`, else `mock`.
- **Commentary:** `mock.commentary` deterministic one-liner from the ball record + score; `openai.commentary` returns deterministic when no key, on HTTP error/timeout (`AbortController`, `AI_TIMEOUT_MS` 6000), or when `isGrounded` fails. Facade re-validates grounding and falls back to mock.
- **Q&A (`ask`):** `mock.answerQuestion` answers only from `buildFacts` and returns the fixed refusal otherwise; `openai.answerQuestion` uses a facts-only system prompt with the exact refusal string, grounding check and fallback; facade falls back to mock on any failure or empty answer.
- **Moderation:** `mock.moderate` blocklist regexes; `openai.moderate` JSON `{allowed, reason}` prompt with deterministic fallback; facade requires a boolean `allowed` else mock. Used by `POST /chat` → 422 when `allowed === false`.
- **Innings summary (G2):** `ai.summarizeInnings` with deterministic mock, strict facts-only OpenAI path, grounding validation, and exact provider reporting (`mock` vs `openai-compatible`); triggered fire-and-forget after `innings_end`.
- **Honest caveat:** with the default `AI_PROVIDER=mock` (and no `AI_API_KEY`) all AI paths run the deterministic provider; real-LLM behavior is implemented and unit-tested with a mocked `fetch`, but has **not** been exercised against a live external provider in this environment.
- Evidence: unit `mock AI: answers grounded questions and refuses unknown`, `grounding: numbers must come from facts`, `moderation: blocks abuse, allows friendly banter`, `g2: openai provider …` (4 tests), `g2: facade uses mock provider by default …`.

## 7. Documentation, setup, credentials and AI usage log

| Item | Verdict | Findings |
|---|---|---|
| `README.md` | **PASS** | Overview, features, Node.js **22.13.0+** requirement, quick start, admin account, env table, production checklist, test commands, project layout. |
| `docs/ARCHITECTURE.md` | **PARTIAL** | Accurately covers modules, ball data flow, innings lifecycle, reconnect replay, grounding, scaling limits, security. **Staleness:** step 2 still says `seq = lastSeq + 1` and "persists atomically" (actual: `appendBallAtomic`, `max(MAX(balls.seq), last_seq) + 1`); commentary is described as attached to the broadcast payload but is persisted after the ball insert and **not** re-published as an update; "Generate commentary asynchronously and broadcast as an update event" in scaling limits is not implemented (commentary is awaited before publishing the ball); `src/ai/index.js` row omits the innings summary. |
| Environment setup | **PASS** | `.env.example` documents `PORT`, `HOST`, `TOKEN_SECRET`, all `AI_*`, `SIMULATOR_*`, `MATCH_MAX_OVERS`, `ADMIN_*`; `README.md` env table matches `src/config.js`; `.gitignore` excludes `.env`, `data/`, `node_modules/`. |
| Test logins | **PARTIAL** | Admin dev default documented in `README.md` (`admin@krikbuzz.local` / `admin123`, production requires `ADMIN_PASSWORD`) and auto-seeded on first boot. No documented **fan** test account; fans must sign up via `/api/auth/signup` or the UI dialog. |
| AI usage log | **FAIL** | No AI usage log or prompt/response record exists in the repository (searched `README.md`, `docs/*`, `.agent/*`). Only configuration and provider behavior are documented. |
| Doc conflicts found | **FAIL** | (a) `docs/TECH_STACK.md` still says "Node.js ≥ 18"; `package.json` requires `>=22.13.0`. (b) `docs/KNOWN_ISSUES.md` #5 says G2 is pending and #8 says auth rate limiting is missing — both fixed (`49b98aa`, `c1198bc`). (c) `docs/API_REFERENCE.md` lists WS events `chat` and `prediction_scored` that are never published, and lists `score` on REST ball objects where it is absent. |

## 8. Deployment readiness and live URL

| Check | Verdict | Findings |
|---|---|---|
| Production config safety | **PASS** | `NODE_ENV=production` fails fast without a strong, non-default `TOKEN_SECRET` (`src/config.js` `resolveTokenSecret`); `ADMIN_PASSWORD` required for admin seeding; `server.js` graceful shutdown, `HOST`/`PORT` configurable. |
| Container / CI / platform config | **FAIL** | No `Dockerfile`, `docker-compose`, `Procfile`, `render.yaml`, `vercel.json`, CI workflow, or healthcheck definition anywhere in the repo (file scan). |
| Live URL configured | **FAIL** | No deployed URL, badge, demo link, or hosting reference in `README.md`, `.env.example`, or `docs/*` (only `http://localhost:3000`). `.env.example` has no `BASE_URL`/hosting variables. |
| Horizontal scaling | **FAIL (known)** | Single-process in-memory WS hub (`src/realtime.js`) and in-process simulator; SQLite single writer. Documented in `docs/ARCHITECTURE.md` (§Scaling limits) and `docs/KNOWN_ISSUES.md` #1–#2. |
| Operational hardening | **PARTIAL** | Auth and ask rate limits implemented (`src/rateLimit.js`, `login 10/60s`, `signup 5/60s`, `ask 10/60s`); no TLS/HTTPS or reverse-proxy/CORS guidance; `node:sqlite` still emits an experimental warning; no token revocation. |

---

## 9. Optional / stretch items

| Item | Status | Evidence |
|---|---|---|
| **G2 — AI innings summary (3 highlights)** | **IMPLEMENTED (delivered)** | `src/ai/facts.js` `buildFacts(store, matchId, innings)`; `src/ai/mock.js` `summarizeInnings`; `src/ai/openai.js` `summarizeInnings`; `src/ai/index.js` facade with exact provider reporting; `src/services/matchService.js` `generateInningsSummary` (async after `innings_end`, dedupe per match/innings/seq, reset-version guard); additive WS `innings_summary`; client summary card (`public/index.html`, `public/app.js`, `public/styles.css`). Tests: 11 unit (`g2: …`) + 1 contract (`websocket: innings_summary …`). Note: `docs/PROJECT_CONTEXT.md` still lists G2 as "planned, not yet implemented". |
| **G1 — Redis pub/sub scale-out** | **NOT IMPLEMENTED** | Single-process hub only (`src/realtime.js`); documented as a known gap. |
| **Admin match creation** | **NOT IMPLEMENTED** | Only the `demo` match is created on boot (`src/server.js` `ensureDemoMatch`); tests create matches directly via `store.createMatch`. |
| **PWA / offline scorecard** | **NOT IMPLEMENTED** | No `manifest.json`, service worker, or cache code in `public/`. |
| **Push notifications for wickets** | **NOT IMPLEMENTED** | No push/VAPID code or dependency. |
| **Voice "Ask the match"** | **NOT IMPLEMENTED** | No speech/audio code in `public/`. |

---

## 10. Summary

- **Mandatory:** 6 PASS (M1, M2, M3, M4, M6, M7), 1 PARTIAL (M5 — chat persisted + moderated + rate-limited, but not pushed over WebSocket; client polls every 15 s, and `docs/API_REFERENCE.md` overstates a `chat` WS event).
- **Required API contract:** all endpoints exist with matching core request/response shapes and are covered by tests; only doc drift noted above (REST ball `score` field; `chat`/`prediction_scored` WS events).
- **Optional:** G2 implemented; G1, admin match creation, PWA, push, voice not implemented (all optional/stretch).
- **Documentation accuracy gaps:** stale Node version in `TECH_STACK.md`, stale G2/rate-limit entries in `KNOWN_ISSUES.md`, stale `PROJECT_CONTEXT.md` "planned" list, stale `ARCHITECTURE.md` ball-insert/commentary description.
- **Deployment:** production secret fail-fast present, but **no deployment configuration and no live URL**; AI usage log missing; no fan test login documented.
- **Verification performed:** `npm run test:unit` 52/52, `npm test` 17/17 (re-run during this audit); all other findings are source-verified in the files cited.
