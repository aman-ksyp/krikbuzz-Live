# CURRENT_STATE

Responsive follow-up: tablet two-column layout, shrinkable grid tracks, safe-area gutters, touch targets and short-landscape auth layout implemented locally. Browser matrix passed at 15 sizes (280-2560 CSS px), both auth modes and reachable submit controls; unit 86/86 passed. No physical-device/cross-engine verification or deployment for this change.

Auth UI refreshed locally with a responsive matchday-pass design. Unit 86/86 passed; both modes checked at 320/390/768/1280 CSS px, plus signup, demo login, error display and close-button focus restoration. No API/dependency changes. Native Escape dismissal was not confirmed by the integrated browser (keyboard check timed out); physical keyboard/device review remains pending.

2026-12-30: Pending dashboard and documentation changes prepared for commit/push at owner request. Removed two obsolete review dumps. Unit 86/86 and contract 27/27 passed; client syntax and diff whitespace checks passed. Hosted deployment not verified in this session.

Dashboard bottom spacing checked locally at five viewport sizes.

Fluid dashboard verified locally at eight widths (320-2560 px), 86 unit tests passed.

Latest local UI: momentum chart and filters checked in browser; 86 unit tests passed.

Responsive UI refresh local only. Unit tests 85/85; browser checked at 320, 390, 980 and 1280 px.

Demo deployed; owner verified incognito login and chat. Root architecture published at 52e49ca and verified on public main.

Gemini-first routing implemented, 26 targeted checks passed with stubs. Render configuration pending.

Quota safeguards verified locally (23 targeted tests). Live Groq recovery not verified.

**Phase**: Render live. 108 local tests passed. Hosted fan flow and 450/450 deliveries observed. Sub-second target unconfirmed. Summary used mock; owner reported Groq quota limit. Earlier baseline below.
**Working tree**: Chunks 21-28 verified locally. See [compliance](../docs/COMPLIANCE.md). See [AI usage](../docs/AI_USAGE_LOG.md) for provider verification limits.
**Last updated**: 2026-12-27

## Verification status
| Check | Result |
|---|---|
| `npm install` | 70 packages, 0 vulnerabilities |
| `npm run test:unit` | 80/80 pass |
| `npm test` (contract + WS) | 26/26 pass |
| WS 50-client fan-out < 1 s | Passed locally only; not a production capacity or latency guarantee. |
| WS reconnect replay (`since`) | pass |
| Live smoke (`node src/server.js`) | `/api/health` ok, simulator emitting on `demo`, static client 200 |

## Verified working
- Auth signup/login/bearer; role escalation rejected; admin-only simulate (401/403).
- Ball feed with monotonic `seq`, legal-ball overs, run rate.
- Predictions lock/duplicate/scoring (10/3/0) + leaderboard.
- Chat moderation (422), rate limit (429), persistence.
- Grounded Ask the Match with refusal on unknown; context-bound answer selection.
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
