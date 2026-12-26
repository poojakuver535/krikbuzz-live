// One SQL dialect, two drivers: real Postgres when DATABASE_URL is set, and
// PGlite (Postgres compiled to WebAssembly) for local development and tests.
import { mkdirSync, readFileSync } from 'node:fs';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

/** Returns { query(sql, params), tx(fn), close() }. fn receives its own query(). */
export async function openDb(config) {
  const db = config.databaseUrl ? await openPostgres(config) : await openPglite(config);
  await db.migrate();
  return db;
}

async function openPostgres({ databaseUrl, databaseSsl }) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 10_000,
    ...(databaseSsl ? { ssl: true } : {}),
  });
  // An idle connection dropped by the server must not crash the process.
  pool.on('error', (error) => console.error('postgres pool:', error.message));

  async function tx(fn) {
    const client = await pool.connect();
    let broken;
    try {
      await client.query('BEGIN');
      const result = await fn((sql, params) => client.query(sql, params));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((e) => { broken = e; });
      throw error;
    } finally {
      client.release(broken);
    }
  }
  return {
    query: (sql, params) => pool.query(sql, params),
    tx,
    // The advisory lock stops two instances creating the tables at the same time.
    migrate: () => tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(4201)');
      await q(schema);
    }),
    close: () => pool.end(),
  };
}

async function openPglite({ pgliteDir }) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (!pgliteDir.startsWith('memory://')) mkdirSync(pgliteDir, { recursive: true });
  const lite = await PGlite.create(pgliteDir);
  // PGlite reports changed rows as affectedRows; pg calls it rowCount.
  const wrap = async (promise) => {
    const result = await promise;
    return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
  };
  return {
    query: (sql, params) => wrap(lite.query(sql, params)),
    tx: (fn) => lite.transaction((t) => fn((sql, params) => wrap(t.query(sql, params)))),
    migrate: () => lite.exec(schema),
    close: () => lite.close(),
  };
}
