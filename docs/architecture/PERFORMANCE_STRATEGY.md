# Cityscape 3.0: Performance Strategy

**Status:** Proposed · **Scope:** population scaling, simulation fidelity, spatial indexing,
memory, CPU, rendering/simulation synchronization, profiling, benchmarking, and the Apple M1 Pro
(16 GB) feasibility assessment with initial and long-term targets.

---

## 1. Principles

1. **Cost follows activity, not population.** Idle citizens and idle time cost nothing (next-event DES +
   analytic needs). Only moving things near the camera cost per micro step.
2. **Fidelity changes how, never whether.** Every citizen works, shops, pays and occupies places
   at every fidelity tier (`CITIZEN_SYSTEM.md` §13).
3. **Budgets are explicit and measured.** Every phase of the advance loop and of the frame has a budget,
   and CI benchmarks fail when a budget regresses by more than 10%.
4. **No allocation in steady state.** Hot paths use preallocated typed arrays and pools; GC is
   measured in soak tests.
5. **Measure before parallelising.** One sim thread; route workers only when profiles show
   routing ≥ 25% of sim time (ADR-027).

---

### 1.1 Evidence levels used in this document

Every number below is labelled:

| Label | Meaning | How it may be used |
| --- | --- | --- |
| **[M]** | **Measured**: taken from a recorded Version 2 benchmark file at `v2.0-final` (not on the reference machine). | Calibration only. V2's architecture and hardware differ. |
| **[E]** | **Estimate**: an engineering extrapolation (stated assumptions). Not established. | Sizing and design; must be replaced by measurements at the gate named in §12. |
| **[T]** | **Target**: a proposed acceptance threshold. | Pass/fail criteria at the gate named in §12. |

No [E] number is a claim of feasibility. Feasibility is established only by the staged benchmark
gates in §12; if a gate fails, the listed fallback applies.

## 2. Baseline from Version 2 (for calibration) [M]

From `v2.0-final` benchmark files (`bench/results/*.json`, Intel i7-6500U-class laptop, Node and
headless Chrome, 30 Hz ticks):

| Measurement | V2 value | Per-entity cost |
| --- | --- | --- |
| Micro pedestrians, 14×14 city, 1,467 outdoors (Node) | 1.24 ms/tick | ≈ 0.85 µs per pedestrian-tick |
| Micro pedestrians, browser 8×8, 1,677 outdoors | 2.07 ms/tick | ≈ 1.2 µs |
| Micro traffic, browser 14×14, 477 driving | 0.61 ms/tick | ≈ 1.3 µs per vehicle-tick |
| Whole frame, browser 14×14 High, heavy rain | 15.9 ms avg (p95 33 ms) | — |
| Heap, 14×14, 15,655 residents (Node) | 91 MB | ≈ 5.8 KB per resident (object-based) |

Notes: V2 scanned *all* residents every tick; V3 does not. M1 Pro performance cores are roughly
2× the single-thread speed of the i7-6500U class (public single-core benchmark ratios), so we use
**[E] 0.6 µs per micro pedestrian-step and 0.7 µs per micro vehicle-step** as planning numbers, plus
50% overhead for V3's richer behaviour → **[E] ~1 µs per micro entity-step**. The 2× ratio is itself
an assumption from public single-core benchmark ratios, not a measurement. These numbers are
replaced by gate G0/G3 measurements on the reference machine (§12).

---

## 3. Fidelity model

### 3.1 Tiers

| Subject | High fidelity (micro) | Low fidelity (meso) | Lowest |
| --- | --- | --- | --- |
| Citizens | T2 embodied pedestrian or visible passenger | T1 scheduled (DES legs) | T0 dormant (asleep / long activity) |
| Road vehicles | IDM on lanes, signals, lane changes | Event-based link queues | Parked (no cost) |
| Buses | Micro on lanes, door choreography | Meso link queues + dwell model | Depot |
| Trains | Always kinematic on blocks (cheap) | — | Depot |
| Pedestrian flows | Individuals | Per-person legs or **cohorts** for crowds | — |
| Passengers aboard | Manifest (ids) | Manifest (ids) | — |
| Facilities, economy | Same at all tiers (event-driven) | | |

