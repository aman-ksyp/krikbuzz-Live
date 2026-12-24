# CHANGELOG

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
