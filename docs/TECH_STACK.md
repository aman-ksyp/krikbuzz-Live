# TECH_STACK

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js ≥ 22.13.0 | Required by `package.json`; built-in SQLite and optional env-file loading |
| HTTP | Express 4 | Minimal, well-known, easy contract testing |
| Realtime | `ws` (native WebSockets) | Lower overhead than Socket.IO, plain JSON frames as the contract requires |
| Storage | SQLite via Node built-in `node:sqlite` | Zero-dependency persistent storage; swappable for Postgres/Mongo behind `src/store.js` |
| Auth | `node:crypto` (scrypt + HMAC-SHA256) | No extra dependencies, secure defaults |
| AI | `mock` by default or OpenAI-compatible chat completions | External calls require explicit provider selection, credentials and a compatible model/endpoint; see [AI usage](AI_USAGE_LOG.md) |
| Client | Vanilla HTML/CSS/JS (no build step) | Fast, mobile-first, no toolchain |
| Tests | `node:test` + `node:assert` + `ws` client | Built-in runner, real HTTP + WS contract tests |

Rejected/considered: Next.js (heavier, WS needs custom server anyway), Mongo (adds external dependency), Socket.IO (extra protocol overhead not needed).

## Dependencies

- `express`
- `ws`

Everything else is Node built-ins (`node:sqlite`, `node:crypto`, `node:http`, `node:test`).