### 3.2 Where micro happens (attention policy)

- **Interactive mode:** links and pedestrian edges inside the attention region (camera footprint,
  `RENDERING_ARCHITECTURE.md` §9) plus the followed entity's surroundings.
- **Canonical mode:** a fixed policy for tests (e.g. none, or a fixed rectangle), independent of the
  camera.
- Micro also applies, regardless of camera, to elements where meso is not accurate enough and that
  are cheap: trains; incident scenes while `onScene` (optional per template).

### 3.3 Transitions

- Only at **edge/link boundaries** (vehicles, walkers) or **stop events** (passengers), never
  mid-edge. A region change takes effect progressively as entities reach boundaries (≤ one link
  traversal, typically < 30 s game time).
- When the region shrinks, entities between boundaries finish their current edge in micro and
  then aggregate. When it grows, entities are materialised as they enter its edges.
- Conservation invariants (MO-3) are checked after every transition batch in debug builds.
- Calibration requirements (CS-7, MO-4) keep micro and meso statistically consistent so that
  where the player looks does not bias the city.

---

## 4. The fidelity governor

Runs in `sim-host` once per wall second:

```
measure: achieved speed s_a vs requested s_r, micro-step time p95, micro counts
if s_a < 0.95 s_r for 3 s:      shrink micro budget (max micro peds/vehicles) by 25%
                                (entities beyond budget are not materialised; area falls back to meso
                                 starting from the region edge farthest from the camera centre)
elif s_a ≥ s_r and micro-step p95 < 50% of slice for 10 s: grow budget by 10% up to preset max
```

Every governor change is a logged command (`SIMULATION_DESIGN.md` §6), so replays are exact.
The UI shows "detail reduced to keep up" when the governor is limiting.

---

## 5. Data structures and spatial indexing

| Need | Structure | Notes |
| --- | --- | --- |
| Entity storage | SoA typed-array tables with generational handles, free lists | Cache-friendly scans of only the active subset (dense "active lists" per system). |
| Variable-length data | Arena allocators (Int32/Float64 pools) with (offset,len) refs and size-class free lists | Agendas, paths, manifests, awareness. |
| Graphs | CSR (offsets + targets + edge attributes) | Road, pedestrian, rail, transit footpaths. |
| Scheduler | 4-ary heap + hour-bucket far queue | `SIMULATION_DESIGN.md` §3.2. |
| Static spatial | Packed Hilbert R-tree | Parcels, facilities, links. |
| Destination candidates | Per-capability uniform grid with CSR buckets | k-nearest-by-prior queries. |
| Dynamic neighbours (micro) | 2 m uniform grid, counting-sort rebuild into preallocated arrays each micro step | V2 technique (after its zero-allocation fix). |
| Vehicles along lanes | Per-lane ordered occupant lists | Leader lookup O(1), no all-pairs. |
| Meso links | Per-link FIFO ring buffers of vehicle handles + exit-time | |
| Journeys reverse index | Hash multimap (open addressing on int keys) | `byTrip`, `byStop`, `byLinkSoon`. |
| Skims | `Uint16Array` minutes per zone pair per mode per band | |
| Route cache | Open-addressing LRU on 64-bit composite keys (two int32 lanes) | |

---

## 6. CPU budgets (simulation thread, M1 Pro)

All budgets in this section are **[T]** targets; all loads are **[E]** estimates.

### 6.1 Interactive default (5×, 10,000 citizens, micro region active)

5× means 5 game seconds per wall second: 50 micro steps per wall second plus the event instants in
between. Target: the sim thread at ≤ 50% of one core, so ≤ 10 ms of CPU per 100 ms of game time.

