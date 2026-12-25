# LAST_SESSION

## Session: P0 Fix #2 - prediction window availability
**Date**: current session

### Completed work
- Root cause confirmed: `isOverOpen` accepted an over only before its first ball, and `GET /predictions/current` only reported an open over in the gap after the previous over closed, while the simulator bowls every 2.5 s → ~27% availability.
- Added `MatchService.predictionTarget(matchId)` as the single canonical target: the upcoming over, `{ innings, over, open }`, open for the whole over before it and locked on the target over's first ball (legal or illegal). Over-limit edges: innings-1 target at `MATCH_MAX_OVERS` rolls to chase over 0; innings-2 target at `maxOvers`, a completed or unknown match returns `open:false`.
- `isOverOpen` now validates against `predictionTarget`; `currentOverIndex` kept as a backward-compatible alias; exported `predictionTarget`.
- `GET /api/matches/:id/predictions/current` derives `{ innings, over, open }` from `predictionTarget`; response shape otherwise unchanged (`buckets`, `myPrediction`). `POST /predictions` and its 400/409/423 rules unchanged.
- Client `public/app.js` refreshes prediction state on every ball (target advances on the next over's first ball), leaderboard still refreshes at over end.
- Added 5 unit tests + 2 contract tests (window open/lock, over transitions, chase transition at over limit / all-out, partial-over scoring, late-prediction rejection).
- Verified: `npm run test:unit` 24/24 pass; `npm test` 13/13 pass; live `createServer()` probes: fast cadence 82.9% open, 60 ms cadence 295 samples 99.7% open with 1 match completion; `git diff --check` clean (only LF/CRLF warnings).

### Files touched
- `src/services/matchService.js`, `src/routes/matches.js`, `public/app.js`
- `tests/unit.test.js`, `tests/contract.test.js`
- `docs/API_REFERENCE.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (D-004, D-008, new D-009), `docs/KNOWN_ISSUES.md`, `docs/TASKS.md`, `docs/CHANGELOG.md`
- `.agent/CURRENT_STATE.md`, `.agent/NEXT_STEPS.md`, `.agent/LAST_SESSION.md`

### Pending / blockers
- P0 Fix #2 changes are uncommitted (no stage/commit/push per instructions).
- Untracked files left untouched: `docs/PROJECT_AUDIT.md`, `docs/reviews/`, `docs/source-notes.md`.
- Remaining audit items: P0 #3 admin user flow; G1 Redis, G2 AI innings summary.

### Exact next step
Wait for review/approval of P0 Fix #2, then stage only the 5 modified files + updated docs and commit as `fix: prediction window availability`.