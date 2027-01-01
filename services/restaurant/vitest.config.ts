import swc from 'unplugin-swc';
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
    // Integration tests share one throwaway database, so files run one at a time.
    fileParallelism: false,
    testTimeout: 15_000,
  },
  plugins: [
    // Vitest's default transformer (esbuild) does not emit decorator metadata,
    // which Nest needs for dependency injection; SWC does.
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
});