| Work per 100 ms of game time | Budget [T] | Expected load [E] |
| --- | --- | --- |
| Commands + event instants (DES drain, flushes) | 0.5 ms | ~2–5 events at 10k citizens |
| Micro road (≤ 800 vehicles) | 1.0 ms | |
| Micro transit + rail | 0.3 ms | |
| Micro pedestrians (≤ 1,500) | 2.0 ms | |
| Routing (budgeted) | 1.5 ms | ≤ 3 exact queries |
| Decisions (utility, agenda) | 0.5 ms | |
| Messages, impositions, events, economy | 0.4 ms | |
| Transitions, sampled invariants, hash | 0.3 ms | |
| Frame publish (host, wall-driven) | 0.5 ms | |
| **Total** | **7.0 ms** | headroom 3 ms |

### 6.2 Throughput at high speed (all meso, next-event advance)

With no micro entities the advance loop jumps from event to event (`SIMULATION_DESIGN.md` §3.3);
**no 100 ms steps run**. Cost is the events plus a fixed per-instant loop overhead.

Per simulated day at 50,000 citizens [E]:

| Work | Count/day [E] | Unit cost [E] | CPU s/day [E] |
| --- | --- | --- | --- |
| Citizen DES events (activities, needs, legs) | 2.0 M | 3 µs | 6.0 |
| Utility decisions | 0.75 M | 15–40 µs | 11–30 |
| Exact route queries (after habit reuse ~35%) | 50 k | 0.3–1.5 ms | 15–75 |
| Meso link events (cars, buses, freight) | 1.2 M | 2 µs | 2.4 |
| Transit dwell/boarding events | 0.2 M | 5 µs | 1.0 |
| Economy postings | 0.4 M | 1 µs | 0.4 |
| Events, emergency, environment, housekeeping | small | — | < 1 |
| Advance-loop overhead: ~4.5 M event instants × 0.53 µs [M] | 4.5 M | **[M] 0.53 µs** (G0) | 2.4 |
| **Total** | | | **≈ 39–118 s** |

For comparison, the rejected "global 100 ms tick" design would add 864,000 ticks/day; at an
assumed 15–30 µs fixed cost per tick (phase dispatch, flushes, checks) that is another 13–26 s/day
of pure overhead [E], and at 600× it means 6,000 ticks per wall second before any work is done.

What these estimates imply [E]:

- Routing dominates the upper range. Route cache, habit reuse and (if needed) 3 route workers on
  the remaining performance cores are expected to bring routing to ≈ 5–25 s/day of wall time.
- The advance loop itself is no longer an estimate: G0 measured **[M] 0.535 µs per instant** on the
  M1 Pro (median, synthetic sparse events, §12.1), below the 1–2 µs that was assumed here.
- **600× is one day per 144 wall seconds.** 50k citizens at 600× fits on paper only with route
  workers and the lower half of the estimates; it is a **long-term target to be proven at gate G8**,
  not an established fact. 10k citizens at 600× is expected to fit on one thread (≈ 9–27 s/day).

### 6.3 Micro steps at higher speeds

Each micro step costs ≈ 1 µs per micro entity [E]. With micro active, the step rate is 10 × speed
per wall second: 300 at 30×, 1,200 at 120×. Budget at 30× [T]: ≤ 2.5 ms per step for everything
micro (≈ 75% of one core), which allows ≈ 1,500–2,000 micro entities [E]. Above 30×, micro is off by
default; the governor (§4) enforces the budget whenever the user forces micro at high speed.

### 6.4 Main thread (rendering), High preset

| Item | Budget [T] |
| --- | --- |
| Frame message handling + interpolation | 1.0 ms |
| Visual dynamics (vehicles, peds) | 1.5 ms |
| Scene/instance buffer updates | 2.5 ms |
| Three.js render submission | 3.0 ms |
| UI | 0.5 ms |
| **Total CPU** | **≤ 8.5 ms** (GPU in parallel, target ≤ 14 ms) |

---

## 7. Memory budgets (all [E]; totals are [T] ceilings)

