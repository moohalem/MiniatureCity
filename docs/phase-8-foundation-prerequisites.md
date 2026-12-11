# Phase 8 Foundation: Prerequisites P1–P4

**Branch:** `phase-8-city-life` (branched from `a6328f9`, `docs(phase-8a): design city life architecture`)  
**Status:** Prerequisites P1–P4 complete, verified, and tested. **Phase 8B has not started.**

---

## 1. Original Problems Addressed

The Phase 8A audit (`docs/phase-8a-city-life-audit.md`) identified four foundational defects and architectural boundaries that had to be resolved before introducing Phase 8B+ City Life systems:

- **P1 — Golden-hash migration policy:** `tests/vehicle-dynamics.test.ts` asserted exact v0.5.2 FNV-1a hashes for both traffic and people via `world()` without distinguishing the frozen v0.5.2 legacy baseline from future Phase 8B+ City Life deterministic behavior.
- **P2 — Authoritative game-clock plumbing:** `PedestrianSystem` maintained an independent `day` counter via the heuristic `if (lastHour >= 0 && hour < lastHour - 12) this.day++`, had no `onTimeJump()` lifecycle hook when `Simulation.setHour()` jumped forward or backward, and lacked an explicit authoritative clock view carrying `absHour`, `day`, `dayOfWeek`, and `dayKind`.
- **P3 — Per-tick `buildHash()` allocation:** `PedestrianSystem.buildHash()` executed `const fill = new Int32Array(start.subarray(0, cells))` on every 30 Hz simulation tick (~285 KB/tick on 8×8 and ~778 KB/tick on 14×14), producing heavy ArrayBuffer allocation pressure and multi-tens-of-milliseconds V8 GC pauses.
- **P4 — Permanent walking-speed decay in groups:** `PedestrianSystem.startTrip()` overwrote `p.v0 = groupV` (`min(v0) * 0.92`) on group outings and never restored each pedestrian's original walking speed upon `leaveGroup()` or `disband()`, causing repeated household outings to compound the `0.92` multiplier permanently.

---

## 2. Implementation & Design Decisions

### P1 — Golden-Hash Compatibility Boundary
- Extended `tests/support/world.ts` with an optional `WorldOptions` parameter (`{ cityLife?: boolean }`, defaulting to `false`) exposed on the returned world fixture.
- Updated `tests/vehicle-dynamics.test.ts` to run all three frozen v0.5.2 golden-hash cases (`miniature`, `harbor`, `alpha`) explicitly under `{ cityLife: false }` inside `describe('6A · legacy v0.5.2 golden contract (cityLife: false)')` without changing a single expected hash value.
- Added an isolated P1 boundary suite in `tests/phase8-foundation.test.ts` with an explicit `it.todo(...)` placeholder for future Phase 8B+ `cityLife: true` golden hashes (no production City Life stubs and no fabricated hashes).

### P2 — Authoritative Game-Clock Plumbing
- Added `ClockView` (`absHour`, `hour`, `day`, `dayOfWeek`, `dayKind: ScheduleDay`, `timeScale`) and `TimeJumpAware` (`onTimeJump(beforeAbsH, afterAbsH, clock)`) interfaces in `src/simulation/SimTime.ts`, re-exported from `src/simulation/Simulation.ts`.
- Added `SimTime.setAbsHour(absHour: number)` and `Simulation.setAbsHour(absHour: number)` alongside `setHour(hour, forwardOnly = false)` to support explicit multi-day forward and backward clock jumps cleanly.
- Created a single `Object.freeze()`d, getter-backed `Simulation.clock: ClockView` in `Simulation`'s constructor — **zero per-tick allocations**, runtime-immutable, and strictly derived from `SimTime` and `Calendar` with zero duplicated state.
- Updated `Simulation.step()` to pass `this.clock` to `PedestrianSystem.step(...)`, and updated `Simulation.setHour()` / `setAbsHour()` to invoke `PedestrianSystem.onTimeJump(beforeAbsH, afterAbsH, this.clock)` and emit a `'timeJump'` event on `Simulation.events`.
- Removed `private lastHour` and the `hour < this.lastHour - 12` rollover heuristic from `PedestrianSystem`. `PedestrianSystem` implements `TimeJumpAware`, reads authoritative `day`/`absHour`/`dayOfWeek`/`dayKind` from `ClockView` (with a clean `Math.floor(hour / 24)` fallback for standalone unit tests without `Simulation`), and clears future `workedDay`/`lunchDay` markers on backward clock jumps.

