import { defineConfig } from 'vitest/config';

// One config for the workspace (ADR-026). Unit and property tests run on every PR; nightly runs
// the property project with FC_NUM_RUNS raised (see .github/workflows/nightly.yml).
const numRuns = Number(process.env['FC_NUM_RUNS'] ?? '1000');
const testRoots = ['packages', 'apps', 'tools'].map((d) => `${d}/*/test/**`);

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: testRoots.map((r) => `${r}/*.test.ts`),
          exclude: ['**/*.property.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'property',
          include: testRoots.map((r) => `${r}/*.property.test.ts`),
          exclude: ['**/node_modules/**', '**/dist/**'],
          setupFiles: ['./vitest.fast-check.ts'],
          env: { FC_NUM_RUNS: String(numRuns) },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts', 'tools/checks/src/**/*.ts', 'tools/determinism-diff/src/**/*.ts', 'tools/chrome-determinism/src/**/*.ts', 'tools/bench/src/**/*.ts'],
      // Browser-only entry points (worker and page scripts) are covered by the Playwright tests.
      exclude: ['**/cli.ts', '**/index.ts', '**/main.ts', 'apps/web/src/worker.ts', 'tools/chrome-determinism/src/page.ts', 'tools/chrome-determinism/src/toy-worker.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        // PHASE_0_PLAN.md T0.4: kernel ≥ 90% lines. Applies as soon as packages/kernel exists (PR B).
        'packages/kernel/src/**/*.ts': { lines: 90 },
        'packages/contracts/src/**/*.ts': { lines: 90 },
        'packages/data/src/**/*.ts': { lines: 90 },
        'packages/protocol/src/**/*.ts': { lines: 90 },
        'packages/sim-host/src/**/*.ts': { lines: 90 },
        'packages/testkit/src/**/*.ts': { lines: 90 },
        'tools/checks/src/**/*.ts': { lines: 90 },
        'apps/headless/src/**/*.ts': { lines: 90 },
        'tools/determinism-diff/src/**/*.ts': { lines: 90 },
        'apps/web/src/**/*.ts': { lines: 90 },
        'tools/chrome-determinism/src/**/*.ts': { lines: 90 },
        'tools/bench/src/**/*.ts': { lines: 90 },
      },
    },
  },
});