| Item | 10k citizens | 50k citizens |
| --- | --- | --- |
| Citizens + households + social + agendas | 6 MB | 30 MB |
| Journeys (active ~15%) + reverse indexes | 3 MB | 12 MB |
| World definition (networks, parcels, facilities, timetables) | 40 MB | 120 MB |
| Indexes, skims, travel-time profiles, route cache | 25 MB | 70 MB |
| Scheduler arena | 4 MB | 20 MB |
| Economy ledger (daily compacted; 7 days detailed) | 5 MB | 25 MB |
| Logs (ring buffers), rolling snapshots (compressed) | 40 MB | 150 MB |
| **Sim worker total (JS heap + typed arrays)** | **≈ 125 MB** | **≈ 430 MB** (budget 600 MB) |
| Main thread JS (presentation, UI, frames) | 150 MB | 200 MB |
| GPU memory (High) | 500 MB | 800 MB |
| Route workers (each holds graphs + costs) | — | 3 × 150 MB |

Total browser footprint at 50k ≈ 2 GB, well inside 16 GB unified memory with the OS and other apps.
V2's object-per-entity model ([M] ~5.8 KB per resident, including its whole pedestrian system) would
need ~290 MB for residents alone at 50k [E]; the SoA layout is designed for ~0.6 KB per citizen [E],
to be measured at gate G2.

---

## 8. Profiling and tooling

| Tool | Use |
| --- | --- |
| Built-in telemetry (`sim-host`) | Per-phase ms (p50/p95/p99), events and messages per game second, per-instant overhead, micro counts, governor state, heap; exposed in the debug panel and bench JSON. Timing calls live in the host, never in domains. |
| Chrome DevTools Performance / Memory | Worker and main-thread flame charts; heap snapshots for leaks. |
| Node `--cpu-prof`, `--heap-prof`, `--expose-gc` | Headless hot paths and allocation; GC counts in benches (V2 practice). |
| `tools/bench` | Micro-benchmarks (scheduler, routing, IDM step, ped step, utility), scenario benchmarks (rush hour, concert egress, month run), browser benches (Playwright-driven, vsync off) with JSON output and comparison to baseline. |
| Safari Web Inspector / Xcode Instruments (Metal) | GPU timing on the M1 Pro reference. |
| Spector.js | WebGL call inspection. |
| `tools/determinism-diff` | Not performance, but run alongside benches to guarantee optimisations do not change results. |

---

## 9. Benchmarks and CI gates

| Suite | Content | Gate |
| --- | --- | --- |
| `core-micro` | Scheduler 10⁶ events; ALT 1k queries; RAPTOR 1k queries; IDM 1k vehicles × 1k steps; ped 2k × 1k steps; advance loop over 10⁶ sparse events | ≤ +10% vs baseline |
| `day-headless` | Canonical weekday, medium preset (15k) and large (50k) | s/day ≤ target (§10) |
| `rush-hour-interactive` | Large preset 07:30–09:30 at 5× with attention region over CBD | achieved speed ≥ 4.8×, micro-step p95 ≤ budget |
| `concert-egress` | 4,000 attendees leaving to station and parking | micro-step p95 within budget, no conservation errors |
| `soak-90d` | 90 canonical days at max speed (nightly/weekly) | heap growth ≤ 5%/30 days, zero invariant violations |
| `browser-frame` | Reference scenes × presets (V2 method) | p95 frame ≤ preset target on M1 Pro |

Baselines are recorded on the reference machine; CI machines use relative gates against their own
baseline.

---

## 10. M1 Pro 16 GB feasibility and targets

### 10.1 Assessment (engineering estimate, not yet measured)

| Resource | Available | Needed, 50k long-term [E] | Expected verdict | Proven at |
| --- | --- | --- | --- | --- |
| CPU single thread (sim) | 1 P-core, assumed ≈ 2× the V2 test machine | ≤ 70% at 5× interactive; ≈ 100% + route workers at 600× | Likely feasible at 5×; 600× at 50k uncertain | G3, G8 |
| CPU parallel | 8 P + 2 E cores | main thread + sim + up to 3 route workers | Comfortable | G8 |
| Memory | 16 GB unified | ≈ 2 GB tab total | Comfortable | G2, G8 |
| GPU | 14/16-core Apple GPU, WebGL2 via Metal (ANGLE) | V2 High preset ran at [M] 9–16 ms avg frame on a weaker machine | Likely feasible at High; Ultra at 45 fps | G5 |
| Thermal | Good sustained performance | Long max-speed soaks are sustained loads | Acceptable; benches record sustained numbers | G8 |