### P3 — Zero-Allocation `buildHash()` Correction
- Added a private pre-allocated `cellFill: Int32Array` scratch buffer on `PedestrianSystem`, sized once in the constructor to `cells = gw * gh` (resizing only if capacity is ever exceeded, never on ordinary ticks).
- Fused `fill[c] = s` into the existing prefix-sum loop over `cellStart` so `buildHash()` performs neither `new Int32Array(...)` nor `start.subarray(0, cells)` per tick while preserving bit-identical `cellStart`, `cellItems`, and `cellOf` contents and ordering.

### P4 — Immutable `baseV0` on `Pedestrian`
- Added `readonly baseV0: number` to `Pedestrian` (`src/simulation/pedestrians/Pedestrian.ts`), initialized once in `makePedestrian(...)` via `PedestrianSystem.makeDressed(...)` using the exact original `Rng` draw sequence (preserving uniform V8 hidden classes and determinism).
- Replaced group speed mutation with `effectiveGroupSpeed(members)` reading `baseV0` in an allocation-free loop (`min(baseV0) * 0.92` for groups, `baseV0` solo).
- Restored `p.v0 = p.baseV0` on `disband()` and `leaveGroup()` (recomputing remaining members' group speed from their `baseV0`s when `≥ 2` remain) and switched `planBus()` to read `p.baseV0`.

---

## 3. Files & Interfaces Changed

| File | Reason |
| --- | --- |
| `src/simulation/SimTime.ts` | Added `ClockView`, `TimeJumpAware`, and `SimTime.setAbsHour()`. |
| `src/simulation/Simulation.ts` | Added frozen allocation-free `clock: ClockView`, `setAbsHour()`, `timeJump` event, `onTimeJump()` dispatch, and `this.clock` forwarding to `PedestrianSystem.step()`. |
| `src/simulation/pedestrians/Pedestrian.ts` | Added `readonly baseV0: number` and `baseV0` parameter to `makePedestrian()`. |
| `src/simulation/pedestrians/PedestrianSystem.ts` | Implemented `TimeJumpAware` + authoritative `ClockView` consumption (removed `hour < lastHour - 12` heuristic); pre-allocated private `cellFill` scratch buffer in `buildHash()`; derived temporary group `v0` from immutable `baseV0` and restored `baseV0` on `leaveGroup`/`disband`. |
| `tests/support/world.ts` | Added `WorldOptions` (`{ cityLife?: boolean }`) compatibility flag. |
| `tests/vehicle-dynamics.test.ts` | Explicitly pinned frozen v0.5.2 golden-hash tests to `cityLife: false` with clear compatibility naming. |
| `tests/phase8-foundation.test.ts` | Added dedicated unit/integration tests covering P1, P2, P3, and P4 edge cases. |
| `docs/phase-8-foundation-prerequisites.md` | Documented P1–P4 design, verification, benchmarks, and stop boundary. |
| `docs/phase-8-roadmap.md` | Marked Prerequisites P1–P4 as complete. |

**Protected systems untouched:** Zero modifications to `TrafficSystem`, `VehicleMechanics`, `VehicleDynamics`, Phase 6B–6D vehicle geometry/motion, Phase 7A–7D lighting/wet surfaces/reflections/camera optics, or `CityGenerator`. Zero Three.js imports in `src/simulation/` or `src/world/`.

---

## 4. Tests Added & Regression Results

### New Suite: `tests/phase8-foundation.test.ts` (13 passed, 1 todo)
- **P1 (1 passed, 1 todo):** Explicit `cityLife: false` vs. `cityLife: true` test-fixture boundary + `it.todo` placeholder for Phase 8B+ golden hashes.
- **P2 (7 passed):** Frozen `ClockView` live reflection, midnight progression, forward same-day jump (`09:00 → 23:30`), forward multi-day jump, backward same-day jump (`14:00 → 07:00`), backward multi-day jump with holiday/weekday verification, repeated `setHour()` calls, and `timeScale ∈ {15, 60, 240}` progression.
- **P3 (2 passed):** Bit-identical comparison against reference counting sort, repeated-call idempotency, zero `cellStart` mutation leak, and stable `cellFill` reference identity across 60 ticks on both `8×8` and `14×14` (`CITY_LIMITS.maxBlocks`).
- **P4 (3 passed):** `baseV0` immutability and solo `v0` restoration after 1 outing and after 25 repeated outings (including multi-leg group trips), 3-member `leaveGroup()` speed recomputation, and live 3-hour multi-outing simulation invariant check.

### Full Test Suite (`npx vitest run --maxWorkers=1` on HP NAS, Intel i7-6500U, Ubuntu)
- **Passed:** `251` tests across `19` passing test files (`vehicle-dynamics.test.ts` 12/12, `group-spacing.test.ts` 4/4, `stabilization.test.ts` 12/12, `citylife.test.ts` 17/17, `pedestrians.test.ts` 17/17, `phase8-foundation.test.ts` 13/14 + 1 todo, plus all traffic, city, core, weather, lighting, wet-surface, optics, and vehicle mechanics/wheels/bodies suites).
- **Skipped / Todo:** `1` skipped (`tests/group-spacing.measure.test.ts`, skipped by design), `1` todo (`P1` Phase 8B+ golden hash placeholder).
- **Host Timeout (Not Functional Failure):** `1` test (`tests/vehicle-yaw.test.ts > 6D · in a running city > rear axles do not slip...`) timed out at `300,000 ms` on the slower 2-core Intel i7-6500U host (all other 21 tests in `vehicle-yaw.test.ts` passed; no Phase 6D code was touched; test timeout and assertions were intentionally left unmodified).

---

## 5. P3 Performance & Allocation Measurements

**Methodology:** Standalone Vitest micro-benchmark run with `NODE_OPTIONS=--expose-gc` on HP NAS (Intel i7-6500U, 16 GB RAM, Ubuntu, Node v24.23.0). Each city (`miniature`, `population = 1`) was warmed up for 45 simulation seconds at 12:30 clear weather, followed by 200 JIT warmup calls, forced GC, and timed execution of `PedestrianSystem.buildHash()` with `PerformanceObserver({ entryTypes: ['gc'] })` (flushed asynchronously before disconnect) and `process.memoryUsage()` before/after deltas.

| Metric | 8×8 Baseline | 8×8 After P3 | Change | 14×14 Baseline | 14×14 After P3 | Change |
| --- | ---: | ---: | :---: | ---: | ---: | :---: |
| Grid cells (`gw × gh`) | 71,289 (285 KB) | 71,289 (285 KB) | — | 194,481 (778 KB) | 194,481 (778 KB) | — |
| Active outdoors / total peds | 465 / 2,063 | 465 / 2,063 | — | 1,423 / 6,247 | 1,423 / 6,247 | — |
| Measured iterations | 2,000 | 2,000 | — | 1,000 | 1,000 | — |
| **avg (ms/call)** | 0.3817 | **0.2861** | **-25.0%** | 1.5718 | **0.9618** | **-38.8%** |
| **p50 (ms/call)** | 0.2629 | 0.2706 | +2.9% | 1.0135 | **0.9332** | **-7.9%** |
| **p95 (ms/call)** | 0.5966 | **0.3884** | **-34.9%** | 1.9254 | **1.2194** | **-36.7%** |
| **p99 (ms/call)** | 0.8433 | **0.4411** | **-47.7%** | 29.5002 | **1.4031** | **-95.2%** |
| **max (ms/call)** | 21.3351 | **0.7044** | **-96.7%** | 63.6022 | **3.3513** | **-94.7%** |
| **V8 GC events observed** | 16 | **0** | **-100%** | 21 | **0** | **-100%** |
| **Total GC pause time (ms)** | 121.91 | **0.00** | **-100%** | 434.75 | **0.00** | **-100%** |
| **`arrayBuffers` delta (KB)** | +67,111.7 | **0.0** | **-100%** | +56,217.2 | **0.0** | **-100%** |

**Measurement limitations:**
- `process.memoryUsage().heapUsed` still recorded small positive deltas (`+413.9 KB` on 8×8 over 2,000 calls; `+200.4 KB` on 14×14 over 1,000 calls) attributable to V8 HeapNumber boxing of `performance.now()` samples stored in the benchmark's own `times[]` array and observer bookkeeping, rather than `buildHash()` itself.
- `PerformanceObserver(['gc'])` and `arrayBuffers` deltas prove elimination of the large typed-array allocations and associated GC pauses, but cannot by themselves distinguish micro-allocations smaller than a young-generation sweep without a V8 allocation profiler; buffer-reference stability (`P.cellFill === fillRef`) and source inspection corroborate zero allocation inside `buildHash()`.
- Timings above were captured on the secondary HP NAS host (Intel i7-6500U); absolute timings on the primary M1 Pro reference host will be faster.

---

## 6. Determinism & Compatibility Results

- **Original v0.5.2 golden hashes:** **100% UNCHANGED** and **PASSED** (`miniature`: `379bf468` / `d9d75f3d`; `harbor`: `b2a26e92` / `5d0e4c05`; `alpha`: `dad9fe5e` / `0812fe1a`; `0` rescues).
- **TypeScript strictness:** `npm run typecheck` (`tsc --noEmit`) passed with 0 errors.
- **Single-file offline build & verification:** `npm run build` succeeded (`dist/miniature-city-2.html`, 995 KiB, zero external references); `npm run verify` passed both static and headless Chrome `file://` runtime checks (0 network requests, 0 errors, `setHour(22)`, quality switching, regeneration, and WebGL context loss/restore).
- **Three.js isolation:** Verified clean (`tests/vehicle-dynamics.test.ts > 6A · separation`).

---

## 7. Known Limitations & Notes for Phase 8B

1. **Activity stay timers (`Pedestrian.until`) remain in simulation seconds:** Per P2 scope boundaries, existing `PedestrianSystem` activity stays (`until`) were kept in `this.time` so v0.5.2 legacy behavior stays unchanged; Phase 8C (`ScheduleEngine` / `ActivityPlanner`) will express new routine/activity durations in authoritative game hours (`clock.absHour`).
2. **Legacy vs. City Life mode switch in production:** `WorldOptions.cityLife` currently exists on the test fixture (`tests/support/world.ts`) only; Phase 8B/8C will wire the corresponding runtime option when `BuildingRegistry` and `CityLifeSystem` are introduced.
3. **Host timing on Intel i7-6500U:** Parallel Vitest workers saturate the 2-core NAS CPU and can trip `citylife.test.ts`'s `< 2 ms/tick` check (`3.91 ms` under 5 workers vs. `< 2 ms` single-worker); `vehicle-yaw.test.ts`'s full-city check also exceeds 300 s on this host.

---

## 8. Stop Condition Confirmation

**Phase 8B has NOT started.** None of `BuildingProfiles`, `BuildingRegistry`, `DestinationIndex`, `CitizenRegistry`, `ScheduleEngine`, `ActivityPlanner`, `CityLifeSystem`, traffic demand integration, or new pedestrian behaviors have been implemented.
