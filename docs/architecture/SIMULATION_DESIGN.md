# Cityscape 3.0: Simulation Design

**Status:** Proposed · **Depends on:** `ARCHITECTURE.md` · **Implements:** principles P1, P5, P6, P8, P10.
Covers the simulation clock, time acceleration, scheduling, the tick pipeline, world-state
management, determinism, save/load, logging, headless execution and debugging.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| S-1 | Simulation results never depend on rendering frame rate, wall-clock time, machine speed or worker count. |
| S-2 | Time can be paused, resumed and accelerated (1× to 600× interactively; unbounded headless). |
| S-3 | Continuous motion that needs it is integrated with a fixed step; everything else is event-scheduled. |
| S-4 | Same seed + config + data packs + command log → identical state hash at every tick (V8). |
| S-5 | Any running simulation can be saved and resumed with identical subsequent behaviour. |
| S-6 | The simulation runs headless in Node with the same code. |
| S-7 | Any entity can be inspected, and the history of followed entities is recorded. |

---

## 2. Time model

### 2.1 One honest time base (ADR-005)

There is exactly one time: **game time**. Walking speed, vehicle speed, dwell times, service
times, opening hours, schedules and wages all use it. A 400 m walk at 1.35 m/s takes 296 s of game
time, whatever the speed setting. Time acceleration changes how much game time passes per wall
second; it never changes how much game time an action takes.

This replaces V2's split time base (motion in unscaled seconds, schedules in 60× game time),
which made commutes take hours of game time and made schedules meaningless.

```ts
/** Integer milliseconds of game time since the run epoch (day 0, 00:00). */
type SimTime = number & { __brand: 'SimTime' };     // safe integer; 2^53 ms ≈ 285,000 years
type Duration = number & { __brand: 'Duration' };   // integer ms

const TICK: Duration = 100;          // micro step = 100 ms game time (10 Hz)
const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

interface ClockView {                // read-only, allocation-free
  readonly now: SimTime;
  readonly tick: number;             // now / TICK
  readonly day: number;              // floor(now / DAY)
  readonly timeOfDay: Duration;      // now mod DAY
  readonly dayOfWeek: 0|1|2|3|4|5|6; // 0 = Monday, offset by config.startDayOfWeek
  readonly dayKind: 'weekday'|'weekend'|'holiday';
}
```

Integers avoid floating drift over months (V2 accumulated `seconds += dt × timeScale` in floating
point). Domain code converts to floating seconds only for physics within one step.

### 2.2 Time acceleration and pacing

The host (not the simulation) decides how many ticks to run per wall-clock second:

```
target game ms per wall ms = speed            (1, 5, 30, 120, 600; 0 = paused)
host loop (worker): every wall slice (~8 ms):
    owed += wallElapsed × speed
    while owed ≥ TICK and sliceBudgetLeft:
        sim.runTick(); owed -= TICK
    if owed > maxBacklog: owed = maxBacklog; report "speed limited" with achieved speed
```

- The simulation only sees ticks. A slow machine runs fewer ticks per wall second (the achieved
  speed drops and the UI shows it), never different ticks. This satisfies S-1.
- The **fidelity governor** (`PERFORMANCE_STRATEGY.md` §4) reacts to sustained "speed limited"
  by shrinking the micro region. The governor's decisions are logged as commands (§6) so replays
  reproduce them.
- **Pause** stops the loop; inspection queries and commands still work (commands queue for the
  next tick, except time-control commands, which apply immediately).
- **Headless** runs ticks back to back (`speed = ∞`), with an optional wall-clock cap.

### 2.3 Speed presets and fidelity

| Preset | Game time per wall second | Default micro region | Intended use |
| --- | --- | --- | --- |
| 1× | 1 s | camera footprint, full | Close-up watching, cinematics |
| 5× (default) | 5 s | camera footprint, full | Normal watching |
| 30× | 30 s | camera footprint, reduced | Following a citizen's day |
| 120× | 2 min | none (all meso); presentation synthesizes | Watching a day pass |
| 600× | 10 min | none | Watching weeks pass |

Above 30×, micro simulation is off by default and the renderer shows meso state synthesized
into plausible visuals (`RENDERING_ARCHITECTURE.md` §5). Unresolved decision U1 covers whether a
stylised "diorama time" presentation should exist on top of this.

### 2.4 Jumping in time

