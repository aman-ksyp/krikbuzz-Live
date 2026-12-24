# LAST_SESSION

## Session: P0 Fix #1 — simulator innings lifecycle
**Date**: 2025-12-24 (session)

### Completed work
- Implemented innings-end conditions (10 wickets, `MATCH_MAX_OVERS` default 20, innings-2 chase target).
- Innings transition (`current_innings=2, current_over=0`) and `status='completed'` after innings 2.
- Simulator auto-restarts `demo` with a fresh cycle; clear balls/predictions, preserve `last_seq` for monotonic `seq`.
- New WS events `innings_end`, `match_end`, `match_reset`; `over_end` includes `innings`.
- Per-innings scoreboard/replay score, innings-aware AI facts (`battingTeam`, `target`) and mock answers, client local score + reset handler.
- Route guard for completed match on `POST /simulate`; `MATCH_MAX_OVERS` in `.env.example`.
- 5 regression tests added. `npm run test:unit` 17/17 pass; `npm test` 11/11 pass.

### Files touched
- `src/config.js`, `src/store.js`, `src/services/matchService.js`, `src/services/simulator.js`
- `src/realtime.js`, `src/ai/facts.js`, `src/ai/mock.js`, `src/routes/matches.js`
- `public/app.js`, `tests/unit.test.js`, `.env.example`
- `docs/API_REFERENCE.md`, `docs/DECISIONS.md`, `docs/KNOWN_ISSUES.md`, `docs/TASKS.md`, `docs/CHANGELOG.md`
- `.agent/CURRENT_STATE.md`, `.agent/LAST_SESSION.md`, `.agent/NEXT_STEPS.md`

### Pending / blockers
- P0 #2 prediction-window availability bug (intentionally untouched).
- G1 Redis, G2 AI innings summary.
- No git commit made for this fix (per instructions).

### Exact next step
Implement P0 #2: make the next-over prediction window reachable in the simulator (e.g. pause/stop after over end or expose open window) without changing scoring rules.
