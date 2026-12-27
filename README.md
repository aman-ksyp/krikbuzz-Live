# Krikbuzz Live

A mobile-first **real-time cricket match centre with AI**: live scoreboard, ball-by-ball feed, over predictions, live leaderboard, fan chat with AI moderation, and grounded AI commentary / "Ask the Match".

> Built for the *Krikbuzz Live* full-stack developer build challenge.

## Features

- **Auth & roles** — signup/login with bearer tokens; `fan` and `admin` roles enforced server-side (scrypt password hashing, HMAC-signed tokens).
- **Live feed** — every ball is stored with a monotonic `seq`; scoreboard (runs, wickets, overs of legal balls only, run rate) is derived from the ball log.
- **Real-time fan-out** — match-room WebSockets deliver live balls. Reconnect uses ordered replay from the last `seq` and paged HTTP history for reconciliation and missed commentary.
- **Predictions & leaderboard** — pick the runs bucket (`0-5`, `6-10`, `11+`) for the next over; one prediction per fan per over, locked at over start, scored `10 / 3 / 0`.
- **Fan chat** — accepted messages are stored then broadcast by WebSocket to the match room. The client merges the latest 50 on reconnect and deduplicates sender echoes. Limit: 5 messages / 10 s per user per match; moderation rejection: HTTP `422`.
- **AI** — immediate deterministic commentary with optional asynchronous enrichment, match Q&A and three-highlight innings summaries. See the [AI usage log](docs/AI_USAGE_LOG.md) for configuration, safeguards and verification limits.
- **Always-live demo** — a ball simulator drives match `demo` forever (a ball at least every 3 s), with a mock AI provider so it runs with zero API keys.

## Requirements

- **Node.js 22.13.0 or newer** (required for the built-in `node:sqlite` module).

## Quick start

```bash
npm install
npm start            # http://localhost:3000
```

Open http://localhost:3000 on a phone or narrow window. The `demo` match starts automatically.

### Admin account

On first boot the configured admin account is created if it does not exist yet (`ADMIN_EMAIL`, default `admin@krikbuzz.local`; `ADMIN_PASSWORD`, required in production). To change the role or rotate the password, run:

```bash
npm run seed                                        # create or update the configured admin
npm run seed -- admin@example.com new-password      # or pass credentials explicitly
```

`npm run seed` uses the existing scrypt hashing and promotes an existing account with the same email to `admin`. Local development without `ADMIN_PASSWORD` falls back to the documented default (`admin@krikbuzz.local` / `admin123`); production refuses to seed without `ADMIN_PASSWORD`. Set `ADMIN_AUTO_SEED=false` to disable first-boot creation.

### Environment

Copy `.env.example` to `.env` to override defaults. `.env` is loaded automatically by the npm scripts (`--env-file-if-exists=.env`, Node ≥22.13); if it is absent the app still starts with defaults. Key settings:

| Var | Default | Notes |
|---|---|---|
| `PORT` | `3000` | HTTP + WS port |
| `TOKEN_SECRET` | dev default | HMAC secret for auth tokens. In `NODE_ENV=production` it must be set explicitly, at least 32 characters, and must not be the dev default (`krikbuzz-dev-secret-change-me`) — startup fails otherwise |
| `AI_PROVIDER` | `mock` | `mock` (offline deterministic) or `openai-compatible` |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | OpenAI v1 / unset / `gpt-4o-mini` | Choose a compatible chat-completions endpoint and model. Groq GPT-OSS example: `https://api.groq.com/openai/v1`, model `openai/gpt-oss-120b`, and the optional settings below |
| `AI_TOKEN_FIELD` | `max_tokens` | Token-limit field sent to the provider. Use `max_completion_tokens` for Groq GPT-OSS reasoning models |
| `AI_MIN_TOKENS` | `0` | Minimum token budget floor applied to every AI feature (e.g. `256` for GPT-OSS) |
| `AI_REASONING_EFFORT` | empty | Sent as `reasoning_effort` when non-empty (e.g. `low` for GPT-OSS) |
| `AI_INCLUDE_REASONING` | unset | Sent as `include_reasoning` when true/false (e.g. `false` for GPT-OSS); omitted by default |
| `SIMULATOR_INTERVAL_MS` | `2500` | Ball cadence for match `demo` (≤ 3000) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@krikbuzz.local` / dev default | Admin seeded on first boot and by `npm run seed`; `ADMIN_PASSWORD` required in production |
| `ADMIN_AUTO_SEED` | `true` | Create the admin on boot when missing (never updates existing accounts) |

Production checklist: set `NODE_ENV=production`, a strong `TOKEN_SECRET` (≥ 32 chars, not the dev default) and `ADMIN_PASSWORD` — the server refuses to start in production without a valid `TOKEN_SECRET`.

## Tests

```bash
npm test             # contract + integration tests (real HTTP + WebSocket)
npm run test:unit    # unit, client VM, simulator and persistence tests
```

See [testing](docs/TESTING.md) and the [local compliance report](docs/COMPLIANCE.md).

## Docs

Start with [AGENTS.md](AGENTS.md), then [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md) and [.agent/CURRENT_STATE.md](.agent/CURRENT_STATE.md).

## Project layout

```
src/        server, realtime hub, services, routes, AI
public/     mobile-first web client (vanilla, no build step)
tests/      contract + unit tests
docs/       architecture, API, DB, standards, decisions, tasks
.agent/     session state, file index, module status
```
