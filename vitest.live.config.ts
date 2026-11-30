import { defineConfig } from 'vitest/config';

/** Real-network provider tests. Run with `npm run test:live` (needs keys in .env; never part of `npm test`). */
export default defineConfig({
  test: {
    include: ['server/test/live/**/*.live.ts'],
    environment: 'node',
    pool: 'forks',
    testTimeout: 90_000,
    fileParallelism: false,
  },
});
