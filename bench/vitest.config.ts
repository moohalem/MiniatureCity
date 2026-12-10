import { defineConfig } from 'vitest/config';

// Headless benchmarks: `npm run bench`. Not part of `npm test`.
export default defineConfig({
  test: { environment: 'node', include: ['bench/**/*.bench.test.ts'], testTimeout: 600000 },
});
