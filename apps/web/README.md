# @cityscape/web

The Phase 0 browser shell (PHASE_0_PLAN T8.1, A0-5, D6, D-24). It boots the simulation in a module
Web Worker and shows, as DOM text only:

- the game clock (`Day 1 · 00:00:00`; `#clock[data-now]` holds game ms),
- speed buttons: pause, 1×, 5×, 600× (`aria-pressed` marks the current one),
- requested speed (`#requested`) and achieved speed from the frames (`#achieved[data-speed]`),
- run state (`#status[data-state]`: starting, running, paused, notice, failed).

No renderer, canvas, Three.js, `presentation` or `ui` package (Phase 5). The worker runs a shell
domain that owns nothing (plan §9.7 J3): the clock, housekeeping and minute hashes run; real domains
come in Phase 1.

| File | Contents |
| --- | --- |
| `index.html` | The page |
| `src/main.ts` | Page entry: starts the worker, a `WorkerClient`, binds the view |
| `src/worker.ts` | Worker entry: `startWorker` with the shell domain |
| `src/clock-view.ts` | Formatting and the DOM text view over small element interfaces (unit-tested in Node) |
| `src/shell-domain.ts` | The empty Phase 0 domain module |
| `e2e/` | Playwright: A0-5 (`app.spec.ts`), dmath and snapshots in Chromium, the harness skeleton |

Imports only `@cityscape/sim-host` (dependency-cruiser `layer-app-web`). Build with `pnpm build`
(type check by `tsc -b` into `dist/tsc`, bundle by Vite into `dist/app`). To look at it locally:
`pnpm --filter @cityscape/web exec vite` or open a static server on `apps/web/dist/app`.
