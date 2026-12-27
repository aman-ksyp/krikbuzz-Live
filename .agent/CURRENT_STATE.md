# CURRENT_STATE

**Phase**: v1.6.0 - Chunk 8 G2 AI innings-end summary committed (`49b98aa`). P0 Fix #1 (`3c4c627`), P0 Fix #2 (`c76571b`), admin seed (`2e103d7`), production `TOKEN_SECRET` (`2051ceb`), duplicate ball sequence hotfix (`80e05c3`) and auth & AI rate limiting (`c1198bc`) are all committed and pushed.
**Working tree**: Chunks 17–18 verified, awaiting approval. Immediate ball events, asynchronous commentary, reset-aware reconnect and a shared simulator delivery guard.
**Last updated**: 2026-12-27

## Verification status
| Check | Result |
|---|---|
| `npm install` | 70 packages, 0 vulnerabilities |
| `npm run test:unit` | 72/72 pass (including Chunk 18B pending history retries) |
| `npm test` (contract + WS) | 19/19 pass |
| WS 50-client fan-out < 1 s | pass |
| WS reconnect replay (`since`) | pass |
| Live smoke (`node src/server.js`) | `/api/health` ok, simulator emitting on `demo`, static client 200 |

## Verified working
- Auth signup/login/bearer; role escalation rejected; admin-only simulate (401/403).
- Ball feed with monotonic `seq`, legal-ball overs, run rate.
- Predictions lock/duplicate/scoring (10/3/0) + leaderboard.
- Chat moderation (422), rate limit (429), persistence.
- Grounded Ask the Match with refusal on unknown; numeric grounding validation.
- Simulator drives `demo` automatically (default 2.5 s interval, <= 3 s), now completes the match and restarts a fresh cycle.
- Innings lifecycle: ends at 10 wickets, `MATCH_MAX_OVERS` (default 20), or chase target; `innings_end`/`match_end`/`match_reset` WS events.
- Admin first boot: a missing admin is created on boot; `npm run seed` creates or updates it.
- Production safety: `NODE_ENV=production` requires an explicit `TOKEN_SECRET` (≥ 32 chars, not the dev default) or config load fails fast.
- Atomic ball append: `seq = max(MAX(balls.seq), matches.last_seq) + 1` read inside `BEGIN IMMEDIATE`; completion evaluated after insert, before commit.
- Auth & AI rate limiting: in-memory sliding window — login 10/60 s per IP, signup 5/60 s per IP, ask 10/60 s (user ID or IP), chat 5/10 s; expired buckets pruned (`src/rateLimit.js`).
- AI innings-end summary: `buildFacts(store, matchId, innings)` optional scope, deterministic mock + strict facts-only OpenAI path with exact provider reporting (`openai-compatible`/`mock`), additive `innings_summary` WS event (exactly 3 grounded highlights, deduped per match/innings/seq, stale-summary guard on reset), client summary card.

## Next up
1. G1 — Redis pub/sub scale-out adapter behind an env flag.
2. Admin match-creation endpoint.

## Known gaps
See `docs/KNOWN_ISSUES.md`. No Redis scale-out yet (single process).

## Run
```bash
npm start        # http://localhost:3000  (demo match auto-starts; admin auto-seeded on first boot)
npm run seed     # create or update the admin account
npm test
```

## Run in production
```bash
NODE_ENV=production TOKEN_SECRET=<32+ char random secret> ADMIN_PASSWORD=<strong password> npm start
# fails fast if TOKEN_SECRET is missing, the dev default, or under 32 characters
```
