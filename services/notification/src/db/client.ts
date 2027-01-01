import { fileURLToPath } from 'node:url';
import {
  createDatabase as openDatabase,
  runMigrations as migrateDatabase,
  type Logger,
} from '@dashly/node-kit';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

/** A transaction handle, as passed to `db.transaction(async (tx) => ...)`. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either the database or an open transaction; repository functions accept both. */
export type Executor = Database | Transaction;

// Works from src/db (tests) and from dist/db (production): both sit two levels
// below the package root, where the drizzle/ folder lives.
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

// Any fixed number works; it only has to be the same in every replica.
const MIGRATION_LOCK_ID = 860_861;

/** Opens a connection pool and wraps it in Drizzle. */
export function createDatabase(url: string, logger: Logger): { db: Database; pool: pg.Pool } {
  return openDatabase(url, schema, logger);
}

/** Brings the schema up to date, one replica at a time. Runs on every start. */
export function runMigrations(pool: pg.Pool): Promise<void> {
  return migrateDatabase(pool, MIGRATIONS_FOLDER, MIGRATION_LOCK_ID);
}
