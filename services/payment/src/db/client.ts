import { join } from 'node:path';
import {
  createDatabase as openDatabase,
  runMigrations as migrateDatabase,
  type Logger,
} from '@dashly/node-kit';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;
/** A transaction handed to `db.transaction(async (tx) => ...)`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Anything that can run queries: the database or an open transaction. */
export type Executor = Db | Tx;

/** Opens the connection pool and the Drizzle database on top of it. */
export function createDatabase(url: string, logger: Logger): { pool: Pool; db: Db } {
  return openDatabase(url, schema, logger);
}

// Any constant works; it only has to be the same in every replica of this service.
const MIGRATION_LOCK_ID = 840_401;

/** Where the generated SQL migrations live: `drizzle/` next to `src/` and `dist/`. */
export const MIGRATIONS_FOLDER = join(import.meta.dirname, '..', '..', 'drizzle');

/** Applies pending migrations, one replica at a time. */
export function runMigrations(pool: Pool, folder = MIGRATIONS_FOLDER): Promise<void> {
  return migrateDatabase(pool, folder, MIGRATION_LOCK_ID);
}
