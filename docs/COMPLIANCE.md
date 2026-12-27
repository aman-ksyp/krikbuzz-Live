# Krikbuzz Live — verification, 2026-12-27

**Application baseline:** `6916b91`. PASS denotes local evidence, not production certification. M3 (deployed latency) and M6 (live AI) remain PARTIAL.

## [Render demo](https://krikbuzz-live-l1gl.onrender.com) smoke check

- Homepage, health, current prediction window, leaderboard and chat history returned HTTP 200. The owner confirmed access on mobile and in incognito mode.
- Two WebSocket clients both received sequences 284, 285 and 286. A new connection with `since=284` replayed 285 and 286 before `connected`. This is not a 50-client latency measurement.
- Ask returned a grounded current score and refused an unrelated weather question. These responses do not establish whether Groq or the deterministic fallback answered.
- Follow-up: one demo fan signed up (201), logged in (200), and retrieved the same identity (200). One prediction (201) settled for 3 points on the leaderboard. One friendly chat message (201) appeared in HTTP history and on the socket. Hosted restart persistence was not tested.
- 50 passive WebSocket clients on one machine received all nine sequences 551–559 (450/450 client-sequence pairs). First-to-last receipt spread per ball was 15–211 ms, not end-to-end latency. Health remained OK. A separate single-client sample (624–628) compared receipt with persisted `createdAt`: 924, 933, 989, 1066 and 916 ms. Clocks were not synchronized; one observed value exceeded 1 s, so the target is unconfirmed.
- The observed first-innings summary reported `mock`. The owner reported Groq rate limiting or exhausted quota. No live Groq success is claimed.

## Verification ledger

- After the hosted check, 23 targeted AI, summary and WebSocket tests passed locally, including new regressions for fresh facts across cached style choices and fallback/recovery after HTTP 429. This does not verify live provider availability.

- Pre-deployment local run on Node 24.19.0: **108 passed** — 81 unit (`npm run test:unit`), 26 contract (`npm test`) and one isolated PostgreSQL integration test (`npm run test:postgres`). Production-mode health returned `ok` against temporary local PostgreSQL. See [testing instructions](TESTING.md).
- Earlier working tree based on `20754d3`: 80 unit and 26 contract passes, plus nine syntax checks. These are historical results, not additional tests to count.
- References below identify starting lines in [U: unit](../tests/unit.test.js) and [C: contract](../tests/contract.test.js). U1995 covers stale messages from a replaced WebSocket.

## Mandatory requirements

| Requirement | Status | Implementation | Evidence and remaining action |
|---|---|---|---|
| M1 signup, login, bearer, roles | PASS locally | `src/auth.js`, `src/routes/auth.js`, `src/routes/matches.js`, `src/config.js`, `src/seed.js` | U76,84,100,572,659,691,704; C31,75,772,805. Password verification, token checks, production configuration, server-assigned fan role, admin-only simulation and auth limits. Functional checks, not an independent security assessment. |
| M2 persistent feed and scoreboard | PASS locally | `src/db.js`, `src/store.js`, `src/scoring.js`, `src/services/matchService.js`, `src/services/simulator.js`, `src/server.js` | U47,216,234,245,262,292,716,734,756,777,1855,1897; C65,75,102. Temporary file close/reopen preserved user, six ordered deliveries, scored prediction and chat. Legal overs, extras, wickets, run rate, rollback, chase, all-out, over limit and monotonic reset tested. Controlled timer through a complete demo cycle at configured interval (default 2500 ms); local browser saw real automatic ticks. Not a continuous uptime guarantee. |
| M3 fan-out and reconnect | PARTIAL | `src/realtime.js`, `src/store.js`, `src/routes/matches.js`, `public/app.js` | C133,154,171,203,230,258,306; U1393,1432,1471,1509,1526,1928,1981. All 50 loopback sockets received one live ball under one second. HTTP returned 5,097 ordered rows after cursor 10; WS replayed 1,218 rows after 312 before queued live 1531. Tested isolation, duplicates, reset, fresh hub, client paging and commentary races. Repeat sustained measurements on the live link after deployment. |
| M4 predictions and leaderboard | PASS locally | `src/routes/matches.js`, `src/services/matchService.js`, `src/scoring.js`, `src/store.js`, `public/app.js` | U18,27,311,349,381,417; C339,418,519. Upcoming over, first-delivery lock, duplicate rejection, 10/3/0 scoring, partial overs, chase and leaderboard. Browser confirmed pick saved. |
| M5 room chat, limits, moderation | PASS locally | `src/routes/matches.js`, `src/ai/index.js`, `src/ai/mock.js`, `src/ai/openai.js`, `public/app.js` | U107,1369,1773,1855; C597,632,666,716. Persist before room broadcast, sender deduplication, rejection 422, sixth accepted-attempt blocked at 9,999 ms and allowed at 10,000 ms under controlled clock. External moderation quality not verified. |
| M6 commentary and Ask | PARTIAL | `src/ai/facts.js`, `src/ai/mock.js`, `src/ai/openai.js`, `src/ai/index.js`, `src/services/matchService.js`, `src/routes/matches.js` | U125,888,1196,1222,1243,1263,1278,1594,1627,1651,1682,1773,1897; C730,831,859. Delivery and score published before delayed provider, enrichment matched by sequence even when completion order differs, supported matches and canonical refusals. Wrong names, wrong numbers already in facts and number-free inventions rejected. Only local mock and stubbed provider exercised. Verify approved live configuration separately. |
| M7 mobile, states and accessibility basics | PASS locally | `public/index.html`, `public/app.js`, `public/styles.css` | U1369,1393,1432,1471,1526,1928,1954 and browser checks below. Physical handset and assistive-technology review remain manual. |

