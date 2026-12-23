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
