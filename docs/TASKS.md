# TASKS

- [x] Adapt dashboard to two-column tablets, protect content grid sizing, respect safe-area gutters and improve touch/short-landscape account layouts; verify 15 viewport sizes locally.

- [x] Redesign sign-in/sign-up as a responsive cricket matchday pass; verify both modes, account creation, demo login and errors locally.

- [x] Prepare pending dashboard and project documentation changes for publication; remove obsolete review dumps and verify 86 unit / 27 contract tests.

- [x] Align dashboard lower edges and reduce bottom whitespace.

- [x] Remove fixed dashboard width caps and align header margins.

- [x] Add live momentum display and delivery filters.

- [x] Redesign responsive cricket dashboard and verify live rendering locally.

- [x] Make architecture diagram, data model and trade-offs available at repository root.

- [x] Add public demo fan sign-in and explain leaderboard timing.

- [x] Add optional Gemini primary with isolated Groq fallback and no changes to fan predictions.

- [x] Reduce external commentary calls while preserving one grounded line per delivery; test provider cooldown.

- [x] Validate Render startup with disposable local PostgreSQL and run all three suites.
- [x] Verify deployed health, two-client replay and public Q&A; add live link.
- [x] Check hosted fan workflow and delivery to 50 passive viewers.
- [ ] Confirm hosted restart persistence, sustained end-to-end latency and external AI after quota recovery.

- [x] Chunk 28: verify stale socket rejection and final submission checks.

- [x] Chunks 22-27: local grounding, replay, client recovery and [compliance evidence](COMPLIANCE.md).
- [ ] Manual review: approved live provider, deployed fan-out and assistive technology checks.

- [x] Chunk 25: verify SQLite close/reopen persistence, simulator cadence/restart, innings and prediction scoring.
- [x] Chunk 21: verify mock player-stat answers and unsupported-question refusals.

Status: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked

## Foundation
- [x] Documentation system (AGENTS, README, docs/*, .agent/*)
- [x] Project scaffold (package.json, .env.example, .gitignore)
- [x] DB layer + schema
- [x] Store layer
- [x] Auth (signup/login/me, roles)
- [x] MatchService (ball append, seq, scoring, predictions)
- [x] Simulator for `demo` match
- [x] WS hub with replay
- [x] AI service (mock + openai-compatible): commentary, moderation, grounded ask
- [x] REST routes (contract)
- [x] Web client (mobile-first)
- [x] Tests (unit + contract) — 80 unit + 26 contract passing
- [x] Chunk 19: room-scoped chat verification, reconnect history merge and submission docs including AI usage log.
- [x] Chunk 18B: retry failed full history merges on ordinary reconnects.
- [x] Chunks 17–18B: immediate delivery, delayed commentary, reconnect cycle recovery and simulator restart guard (completed and verified).
- [x] Smoke test live server + simulator
- [x] P0 Fix #1: simulator innings lifecycle (10 wickets / over limit / chase target, auto-restart) — committed `3c4c627`
- [x] P0 Fix #2: prediction window availability (upcoming-over target open during the over before it; canonical `predictionTarget` shared by route + `isOverOpen`; client refresh per ball) — committed `c76571b`
- [x] Chunk 3: admin seed create-or-update + first-boot auto-seed (`src/seed.js`, `scripts/seed.js`, `store.updateUserAdmin`, config/env, tests) — committed `2e103d7`
- [x] Chunk 4: production `TOKEN_SECRET` validation (`src/config.js` `resolveTokenSecret`, `.env.example`/README/docs) — committed `2051ceb`
- [x] Hotfix 1: atomic ball sequence recovery (`appendBallAtomic`, `MAX(balls.seq)`/`last_seq` inside `BEGIN IMMEDIATE`, completion evaluated before commit, simulator seeds from `getLastBall`) — committed `80e05c3`
- [x] Chunk 5: auth & AI rate limiting (`src/rateLimit.js` sliding window, login 10/60s, signup 5/60s, ask 10/60s user/IP, chat wired to `config.chatRateLimit`, expired bucket cleanup) — committed `c1198bc`
- [x] Chunk 8: G2 AI innings-end summary (`buildFacts` innings scope, deterministic mock + facts-only OpenAI summary with exact provider reporting, async `innings_summary` WS event, stale-summary guard on reset, client summary card) — committed `49b98aa`

## Good to have
- [ ] G1 Redis pub/sub scale-out

## Bonus
- [ ] Push notifications for wickets
- [ ] PWA offline scorecard
- [ ] Voice "Ask the match"

## Next up
1. Add Redis adapter behind an env flag (G1).
2. Add admin match-creation endpoint.
