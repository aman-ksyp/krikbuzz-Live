# TASKS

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
- [x] Tests (unit + contract) — 17 unit + 11 contract passing
- [x] Smoke test live server + simulator
- [x] P0 Fix #1: simulator innings lifecycle (10 wickets / over limit / chase target, auto-restart)
- [x] P0 Fix #2: prediction window availability (upcoming-over target open during the over before it; canonical `predictionTarget` shared by route + `isOverOpen`; client refresh per ball; 24 unit + 13 contract tests passing)
- [x] Chunk 3: admin seed create-or-update + first-boot auto-seed (`src/seed.js`, `scripts/seed.js`, `store.updateUserAdmin`, config/env, tests; committed `2e103d7`)
- [~] Chunk 4: production `TOKEN_SECRET` validation (`src/config.js` `resolveTokenSecret`, 4 unit tests, `.env.example`/README/docs; 34 unit + 13 contract passing; uncommitted, awaiting review)

## Good to have
- [ ] G1 Redis pub/sub scale-out
- [ ] G2 AI innings summary with 3 highlights

## Bonus
- [ ] Push notifications for wickets
- [ ] PWA offline scorecard
- [ ] Voice "Ask the match"

## Next up
1. Review and commit Chunk 5 (auth & AI rate limiting) after approval.
2. Add innings-end summary (G2).
3. Add Redis adapter behind an env flag (G1).
4. Add admin match-creation endpoint.
