import { defineConfig } from 'drizzle-kit';

// Only `pnpm db:generate` uses this file: it diffs src/db/schema.ts against the
// migrations in drizzle/ and writes a new SQL file. The service applies them at startup.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
