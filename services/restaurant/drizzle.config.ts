import { defineConfig } from 'drizzle-kit';

// Only `pnpm db:generate` reads this file; it compares the schema with the
// previous migrations and writes new SQL to drizzle/. No database is needed.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
