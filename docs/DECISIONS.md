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
- **Consequences**: A prediction for an over is only accepted while that over has not started (i.e. before its first ball). The open target is the **upcoming** over, derived from one canonical `MatchService.predictionTarget()` (see D-009).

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
- **Consequences**: `.env` option `MATCH_MAX_OVERS`. A demo reset clears the leaderboard's prediction points: predictions are deleted, so prior prediction scores are cleared too. Prediction-window logic is covered separately in D-009.

## D-009 Prediction window = upcoming over, open until it starts
- **Context**: Audit P0 #2 — the next-over window was open only ~27% of the time because `isOverOpen` accepted an over only before its first ball while the route marked it open only after the previous over closed; the simulator bowls every 2.5 s.
- **Decision**: `MatchService.predictionTarget(matchId)` is the single source of truth. It returns the upcoming over as `{ innings, over, open }`: before any ball → 1:0 open; after over N's first ball → target is N+1 open; the target stays open through the rest of over N and the gap after it closes. Over-limit edge: an innings-1 target at `maxOvers` rolls to chase over 0; an innings-2 target at `maxOvers`, a completed match, or an unknown match returns `open:false`. `isOverOpen` validates against the target; `currentOverIndex` is kept as a backward-compatible alias; `GET /predictions/current` and `POST /predictions` share the target.
- **Consequences**: Fans have the whole over before the target over to predict (~99% of simulator samples). Locking still happens on the target over's first ball (legal or illegal); one-prediction-per-over and scoring 10/3/0 are unchanged; a partial final over is scored at innings end. The client refreshes prediction state on every ball.

## D-010 Admin seed: create-or-update script + first-boot create-only
- **Context**: Audit P0 #3 — a fresh DB had no admin (`data/` is gitignored, `scripts/seed.js` was manual and create-only, so admin-only simulate returned 401).
- **Decision**: Extract `src/seed.js`: `resolveAdminCredentials` (explicit arg → `ADMIN_EMAIL`/`ADMIN_PASSWORD` env → documented dev default only when `NODE_ENV !== 'production'`), `seedAdmin` (create or update using existing `hashPassword`/scrypt, always role `admin`, new method `store.updateUserAdmin`), `ensureAdminSeed` (first-boot create-only, never overwrites an existing account). `scripts/seed.js` (`npm run seed`) creates or updates; `createServer()` calls `ensureAdminSeed(store, serverConfig)`. New env: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_AUTO_SEED` (default true).
- **Consequences**: Fresh local boots have a usable admin; production requires `ADMIN_PASSWORD` (seed throws / auto-seed skips with a warning). Existing accounts are only modified by an explicit `npm run seed`. Auth routes, signup role forcing and token format are unchanged.

## D-011 Production TOKEN_SECRET validation
- **Context**: Audit S1 — `src/config.js` fell back to `krikbuzz-dev-secret-change-me`, so a production deploy without `TOKEN_SECRET` would sign tokens with a public value and allow admin-token forgery.
- **Decision**: Add `resolveTokenSecret` in `src/config.js`, used for `config.tokenSecret`. When `NODE_ENV=production` (trimmed, case-insensitive) the secret is used only if it is explicitly set, not equal to the dev default and at least 32 characters; otherwise `src/config.js` throws at load time, so `npm start` / `createServer()` fail fast. Development keeps the existing fallback and accepts any configured value. `tokenSecret` is trimmed in production only.
- **Consequences**: No silent fallback in production; no new dependency; token format, `src/auth.js`, auth flow and existing local users/sessions are unchanged. Rotating `TOKEN_SECRET` invalidates outstanding tokens (stateless HMAC tokens, see D-003). Audit S2 (auth rate limiting) is still open.

## D-013 Neon and free web hosting
- **Decision**: Use `pg` for parameterized PostgreSQL queries and transactions on one checked-out client. Keep SQLite for offline development, regression tests and read-only import. Render Free serves the existing HTTP and WS endpoints together.
- **Consequences**: One running simulator only. Cache retained match state in memory for synchronous scoring, grounded facts and replay. Publish only after durable writes. Free hosts can sleep and have usage limits.

## D-012 Lossless ball recovery
- **Decision**: Page persisted balls by sequence, not offset. Treat the WS replay limit as a batch size and stream unlimited HTTP history unless a numeric limit is requested. Keep existing JSON and ball event shapes.
- **Consequences**: Capture a finite upper sequence before yielding. Bound queued broadcasts during replay; disconnect overloaded sockets for cursor-based retry. A reset supersedes deleted history. No schema changes.
