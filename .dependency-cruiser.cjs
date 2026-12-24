// dependency-cruiser rules for Cityscape 3 (ARCHITECTURE.md §5 rules 1–4, §5.1; ADR-001).
//
// The full layer graph is declared now, including packages that do not exist yet, so a package
// added in a later phase is constrained from its first commit (PHASE_0_PLAN.md T0.3). No package is
// created just to satisfy this file.
//
// Paths are matched relative to the directory depcruise runs in (the repository root, or a
// fixture tree in tools/lint-fixtures/deps that mirrors it).

/** L0 foundation and L1 world, which every L2 domain may use (§5.1: L2 --> W, D, CT; W --> K). */
const DOMAIN_BASE = ['kernel', 'data', 'contracts', 'world'];

/** L2 simulation domains. */
const DOMAINS = [
  'environment', 'facilities', 'citizens', 'mobility', 'economy', 'cityevents', 'emergency',
];

/**
 * Allowed compile-time dependencies per package (besides itself). Arrows from ARCHITECTURE.md §5.1.
 * A domain-to-domain arrow means "may call the public API (ports.ts) of"; that is enforced
 * separately by `domain-ports-only`.
 */
const ALLOWED = {
  // L0 foundation (§5 rule 4: kernel imports nothing; protocol only kernel; contracts also types
  // from data and world, which the domain contract mentions)
  kernel: [],
  contracts: ['kernel', 'data', 'world'],
  protocol: ['kernel'],
  data: ['kernel'],
  // L1 world
  world: ['kernel'],
  worldgen: ['world', 'data', 'kernel'],
  // L2 domains (§5.1 edges; §5 rule 2: economy and cityevents import no other domain)
  environment: [...DOMAIN_BASE],
  cityevents: [...DOMAIN_BASE, 'environment'],
  economy: [...DOMAIN_BASE],
  facilities: [...DOMAIN_BASE, 'cityevents', 'environment'],
  mobility: [...DOMAIN_BASE, 'facilities', 'economy', 'cityevents', 'environment'],
  citizens: [...DOMAIN_BASE, 'mobility', 'facilities', 'economy', 'cityevents'],
  emergency: [...DOMAIN_BASE, 'cityevents', 'mobility', 'facilities'],
  // L3 hosting & presentation (§5.1: HOST --> L2 & WG & P; §5 rule 3 for presentation and ui)
  'sim-host': ['kernel', 'data', 'contracts', 'protocol', 'world', 'worldgen', ...DOMAINS],
  presentation: ['world', 'protocol'],
  ui: ['protocol'],
  // Test-only toy domain (PHASE_0_PLAN.md §9 D5): implements DomainModule from sim-host.
  testkit: ['kernel', 'data', 'contracts', 'protocol', 'sim-host'],
};

/** Applications (§5.1 L4: WEB --> HOST & PRES & UI; HL --> HOST; D5: headless may use testkit). */
const APPS_ALLOWED = {
  web: ['sim-host', 'presentation', 'ui'],
  headless: ['sim-host', 'testkit'],
};

const alt = (names) => names.map((n) => n.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')).join('|');

const layerRules = Object.entries(ALLOWED).flatMap(([pkg, allowed]) => [
  {
    name: `layer-${pkg}`,
    comment: `packages/${pkg}/src may import only: ${allowed.length ? allowed.join(', ') : '(nothing in the project)'} (ARCHITECTURE.md §5.1).`,
    severity: 'error',
    from: { path: `^packages/${pkg}/src/` },
    to: {
      path: '^(packages|apps|tools)/',
      pathNot: `^packages/(${alt([pkg, ...allowed])})/`,
    },
  },
  {
    name: `layer-${pkg}-tests`,
    comment: `Tests of ${pkg} follow the same layering, and may also use testkit (PHASE_0_PLAN.md §9 D5).`,
    severity: 'error',
    from: { path: `^packages/${pkg}/test/` },
    to: {
      path: '^(packages|apps|tools)/',
      pathNot: `^packages/(${alt([pkg, ...allowed, 'testkit'])})/`,
    },
  },
]);

const appRules = Object.entries(APPS_ALLOWED).map(([app, allowed]) => ({
  name: `layer-app-${app}`,
  comment: `apps/${app} may import only: ${allowed.join(', ')} (ARCHITECTURE.md §5.1).`,
  severity: 'error',
  from: { path: `^apps/${app}/` },
  to: {
    path: '^(packages|apps|tools)/',
    pathNot: `^(apps/${app}/|packages/(${alt(allowed)})/)`,
  },
}));

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'No dependency cycles (ARCHITECTURE.md §5 rule 1).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    ...layerRules,
    ...appRules,
    {
      name: 'domain-ports-only',
      comment:
        'A domain may use another domain only through its ports.ts (ARCHITECTURE.md §5 rule 2). ' +
        'Layer rules decide WHICH domains; this rule decides WHAT may be imported from them.',
      severity: 'error',
      from: { path: `^packages/(${alt(DOMAINS)})/` },
      to: {
        path: `^packages/(${alt(DOMAINS)})/`,
        pathNot: ['^packages/$1/', '^packages/[^/]+/src/ports\\.ts$'],
      },
    },
    {
      name: 'not-to-testkit-from-runtime',
      comment: 'testkit is test-only: importable from tests, apps/headless and tools (PHASE_0_PLAN.md §9 D5).',
      severity: 'error',
      from: { path: '^(packages|apps)/', pathNot: ['^packages/[^/]+/test/', '^apps/headless/', '^packages/testkit/'] },
      to: { path: '^packages/testkit/' },
    },
    {
      name: 'not-to-test-from-runtime',
      comment:
        'Runtime code (package src/, apps outside e2e/) must not import test-only code: any ' +
        'packages/*/test/ or apps/*/e2e/ path. Layer rules permit whole packages, so this rule closes ' +
        'that gap. Package tests may still import runtime sources and testkit.',
      severity: 'error',
      from: { path: '^(packages|apps)/[^/]+/', pathNot: '^(packages/[^/]+/test|apps/[^/]+/e2e)/' },
      to: { path: '^(packages/[^/]+/test|apps/[^/]+/e2e)/' },
    },
    {
      name: 'not-to-assets',
      comment: 'Code never imports from assets/ (docs/v2-audit/ASSET_AUDIT.md separation rules).',
      severity: 'error',
      from: {},
      to: { path: '(^|/)assets/' },
    },
    {
      name: 'not-to-unresolvable',
      comment: 'Every import must resolve (catches typos and missing packages).',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-non-package-json',
      comment: 'npm dependencies must be declared in the importing package.json.',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|dist|coverage)/|^tools/lint-fixtures/|^tools/lint/' },
    tsPreCompilationDeps: true,
    // tsconfig-aware resolution maps NodeNext ".js" specifiers to their ".ts" sources.
    tsConfig: { fileName: require('node:path').join(__dirname, 'tsconfig.base.json') },
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      // "source" resolves workspace packages to their TypeScript sources.
      conditionNames: ['source', 'import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
