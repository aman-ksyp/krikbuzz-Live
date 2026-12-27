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
→ `200 { matches: [ { id, title, teamA, teamB, status, currentInnings, currentOver, lastSeq, scoreboard } ] }`

### `GET /api/matches/:id`
→ `200 { match, scoreboard }`

### `GET /api/matches/:id/balls?since=<seq>&limit=<n>`
Streams one JSON response containing all retained balls with `seq > since`, ascending through the request's initial high-water mark. Default `since=0`. Omit `limit` for full recovery; an explicit numeric limit still selects the earliest 1–5000 rows (clamped). A reset that deletes unread rows interrupts the response; retry from zero rather than accepting partial JSON.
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
→ `200 { leaderboard: [ { userId, name, points, correct, total } ] }` sorted by points desc.

### `POST /api/matches/:id/chat` (auth)
Body `{ text }`.
→ `201 { message: { id, matchId, userId, userName, text, createdAt } }`. Only successfully persisted messages are broadcast to the match room.
Errors: `400` empty/too long, `422` blocked by AI moderation, `429` rate limited (5 / 10 s per user per match).

### `GET /api/matches/:id/chat?limit=50`
→ `200 { messages: [...] }` most recent, ascending by ID (default 50, maximum 200). History rows contain `id, userId, userName, text, createdAt`.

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
- Commentary enrichment: `{ "type": "commentary_update", "seq": 12, "commentary": "Rohit finds the boundary." }`. Optional, sent only when the stored text changes. Replace only the matching ball's commentary; never advance the replay cursor or change the score. Updates can complete out of order and are not replayed separately. On reconnect, refresh commentary for already received balls from `GET /api/matches/:id/balls?since=0` without overwriting newer live updates.
- Connection: `{ type: "connected", matchId, connections }` after all retained balls newer than a supplied nonnegative `since` through connection time. Omit `since` for live only. A cursor at or before a previous cycle's final sequence receives `match_reset` with that boundary before replay, including when the new cycle is empty.
- Chat: `{ type: "chat", message }` carries the POST response's message to each open match socket, including the sender. Deduplicate by `message.id`. Chat is not replayed by `since`; the client merges the latest 50 messages at startup and socket open with concurrent live deliveries. No chat polling.
- Over close: `{ type: "over_end", seq, innings, over, total, scored }`. `scored` is the count of predictions scored.
- Innings: `{ type: "innings_end", seq, innings, score, nextInnings, target }`. Optional `{ type: "innings_summary", seq, innings, score, highlights, provider }` follows asynchronously with three highlights and provider `mock` or `openai-compatible`; not replayed.
- Match: `{ type: "match_end", seq, innings, score }` and `{ type: "match_reset", seq }` (demo cycle restarted; sequence continues).
- Error: `{ "type": "error", "message": "..." }`.

Client → server: optional `{ "type": "ping" }` → `{ "type": "pong" }`.

Guarantees:
- Ball `seq` strictly increases per match. Commentary updates reference the original delivery.
- Replay precedes `connected` and ordered live delivery. No `replay_truncated` is sent. A concurrent reset supersedes unread old balls; queued live events include the reset before new-cycle balls. If the pending broadcast buffer fills, reconnect from the last processed sequence.
- On reconnect, discard cached balls older than the first `since=0` history ball, clear obsolete summaries and refresh predictions and leaderboard. Merge current-cycle deliveries by sequence, retaining live updates. Neither an empty response nor replay truncation alone proves a reset.

## Error format

`{ "error": "message" }` with appropriate HTTP status.
