# Cityscape 3.0: Performance Strategy

**Status:** Proposed · **Scope:** population scaling, simulation fidelity, spatial indexing,
memory, CPU, rendering/simulation synchronization, profiling, benchmarking, and the Apple M1 Pro
(16 GB) feasibility assessment with initial and long-term targets.

---

## 1. Principles

1. **Cost follows activity, not population.** Idle citizens cost nothing per tick (DES + analytic
   needs). Only moving things near the camera cost per tick.
2. **Fidelity changes how, never whether.** Every citizen works, shops, pays and occupies places
   at every fidelity tier (`CITIZEN_SYSTEM.md` §13).
3. **Budgets are explicit and measured.** Every phase of the tick and of the frame has a budget,
   and CI benchmarks fail when a budget regresses by more than 10%.
4. **No allocation in steady state.** Hot paths use preallocated typed arrays and pools; GC is
   measured in soak tests.
5. **Measure before parallelising.** One sim thread; route workers only when profiles show
   routing ≥ 25% of sim time (ADR-027).

---

## 2. Baseline from Version 2 (for calibration)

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
**0.6 µs per micro pedestrian-tick and 0.7 µs per micro vehicle-tick** as planning numbers, plus
50% overhead for V3's richer behaviour → **~1 µs per micro entity-tick**. These are estimates to be
replaced by Phase 0/3 measurements on the reference machine.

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
measure: achieved speed s_a vs requested s_r, tick time p95, micro counts
if s_a < 0.95 s_r for 3 s:      shrink micro budget (max micro peds/vehicles) by 25%
                                (entities beyond budget are not materialised; area falls back to meso
                                 starting from the region edge farthest from the camera centre)
elif s_a ≥ s_r and tick p95 < 50% of slice for 10 s: grow budget by 10% up to preset max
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
| Dynamic neighbours (micro) | 2 m uniform grid, counting-sort rebuild into preallocated arrays each tick | V2 technique (after its zero-allocation fix). |
| Vehicles along lanes | Per-lane ordered occupant lists | Leader lookup O(1), no all-pairs. |
| Meso links | Per-link FIFO ring buffers of vehicle handles + exit-time | |
| Journeys reverse index | Hash multimap (open addressing on int keys) | `byTrip`, `byStop`, `byLinkSoon`. |
| Skims | `Uint16Array` minutes per zone pair per mode per band | |
| Route cache | Open-addressing LRU on 64-bit composite keys (two int32 lanes) | |

---

## 6. CPU budgets (simulation thread, M1 Pro)

### 6.1 Per-tick (100 ms game time) budget at the interactive default (5×, 10,000 citizens)

5× means 50 ticks per wall second. One core at ≤ 50% → ≤ 10 ms per tick.

| Phase | Budget | Expected load |
| --- | --- | --- |
| Commands + DES drain | 0.5 ms | ~2–5 events/tick at 10k citizens |
| Micro road (≤ 800 vehicles) | 1.0 ms | |
| Micro transit + rail | 0.3 ms | |
| Micro pedestrians (≤ 1,500) | 2.0 ms | |
| Routing (budgeted) | 1.5 ms | ≤ 3 exact queries/tick |
| Decisions (utility, agenda) | 0.5 ms | |
| Messages, impositions, events, economy | 0.4 ms | |
| Transitions, invariants (sampled), hash | 0.3 ms | |
| Frame publish | 0.5 ms | |
| **Total** | **7.0 ms** | headroom 3 ms |

### 6.2 Throughput at high speed (all meso)

Per simulated day at 50,000 citizens (estimates):

| Work | Count/day | Unit cost | CPU s/day |
| --- | --- | --- | --- |
| Citizen DES events (activities, needs, legs) | 2.0 M | 3 µs | 6.0 |
| Utility decisions | 0.75 M | 15–40 µs | 11–30 |
| Exact route queries (after habit reuse ~35%) | 50 k | 0.3–1.5 ms | 15–75 |
| Meso link events (cars, buses, freight) | 1.2 M | 2 µs | 2.4 |
| Transit dwell/boarding events | 0.2 M | 5 µs | 1.0 |
| Economy postings | 0.4 M | 1 µs | 0.4 |
| Events, emergency, environment | small | — | < 1 |
| **Total** | | | **≈ 36–115 s** |

- Routing dominates the upper range → route cache, habit reuse and (if needed) 3 route workers on
  the remaining performance cores bring routing to ≈ 5–25 s/day wall.
- **600× means one day per 144 wall seconds**, so 50k citizens at 600× is feasible with route
  workers; 10k citizens at 600× is feasible on one thread (≈ 8–25 s/day).

### 6.3 Main thread (rendering), High preset

