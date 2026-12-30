# CHANGELOG

## 2026-12-30 - Device-responsive layout
- Added a two-column tablet dashboard while preserving single-column phones and multi-column desktops. Used shrinkable content tracks and wrapping momentum labels.
- Added safe-area gutters, larger touch controls and a compact scrollable account dialog for short landscape screens.
- Browser checks passed at 15 viewport sizes from 280 to 2560 CSS pixels, including 568x320 and 667x375 landscape: no page/dialog horizontal overflow, both auth modes contained in the viewport and submit controls reachable. Unit 86/86 passed. Physical devices and other browser engines remain unverified.

## 2026-12-30 - Matchday account experience
- Restyled sign-in/sign-up with a split matchday-pass layout, existing original cricket artwork, compact mobile banner and mode-specific copy.
- Preserved authentication endpoints and demo autofill; improved signup focus, password guidance and account-mode button semantics.
- Unit 86/86 passed. Browser checks at 320, 390, 768 and 1280 CSS pixels passed for both modes without horizontal dialog overflow; signup, demo login, invalid credentials and close-button focus restoration passed locally.

## 2026-12-30 - Publication preparation
- Retained project guidance and audit documents; removed obsolete staged/unstaged review dumps.
- Verified pending dashboard changes with 86 unit tests and 27 HTTP/WebSocket contract tests.

- Desktop panels fill remaining viewport height with a safe bottom margin.

- Shared responsive side margins for header and dashboard; limited hero artwork scaling.

- Full-width match hero, recent innings delivery chart, adaptive columns and interactive boundary/wicket filters.

- Redesigned match centre with sticky navigation, original cricket illustration, colour-coded delivery badges and responsive fan panels.

## 2026-12-27 - Submission documentation
- Added root architecture overview and linked it from README.

## 2026-12-27 - Demo fan
- Added shared fan seeding, sign-in autofill and scoring guidance. No scoring rule changes.

## 2026-12-27 - Optional Gemini routing
- Added independent provider cooldowns, shared timeout and Gemini-first selection for external AI.

## 2026-12-27 - AI quota
- Reuse commentary style choices only, with fresh facts per ball. Honor 429 Retry-After across provider calls.

## 2026-12-27 - Render and Neon
- Added demo link, hosted fan checks, 50-viewer delivery results and provider fallback evidence.
- Added PostgreSQL persistence, SQLite import, a Render blueprint and PostgreSQL integration tests. Render requires `DATABASE_URL`.

## Unreleased - Chunk 28
- Added regression coverage for messages from replaced sockets. No runtime changes.

## Unreleased - Chunks 22-27
- Restrict Ask, commentary and summaries to relevant stored facts. Preserve local moderation blocks.
- Stream HTTP history and replay ordered WebSocket batches before live broadcasts.
- Page client recovery, bound retained feed data, expose panel retries and announce score updates.
- Added large-gap, grounding, UI, rate-window and lifecycle checks. See [compliance](COMPLIANCE.md).

## Unreleased — Chunk 25
- Added focused SQLite close/reopen coverage for users, balls, chat and scored predictions, plus simulator cadence and reset/restart verification.

## Unreleased — Chunk 21
- Mock Q&A now checks player-stat intent before returning figures. Added five regression cases.

## Unreleased — Chunk 19
- Preserve live chat and sender echoes during history refresh. Added fan-out, room isolation, persistence and rejection checks.
- Updated runtime, realtime and optional-feature documentation; added the [AI usage log](AI_USAGE_LOG.md).

## Unreleased — Chunks 17–18B
- Retry incomplete replay recovery across socket replacements, preserving live deliveries and commentary.
- Publish scores before AI commentary; reconcile enriched commentary and missed resets on reconnect.
- Serialize simulator delivery across restarts and manual requests without holding the guard during AI waits.

## [1.0.0] - 2026-12-23
### Added
- Documentation system (`AGENTS.md`, `README.md`, `docs/*`, `.agent/*`).
- Express API with auth, matches, balls, predictions, leaderboard, chat, ask, admin simulate.
- SQLite persistence via `node:sqlite`.
- WebSocket hub `/ws` with per-match rooms and `since` replay.
- Ball simulator for always-live match `demo`.
- AI service with grounded commentary, chat moderation, and grounded Q&A; offline `mock` provider.
- Mobile-first web client with live scoreboard, ball feed, predictions, leaderboard, chat, Ask the Match.
- Unit and contract tests.

## [1.1.0] - P0 Fix #1: simulator innings lifecycle
### Added
- Innings-end conditions: 10 wickets, `MATCH_MAX_OVERS` (default 20) overs, innings-2 chase target.
- Innings transition on innings 1 end; `status='completed'` on innings 2 end.
- Demo simulator auto-restarts a fresh cycle on match completion (clears balls/predictions, keeps `seq` monotonic).
- WS events `innings_end`, `match_end`, `match_reset`; `over_end` includes `innings`.
- Per-innings scoreboard (`scoreboard(matchId, innings)`), per-innings replay score, innings-aware AI facts and client local score fallback.
- `MATCH_MAX_OVERS` env option; 5 regression tests (17 unit + 11 contract).


