# apps/

Version 3 entry points, defined in `docs/architecture/ARCHITECTURE.md`:

- `headless/` — the `cityscape` CLI: `run`, `verify --determinism`, `bench`, `probe` (Phase 0 PR H).
- `web/` — the browser application (so far only its Playwright harness, `e2e/`; the app and worker host come in PR I).
