import { defineConfig } from 'vitest/config';

// The whole platform is involved, so steps wait for real events to flow
// through RabbitMQ. Tests run one after another to keep the logs readable.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
