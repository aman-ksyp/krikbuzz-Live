'use strict';

const { DatabaseSync } = require('node:sqlite');
const { postgresSchema } = require('../src/db');
const { openPool, transaction } = require('../src/postgres');

const tables = ['users', 'matches', 'balls', 'predictions', 'chat_messages'];

async function migrate(dbPath, url) {
  const pool = openPool(url);
  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    source.exec('BEGIN');
    return await transaction(pool, async client => {
      await client.query(postgresSchema);
      await client.query(`LOCK TABLE ${tables.join(',')} IN ACCESS EXCLUSIVE MODE NOWAIT`);
      const counts = {};
      for (const table of tables) {
        const target = await client.query(`SELECT * FROM ${table} LIMIT 1`);
        if (target.rowCount) throw new Error(`Target ${table} is not empty`);
        const columns = target.fields.map(field => field.name);
        const sourceColumns = source.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
        if (columns.length !== sourceColumns.length || !columns.every(c => sourceColumns.includes(c) && /^[a-z_]+$/.test(c))) {
          throw new Error(`Incompatible schema for ${table}`);
        }
        const expected = source.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
        const rows = source.prepare(`SELECT * FROM ${table} ORDER BY id`).iterate();
        const batch = [];
        async function flush() {
          const params = [];
          const values = batch.map(row => `(${columns.map(c => '$' + params.push(row[c])).join(',')})`);
          await client.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${values.join(',')}`, params);
          batch.length = 0;
        }
        for (const row of rows) {
          batch.push(row);
          if (batch.length === 250) await flush();
        }
        if (batch.length) await flush();
        const { rows: [result] } = await client.query(`SELECT COUNT(*) AS n FROM ${table}`);
        if (Number(result.n) !== expected) throw new Error(`Count mismatch for ${table}`);
        counts[table] = expected;
        if (table !== 'matches') {
          const maxId = source.prepare(`SELECT COALESCE(MAX(id),0) AS id FROM ${table}`).get().id;
          const previous = source.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(table)?.seq || 0;
          const next = Math.max(maxId, previous) + 1;
          if (!Number.isSafeInteger(next)) throw new Error('Invalid sequence');
          await client.query(`ALTER SEQUENCE ${table}_id_seq RESTART WITH ${next}`);
        }
      }
      return counts;
    });
  } finally {
    source.close();
    await pool.end();
  }
}

if (require.main === module) {
  const path = require('node:path');
  migrate(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'krikbuzz.db'), process.env.DATABASE_URL)
    .then(counts => console.log('Verified and committed row counts:', counts))
    .catch(err => {
      console.error('Import failed. Check source, empty target and connection.', err.code || err.name);
      process.exitCode = 1;
    });
}

module.exports = { migrate };
