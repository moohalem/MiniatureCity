// ESLint flat config for the Cityscape 3 workspace.
//
// Layer-scoped bans implement ARCHITECTURE.md §5 rule 5 and ADR-009 (determinism):
// code in L0–L2 (foundation, world and simulation domains) and the test-only toy domain must
// not read wall time, schedule on the host event loop, touch the DOM, use non-deterministic
// randomness, use transcendental Math functions (use kernel/dmath), or iterate Map/Set whose
// insertion order is not deterministic by construction (use kernel collections).
//
// All rules here are syntactic; no type-aware linting is used (see tools/lint/README.md).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/** Packages whose src/ must be deterministic: L0, L1, L2 (ARCHITECTURE.md §5.1) + testkit (plan D5). */
export const DETERMINISTIC_PACKAGES = [
  // L0 foundation
  'kernel', 'data', 'contracts', 'protocol',
  // L1 world
  'world', 'worldgen',
  // L2 simulation domains
  'environment', 'facilities', 'citizens', 'mobility', 'economy', 'cityevents', 'emergency',
  // test-only toy domain (PHASE_0_PLAN.md §9 D5)
  'testkit',
];

const deterministicSrc = DETERMINISTIC_PACKAGES.map((p) => `packages/${p}/src/**/*.ts`);
const fixtureFiles = ['tools/lint-fixtures/eslint/**/*.ts'];

/** Transcendental Math functions are not bit-exact across engines (SIMULATION_DESIGN.md §7.3). */
const BANNED_MATH = [
  'random',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'pow', 'cbrt', 'hypot',
];

const wallClockAndHost = [
  { name: 'Date', message: 'Wall-clock time is banned in simulation code. Use SimTime (SIMULATION_DESIGN.md §2.1).' },
  { name: 'performance', message: 'Timing belongs in sim-host, never in L0–L2 (PERFORMANCE_STRATEGY.md §8).' },
  { name: 'setTimeout', message: 'Host timers are banned in simulation code. Schedule a DES event (SIMULATION_DESIGN.md §3).' },
  { name: 'setInterval', message: 'Host timers are banned in simulation code. Use scheduler.every (SIMULATION_DESIGN.md §3.2).' },
  { name: 'setImmediate', message: 'Host timers are banned in simulation code.' },
  { name: 'clearTimeout', message: 'Host timers are banned in simulation code.' },
  { name: 'clearInterval', message: 'Host timers are banned in simulation code.' },
  { name: 'queueMicrotask', message: 'Host scheduling is banned in simulation code.' },
  { name: 'requestAnimationFrame', message: 'Frame timing is presentation-only (ARCHITECTURE.md §5 rule 5).' },
  { name: 'window', message: 'DOM globals are banned in L0–L2 (ARCHITECTURE.md §5 rule 5).' },
  { name: 'document', message: 'DOM globals are banned in L0–L2 (ARCHITECTURE.md §5 rule 5).' },
  { name: 'navigator', message: 'DOM globals are banned in L0–L2 (ARCHITECTURE.md §5 rule 5).' },
  { name: 'self', message: 'Worker/DOM globals are banned in L0–L2; only sim-host talks to the worker scope.' },
  { name: 'globalThis', message: 'globalThis would bypass the determinism bans.' },
  { name: 'console', message: 'Use kernel/log; no console.* in domains (ARCHITECTURE.md §11).' },
  { name: 'process', message: 'Node globals are banned in L0–L2; the simulation must run unchanged in a browser worker.' },
  { name: 'crypto', message: 'crypto randomness is non-deterministic. Use kernel/rng (ADR-008).' },
  { name: 'Intl', message: 'Locale-dependent behaviour is banned in simulation code.' },
  { name: 'WeakRef', message: 'GC-dependent behaviour is banned (SIMULATION_DESIGN.md §7.2).' },
  { name: 'FinalizationRegistry', message: 'GC-dependent behaviour is banned (SIMULATION_DESIGN.md §7.2).' },
];