**Conclusion (provisional).** Nothing in the estimates rules the architecture out on the reference
machine, and the 10k-citizen launch targets have comfortable margins on paper. The binding
constraint is single-thread simulation time at high speed with large populations, dominated by
routing. The 50k / 600× long-term target is plausible but unproven. It is validated by gate G8, and
the fallback if it fails is a lower maximum speed for large cities (e.g. 300×), not an architecture
change.

### 10.2 Targets [T]

| Metric | Initial target (3.0 launch, end of Phase 9) | Long-term target (post-3.0) | Gate |
| --- | --- | --- | --- |
| Citizens | 10,000 (medium preset 15,000 supported) | 50,000 | G2, G8 |
| Concurrent micro pedestrians | 1,500 | 3,000 | G3 |
| Concurrent micro vehicles | 800 | 1,500 | G3 |
| Buses / trains in service | 40 / 6 | 150 / 20 | G4 |
| Interactive speed with full micro region | 5× sustained | 10× sustained | G3, G5 |
| Max interactive speed (meso) | 600× at 10k | 600× at 50k; 1,800× at 10k | G8 |
| Headless simulated day | ≤ 30 s (10k) | ≤ 60 s (50k, with route workers) | G3, G8 |
| Frame rate (High, 1600×1000) | 60 fps p95 | 60 fps p95 at 50k-city visible load | G5 |
| Sim worker memory | ≤ 250 MB | ≤ 600 MB | G2, G8 |
| 90-day soak | Zero invariant violations, heap growth ≤ 5%/30 days | Same at 50k | G8 |
| Save / load | ≤ 1 s / ≤ 2 s (10k) | ≤ 1.5 s / ≤ 3 s (50k); G0 synthetic 50k rows: [M] 0.79 s / 0.24 s | G0, G8 |
| City generation | medium ≤ 10 s | large ≤ 25 s | G1 |

---

## 11. Known performance risks

| Risk | Signal | Response |
| --- | --- | --- |
| Routing cost (R1) | `routing` phase > 25% of sim CPU in benches | Habit reuse tuning, cache, ALT landmarks, route workers, CCH upgrade |
| Utility decision cost | `decisions` > 15% | Fewer candidates (k 12 → 8), precomputed considerations per facility, skim-only scoring |
| Micro pedestrian density spikes (events) | ped step > 3 ms | Cohorts in meso, attention budget, crowd LOD in presentation |
| Worker → main transfer | frame handling > 1 ms | Lower publish rate at high speed, cull by distance in sim |
| GC pauses | p99 frame/step spikes with GC in profile | Remove allocations in hot paths (pool audits in review) |

---

## 12. Staged validation plan

Each assumption is validated by a benchmark gate at the end of the roadmap phase that first makes
it measurable (`DEVELOPMENT_ROADMAP.md`). Results are recorded on the reference machine in
`bench-results/` with the commit hash, and the [E] values in this document are replaced by [M]
values from V3.

