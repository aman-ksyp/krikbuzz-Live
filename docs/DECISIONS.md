# DECISIONS (ADR log)

Format: **D-### Title** — context → decision → consequences.

## D-001 SQLite via built-in `node:sqlite`
- **Context**: Need persistent storage without external services; Node 24 ships `node:sqlite` (stable enough for a single-node app).
- **Decision**: Use `DatabaseSync` from `node:sqlite`; isolate all access in `src/store.js`.
- **Consequences**: Zero deps, synchronous writes (fine at demo scale); swapping to Postgres later only touches `store.js`.

## D-002 `ws` over Socket.IO
- **Context**: Contract requires raw JSON frames with `type` and `seq` on `/ws`.
- **Decision**: Use `ws` with manual rooms and replay.
- **Consequences**: Full control over replay ordering; no automatic reconnect/rooms (implemented in client + `src/realtime.js`).

## D-003 HMAC-signed stateless tokens
- **Context**: Need bearer auth without a session store.
- **Decision**: `base64url(payload).signature` signed with HMAC-SHA256; payload `{ sub, exp }`.
- **Consequences**: No server-side revocation; acceptable for scope. Set `TOKEN_SECRET` in prod.

## D-004 Predictions scored at over close
- **Context**: M4 — lock at over start, score after the over.
- **Decision**: When the 6th legal ball of an over is appended, compute over total and score all unscored predictions for that over (`10` exact bucket, `3` adjacent bucket, else `0`); open next over.
- **Consequences**: A prediction for the current over is only accepted while the over has not started (i.e. before its first ball).

## D-005 AI provider adapter with deterministic mock
- **Context**: Grading may run offline; real LLM optional.
- **Decision**: `AI_PROVIDER=mock` default. `openai-compatible` supports Gemini/Groq/OpenRouter/OpenAI via chat-completions endpoint.
- **Consequences**: All AI features work without keys; real provider is a config change.

## D-006 Grounding via fact sheets + numeric validation
- **Context**: Prevent invented stats.
- **Decision**: Server computes facts; LLM only paraphrases; any number in output absent from facts → fallback to deterministic answer; unanswerable → refusal.
- **Consequences**: Slightly robotic wording in edge cases; strong guarantee.

## D-007 No build step for the client
- **Decision**: Vanilla HTML/CSS/JS served statically from `public/`.
- **Consequences**: Fast iteration, smaller footprint; no framework features.

## D-008 Innings lifecycle + demo reset
- **Context**: Simulator never ended innings (audit P0 #1); match stayed stuck in innings 1 forever.
- **Decision**: `MatchService` ends an innings at 10 wickets, `MATCH_MAX_OVERS` (default 20) overs, or when the innings-2 chase reaches its target. Innings 1 end moves to innings 2; innings 2 end sets `status='completed'`. The simulator resets the completed `demo` match into a fresh cycle, which clears `balls`/`predictions` but preserves `last_seq` so `seq` stays monotonic and `since` replay stays valid. New WS events: `innings_end`, `match_end`, `match_reset`; `over_end` carries `innings`.
- **Consequences**: `.env` option `MATCH_MAX_OVERS`; prediction-window logic untouched (P0 #2 open).
