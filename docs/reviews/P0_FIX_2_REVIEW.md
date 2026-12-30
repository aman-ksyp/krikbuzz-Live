# P0 Fix #2 — Final Pre-Commit Review

**Scope**: Prediction window availability (`docs/PROJECT_AUDIT.md` P0 #2)
**Review type**: Read-only inspection of actual repository files + current Git diff
**Review date**: 2026-12-25
**No files modified, staged, committed or pushed during this review** (this report file only).

---

## 1. Git status and diff summary

### `git status --short` (before writing this report)

```text
 M .agent/CURRENT_STATE.md
 M .agent/LAST_SESSION.md
 M .agent/NEXT_STEPS.md
 M docs/API_REFERENCE.md
 M docs/ARCHITECTURE.md
 M docs/CHANGELOG.md
 M docs/DECISIONS.md
 M docs/KNOWN_ISSUES.md
 M docs/TASKS.md
 M public/app.js
 M src/routes/matches.js
 M src/services/matchService.js
 M tests/contract.test.js
 M tests/unit.test.js
?? docs/PROJECT_AUDIT.md
?? docs/reviews/
?? docs/source-notes.md
```

### `git diff --stat`

```text
 .agent/CURRENT_STATE.md      |   6 +-
 .agent/LAST_SESSION.md       |  35 ++++-----
 .agent/NEXT_STEPS.md         |   2 +-
 docs/API_REFERENCE.md        |   3 +-
 docs/ARCHITECTURE.md         |   2 +-
 docs/CHANGELOG.md            |  12 +++
 docs/DECISIONS.md            |   9 ++-
 docs/KNOWN_ISSUES.md         |   1 +
 docs/TASKS.md                |   1 +
 public/app.js                |   9 +--
 src/routes/matches.js        |  22 +-----
 src/services/matchService.js |  50 +++++++++---
 tests/contract.test.js       | 179 +++++++++++++++++++++++++++++++++++++++++++
 tests/unit.test.js           | 149 +++++++++++++++++++++++++++
 14 files changed, 419 insertions(+), 61 deletions(-)
```

### Changed-file list (14 tracked files)

| # | File | Type | Summary |
|---|---|---|---|
| 1 | `src/services/matchService.js` | source | `predictionTarget()` added; `isOverOpen()` and `currentOverIndex()` now derive from it; export added |
| 2 | `src/routes/matches.js` | source | `GET /matches/:id/predictions/current` uses `matchService.predictionTarget()` |
| 3 | `public/app.js` | client | `addBall()` refreshes prediction state on every delivery |
| 4 | `tests/unit.test.js` | test | 5 new P0 #2 unit tests (lines 288–427) |
| 5 | `tests/contract.test.js` | test | 2 new HTTP/server-level prediction tests (lines 270–448) |
| 6 | `docs/API_REFERENCE.md` | docs | corrected `predictions/current` response shape + window semantics |
| 7 | `docs/ARCHITECTURE.md` | docs | prediction-window flow updated |
| 8 | `docs/DECISIONS.md` | docs | D-004/D-008 consequences amended; D-009 added |
| 9 | `docs/KNOWN_ISSUES.md` | docs | row 7 (window duration trade-off) |
| 10 | `docs/TASKS.md` | docs | P0 Fix #2 marked done |
| 11 | `docs/CHANGELOG.md` | docs | `[1.2.0]` entry |
| 12 | `.agent/CURRENT_STATE.md` | state | phase + test counts |
| 13 | `.agent/NEXT_STEPS.md` | state | next step updated |
| 14 | `.agent/LAST_SESSION.md` | state | session record rewritten |

**Untracked, untouched**: `docs/PROJECT_AUDIT.md`, `docs/reviews/` (this file added inside it), `docs/source-notes.md`.

**Unchanged (verified via `git diff --name-only -- src/scoring.js src/services/simulator.js src/store.js src/server.js src/config.js`)**: empty output — scoring, simulator, store, composition root and config are untouched.

---

## 2. Critical code evidence

### 2.1 `predictionTarget()` — canonical window
`src/services/matchService.js:231-252`

- Line 232–233: unknown match → `null`.
- Line 234–236: `status === 'completed'` → `{ innings: match.current_innings, over: match.current_over, open: false }`.
- Line 237–238: no balls yet → `{ innings: 1, over: 0, open: true }`.
- Line 239–243: `inningsComplete(matchId, last.innings)`:
  - innings 1 complete → `{ innings: 2, over: 0, open: true }` (chase over 0 open).
  - innings 2 complete → `{ innings: 2, over: last.over, open: false }` (nothing left to predict).
- Line 244–251: normal progression `nextOver = last.over + 1`.
  - `nextOver >= maxOvers` (over limit): innings 1 → chase over 0 open; innings 2 → `{ innings: 2, over: last.over, open: false }`.
  - otherwise `{ innings: last.innings, over: nextOver, open: true }`.

Because the function looks at the **last ball only** and not at whether the over is still in progress, the target advances on the target over's **first ball** (legal or illegal), and stays on `N+1` for the remainder of over N and the gap after over N closes. `maxOvers` is read at `src/services/matchService.js:21-23` from `config.matchMaxOvers` (fallback 20), so the over-limit branch honours `MATCH_MAX_OVERS` from the real server config.

`inningsComplete()` used at line 239 is at `src/services/matchService.js:41-47`: 10 wickets (`MAX_WICKETS`), `legalBalls >= maxOvers * 6`, or chase `runs >= targetFor(matchId)`.

### 2.2 `isOverOpen()` and `currentOverIndex()` consistency
`src/services/matchService.js:254-263`

- `isOverOpen(matchId, innings, over)` → `!!target && target.open && target.innings === innings && target.over === over`.
- `currentOverIndex(matchId)` → `return predictionTarget(matchId)` (documented backward-compatible alias).
- Both exported at `src/services/matchService.js:265-271` (`isOverOpen`, `predictionTarget`, `currentOverIndex`).
- Test evidence: `tests/unit.test.js:324-325` asserts `currentOverIndex('p1')` deep-equals `predictionTarget('p1')`; `tests/unit.test.js:296-303`, `308-309`, `315-322` assert `isOverOpen` matches the target at every step.
- No other production code calls `currentOverIndex` (search: only `matchService.js:261,271` and the unit test).

### 2.3 Route contract
`src/routes/matches.js:79-89`

```js
router.get('/matches/:id/predictions/current', auth.optionalAuth, (req, res) => {
  const match = store.getMatch(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });
  const target = matchService.predictionTarget(match.id);
  const innings = target ? target.innings : match.current_innings;
  const over = target ? target.over : match.current_over;
  const open = target ? target.open : false;
  const myPrediction = req.user ? store.getPrediction(match.id, req.user.id, innings, over) : null;
  res.json({ innings, over, open, buckets: BUCKETS, myPrediction });
});
```

Response keys unchanged: `{ innings, over, open, buckets, myPrediction }` (404 on missing match; `myPrediction` looked up for the returned target). The pre-existing docs listed `lockAt`, which the route never returned; docs were corrected to the real shape (`docs/API_REFERENCE.md:35-37`).

`POST /matches/:id/predictions` (`src/routes/matches.js:91-112`) is **unchanged**: 400 integer/bucket validation (lines 96–101), 409 duplicate per fan per over (102–103), 423 via `isOverOpen` (104–106).

### 2.4 Client refresh
`public/app.js:194-197`

```js
if (ball.legal && ball.ballInOver >= 6) loadLeaderboard();
// The open prediction target advances on the next over's first ball, so refresh
// the prediction panel on every delivery instead of only at over boundaries.
loadPredictionState();
```

`loadPredictionState()` (`public/app.js:315-319`) fetches `/predictions/current` and updates `state.pred`; `updatePredictionUI()` (`public/app.js:325-355`) disables buckets and shows "Predictions are locked — this over has started." when `!pred.open` (line 350–351) or when `pred.myPrediction` exists.

---

## 3. Requirement-by-requirement verification

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | `predictionTarget()` handles first ball, legal/illegal balls, over transitions, innings transitions | **PASS** | `src/services/matchService.js:231-252`; unit tests `tests/unit.test.js:290-326` (before ball, after first ball, balls 2–5, wide at `ballInOver:6` line 309, first ball of over 1), `328-358` (innings transition), `360-380` (all-out / completed) |
| 2 | `isOverOpen()` + `currentOverIndex` consistent | **PASS** | `src/services/matchService.js:254-263`; alias assertion `tests/unit.test.js:325`; target equality assertions throughout unit tests |
| 3 | Lock rules, 10/3/0 scoring, one-prediction-per-fan-per-over unchanged | **PASS** | `src/scoring.js` not in diff; `POST` route lines 91–112 unchanged; contract test `tests/contract.test.js:270-369` asserts 201 → 409 duplicate → 423 for started target → 423 for out-of-range → 201 for the open target; scoring assertions `tests/unit.test.js:396-427` (10 exact, 3 adjacent partial over, 0 wrong) |
| 4 | `GET /predictions/current` response contract unchanged | **PASS** | `src/routes/matches.js:88` returns `{ innings, over, open, buckets, myPrediction }`; contract tests read `.innings/.over/.open/.myPrediction` (`tests/contract.test.js:276-282`, `300-303`, etc.) |
| 5 | Client refreshes prediction state on every ball | **PASS** | `public/app.js:194-197`; leaderboard still refreshed only at legal over end |
| 6 | Partial-over, all-out, chase rollover, max-over, match-completion edges | **PASS** | Unit: `tests/unit.test.js:328-380` (maxOvers 2; chase rollover; all-out mid-over; completed match all `isOverOpen` false), `396-427` (partial over scored at innings end, `innings_end` emitted). Contract: `tests/contract.test.js:371-448` with `matchMaxOvers: 1` (max-over rollover, partial-over scoring, completed-match lockout, leaderboard points 6 / total 2) |
| 7 | P0 Fix #1 has no regression | **PASS** | All 5 P0 #1 unit tests pass (`tests/unit.test.js` innings ×3, simulator restart, resetMatch), 2 composition-root tests pass; `npm test` 13/13 includes existing prediction/WS/chat/ask tests |
| 8 | Every changed source, test and doc file inspected | **PASS** | Full `git diff` reviewed for all 14 files (section 1 list; docs diff reviewed in `docs/*` and `.agent/*`) |
| 9 | P0 Fix #1 commit `3c4c627` still in history | **PASS** | `git cat-file -t 3c4c627` → `commit`; `git merge-base --is-ancestor 3c4c627 HEAD` → exit 0; `git log --oneline`: `3c4c627 fix: complete simulator innings lifecycle and configuration`, `c7bb992 feat: initial Krikbuzz Live ...` |
| 10 | P0 #3, Redis, AI innings summary outside this fix | **PASS** | `git diff` has no changes to admin seeding, `src/realtime.js`, Redis adapters or AI innings summary; the only added mentions are documentation notes that these remain future work (`.agent/LAST_SESSION.md`, `docs/KNOWN_ISSUES.md`, `docs/TASKS.md` next-up list) |

---

## 4. Test results (fresh execution)

### `npm run test:unit`

```text
ℹ tests 24
ℹ suites 0
ℹ pass 24
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 777.6068
```

New P0 #2 tests (all pass):
- `predictions: upcoming over stays open during the over before it and locks when it starts`
- `predictions: target rolls into the chase at the end of innings 1 and closes in the last over`
- `predictions: all-out mid-over opens the chase and a completed match is fully locked`
- `predictions: unknown match and reset match targets`
- `predictions: scored for the upcoming over and for a partial over ended by all-out`

Existing P0 #1 / composition-root tests also pass (24 total = 12 pre-existing unit + 5 P0 #1 + 2 composition-root + 5 P0 #2).

### `npm test` (contract + WS)

```text
ℹ tests 13
ℹ suites 0
ℹ pass 13
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4814.7173
```

New P0 #2 tests (all pass):
- `predictions: window stays open mid-over via HTTP and rejects late predictions`
- `predictions: chase transition, partial-over scoring and completed match at server level`

Existing 11 contract/WS tests all pass (13 total).

### `git diff --check`

Exit code **0**. No whitespace/conflict errors. Only informational Git warnings about LF → CRLF normalization on Windows (`src/services/matchService.js`, `tests/unit.test.js`, `.agent/LAST_SESSION.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`, `docs/KNOWN_ISSUES.md`, `docs/TASKS.md`).

### Prior live probes (from implementation session, not re-run in this read-only review)
- Real `createServer({ startSimulator: true })`, fast cadence 200 ms: 34/41 samples open (82.9%), targets `1:1`, `2:0`, `2:1`, 4 predictions accepted, 0 locked.
- Default config, 60 ms cadence: 295 samples, 99.7% open, 1 match completion observed, targets up to over 19 (`maxOvers` 20).

---

## 5. Known risks / incomplete items

1. **Window is time-bounded by one over**: a fan gets roughly one over of real time to predict. At the default 2500 ms simulator cadence this is ~15–20 s; there is no artificial pause. Documented as `docs/KNOWN_ISSUES.md` row 7.
2. **`currentOverIndex` is now an alias with changed semantics**: it previously returned `open:false` for an in-progress over; it now returns the upcoming open target. No production caller exists, and the alias is documented; any external consumer relying on the old meaning would need updating.
3. **Live probes were not re-executed** in this read-only review (they require starting a server); unit + contract tests cover the same behaviour at service and HTTP level.
4. **`docs/CHANGELOG.md` has an extra blank line** before the `[1.2.0]` heading (cosmetic only).
5. **`.agent/LAST_SESSION.md` has no trailing newline** (cosmetic only).
6. **Not in this fix**: P0 #3 admin user seeding, G1 Redis scale-out, G2 AI innings summary, Redis/bonus features — intentionally untouched.

No functional blockers found for commit.

---

## 6. Final `git status --short` (after saving this report)

```text
 M .agent/CURRENT_STATE.md
 M .agent/LAST_SESSION.md
 M .agent/NEXT_STEPS.md
 M docs/API_REFERENCE.md
 M docs/ARCHITECTURE.md
 M docs/CHANGELOG.md
 M docs/DECISIONS.md
 M docs/KNOWN_ISSUES.md
 M docs/TASKS.md
 M public/app.js
 M src/routes/matches.js
 M src/services/matchService.js
 M tests/contract.test.js
 M tests/unit.test.js
?? docs/PROJECT_AUDIT.md
?? docs/reviews/
?? docs/source-notes.md
```

`docs/reviews/` remains untracked and now also contains `P0_FIX_2_REVIEW.md` (this report). Nothing was staged, committed or pushed. Implementation files were not modified during this review.

---

## 7. Review summary

**Verdict: PASS — ready for commit on approval.**

- P0 Fix #2 is implemented minimally and consistently: one canonical `predictionTarget()` drives the HTTP route and `isOverOpen()`, keeping lock rules, buckets, one-prediction-per-fan-per-over and 10/3/0 scoring intact.
- Edge cases (first ball, wides/illegal balls, over transition, max-over rollover into the chase, all-out mid-over, completed match, partial-over scoring, unknown/reset match) are covered by 5 unit + 2 contract tests, all passing.
- No regression in P0 Fix #1 (24/24 unit, 13/13 contract); commit `3c4c627` is an ancestor of `HEAD`.
- P0 #3, Redis and AI innings summary are outside this diff.
- Remaining risks are low and documented (one-over real-time window; `currentOverIndex` alias semantic change with no callers).
