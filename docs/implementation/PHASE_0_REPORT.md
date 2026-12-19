# Phase 0 report

Status: **G0 passed and T9.1 stability passed on the M1 Pro reference; every Phase 0 acceptance criterion has passing evidence on the merged commit `e1df62a`; operational follow-ups in §4.1.** Post-merge audit: `PHASE_0_POST_MERGE_AUDIT.md`.
The gate verdicts come from the owner's reference file
`bench-results/reference-m1pro/2026-12-18-ccf4a86.json` (PHASE_0_PLAN §7.3; §3 below). The [E]
values that G0 measures are replaced by [M] values in `docs/architecture/PERFORMANCE_STRATEGY.md`,
and the snapshot observations are recorded in `docs/architecture/SIMULATION_DESIGN.md` §8.1 (§5).

## 1. How the numbers are produced

`tools/bench` (`cityscape-bench`, plan §9.8 K1–K11; method in `tools/bench/README.md`):

- Node 24 with `--expose-gc`; a full GC before each sample; 3 warm-up + 10 measured samples per
  bench; min, median, nearest-rank p95, max, mean and coefficient of variation per timed label;
  GC events and heap delta per sample.
- Every sample's deterministic facts (state hashes, counts) must be identical, so the benches
  measure the same simulation on every machine. The facts in §2.1 are the same on the M1 Pro
  (checked in §3); only the timings differ.
- G0 gates [T] are evaluated in every G0 result but are decisive only for `reference-m1pro`.

Reproduce: `pnpm build && pnpm bench run --suite g0` (≈ 3 minutes on the container below).

## 2. Development-container run (informational, not decisive)

Machine: cloud development container, `Intel(R) Xeon(R) Processor @ 2.10GHz`, 4 cores, 15.7 GiB,
Linux 6.18 x64, Node v24.24.0. Shared host: timings vary between runs (§2.2). Commit: PR J
working tree on `3f7f4c0`. The two `advance-*` rows come from a rerun after the sparse gap was
set to 1009 ms (so the forced-grid comparison is meaningful); the other rows from the first full run.

### 2.1 G0 suite

| Bench | Median | p95 | cv | Derived | Gate [T] | Here |
| --- | --- | --- | --- | --- | --- | --- |
| `sched-1e6` (schedule + drain 10⁶) | 1126 ms | 1302 ms | 6.9% | 1126 ns/event | ≤ 1500 ms | within |
| `advance-sparse` (10⁶ events 1009 ms apart) | 971 ms | 1216 ms | 20.3% | **0.95 µs/instant**, 0.97 µs/event | ≤ 2 µs | within |
| `advance-equivalence-cost` (10⁵ events, forced 100 ms grid) | 451 ms | 485 ms | 4.3% | 0.41 µs/instant, **4.51 µs/event** | reported | — |
| `snapshot-50k` save, deflate | 1760 ms | 1878 ms | 5.4% | | ≤ 1500 ms | **over** |
| `snapshot-50k` load, deflate | 537 ms | 633 ms | 7.6% | | ≤ 3000 ms | within |
| `snapshot-50k` save, uncompressed | 293 ms | 318 ms | 6.7% | | reported | — |
| `snapshot-50k` load, uncompressed | 289 ms | 377 ms | 12.1% | | reported | — |
| `hash-50k` | 39.3 ms | 43.9 ms | 21.5% | 699 MiB/s | reported | — |
| `rng-throughput` `rand` (10⁷) | 95.7 ms | 136 ms | 22.6% | 104 M draws/s | reported | — |
| `rng-throughput` `rand53` (10⁷) | 257 ms | 336 ms | 19.4% | 39 M draws/s | reported | — |
| `toy-day` (10k agents, 1 game day) | 8482 ms | 9029 ms | 7.0% | 10 187× real time | reported | — |

Deterministic facts (identical on every sample and on every machine):

