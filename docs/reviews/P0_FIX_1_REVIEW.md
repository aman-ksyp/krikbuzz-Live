# P0 Fix #1 — Complete Review Package

**Scope**: Simulator innings lifecycle (audit P0 #1 from `docs/PROJECT_AUDIT.md`)
**Repo**: `C:\Desktop\CODING\Krikbuzz` (remote `aman-ksyp/krikbuzz-Live`)
**State reviewed**: working tree, **uncommitted** — nothing staged, nothing committed, nothing pushed
**Generated**: from live `git status`, `git diff`, running source files and executed test/probe runs
**Constraint compliance**: no implementation change made for this report; no commit/push performed; untracked files `docs/PROJECT_AUDIT.md` and `docs/source-notes.md` were **not** modified or deleted.

---

## 1. Git status and diff stat

### 1.1 `git status --short`

```text
 M .agent/CURRENT_STATE.md
 M .agent/LAST_SESSION.md
 M .agent/NEXT_STEPS.md
 M .env.example
 M docs/API_REFERENCE.md
 M docs/ARCHITECTURE.md
 M docs/CHANGELOG.md
 M docs/DATABASE.md
 M docs/DECISIONS.md
 M docs/KNOWN_ISSUES.md
 M docs/TASKS.md
 M public/app.js
 M src/ai/facts.js
 M src/ai/mock.js
 M src/config.js
 M src/realtime.js
 M src/routes/matches.js
 M src/services/matchService.js
 M src/services/simulator.js
 M src/store.js
 M tests/unit.test.js
?? docs/PROJECT_AUDIT.md
?? docs/source-notes.md
```

### 1.2 `git diff --stat`

```text
 .agent/CURRENT_STATE.md      |   5 +-
 .agent/LAST_SESSION.md       |  54 ++++++--------
 .agent/NEXT_STEPS.md         |  11 ++-
 .env.example                 |   2 +
 docs/API_REFERENCE.md        |   4 +-
 docs/ARCHITECTURE.md         |   8 ++
 docs/CHANGELOG.md            |   9 +++
 docs/DATABASE.md             |  11 ++-
 docs/DECISIONS.md            |   5 ++
 docs/KNOWN_ISSUES.md         |   2 +-
 docs/TASKS.md                |   3 +-
 public/app.js                |  21 ++++++
 src/ai/facts.js              |  19 +++--
 src/ai/mock.js               |  11 +--
 src/config.js                |   1 +
 src/realtime.js              |   5 +-
 src/routes/matches.js        |   2 +
 src/services/matchService.js | 170 ++++++++++++++++++++++++++++++++++---------
 src/services/simulator.js    |  36 ++++++---
 src/store.js                 |  18 +++++
 tests/unit.test.js           | 125 +++++++++++++++++++++++++++++++
 21 files changed, 416 insertions(+), 106 deletions(-)
```

Git also emits LF→CRLF normalization warnings for `.agent/LAST_SESSION.md`, `.agent/NEXT_STEPS.md`, `docs/DATABASE.md`, `src/ai/mock.js`, `src/services/matchService.js`, `tests/unit.test.js` (cosmetic; repo working tree is CRLF).

---

## 2. All 21 modified files

### 2.1 Runtime / source (8)

| # | File | Nature of change |
|---|---|---|
| 1 | `src/config.js` | new `matchMaxOvers` config key |
| 2 | `src/store.js` | `resetMatch` transaction + 3 prepared statements |
| 3 | `src/services/matchService.js` | **core**: innings lifecycle, per-innings scoreboard, events, reset |
| 4 | `src/services/simulator.js` | completion detect + auto-restart, `bowlOne` extraction |
| 5 | `src/realtime.js` | per-innings replay score |
| 6 | `src/ai/facts.js` | innings-aware facts (`battingTeam`, `target`) |
| 7 | `src/ai/mock.js` | innings-aware team name in answers |
| 8 | `src/routes/matches.js` | 409 guards on completed match |

### 2.2 Client (1)

| # | File | Nature of change |
|---|---|---|
| 9 | `public/app.js` | innings-aware local score fallback; `match_reset` / `innings_end` / `match_end` handlers |

### 2.3 Test + config (2)

| # | File | Nature of change |
|---|---|---|
| 10 | `tests/unit.test.js` | 5 regression tests + harness helpers (+125 lines) |
| 11 | `.env.example` | `MATCH_MAX_OVERS=20` documented |

### 2.4 Documentation (10)

| # | File |
|---|---|
| 12 | `docs/API_REFERENCE.md` |
| 13 | `docs/ARCHITECTURE.md` |
| 14 | `docs/CHANGELOG.md` |
| 15 | `docs/DATABASE.md` |
| 16 | `docs/DECISIONS.md` (new D-008) |
| 17 | `docs/KNOWN_ISSUES.md` |
| 18 | `docs/TASKS.md` |
| 19 | `.agent/CURRENT_STATE.md` |
| 20 | `.agent/LAST_SESSION.md` |
| 21 | `.agent/NEXT_STEPS.md` |

### 2.5 Not part of the change

- `docs/PROJECT_AUDIT.md` — untracked, pre-existing, untouched.
- `docs/source-notes.md` — untracked, deliberately excluded from Git, untouched.
- `docs/reviews/P0_FIX_1_REVIEW.md` — this report (new).

---

## 3. Actual diffs (source / test / config)

> Diffs reproduced verbatim from `git diff`. Documentation-only diffs are summarised with paths + line references in §3.10 to keep this report readable; **no changed source, test or config file is skipped**.

### 3.1 `src/config.js` (line 31)

```diff
@@ -28,6 +28,7 @@ const config = {
   simulatorEnabled: toBool(process.env.SIMULATOR_ENABLED, true),
   simulatorIntervalMs: Math.min(toInt(process.env.SIMULATOR_INTERVAL_MS, 2500), 3000),
   simulatorMatchId: process.env.SIMULATOR_MATCH_ID || 'demo',
+  matchMaxOvers: toInt(process.env.MATCH_MAX_OVERS, 20),

   chatRateLimit: { max: 5, windowMs: 10 * 1000 },
   replayLimit: 500,
```

### 3.2 `src/store.js` (lines 46-50, 119-130)

```diff
@@ -43,6 +43,11 @@ function createStore(db) {
     updateMatchProgress: db.prepare(
       'UPDATE matches SET last_seq = ?, current_innings = ?, current_over = ?, status = ? WHERE id = ?'
     ),
+    resetMatchState: db.prepare(
+      "UPDATE matches SET current_innings = 1, current_over = 0, status = 'live' WHERE id = ?"
+    ),
+    deleteBalls: db.prepare('DELETE FROM balls WHERE match_id = ?'),
+    deletePredictions: db.prepare('DELETE FROM predictions WHERE match_id = ?'),
     insertBall: db.prepare(
@@ -110,6 +115,19 @@ function createStore(db) {
     updateMatchProgress(id, { lastSeq, currentInnings, currentOver, status }) {
       stmts.updateMatchProgress.run(lastSeq, currentInnings, currentOver, status, id);
     },
+    /** Clear ball log + predictions and restart the match at innings 1, keeping last_seq monotonic. */
+    resetMatch(id) {
+      db.exec('BEGIN');
+      try {
+        stmts.deleteBalls.run(id);
+        stmts.deletePredictions.run(id);
+        stmts.resetMatchState.run(id);
+        db.exec('COMMIT');
+      } catch (err) {
+        db.exec('ROLLBACK');
+        throw err;
+      }
+    },
```

Note: `last_seq` is deliberately **absent** from the `resetMatchState` UPDATE — this is what preserves seq monotonicity.

### 3.3 `src/services/matchService.js` (lines 1-63, 67-76, 96-215, 237-253)

> Line 1 of the new file contains a **UTF-8 BOM** before `'use strict';` (see §11 R1).

```diff
@@ -1,29 +1,63 @@
-'use strict';
+<BOM>'use strict';

 const { deriveScoreboard, overTotal, pointsForPrediction } = require('../scoring');
-const { TEAMS } = require('../store');
+
+const MAX_WICKETS = 10;

 /**
  * MatchService — the single place balls are appended and match state advances.
  *
  * Invariants:
- * - seq increments by exactly 1 per appended ball, per match.
+ * - seq increments by exactly 1 per appended ball, per match (never reused, even after reset).
  * - overs are counted in legal balls only; over_number is 0-based.
  * - When the 6th legal ball of an over is appended, the over is closed:
  *   predictions for that over are scored and the next over opens.
+ * - An innings ends at 10 wickets, the configured over limit, or (innings 2) when the target is reached.
+ * - After innings 1 ends the match moves to innings 2; after innings 2 ends status becomes 'completed'.
  * - Every appended ball is published on the hub as { type: "ball", seq, ball, score }.
  */
-function createMatchService({ store, hub, ai }) {
+function createMatchService({ store, hub, ai, config }) {
   const closedOvers = new Set(); // `${matchId}:${innings}:${over}`
+  const maxOvers = (config && Number.isInteger(config.matchMaxOvers) && config.matchMaxOvers > 0)
+    ? config.matchMaxOvers
+    : 20;
+  const maxLegalBalls = maxOvers * 6;
+
+  function inningsBalls(matchId, innings) {
+    return store.getBalls(matchId).filter((b) => b.innings === innings);
+  }
+
+  function scoreboard(matchId, innings) {
+    const match = store.getMatch(matchId);
+    const targetInnings = innings || (match ? match.current_innings : 1);
+    return deriveScoreboard(inningsBalls(matchId, targetInnings));
+  }
+
+  function targetFor(matchId) {
+    const first = deriveScoreboard(inningsBalls(matchId, 1));
+    return first.runs + 1;
+  }

-  function scoreboard(matchId) {
-    return deriveScoreboard(store.getBalls(matchId));
+  function inningsComplete(matchId, innings) {
+    const score = deriveScoreboard(inningsBalls(matchId, innings));
+    if (score.wickets >= MAX_WICKETS) return true;
+    if (score.legalBalls >= maxLegalBalls) return true;
+    if (innings === 2 && score.runs >= targetFor(matchId)) return true;
+    return false;
   }

-  /** Next delivery position for the match. */
+  /** Next delivery position for the match, or null when the match is completed. */
   function nextSlot(match) {
+    if (!match || match.status === 'completed') return null;
     const last = store.getLastBall(match.id);
     if (!last) return { innings: 1, over: 0, ballInOver: 1 };
+
+    // If the last ball ended its innings, move to the next innings (or finish).
+    if (inningsComplete(match.id, last.innings)) {
+      if (last.innings === 1) return { innings: 2, over: 0, ballInOver: 1 };
+      return null;
+    }
+
     if (!last.legal) {
       return { innings: last.innings, over: last.over, ballInOver: last.ballInOver };
     }
```

```diff
@@ -33,14 +67,44 @@
+  function scoreOverPredictions(matchId, innings, over, seq) {
+    const key = `${matchId}:${innings}:${over}`;
+    if (closedOvers.has(key)) return 0;
+    closedOvers.add(key);
+    const overBalls = store
+      .getBalls(matchId)
+      .filter((b) => b.innings === innings && b.over === over);
+    const total = overTotal(overBalls);
+    const pending = store.getUnscoredPredictions(matchId, innings, over);
+    let scored = 0;
+    for (const p of pending) {
+      const pts = pointsForPrediction(p.bucket, total);
+      store.scorePrediction(p.id, pts);
+      scored += 1;
+    }
+    hub.publish(matchId, {
+      type: 'over_end',
+      seq,
+      innings,
+      over,
+      total,
+      scored,
+    });
+    return scored;
+  }
+
   async function appendBall(matchId, input) {
     const match = store.getMatch(matchId);
     if (!match) throw Object.assign(new Error('Match not found'), { status: 404 });
+    if (match.status === 'completed') {
+      throw Object.assign(new Error('Match is completed'), { status: 409 });
+    }

     const hasExplicitPosition = Number.isInteger(input.innings) && Number.isInteger(input.over) && Number.isInteger(input.ballInOver);
     const slot = hasExplicitPosition
       ? { innings: input.innings, over: input.over, ballInOver: input.ballInOver }
       : nextSlot(match);
+    if (!slot) throw Object.assign(new Error('Match is completed'), { status: 409 });
```

```diff
@@ -66,16 +130,27 @@
     store.insertBall(matchId, ball);

+    // Scoreboard for the innings this ball belongs to (before any transition).
+    const score = scoreboard(matchId, ball.innings);
+
     // Advance match state.
     let currentOver = match.current_over;
     let currentInnings = match.current_innings;
     let status = match.status;

     if (legal) {
-      if (ball.ballInOver >= 6) {
-        currentOver = ball.over + 1;
+      currentOver = ball.ballInOver >= 6 ? ball.over + 1 : ball.over;
+    }
+
+    const ended = inningsComplete(matchId, ball.innings);
+    const inningsEnded = ended;
+    const matchEnded = ended && ball.innings === 2;
+    if (ended) {
+      if (ball.innings === 1) {
+        currentInnings = 2;
+        currentOver = 0;
       } else {
-        currentOver = ball.over;
+        status = 'completed';
       }
     }
```

```diff
@@ -86,7 +161,6 @@
       status,
     });

-    const score = scoreboard(matchId);
-
     // Commentary: grounded on ball + score; async provider, deterministic fallback.
     let commentary = '';
     try {
@@ -103,32 +176,47 @@
     // Over closed? Score predictions for that over.
     let scored = 0;
     if (legal && ball.ballInOver >= 6) {
-      const key = `${matchId}:${ball.innings}:${ball.over}`;
-      if (!closedOvers.has(key)) {
-        closedOvers.add(key);
-        const overBalls = store
-          .getBalls(matchId)
-          .filter((b) => b.innings === ball.innings && b.over === ball.over);
-        const total = overTotal(overBalls);
-        const pending = store.getUnscoredPredictions(matchId, ball.innings, ball.over);
-        for (const p of pending) {
-          const pts = pointsForPrediction(p.bucket, total);
-          store.scorePrediction(p.id, pts);
-          scored += 1;
-        }
-        hub.publish(matchId, {
-          type: 'over_end',
-          seq,
-          over: ball.over,
-          total,
-          scored,
-        });
-      }
+      scored = scoreOverPredictions(matchId, ball.innings, ball.over, seq);
+    } else if (ended) {
+      // Innings ended mid-over (all out / target reached): score the partial over too.
+      scored = scoreOverPredictions(matchId, ball.innings, ball.over, seq);
     }

     const event = { type: 'ball', seq, ball, score };
     hub.publish(matchId, event);
-    return { ball, score, scored };
+
+    if (inningsEnded) {
+      hub.publish(matchId, {
+        type: 'innings_end',
+        seq,
+        innings: ball.innings,
+        score,
+        nextInnings: ball.innings === 1 ? 2 : null,
+        target: ball.innings === 1 ? score.runs + 1 : null,
+      });
+    }
+    if (matchEnded) {
+      hub.publish(matchId, {
+        type: 'match_end',
+        seq,
+        innings: ball.innings,
+        score,
+      });
+    }
+
+    return { ball, score, scored, inningsEnded, matchEnded };
+  }
+
+  /** Clear the ball log and restart the match at innings 1, keeping seq monotonic. */
+  function resetMatch(matchId) {
+    const match = store.getMatch(matchId);
+    if (!match) throw Object.assign(new Error('Match not found'), { status: 404 });
+    store.resetMatch(matchId);
+    for (const key of [...closedOvers]) {
+      if (key.startsWith(`${matchId}:`)) closedOvers.delete(key);
+    }
+    hub.publish(matchId, { type: 'match_reset', seq: match.last_seq });
+    return store.getMatch(matchId);
   }
```

```diff
@@ -149,7 +237,17 @@
-  return { appendBall, scoreboard, nextSlot, isOverOpen, currentOverIndex };
+  return {
+    appendBall,
+    scoreboard,
+    nextSlot,
+    isOverOpen,
+    currentOverIndex,
+    resetMatch,
+    inningsComplete,
+    targetFor,
+    maxOvers,
+  };
 }

-module.exports = { createMatchService };
+module.exports = { createMatchService, MAX_WICKETS };
```

**Notable removal**: `const { TEAMS } = require('../store');` was dead code and is dropped — it does not affect behaviour (verified: `TEAMS` was unused in the original file).

### 3.4 `src/services/simulator.js` (lines 49-83)

```diff
@@ -52,22 +52,36 @@ function createSimulator({ matchService, store, config }) {
     if (!match) return [];
     const results = [];
     for (let i = 0; i < count; i++) {
-      const seq = store.getMatch(matchId).last_seq + 1;
-      const slot = matchService.nextSlot(store.getMatch(matchId));
-      const outcome = generate(seq);
-      const over = slot.over;
-      const res = await matchService.appendBall(matchId, {
-        batsman: pickBatsman(seq),
-        bowler: pickBowler(over),
-        ...outcome,
-        ...slot,
-      });
-      results.push(res);
+      let current = store.getMatch(matchId);
+      if (!current) break;
+      // Completed match: start a fresh demo cycle so the feed stays alive.
+      if (current.status === 'completed') current = matchService.resetMatch(matchId);
+      const slot = matchService.nextSlot(current);
+      if (!slot) {
+        current = matchService.resetMatch(matchId);
+        const retrySlot = matchService.nextSlot(current);
+        if (!retrySlot) break;
+        results.push(await bowlOne(matchId, current, retrySlot));
+        continue;
+      }
+      results.push(await bowlOne(matchId, current, slot));
     }
     index += count;
     return results;
   }

+  async function bowlOne(matchId, match, slot) {
+    const seq = match.last_seq + 1;
+    const outcome = generate(seq);
+    const over = slot.over;
+    return matchService.appendBall(matchId, {
+      batsman: pickBatsman(seq),
+      bowler: pickBowler(over),
+      ...outcome,
+      ...slot,
+    });
+  }
+
```

### 3.5 `src/realtime.js` (lines 64-73)

```diff
@@ -64,8 +64,11 @@ function createHub({ store }) {
           if (truncated && missed.length) {
             send(ws, { type: 'replay_truncated', from: missed[0].seq });
           }
+          const allBalls = store.getBalls(matchId);
           for (const ball of missed) {
-            const score = deriveScoreboard(store.getBalls(matchId).filter((b) => b.seq <= ball.seq));
+            const score = deriveScoreboard(
+              allBalls.filter((b) => b.innings === ball.innings && b.seq <= ball.seq)
+            );
             send(ws, { type: 'ball', seq: ball.seq, ball, score });
           }
         }
```

Also a performance win: `store.getBalls(matchId)` is hoisted out of the loop (was O(n²) over the replay window).

### 3.6 `src/ai/facts.js` (lines 13-18, 36-44, 70-73, 91)

```diff
@@ -10,7 +10,12 @@ function buildFacts(store, matchId) {
   const match = store.getMatch(matchId);
   if (!match) return null;
   const balls = store.getBalls(matchId);
-  const score = deriveScoreboard(balls);
+  const currentInnings = match.current_innings || 1;
+  const inningsBalls = balls.filter((b) => b.innings === currentInnings);
+  const score = deriveScoreboard(inningsBalls);
+  const firstInningsRuns = deriveScoreboard(balls.filter((b) => b.innings === 1)).runs;
+  const battingTeam = currentInnings === 1 ? match.team_a : match.team_b;
+  const target = currentInnings === 2 ? firstInningsRuns + 1 : null;
@@ -31,10 +36,10 @@
-  const lastBall = balls[balls.length - 1] || null;
+  const lastBall = inningsBalls[inningsBalls.length - 1] || null;
   const currentOver = lastBall ? lastBall.over : 0;
-  const currentOverBalls = balls.filter((b) => b.innings === lastBall?.innings && b.over === currentOver);
-  const recentBalls = balls.slice(-12).map((b) => ({
+  const currentOverBalls = inningsBalls.filter((b) => b.over === currentOver);
+  const recentBalls = inningsBalls.slice(-12).map((b) => ({
@@ -62,8 +67,10 @@
-    innings: match.current_innings,
+    innings: currentInnings,
     over: match.current_over,
+    battingTeam,
+    target,
@@ -84,7 +91,7 @@
-    ballCount: balls.length,
+    ballCount: inningsBalls.length,
```

`batsmen` / `bowlers` / `oversSummary` intentionally remain computed over **all** balls (career-of-match aggregates); only scoreboard/recent/current-over facts became innings-scoped.

### 3.7 `src/ai/mock.js` (line 1, 59, 66, 77, 101, 104)

```diff
-'use strict';
+<BOM>'use strict';
@@ -56,13 +56,14 @@ function answerQuestion(question, facts) {
   const { score } = facts;
+  const team = facts.battingTeam || facts.match.teamA;
@@
-      answer: `${facts.match.teamA} are ${score.runs}/${score.wickets} after ${score.overs} overs, run rate ${score.runRate}.`,
+      answer: `${team} are ${score.runs}/${score.wickets} after ${score.overs} overs, run rate ${score.runRate}.`,
@@ -73,7 +74,7 @@
-      answer: `${facts.match.teamA} have lost ${score.wickets} wicket${score.wickets === 1 ? '' : 's'} in ${score.overs} overs.`,
+      answer: `${team} have lost ${score.wickets} wicket${score.wickets === 1 ? '' : 's'} in ${score.overs} overs.`,
@@ -97,10 +98,10 @@
-    return { answer: `${facts.match.teamA} have hit ${score.fours} four${score.fours === 1 ? '' : 's'}.`, grounded: true };
+    return { answer: `${team} have hit ${score.fours} four${score.fours === 1 ? '' : 's'}.`, grounded: true };
-    return { answer: `${facts.match.teamA} have hit ${score.sixes} six${score.sixes === 1 ? '' : 'es'}.`, grounded: true };
+    return { answer: `${team} have hit ${score.sixes} six${score.sixes === 1 ? '' : 'es'}.`, grounded: true };
```

### 3.8 `src/routes/matches.js` (lines 190, 198)

```diff
@@ -188,12 +188,14 @@
     if (simulator && match.id === simulatorMatchId()) {
       const results = await simulator.tick(count);
+      if (!results.length) return res.status(409).json({ error: 'Match is completed' });
       const last = results[results.length - 1];
       return res.status(201).json({ ball: last.ball, score: last.score });
     }

     // Simulate a ball via matchService for non-demo matches.
     const slot = matchService.nextSlot(match);
+    if (!slot) return res.status(409).json({ error: 'Match is completed' });
     const result = await matchService.appendBall(match.id, {
```

### 3.9 `public/app.js` (lines 202-215, 265-280)

```diff
@@ -201,7 +201,13 @@ function addBall(ball, score) {
 function restoreScoreFromBalls() {
   let runs = 0, wickets = 0, legalBalls = 0, fours = 0, sixes = 0, extras = 0;
+  let latestInnings = 1;
   for (const b of state.balls) {
+    const inn = b.innings || 1;
+    if (inn > latestInnings) latestInnings = inn;
+  }
+  for (const b of state.balls) {
+    if ((b.innings || 1) !== latestInnings) continue;
     runs += (b.runs || 0) + (b.extras || 0);
@@ -256,6 +262,21 @@ function connectWs() {
     } else if (msg.type === 'replay_truncated') {
       resyncAll();
+    } else if (msg.type === 'match_reset') {
+      // A fresh innings cycle started: drop stale local balls and resume from the reset seq.
+      state.balls = [];
+      state.seen.clear();
+      state.lastSeq = typeof msg.seq === 'number' ? msg.seq : 0;
+      state.score = null;
+      renderFeed();
+      resyncAll();
+      loadPredictionState();
+    } else if (msg.type === 'innings_end') {
+      loadPredictionState();
+    } else if (msg.type === 'match_end') {
+      loadPredictionState();
+      loadLeaderboard();
     }
```

### 3.10 `tests/unit.test.js` (lines 162-286) — full new block

```diff
@@ -159,3 +159,128 @@ test('mock AI: answers grounded questions and refuses unknown', () => {
+// ---- P0 Fix #1: innings lifecycle regression tests ----
+
+const { initDb } = require('../src/db');
+const { createStore } = require('../src/store');
+const { createMatchService } = require('../src/services/matchService');
+const { createSimulator } = require('../src/services/simulator');
+
+function makeHarness(maxOvers) {
+  const db = initDb(':memory:');
+  const store = createStore(db);
+  const events = [];
+  const hub = { publish: (matchId, msg) => events.push(msg) };
+  const ai = { commentary: async () => '' };
+  const matchService = createMatchService({ store, hub, ai, config: { matchMaxOvers: maxOvers } });
+  return { db, store, hub, ai, matchService, events };
+}
+
+function ballInput(over, ballInOver, innings, extra = {}) {
+  return { innings, over, ballInOver, batsman: 'Rohit', bowler: 'Starc',
+    runs: 1, extras: 0, extraType: null, wicket: false, ...extra };
+}
+
+test('innings: over limit ends innings 1 and starts innings 2', async () => { ... });
+test('innings: 10 wickets ends an innings early', async () => { ... });
+test('innings: chase target completes the match and blocks further balls', async () => { ... });
+test('simulator: completes a match then restarts a fresh cycle with monotonic seq', async () => { ... });
+test('resetMatch: clears balls/predictions but preserves monotonic seq', async () => { ... });
```

Test line map: helpers at [170](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:170) / [180](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:180); tests at [195](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:195), [213](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:213), [224](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:224), [241](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:241), [271](C:/Desktop/CODING/Krikbuzz/tests/unit.test.js:271).

### 3.11 `.env.example` (lines 16-17)

```diff
@@ -13,3 +13,5 @@
 SIMULATOR_MATCH_ID=demo
+# Maximum overs per innings before the innings ends
+MATCH_MAX_OVERS=20
```

### 3.12 Documentation diffs (paths + line refs)

| File | Lines | Content |
|---|---|---|
| `docs/API_REFERENCE.md` | 68-69 | `ball.score` is per-innings; documents `over_end` (now with `innings`), `innings_end`, `match_end`, `match_reset` |
| `docs/ARCHITECTURE.md` | 48-55 | new "Innings lifecycle" section |
| `docs/CHANGELOG.md` | 13-21 | `[1.1.0]` entry |
| `docs/DATABASE.md` | 88-92 | new "Reset semantics (demo match)" section |
| `docs/DECISIONS.md` | 39-42 | new D-008 |
| `docs/KNOWN_ISSUES.md` | 9 | issue #5 rewritten |
| `docs/TASKS.md` | 17-20 | test counts + P0 #1 marked done |
| `.agent/CURRENT_STATE.md` | 10-23 | 17/17 unit, lifecycle summary |
| `.agent/LAST_SESSION.md` | 1-28 | session rewrite |
| `.agent/NEXT_STEPS.md` | 1-5 | P0 #2 promoted to next |

---

## 4. Code-level explanation

### 4.1 Innings-end conditions — `inningsComplete()` [line 41](C:/Desktop/CODING/Krikbuzz/src/services/matchService.js:41)

```js
function inningsComplete(matchId, innings) {
  const score = deriveScoreboard(inningsBalls(matchId, innings));
  if (score.wickets >= MAX_WICKETS) return true;          // 10 wickets
  if (score.legalBalls >= maxLegalBalls) return true;      // over limit
  if (innings === 2 && score.runs >= targetFor(matchId)) return true; // chase
  return false;
}
```

- **All-out**: `>= 10` (not `=== 10`) so a corrupted/duplicated wicket can never leave the innings stuck.
- **Over limit**: counted in **legal balls only** (`legalBalls >= maxOvers * 6`). A wide/no-ball does not consume an over — consistent with `deriveScoreboard` and with the existing over model.
- **Chase**: `targetFor()` = innings-1 runs + 1, so `runs >= target` is exactly "target reached". Only evaluated for innings 2.
- Idempotent and read-only — safe to call repeatedly (it is called from both `nextSlot` and `appendBall`).

### 4.2 Innings transition — `appendBall()` [line 96](C:/Desktop/CODING/Krikbuzz/src/services/matchService.js:96)

Order of operations per ball is important and correct:

1. Guard: `status === 'completed'` → 409.
2. Resolve `slot` (explicit position from the caller, else `nextSlot`); `null` → 409.
3. Build ball with `seq = match.last_seq + 1` (**read before insert**, so concurrent appends cannot reuse a seq).
4. `store.insertBall(...)`.
5. **`score = scoreboard(matchId, ball.innings)`** — computed *before* any transition, so the ball event and `innings_end`/`match_end` carry the scoreboard of the innings that just ended, not the fresh 0/0 of innings 2.
6. Advance `currentOver` in legal balls only.
7. `ended = inningsComplete(...)`; if innings 1 → `currentInnings = 2, currentOver = 0`; if innings 2 → `status = 'completed'`.
8. `store.updateMatchProgress(...)`.
9. Commentary (awaited; failure swallowed).
10. Prediction scoring (full over, or partial over when `ended`).
11. Publish `ball`, then `innings_end`, then `match_end`.

**Ordering fix vs. original**: the original computed `score` *after* `updateMatchProgress`, i.e. it would have published the innings-2 scoreboard for the ball that ended innings 1. Moving it up is the key correctness change here.

**Explicit-position callers**: `simulator.bowlOne` and `POST /simulate` both pass an explicit slot, so `appendBall` never silently re-derives a position that disagrees with the caller's decision.

### 4.3 Match completion

- `status = 'completed'` is written exactly once (innings-2 end).
- `nextSlot(match)` returns `null` when `match.status === 'completed'` ([line 51](C:/Desktop/CODING/Krikbuzz/src/services/matchService.js:51)) — so both the simulator and the non-demo `/simulate` path stop naturally.
- `appendBall` throws `{ status: 409 }` on a completed match, so even an explicit-position caller cannot append after the end.
- `POST /simulate` maps both conditions to `409 { error: 'Match is completed' }`.

### 4.4 Over-limit edge: partial final over

Two distinct cases, both handled:

- **Over limit reached exactly on ball 6**: `legal && ballInOver >= 6` → `scoreOverPredictions(...)` scores the complete over.
- **Innings ends mid-over** (all out on ball 3, or chase completed on ball 4, or `legalBalls` hitting the cap on an illegal ball): the `else if (ended)` branch scores the **partial over** too. Without this, predictions on the final partial over would stay permanently unscored and `pointsForPrediction` would never run — a silent scoring leak.
- `scoreOverPredictions` is guarded by the `closedOvers` set (`${matchId}:${innings}:${over}`), so the two branches can never double-score the same over.
- `resetMatch` purges only that match's keys from `closedOvers`, so a restarted cycle can open the same `(innings, over)` pairs again.

### 4.5 Duplicate-ball prevention

Three independent barriers:

1. `UNIQUE(match_id, seq)` on `balls` (pre-existing schema) — a duplicate seq throws at insert.
2. `seq` is derived from `match.last_seq` read **before** insert and written back in the same `appendBall` call.
3. `closedOvers` prevents duplicate prediction scoring, and `nextSlot` never re-derives a position for an explicit-position caller.

Empirically verified: in the 12-second live cycle probe with `MATCH_MAX_OVERS=1`, 12 balls were logged with 12 distinct seqs and strictly increasing order across a reset boundary (§6).

---

## 5. Prediction scoring x innings transition

| Check | Evidence | Result |
|---|---|---|
| Prediction scoring rules unchanged (`10` exact / `3` adjacent / `0` otherwise) | `src/scoring.js` untouched (`git status` shows no change); `scoring: pointsForPrediction (10 exact, 3 adjacent, 0 otherwise)` unit test passes | PASS |
| `over_end` now carries `innings` | `src/services/matchService.js` line 76-84 | PASS |
| Full final over of an innings is scored | `if (legal && ball.ballInOver >= 6)` branch → `scoreOverPredictions` | PASS |
| **Partial** final over of an innings is scored | `else if (ended)` branch (line ~181) | PASS |
| No double scoring | `closedOvers` guard, keyed by match+innings+over | PASS |
| `closedOvers` cleared on reset | `resetMatch` deletes keys with `${matchId}:` prefix | PASS |
| Predictions for a closed innings are not re-scored after transition | keys include `innings`, so innings-1 overs never collide with innings-2 overs | PASS |
| Prediction window logic (P0 #2) untouched | §12 | PASS (untouched) |
| **`GET /predictions/current` still uses last-ball logic, not `current_innings`** | Live probe: after the innings transition the endpoint reported `{"innings":2,"over":2,"open":false}` while `match.current_over` was `2` — it re-derives from the last ball rather than the transition state | **NOT VERIFIED / pre-existing** |

**Important caveat (not a P0 #1 regression):** `GET /api/matches/:id/predictions/current` ([line 80](C:/Desktop/CODING/Krikbuzz/src/routes/matches.js:80)) still computes its innings/over from `balls[balls.length - 1]`. Right after an innings transition the last ball is an innings-1 ball, so the endpoint can briefly report innings 1 while the match is in innings 2. This is **pre-existing prediction-window logic that P0 #1 was explicitly told not to touch** — it belongs to P0 #2. It is listed here for completeness only.

---

## 6. Simulator restart, `last_seq` monotonicity, duplicates, WS replay

### 6.1 Restart mechanism

`simulator.tick` ([line 49](C:/Desktop/CODING/Krikbuzz/src/services/simulator.js:49)):

- Re-reads the match on **every iteration** of the loop (the original read it once per tick).
- If `status === 'completed'` → `matchService.resetMatch(matchId)` then continue.
- If `nextSlot` returns `null` (belt-and-braces) → reset, re-derive slot, and `break` if still `null` (prevents an infinite loop).
- `bowlOne()` extracted so the reset path and the normal path share identical ball construction.

### 6.2 `last_seq` monotonicity

- `store.resetMatch` deletes `balls` + `predictions` and resets `current_innings/current_over/status` — but **never touches `last_seq`** ([line 46](C:/Desktop/CODING/Krikbuzz/src/store.js:46)).
- `match_reset` is published with `seq: match.last_seq` (captured **before** the reset), so clients adopt the same cursor the server will continue from.
- Verified live: cycle probe with `MATCH_MAX_OVERS=1` produced `last_seq = 251` after 1 reset with 2 `innings_end` + 1 `match_end` events, and the post-reset ball log had strictly increasing seqs.

### 6.3 Live cycle probe (in-memory DB, `MATCH_MAX_OVERS=1`, 40 ms interval, 12 s)

```json
{
  "status": "live",
  "innings": 1,
  "over": 1,
  "last_seq": 251,
  "ballsInLog": 12,
  "distinctSeqs": 12,
  "seqMonotonic": true,
  "events": { "resets": 1, "inningsEnds": 2, "matchEnds": 1 },
  "maxInningsSeen": 2
}
```

Interpretation: innings 1 ended (over limit), innings 2 ended (over limit/chase), match completed, simulator reset, new cycle running at innings 1 with a clean 12-ball log and monotonically increasing seq. **Duplicate-ball prevention and auto-restart both confirmed.**

### 6.4 WebSocket replay

Live probe against the running server on port 3000:

```text
BEFORE status= live innings= 2 over= 2 lastSeq= 4838
REPLAY seqs after since=4836 -> 4837,4838
LIVE ball seq= 4839 innings= 2 score.overs= 2 score.runs= 17
AFTER  status= live innings= 2 over= 2 lastSeq= 4840
```

- Replay delivered exactly the missed balls, in order, with no gap and no duplicate of the live ball.
- The replayed/live `score` is the **innings-2** scoreboard (`overs: 2`, `runs: 17`) — confirming the per-innings filter in `src/realtime.js` works after a transition (the old code would have summed innings 1 + innings 2).
- `contract.test.js` `websocket: replay since, then live ball within 1s, increasing seq` and `50 clients all receive a live ball within 1 second` both still pass.

---

## 7. Events and client / AI awareness

### 7.1 Event contract (as implemented)

| Event | Payload | When |
|---|---|---|
| `ball` | `{ seq, ball, score }` — `score` is the **ball's own innings** | every ball |
| `over_end` | `{ seq, innings, over, total, scored }` | over closed, or innings ended mid-over |
| `innings_end` | `{ seq, innings, score, nextInnings, target }` | innings 1 or 2 ends |
| `match_end` | `{ seq, innings, score }` | innings 2 ends |
| `match_reset` | `{ seq }` | demo cycle restart |
| `chat`, `prediction_scored`, `replay_truncated`, `connected`, `error`, `pong` | unchanged | — |

`docs/API_REFERENCE.md` lines 68-69 document all of the above. **PASS.**

### 7.2 Client awareness

- `restoreScoreFromBalls()` ([line 202](C:/Desktop/CODING/Krikbuzz/public/app.js:202)) — two-pass: find max innings, then sum only that innings. Fixes the local fallback summing both innings.
- `match_reset` handler — clears `state.balls` + `state.seen`, adopts `msg.seq` as `lastSeq`, nulls `state.score`, re-renders, resyncs, reloads prediction state. Correctly prevents a client from keeping a stale seq across cycles (which would have caused infinite replay gaps).
- `innings_end` → `loadPredictionState()` (prediction UI must re-target the new innings).
- `match_end` → `loadPredictionState()` + `loadLeaderboard()` (final standings).
- **PASS.**

### 7.3 AI awareness

- `facts.battingTeam` = `team_a` in innings 1, `team_b` in innings 2.
- `facts.target` = innings-1 runs + 1 in innings 2, `null` in innings 1.
- `facts.score`, `lastBall`, `currentOverBalls`, `recentBalls`, `ballCount` are all innings-scoped.
- `mock.js` answers use `facts.battingTeam || facts.match.teamA` with a safe fallback, so an older facts shape cannot crash the provider.
- Grounding validation (`grounding: numbers must come from facts`) still passes; `mock AI: answers grounded questions and refuses unknown` still passes.
- **PASS.**

---

## 8. `MATCH_MAX_OVERS` configuration and `.env.example` consistency

| Check | Result | Evidence |
|---|---|---|
| `src/config.js` defines `matchMaxOvers` from `MATCH_MAX_OVERS`, default `20` | PASS | [config.js:31](C:/Desktop/CODING/Krikbuzz/src/config.js:31) |
| `.env.example` documents `MATCH_MAX_OVERS=20` | PASS | [.env.example:16](C:/Desktop/CODING/Krikbuzz/.env.example:16) |
| Default value consistent between code and `.env.example` (20 = 20) | PASS | both `20` |
| `matchService` falls back to 20 when no config is supplied | PASS | `maxOvers` guard in `matchService.js:22-24` |
| `matchService` honours an injected `config.matchMaxOvers` | PASS | probe: `config.matchMaxOvers=5 → maxOvers = 5` |
| **`MATCH_MAX_OVERS` actually reaches `matchService` in the real server** | **FAIL** | see below |
| Tests exercise the config path | PASS | `makeHarness(maxOvers)` injects `config: { matchMaxOvers: maxOvers }` |

### 8.1 FAIL — config is never wired into the real server

`src/server.js:31`:

```js
const matchService = createMatchService({ store, hub, ai });
```

`config` is **not passed**. Verified by direct probe:

```text
MATCH_MAX_OVERS=1  -> config.matchMaxOvers = 1
server.js call shape (no config arg) -> matchService.maxOvers = 20   <-- ignored
createMatchService({..., config: { matchMaxOvers: 5 }}) -> maxOvers = 5
```

and confirmed end-to-end by booting `createServer({ dbPath: ':memory:', startSimulator: true })` with `MATCH_MAX_OVERS=1`:

```text
config.matchMaxOvers = 1
matchService.maxOvers = 20      <-- real server ignores the env var
```

**Impact**: the over-limit innings end still works (it uses the 20-over default), so the lifecycle fix is functional. But the `MATCH_MAX_OVERS` setting is a **no-op in production** — a user setting `MATCH_MAX_OVERS=5` in `.env` would still get 20 overs. `docs/DECISIONS.md` D-008 and `.env.example` therefore advertise an option that does not take effect.

**Root cause**: the unit tests construct the service directly and inject config, so they never cover the `server.js` composition root — a test blind spot, not a logic error.

**Fix (one line, not applied)**: `src/server.js:31` → `createMatchService({ store, hub, ai, config })`, plus a test that asserts `createServer()`'s `matchService.maxOvers` matches `config.matchMaxOvers`.

---

## 9. Test commands and exact results

### 9.1 `npm run test:unit`

```text
> krikbuzz-live@1.0.0 test:unit
> node tests/unit.test.js

ok 1  scoring: bucketForOverTotal
ok 2  scoring: pointsForPrediction (10 exact, 3 adjacent, 0 otherwise)
ok 3  scoring: isValidBucket
ok 4  scoring: overTotal includes extras
ok 5  scoring: deriveScoreboard counts legal balls only for overs
ok 6  scoring: empty scoreboard
ok 7  auth: hashPassword / verifyPassword
ok 8  auth: token round-trip and tamper detection
ok 9  auth: issueToken carries role
ok 10 moderation: blocks abuse, allows friendly banter
ok 11 grounding: numbers must come from facts
ok 12 mock AI: answers grounded questions and refuses unknown
ok 13 innings: over limit ends innings 1 and starts innings 2
ok 14 innings: 10 wickets ends an innings early
ok 15 innings: chase target completes the match and blocks further balls
ok 16 simulator: completes a match then restarts a fresh cycle with monotonic seq
ok 17 resetMatch: clears balls/predictions but preserves monotonic seq

tests 17 | pass 17 | fail 0 | duration_ms 368.0
```

**17/17 pass, 0 fail.**

### 9.2 `npm test` (contract + WebSocket)

```text
> krikbuzz-live@1.0.0 test
> node tests/contract.test.js

ok 1  GET /api/health -> { status: "ok" }
ok 2  auth: signup returns token + user; login works; role cannot be escalated
ok 3  matches: GET /api/matches includes demo
ok 4  simulate: admin only; appends balls with increasing seq
ok 5  balls: GET /api/matches/:id/balls?since=<seq> returns only balls after seq ascending
ok 6  websocket: replay since, then live ball within 1s, increasing seq
ok 7  websocket: 50 clients all receive a live ball within 1 second
ok 8  predictions: lock after over starts, one per fan per over, scored at over end
ok 9  chat: persists, blocks abuse (422), rate limits (429)
ok 10 ask: grounded answer from stored data, refuses unknown
ok 11 validation: malformed JSON and missing match return correct errors

tests 11 | pass 11 | fail 0 | duration_ms 6716.4
```

**11/11 pass, 0 fail.**

### 9.3 Live server probe (port 3000, running instance)

| Probe | Result |
|---|---|
| `GET /api/health` | `{"status":"ok"}` |
| `GET /api/matches` → `demo` | `status: live, currentInnings: 1, currentOver: 14, lastSeq: 4787, scoreboard: 88/3 (14.3 ov)` |
| `GET /api/matches/demo/balls?since=0` | 94 balls returned |
| WS `?since=4836` replay | `4837,4838` replayed in order, no gap/duplicate |
| WS live ball | `seq 4839`, `innings 2`, per-innings score `17 runs / 2.0 overs` |
| `GET /predictions/current` | `{"innings":2,"over":2,"open":false,...}` — pre-existing last-ball derivation (§5) |
| Post-probe match state | `lastSeq` advanced `4838 → 4840`, monotonic |

Earlier continuous-run observation (same server, before this report): `current_over` 3 → 6 → 9, `legalBalls` 23 → 39 → 58, `last_seq` 4462 → 4479 → 4500, status `live` throughout — the simulator keeps advancing without stalling.

### 9.4 Isolated full-cycle probe (in-memory, `MATCH_MAX_OVERS=1`)

See §6.3 — 1 `match_reset`, 2 `innings_end`, 1 `match_end`, 12 distinct seqs, `seqMonotonic: true`.

### 9.5 Config wiring probe

See §8.1 — `matchService.maxOvers = 20` in the real server while `config.matchMaxOvers = 1`. **FAIL**.

---

## 10. Requirement status matrix

| # | Requirement (from the P0 #1 brief) | Status | Evidence |
|---|---|---|---|
| 1 | Inspect existing implementation before changing | PASS | §3 diffs are additive/refactor only; `isOverOpen`/`currentOverIndex` bodies byte-identical |
| 2 | Innings ends at 10 wickets | PASS | `inningsComplete` `>= MAX_WICKETS`; test `innings: 10 wickets ends an innings early` |
| 2 | Innings ends at configured max overs | **PARTIAL** | Logic PASS (test `innings: over limit ends innings 1 and starts innings 2`), but env var never reaches the service in the real server (§8.1) |
| 3 | Correct innings transition | PASS | innings 1 end → `current_innings=2, current_over=0`; asserted in test + live probe |
| 3 | Correct match completion state | PASS | `status='completed'` on innings-2 end; `nextSlot` → `null`; `appendBall` → 409 |
| 3 | Chase completion (innings 2 target) | PASS | `targetFor` = innings-1 + 1; test `chase target completes the match and blocks further balls` |
| 4 | Ball sequencing preserved | PASS | `seq = last_seq + 1` before insert; live probe 12 distinct monotonic seqs |
| 4 | Score calculations preserved | PASS | `deriveScoreboard`/`overTotal`/`pointsForPrediction` untouched; all 6 scoring unit tests pass |
| 4 | Legal-ball over counting preserved | PASS | `currentOver` advanced only when `legal`; illegal balls keep the over open |
| 4 | WebSocket events preserved | PASS | `ball` shape unchanged (only `score` scoping fixed); contract WS tests pass |
| 5 | Demo simulator runs continuously | PASS | cycle probe: 1 reset, fresh cycle live; live server advanced seq 4462 → 4500 |
| 6 | No duplicate balls | PASS | `UNIQUE(match_id, seq)` + pre-insert seq read + probe showing 12 distinct seqs |
| 6 | No inconsistent match state | PASS | single `updateMatchProgress` write per ball; reset is transactional |
| 7 | Regression tests: innings transitions | PASS | `tests/unit.test.js:195` |
| 7 | Regression tests: all-out | PASS | `tests/unit.test.js:213` |
| 7 | Regression tests: over limits | PASS | `tests/unit.test.js:195` (uses `maxOvers = 2`) |
| 7 | Regression tests: simulator restart | PASS | `tests/unit.test.js:241` |
| 7 | Regression tests: reset semantics | PASS | `tests/unit.test.js:271` |
| 8 | All existing + new tests run | PASS | 17/17 unit, 11/11 contract |
| — | Partial-over prediction scoring | PASS | `else if (ended)` branch + `closedOvers` guard (§4.4) |
| — | `innings_end` / `match_end` / `match_reset` events | PASS | §7.1; asserted in tests |
| — | Client scoreboard innings awareness | PASS | `restoreScoreFromBalls` two-pass (§7.2) |
| — | AI innings awareness | PASS | `battingTeam`/`target` (§7.3) |
| — | `MATCH_MAX_OVERS` + `.env.example` consistency | **FAIL** | code and `.env.example` agree on `20`, but the env var is not wired into `server.js` (§8.1) |
| — | Prediction-window logic (P0 #2) unmodified | PASS | §12 |
| — | No new dependencies | PASS | `package.json` unmodified (`git status` clean for it) |
| — | No commit / no push | PASS | `git status` shows all changes uncommitted |
| — | Untracked files not modified/deleted | PASS | `docs/PROJECT_AUDIT.md`, `docs/source-notes.md` still `??` |

**Totals: 27 PASS, 1 PARTIAL, 1 FAIL.**

---

## 11. Known risks, incomplete items, regression concerns

### R1 — UTF-8 BOM introduced in 5 files (cosmetic, medium noise)

`Set-Content -Encoding UTF8` added a BOM to the first line of:

- `src/services/matchService.js`
- `src/ai/mock.js`
- `.agent/LAST_SESSION.md`
- `.agent/NEXT_STEPS.md`
- `docs/DATABASE.md`

Runtime impact: none (`'use strict';` still parses; Node strips the BOM). Diff impact: the first line shows as `-'use strict';` / `+<BOM>'use strict';` in both JS files, which is misleading in review and will pollute blame. **Recommend re-saving those 5 files as UTF-8 without BOM before committing.** Not changed here because this task is review-only.

### R2 — `docs/DATABASE.md` has two documentation regressions

1. Lines 5 and 66: em-dash `—` became mojibake `â€”` (same PowerShell encoding cause as R1).
2. Line 90: `resets ... status='live' inside a transaction.` — the closing quote after `'live'` is **missing**, breaking the inline code span.

Both are documentation-only; no runtime effect, but they must be fixed before commit since AGENTS.md requires docs to be accurate.

### R3 — `MATCH_MAX_OVERS` is a no-op in the real server (functional, high)

See §8.1. One-line fix in `src/server.js:31` plus a composition-root test. Until fixed, `docs/DECISIONS.md` D-008 and `.env.example` overstate what the setting does.

### R4 — `predictions/current` uses last-ball derivation (pre-existing, P0 #2 scope)

After an innings transition the endpoint can momentarily report the previous innings. Explicitly out of scope for P0 #1; tracked for P0 #2. Do **not** treat as a P0 #1 regression.

### R5 — `over_end` payload gained a field; consumers must tolerate it

`over_end` now includes `innings`. The only consumer (`public/app.js`) does not read `over_end` at all, so this is additive and safe. Any external consumer doing strict shape validation would need updating — documented in `docs/API_REFERENCE.md`.

### R6 — Reset destroys prediction history

`store.resetMatch` deletes `predictions` rows for the demo match. Leaderboard totals are derived from remaining predictions, so a reset **wipes demo leaderboard points**. Acceptable for a `demo` match, but it is a real behavioural change: if leaderboard totals ever need to survive a reset, points must be persisted in a separate ledger table. Worth a decision note.

### R7 — `resetMatch` is not concurrency-guarded

Two simultaneous resets (e.g. `/simulate` racing the simulator interval) could interleave. SQLite serialises the transaction so the DB stays consistent, but `closedOvers` cleanup and the `match_reset` publish could fire twice, producing a duplicate reset event for clients. Low probability (single process, `demo` only), but a guard on `status` would remove it.

### R8 — No test covers the `server.js` composition root

All lifecycle tests build the service manually with `makeHarness`, so wiring mistakes (exactly R3) are invisible to the suite. Recommend one `createServer()`-level assertion.

### R9 — Documentation test counts are now stale-by-design

`.agent/CURRENT_STATE.md` says 17/17 and `docs/TASKS.md` says "17 unit + 11 contract". Correct for this change; must be re-checked if tests are added.

### Incomplete items (explicitly deferred, not defects)

- P0 #2 prediction-window availability — open.
- G2 AI innings summary — open (now hooks `innings_end` instead of `over_end`, per `.agent/NEXT_STEPS.md`).
- G1 Redis pub/sub — open.
- No commit made for this change.

---

## 12. Confirmation: P0 #2 prediction-window logic was not modified

| File / function | Verification | Result |
|---|---|---|
| `matchService.isOverOpen` | `git diff -U0` shows **no body change**; the only diff lines mentioning it are the object-literal reformat in the `return` block | UNCHANGED |
| `matchService.currentOverIndex` | same — only appears in the reformatted `return` block; body byte-identical (verified by reading [lines 228-236](C:/Desktop/CODING/Krikbuzz/src/services/matchService.js:228)) | UNCHANGED |
| `GET /api/matches/:id/predictions/current` | `git diff -U0 -- src/routes/matches.js` contains **no** `predictions` hunk | UNCHANGED |
| `POST /api/matches/:id/predictions` (409-before-423 ordering) | same — no hunk | UNCHANGED |
| `src/scoring.js` (`isValidBucket`, `pointsForPrediction`, `bucketForOverTotal`) | file absent from `git status` | UNCHANGED |

The only prediction-related edit is **where scoring is triggered** (`scoreOverPredictions` extracted and additionally called on a partial final over). Scoring *rules*, *window opening/locking* and the `/predictions/current` derivation are all untouched.

---

## 13. Review summary

**Verdict: functionally solid, ship-blocked by one wiring bug and two doc/encoding cleanups.**

**What is good**

- The innings lifecycle is correct and well-ordered. Moving the scoreboard computation *before* the transition is the single most important fix — without it every innings-ending ball would have published a 0/0 innings-2 score.
- Partial-final-over prediction scoring is handled; that is an easy thing to miss and it would have silently stranded points.
- Restart preserves `last_seq`, which keeps `since` replay cursors valid across cycles — the right call versus resetting the counter.
- Reset is transactional with rollback.
- Replay score is now per-innings **and** the O(n²) `getBalls` call was hoisted out of the loop.
- Test coverage is genuinely behavioural (real DB, real service, real simulator) rather than mocking the thing under test.

**What must be fixed before commit**

1. **`src/server.js:31` does not pass `config`** → `MATCH_MAX_OVERS` has no effect in the real server. One-line fix + composition-root test. (§8.1, R3)
2. **Remove the BOM from 5 files** — otherwise the first-line diff is noise and `git blame` gets polluted. (R1)
3. **Fix `docs/DATABASE.md`**: restore the two em-dashes and the missing closing quote on line 90. (R2)

**Recommended, not blocking**

4. Add a `createServer()`-level test asserting `matchService.maxOvers === config.matchMaxOvers` (closes R8 permanently).
5. Note the leaderboard-wipe consequence of reset in `docs/DECISIONS.md` D-008 (R6).
6. Guard `resetMatch` against double-fire (R7).

**Not a defect:** `predictions/current` momentarily reporting the previous innings after a transition — pre-existing P0 #2 scope, correctly left alone.

---

## 14. Final `git status --short`

```text
 M .agent/CURRENT_STATE.md
 M .agent/LAST_SESSION.md
 M .agent/NEXT_STEPS.md
 M .env.example
 M docs/API_REFERENCE.md
 M docs/ARCHITECTURE.md
 M docs/CHANGELOG.md
 M docs/DATABASE.md
 M docs/DECISIONS.md
 M docs/KNOWN_ISSUES.md
 M docs/TASKS.md
 M public/app.js
 M src/ai/facts.js
 M src/ai/mock.js
 M src/config.js
 M src/realtime.js
 M src/routes/matches.js
 M src/services/matchService.js
 M src/services/simulator.js
 M src/store.js
 M tests/unit.test.js
?? docs/PROJECT_AUDIT.md
?? docs/reviews/
?? docs/source-notes.md
```

`docs/reviews/` is the new untracked directory containing this report. All 21 original modifications are unchanged by the review process; no implementation file was edited, nothing was staged, committed or pushed.
