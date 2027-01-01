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
    environment: 'node',
    // Integration tests share one throwaway database, so run files one by one.
    fileParallelism: false,
  },
});