| Bench | Facts |
| --- | --- |
| `sched-1e6` | 1 000 000 drained, order hash `f52d67ef` |
| `advance-sparse` | 1 016 800 instants, 1 016 816 events (16 816 minute housekeeping), 0 micro steps, state hash `a14b11ef` |
| `advance-equivalence-cost` | 1 108 000 instants for 101 681 events (≈ 10 grid instants per event), state hash `b2158f5c` |
| `snapshot-50k` | state hash `8bc909f0`; snapshot 42 901 638 bytes uncompressed, 26 349 983 bytes deflate (not a gated fact; the same on the M1 Pro) |
| `toy-day` | state hash `61a3fe0e`; 1 593 826 events, 309 133 messages, 15 000 micro steps, 1 480 261 instants |

Observations:

- **Snapshot save with deflate is over the 1.5 s gate on this CPU** (1.76 s), while uncompressed
  save is 0.29 s: almost all of it is deflating 41 MiB of keyed-random bytes, which barely compress
  (26 MB, 61%). Real city data should compress better and deflate faster. The gate is decided on
  the M1 Pro, where it passes (§3.1), so no codec fallback is needed.
- **Snapshot size:** the stores hold 28.8 MB of data (12.8 MB table, 16 MB arenas), but the
  uncompressed snapshot is 42.9 MB. Arenas store a u32 length word per *element* (the `$len`
  segment, PR C), so a u32 arena doubles and an f64 arena grows by half: 14 MB of the 42.9 MB.
  That is slightly above SD-7's raw estimate for a city (20–40 MB); storing lengths per block
  would remove almost all of the 14 MB. Noted for the snapshot work in Phase 1 rather than
  changed here (it is a kernel format change).
- **Per-instant overhead** (0.95 µs) is well inside the 2 µs gate even on this slower CPU (M1 Pro: 0.535 µs, §3.1).
- **What the next-event loop saves:** with a forced 100 ms grid (container numbers; M1 Pro in §3.2) the same sparse workload costs
  4.5 µs per event instead of 0.97 µs (≈ 4.6×), although an empty grid instant (0.41 µs) is cheaper
  than an event instant.

### 2.2 T9.1 stability (5 separate processes, full G0 suite)

`cityscape-bench stability --suite g0 --runs 5` on the same container: **not within ±5%**. The
snapshot medians stay within ±5% (save ±4.5%, load ±5.0%, uncompressed save ±4.9%). The other
benches spread by ±9% to ±40%; even `rng-throughput`, a tight arithmetic loop with no allocation,
spreads ±22–32%, which points at the shared host rather than the harness. T9.1's acceptance has to
be shown on a dedicated machine; it passed on the M1 Pro (§3.3). This is also why CI gates are
relative and nightly only (R4).

| Metric | Spread | Run medians |
| --- | --- | --- |
| `sched-1e6` total | ±14.9% | 1153, 1510, 1355, 1329, 1428 ms |
| `advance-sparse` advance (rerun, 1009 ms gap) | ±9.4% | 1006, 1037, 961, 1039, 895 ms |
| `advance-equivalence-cost` advance (rerun) | ±10.2% | 479, 486, 548, 477, 495 ms |
| `snapshot-50k` save | ±4.5% | 1778, 1730, 1873, 1819, 1860 ms |
| `snapshot-50k` load | ±5.0% | 583, 545, 588, 565, 588 ms |
| `snapshot-50k` saveRaw | ±4.9% | 299, 283, 311, 294, 295 ms |
| `snapshot-50k` loadRaw | ±12.8% | 358, 300, 383, 334, 342 ms |
| `hash-50k` hash | ±39.5% | 44.5, 34.1, 51.8, 30.4, 25.0 ms |
| `rng-throughput` rand | ±22.4% | 90.3, 134, 128, 86.9, 109 ms |
| `rng-throughput` rand53 | ±31.5% | 211, 318, 236, 204, 240 ms |
| `toy-day` advance | ±10.0% | 9008, 8636, 9743, 8630, 8259 ms |

## 3. M1 Pro reference run

