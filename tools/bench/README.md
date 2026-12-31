# @cityscape/bench

Benchmark harness and the G0 suite (PHASE_0_PLAN T9.1, T9.2, §7; PERFORMANCE_STRATEGY §8, §9,
§12). CLI: `cityscape-bench` (`tools/bench/dist/src/main.js`, after `pnpm build`).

```sh
pnpm bench run --suite g0              # full G0 suite → bench-results/local/<date>-<sha>.json
pnpm bench:smoke                        # small sizes, what PR CI runs (no gate)
pnpm bench compare a.json b.json        # relative gate: exit 1 if a metric is > 10% worse
pnpm bench against ../other            # the same gate, with another built checkout, both run here in turns
pnpm bench stability --runs 5           # T9.1: medians agree within ±5% across 5 processes
pnpm bench:reference                    # the owner's M1 Pro reference run (§7.3)
```

## Method (§7.2)

- Node 24, started with `--expose-gc` (the scripts do it); a full GC before every sample.
- Per bench: one unmeasured `setup`, then 3 warm-up and 10 measured samples (smoke: 1 + 3).
- A sample times only what the bench wraps in `t.time(label, …)`, or measures itself and gives to
  `t.record(label, ms)`; building fixtures is not timed.
- Per label: min, median, nearest-rank p95, max, mean, coefficient of variation, raw samples (ms).
- Per sample: GC events (`PerformanceObserver` `gc` entries that started inside the sample) and
  heap delta; the medians are reported.
- Every sample returns deterministic facts (state hashes, counts). They must be identical on every
  sample, or the run fails: an optimisation that changes simulation results is a bug.
- Derived metrics come from the medians (µs per instant, draws per second, …).

## The G0 suite (§7.1)

| Bench | Measures | Gate [T] |
| --- | --- | --- |
| `sched-1e6` | Schedule 10⁶ events (keyed-random times over one game day, every 10th a duplicate time) and drain them, kernel scheduler alone | `total` ≤ 1500 ms |
| `advance-sparse` | `Simulation.advanceTo` over a chain of 10⁶ no-op events 1009 ms apart, micro inactive; `perInstantUs` = time / instants (includes dispatch and minute housekeeping) | ≤ 2 µs per instant |
| `advance-equivalence-cost` | 10⁵ of the same events with a forced 100 ms grid (≈ 10 grid instants per event); compare `perSparseEventUs` with `advance-sparse` | reported |
| `snapshot-50k` | Save and load stores sized like 50k citizens: one 40-column table (24 f64 + 16 u32) and two arenas, 26.7 MiB raw, keyed-random contents. `save`/`load` use deflate (the shipping codec), `saveRaw`/`loadRaw` none; a load includes building the simulation and is checked against the saved state hash | `save` ≤ 1500 ms, `load` ≤ 3000 ms |
| `hash-50k` | Global state hash of the same stores | reported |
| `rng-throughput` | 10⁷ `rand` and 10⁷ `rand53` draws | reported |
| `toy-day` | 10k toy agents, one game day headless | reported |

The suite also has four benches of the city with 100 people (gate G1s, PHASE_1_PLAN §5). They use seed 1, and are
the same in the smoke suite.

| Bench | Measures | Gate [T] |
| --- | --- | --- |
| `g1s-day-100` | One game day | `advance` ≤ 500 ms |
| `g1s-week-100` | Seven game days | `advance` ≤ 3000 ms |
| `g1s-snapshot-100` | Saving and loading on Monday at 08:10:23.456, with people on the bus | reported |
| `g1s-decision` | Every wake-up of a citizen in a week, with all that it causes at once: `p50` and `p95` in ms | reported; target for `p95` 0.04 ms |

Three benches run a town of 1,000 people (A2-5 of the roadmap), and three a city of 10,000 (gate G2, PHASE_3_PLAN §7), with seed 1. Three
run 15,000, and one runs 50,000. Each of them has a process of its own, without `--expose-gc`: after other benches in the same process, a city takes two to three times as long. A
town has at most 1 warm-up and 3 samples, and the others run once. The smoke suite has only the towns.