- **Forward:** "skip to 07:00" runs the simulation at maximum speed (all meso, no frames) until
  the target time. Nothing is teleported, so state stays consistent. Cost is bounded by
  headless throughput (≈ 1 day in ≤ 30 s at 10k citizens).
- **Backward:** only by loading a snapshot. The host keeps rolling autosnapshots (every game
  hour for the last 24 hours, every game day for the last 7 days, in memory, compressed).

V2 allowed arbitrary `setHour` jumps and needed `TimeJumpAware` reconciliation in every system;
V3 removes that whole class of bugs.

---

## 3. Scheduling: hybrid discrete-event + fixed micro step (ADR-006)

### 3.1 Why hybrid

Most of what happens in a city is *sparse in time*: a citizen decides at 07:40 and next needs
attention at 07:52 when the bus arrives; an office opens at 08:00; wages are paid on Friday. Scanning
50,000 citizens 10 times a second to discover that nothing happened is waste. Some things are
*continuous*: cars following each other through a junction, pedestrians avoiding each other near the
camera. These need a fixed step for stable integration.

| Process | Mechanism |
| --- | --- |
| Citizen decisions, activity start/end, needs thresholds | DES events |
| Facility open/close, shift changes, production cycles | DES (recurring) |
| Journeys at meso fidelity (walk legs, road links, waiting) | DES events at link exits / leg ends |
| Transit: departures, arrivals at stops (meso), dwell completion | DES |
| Economy: payroll, rent, restock checks, daily ledger compaction | DES (recurring) |
| City events: lifecycle transitions, hazard sampling, fire growth | DES (fire growth every 30 s game time) |
| Weather | DES every game minute |
| Micro road traffic, micro pedestrians, micro transit vehicles, trains on track | Fixed micro tick (100 ms) |

### 3.2 The DES scheduler (`kernel/scheduler`)

```ts
interface ScheduledEvent {
  time: SimTime;            // when
  order: number;            // phase class (see 3.4) — events at the same time run by class
  seq: number;              // global monotonic insertion counter (tie-breaker, deterministic)
  kind: EventKind;          // registered handler id
  target: number;           // handle (citizen, vehicle, facility, …)
  arg: number;              // small payload (e.g. leg index); larger payloads in owner store
}

interface Scheduler {
  schedule(time: SimTime, kind: EventKind, target: number, arg?: number, order?: number): EventHandle;
  cancel(h: EventHandle): void;           // O(1) lazy: generation bump, skipped on pop
  reschedule(h: EventHandle, time: SimTime): EventHandle;
  every(period: Duration, phase: Duration, kind: EventKind, target: number): RecurringHandle;
  drainUntil(t: SimTime, dispatch: (e: ScheduledEvent) => void): number;
}
```

- **Data structure:** a 4-ary min-heap over a SoA arena keyed by `(time, order, seq)`; events
  more than 1 game hour ahead live in a coarse bucketed "far queue" (calendar of hour buckets) and
  are moved into the heap as the hour approaches. This keeps the heap at ~10⁴–10⁵ entries even with
  a million future events (e.g., recurring weekly payroll for every job).
- **Ordering:** `(time, order, seq)` is total and deterministic. Handlers may schedule events at
  the current time; they run in the same drain (after already-queued same-time events).
- **Serialization:** the arena and far-queue buckets are serialized as columns; handles are stable.
- **Ownership:** each `EventKind` belongs to one domain and is dispatched to that domain's handler.

### 3.3 The tick pipeline

Every tick advances `now` by 100 ms and runs these phases, in this order, on the sim thread:

```mermaid
flowchart TB
  A["0 · Commands\napply queued client & governor commands\n(logged with tick number)"] --> B
  B["1 · Discrete events\ndrain DES events with time ≤ now\n(citizens, facilities, meso mobility,\ntransit, economy, city events, weather)"] --> C
  C["2 · Mobility micro step\nsignals → junction grants → road micro (IDM)\n→ transit/rail micro → pedestrians micro\n(fixed dt = 0.1 s)"] --> D
  D["3 · Boundary & hand-over\nmicro↔meso transfers at edge ends,\narrivals → messages, boarding/alighting"] --> E
  E["4 · Message flush\ndeliver queued messages in subscription order\n(handlers enqueue DES events / requests)"] --> F
  F["5 · Imposition apply\nnew/ended impositions routed to handling domains"] --> G
  G["6 · Fidelity transitions\napply governor/attention changes at safe points"] --> H
  H["7 · Housekeeping\ninvariants (sampled), telemetry, state hash (every N ticks)"] --> I
  I["8 · Publish\nframe for client if due; event-log records"]
```