const unorderedCollections = [
  { name: 'Map', message: 'Use kernel collections (DetMap) so iteration order is deterministic (SIMULATION_DESIGN.md §7.2).' },
  { name: 'Set', message: 'Use kernel collections (HandleSet) so iteration order is deterministic (SIMULATION_DESIGN.md §7.2).' },
  { name: 'WeakMap', message: 'GC/identity-dependent behaviour is banned (SIMULATION_DESIGN.md §7.2).' },
  { name: 'WeakSet', message: 'GC/identity-dependent behaviour is banned (SIMULATION_DESIGN.md §7.2).' },
];

const NODE_BUILTINS = [
  'fs', 'fs/promises', 'path', 'os', 'crypto', 'child_process', 'worker_threads', 'perf_hooks',
  'timers', 'timers/promises', 'process', 'util', 'url', 'http', 'https', 'net', 'stream', 'zlib',
];

const restrictedImports = {
  paths: NODE_BUILTINS.map((name) => ({
    name,
    message: 'Node built-ins are banned in L0–L2; the simulation must run unchanged in a browser worker.',
  })),
  patterns: [
    { group: ['node:*'], message: 'Node built-ins are banned in L0–L2; the simulation must run unchanged in a browser worker.' },
    { group: ['three', 'three/*'], message: 'Rendering is presentation-only; three is banned in L0–L2 (ARCHITECTURE.md §5 rule 5).' },
    { group: ['**/assets/**'], message: 'Code must not import from assets/ (ASSET_AUDIT.md separation rules).' },
  ],
};

const restrictedSyntax = [
  {
    selector: "BinaryExpression[operator='**']",
    message: 'The ** operator is Math.pow and not bit-exact across engines. Use kernel/dmath (ADR-009).',
  },
  {
    selector: "AssignmentExpression[operator='**=']",
    message: 'The **= operator is Math.pow and not bit-exact across engines. Use kernel/dmath (ADR-009).',
  },
];

const deterministicRules = {
  'no-restricted-globals': ['error', ...wallClockAndHost, ...unorderedCollections],
  'no-restricted-properties': [
    'error',
    ...BANNED_MATH.map((property) => ({
      object: 'Math',
      property,
      message:
        property === 'random'
          ? 'Math.random is non-deterministic. Use kernel/rng (ADR-008).'
          : `Math.${property} is not bit-exact across engines. Use kernel/dmath (ADR-009).`,
    })),
    { object: 'Date', property: 'now', message: 'Wall-clock time is banned in simulation code.' },
  ],
  'no-restricted-imports': ['error', restrictedImports],
  'no-restricted-syntax': ['error', ...restrictedSyntax],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'test-results/**',
      'playwright-report/**',
      'bench-results/**',
      'assets/**',
      // Deliberate violations; linted only by tools/checks, which expects them to FAIL.
      'tools/lint-fixtures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { module: 'writable', require: 'readonly', __dirname: 'readonly' },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    name: 'cityscape/deterministic-layers',
    files: [...deterministicSrc, ...fixtureFiles],
    rules: deterministicRules,
  },
  {
    // sim-host core (composition, advance loop, pacing logic, host protocol boundary) follows the
    // same determinism rules; only the host adapters may read wall time or use host timers
    // (SIMULATION_DESIGN.md §2.2, PHASE_0_PLAN.md §9.5 H9).
    name: 'cityscape/sim-host-core',
    files: ['packages/sim-host/src/**/*.ts'],
    ignores: ['packages/sim-host/src/node-host.ts', 'packages/sim-host/src/worker-host.ts', 'packages/sim-host/src/worker-entry.ts'],
    rules: deterministicRules,
  },
  {
    // Kernel collections are the one place allowed to build on Map/Set, because they define a
    // deterministic order by construction (SIMULATION_DESIGN.md §7.2).
    name: 'cityscape/kernel-collections',
    files: ['packages/kernel/src/collections/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...wallClockAndHost],
    },
  },
);