| Gate | Phase | What is measured | Pass [T] | Fallback if it fails |
| --- | --- | --- | --- | --- |
| G0 | 0 | Scheduler: 10⁶ events drain; per-instant loop overhead; snapshot of synthetic 50k-row stores | ≤ 1.5 s; ≤ 2 µs; save ≤ 1.5 s | Calendar queue instead of heap; column codec tuning |
| A2 | 2 | A day with 1,000 and 10,000 people; creating a run, saving, loading and memory with 10,000 (A2-5, A2-6) | ≤ 3 s; ≤ 30 s; ≤ 10 s, ≤ 1 s, ≤ 2 s, ≤ 250 MB | The owner decides |
| G1 | When larger presets are added | Generation time per preset; world memory | medium ≤ 10 s, large ≤ 25 s | Cache generated worlds; simplify W4/W5 |
| G2 | 3 | Citizen memory per entity; decision and agenda cost; headless day with stub travel (10k, 50k) | ≤ 0.8 KB/citizen; CS-6; ≤ 10 s/day at 10k | Fewer candidates, precomputed considerations |
| G3 | 4 | Drive query p95; headless day with cars (10k) | MO-7; ≤ 10 s/day at 10k | The owner decides |
| G3, close-up part (moved by ADR-040) | 6 | Micro cost per entity on M1 Pro; 5× interactive with micro region | ≤ 1.2 µs/entity-step; achieved ≥ 4.8× | Reduce micro budgets; route workers earlier; CCH |
| G4 | 5 | Best way by bus and train p95; headless day and wake-up with cars and lines (10k) | MO-7; the limits of G2 | The owner decides |
| G4, crowd after a concert (moved by ADR-041) | 7 | What many people on one line at once cost | No limit of G2 broken | Decided in Phase 7 |
| G5 | 6 | Frame time per preset with V3 frames; transfer cost | RA-2; frame handling ≤ 1 ms | Lower publish rate; lower presets |
| G8 | 9 | 50k headless day; 600× sustained at 10k and 50k; 90-day soak; save/load at 50k | §10.2 | Cap max speed for large cities; long-term targets move to post-3.0 |

A gate failure is reported in the phase review with measurements and the chosen fallback; it does
not block the next phase unless the fallback changes an interface.

### 12.1 Measured results [M]

**G0 (Phase 0) — passed.** Reference run `bench-results/reference-m1pro/2026-12-18-ccf4a86.json`
(Apple M1 Pro 16 GB, macOS arm64, Node 24.24.0, 3 warm-up + 10 samples, GC before each sample);
details in `docs/implementation/PHASE_0_REPORT.md` §3.

| Measurement | Target [T] | Median [M] | p95 [M] | Verdict |
| --- | --- | --- | --- | --- |
| Schedule + drain 10⁶ events (SD-6) | ≤ 1.5 s | 0.571 s | 0.586 s | Pass |
| Advance-loop cost per instant (sparse events, next-event loop) | ≤ 2 µs | 0.535 µs | 0.544 µs | Pass |
| Snapshot save, synthetic 50k rows, deflate | ≤ 1.5 s | 0.790 s | 0.797 s | Pass |
| Snapshot load, same | ≤ 3 s | 0.241 s | 0.245 s | Pass |

Also measured (reported, no gate): forced 100 ms grid on the same sparse workload 2.70 µs per event
(≈ 5× the next-event loop), empty grid instant 0.24 µs; uncompressed save/load 0.135 s / 0.199 s
(42.9 MB); state hash 1.75 GiB/s; keyed RNG 215 M draws/s (`rand`), 76 M/s (`rand53`). The G0
stores are synthetic random data; citizen, routing, micro-step and memory estimates in §§3–7 stay
[E] until G2/G3/G8.

**G1s (Phase 1, the living district with 100 citizens).** Median of 10 samples. The M1 Pro run decides
(`bench-results/reference-m1pro/2026-12-25-b44f11b.json`); the container is a shared cloud machine and only informs. Details in `docs/implementation/PHASE_1_REPORT.md` §4.

| Measurement | Target [T] | Container [M] | M1 Pro [M] |
| --- | --- | --- | --- |
| One game day | ≤ 0.5 s | 0.176 s | 0.099 s |
| Seven game days | ≤ 3 s | 0.854 s | 0.489 s |
| Browser at 600×: achieved speed | ≥ 95% | 100.0% | 100% (600×, Safari) |
| One wake-up of a citizen with all it causes at once, p95 | 40 µs (no gate) | 530 µs | 276 µs |
| Save / load (24 KB) | reported | 1.2 ms / 2.9 ms | 0.63 ms / 1.6 ms |

