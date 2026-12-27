'use strict';

const { setImmediate: yieldTurn } = require('node:timers/promises');

const TEAMS = {
  IND: ['Rohit', 'Gill', 'Kohli', 'Surya', 'Pant', 'Hardik', 'Jadeja'],
  AUS: ['Warner', 'Head', 'Smith', 'Labuschagne', 'Maxwell', 'Starc', 'Cummins'],
};

function rowToBall(row) {
  return {
    seq: row.seq,
    innings: row.innings,
    over: row.over_number,
    ballInOver: row.ball_in_over,
    batsman: row.batsman,
    bowler: row.bowler,
    runs: row.runs,
    extras: row.extras,
    extraType: row.extra_type || null,
    wicket: !!row.wicket,
    wicketType: row.wicket_type || null,
    legal: !!row.legal,
    commentary: row.commentary || '',
    createdAt: row.created_at,
  };
}

function createStore(db) {
  const stmts = {
    insertUser: db.prepare(
      'INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    updateUserAdmin: db.prepare('UPDATE users SET name = ?, password_hash = ?, role = ? WHERE id = ?'),
    insertMatch: db.prepare(
      `INSERT INTO matches (id, title, team_a, team_b, status, current_innings, current_over, last_seq, created_at)
       VALUES (?, ?, ?, ?, 'live', 1, 0, 0, ?)
       ON CONFLICT(id) DO NOTHING`
    ),
    matchById: db.prepare('SELECT * FROM matches WHERE id = ?'),
    allMatches: db.prepare('SELECT * FROM matches ORDER BY created_at ASC'),
    updateMatchProgress: db.prepare(
      'UPDATE matches SET last_seq = ?, current_innings = ?, current_over = ?, status = ? WHERE id = ?'
    ),
    resetMatchState: db.prepare(
      "UPDATE matches SET current_innings = 1, current_over = 0, status = 'live' WHERE id = ?"
    ),
    deleteBalls: db.prepare('DELETE FROM balls WHERE match_id = ?'),
    deletePredictions: db.prepare('DELETE FROM predictions WHERE match_id = ?'),
    insertBall: db.prepare(
      `INSERT INTO balls (match_id, seq, innings, over_number, ball_in_over, batsman, bowler,
         runs, extras, extra_type, wicket, wicket_type, legal, commentary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    updateBallCommentary: db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?'),
    ballsByMatch: db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC'),
    ballsSince: db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? AND seq <= ? ORDER BY seq ASC LIMIT ?'),
    firstSeq: db.prepare('SELECT MIN(seq) AS seq FROM balls WHERE match_id = ?'),
    scorePrefix: db.prepare(`SELECT SUM(runs + extras) AS runs, SUM(extras) AS extras,
      SUM(wicket) AS wickets, SUM(legal) AS legalBalls, SUM(runs = 4) AS fours, SUM(runs = 6) AS sixes
      FROM balls WHERE match_id = ? AND seq <= ? AND innings = ?`),
    lastBall: db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1'),
    maxBallSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM balls WHERE match_id = ?'),
    insertPrediction: db.prepare(
      `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ),
    predictionFor: db.prepare(
      'SELECT * FROM predictions WHERE match_id = ? AND user_id = ? AND innings = ? AND over_number = ?'
    ),
    predictionsForOver: db.prepare(
      'SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over_number = ? AND scored = 0'
    ),
    scorePrediction: db.prepare('UPDATE predictions SET points = ?, scored = 1 WHERE id = ?'),
    leaderboard: db.prepare(
      `SELECT p.user_id AS userId, u.name AS name,
              SUM(p.points) AS points,
              SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS correct,
              COUNT(*) AS total
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND p.scored = 1
       GROUP BY p.user_id
       ORDER BY points DESC, correct DESC, u.name ASC`
    ),
    insertChat: db.prepare(
      'INSERT INTO chat_messages (match_id, user_id, user_name, text, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    chatMessages: db.prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`
    ),
  };

  return {
    // ---- users ----
    createUser({ email, name, passwordHash, role = 'fan' }) {
      const res = stmts.insertUser.run(email, name, passwordHash, role, Date.now());
      return this.getUserById(Number(res.lastInsertRowid));
    },
    getUserById(id) {
      return stmts.userById.get(id) || null;
    },
    getUserByEmail(email) {
      return stmts.userByEmail.get(email) || null;
    },
    updateUserAdmin(id, { name, passwordHash, role = 'admin' }) {
      stmts.updateUserAdmin.run(name, passwordHash, role, id);
      return this.getUserById(id);
    },

    // ---- matches ----
    createMatch({ id, title, teamA, teamB }) {
      stmts.insertMatch.run(id, title, teamA, teamB, Date.now());
      return this.getMatch(id);
    },
    getMatch(id) {
      return stmts.matchById.get(id) || null;
    },
    listMatches() {
      return stmts.allMatches.all();
    },
    updateMatchProgress(id, { lastSeq, currentInnings, currentOver, status }) {
      stmts.updateMatchProgress.run(lastSeq, currentInnings, currentOver, status, id);
    },
    /** Clear ball log + predictions and restart the match at innings 1, keeping last_seq monotonic. */
    resetMatch(id) {
      db.exec('BEGIN');
      try {
        stmts.deleteBalls.run(id);
        stmts.deletePredictions.run(id);
        stmts.resetMatchState.run(id);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // ---- balls ----
    insertBall(matchId, ball) {
      stmts.insertBall.run(
        matchId,
        ball.seq,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.batsman,
        ball.bowler,
        ball.runs,
        ball.extras,
        ball.extraType || null,
        ball.wicket ? 1 : 0,
        ball.wicketType || null,
        ball.legal ? 1 : 0,
        ball.commentary || null,
        Date.now()
      );
    },
    setBallCommentary(matchId, seq, commentary) {
      stmts.updateBallCommentary.run(commentary, matchId, seq);
    },
    getBalls(matchId) {
      return stmts.ballsByMatch.all(matchId).map(rowToBall);
    },
    getBallsSince(matchId, since, limit = 1000, through = Number.MAX_SAFE_INTEGER) {
      return stmts.ballsSince.all(matchId, since, through, limit).map(rowToBall);
    },
    ballRange(matchId) {
      const first = stmts.firstSeq.get(matchId).seq;
      const through = first === null ? this.getMatch(matchId).last_seq : stmts.maxBallSeq.get(matchId).seq;
      return { boundary: first === null ? through : first - 1, through };
    },
    scorePrefix(matchId, since) {
      // Separate aggregates avoid a temporary GROUP BY table proportional to the history.
      const scores = new Map();
      for (const innings of [1, 2]) {
        const score = stmts.scorePrefix.get(matchId, since, innings);
        if (score.runs !== null) scores.set(innings, score);
      }
      return scores;
    },
    async *ballPages(matchId, cursor, through, batchSize, limit = Infinity) {
      while (cursor < through && limit > 0) {
        const page = this.getBallsSince(matchId, cursor, Math.min(batchSize, limit), through);
        if (!page.length) throw new Error('Ball history reset during recovery');
        cursor = page.at(-1).seq;
        limit -= page.length;
        yield page;
        if (cursor < through && limit > 0) await yieldTurn();
      }
    },
    getLastBall(matchId) {
      const row = stmts.lastBall.get(matchId);
      return row ? rowToBall(row) : null;
    },
    /**
     * Atomically append a ball and advance match progress in one transaction.
     * The next seq is MAX(MAX(balls.seq), matches.last_seq) + 1, both read
     * inside the transaction, so a stale matches.last_seq can never produce a
     * duplicate (match_id, seq) and seq stays monotonic across resetMatch.
     * progressFor(seq) is invoked after the ball insert and before commit, so
     * completion logic sees the new ball while insert + progress stay atomic.
     * Returns the assigned seq.
     */
    appendBallAtomic(matchId, ball, progressFor) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const ballRow = stmts.maxBallSeq.get(matchId);
        const matchRow = stmts.matchById.get(matchId);
        const seq = Math.max(ballRow ? ballRow.seq : 0, matchRow ? matchRow.last_seq : 0) + 1;
        stmts.insertBall.run(
          matchId,
          seq,
          ball.innings,
          ball.over,
          ball.ballInOver,
          ball.batsman,
          ball.bowler,
          ball.runs,
          ball.extras,
          ball.extraType || null,
          ball.wicket ? 1 : 0,
          ball.wicketType || null,
          ball.legal ? 1 : 0,
          ball.commentary || null,
          Date.now()
        );
        const progress = progressFor(seq);
        stmts.updateMatchProgress.run(
          seq,
          progress.currentInnings,
          progress.currentOver,
          progress.status,
          matchId
        );
        db.exec('COMMIT');
        return seq;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // ---- predictions ----
    createPrediction({ matchId, userId, innings, over, bucket }) {
      const res = stmts.insertPrediction.run(matchId, userId, innings, over, bucket, Date.now());
      return { id: Number(res.lastInsertRowid), matchId, userId, innings, over, bucket };
    },
    getPrediction(matchId, userId, innings, over) {
      return stmts.predictionFor.get(matchId, userId, innings, over) || null;
    },
    getUnscoredPredictions(matchId, innings, over) {
      return stmts.predictionsForOver.all(matchId, innings, over);
    },
    scorePrediction(id, points) {
      stmts.scorePrediction.run(points, id);
    },
    getLeaderboard(matchId) {
      return stmts.leaderboard.all(matchId);
    },

    // ---- chat ----
    addChat({ matchId, userId, userName, text }) {
      const res = stmts.insertChat.run(matchId, userId, userName, text, Date.now());
      return {
        id: Number(res.lastInsertRowid),
        matchId,
        userId,
        userName,
        text,
        createdAt: Date.now(),
      };
    },
    getChat(matchId, limit = 50) {
      return stmts.chatMessages.all(matchId, limit).map((r) => ({
        id: r.id,
        userId: r.user_id,
        userName: r.user_name,
        text: r.text,
        createdAt: r.created_at,
      }));
    },
  };
}

module.exports = { createStore, TEAMS, rowToBall };
