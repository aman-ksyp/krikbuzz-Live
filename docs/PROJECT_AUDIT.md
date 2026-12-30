# Krikbuzz Live — Verification Audit

**Audit date:** fresh audit of commit `c7bb992731fe2e82b8e463b6ca8ab5b2b0ccba9a` (branch `main`)
**Scope:** read-only verification. No application code was modified, no fixes applied, no commits created.

---

## 1. Tests passed and failed

| Suite | Command | Result |
|---|---|---|
| Unit tests | `npm run test:unit` | **12 / 12 passed** |
| Contract/integration tests | `npm test` | **11 / 11 passed** |
| Total | — | **23 / 23 passed, 0 failed** |

Coverage of the passing suites includes: scoring math (`0-5` / `6-10` / `11+` buckets, 10/3/0 points), auth (signup, login, token verification, role fixed to `fan`), chat moderation, AI grounding rejection, WebSocket reconnect replay ordering, 50-client fan-out under 1 s, prediction duplicate (409) / lock (423) ordering, and grounded vs. ungrounded `ask` responses.

### Manual runtime verification

| Check | Method | Result |
|---|---|---|
| Server boot | `PORT=3100 node src/server.js` | ✅ started, no unhandled errors |
| `GET /api/health` | HTTP | ✅ `{"status":"ok"}` |
| Demo simulator cadence | observed `seq` advance | ✅ advanced 2199 → 2204 in ~6 s (≈2.5 s cadence, meets "at least one ball every 3 s") |
| Signup / login / me | HTTP | ✅ 201 fan, 200, 200 |
| Unauthenticated `me` | HTTP | ✅ 401 |
| `POST /simulate` as fan | HTTP | ✅ 403 |
| WebSocket connect + replay | `ws` client, `since=2267` | ✅ replayed `[2268, 2269, 2270, 2271]` ascending, each with `score` |
| WS unknown match | `ws` client | ✅ `{"type":"error","message":"Unknown match"}` |
| Chat post + abuse rejection | HTTP | ✅ 201 / 422 |
| AI ask (score) | HTTP | ✅ grounded=true |
| AI ask (unknown fact) | HTTP | ✅ grounded=false, deterministic refusal |
| AI ask (top scorer) | HTTP | ✅ grounded=true |
| Leaderboard | HTTP | ✅ 200 (0 entries at time of test) |
| Prediction open/closed | HTTP + sampling | ⚠️ **closed most of the time — see Bug #2** |
| Admin login | HTTP | ❌ **401 — see Bug #3** |

---

## 2. Actual bugs discovered

### Bug #1 (High) — Simulator never ends an innings and never caps wickets or overs
- **Observed:** live demo match reached `2737/160` after `374.3` overs, `current_innings` stuck at `1`.
- **Why it matters:** 160 wickets and 374 overs in a T20/ODI are impossible; innings 2 never starts, so any innings-end feature can never be exercised. The demo does not look like a cricket match to a reviewer.
- **Root cause:**
  - `src/services/simulator.js` `generate(seq)` produces outcomes with no awareness of wickets fallen, overs bowled, or target.
  - `src/services/matchService.js` `appendBall()` / `nextSlot()` advance `ballInOver`/`over` indefinitely and never transition `innings`, never set `status = 'completed'`, and never check `wicket` counts.
- **Impact:** demo data integrity, credibility of the live experience.

### Bug #2 (High) — Prediction window is open only ~27 % of the time
- **Observed:** sampling `GET /api/matches/demo/predictions/current` over 20 s → `open: true` in 36 / 132 samples (27.3 %), 3 distinct open overs.
- **Why it matters:** the mandated fan feature (predict the runs in the next over) is effectively unusable — a user has ~2.5 s between the 6th legal ball and the next delivery to submit a prediction. `POST` returns `423 Locked` the rest of the time.
- **Root cause:** `matchService.isOverOpen()` returns `true` only when the over has **zero** balls, and the simulator starts the next over almost immediately. `currentOverIndex()` and the `predictions/current` route both derive `open` from "last ball closed an over", which is true only during that brief gap.
- **Impact:** core prediction feature functionally degraded in the always-live demo.

### Bug #3 (Medium) — Admin account not seeded in the live database
- **Observed:** `POST /api/auth/login` with `admin@krikbuzz.local` / `admin123` returned `401 Invalid credentials`.
- **Why it matters:** `POST /api/matches/:id/simulate` and other admin-only operations are unusable in the running app; `scripts/seed.js` was never executed against `data/krikbuzz.db`.
- **Root cause:** operational — the `data/` directory is gitignored, so the DB is created empty on first boot and the seed script is a manual step not wired into `npm start` or documented as required.

### Bug #4 (Low) — `docs/source-notes.md` is untracked on disk
- Present locally but intentionally excluded from Git per the user's instruction. Not a code bug; noted so a fresh clone does not expect the file.