File: `bench-results/reference-m1pro/2026-12-18-ccf4a86.json`, written by `pnpm bench:reference`
(preflight passed: darwin arm64, AC power, clean tree, `--expose-gc`).

Machine: Apple M1 Pro, 10 cores (8 P + 2 E), 16 GiB, macOS (Darwin 27.2.0) arm64, Node v24.24.0
(V8 13.6.233.17-node.66). Commit `ccf4a86` (clean). Method: 3 warm-up + 10 samples, GC before each
sample. Run at 2026-12-18 22:32 UTC.

### 3.1 G0 gates

| Gate | Limit [T] | M1 Pro median [M] | p95 [M] | Verdict |
| --- | --- | --- | --- | --- |
| G0-sched: `sched-1e6` schedule + drain 10⁶ events | ≤ 1500 ms | **570.5 ms** | 585.7 ms | **PASS** (38% of limit) |
| G0-instant: `advance-sparse` loop cost per instant | ≤ 2 µs | **0.535 µs** | 0.544 µs¹ | **PASS** (27% of limit) |
| G0-save: `snapshot-50k` save, deflate | ≤ 1500 ms | **789.8 ms** | 797.5 ms | **PASS** (53% of limit) |
| G0-load: `snapshot-50k` load, deflate | ≤ 3000 ms | **241.1 ms** | 245.3 ms | **PASS** (8% of limit) |

¹ p95 of the advance time (552.8 ms) divided by the 1 016 800 instants.

No G0 fallback (PERF §12: calendar queue, column codec tuning) is needed.

### 3.2 All measurements

| Bench | Min | Median | p95 | cv | Derived (from the median) | GC / sample |
| --- | --- | --- | --- | --- | --- | --- |
| `sched-1e6` total | 544.1 ms | 570.5 ms | 585.7 ms | 2.2% | 571 ns/event | 3 |
| `advance-sparse` advance | 357.9 ms | 543.8 ms | 552.8 ms | 17.5% | 0.535 µs/instant, 0.544 µs/event | 7 |
| `advance-equivalence-cost` advance | 267.0 ms | 269.6 ms | 271.4 ms | 0.4% | 0.243 µs/instant, 2.70 µs/event | 4 |
| `snapshot-50k` save, deflate | 787.8 ms | 789.8 ms | 797.5 ms | 0.4% | | 40 (whole sample) |
| `snapshot-50k` load, deflate | 232.2 ms | 241.1 ms | 245.3 ms | 1.5% | | |
| `snapshot-50k` save, uncompressed | 135.0 ms | 135.4 ms | 136.6 ms | 0.4% | | |
| `snapshot-50k` load, uncompressed | 198.4 ms | 199.4 ms | 203.3 ms | 0.8% | | |
| `hash-50k` | 15.1 ms | 15.3 ms | 15.4 ms | 0.7% | 1795 MiB/s | 0 |
| `rng-throughput` `rand` (10⁷) | 45.5 ms | 46.6 ms | 48.4 ms | 2.3% | 215 M draws/s | 4 |
| `rng-throughput` `rand53` (10⁷) | 129.7 ms | 132.1 ms | 136.2 ms | 1.7% | 76 M draws/s | |
| `toy-day` (10k agents, 1 game day) | 3399 ms | 3561 ms | 3686 ms | 2.9% | 24 260× real time | 53 |

Observations:

- **Determinism across CPU families.** Every deterministic fact in the reference file (order hash
  `f52d67ef`, state hashes `a14b11ef`, `b2158f5c`, `8bc909f0`, `61a3fe0e`, all event, message,
  instant and micro-step counts, snapshot raw size) is identical to the x86-64 container run in
  §2.1. The deflate size (26 349 983 bytes) is identical too, although it is not a gated fact.
- **`advance-sparse` is bimodal on the M1 Pro**: one sample took 358 ms and the others ≈ 540 ms
  (cv 17.5%, every other timing ≤ 3%). The gate uses the median, so the verdict does not depend on
  it. The outlier did not recur across processes: the five-run stability medians of this bench
  stay within ±1.5% (§3.3). A likely cause is P- versus E-core or JIT-tier placement for one
  sample; it is not investigated in Phase 0.
