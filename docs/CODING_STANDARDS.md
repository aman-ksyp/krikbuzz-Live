# CODING_STANDARDS

## Language / style
- JavaScript (ES2022), CommonJS on server (`require`/`module.exports`), ES modules in browser (`<script type="module">`).
- 2-space indent, semicolons, single quotes, trailing commas in multiline.
- `camelCase` for variables/functions, `PascalCase` for classes, `SCREAMING_SNAKE_CASE` for constants.
- File names: `camelCase.js` on server; `kebab-case` only for docs paths if needed.

## Architecture conventions
- Routes are thin: parse/validate → call service/store → respond.
- Business logic lives in `src/services/*`; persistence in `src/store.js` only.
- Never import `db` directly from routes.
- All ball mutations go through `MatchService.appendBall` so `seq`, scoring and broadcast stay consistent.
- Emit realtime events only via the hub passed to services.

## API conventions
- JSON only; errors are `{ error: string }`.
- Validate every body field; reject unknown/oversized input with `400`.
- Role checks server-side; never trust client role fields.
- Keep contract shapes in `docs/API_REFERENCE.md` in sync.

## AI conventions
- Prompts receive structured facts only. Never pass raw user text into a commentary prompt.
- Validate LLM output numbers against the facts block; fall back to deterministic text on mismatch/error.
- Timeout every LLM call (`AI_TIMEOUT_MS`) and degrade gracefully.

## Realtime conventions
- One message shape per `type`; `type: "ball"` always has integer `seq`.
- Never emit from routes directly — use `hub.publish(matchId, message)`.

## Testing conventions
- Contract tests use real HTTP + real WebSocket against a server on a random/ephemeral port.
- Unit tests cover pure functions (scoring, totals, token, moderation, grounding validation).
- Fixture helpers in `tests/helpers.js`.

## Documentation conventions
- Reference files/symbols, don't paste code.
- Update `CHANGELOG.md` for user-visible changes; `TASKS.md` for status.
