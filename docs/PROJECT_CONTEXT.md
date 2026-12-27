# PROJECT_CONTEXT

## Problem statement

India watches cricket on its phone. When a match is on, millions of fans open the same screen at the same second: the score must update in under a second, a fan who loses network must catch up without missing a ball, and the app should feel alive with commentary, predictions and chat.

Build **Krikbuzz Live**: a real-time match centre any fan would keep open through a match.

## Scope

### Mandatory
| ID | Requirement |
|---|---|
| M1 | Auth + roles: signup/login, `fan` & `admin` enforced server-side |
| M2 | Live feed: every delivery stored with `seq`; scoreboard runs/wickets/overs (legal balls)/run rate |
| M3 | Realtime: WS fan-out to every fan within 1 s; reconnect with `last seq` replays missed balls in order before live |
| M4 | Predictions: runs bucket for next over, locked at over start, one per fan per over, scored 10/3/0, live leaderboard |
| M5 | Fan chat: per-match realtime chat, rate limit 5 msgs / 10 s, AI moderation → HTTP 422 |
| M6 | AI: one-line grounded commentary per ball; grounded "Ask the match" with refusal on unknown |
| M7 | Product quality: responsive mobile UI, loading/empty/error states, keyboard & screen-reader basics |

### Optional features
- G1 — Redis pub/sub for multi-instance WebSocket fan-out: not implemented.
- G2 — Asynchronous innings summary with three highlights: implemented when sufficient stored facts are available.

### Bonus (planned, not yet implemented)
- Push notifications for wickets
- PWA offline scorecard
- Voice "Ask the match"

## Required API contract (must not break)

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{email,password,name}` and `POST /api/auth/login` `{email,password}` → `{ token, user }`. Bearer token auth.
- `GET /api/matches`; `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (ascending after `seq`, all retained by default; explicit limit capped at 5000)
- WebSocket `/ws?matchId=<id>&since=<seq>`: every ball is a JSON message with `type: "ball"` and increasing integer `seq`
- `POST /api/matches/:id/predictions` `{innings, over, bucket}` with bucket `0-5` | `6-10` | `11+`
- `GET /api/matches/:id/leaderboard`; `POST /api/matches/:id/chat` `{text}` → `{message}` plus a match-room `chat` event; `POST /api/matches/:id/ask` `{question}` → `{answer, grounded}`
- `POST /api/matches/:id/simulate` is admin only

## Walkthrough questions to be able to answer

- How does a reconnecting fan get missed balls? → see `docs/ARCHITECTURE.md` (§Reconnect replay)
- How do we stop AI from inventing stats? → see `docs/ARCHITECTURE.md` (§Grounding)
- What breaks first at 100,000 fans? → see `docs/ARCHITECTURE.md` (§Scaling limits)
