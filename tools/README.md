# tools/

Version 3 tooling, defined in `docs/architecture/PERFORMANCE_STRATEGY.md` and
`docs/architecture/DEVELOPMENT_ROADMAP.md`:

- `checks/` — guard-rail checks: lint and dependency rules must reject deliberate violations (A0-4).
- `lint/`, `lint-fixtures/` — ESLint setup and the deliberate violations.
- `determinism-diff/` — diagnoses diverging runs from run records (Phase 0 PR H).
- `chrome-determinism/` — runs the toy simulation in a headless Chromium Web Worker and requires the
  same minute hashes as the Node CLI (Phase 0 PR I, T8.2).
- `bench/` — benchmark harness, the G0 suite, relative gates and the M1 Pro reference run
  (`cityscape-bench`, Phase 0 PR J).