Notes:

- **Message flushes** also happen at the end of phases 1 and 2, so a message raised by an event
  handler can trigger reactions within the same tick. A handler reacting in the same tick may
  schedule DES events at `now`; those are drained in a bounded second pass of phase 1 (max 4
  passes; overflow carries to the next tick, which is deterministic).
- **Same-time ordering** between domains is fixed by the `order` field: environment (0) →
  cityevents (10) → emergency (20) → facilities (30) → economy (40) → citizens (50) → mobility (60).
  The order means, e.g., a facility closes before citizens decide whether to enter it at the same
  instant.
- **Micro step order** inside mobility mirrors V2's proven order (signals before grants before
  car-following before integration before pedestrians), because pedestrians read committed
  vehicle state for crossing safety.

### 3.4 Cost model of a tick

At 50k citizens a typical daytime tick at 5× processes ~5–40 DES events (citizens alone generate
~40 events/day each ≈ 23 events per game second), steps ≤ 3,000 micro pedestrians and ≤ 1,500
micro vehicles, flushes ~10–100 messages. See `PERFORMANCE_STRATEGY.md` §6 for budgets.

---

## 4. Agent update model

| Entity | Normal state | Update mechanism |
| --- | --- | --- |
| Citizen at an activity | indoors / at site | **Zero per-tick cost.** A DES event at the activity's planned end, and need-threshold events computed analytically (needs change linearly per activity, so the time a need crosses a threshold is computed, not polled). |
| Citizen travelling (meso) | in journey | DES events at leg/link boundaries only. Position is derived on demand: `pos = interpolate(leg, (now − legStart)/legDuration)`. |
| Citizen travelling (micro) | embodied pedestrian | Micro tick: steering, avoidance, crossing logic. |
| Vehicle (meso) | on a link queue | DES at link exit time (queue model). |
| Vehicle (micro) | on lane | Micro tick IDM. |
| Facility | — | DES at opening/closing/shift changes; on requests. |
| Business | — | DES daily/weekly cycles; on purchases. |

**Needs are analytic:** each need `n` has a rate depending on the current activity
(`dn/dt = r(activity)`), so `n(t) = n(t0) + r·(t − t0)`, clamped. The citizen stores `(n0, t0, r)`
per need and schedules one "needs review" DES event at the earliest threshold crossing. No
per-tick need updates exist anywhere.

---

## 5. World-state management

1. **One writer per store.** Only the owning domain writes. Other domains get `ReadonlyView`
   types. Debug builds wrap stores with write guards that assert the current phase owner.
2. **No hidden copies.** A domain may cache derived data from another domain only if it
   subscribes to the invalidating messages (documented on the cache).
3. **Immediate consistency on the sim thread.** Requests are applied synchronously by the owner
   unless documented as deferred (deferred requests return a ticket and complete in a later phase).
4. **Overlays on immutable world data.** E.g. `mobility.network.linkStatus[linkId]` overlays the
   immutable `world.roads.links[linkId]`. Clearing an overlay restores the definition exactly.
5. **Conservation invariants** are checked per domain (examples): every citizen is in exactly one
   of {AtFacility, InJourney, Incapacitated}; facility occupancy equals the number of citizens whose
   location references it; every vehicle is on exactly one link/lane/stop/depot/parking space;
   ledger postings balance (sum of all accounts constant except for external sources/sinks, which
   are explicit accounts).

---

## 6. Inputs and the command log

All external influence enters as commands:

```ts
type Command =
  | { k: 'setSpeed'; speed: number }                // not logged into determinism identity
  | { k: 'setAttention'; regions: AttentionRegion[] }   // logged (affects fidelity)
  | { k: 'setWeather'; mode: WeatherMode }
  | { k: 'triggerEvent'; template: EventTemplateId; params: EventParams }
  | { k: 'closeRoad'; links: LinkId[]; until?: SimTime }
  | { k: 'declareHoliday'; day: number; on: boolean }
  | { k: 'governor'; policy: FidelityPolicyChange }     // emitted by the host itself, logged
  | { k: 'save'; slot: string } | { k: 'load'; slot: string };
```

