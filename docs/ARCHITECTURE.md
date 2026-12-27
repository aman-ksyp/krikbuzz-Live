# ARCHITECTURE

## Overview

```
┌──────────────┐   HTTP (REST)   ┌────────────────────────────┐
│  Web client  │◀───────────────▶│  Express API               │
│  (public/)   │                 │  auth · matches · chat     │
│              │   WebSocket     │  ask · predictions         │
│              │◀───────────────▶│  WS hub (/ws)              │
└──────────────┘                 └───────────┬────────────────┘
                                             │
                        ┌────────────────────┼─────────────────────┐
                        ▼                    ▼                     ▼
                 Ball simulator        MatchService           SQLite store
                 (match "demo")        (scoring, seq)         (users, matches,
                        │                    │                 balls, predictions,
                        └── emitBall ────────┘                 chat, commentary)
                                             │
                                   AI service (mock | openai-compatible)
```

## Design choices

- The browser uses native WebSockets and a build-free client. The `ws` server keeps the wire format simple and controls replay order; the application handles rooms and reconnects.
- Built-in SQLite keeps local setup self-contained and makes each delivery transactional. Synchronous writes limit throughput under contention.
- Stateless signed tokens avoid a session store. There is no per-token revocation; rotating the signing secret invalidates all outstanding tokens.
- The first delivery of the target over locks predictions, even on a wide or no-ball. Settlement waits for the over to close so all extras count, including in a shortened final over.

## Modules

| Module | Path | Responsibility |
|---|---|---|
| Server bootstrap | `src/server.js` | env, DB init, HTTP server, WS hub wiring, simulator start, graceful shutdown |
| App/router | `src/app.js` | Express app, JSON body, API routes, static client, error handler |
| DB | `src/db.js` | SQLite (Node built-in `node:sqlite`), schema, prepared helpers |
| Store | `src/store.js` | Data access: users, matches, balls, predictions, chat, commentary |
| Auth | `src/auth.js` | scrypt hashing, HMAC tokens, middleware (`requireAuth`, `requireAdmin`) |
| Realtime hub | `src/realtime.js` | WS upgrade on `/ws`, room per match, replay, broadcast |
| Match service | `src/services/matchService.js` | Appends balls, assigns `seq`, derives scoreboard, predicts over locks, publishes events |
| Simulator | `src/services/simulator.js` | Drives always-live match `demo` |
| AI | `src/ai/index.js` | Provider selection, commentary, moderation, grounded Q&A and innings summaries |
| Routes | `src/routes/*.js` | auth, matches |
| Client | `public/index.html`, `app.js`, `styles.css` | Mobile-first SPA (no build) |

## Data flow — a ball is bowled

1. Simulator or `POST /api/matches/:id/simulate` creates a delivery.
2. `store.appendBallAtomic` assigns `max(MAX(balls.seq), matches.last_seq) + 1` per match inside `BEGIN IMMEDIATE`. The insert, completion check and progress update share a transaction. The service derives the delivery's innings score and stores deterministic commentary.
3. Prediction window: the canonical target is the **upcoming** over (MatchService.predictionTarget). It is open for the whole over before it and locks when the target over's first ball is bowled. When the ball ends an over → predictions for that over are scored; the next over is already the open target.
4. The hub publishes `{ type: "ball", seq, ball, score }` with fallback commentary, followed by any innings/match end events. External commentary never gates delivery.
5. Enrichment uses an innings snapshot. Changed, validated text is stored and published as `commentary_update` for the original sequence; reset versions suppress obsolete results. The client updates text only.
6. Simulator ticks serialize delivery, not provider waits. REST simulation awaits final commentary outside the guard.

## Innings lifecycle

- An innings ends when the batting side loses 10 wickets, reaches `MATCH_MAX_OVERS` (default 20) overs, or (innings 2) reaches the target (innings 1 runs + 1).
- Innings 1 end moves the match to innings 2 (`current_innings=2, current_over=0`); innings 2 end sets `status='completed'`.
- A partial final over is scored before the ball event. Both innings emit `innings_end`; the first includes the target and the second is followed by `match_end`. Optional G2 emits `innings_summary` asynchronously with three validated highlights when available.
- The `demo` simulator restarts a completed match as a fresh cycle: `store.resetMatch` clears `balls` and `predictions`, resets match progress, and **keeps `last_seq`** so `seq` stays strictly increasing across cycles; `match_reset` with the current `seq` tells clients to clear local state.
- Scoreboards and replay `score` payloads are computed per innings (only balls with that innings).

## Reconnect replay

- Every ball has a global monotonic integer `seq` per match.
- Client tracks the highest `seq` it has processed.
- On reconnect it opens `/ws?matchId=<id>&since=<lastSeq>` (or calls `GET /api/matches/:id/balls?since=<lastSeq>`).
- The hub registers the socket and captures an upper sequence before yielding. It reconstructs the innings score from prefix aggregates, flushes ascending batches of 500, sends `connected`, then drains queued broadcasts. Slow subscribers must reconnect if buffered events exceed 1 MiB. Reset supersedes deleted history.
- The client deduplicates balls by sequence. It reconciles commentary and missed resets from ascending HTTP history (pages of 5000 from the last sequence), retaining live updates and the most recent 200 balls in memory. The feed renders 60. Incomplete full recovery retries on subsequent reconnects.

## Fan chat

Authenticated posts pass validation, moderation and per-user/per-match limits before insertion. The route publishes `{ type: "chat", message }` after the write to every open socket in that match, including the sender's socket. The sender also receives the REST response. The browser deduplicates by message ID and merges the latest 50 messages at boot and socket open with deliveries received during the request. Chat has no periodic polling or ball-cursor replay.

## Grounding

`src/ai/facts.js` derives facts from stored match data. The mock parser binds complete requests to current innings records. The external adapter accepts only precomputed lines for the selected question, delivery or innings. Numeric validation alone is not a semantic check. Unsupported questions use the canonical refusal with `grounded: false`. See [AI usage and limitations](AI_USAGE_LOG.md).

## Scaling limits (what breaks first at 100k fans)

1. **Single-process WS hub** — memory and CPU grow with connections. Multi-instance Redis pub/sub (optional G1) is not implemented. The local 50-client test does not establish production capacity.
2. **SQLite writer** — single writer serialises ball inserts/chat writes. Fix: Postgres with per-match partition + pooled writes.
3. **Per-ball fan-out amplification** — one ball → N messages. Fix: Redis pub/sub per match, sticky/shared subscriptions, binary frames, and broadcast batching.
4. **AI latency/cost** — synchronous generation per ball would throttle the feed. Mitigation: commentary is generated asynchronously and broadcast as an update event; provider is pluggable and swappable for a cheaper/batched model.
5. **Replay storms after a network blip** — many reconnects reading the ball log at once. Fix: consider shared recent-ball caches and stagger reconnects behind a WebSocket-aware load balancer.

## Security notes

- Passwords hashed with `scrypt` + per-user salt; never returned.
- Tokens: HMAC-SHA256 signed (`userId.exp.signature`), bearer header. In production `TOKEN_SECRET` is required: at least 32 characters and not the dev default, otherwise startup fails (`src/config.js`).
- Role checks are server-side (`requireAdmin` on `/simulate`).
- Chat is rate-limited per user per match and moderated before storage/broadcast.
- Input validation on all bodies; JSON body size capped.