- **What the next-event loop saves** (equivalence bench): the same sparse workload on a forced
  100 ms grid costs 2.70 µs per event instead of 0.54 µs (≈ 5×). An empty grid instant costs
  0.24 µs.
- **Snapshot**: compression is 83% of save time (790 ms deflate vs 135 ms uncompressed). The
  synthetic stores are keyed-random data, which barely compresses (26.3 MB of 42.9 MB, 61%), so
  this is the slow end for the codec; a real city should compress better and faster. See §5 for
  the size observations recorded in SIM §8.1.
- **Toy day**: one game day of the 10k-agent toy domain takes 3.6 s (24 260× real time). The toy
  domain is a harness load, not a model of citizens; it is not compared with the PERF §6.2
  estimates.

### 3.3 T9.1 stability on the M1 Pro

Run by the owner on the same M1 Pro after the reference run (§3.1):
`pnpm bench stability --runs 5`, i.e. `cityscape-bench stability --suite g0 --runs 5 --tolerance
0.05`. Method (plan §9.8 K10): the full G0 suite runs in 5 separate Node processes (each with
`--expose-gc`, 3 warm-up + 10 samples, GC before each sample); for every timed median and every
derived metric the spread is max |run value / mean of the 5 runs − 1|; the result is stable only if
every spread is ≤ 5% and every metric is present in every run.

Result: **STABLE**. All seven benches completed in all five runs and every measured metric was
within ±5%. Largest spread per bench, as reported by the owner from the command's output:

| Bench | Largest spread over 5 runs | Tolerance | Verdict |
| --- | --- | --- | --- |
| `sched-1e6` | ±0.4% | ±5% | ok |
| `advance-sparse` | ±1.5% | ±5% | ok |
| `advance-equivalence-cost` | ±2.3% | ±5% | ok |
| `snapshot-50k` save (deflate) | ±0.2% | ±5% | ok |
| `snapshot-50k` load (deflate) | ±0.7% | ±5% | ok |
| `hash-50k` | ±0.4% | ±5% | ok |
| `rng-throughput` | ±0.3% | ±5% | ok |
| `toy-day` | ±0.6% | ±5% | ok |

The command prints, for every metric, the spread and the five run values; the per-run values and
the uncompressed snapshot rows (`saveRaw`, `loadRaw`) are not reproduced here. They were within
±5% (the command reports STABLE only if every metric is). The stability command keeps its run
files in a temporary directory and deletes them, so no JSON is committed for this run. Compared
with the shared container (§2.2, ±9–40%), the dedicated machine is roughly 6–100× steadier per bench, which
confirms that the container spreads were host noise.

## 4. Phase 0 acceptance status (plan §8)

| ID | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| A0-1 | `verify --determinism`, 10k agents, 2 processes, save/load | Pass | CI `checks` job (2 game hours, every PR); nightly 3-game-day run with save at d2 12:00 passed on `e1df62a` (run 50415593798) |
| A0-2 | 10⁶ events drain ≤ 1.5 s on the M1 Pro; ordering properties | **Pass** | Reference: 570.5 ms median (§3.1); ordering property tests in CI |
| A0-3 | RNG battery | Pass | CI unit project (every PR); nightly 10⁸-draw run passed on `e1df62a` (run 50415593798, seed 50415593798) |
| A0-4 | Rules enforced; violations fail | Pass | `tools/checks` 49/49 in CI |
| A0-5 | Worker host 1×/5×/600×, telemetry, pause/resume | Pass | Playwright `app.spec.ts` (PR I) |
| P0-6 | SD-1, SD-3, SD-4, SD-9, SD-10 | Pass | CI (PR G, PR H) |
| P0-7 | Snapshot reader rejects malformed input | Pass | CI fuzz (PR E) |
| P0-8 | ≤ 2 µs per instant; snapshot save ≤ 1.5 s / load ≤ 3 s on the M1 Pro | **Pass** | Reference: 0.535 µs, 789.8 ms, 241.1 ms (§3.1) |
| P0-9 | Node and headless Chrome identical toy hashes, 3 game days | **Pass** | Nightly job `chrome-determinism-3-days`: passed on `e1df62a` (run 50415593798, manual dispatch) and on `3f7f4c0` (run 50408042213); the first scheduled run is still to come (§4.1) |
| P0-10 | No forbidden imports; `assets/`, `docs/v2-audit/` unchanged | Pass | depcruise; no changes under those paths since PR A |
| P0-11 | This report filed: measured numbers, gate results, fallbacks, spec updates | **Filed** | This file; §3 numbers, §5 spec updates; no fallback taken |