- Commands are stamped with the tick at which they will apply (the next tick start) and appended
  to the **command log**. A run is reproducible from `(SimConfig, snapshot or seed, command log)`.
- **Canonical fidelity mode** (`config.fidelity = 'canonical'`) ignores attention commands and
  uses a fixed, camera-independent policy. CI and benchmarks use it, so results do not depend on
  where anyone looked.
- Speed changes are not part of the deterministic identity: speed only changes pacing.

---

## 7. Determinism (ADR-007, ADR-008, ADR-009)

### 7.1 Randomness

Two kinds of generator in `kernel/rng`:

1. **Sequential streams** for world generation (like V2's `Rng.fork(label)`): one stream per
   stage label, so a stage that changes its consumption never shifts other stages.
2. **Keyed counter-based randomness** for runtime decisions:

```ts
/** Stateless: the same key always yields the same number. */
function rand(seed: u32, stream: StreamId, entity: u32, counter: u32): number; // [0,1)
// implementation: lowbias32-style avalanche hash chained over the four words → 32-bit → /2^32
// (and a 2×32-bit variant giving 53-bit doubles where resolution matters)

interface KeyedRng {             // convenience wrapper bound to (stream, entity)
  next(): number;                // uses and increments a per-(entity,stream) counter in the owner store
  at(counter: number): number;   // explicit counter, e.g. derived from day index
}
```

Why keyed: a citizen's random draws depend only on (seed, purpose, citizen, how many draws it
has made for that purpose). Adding a citizen, reordering iteration or parallelising route queries
cannot change any other citizen's draws. Daily choices use `counter = day × 64 + slot`, which makes
"what does citizen 4,211 do on day 37" a pure function of state, which simplifies debugging.

### 7.2 Ordering

- No iteration over JS `Map`/`Set` unless insertion order is deterministic by construction
  (kernel collections only). Dense handle-indexed arrays are iterated by index.
- No sorting with non-total comparators; every sort key ends with the handle as tie-breaker.
- No dependence on object identity, `WeakMap` timing or GC.

### 7.3 Floating point

- Basic IEEE-754 operations are deterministic in JS. Transcendental `Math` functions are not
  specified bit-exactly across engines. Sim code uses `kernel/dmath` (`sin`, `cos`, `atan2`, `exp`,
  `log`, `pow`, `sqrt` passes through since it is correctly rounded) implemented in plain
  arithmetic, and lint bans the `Math` versions in L0–L2.
- `Math.fround` is not used to emulate float32; positions are float64. Stores may *persist*
  float32 columns (e.g., presentation-only values) only when the value is not fed back into
  decisions.

### 7.4 Verification

- `kernel/hash` computes an FNV-1a/xxHash32 digest per store column; the host combines them into
  a per-domain and a global state hash every N ticks (N = 600 = 1 game minute by default).
- CI runs: (a) the same scenario twice in one process; (b) in two processes; (c) save at T, load,
  continue → compare hashes with an uninterrupted run; (d) Node vs. headless Chrome (weekly).
- On mismatch, `tools/determinism-diff` bisects by tick and then by store column.

---

## 8. Save, load and snapshots (ADR-023)

### 8.1 Format

```
CSSNAP container (little-endian)
  header: magic "CSS3", formatVersion, SimConfig (JSON), dataPack ids+hashes, worldHash,
          now, tick, rng seed, global state hash
  chunk*: { id: u32 (domain.store), schemaVersion: u16, codec: none|deflate, length, crc32, bytes }
          columns written as raw typed-array bytes; arenas as (offsets, data) pairs
  chunk "sched": scheduler arena + far-queue buckets
  chunk "msgq": undelivered messages (normally empty at tick boundary)
  chunk "cmdlog": optional command log since last full snapshot
```

- The world definition is **not** stored when it can be regenerated: a snapshot records
  `worldHash` + generation inputs; load regenerates and verifies the hash. A `--embed-world` option
  stores it (needed once player edits exist).
- Compression: `CompressionStream('deflate-raw')` (browser and Node ≥ 18). Expected size at 50k
  citizens: 20–40 MB raw, 5–12 MB compressed.
- Storage: IndexedDB (browser, one object per slot + metadata); files in Node. Export/import as a
  downloadable `.cssave` file.

### 8.2 Versioning and migration