**A2 (Phase 2, generated cities, seed 1).** The slowest median of the three characters, from 3 samples each. The M1 Pro run decides
(`bench-results/reference-m1pro/2026-12-25-334bd98.json`), and meets every limit. Details in
`docs/implementation/PHASE_2_REPORT.md` §6.

| Measurement | Target [T] | Container [M] | M1 Pro [M] |
| --- | --- | --- | --- |
| One game day, 1,000 people | ≤ 3 s | 0.65 s | 0.22 s |
| One game day, 10,000 people | ≤ 30 s | 25.9 s (9 s in a fresh start) | 15.4 s |
| Creating the run, 10,000 people | ≤ 10 s | 4.8 s | 2.4 s |
| Save / load, 10,000 people (4.7 MB) | ≤ 1 s / ≤ 2 s | 0.05 s / 0.22 s | 0.02 s / 0.09 s |
| Memory after the day, 10,000 people | ≤ 250 MB | 79 MB | 79 MB |
| Browser at 600×: achieved speed, 10,000 people | ≥ 95% | 100% | 100% (600×, Safari) |

**G2 (Phase 3, 10,000 people for a week, seed 1).** The slowest of the three characters, each once in a fresh process. The M1 Pro run decides
(`bench-results/reference-m1pro/2026-12-25-b844b76.json`): all pass. Safari is what the owner saw. Details in
`docs/implementation/PHASE_3_REPORT.md` §6.

| Measurement | Target [T] | Container [M] | M1 Pro [M] |
| --- | --- | --- | --- |
| One game day, on average over the week | ≤ 10 s | 2.6 s | 1.2 s |
| Creating the run | ≤ 10 s | 1.4 s | 0.8 s |
| Save / load (6.7 MB) | ≤ 1 s / ≤ 2 s | 0.06 s / 0.18 s | 0.04 s / 0.11 s |
| Memory after the week | ≤ 250 MB | 93 MB | 93 MB |
| One person in all tables | ≤ 0.8 KB | 0.18 KB | 0.18 KB |
| One wake-up of a citizen with all it causes at once, p95 | ≤ 40 µs | 50 µs | 21 µs |
| Planning the day, p95 | ≤ 50 µs | 52 µs | 19 µs |
| Browser at 600×: achieved speed | ≥ 95% | 92% at the lowest, at 03:00, otherwise 100% | 100% (600×, Safari) |
| One game day, 50,000 people | reported | 523 s (71 s with 1 GiB for the walking distances) | 237 s |

**G3 (Phase 4, 10,000 people with cars for a week, seed 1).** Measured like G2, on the M1 Pro
(`bench-results/reference-m1pro/2026-12-25-414f88f.json`): all pass, and all targets of G2 still hold. Details in `docs/implementation/PHASE_4_REPORT.md` §6.

| Measurement | Target [T] | Container [M] | M1 Pro [M] |
| --- | --- | --- | --- |
| Asking for a drive in a city that was just loaded, p95 | ≤ 2 ms | 0.11 ms | 0.08 ms |
| One game day with cars, on average over the week | ≤ 10 s | 3.0 s | 1.4 s |
| One wake-up of a citizen with all it causes at once, p95 | ≤ 40 µs | 50 µs | 22 µs |
| Planning the day, p95 | ≤ 50 µs | 56 µs | 24 µs |
| Browser at 600×: achieved speed | ≥ 95% | 100% (Chromium) | 100% (600×, Safari, 03:50 to 10:10) |
| One game day, 50,000 people | reported | 724 s | 365 s |

**G4 (Phase 5, with buses and a train, 10,000 people for a week, seed 1).** Measured like G3. The run on the M1 Pro is still open. Details in `docs/implementation/PHASE_5_REPORT.md` §6.

| Measurement | Target [T] | Container [M] | M1 Pro [M] |
| --- | --- | --- | --- |
| Asking for the best way by bus and train in a city that was just loaded, p95 | ≤ 5 ms | 0.37 ms | open |
| One wake-up of a citizen with all it causes at once, p95 | ≤ 40 µs | 53 µs | open |
| One game day, on average over the week | ≤ 10 s | 3.2 s | open |
