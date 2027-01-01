import { fileURLToPath } from 'node:url';
import {
  createDatabase as openDatabase,
  runMigrations as migrateDatabase,
  type Logger,
} from '@dashly/node-kit';
import type { NodePgDatabase, NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import * as schema from './schema.js';

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema>;
/** The database or an open transaction: repositories accept either. */
export type Executor = PgDatabase<NodePgQueryResultHKT, Schema>;

/** Opens the connection pool and wraps it in Drizzle. */
export function createDatabase(url: string, logger: Logger): { pool: pg.Pool; db: Database } {
  return openDatabase(url, schema, logger);
}

// Works from src/db (tests) and from dist/db (the built service): both sit two
// levels below the package root, where the drizzle/ folder lives.
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

// Any fixed number works; it only has to be the same in every replica.
const MIGRATION_LOCK_ID = 850_851;

/** Applies the SQL migrations in drizzle/ that have not run yet, one replica at a time. */
export function runMigrations(pool: pg.Pool): Promise<void> {
  return migrateDatabase(pool, MIGRATIONS_FOLDER, MIGRATION_LOCK_ID);
}
