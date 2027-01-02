import { defineConfig } from 'vitest/config';

// One config for the workspace (ADR-026). Unit and property tests run on every PR; nightly runs
// the property project with FC_NUM_RUNS raised (see .github/workflows/nightly.yml).
const numRuns = Number(process.env['FC_NUM_RUNS'] ?? '1000');
// Property tests scale with FC_NUM_RUNS, so their timeout does too: 0.3 ms per run, never below the
// 5 s default. PR tier (1000 runs) keeps 5 s; nightly (100 000 runs) gets 30 s. Measured at 100k on
// ubuntu-latest: slowest property test without its own timeout 5.9 s (≈ 60 µs per run, dominated by
// building fresh stores/schedulers per run), so 30 s leaves 5× headroom and still catches a real
// slowdown. Tests with their own budget (snapshot.property.test.ts) keep it. Unit tests stay at 5 s.
const propertyTimeout = Math.max(5_000, Math.ceil(numRuns * 0.3));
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
          exclude: ['**/*.property.test.ts', '**/week.test.ts', '**/ninety-days.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        // On its own, because `pnpm test:coverage` leaves it out: coverage makes it three times slower, and it covers nothing new.
        extends: true,
        test: { name: 'week', include: ['packages/sim-host/test/week.test.ts'] },
      },
      {
        // Half an hour for each city: every Saturday, or by hand.
        extends: true,
        test: { name: 'ninety-days', include: ['packages/sim-host/test/ninety-days.test.ts'] },
      },
      {
        extends: true,
        test: {
          name: 'property',
          include: testRoots.map((r) => `${r}/*.property.test.ts`),
          exclude: ['**/node_modules/**', '**/dist/**'],
          setupFiles: ['./vitest.fast-check.ts'],
          env: { FC_NUM_RUNS: String(numRuns) },
          testTimeout: propertyTimeout,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts', 'tools/checks/src/**/*.ts', 'tools/determinism-diff/src/**/*.ts', 'tools/chrome-determinism/src/**/*.ts', 'tools/bench/src/**/*.ts', 'tools/contacts/src/**/*.ts'],
      // Browser-only parts (worker and page scripts, and the view that needs WebGL) are covered by the Playwright tests.
      exclude: ['**/cli.ts', '**/index.ts', '**/main.ts', 'apps/web/src/worker.ts', 'packages/presentation/src/view.ts', 'apps/web/src/measure.ts', 'tools/chrome-determinism/src/page.ts', 'tools/chrome-determinism/src/worker.ts'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        // PHASE_0_PLAN.md T0.4: kernel ≥ 90% lines. Applies as soon as packages/kernel exists (PR B).
        'packages/kernel/src/**/*.ts': { lines: 90 },
        'packages/contracts/src/**/*.ts': { lines: 90 },
        'packages/world/src/**/*.ts': { lines: 90 },
        'packages/worldgen/src/**/*.ts': { lines: 90 },
        'packages/facilities/src/**/*.ts': { lines: 90 },
        'packages/economy/src/**/*.ts': { lines: 90 },
        'packages/cityevents/src/**/*.ts': { lines: 90 },
        'packages/citizens/src/**/*.ts': { lines: 90 },
        'packages/mobility/src/**/*.ts': { lines: 90 },
        'packages/data/src/**/*.ts': { lines: 90 },
        'packages/protocol/src/**/*.ts': { lines: 90 },
        'packages/sim-host/src/**/*.ts': { lines: 90 },
        'packages/presentation/src/**/*.ts': { lines: 90 },
        'packages/testkit/src/**/*.ts': { lines: 90 },
        'tools/checks/src/**/*.ts': { lines: 90 },
        'apps/headless/src/**/*.ts': { lines: 90 },
        'tools/determinism-diff/src/**/*.ts': { lines: 90 },
        'apps/web/src/**/*.ts': { lines: 90 },
        'tools/chrome-determinism/src/**/*.ts': { lines: 90 },
        'tools/bench/src/**/*.ts': { lines: 90 },
        'tools/contacts/src/**/*.ts': { lines: 90 },
      },
    },
  },
});