| Item | Budget |
| --- | --- |
| Frame message handling + interpolation | 1.0 ms |
| Visual dynamics (vehicles, peds) | 1.5 ms |
| Scene/instance buffer updates | 2.5 ms |
| Three.js render submission | 3.0 ms |
| UI | 0.5 ms |
| **Total CPU** | **≤ 8.5 ms** (GPU in parallel, target ≤ 14 ms) |

---

## 7. Memory budgets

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
V2's object-per-entity model (~5.8 KB per resident) would have needed ~290 MB for residents alone
at 50k; SoA brings citizens to ~0.6 KB each.

---

## 8. Profiling and tooling

| Tool | Use |
| --- | --- |
| Built-in telemetry (`sim-host`) | Per-phase ms (p50/p95/p99), events/tick, messages/tick, micro counts, governor state, heap; exposed in the debug panel and bench JSON. Timing calls live in the host, never in domains. |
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
| `core-micro` | Scheduler 10⁶ events; ALT 1k queries; RAPTOR 1k queries; IDM 1k vehicles × 1k ticks; ped 2k × 1k ticks | ≤ +10% vs baseline |
| `day-headless` | Canonical weekday, medium preset (15k) and large (50k) | s/day ≤ target (§10) |
| `rush-hour-interactive` | Large preset 07:30–09:30 at 5× with attention region over CBD | achieved speed ≥ 4.8×, tick p95 ≤ budget |
| `concert-egress` | 4,000 attendees leaving to station and parking | tick p95, no conservation errors |
| `soak-90d` | 90 canonical days at max speed (nightly/weekly) | heap growth ≤ 5%/30 days, zero invariant violations |
| `browser-frame` | Reference scenes × presets (V2 method) | p95 frame ≤ preset target on M1 Pro |

Baselines are recorded on the reference machine; CI machines use relative gates against their own
baseline.

---

## 10. M1 Pro 16 GB feasibility and targets

### 10.1 Assessment

| Resource | Available | Needed (50k, long-term) | Verdict |
| --- | --- | --- | --- |
| CPU single thread (sim) | 1 P-core ≈ 2× V2 test machine | ≤ 70% at 5× interactive; ≤ 100% + route workers at 600× | Feasible |
| CPU parallel | 8 P + 2 E cores | main thread + sim + up to 3 route workers | Feasible |
| Memory | 16 GB unified | ≈ 2 GB tab total | Comfortable |
| GPU | 14/16-core Apple GPU, WebGL2 via Metal (ANGLE) | V2 High preset ran ≤ 16 ms on a weaker machine | Feasible at High with budgets; Ultra at 45 fps |
| Thermal | Sustained performance good | Long soak runs at max speed are sustained loads | Acceptable; benches record sustained, not burst, numbers |

**Conclusion:** the architecture is feasible on the reference machine. The binding constraint is
single-thread simulation time at high speeds with large populations, dominated by routing. It is
addressed by habit reuse, caching, budgets and (if needed) route workers, without multithreading the
simulation core.

### 10.2 Targets

| Metric | Initial target (3.0 launch, end of Phase 8) | Long-term target (post-3.0) |
| --- | --- | --- |
| Citizens | 10,000 (medium preset 15,000 supported) | 50,000 |
| Concurrent micro pedestrians | 1,500 | 3,000 |
| Concurrent micro vehicles | 800 | 1,500 |
| Buses / trains in service | 40 / 6 | 150 / 20 |
| Interactive speed with full micro region | 5× sustained | 10× sustained |
| Max interactive speed (meso) | 600× | 600× at 50k, 1,800× at 10k |
| Headless simulated day | ≤ 30 s (10k) | ≤ 60 s (50k, with route workers) |
| Frame rate (High, 1600×1000) | 60 fps p95 | 60 fps p95 at 50k-city visible load |
| Sim worker memory | ≤ 250 MB | ≤ 600 MB |
| 90-day soak | Zero invariant violations, heap growth ≤ 5%/30 days | Same at 50k |
| Save / load | ≤ 1 s / ≤ 2 s (10k) | ≤ 1.5 s / ≤ 3 s (50k) |
| City generation | medium ≤ 10 s | large ≤ 25 s |

---

## 11. Known performance risks

| Risk | Signal | Response |
| --- | --- | --- |
| Routing cost (R1) | `routing` phase > 25% of tick in benches | Habit reuse tuning, cache, ALT landmarks, route workers, CCH upgrade |
| Utility decision cost | `decisions` > 15% | Fewer candidates (k 12 → 8), precomputed considerations per facility, skim-only scoring |
| Micro pedestrian density spikes (events) | ped step > 3 ms | Cohorts in meso, attention budget, crowd LOD in presentation |
| Worker → main transfer | frame handling > 1 ms | Lower publish rate at high speed, cull by distance in sim |
| GC pauses | p99 frame/tick spikes with GC in profile | Remove allocations in hot paths (pool audits in review) |
