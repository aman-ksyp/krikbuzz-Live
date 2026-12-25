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
| AI | `src/ai/index.js` | Provider selection, commentary, moderation, grounded Q&A |
| Routes | `src/routes/*.js` | auth, matches |
| Client | `public/index.html`, `app.js`, `styles.css` | Mobile-first SPA (no build) |

## Data flow — a ball is bowled

1. Simulator or `POST /api/matches/:id/simulate` creates a delivery.
2. `MatchService.appendBall` computes scoring (`runs`, `extras`, `wicket`, `legal`), assigns `seq = lastSeq + 1`, persists atomically, updates innings/scoreboard.
3. Prediction window: the canonical target is the **upcoming** over (MatchService.predictionTarget). It is open for the whole over before it and locks when the target over's first ball is bowled. When the ball ends an over → predictions for that over are scored; the next over is already the open target.
4. AI commentary is generated from **only the ball record + derived score** (never raw user input), persisted and attached to the broadcast payload.
5. Hub broadcasts a single JSON message `{ type: "ball", seq, ball, score, ... }` to all sockets in room `matchId`.
6. Clients render; any missed message is caught up via `since`.

## Innings lifecycle

- An innings ends when the batting side loses 10 wickets, reaches `MATCH_MAX_OVERS` (default 20) overs, or (innings 2) reaches the target (innings 1 runs + 1).
- Innings 1 end moves the match to innings 2 (`current_innings=2, current_over=0`); innings 2 end sets `status='completed'`.
- On innings end, `MatchService` publishes `innings_end` (first innings, with `target`), and `match_end` (second innings). A partial final over is scored at the same time.
- The `demo` simulator restarts a completed match as a fresh cycle: `store.resetMatch` clears `balls` and `predictions`, resets match progress, and **keeps `last_seq`** so `seq` stays strictly increasing across cycles; `match_reset` with the current `seq` tells clients to clear local state.
- Scoreboards and replay `score` payloads are computed per innings (only balls with that innings).

## Reconnect replay

- Every ball has a global monotonic integer `seq` per match.
- Client tracks the highest `seq` it has processed.
- On reconnect it opens `/ws?matchId=<id>&since=<lastSeq>` (or calls `GET /api/matches/:id/balls?since=<lastSeq>`).
- Server loads all balls with `seq > since` from storage **in ascending order**, sends them one by one to that socket only, then registers the socket for live broadcasts.
- Deduplication: the client ignores any message with `seq <= lastSeq`, so overlap during the switch from replay to live is harmless.
- If more than `REPLAY_LIMIT` (default 500) balls are missed, the server sends the most recent window plus a `{ type: "replay_truncated", from }` marker.

## Grounding (no invented stats)

- Commentary prompt receives a **structured, server-computed fact sheet**: over/ball, batsman, bowler, runs, wicket, team score, run rate, target if any. The LLM is told: *use only these numbers*.
- Answers to "Ask the match" are computed by `src/ai/facts.js` into a **facts block** (top scorer, wickets, run rate, last N balls, over history, etc.). The LLM only paraphrases that block.
- Deterministic fallbacks (mock provider) never produce numbers not present in the facts.
- Unanswerable questions (unknown player, future outcome, stats not tracked) → explicit refusal (`"I don't have that in the match data."`).
- Outputs are validated: any number in the answer that is not in the facts block triggers a fallback to the deterministic grounded answer.

## Scaling limits (what breaks first at 100k fans)

1. **Single-process WS hub** — memory and CPU per socket; fine for ~10–20k on one node. Fix: multiple instances + Redis pub/sub adapter (G1).
2. **SQLite writer** — single writer serialises ball inserts/chat writes. Fix: Postgres with per-match partition + pooled writes.
3. **Per-ball fan-out amplification** — one ball → N messages. Fix: Redis pub/sub per match, sticky/shared subscriptions, binary frames, and broadcast batching.
4. **AI latency/cost** — synchronous generation per ball would throttle the feed. Mitigation: commentary is generated asynchronously and broadcast as an update event; provider is pluggable and swappable for a cheaper/batched model.
5. **Replay storms after a network blip** — many reconnects reading the ball log at once. Fix: cache recent balls per match in memory (used by hub), rate-limit replay.

## Security notes

- Passwords hashed with `scrypt` + per-user salt; never returned.
- Tokens: HMAC-SHA256 signed (`userId.exp.signature`), bearer header. In production `TOKEN_SECRET` is required: at least 32 characters and not the dev default, otherwise startup fails (`src/config.js`).
- Role checks are server-side (`requireAdmin` on `/simulate`).
- Chat is rate-limited per user per match and moderated before storage/broadcast.
- Input validation on all bodies; JSON body size capped.