## [1.2.0] - P0 Fix #2: prediction window availability
### Added
- `MatchService.predictionTarget(matchId)` as the single canonical prediction target: the upcoming over, open while that over has not started.
- Over-limit edges: innings-1 target at `MATCH_MAX_OVERS` rolls to chase over 0; innings-2 or completed match returns `open:false`.
- 5 unit tests and 2 contract tests for window opening, locking, over transitions, chase transition, partial-over scoring and late-prediction rejection.

### Changed
- `isOverOpen` validates against `predictionTarget`; `currentOverIndex` is kept as a backward-compatible alias.
- `GET /api/matches/:id/predictions/current` derives `{ innings, over, open }` from `predictionTarget`; response shape unchanged (`buckets`/`myPrediction` still returned; documented `lockAt` removed from docs).
- Client refreshes prediction state on every ball (the target advances on the next over's first ball), not only at over end.

## [1.3.0] - Chunk 3: admin seed setup
### Added
- `src/seed.js`: `resolveAdminCredentials`, `seedAdmin` (create-or-update admin with existing scrypt hashing and role `admin`), `ensureAdminSeed` (first-boot create-only).
- `store.updateUserAdmin` and env config `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_AUTO_SEED` (default true); `.env.example`, README and `docs/TESTING.md` updated.
- 5 unit tests: create, promote/rotate existing fan, env/production rules, auto-seed create-only, real-server admin login + simulate.

### Changed
- `scripts/seed.js` now creates or updates the admin, reads env/argv credentials, refuses the default password in production and no longer logs the plaintext password; added `npm run seed` (`npm run simulate` kept as alias).
- `createServer()` calls `ensureAdminSeed(store, serverConfig)` after `ensureDemoMatch`.

## [1.4.0] - Chunk 4: production TOKEN_SECRET validation
### Added
- `resolveTokenSecret` in `src/config.js`: outside production keeps the existing behavior (`TOKEN_SECRET` or the dev default `krikbuzz-dev-secret-change-me`). With `NODE_ENV=production`, startup fails fast when `TOKEN_SECRET` is missing/empty, equals the dev default (even if supplied explicitly), or is shorter than 32 characters.
- 4 unit tests: production missing/default/weak/valid secrets, development compatibility, fail-fast config load for missing/default/weak, and successful production load vs development default.
- `.env.example` `TOKEN_SECRET` entry; README production checklist and env table; security note in `docs/ARCHITECTURE.md`.

### Changed
- `src/config.js` `tokenSecret` now comes from `resolveTokenSecret({ env: process.env })`. Token format, `src/auth.js`, login/signup flow and existing sessions are untouched (dev default secret is unchanged, so local tokens keep verifying).
- Exports `DEV_TOKEN_SECRET`, `MIN_TOKEN_SECRET_LENGTH`, `resolveTokenSecret` for tests.

## [1.5.0] - Chunk 5: auth & AI rate limiting
### Added
- `src/rateLimit.js`: reusable in-memory sliding-window Express middleware (`createRateLimiter({ max, windowMs, keyFn, prefix, message })`) returning `429 { error }` when exceeded. No new dependencies.
- Rate limits: `POST /api/auth/login` 10 / 60 s per IP; `POST /api/auth/signup` 5 / 60 s per IP; `POST /api/matches/:id/ask` 10 / 60 s (keyed by user ID when authenticated, IP when anonymous).
- 3 contract tests (isolated servers): limit enforcement and recovery after the window for login, signup and ask.

### Changed
- `src/config.js`: added `loginRateLimit`, `signupRateLimit`, `askRateLimit` entries; existing `chatRateLimit` now actually drives the chat limiter in `src/routes/matches.js` (values unchanged: 5 / 10 s).
- `docs/API_REFERENCE.md`: documented the new `429` responses for signup, login and ask.

## [1.6.0] - Chunk 8: G2 AI innings-end summary
### Added
- `src/ai/facts.js`: `buildFacts(store, matchId, innings)` accepts an optional innings scope; all per-innings aggregates (score, batsmen, bowlers, overs, recent balls) filter to that innings. No-argument behavior is unchanged.
- Deterministic `mock.summarizeInnings({ facts })` returning exactly 3 grounded highlight strings derived only from stored ball facts (or `null` when facts are insufficient).
- `openai.summarizeInnings({ facts })`: strict facts-only prompt requesting a JSON array of 3 highlights, `isGrounded` validation per highlight and mock fallback on missing key, timeout, error or ungrounded output.
- `ai.summarizeInnings(matchId, innings)` facade: validates exactly 3 non-empty grounded highlights, falls back to the mock provider and returns `{ highlights, provider }` (or `null`).
- Additive WS event `innings_summary` `{ type, innings, seq, score, highlights, provider }` emitted asynchronously immediately after `innings_end`, deduplicated per match/innings/seq and cleared on `resetMatch`.
- Client innings summary card (`public/index.html`, `public/app.js`, `public/styles.css`); cleared on `match_reset`.
- 11 unit tests and 1 contract test for summary scoping, grounding, exact provider reporting, fallback, duplicate prevention, stale-summary suppression after reset and WS delivery.

### Changed
- `src/services/matchService.js`: fire-and-forget summary generation after `innings_end`; never blocks `appendBall`, prediction scoring or simulator cadence; safe when `ai.summarizeInnings` is absent (existing test harnesses).
