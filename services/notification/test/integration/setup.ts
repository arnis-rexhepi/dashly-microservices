import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase, runMigrations, type Database } from '../../src/db/client.js';
import { silentLogger } from '../helpers.js';

/**
 * A fresh database for one test file, created with the admin connection in
 * TEST_DATABASE_URL (for example postgres://postgres:…@localhost:5435/postgres),
 * migrated, and dropped afterwards so no test data stays behind.
 */
export async function createTestDatabase(
  adminUrl: string,
): Promise<{ db: Database; drop: () => Promise<void> }> {
  const name = `notification_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const { db, pool } = createDatabase(url.toString(), silentLogger);
  await runMigrations(pool);

  return {
    db,
    drop: async () => {
      await pool.end();
      const cleanup = new pg.Client({ connectionString: adminUrl });
      await cleanup.connect();
      await cleanup.query(`drop database if exists ${name} with (force)`);
      await cleanup.end();
    },
  };
}

/** Polls until `check` stops throwing, for things that happen asynchronously. */
export async function eventually<T>(check: () => Promise<T> | T, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
