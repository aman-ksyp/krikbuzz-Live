# API_REFERENCE

Base URL: `http://localhost:3000`. JSON in/out. Auth via `Authorization: Bearer <token>`.

## Health

`GET /api/health` → `200 { "status": "ok" }`

## Auth

### `POST /api/auth/signup`
Body `{ email, password, name }` (optional `role` is ignored — always `fan`).
→ `201 { token, user: { id, email, name, role } }`
Errors: `400` validation, `409` email exists, `429` rate limited (5 / 60 s per IP).

### `POST /api/auth/login`
Body `{ email, password }` → `200 { token, user }`. Errors: `401`, `429` rate limited (10 / 60 s per IP).

### `GET /api/auth/me` (auth)
→ `200 { user }`.

## Matches

### `GET /api/matches`
→ `200 { matches: [ { id, title, teamA, teamB, status, scoreboard } ] }`

### `GET /api/matches/:id`
→ `200 { match, scoreboard }`

### `GET /api/matches/:id/balls?since=<seq>&limit=<n>`
Returns balls with `seq > since`, ascending. Default `since=0`, `limit=1000` (maximum 5000). The limit trims the newest end, so the first ball of a nonempty `since=0` response always marks the current cycle's start.
→ `200 { balls: [...] }`
Each ball: `{ seq, innings, over, ballInOver, batsman, bowler, runs, extras, extraType, wicket, wicketType, legal, commentary, createdAt }`. The score travels separately in WebSocket ball events.

### `GET /api/matches/:id/predictions/current` (auth, optional)
→ `200 { innings, over, open, buckets, myPrediction }`
`innings`/`over` identify the **upcoming** over (the prediction target). `open` is true while that over has not started — it stays true for the whole over before it and flips to false once the target over's first ball is bowled or the match is completed. `buckets` is `["0-5","6-10","11+"]`.

### `POST /api/matches/:id/predictions` (auth)
Body `{ innings, over, bucket }`, bucket ∈ `0-5 | 6-10 | 11+`.
→ `201 { prediction }`
Errors: `400` invalid, `409` already predicted, `423` locked (over already started/closed).

### `GET /api/matches/:id/leaderboard`
→ `200 { leaderboard: [ { userId, name, points, correct } ] }` sorted by points desc.

### `POST /api/matches/:id/chat` (auth)
Body `{ text }`.
→ `201 { message: { id, userId, userName, text, createdAt } }`
Errors: `400` empty/too long, `422` blocked by AI moderation, `429` rate limited (5 / 10 s per user per match).

### `GET /api/matches/:id/chat?limit=50`
→ `200 { messages: [...] }` most recent, ascending.

### `POST /api/matches/:id/ask` (auth optional)
Body `{ question }` → `200 { answer, grounded: true|false }`.
Errors: `400` empty/too long, `429` rate limited (10 / 60 s; keyed by user ID when authenticated, IP when anonymous).

### `POST /api/matches/:id/simulate` (admin)
Triggers the next simulated ball (or `{ count: n }`).
→ `201 { ball, score }`. Errors: `401`, `403`.

## WebSocket

`ws://localhost:3000/ws?matchId=<id>&since=<seq>`

Server → client messages (JSON, one per frame):

- Replayed missed balls: `{ "type": "ball", "seq": 12, "ball": {...}, "score": {...} }` in order.
- Live balls: same shape. `score` is the scoreboard for the ball's own innings. Initial commentary is deterministic; delivery does not wait for AI. Simulation HTTP responses still await final commentary.
- Commentary enrichment: `{ "type": "commentary_update", "seq": 12, "commentary": "Rohit finds the boundary." }`. Optional, sent only when the stored text changes. Replace only the matching ball's commentary; never advance the replay cursor or change the score. Updates can complete out of order and are not replayed separately. On reconnect, refresh commentary for already received balls from `GET /api/matches/:id/balls?since=0&limit=5000` without overwriting newer live updates.
- Other events: `{ "type": "chat", "message": {...} }`, `{ "type": "prediction_scored", ... }`, `{ "type": "over_end", "innings": n, "over": n, "total": n, "scored": n }`, `{ "type": "innings_end", "innings": 1|2, "score": {...}, "nextInnings": 2|null, "target": n|null }`, `{ "type": "innings_summary", "innings": 1|2, "seq": n, "score": {...}, "highlights": ["...","...","..."], "provider": "mock"|"openai-compatible" }` (additive; emitted asynchronously after `innings_end` when the completed innings has stored ball data — exactly 3 grounded highlights, skipped if facts are insufficient; not replayed), `{ "type": "match_end", "innings": 2, "score": {...} }`, `{ "type": "match_reset", "seq": n }` (demo cycle restarted; ball log cleared, `seq` continues), `{ "type": "replay_truncated", "from": n }`.
- Error: `{ "type": "error", "message": "..." }`.

Client → server: optional `{ "type": "ping" }` → `{ "type": "pong" }`.

Guarantees:
- Ball `seq` strictly increases per match. Commentary updates reference the original delivery.
- Replay precedes `connected` and live delivery. `replay_truncated` signals that the client needs HTTP history to fill gaps. The client retries pending full recovery on each reconnect until a valid, nonempty merge yields continuous history, even if the next replay is not truncated.
- On reconnect, discard cached balls older than the first `since=0` history ball, clear obsolete summaries and refresh predictions and leaderboard. Merge current-cycle deliveries by sequence, retaining live updates. Neither an empty response nor replay truncation alone proves a reset.

## Error format

`{ "error": "message" }` with appropriate HTTP status.
