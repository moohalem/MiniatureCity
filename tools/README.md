# tools/

Version 3 tooling, defined in `docs/architecture/PERFORMANCE_STRATEGY.md` and
`docs/architecture/DEVELOPMENT_ROADMAP.md`:

- `checks/` — guard-rail checks: lint and dependency rules must reject deliberate violations (A0-4).
- `lint/`, `lint-fixtures/` — ESLint setup and the deliberate violations.
- `determinism-diff/` — diagnoses diverging runs from run records (Phase 0 PR H).
- `bench/` — benchmark harness (Phase 0 PR J).
