# Phase 0 report

Status: **draft, waiting for the M1 Pro reference run.** The gate verdicts (P0-8, the A0-2 timing,
G0) can only be decided from `bench-results/reference-m1pro/<date>-<sha>.json` (PHASE_0_PLAN §7.3).
Once that file arrives, §3 is filled in from it and the [E] values it measures are replaced by [M]
values in `docs/architecture/PERFORMANCE_STRATEGY.md`.

## 1. How the numbers are produced

`tools/bench` (`cityscape-bench`, plan §9.8 K1–K11; method in `tools/bench/README.md`):

- Node 24 with `--expose-gc`; a full GC before each sample; 3 warm-up + 10 measured samples per
  bench; min, median, nearest-rank p95, max, mean and coefficient of variation per timed label;
  GC events and heap delta per sample.
- Every sample's deterministic facts (state hashes, counts) must be identical, so the benches
  measure the same simulation on every machine. The facts below are therefore the same on the
  M1 Pro; only the timings differ.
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
| `snapshot-50k` | state hash `8bc909f0`; snapshot 42 901 638 bytes uncompressed, 26 349 983 bytes deflate (machine-dependent, reported only) |
| `toy-day` | state hash `61a3fe0e`; 1 593 826 events, 309 133 messages, 15 000 micro steps, 1 480 261 instants |

Observations:

- **Snapshot save with deflate is over the 1.5 s gate on this CPU** (1.76 s), while uncompressed
  save is 0.29 s: almost all of it is deflating 41 MiB of keyed-random bytes, which barely compress
  (26 MB, 61%). Real city data compresses much better and deflates faster. Whether the gate holds
  is decided on the M1 Pro. If it fails there, the PERF §12 fallback is codec tuning: a faster
  compression level or deflating only the larger chunks, or keeping deflate for user saves and
  writing autosaves uncompressed.
- **Snapshot size:** the stores hold 26.7 MiB of data, but the uncompressed snapshot is 40.9 MiB.
  Arenas store a u32 length word per *element* (the `$len` segment, PR C), so a u32 arena doubles
  and an f64 arena grows by half. That is within SD-7's raw estimate (20–40 MB) only just; storing
  lengths per block would cut it by ~14 MB. Noted for the snapshot work in Phase 1 rather than
  changed here (it is a kernel format change).
- **Per-instant overhead** (0.95 µs) is well inside the 2 µs gate even on this slower CPU.
- **What the next-event loop saves:** with a forced 100 ms grid the same sparse workload costs
  4.5 µs per event instead of 0.97 µs (≈ 4.6×), although an empty grid instant (0.41 µs) is cheaper
  than an event instant.

### 2.2 T9.1 stability (5 separate processes, full G0 suite)

`cityscape-bench stability --suite g0 --runs 5` on the same container: **not within ±5%**. The
snapshot medians stay within ±5% (save ±4.5%, load ±5.0%, uncompressed save ±4.9%). The other
benches spread by ±9% to ±40%; even `rng-throughput`, a tight arithmetic loop with no allocation,
spreads ±22–32%, which points at the shared host rather than the harness. T9.1's acceptance has to
be shown on a dedicated machine: on the M1 Pro, `pnpm bench stability --runs 5` (about 10 minutes)
after the reference run. This is also why CI gates are relative and nightly only (R4).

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

*Pending: filled from the owner's `bench-results/reference-m1pro/*.json`.*

| Gate | Limit [T] | M1 Pro [M] | Verdict |
| --- | --- | --- | --- |
| G0-sched: `sched-1e6` | ≤ 1500 ms | — | — |
| G0-instant: `advance-sparse` per instant | ≤ 2 µs | — | — |
| G0-save: `snapshot-50k` save (deflate) | ≤ 1500 ms | — | — |
| G0-load: `snapshot-50k` load (deflate) | ≤ 3000 ms | — | — |

## 4. Phase 0 acceptance status (plan §8)

| ID | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| A0-1 | `verify --determinism`, 10k agents, 2 processes, save/load | Pass | CI `checks` job (2 game hours); nightly 3 game days |
| A0-2 | 10⁶ events drain ≤ 1.5 s on the M1 Pro; ordering properties | Properties pass in CI; timing pending reference | §3 |
| A0-3 | RNG battery | Pass | CI unit project; nightly 10⁸ draws |
| A0-4 | Rules enforced; violations fail | Pass | `tools/checks` 49/49 in CI |
| A0-5 | Worker host 1×/5×/600×, telemetry, pause/resume | Pass | Playwright `app.spec.ts` (PR I) |
| P0-6 | SD-1, SD-3, SD-4, SD-9, SD-10 | Pass | CI (PR G, PR H) |
| P0-7 | Snapshot reader rejects malformed input | Pass | CI fuzz (PR E) |
| P0-8 | ≤ 2 µs per instant; snapshot save ≤ 1.5 s / load ≤ 3 s on the M1 Pro | Pending reference | §3 |
| P0-9 | Node and headless Chrome identical toy hashes, 3 game days | Pass locally (PR I); nightly job ready | Nightly runs once `v3-development` is the default branch |
| P0-10 | No forbidden imports; `assets/`, `docs/v2-audit/` unchanged | Pass | depcruise; no changes under those paths since PR A |
| P0-11 | This report filed | Draft | This file; final after §3 |

**Owner's local run (M1 Pro, Node 24.24.0, 2026-12-18).** `pnpm build`, `pnpm lint` and `pnpm deps` passed;
`pnpm test` had 478 of 479 passing. The failure was the dmath golden test: `sin(Infinity)` gave NaN bits
`0x7ff8…` on Apple silicon against `0xfff8…` recorded on x86-64. Root cause: the sign of a NaN created by an
invalid operation is chosen by the CPU, and dmath passed it through. Fixed by returning the canonical quiet NaN
from every dmath function (plan §9.8 K12); the golden file and Chromium check use the canonical bits, and the
golden vectors were checked on x64 and on arm64 Node 24 under emulation. Local verification on the M1 Pro is
still to be re-run by the owner.

## 5. Spec updates to make after the reference run

- `PERFORMANCE_STRATEGY.md` §12 G0: replace the gate row's targets with the measured [M] values.
- `SIMULATION_DESIGN.md` SD-7: note the measured save/load and the arena `$len` overhead.
- Any gate that fails: record the measurement and the fallback chosen (PERF §12), here and in the
  phase review.
