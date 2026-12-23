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
- [x] Tests (unit + contract) — 12 unit + 11 contract passing
- [x] Smoke test live server + simulator

## Good to have
- [ ] G1 Redis pub/sub scale-out
- [ ] G2 AI innings summary with 3 highlights

## Bonus
- [ ] Push notifications for wickets
- [ ] PWA offline scorecard
- [ ] Voice "Ask the match"

## Next up
1. Add innings-end summary (G2).
2. Add Redis adapter behind an env flag (G1).