## Required contract

Local HTTP and WebSocket tests used ephemeral servers and isolated SQLite. See [API reference](API_REFERENCE.md) for full payload schemas. Here `M` means `/api/matches/:id`.

| Method and route | Verified behavior | Tests |
|---|---|---|
| GET `/api/health` | 200, exactly `{"status":"ok"}` | C25 |
| POST `/api/auth/signup`, `/api/auth/login` | email/password and signup name; 201/200 token and public user; bearer authentication, invalid login 401 | C31 |
| GET `/api/matches`, `M/balls?since=<seq>` | 200 matches including `demo`; ascending exclusive balls array, optional explicit limit | C65,102,133 |
| WS `/ws?matchId=<id>&since=<seq>` | ordered `ball` events with integer `seq`, ball and innings score, then `connected` and live broadcasts | C171,203,230,258,306 |
| POST `M/predictions`, GET `M/leaderboard` | bearer; innings, over, bucket → 201 prediction, 409 duplicate, 423 locked; leaderboard points | C339,418,519 |
| POST `M/chat` | bearer and text → 201 message, 400 invalid, 401 anonymous, 422 blocked, 429 limited | C597,632,666,716 |
| POST `M/ask` | question → 200 answer and grounded flag; 400 empty; 429 rate limit | C730,831 |
| POST `M/simulate` | 401 anonymous, 403 fan, 201 admin ball and score | C75 |

Malformed JSON and unknown matches: C755. External credentials were neither printed nor used. No production service or production data was tested.

## Browser evidence

Playwright used a loopback in-memory server with mock AI. At 320, 390 and 1280 CSS pixels, document widths were 310, 380 and 1270 respectively. Tab reached the skip link with solid focus outline; Tab/Enter opened auth. Signup 201, prediction 201, chat 201, top scorer 200. Closing the client socket recovered from sequence 19 to 20. No console errors, page errors or failed requests observed in that normal flow. A separate deliberately injected leaderboard 503 produced an error and retry; retry cleared it. Rohit birthplace returned the canonical refusal. These are viewport and interaction checks, not screen-reader speech testing.

## Walkthrough and limits

- Register the socket before yielding. Capture the persisted upper sequence, aggregate the prefix per innings, replay in 500-row batches, then release queued events. HTTP without `limit` streams a single JSON object; total wire bytes grow with retained history. The client pages by 5,000 and retains 200 feed balls, rendering 60. A demo reset intentionally deletes old balls and predictions, keeps the sequence and signals the boundary. This is not an archive. Slow clients must reconnect. Fresh hub and disk reopen were separate tests, not a process-crash drill.
- Complete question patterns select current-innings facts before provider use. The adapter accepts only matching lines; numeric membership alone cannot authenticate a claim. Unrecognized wording can be refused even for a legitimate question. See [AI usage](AI_USAGE_LOG.md). Provider calls use a configurable timeout and deterministic fallbacks. No claim of unrestricted natural-language correctness.
- At 100,000 fans, expect single-process socket memory, outbound bandwidth and event-loop fan-out pressure first; synchronous SQLite writes and simultaneous replays compound it. Measure queue depth and latency, distribute sockets behind a WebSocket-aware balancer, publish ordered match events through Redis, bound slow-client queues, use durable replay and scale database writes separately. Redis pub/sub alone is not durable replay. No 100k capacity claim.
- **G1:** Redis multi-instance fan-out NOT IMPLEMENTED. **G2:** local PASS, U919,935,1037,1084,1143 and C909 verify three scoped highlights and stale-result suppression; summaries are live only. **Bonus:** no credit claimed for push, offline PWA or voice.

## Manual review checklist

- [x] Sign up on the deployed API, predict an over and confirm the leaderboard after settlement.
- [ ] Disconnect during play, reconnect within the same cycle and check sequence order and duplicates against the [replay design](ARCHITECTURE.md#reconnect-replay).
- [ ] Check keyboard navigation, screen-reader output and layout on a physical handset.
- [ ] For M3, measure sustained fan-out latency on a deployed instance against the one-second target.
- [ ] For M6 and G2, verify commentary, questions, moderation and summaries with an approved live provider. Distinguish actual provider responses from deterministic fallback.
