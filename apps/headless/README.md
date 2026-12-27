# @cityscape/headless

The `cityscape` command line (SIMULATION_DESIGN.md §10; PHASE_0_PLAN.md T7.1). Runs the simulation
without a renderer, browser or UI: the test-only toy domain from `@cityscape/testkit` (D5), or with
`--city` the city of `packs/core/pack.json`.
Imports only `@cityscape/sim-host` and `@cityscape/testkit` (ARCHITECTURE.md §5.1).

Build first (`pnpm build`), then `node apps/headless/dist/src/main.js <command>`.

| Command | What it does |
| --- | --- |
| `run` | One headless run from game time 0. Stdout: deterministic JSON summary (seed, config id, final time, state hash, per-domain hashes, event/message/micro counts). Stderr: wall-clock timing. `--record` writes the run record (NDJSON hash history) for `tools/determinism-diff` |
| `verify --determinism` | A0-1: two runs in this process; N separate Node processes (`run --record`); save part-way, restore into fresh modules, continue. Compares every game-minute hash. Exit 0 pass, 1 fail |
| `bench` | Benchmark entry point: suites `toy-smoke`, `toy-hour`, `toy-meso-hour`, `toy-day`; JSON with `deterministic` (hashes, counts; checked equal per iteration) apart from `timing` (wall ms) and `machine`. The G0 suite is `tools/bench` (`cityscape-bench`, plan §9.8 K1) |
| `probe` | Re-runs a spec and prints hash detail at given game ms as a run record: the probe contract `determinism-diff --bisect` uses |

Run options (shared): `--seed <u32>` (42), `--city` (the city instead of the toy; it refuses `--agents`,
`--no-micro` and `--synthetic-rows`), `--character <id> --size <id>` (with `--city`: a generated city of `packs/cities`), `--agents <n>` (10,000), `--no-micro`,
`--synthetic-rows <n>`, `--log <ndjson>` (replay a command log, such as rain in the city), `--invariants <minutes>`,
`--inject <t>:<store>.<column>[@<row>]` (debug: add 1 to one cell at the owning domain's first event
at or after game ms `t`, to create a known divergence). Durations: `--hours` or `--minutes`.

Examples:

```sh
cityscape run --seed 7 --hours 2 --record a.ndjson --detail columns --detail-every 10
cityscape run --minutes 30 --speed 600          # paced; same hashes as unpaced
cityscape verify --determinism                  # 10k agents, 2 game hours (PR tier)
cityscape verify --determinism --hours 72 --save-at 2160   # nightly: 3 days, save day 2 12:00
cityscape run --city --seed 1 --hours 24        # one Monday of the city
cityscape verify --determinism --city --hours 168   # a week, saved on Thursday at noon (PR tier)
cityscape run --city --character old-town --size town --hours 24   # a day in a generated town
cityscape bench --suite toy-day --iterations 5
cityscape probe --seed 7 --at 1200000,1234598 --detail columns
```

Exit codes: 0 success; 1 a check failed or the simulation stopped with an error (for example an
invariant violation with `--invariants`); 2 usage error (bad option, unreadable file).

## verify --determinism

1. **same-process** — runs A and B built from the same spec, every minute hash compared.
2. **cross-process** — `--processes` (default 2) children `node main.js run … --record <tmp>/process-i.ndjson`
   started concurrently; each record must equal run A minute by minute. Children are tracked, killed
   on `--timeout` and when the parent exits; temporary records are deleted on success and kept (path
   in the report) on failure.
3. **save-load** — a third run saves 12.345 s into minute `--save-at` (default: half way) with its
   command log, the snapshot is restored into freshly built modules, and the minutes before and after
   must equal run A.

On a mismatch the report gives the first divergent minute (`d<day> hh:mm:ss.mmm` and ms), both
hashes, the last equal minute, the differing domains and the commands that reproduce both sides,
ending with `determinism-diff a.ndjson b.ndjson --bisect`.
