import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // `pnpm test:coverage` measures every source file, including ones no test loads.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'lcov'],
    },
    // Integration tests create and drop their own database, which takes a moment.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