---

## 3. Missing requirements from the original challenge

| Requirement | Status | Notes |
|---|---|---|
| M1–M7 core (scoreboard, ball feed, WS + replay, predictions + leaderboard, moderated chat, grounded AI, always-live simulator) | ✅ Implemented | Verified by tests and manual run |
| **G1 — Redis pub/sub scale-out** | ❌ Not implemented | Single-process in-memory hub (`src/realtime.js`); documented in `docs/ARCHITECTURE.md` scaling limits |
| **G2 — AI innings summary with 3 highlights** | ❌ Not implemented | Blocked by Bug #1 (innings never end) |
| Bonus — push notifications | ❌ Not implemented | Optional |
| Bonus — PWA / offline mode | ❌ Not implemented | Optional |
| Bonus — voice Ask | ❌ Not implemented | Optional |
| Multiple matches | ⚠️ Partial | Only the single `demo` match exists; no admin match-creation endpoint |

---

## 4. Security concerns

| # | Concern | Severity | Detail |
|---|---|---|---|
| S1 | Default `TOKEN_SECRET` | High | `src/config.js` falls back to `'krikbuzz-dev-secret-change-me'`. If deployed without `.env`, all tokens are forgeable. |
| S2 | No rate limiting on auth | Medium | `/api/auth/login` and `/api/auth/signup` accept unlimited attempts — brute-force and account-enumeration risk. |
| S3 | Regex-only chat moderation | Medium | `src/` moderation is pattern-based and trivially bypassable (leetspeak, spacing). Acceptable for mock mode, not production. |
| S4 | No TLS / HTTPS guidance | Medium | Docs and config assume `http://` and `ws://`; no reverse-proxy or secure-cookie guidance. |
| S5 | No explicit CORS policy | Low | Same-origin by default; adding a public API would need a deliberate allowlist. |
| S6 | Prediction lock check depends on wall-clock gap | Low | Tied to Bug #2; also means a client could race the lock between the last ball and closure. |
| ✅ | Secrets in repo | None found | `.env` gitignored, `.env.example` placeholders only, `data/` gitignored, no keys in history |
| ✅ | Password storage | Good | scrypt + per-user salt |
| ✅ | Role escalation | Not possible | Signup always assigns `fan` |

---

## 5. Deployment blockers

1. **`node:sqlite` is experimental.** Node 24 emits `ExperimentalWarning` and `DatabaseSync` may change or be absent on older Node versions. Requires pinning Node ≥ 22.5 (and ideally the LTS that stabilised it).
2. **SQLite single-writer.** Concurrent ball writes serialize; fine for one demo match, a bottleneck for multi-match/multi-instance.
3. **In-process simulator.** If more than one server instance runs, each will bowl the demo match independently — duplicate/conflicting balls. Blocks horizontal scaling (related to G1).
4. **Default `TOKEN_SECRET` and unseeded admin** (S1, Bug #3) — the app currently boots in an insecure, partially non-functional admin state unless manually configured.
5. **No Dockerfile / CI pipeline / healthcheck config.** `README.md` documents `npm start`, but there is no container or automation definition for a deploy target.

---

## 6. Recommended fixes ranked by priority

**P0 — blocking demo correctness**
1. **Fix the simulator (`Bug #1`).** End the innings at 10 wickets or the over limit (20 overs for T20), start innings 2, set `status='completed'` at the end, then restart a fresh match so the demo stays always-live. Update `matchService.appendBall`/`nextSlot` accordingly.
2. **Fix the prediction window (`Bug #2`).** Make the prediction target the *upcoming* over and keep it open for a real window (e.g. the whole current over for the next over, or accept predictions for the over just completed until its first ball). Align `isOverOpen()`, `currentOverIndex()` and the `predictions/current` route on one definition.

**P1 — operational safety**
3. **Seed admin automatically** on first boot, or document/hook `scripts/seed.js` into `npm start` (`Bug #3`).
4. **Fail fast on default `TOKEN_SECRET`** in production (`NODE_ENV=production`), and document it clearly (`S1`).
5. **Add basic rate limiting** to auth endpoints (`S2`).

**P2 — challenge completeness**
6. **G1 — Redis pub/sub** adapter behind the existing hub interface, for multi-instance WS fan-out.
7. **G2 — AI innings summary** with 3 highlights, emitting on innings close (depends on P0 #1).

**P3 — stretch**
8. Additional matches / admin match creation.
9. Bonus: push notifications, PWA offline, voice Ask.
10. Dockerfile + CI + healthcheck; TLS/CORS guidance (`S4`, `S5`).

---

*Nothing in this report was fixed during the audit. `docs/PROJECT_AUDIT.md` is left uncommitted for review.*
