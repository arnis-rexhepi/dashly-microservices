import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { Logger } from 'pino';
import type { HealthCheck } from './http/server.js';

/**
 * Opens a Postgres connection pool with the settings every service uses and wraps
 * it in Drizzle with the service's schema.
 */
export function createDatabase<S extends Record<string, unknown>>(
  url: string,
  schema: S,
  logger: Logger,
): { pool: pg.Pool; db: NodePgDatabase<S> } {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    idleTimeoutMillis: 30_000,
    // Fail a request after a few seconds instead of letting it hang while Postgres is away.
    connectionTimeoutMillis: 5_000,
  });
  // Without a listener, an idle client losing its connection crashes the process.
  // The pool drops that client and opens a new one when it is needed.
  pool.on('error', (err) => logger.warn({ err }, 'idle postgres client failed'));
  return { pool, db: drizzle({ client: pool, schema }) };
}

/**
 * Applies the SQL migrations in `folder` that have not run yet. A Postgres
 * advisory lock makes replicas that start at the same time wait for each other
 * instead of running the same migration twice. `lockId` can be any number, as
 * long as every replica of a service uses the same one.
 */
export async function runMigrations(pool: pg.Pool, folder: string, lockId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [lockId]);
    try {
      await migrate(drizzle({ client }), { migrationsFolder: folder });
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockId]);
    }
  } finally {
    client.release();
  }
}

/** A readiness check that passes when Postgres answers a trivial query. */
export function postgresCheck(pool: Pick<pg.Pool, 'query'>): HealthCheck {
  return async () => {
    await pool.query('SELECT 1');
  };
}