T9.1 and T9.2 (plan §6):

| Task | Acceptance | Status |
| --- | --- | --- |
| T9.1 harness | Stable within ±5% across 5 runs on one machine | **PASS** on the M1 Pro: largest spread ±2.3% (§3.3); not met on the shared container (§2.2), which is not the reference |
| T9.2 G0 suite + reference + report | Report filed with [M] numbers and pass/fail per gate | **Done** (§3, this file) |

**Owner's local verification (native M1 Pro, Node 24.24.0, 2026-12-18).** The first run, at
`db8e7c1`, had 478 of 479 tests passing: the dmath golden test failed on `sin(Infinity)` (NaN bits
`0x7ff8…` on Apple silicon against `0xfff8…` recorded on x86-64). Root cause: the sign of a NaN
created by an invalid operation is chosen by the CPU, and dmath passed it through. Fixed in
`ccf4a86` by returning the canonical quiet NaN from every dmath function (plan §9.8 K12). The
re-run at `ccf4a86` passed: `pnpm build`, `pnpm lint` and `pnpm deps` pass, `pnpm test` **488 of
488** pass. The reference benchmark (§3) was taken at the same commit.

### 4.1 Remaining operational items (updated after the merge of PR J)

T9.1 stability is closed (§3.3). No acceptance criterion is open. Operational follow-ups (details and
procedure in `PHASE_0_POST_MERGE_AUDIT.md` §4):

1. **First scheduled nightly.** The default branch has been `v3-development` since 2026-12-18 and
   `nightly.yml` is active (cron 19:00 UTC). GitHub registered it after that day's slot, so the
   first scheduled run is due 2026-12-19 19:00 UTC. The whole nightly tier already passed on the
   merged commit `e1df62a` in a manually dispatched run (50415593798): long property tests on
   Linux and macOS arm64, the 10⁸-draw RNG battery, Node and Chrome 3-game-day determinism.
2. **Runner baselines for the relative G0 gate.** None is committed yet, so the nightly `bench-g0`
   job reports "not comparable" (exit 3) and passes with a notice: **no performance gate is
   evaluated until a baseline exists** (K8). `ubuntu-latest` runners rotate CPU models (four seen
   so far) and baselines only compare on the same CPU model, so one baseline per common CPU model
   is needed. The first candidate is the `bench-g0` artifact of run 50415593798 (Intel Xeon
   Platinum 8573C, `e1df62a`).

## 5. Spec updates made from the reference run

- `PERFORMANCE_STRATEGY.md`: §6.2 advance-loop overhead [E] 1–2 µs → [M] 0.53 µs per instant (and
  the day total); §10.2 save/load row annotated with the G0 synthetic measurement; §12 new G0 result
  subsection with the four gates. Estimates that G0 does not measure (citizen events, decisions,
  routing, micro steps, memory) stay [E] until their own gates.
- `SIMULATION_DESIGN.md` §3.4: per-instant overhead [M]; §8.1: measured synthetic 50k-row
  save/load, and the arena length-word overhead (42.9 MB uncompressed for 28.8 MB of store data;
  per-block lengths would remove ≈ 14 MB). SD-7 itself (a real 50k-citizen city, ≤ 15 MB
  compressed) is proven at G8, not by G0's synthetic random data.
- No gate failed, so no fallback is recorded.
