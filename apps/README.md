# apps/

Version 3 entry points, defined in `docs/architecture/ARCHITECTURE.md`:

- `headless/` — the `cityscape` CLI: `run`, `verify --determinism`, `bench`, `probe` (Phase 0 PR H).
- `web/` — the Phase 0 browser shell: boots the simulation worker and shows the game clock, speed buttons (pause, 1×, 5×, 600×) and achieved speed as DOM text (PR I). Playwright tests in `e2e/`.