Each chunk has a schema version. Loaders support the current and previous minor version via
per-chunk migration functions; incompatible saves are refused with a clear message. The save
format version is bumped on any column change (CI test compares a golden schema manifest).

### 8.3 Snapshot uses

| Use | Mechanism |
| --- | --- |
| Save/load | Full snapshot on demand; autosave every game day (configurable). |
| Rewind | Rolling in-memory snapshots (§2.4). |
| Bug reports | Snapshot + command log since snapshot + config → exact reproduction. |
| Tests | Golden snapshots at scenario checkpoints. |
| Route workers | Immutable graph + cost-table snapshots, versioned by tick. |

All snapshots are taken at a tick boundary after phase 8, when message queues are empty.

---

## 9. Event logging

| Level | Content | Retention |
| --- | --- | --- |
| `city` | City events and their phase changes, major incidents, daily summaries | Kept for the whole run (compact records). |
| `domain` | Domain messages (journeys disrupted, admissions refused, dispatches) | Ring buffer, last 2 game hours; streamable to file headless. |
| `trace` | Per-entity decision traces for *followed* entities (why a choice was made, with utility scores) | Flight recorder per followed entity, last 7 game days. |
| `debug` | Verbose developer logs | Off by default. |

```ts
interface EventLogRecord {
  time: SimTime; seq: number; level: 'city'|'domain'|'trace'|'debug';
  kind: string;            // e.g. "journey.disrupted"
  subject: number;         // handle
  data: Record<string, number | string>;   // small, flat
}
```

Records are also the feed for the UI timeline, notifications and (later) audio.

---

## 10. Headless execution

`apps/headless` CLI:

```
cityscape run       --seed harbor --size medium --days 30 --out runs/harbor-30d
cityscape replay    --snapshot s.cssave --log cmds.ndjson --until day:31@08:00
cityscape scenario  scenarios/road-accident.json        # see ARCHITECTURE_VALIDATION.md
cityscape bench     --suite core --json bench-results/
cityscape verify    --determinism --runs 2 --days 3
cityscape inspect   --snapshot s.cssave --citizen 4211   # dump agenda, journey, ledger
```

Scenario files declare: config, seed or snapshot, scripted commands at times, assertions
(e.g. "by 09:00 ≥ 95% of employed citizens are at work", "journey j reached destination"),
metrics to export. Scenario tests run in CI.

---

## 11. Debugging and inspection

- **Inspection API** (protocol query messages): `getEntity(handle)` returns a structured view of
  any entity (citizen: identity, needs, agenda, current activity/journey, money, relationships,
  recent trace); `listAt(position, radius)`; `facilityState(id)`; `linkState(id)`; `eventState(id)`.
- **Follow mode** turns on trace logging for that entity and keeps it in micro fidelity when it is
  inside the camera view.
- **Invariant runner**: per-domain `checkInvariants`; sampled every second in debug, daily in
  release; violation → log + optional pause with the offending entity highlighted.
- **Time-travel debugging**: load rolling snapshot, replay to tick N with tracing enabled for chosen
  entities.
- **Debug overlays** (presentation): route of followed citizen, journey legs, link densities, DES
  queue size heatmap, fidelity regions, ownership violations.
- **Telemetry panel**: per-phase ms, events/tick, messages/tick, micro counts, governor state.

---

## 12. Acceptance criteria

| ID | Criterion | Measured by |
| --- | --- | --- |
| SD-1 | 1,000-tick runs at 1×, 5× and headless produce identical state hashes. | CI determinism test |
| SD-2 | A 3-day canonical run produces identical hashes in two separate Node processes and in headless Chrome. | CI (nightly) |
| SD-3 | Save at day 2 12:00, load, continue to day 3 → hash equals uninterrupted run. | CI |
| SD-4 | Throttling the worker to 25% CPU lowers achieved speed but not results. | Test with artificial slice budget |
| SD-5 | No per-tick cost for citizens at activities: tick time with 50k citizens all at home at 03:00 ≤ 0.5 ms (M1 Pro). | Bench |
| SD-6 | DES drain of 10⁶ scheduled events completes in ≤ 1.5 s (M1 Pro, Node). | Micro-benchmark |
| SD-7 | Snapshot of a 50k-citizen city saves in ≤ 1.5 s and loads in ≤ 3 s, ≤ 15 MB compressed. | Bench |
| SD-8 | Every domain implements serialize/deserialize/invariants before it is merged. | PR checklist + CI |