| Bench | Measures | Gate [T] |
| --- | --- | --- |
| `a2-town-<character>` | One game day | `advance` ≤ 3 s |
| `g2-city-<character>` | Creating the run (`world` is its part for streets and buildings), a game week with the average `day`, saving and loading after it | `create` ≤ 10 s, `day` ≤ 10 s, `save` ≤ 1 s, `load` ≤ 2 s |
| | Every wake-up of a citizen in the week, as in `g1s-decision`, with the planning at 03:00 apart | `wakeUpP95` ≤ 0.04 ms, `planP95` ≤ 0.05 ms |
| | `memory`: the heap and all array buffers after the week, once the garbage is collected. `perPerson`: one person in all tables | ≤ 250 MB, ≤ 0.8 KB |
| | `rainStarts`: the moment on the next morning at 07:50 when the rain starts and everybody on foot without an umbrella gets new times (PHASE_6_PLAN §8) | ≤ 50 ms |
| | `slowestHour`: the hour of the week that took longest | reported |
| `m15-city-<character>` | The same with 15,000 people, a size that only the bench has (PHASE_8_PLAN §9.1, T4) | none decides: `create` has the target of the release, and the others stand beside the targets for 10,000 people |
| `g2-day-50000` | Creating an old town with 50,000 people, and one game day. It takes minutes | reported (gate G8 has the limit) |

Gates are evaluated in every G0 result file and are **decisive only on the reference machine**
(`reference-m1pro`). The smoke suite runs the other benches at small sizes and has no gates.

## Comparison and baselines

`compare` checks every timed median and derived metric against a baseline (`--baseline-dir`:
the newest file recorded on a comparable machine: same CPU model, cores, OS, architecture and
Node major). A metric regresses when it is worse by more than `--threshold` (0.10).
A pass requires every baseline metric to be compared: if no metric overlaps, or a baseline bench
or metric is missing (or unusable) in the current run, a derived metric's unit or better
direction differs from the baseline's, or a bench's deterministic facts changed (a different
workload; none of its metrics are compared), the result is not comparable. A regression
among the compared metrics is still reported as a regression. Exit codes: 0 pass, 1 regression,
2 usage, 3 not comparable. See `bench-results/README.md`.

`against <checkout>` is the same gate without a stored time, for machines that change: it runs the benches of the other
checkout and of this one in turns, in three rounds, and compares the best value of each metric. The best is used, because other work on a
machine only makes a run slower. Of a hundred metrics, a few are still more than 10% slower by chance, so the benches with a slower metric run
twice more in the same way, and only a metric that is too slow each time fails. A bench with other facts is compared too, with a note: when the city does other things on
the same day, that day must not take longer unnoticed. `g2-day-50000` is left out, because it takes longer than all others together, and so is a bench that the other checkout does not have.

## Reference run (§7.3)

`pnpm bench:reference` builds, then refuses unless the machine is macOS arm64 on mains power, the
tree is clean and GC is exposed (`reference --check-only` runs just these checks). It writes exactly
one file, `bench-results/reference-m1pro/<YYYY-MM-DD>-<sha7>.json`, and prints a one-screen summary
with PASS/FAIL per gate. The file holds the machine fingerprint, commit and timings only: no paths,
user or host names, or environment variables.

## Files

| File | Contents |
| --- | --- |
| `src/harness.ts` | `runBench`: warm-up, GC, samples, deterministic facts, statistics |
| `src/stats.ts` | min, median, p95, mean, cv |
| `src/machine.ts` | Machine fingerprint, power source (`pmset`), commit and dirty flag |
| `src/suites/g0.ts` | The G0 and smoke suites |
| `src/suites/city.ts` | The benches of the city |
| `src/suites/fixtures.ts` | Bench-only domain modules: sparse event chain, 50k-row wide stores |
| `src/gates.ts` | G0, G1s and A2 gates [T] |
| `src/compare.ts` | Relative comparison |
| `src/result.ts` | Result file format and parser |
| `src/cli.ts`, `src/main.ts` | The command line |
