# Krikbuzz Live

**[Open the live demo](https://krikbuzz-live-l1gl.onrender.com)** · [Health check](https://krikbuzz-live-l1gl.onrender.com/api/health) · [Verification results](docs/COMPLIANCE.md)

Watch the simulated score change without refreshing, then ask “What is the current score?” Sign up as a fan to predict the next over or join the chat. The free Render instance may take a moment to wake up.

## Overview

Krikbuzz Live is a mobile-first cricket match centre. Follow a simulated match ball by ball, predict the next over and ask questions about the current innings. The local demo runs without an external AI account.

## Features

- **Auth & roles** — signup/login with bearer tokens; `fan` and `admin` roles enforced server-side (scrypt password hashing, HMAC-signed tokens).
- **Live feed** — every ball is stored with a monotonic `seq`; scoreboard (runs, wickets, overs of legal balls only, run rate) is derived from the ball log.
- **Real-time fan-out** — match-room WebSockets deliver live balls. Reconnect uses ordered replay from the last `seq` and paged HTTP history for reconciliation and missed commentary.
- **Predictions & leaderboard** — pick the runs bucket (`0-5`, `6-10`, `11+`) for the next over; one prediction per fan per over, locked at over start, scored `10 / 3 / 0`.
- **Fan chat** — accepted messages are stored then broadcast by WebSocket to the match room. The client merges the latest 50 on reconnect and deduplicates sender echoes. Limit: 5 messages / 10 s per user per match; moderation rejection: HTTP `422`.
- **AI** — immediate deterministic commentary with optional asynchronous enrichment, match Q&A and three-highlight innings summaries. See the [AI usage log](docs/AI_USAGE_LOG.md) for configuration, safeguards and verification limits.

## Quick Start

### Prerequisites

Use Node.js **22.13.0 or newer** with npm. SQLite is built into Node; no database service or frontend build is needed.

### Installation and Startup

From a clean checkout:

```bash
npm ci
npm start
```

Open [localhost:3000](http://localhost:3000) on the server machine. Use a narrow window to check the mobile layout. On a separate phone, use the server's reachable address on a trusted network, not the phone's localhost.

### Demo Match

`npm start` automatically drives `demo` every 2.5 seconds by default. In **Sign in**, choose **Fill demo credentials** and **Continue**, or enter fan code `demo` and password `test123`. This public `test` fan is created on startup if absent. The browser maps the code to `test@krikbuzz.invalid` for normal email login. All testers share one pick per over and one rank. Sign up separately to compete. Rankings appear after the predicted over ends. After a match, the simulator clears balls, predictions and leaderboard points for the next cycle. Delivery sequence numbers continue increasing.

## Configuration

For local overrides, copy [.env.example](.env.example) to `.env`. Only `start`, `dev`, `seed` and `simulate` load this file automatically; the test scripts do not. Keep credentials out of version control.

| Setting | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP and WebSocket port |
| `DB_PATH` | `data/krikbuzz.db` | Local SQLite file when `DATABASE_URL` is unset |
| `DATABASE_URL` | unset | PostgreSQL connection string; required on Render. Set as a secret. |
| `SIMULATOR_INTERVAL_MS` | `2500` | Demo delivery interval in milliseconds (maximum 3000) |
| `MATCH_MAX_OVERS` | `20` | Overs per innings |

With `NODE_ENV=production`, startup requires an explicit `TOKEN_SECRET` of at least 32 characters that differs from the development default.

### Admin Account

First boot creates a missing admin but never updates an existing account. Set `ADMIN_AUTO_SEED=false` to disable creation.

Local development defaults to `admin@krikbuzz.local` / `admin123`. **Never use these credentials on a public deployment.** Set `ADMIN_EMAIL` and a strong, unique `ADMIN_PASSWORD` before exposing the service.

To rotate an existing admin account's password:

1. Set `ADMIN_EMAIL` to the existing admin account's email.
2. Set `ADMIN_PASSWORD` to a new, strong, unique password.
3. Run `npm run seed` to update that account's password.

This updates the existing account in place. You do not need to delete or recreate it.

In production, a missing `ADMIN_PASSWORD` skips automatic admin creation and prevents explicit seeding, not server startup. `npm run seed` writes to the configured database and can promote an existing account or rotate its password. **`npm run simulate` is an alias for seeding**, not a command to start the simulator.

### AI Provider

The default `mock` provider uses local match records. For external enrichment, set `AI_PROVIDER=openai-compatible` and configure the server-side endpoint, key and model. Review [what is sent to the provider](docs/AI_USAGE_LOG.md) before enabling it.

| Var | Default | Notes |
|---|---|---|
| `AI_TIMEOUT_MS` | `6000` | Shared timeout in milliseconds across providers |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | unset | Set both server-side in external mode to try Gemini first. Choose an available model ID in Google AI Studio. Keep the existing `AI_*` settings for Groq fallback. Leave both blank for the existing single-provider setup. |
| `AI_PROVIDER` | `mock` | `mock` (offline deterministic) or `openai-compatible` |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | OpenAI v1 / unset / `gpt-4o-mini` | Choose a compatible chat-completions endpoint and model. Groq GPT-OSS example: `https://api.groq.com/openai/v1`, model `openai/gpt-oss-120b`, and the optional settings below |
| `AI_TOKEN_FIELD` | `max_tokens` | Token-limit field sent to the provider. Use `max_completion_tokens` for Groq GPT-OSS reasoning models |
| `AI_MIN_TOKENS` | `0` | Minimum token budget floor applied to every AI feature (e.g. `256` for GPT-OSS) |
| `AI_REASONING_EFFORT` | empty | Sent as `reasoning_effort` when non-empty (e.g. `low` for GPT-OSS) |
| `AI_INCLUDE_REASONING` | unset | Sent as `include_reasoning` when true/false (e.g. `false` for GPT-OSS); omitted by default |

## Render deployment

Use one web instance, Node 24, `npm ci`, `npm start` and health path `/api/health`. Set `NODE_ENV=production`, `TOKEN_SECRET` and `DATABASE_URL` in Render. For a fresh dedicated database, startup initializes tables automatically. To retain existing SQLite data, [import before first startup](docs/DATABASE.md#importing-existing-data). The optional blueprint defaults to mock AI and no admin seed; configure these separately if needed.

## Testing

For PostgreSQL integration, set `TEST_POSTGRES_URL` to a local PostgreSQL instance with database creation privileges and run `npm run test:postgres`. It creates and removes a temporary database.

Run both suites separately. Allow about four minutes for the contract suite, which includes real rate-limit waits.

```bash
npm test             # contract + integration tests (real HTTP + WebSocket)
npm run test:unit    # unit, client VM, simulator and persistence tests
```

## Architecture and Tech Stack

Node.js and Express serve the vanilla browser client and REST API. The `ws` hub broadcasts match events and replays missed deliveries from SQLite or PostgreSQL-backed match history. Server code lives in `src/`, the browser client in `public/`, the seed CLI in `scripts/` and automated checks in `tests/`.

## Documentation

- [Assignment compliance](docs/COMPLIANCE.md) — requirement matrix, evidence and manual checks
- [API reference](docs/API_REFERENCE.md) — HTTP and WebSocket contracts
- [Architecture](ARCHITECTURE.md) — system diagram, data model and trade-offs
- [Detailed architecture](docs/ARCHITECTURE.md) — event ordering, grounding and scaling limits
- [Database](docs/DATABASE.md) — schema and retention
- [Testing](docs/TESTING.md) — isolated suites and manual walkthrough
- [AI usage log](docs/AI_USAGE_LOG.md) — prompts, fallback and provider evidence
- [Known issues](docs/KNOWN_ISSUES.md) — operational limits and mitigations

## Known Limitations

The WebSocket hub runs in one process without Redis. Local tests do not establish deployed sub-second delivery or end-to-end live provider behavior. Innings summaries are live events and are not replayed after a disconnect.
