# @cityscape/chrome-determinism

T8.2 / SD-2 / P0-9: the toy simulation run in headless Chromium, inside a Web Worker through the
same `WorkerHost` as the browser shell, must produce exactly the minute hashes of the Node headless
CLI.

How the check works (`e2e/determinism.spec.ts`, Playwright project `chrome-determinism`):

1. `node apps/headless/dist/src/main.js run --seed S --agents N --minutes M --record node.ndjson`.
2. The harness page (`index.html`, `src/page.ts`) starts `src/worker.ts` with the same
   parameters (worker `name` = JSON), which simulates unpaced to `M` minutes (`runUntil`) and
   keeps every minute checkpoint. The page returns the worker's config, checkpoints and final
   column-level hash detail.
3. The browser result is written as a run record (`chrome.ndjson`, config and id from the browser)
   and `tools/determinism-diff` must answer `IDENTICAL` (every minute present in both, both complete).
4. On a mismatch the test fails with the diff report (earliest divergent minute, domain), the
   domains / stores / columns whose hashes differ at the end (from `cityscape probe --detail
   columns`), the folder holding both records, and the commands that reproduce each side.

A self-test makes the browser run diverge on purpose (one toy `poke` command) and checks that the
report names the minute, domain, store and column.

Three more tests compare the city (`--city`, seed 1, four days), a town with cars (`--character garden-suburb --size town`, one day) and a
city with several lines (`--character grid-city --size city`, until 09:00, with an hour of rain) in the same way. The last two build
the world of `packs/core/pack.json`, and the generated cities of `packs/cities/pack.json`, in the page and in Node, and
compare the world hashes. The golden values are in `packages/sim-host/test/world.test.ts` and
`packages/worldgen/test/city.test.ts`.

| Variable | Default | |
| --- | --- | --- |
| `CHROME_DETERMINISM_SEED` | 42 | u32 |
| `CHROME_DETERMINISM_AGENTS` | 10000 | toy agents |
| `CHROME_DETERMINISM_MINUTES` | 120 | PR tier; nightly uses 4320 (3 game days) |
| `CHROME_DETERMINISM_MICRO` | 1 | 0 = `--no-micro` |
| `CHROME_DETERMINISM_TIMEOUT_MS` | 600000 | test timeout |

Run locally after `pnpm build`:

```sh
pnpm exec playwright test --project chrome-determinism
CHROME_DETERMINISM_MINUTES=4320 pnpm exec playwright test --project chrome-determinism
```

This tool may use `@cityscape/testkit` (tools are not runtime code, D5); `apps/web` may not.
