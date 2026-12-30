# FILE_INDEX

- `public/cricket.svg` - original scoreboard artwork.

Use this to locate files without scanning the repo.

## Root
| File | Purpose |
|---|---|
| `package.json` | scripts + deps (`express`, `ws`) |
| `.env.example` | env template |
| `.gitignore` | ignores |

## Docs
| File | Purpose |
|---|---|
| `docs/COMPLIANCE.md` | local evidence, limits and manual review checklist |
| `docs/PROJECT_CONTEXT.md` | requirements + contract |
| `docs/ARCHITECTURE.md` | components, replay, grounding, scaling |
| `docs/TECH_STACK.md` | stack |
| `docs/DATABASE.md` | schema |
| `docs/API_REFERENCE.md` | HTTP + WS contract |
| `docs/AI_USAGE_LOG.md` | AI prompts, provider configuration, fallback and verification evidence |
| `docs/CODING_STANDARDS.md` | conventions |
| `docs/DECISIONS.md` | ADRs |
| `docs/TASKS.md` | task board |
| `docs/CHANGELOG.md` | history |
| `docs/KNOWN_ISSUES.md` | issues |
| `docs/TESTING.md` | test guide |

## Server (`src/`)
| File | Purpose |
|---|---|
| `src/server.js` | entrypoint: db, hub, simulator, listen |
| `src/app.js` | express app + routes + static + errors |
| `src/config.js` | env config + production `TOKEN_SECRET` validation (`resolveTokenSecret`) |
| `src/db.js` | sqlite schema |
| `src/store.js` | data access |
| `src/auth.js` | hashing, tokens, middleware |
| `src/realtime.js` | WS hub, rooms, replay |
| `src/services/matchService.js` | ball append, scoreboard, predictions |
| `src/services/simulator.js` | demo match driver |
| `src/ai/index.js` | provider selection + commentary/moderation/ask |
| `src/ai/mock.js` | deterministic offline AI |
| `src/ai/openai.js` | openai-compatible adapter |
| `src/ai/facts.js` | fact extraction + grounding validation |
| `src/routes/auth.js` | auth routes |
| `src/routes/matches.js` | match routes |

## Client (`public/`)
| File | Purpose |
|---|---|
| `public/index.html` | app shell |
| `public/styles.css` | mobile-first styles |
| `public/app.js` | state, API, WS, UI |

## Tests
| File | Purpose |
|---|---|
| `tests/helpers.js` | test server + client helpers |
| `tests/unit.test.js` | pure unit tests |
| `tests/contract.test.js` | HTTP + WS contract tests |

## Scripts
| File | Purpose |
|---|---|
| `scripts/seed.js` | create or update admin user + demo match (`npm run seed`) |
| `src/seed.js` | admin seed helpers: credentials, create-or-update, first-boot auto-seed |
