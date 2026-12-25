# CURRENT_STATE

**Phase**: v1.4.0 - Chunk 4 production TOKEN_SECRET validation implemented (uncommitted, awaiting review). Chunk 3 committed (`2e103d7`); P0 Fix #1/Fix #2 committed (`3c4c627`, `c76571b`).
**Last updated**: 2026-12-23

## Verification status
| Check | Result |
|---|---|
| `npm install` | 70 packages, 0 vulnerabilities |
| `npm run test:unit` | 34/34 pass |
| `npm test` (contract + WS) | 13/13 pass |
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
