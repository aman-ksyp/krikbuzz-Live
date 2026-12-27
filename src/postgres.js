'use strict';

const { Pool } = require('pg');
const { postgresSchema } = require('./db');
const { rowToBall } = require('./store');
const { deriveScoreboard, BUCKETS, pointsForPrediction } = require('./scoring');

function openPool(connectionString) {
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected a PostgreSQL URL');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    url.searchParams.set('sslmode', 'verify-full');
  }
  const pool = new Pool({ connectionString: url.href, max: 5, connectionTimeoutMillis: 15000 });
  pool.on('error', err => console.error('PostgreSQL idle connection error', err.code));
  return pool;
}

async function transaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// One match writer per deployment. Only committed match state is exposed to the
// synchronous scoreboard, replay and AI snapshot readers. Accounts and chat stay in PG.
async function createPostgresStore(pool) {
  await pool.query(postgresSchema);
  const matches = new Map();
  const history = new Map();
  const balls = id => history.get(id) || [];
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0] || null;
  const conflict = () => Object.assign(new Error('Match changed; retry'), { status: 409 });
  const remember = row => matches.set(row.id, { ...row, created_at: Number(row.created_at) });
  await transaction(pool, async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    for (const row of (await client.query('SELECT * FROM matches ORDER BY created_at')).rows) {
      remember(row);
      history.set(row.id, []);
    }
    for (const row of (await client.query('SELECT * FROM balls ORDER BY match_id, seq')).rows) {
      balls(row.match_id).push(rowToBall({ ...row, created_at: Number(row.created_at) }));
    }
  });

  async function lock(client, match) {
    const { rows: [row] } = await client.query('SELECT * FROM matches WHERE id=$1 FOR UPDATE', [match.id]);
    if (!row) throw conflict();
    if (row.last_seq !== match.last_seq || row.status !== match.status) {
      // A previous instance can finish a delivery during a rolling deployment.
      // Refresh under the row lock and reject this stale action, never replay it.
      const result = await client.query('SELECT * FROM balls WHERE match_id=$1 ORDER BY seq', [match.id]);
      history.set(match.id, result.rows.map(r => rowToBall({ ...r, created_at: Number(r.created_at) })));
      remember(row);
      throw conflict();
    }
  }

  return {
    getUserByEmail: email => one('SELECT * FROM users WHERE email=$1', [email]),
    getUserById: id => one('SELECT * FROM users WHERE id=$1', [id]),
    createUser({ email, name, passwordHash, role = 'fan' }) {
      return one(`INSERT INTO users(email,name,password_hash,role,created_at) VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [email, name, passwordHash, role, Date.now()]);
    },
    updateUserAdmin(id, { name, passwordHash }) {
      return one(`UPDATE users SET name=$2, password_hash=$3, role='admin' WHERE id=$1 RETURNING *`, [id, name, passwordHash]);
    },
    async createMatch({ id, title, teamA, teamB }) {
      await pool.query(`INSERT INTO matches(id,title,team_a,team_b,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [id, title, teamA, teamB, Date.now()]);
      remember(await one('SELECT * FROM matches WHERE id=$1', [id]));
      if (!history.has(id)) history.set(id, []);
      return matches.get(id);
    },
    listMatches: () => [...matches.values()],
    getMatch: id => matches.get(id) || null,
    getBalls: id => balls(id).slice(),
    getLastBall: id => balls(id).at(-1),
    ballRange(id) {
      const through = balls(id).at(-1)?.seq ?? matches.get(id).last_seq;
      return { boundary: balls(id).length ? balls(id)[0].seq - 1 : through, through };
    },
    scorePrefix(id, since) {
      return new Map([1, 2].map(i => [i, deriveScoreboard(balls(id).filter(b => b.innings === i && b.seq <= since))]));
    },
    async *ballPages(id, cursor, through, size, limit = Infinity) {
      const rows = balls(id);
      let offset = rows.findIndex(b => b.seq > cursor);
      while (cursor < through && limit > 0) {
        if (rows !== balls(id) || offset < 0) throw new Error('Ball history reset during recovery');
        const page = rows.slice(offset, offset + Math.min(size, limit)).filter(b => b.seq <= through);
        if (!page.length) throw new Error('Missing replay page');
        cursor = page.at(-1).seq;
        offset += page.length;
        limit -= page.length;
        yield page;
      }
    },
    async resetMatch(id) {
      const match = matches.get(id);
      const row = await transaction(pool, async client => {
        await lock(client, match);
        await client.query('DELETE FROM balls WHERE match_id=$1', [id]);
        await client.query('DELETE FROM predictions WHERE match_id=$1', [id]);
        return (await client.query(`UPDATE matches SET current_innings=1,current_over=0,status='live' WHERE id=$1 RETURNING *`, [id])).rows[0];
      });
      history.set(id, []);
      remember(row);
    },
    async persistDelivery(id, ball, progress, total) {
      const match = matches.get(id);
      const seq = Math.max(match.last_seq, balls(id).at(-1)?.seq || 0) + 1;
      const createdAt = Date.now();
      const scored = await transaction(pool, async client => {
        await lock(client, match);
        await client.query(`INSERT INTO balls(match_id,seq,innings,over_number,ball_in_over,batsman,bowler,runs,extras,
          extra_type,wicket,wicket_type,legal,commentary,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [id, seq, ball.innings, ball.over, ball.ballInOver, ball.batsman, ball.bowler, ball.runs, ball.extras,
            ball.extraType, Number(ball.wicket), ball.wicketType, Number(ball.legal), ball.commentary, createdAt]);
        await client.query('UPDATE matches SET last_seq=$2,current_innings=$3,current_over=$4,status=$5 WHERE id=$1',
          [id, seq, progress.currentInnings, progress.currentOver, progress.status]);
        if (total === null) return 0;
        const result = await client.query(`UPDATE predictions SET scored=1, points=CASE bucket
          WHEN '0-5' THEN $4::int WHEN '6-10' THEN $5::int WHEN '11+' THEN $6::int ELSE 0 END
          WHERE match_id=$1 AND innings=$2 AND over_number=$3 AND scored=0`,
          [id, ball.innings, ball.over, ...BUCKETS.map(bucket => pointsForPrediction(bucket, total))]);
        return result.rowCount;
      });
      balls(id).push({ ...ball, seq, createdAt });
      matches.set(id, { ...match, last_seq: seq, current_innings: progress.currentInnings, current_over: progress.currentOver, status: progress.status });
      return { seq, scored };
    },
    async setBallCommentary(id, seq, text) {
      await pool.query('UPDATE balls SET commentary=$3 WHERE match_id=$1 AND seq=$2', [id, seq, text]);
      const ball = balls(id).find(b => b.seq === seq);
      if (ball) ball.commentary = text;
    },
    getPrediction(id, user, innings, over) {
      return one('SELECT *, created_at::float8 AS created_at FROM predictions WHERE match_id=$1 AND user_id=$2 AND innings=$3 AND over_number=$4', [id, user, innings, over]);
    },
    async createPrediction(input) {
      const { matchId, userId, innings, over, bucket } = input;
      const match = matches.get(matchId);
      return transaction(pool, async client => {
        await lock(client, match);
        const result = await client.query(`INSERT INTO predictions(match_id,user_id,innings,over_number,bucket,created_at)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [matchId, userId, innings, over, bucket, Date.now()]);
        return { id: result.rows[0].id, ...input };
      });
    },
    async getLeaderboard(id) {
      return (await pool.query(`SELECT p.user_id AS "userId", u.name, SUM(points)::int AS points,
        COUNT(*) FILTER (WHERE points=10)::int AS correct, COUNT(*)::int AS total
        FROM predictions p JOIN users u ON u.id=p.user_id WHERE match_id=$1 AND scored=1
        GROUP BY p.user_id,u.name ORDER BY points DESC,correct DESC,u.name`, [id])).rows;
    },
    async addChat(input) {
      const { matchId, userId, userName, text } = input;
      const createdAt = Date.now();
      const { id } = await one(`INSERT INTO chat_messages(match_id,user_id,user_name,text,created_at) VALUES($1,$2,$3,$4,$5) RETURNING id`,
        [matchId, userId, userName, text, createdAt]);
      return { id, ...input, createdAt };
    },
    async getChat(id, limit = 50) {
      return (await pool.query(`SELECT id,user_id AS "userId",user_name AS "userName",text,created_at::float8 AS "createdAt"
        FROM chat_messages WHERE match_id=$1 ORDER BY id DESC LIMIT $2`, [id, limit])).rows.reverse();
    },
  };
}

module.exports = { openPool, transaction, createPostgresStore };
