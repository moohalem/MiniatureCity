# Cityscape 3.0: Architectural Decision Records

Format: each ADR has **Context**, **Decision**, **Alternatives considered**, **Consequences**
and, where relevant, **Keeps open** (future directions it deliberately preserves). Status is
`Proposed` until the owner approves the architecture; then `Accepted`. Superseding an ADR requires
a new ADR that references it.

| # | Title | Status |
| --- | --- | --- |
| 001 | Modular monolith with enforced package boundaries | Proposed |
| 002 | TypeScript as the single implementation language | Proposed |
| 003 | Simulation in a dedicated Web Worker; same code headless in Node | Proposed |
| 004 | Frame transport by transferable buffers; shared memory optional | Proposed |
| 005 | One honest game-time base | Proposed |
| 006 | Hybrid discrete-event scheduling + fixed micro step | Proposed; no steps near the camera (ADR-040, ADR-042) |
| 007 | Integer time and integer money | Proposed |
| 008 | Keyed counter-based randomness at runtime; forked streams for generation | Proposed |
| 009 | Determinism scope and deterministic math | Proposed |
| 010 | Data-oriented domain stores instead of an ECS framework | Proposed |
| 011 | Single-owner state; queries, requests, messages, impositions | Proposed |
| 012 | Citizen AI: agenda + utility + hierarchical FSM (no BT, no GOAP) | Proposed |
| 013 | Fidelity tiers with conservation; fidelity policy as logged input | Proposed; one model for all distances (ADR-040, ADR-042) |
| 014 | Unified multimodal mobility: one Journey/Leg model, one owner | Proposed |
| 015 | Routing algorithms: A*/ALT, RAPTOR, skims | Proposed; ADR-040 applies to cars, and ADR-041 to public transport |
| 016 | Event-based mesoscopic link-queue traffic outside the attention region | Proposed; events everywhere, without limited room (ADR-040, ADR-042) |
| 017 | Facility capability model | Proposed; until Phase 3, facility types are data (Phase 1 amendment, ADR-039) |
| 018 | City events as entities that act through impositions | Proposed; in 3.0, the smaller form of ADR-043 |
| 019 | General planar road graph from day one | Proposed |
| 020 | Semantic-first world generation; visuals derived | Proposed |
| 021 | Three.js WebGL2 renderer, WebGPU evaluated later | Proposed |
| 022 | Visual-only dynamics live in presentation | Proposed |
| 023 | Versioned chunked binary snapshots + command log | Proposed |
| 024 | Build and distribution: pnpm workspaces, Vite, static site primary | Proposed |
| 025 | Data packs in JSON with runtime schemas | Proposed |
| 026 | Testing strategy and tools | Proposed |
| 027 | One simulation thread; parallelism only for pure queries | Proposed |
| 028 | Shared plans as owned commitments | Proposed; in Phase 3, ADR-039 applies |
| 029 | Economy as a double-entry domain with no outgoing domain dependencies | Proposed |
| [030](../implementation/phase-1/PHASE_1_DECISIONS.md) | Phase 1 is a living-district vertical slice | Accepted (2026-12-24) |
| [031](../implementation/phase-1/PHASE_1_DECISIONS.md) | World source: one authored district, deterministic builder, regenerate-and-verify | Accepted (2026-12-24) |
| 032 | Cross-domain ports and request scopes under the ownership audit | Accepted (2026-12-24) |
| [033](../implementation/phase-1/PHASE_1_DECISIONS.md) | Persistent external identifiers separate from handles | Withdrawn for Phase 1 (2026-12-24) |
| [034](../implementation/phase-1/PHASE_1_DECISIONS.md) | Citizen behaviour: agenda and utility, one wake-up, fixed-point needs | Accepted (2026-12-24) |
| [035](../implementation/phase-1/PHASE_1_DECISIONS.md) | Phase 1 mobility: meso walking and one functional bus route | Accepted (2026-12-24) |
| [036](../implementation/phase-1/PHASE_1_DECISIONS.md) | Simulation-to-client contract for Phase 1 | Accepted (2026-12-24) |
| [037](../implementation/phase-1/PHASE_1_DECISIONS.md) | Economy core is part of Phase 1 | Accepted (2026-12-24) |
| 038 | Generated cities: a bent chessboard, identified by the config | Accepted (2026-12-25). Pavements come in Phase 6 instead of Phase 4 (ADR-040) |
| 039 | Simple shared plans, buildings as data, and friendships that do not change yet | Accepted (2026-12-25) |
| 040 | Traffic by events only: simple crossings, and one car with one driver for a household | Accepted (2026-12-25) |
| 041 | Public transport: a train is one more line, people know the timetable, and at most one change is planned | Accepted (2026-12-25). No taxis in 3.0 (ADR-043) |
| 042 | The city in 3D: the look of Version 1, smooth before sharp, and gardens on empty lots | Accepted (2026-12-26). It changes ADR-040: lights, lanes, pavements. ADR-045 changes its points 3 and 5 |
| 043 | City events in 3.0: one small framework, four effects, and three or four events | Accepted (2026-12-26). It makes ADR-018 smaller |
| 044 | Nobody dies in 3.0, and injuries can only come later | Accepted (2026-12-26) |
| 045 | Order in the streets: the picture keeps people and vehicles apart, car parks are real, and people wait on the platform | Accepted (2026-12-27). It changes ADR-042 |
| 046 | Bus stops: one list of places, far-side only, and a shelter where it fits | Accepted (2026-12-29) |
| 047 | The economy: one payday, companies, and tickets at the moment of boarding | Accepted (2026-12-29). It makes ADR-029 smaller for 3.0 |

The full records of ADR-030, 031 and 033–037, and the Phase 1 amendment of ADR-017, are in
[PHASE_1_DECISIONS.md](../implementation/phase-1/PHASE_1_DECISIONS.md).

---

## ADR-001 Modular monolith with enforced package boundaries

**Context.** The simulation has ~10 tightly interacting domains that must share a clock, a
deterministic order and in-memory state at 10 Hz. V2 was a monolith without enforced boundaries
(e.g., `PedestrianSystem` reaching into `TrafficSystem` internals). The brief asks to avoid
premature microservices.

**Decision.** One deployable (one simulation process/worker) organised as pnpm workspace packages
with TypeScript project references; each package exposes a single public API; allowed
dependencies are declared and checked by `dependency-cruiser` in CI; no cycles.

**Alternatives.** (a) *Microservices / separate processes per domain:* network/IPC latency per
interaction, distributed determinism and ordering, far more operational complexity, no benefit
for a single-user offline app. (b) *Single package with folders:* no enforcement; V2 showed
boundaries erode. (c) *Plugin architecture with dynamic loading:* unnecessary indirection for
first-party domains; extension registries give the needed openness.

**Consequences.** Fast in-process calls; clear ownership; boundary violations fail CI; slightly
more ceremony (ports files, project references).
**Keeps open.** Later splitting a domain into its own worker (e.g., region partitions) because
domains already talk through ports and messages.

## ADR-002 TypeScript as the single implementation language

**Context.** Browser delivery, Three.js rendering, headless Node runs and a team (human + AI
agents) fluent in TypeScript. V2 is TypeScript with strict typing and Vitest.

**Decision.** TypeScript 7 (strict, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`) for
all packages. Performance-critical code uses typed arrays and data-oriented layouts.

**Alternatives.** (a) *Rust → WASM for the simulation:* faster compute, real 64-bit ints and SIMD;
but two languages, a JS↔WASM boundary for every port, slower iteration, fewer contributors; the
measured hot paths (µs-level per entity) do not need it at our targets. (b) *C#/Unity or C++/Unreal:*
not browser-first, would discard the Three.js investment. (c) *JavaScript without types:* loses
the safety needed for a large codebase.

**Consequences.** One toolchain; code shared across sim, headless, workers and presentation. JS
performance ceiling is managed by data-oriented design and budgets.
**Keeps open.** Moving isolated pure kernels (RAPTOR, meso queue, ped steering) to WASM behind the
same interfaces if benchmarks require it.

## ADR-003 Simulation in a dedicated Web Worker; same code headless

**Context.** V2 ran simulation and rendering on the main thread; the sim stole frame time
(2–3 ms/tick at 30 Hz, several ticks per frame at speed) and the frame loop paced the sim. The brief
requires that simulation never depend on frame rate and that headless execution exists.

**Decision.** In the browser, `sim-host` runs in one dedicated Worker; the main thread runs
presentation and UI. In Node, `sim-host` runs in-process. Hosts are thin adapters over the same
`sim-host` core.

**Alternatives.** (a) *Main thread with time slicing:* simplest, but sim and render compete for
16 ms. (b) *Server process (local Node server):* adds installation and networking. (c) *Multiple
sim workers:* see ADR-027.

**Consequences.** Clean isolation (renderer crash or GC does not touch sim); messaging overhead
(small with transfers); debugging across threads (mitigated by inspection API).

## ADR-004 Frame transport by transferable buffers; shared memory optional

**Context.** `SharedArrayBuffer` requires cross-origin isolation (COOP/COEP headers), impossible
for a `file://` single-file build and for some static hosts. Frames are ~100–150 KB at ≤ 30 Hz.

**Decision.** Frames are typed-array buffers moved with `postMessage` transfer lists and recycled
through a buffer pool. A `SharedArrayBuffer` triple-buffer transport is an optional optimisation
when `crossOriginIsolated` is true. Both implement one `FrameTransport` interface.

**Alternatives.** Structured-clone of objects (allocation and copy cost); SAB-only (breaks
offline/single-file and some hosts).

**Consequences.** Works everywhere; ~1–2 MB/s transfer is negligible.

## ADR-005 One honest game-time base

**Context.** V2 advanced the clock by `dt × timeScale` (60×) but moved agents with unscaled `dt`,
so a 5-minute walk took 5 game hours; schedules could not be consistent with movement. Commutes,
lateness, opening hours and transit timetables are central to V3.

**Decision.** All simulation uses game time. Speed = game seconds per wall second, implemented by
running more ticks. At high speeds, fidelity drops (ADR-013) rather than time being "cheated".

**Alternatives.** (a) *V2 split time:* visually calm at high speed, but breaks every schedule-based
system. (b) *Time compression of distances (scale world):* distorts the whole simulation.
(c) *Stylised presentation time on top of honest sim time:* possible later as a presentation
feature (unresolved U1); it does not change the simulation.

**Consequences.** Correct, comparable timings; at 30×+ cars visibly move fast when micro; the
default speed and camera behaviour must make this pleasant (UX work in Phase 5).

## ADR-006 Hybrid discrete-event scheduling + fixed micro step

**Context.** Most city activity is sparse in time; motion near the camera is continuous. V2
scanned every agent every tick.

**Decision.** A deterministic DES scheduler drives everything that happens at discrete times
(decisions, activities, meso movement, timetables, economy, events), and game time advances
directly from one event to the next. A fixed 100 ms micro step integrates continuous motion, on a
fixed time grid, **only while micro entities exist**. One advance loop orders both
(`SIMULATION_DESIGN.md` §3.3). With no micro work, no 100 ms steps run at all, so 600× all-meso
runs pay only for events.

**Alternatives.** (a) *Pure fixed-step for everything:* simple, cost ∝ population × ticks.
(b) *Global fixed tick with DES drained per tick:* at 600× this is 6,000 mostly empty ticks per
wall second. (c) *Pure DES including micro motion:* car-following and avoidance are naturally continuous; DES
would need very fine events. (d) *Variable-step integration:* breaks determinism across machines.

**Consequences.** Cost scales with activity; idle citizens and idle time cost nothing; two mechanisms to
understand (documented, with one pipeline).

## ADR-007 Integer time and integer money

**Decision.** `SimTime`/`Duration` are integer milliseconds; money is integer cents. Floating point
only inside a step's physics and in utilities.
**Alternatives.** Float seconds (drift over months, V2's approach), BigInt (slow).
**Consequences.** Exact accounting and scheduling; conversions at boundaries.

## ADR-008 Keyed counter-based randomness at runtime; forked streams for generation

**Context.** Shared sequential RNG streams make every random draw depend on everything drawn
before it: adding an agent or reordering a loop changes the whole run, and parallel route queries
would be nondeterministic.

**Decision.** World generation uses sequential forked streams per stage (V2 practice). Runtime
decisions use a stateless keyed hash `rand(seed, stream, entity, counter)`; counters are per
entity and purpose (or derived from day/slot).

**Alternatives.** One global stream (fragile); per-entity stateful PRNGs (state per entity, order
still matters for shared events); crypto RNG (slow, unnecessary).

**Consequences.** Local reproducibility ("what does citizen N do on day D" is a pure function),
order independence, safe parallel queries. Hash quality must be tested (statistical test in CI).

## ADR-009 Determinism scope and deterministic math

**Decision.** Determinism is guaranteed bit-exact on V8 (Chrome, Edge, Node) for the same build,
config, data packs and command log; best-effort on other engines. Sim code uses `kernel/dmath`
instead of `Math.sin/cos/exp/log/pow/atan2`; lint enforces it. Iteration order rules and kernel
collections enforce ordering.
**Alternatives.** Cross-engine bit-exactness (requires dmath everywhere and fixed-point physics,
heavy); no determinism (untestable).
**Consequences.** Replays, golden tests and bug reports work; small effort for dmath; Safari/Firefox
runs are valid but not hash-comparable unless dmath coverage is complete (goal, not guarantee).

## ADR-010 Data-oriented domain stores instead of an ECS framework

**Context.** The brief asks to justify ECS before adopting it. ECS gives cache-friendly iteration
and dynamic composition of components, with systems iterating archetypes.

**Decision.** Each domain owns SoA tables of typed arrays for its entity kinds, with generational
handles, free lists and arenas. No general ECS framework.

**Alternatives.** (a) *ECS (bitecs-style or custom):* performance similar to SoA, but entity
composition is mostly fixed in our domain (a citizen is always a citizen); ECS encourages any system
to write any component, which conflicts with single-owner state (ADR-011) and makes determinism
reasoning harder. (b) *Object graphs (V2):* simple but ~10× memory and GC pressure at 50k.

**Consequences.** ECS-like performance with explicit ownership; slightly more code per entity kind;
schema per store doubles as the snapshot schema.

## ADR-011 Single-owner state; queries, requests, messages, impositions

**Decision.** Every piece of mutable state has exactly one owning domain. Cross-domain interaction
uses four mechanisms only: queries (read), requests (owner applies), messages (notifications), and
impositions (event consequences). See `ARCHITECTURE.md` §7.
**Alternatives.** Shared blackboard/world state writable by all (fast to start, unmaintainable);
pure message passing for everything (latency and complexity for simple reads).
**Consequences.** Clear debugging ("who changed this?" has one answer); enforced by types and debug
write guards.

## ADR-012 Citizen AI: agenda + utility + hierarchical FSM

**Context.** Brief requires evaluating FSM, HFSM, utility AI, behaviour trees, GOAP and hybrids.
Analysis in `CITIZEN_SYSTEM.md` §6.1.

**Decision.** Daily activity-based agenda (structure), utility selection at decision points
(choice), hierarchical FSM (execution and interrupts), message-driven reactions.

**Alternatives.** BT (re-ticking cost, second paradigm, still needs utility for choice); GOAP
(search cost per decision at 50k agents, small structured action space, harder determinism and
debugging); pure FSM (state explosion); pure utility (no lifecycle structure); MATSim-style
co-evolutionary replanning (offline, iterative, not within-day).

**Consequences.** Decisions cost ~15–40 µs at ~15 points per day per citizen; behaviour is
explainable via utility traces; tuning work in data packs.
**Keeps open.** BTs for specialised roles (emergency on-scene procedures) if their FSMs grow large.

## ADR-013 Fidelity tiers with conservation; fidelity policy as logged input

**Decision.** Micro/meso movement tiers for citizens, vehicles and crowds; identical decision logic
across tiers; transitions at edge boundaries; conservation invariants; attention and governor
changes logged as commands; canonical camera-independent mode for tests.
**Alternatives.** Full micro everywhere (too costly); statistical background population (citizens
would stop existing as individuals, violating the brief); camera-dependent fidelity without logging
(nonreproducible).
**Consequences.** Scales to 50k; calibration work to keep tiers consistent (CS-7, MO-4).

## ADR-014 Unified multimodal mobility: one Journey/Leg model, one owner

**Context.** V2 had independent traffic and pedestrian systems with their own demand, linked by
narrow gates; buses were a side feature. The brief forbids transportation systems that cannot
communicate.

**Decision.** `mobility` owns all networks' runtime status, all vehicles, all journeys and legs,
all passengers and queues. Every movement is a journey of legs, executed by registered leg
executors; citizens and businesses are the only sources of journeys.
**Alternatives.** Separate traffic/transit/pedestrian systems with adapters (V2 direction;
cross-mode journeys and disruptions become integration work every time).
**Consequences.** Mobility is the largest domain (internally modular: networks, routing, journey
manager, executors). Disruptions propagate via reverse indexes.

## ADR-015 Routing algorithms: A*/ALT, RAPTOR, skims

**Decision.** Walk: A*; drive: A* with ALT landmarks over time-dependent link costs; transit: RAPTOR
with real-time adjustments; multimodal by access/egress decomposition; destination and mode choice
use zone skims; exact routing only for chosen options; habit reuse and caching.
**Alternatives.** Contraction Hierarchies (fast queries but weights change constantly with
congestion/closures; CCH is the upgrade path); CSA (connection scan) for transit (comparable; RAPTOR
handles transfers/Pareto rounds naturally); Dijkstra everywhere (too slow at scale).
**Consequences.** Proven algorithms with predictable costs; ALT stays valid when costs rise.

## ADR-016 Event-based mesoscopic link-queue traffic

**Decision.** Outside the attention region, road vehicles move through link queues with free-flow
time, flow capacity and storage capacity (spillback), processed as DES events at link exits.
**Alternatives.** Macroscopic cell transmission (no individual vehicles, breaks journeys/passengers);
time-stepped queue sim (cost ∝ links × seconds); micro everywhere (too costly).
**Consequences.** Individual vehicles always exist (journeys, passengers, emergency units work at
any fidelity); cost ∝ link traversals.

## ADR-017 Facility capability model

**Decision.** A facility is a composition of capabilities from a data-defined type; each capability
kind is a module implementing a common interface (activities, opening, admission, service time,
imposition handling). Citizens search by activity, not by building type.
**Alternatives.** Class hierarchy of building types (rigid, multiple-function buildings awkward);
per-type switch statements (V2 style, every new type touches many systems).
**Consequences.** New building types are data-only; new capability kinds are one module.

## ADR-018 City events act through impositions

**Decision.** City events are entities owned by `cityevents` with template-defined lifecycles;
consequences are declarative impositions handled by the affected domains; downstream reactions are
messages; cascades are new reported events with explicit causes.
**Alternatives.** Event handlers calling domain internals directly (spaghetti, ownership violations);
pure message broadcast (no lifecycle, no lifting of effects).
**Consequences.** Effects are always lifted on resolution (EV-2); new events are mostly data.

**In 3.0,** ADR-043 applies: four effects, which are read from the active events, and no cascades.

## ADR-019 General planar road graph from day one

**Decision.** Roads, junctions and blocks are a general planar graph with polyline geometry; 3.0's
generator constrains junction degree (3–4) and angles (60°–120°).
**Alternatives.** Keep V2 grid (cannot express terrain, rivers, rail corridors, organic districts);
fully free-form from day one (junction geometry risk too high).
**Consequences.** Junction geometry builder is new work (risk R5) but unlocks the world brief.

## ADR-020 Semantic-first world generation; visuals derived

**Decision.** Generation decides function first (programme, facility types, capacities, entrances),
then chooses visual recipes and parameters. The renderer builds geometry from recipes.
**Alternatives.** V2 order (recipe decided function; semantics inferred later).
**Consequences.** Simulation identity is independent of visuals (WG-7); recipes can be replaced or
authored assets introduced without touching simulation.

## ADR-021 Three.js WebGL2 renderer, WebGPU evaluated later

**Decision.** Three.js `WebGLRenderer` with ported V2 GLSL; materials behind a factory; WebGPU
evaluation gate in Phase 5 (`RENDERING_ARCHITECTURE.md` §12).
**Alternatives.** WebGPU-first (rewrite all shaders to TSL/WGSL now, browser coverage risk);
Babylon.js (no reason to discard V2 work); custom engine (cost).
**Consequences.** Fast path to V2 visual parity.

## ADR-022 Visual-only dynamics live in presentation

**Decision.** Suspension, steering angles, wheel spin, gait and door animations are computed in
presentation from frame data. V2's `VehicleDynamics` moves there.
**Consequences.** Simulation smaller and purely about truth; renderer can be replaced or restarted.

## ADR-023 Versioned chunked binary snapshots + command log

**Decision.** Snapshot container of per-store column chunks with schema versions and CRCs,
compressed with `CompressionStream`; world regenerated from inputs and verified by hash; command
logs for replay; IndexedDB in browsers, files in Node (`SIMULATION_DESIGN.md` §8).
**Alternatives.** JSON (5–10× larger/slower, float formatting pitfalls); SQLite-WASM (adds a
dependency and query layer we do not need).
**Consequences.** Fast, compact saves; migration functions per chunk version required.

## ADR-024 Build and distribution

**Decision.** pnpm workspaces; TypeScript project references; Vite for `apps/web` (workers bundled
as module workers); `tsx`/esbuild for `apps/headless`; dependency-cruiser; primary distribution is
a static site (any static host or `npx serve`), with an optional single-file build that inlines the
worker as a blob and uses transfer-based frames (U2).
**Alternatives.** Single-file only (V2: blocks SAB, complicates workers, saves and assets);
Electron/Tauri desktop wrapper (possible later for COOP/COEP and file access; not needed now).
**Consequences.** Users run from a URL or local static server; offline remains possible.

## ADR-025 Data packs in JSON with runtime schemas

**Decision.** All tunables and content (building types, capabilities, activities, needs, traits,
schedules, vehicle classes, transit policies, event templates, hazard coefficients, prices,
programme rules, recipes' palettes) live in versioned JSON data packs validated with Zod schemas at
load; TypeScript types are inferred from schemas. Packs are hashed into the run identity.
**Alternatives.** TS constants (V2 `Config.ts`: requires rebuilds, no modding); YAML (ambiguous
parsing); custom DSL (cost).
**Consequences.** Data-driven tuning; validation errors at load, not mid-run.

## ADR-026 Testing strategy and tools

**Decision.** Vitest for unit and integration tests; fast-check property tests (graph algorithms,
scheduler ordering, conservation); headless scenario tests (`ARCHITECTURE_VALIDATION.md` scenarios
as executable files); golden determinism hashes; Playwright for browser smoke, visual regression
(screenshot diff with tolerance) and browser benchmarks. Each domain ships a test harness with fake
ports.
**Consequences.** Every subsystem testable alone (P9); CI time managed by tiers (PR: unit + short
scenarios; nightly: long scenarios, soak, cross-runtime determinism).

## ADR-027 One simulation thread; parallelism only for pure queries

**Context.** The brief asks to justify multithreading. Parallel mutation of shared simulation state
requires partitioning, synchronisation and deterministic merge, a large complexity cost.

**Decision.** All simulation state is mutated by one thread. Pure, read-only computations (route
queries) may run in a worker pool against immutable snapshots, with results applied in request
order at a later tick; enabled only when profiling shows routing ≥ 25% of sim time.
**Alternatives.** Spatial partitioning across workers (complex boundaries for journeys crossing
partitions, deterministic merge needed); job-system parallelism within phases (needs
SharedArrayBuffer, see ADR-004, and careful ordering).
**Consequences.** Simple, deterministic core; the throughput ceiling is one core for state mutation,
which `PERFORMANCE_STRATEGY.md` §10 estimates [E] to be sufficient for 50k citizens; this is
validated at benchmark gates G3 and G8 before being relied on.
**Keeps open.** Regional partitions (4.x) because domains communicate through ports/messages.

## ADR-028 Shared plans as owned commitments

**Context.** Group activities (school drop-off, friends at a concert, family shopping, carpools)
need invitations, RSVPs, shared travel, rendezvous, cancellation and partial attendance. Without a
first-class model, each case becomes special logic in agendas and journeys.

**Decision.** A `Commitment` entity owned by `citizens` represents every shared plan, with
participants, RSVP and attendance states, a travel policy (`together`, `meetAtVenue`,
`rendezvous`, `pickup`) and kind policies from a registry. Agendas reference commitments; mobility
provides generic party journeys and pick-up/drop-off/rendezvous legs (`CITIZEN_SYSTEM.md` §12).
**Alternatives.** Ad-hoc joint agenda items with shared ids (no place for RSVP, quorum or
cancellation rules); a separate "social" domain (splits citizen state across owners).
**Consequences.** One protocol for all group behaviour; new kinds are policies; party journeys keep
groups together across all legs.

## ADR-029 Economy as a double-entry domain with no outgoing domain dependencies

**Context.** Jobs, budgets and purchases are needed from Phase 2, freight and inventory from
Phase 7. The economy interacts with citizens, facilities and mobility.

**Decision.** `economy` owns accounts, postings (double entry, integer cents), leases, job
positions, businesses, stock and freight orders, and imports no other domain. Others call its ports
(`purchase`, `payFare`, `book`, `hire`, queries); it reaches others only through messages
(`FreightOrderCreated`, `ShiftCancelled`, `BusinessHoursChanged`). Contract in `ARCHITECTURE.md`
§6.7; an economy core ships in Phase 2.
**Alternatives.** Money fields on citizens and businesses updated by whichever system (no
conservation, no audit trail); economy calling mobility/facilities directly (dependency cycles).
**Consequences.** Conservation is checkable daily; the economy can be tested alone; Phase 7 extends
without changing callers.

## ADR-032 Cross-domain ports and request scopes under the ownership audit

**Status.** Accepted by the owner on 2026-12-24 (#18); port contract refined by Phase 1 decision D12
(#20). Implemented in Phase 1 PR 1. Builds on ADR-011.

**Context.** Requests are synchronous calls into the owner (`ARCHITECTURE.md` §7.2), but the Phase 0
ownership audit reports every change to a store the dispatching domain does not own, so a legitimate
request looked like a violation. The host also had no port mechanism.

**Decision.** Host-mediated request scopes.
- A domain publishes `exposePorts({ read, request })` once, in `register()`. Another domain gets the
  same two groups from `portsOf(domain)`, only for domains in its `requires`.
- Request ports run in `audit.request(owner, …)`. Scopes nest; each frame may change only its owner's
  stores. Domains entered by a call are skipped by the frames around them. Calling a domain that is
  already on the chain throws `ReentrantRequest`, in every audit mode.
- Read ports (and, later, client queries) run in a read-only context. Request ports, the stores' write
  entry points, message sends and scheduler changes throw `ReadOnlyViolation` there, in every audit
  mode. An audited frame also hashes every store, the owner's included.
- Request and read-only frames are checked on return and on throw; a detected change wins and carries
  the original error as `cause`, and fails the dispatch even if domain code catches it.
- Each `init` is audited like a handler and gains no extra authority.

**Alternatives.** Turning the audit off for cross-domain calls (loses the only run-time check of
single-owner state); all cross-domain changes as messages (multi-instant hand-overs, contradicts
§7.2 and §7.3); proxies around ports or arrays (hot-path cost, harder to type).

**Consequences.** Phase 0 domains are unaffected. The release build pays for the chain and the
read-only depth, not for hashing. Not added: transactions, rollback, new messaging, plug-ins.
Accepted limitations: with the audit `'off'`, a write through a raw array kept from before a read-only
context is not detected, so `col()` and `data` must never be kept across calls; and a foreign write
to a domain that the same call also enters is not detected by the outer frame.

## ADR-038 Generated cities

**Status.** Accepted by the owner on 2026-12-25 (#53). Implemented in Phase 2 from PR 1 on. It adds a second
source of worlds to ADR-031.

**Context.** Phase 2 needs cities with different characters. The full pipeline of `WORLD_GENERATION.md` needs a
geometry library, repairs and many special cases. The documents also disagreed on whether the version of the
generator belongs to the world hash.

**Decision.** The details are in [PHASE_2_PLAN.md](../implementation/phase-2/PHASE_2_PLAN.md).
- Every city is a chessboard that is bent (§4), of whole blocks (§4.1). A street pattern is one function that says
  where a point of the board is in the city.
- A city is identified by its character, size, seed and generator version in `SimConfig`, and not by the world hash,
  which covers only the content of the world (§3). A save from another generator version is refused.
- The world has one network, for people on foot, along the middle of the streets (§2.1). Phase 4 adds roads beside it.
- The world has lots with the number of their block, instead of blocks and land use. Walking distances are looked
  up exactly, in a memory with a limit (§6.1), instead of travel-time estimates between zones.
- A failed check is an error (§5.1). Nothing is repaired or generated again.
- Of the angles of ADR-019 (60° to 120°), Phase 2 keeps only the lower limit. A T-junction has an angle of about 180°,
  and nothing needs the upper limit before the junctions of Phase 4.

**Alternatives.** Free-form streets with blocks found from the faces of the graph and lots cut from polygons (more
code and special cases); a road network now (nothing drives on it yet); the generator version in the world hash (two
versions that make the same city would differ).

**Consequences.** Every city has a square outline and one pattern. Saves of generated cities end with a generator
version; saves of the authored district are not affected.

## ADR-039 Simple shared plans, buildings as data, and friendships that do not change yet

**Status.** Accepted by the owner on 2026-12-25 (#62). Implemented in Phase 3. It replaces ADR-028 for this phase, and
extends the Phase 1 amendment of ADR-017 to Phase 3.

**Context.** ADR-028 gives shared plans invitations, answers, a smallest number of people, meeting points and bookings.
ADR-017 makes every ability of a building a module of code. `CITIZEN_SYSTEM.md` §2.3 lets friendships grow and fade.
Nothing in Phase 3 shows the difference between these and something much smaller.

**Decision.** The details are in [PHASE_3_PLAN.md](../implementation/phase-3/PHASE_3_PLAN.md) §2.1, §4 and §5.
- **S1, shared plans:** there are three fixed kinds: the way to school, a family outing, and friends who meet. Who comes is
  settled at once, when the plan is made at 03:00. `citizens` has one row of the table `outing` for each person, which
  is used again every day.
- **S2, buildings stay data:** opening with staff and queues are the same for all types. A new type of building, also for a
  new free-time activity, is only an addition to the data packs. The calendar is a list of holidays in the `core` pack,
  and does not belong to an `environment` domain. Weather still belongs there.
- **S3, friendships do not change in this phase:** they follow from the workplace, the school or the neighbourhood, and
  are not saved. That they grow and fade stays the goal for a later phase.

**Alternatives.** ADR-028 in full now (several times the work); a module for each ability (no building of this phase
behaves in its own way); saved friendships that change (nothing depends on how strong they are).

**Consequences.** Phase 7 can add what S1 leaves out if concerts need it. Until then, nobody can refuse, book or
change a plan after 03:00.

## ADR-040 Traffic by events only: simple crossings, and one car with one driver for a household

**Status.** Accepted by the owner on 2026-12-25 (#67). Implemented in Phase 4. For this phase, it replaces what ADR-006,
013, 015 and 016 say about road traffic. It moves the pavements of ADR-038 to Phase 6.

**Context.** The documents describe traffic for a camera at a crossing: cars that move in steps of 100 ms near the
camera, lanes, traffic lights, and a second model by events elsewhere that must agree with it. Until Phase 6, there is only
a map of the whole city, on which a car is a dot.

**Decision.** The details are in [PHASE_4_PLAN.md](../implementation/phase-4/PHASE_4_PLAN.md) §2.1, §4 and §5.
- **S1, events everywhere:** a drive has one event for each crossing. The close-up model, lanes, traffic lights and the shapes of
  crossings come in Phase 6, with the 3D view that shows them.
- **S2, simple crossings:** each one lets one car through every three seconds, in the order of arrival. A line of cars can
  get longer than its street and does not block the crossing behind it.
- **S3, people walk along the middle of the street,** as before, and do not wait for cars, nor cars for them.
- **S4, the bus has its own lane** and is never late, until Phase 5 (ADR-041).
- **S5, there is room for every car at every building.** Taxis wait for a phase that needs them (ADR-041).
- **S6, a household has one car or none, and always the same driver.** Others of the family ride along. Driving costs nothing until
  Phase 8. Drivers work anywhere in the city.
- **S7, drivers take the fastest way for empty streets** and do not know about jams. The times between crossings are
  remembered, as walking distances are.

**Alternatives.** Both models now (several times the work, and the map does not show the difference); streets that fill up and
block each other, with drivers who avoid them (a city can then block itself completely, which needs further rules).

**Consequences.** (ADR-042 changes this: streets get no limited room.) Phase 6 grows from L to XL: before it can show cars close up, streets need their real room and crossings their
lights, and the jams will change with that. Only then is it known how many close-up cars the M1 Pro can calculate. Saves from
Phase 3 no longer load.

## ADR-041 Public transport: a train is one more line, and people know the timetable

**Status.** Accepted by the owner on 2026-12-25 (#73). Built in Phase 5. For public transport, it replaces what ADR-015 says about
RAPTOR and real-time adjustments. Changes to these points come back to the owner.

**Context.** The documents describe rail with signals, depots and crews, RAPTOR with the real delays, and taxis. A city of
10,000 people is 2 km wide and has four lines. In a trial, 4 to 6% of all ways and 14 to 20% of the ways to work were by line.

**Decision.** The details are in [PHASE_5_PLAN.md](../implementation/phase-5/PHASE_5_PLAN.md) §2.1, §4, §5 and §10.
1. **Three bus lines and a small train in a city of 2 km.** Towns keep one bus. Criterion 6 of the plan replaces the goal of 20 to 35% of
   all ways (A5-3).
2. **The train is a line like a bus,** on a straight track above the city between its three stations, without signals and depots. It is never late.
3. **No taxis,** until a phase needs them.
4. **Everybody in a generated city can work anywhere in it.** Without that, nobody needs a bus.
5. **People know the timetable, and not how late a bus is.** At most one change is planned at a time, by a plain function that tries
   all lines. Whoever gets off decides again. Buses stand in the traffic of ADR-040 and are late.
6. **Broken buses come in Phase 7,** with the other events, and tickets in Phase 8. The checks for several route workers (MO-8), and for
   drivers and depots (MO-10), end until a phase needs them.
7. **Saves from Phase 4 no longer load.**

**Alternatives.** Only buses; a second town far away, with a train that people really need; a track above the streets, which would turn
sharply about 16 times in a garden suburb; a few taxis, for about 15 rides a day.

**Consequences.** The train is mostly empty in a city of this size. RAPTOR can come back when a city has many more lines.

## ADR-042 The city in 3D: the look of Version 1, smooth before sharp, and gardens on empty lots

**Status.** Accepted by the owner on 2026-12-26: first the points 1, 7, 8 and 10 of §10 of the plan for steps 1 to 3 of Phase 6 (#78),
and after Phase 5 all other points and steps 4 to 7 (#83). Changes to these points come back to the owner.

**Context.** The documents name Version 2 as the look to match (RA-1), and limit the number of draw calls. The owner prefers the
rendering of Version 1. On the M1 Pro, a test page with that look showed about 60 pictures a second, with too many late ones in 7 of 18 scenes.

**Decision.** The details are in [PHASE_6_PLAN.md](../implementation/phase-6/PHASE_6_PLAN.md) §1.1, §2, §7 and §10.
1. **Version 1 is the look to match,** and Version 2 lends its methods where they are faster. The parts of Version 1 that are used
   (shaders, textures, models) come into this repository as normal code. The file of Version 1 does not.
2. **Smooth before sharp** (point 7). 95% of the pictures come at most 20 ms after the one before, at a sharpness of at least 1.25 pixels for each point.
   The time counts, and not the number of draw calls, and it is measured in the real city. This replaces the limit of 400 draw calls and the test scene of RA-2.
3. **Empty lots become gardens, courtyards and car parks** (point 8). They are decoration, and nobody goes there. (ADR-045: from step 2 of Phase 7 on, car parks are real.)
4. **A second builder** builds steps 1 to 3 beside Phase 5 (point 10), and the first one builds step 4 while steps 2 and 3 are finished (point 11).
5. **No second, finer simulation near the camera** (point 2). What is visible close up is exactly what happens, everywhere and at every speed.
   (ADR-045: who goes where and when stays exactly that. The place in the picture may differ by a few metres, so that nobody walks through anybody.)
   This replaces ADR-006 and ADR-013 for traffic and people.
6. **Streets with rules** (point 3, §5.1 and §5.2): traffic lights at every crossing, two lanes on main streets, and people on pavements and
   zebra crossings. This replaces S2 of ADR-040.
7. **Jams and late buses stay, but milder** (point 4): people leave work spread over 5 minutes, at most 6% of the cars of a rush hour may find a line
   that is longer than their street, and a bus stops behind the crossing. The criteria that change for this are in §9.1.
8. **Streets have no limited room** (point 5). Cars at the end of a line that is too long are not drawn until there is room, and they still count.
9. **People react to the rain, within limits** (point 6, §5.4, built in step 6): umbrellas, hurrying, and a roof on their own way for at most
   5 minutes. They can come a few minutes early or late, or miss a bus. Timetables, traffic, ways and plans do not change.
10. **Saves from before step 4 no longer load** (point 9, §4.3). The program refuses them with a message.
11. **Four levels of quality** (point 12, §5.5, built in step 6): Low, Medium, High and Ultra, as one table of settings in `presentation`. The limits
    of the plan count for High on the M1 Pro. The level never changes by itself, and it cannot change the city.

**Alternatives.** Version 2 as it was, plainer and already proven in Three.js; always as sharp as the screen, with late pictures; more people
in the same area, which would be another city; cars that move in small steps near the camera, which is several times the work and depends on where the
camera is; full streets that block the crossing behind them, with which a city can block itself; rain that is only a look.

**Consequences.** `packages/presentation` draws the city from the answer to `city.map`, and gets no code of the simulation. The world does not change:
each house of the view is the best rectangle that fits into its lot, and not the outline on the flat map.

## ADR-043 City events in 3.0: one small framework, four effects, and three or four events

**Status.** Accepted by the owner on 2026-12-26. Built in steps 6 to 8 of Phase 7, without the car bump, which was left out on 2026-12-29. In 3.0, it replaces what ADR-018 says about templates,
kinds of impositions and cascades. Changes to these points come back to the owner.

**Context.** The documents described a large event system: 17 kinds of effects, accident chances calculated from rain and traffic, events that cause events, fire that spreads,
and an `emergency` domain with crews and patrols. None of it is built. Phase 7 also got three other items from the owner. In a trial, closing a building in a running city
already worked: people left, did something else, and it opened again the next day.

**Decision.** The details are in [EVENT_SYSTEM.md](EVENT_SYSTEM.md).
1. **Three events, and a fourth as an option:** bus breakdown, park concert, fire alarm, and the small car bump, which is removed first if Phase 7 exceeds its budget. Nobody is hurt in any of them.
   Medical emergencies and burglaries wait until after 3.0.
2. **One package, `cityevents`,** with one table and a small list of event types as data. No language for formulas in the data, no events that cause events, and no `emergency` domain.
3. **Four effects:** a building is closed, a crowd is invited, a bus is out of service, a street is slower. The other domains read them from the active events. Nothing is
   applied and undone.
4. **The fire alarm is simple:** people leave, a fire engine comes, and the building opens again by itself. No fire that spreads, no injuries, no lasting damage, no detailed work of the fire brigade.
5. **Accidents and keeping distance are independent.** Collision avoidance prevents contact. A car bump is always an event of its own, and never follows from models that overlap.
6. **Random events can be switched on or off for each run.** Without them, tests and benchmarks of earlier phases keep their meaning. The same seed gives the same events.
7. **Phase 7 has two halves,** with a review by the owner between them: first collision avoidance, car parks and train stations, then the events.
8. **Closed stops, detours, extra buses and taxis are not in 3.0.** ADR-041 had left them to Phase 7 or to a phase that needs them.

**Alternatives.** The large system as written, which is more than a city of 10,000 people needs; events as a phase of their own, which moves the economy back; a separate
program for each kind of event.

**Consequences.** More events come after 3.0, mostly as data. A new event type changes a data pack, and today that ends older saves; this needs an answer before types are added
to a released 3.0. The name `emergency` is still reserved in the list of domains in `packages/contracts`, and nothing uses it.

## ADR-044 Nobody dies in 3.0, and injuries can only come later

**Status.** Accepted by the owner on 2026-12-26. Nothing is built for it.

**Context.** If citizens can die, the simulation also needs family trees, inheritance, new members for households and new people for the city. That is far more than 3.0 needs.
The documents had no rule for it, and some of them described injured people.

**Decision.**
1. **Citizens stay.** In 3.0, nobody dies, and no incident removes anybody from the city for good. So there are no family trees, no inheritance or succession of households, and nothing
   that replaces people.
2. **3.0 has no injuries either.** The events of ADR-043 hurt nobody, and the scope of Phase 7 does not change.
3. **After 3.0, injuries are possible,** if the owner approves them: traffic accidents, accidents at work, being the victim of a crime, and sudden illness such as a heart attack.
   Whoever is hurt or ill always recovers.
4. **Three things stay apart** if injuries come:

   | Part | Question |
   | --- | --- |
   | Incident | What happened to the citizen? |
   | Health state | How does it affect the citizen? For example healthy, injured, incapacitated, in hospital, recovering |
   | Recovery | How does the citizen get back to normal days? |

**Alternatives.** Death with everything that follows from it; a general health system now, before anything needs it.

**Consequences.** 3.0 gets no health state, no field and no package in advance. Deaths, which the roadmap named for the time after 3.0, are no longer planned there. They would need a new decision
of the owner.

## ADR-045 Order in the streets: the picture keeps people and vehicles apart, car parks are real, and people wait on the platform

**Status.** Accepted by the owner on 2026-12-27, with the plan of Phase 7 (#98, §10). Point 1 is built in step 1, and point 3 and the minute for the stairs in step 2. The rest of points 3 to 5 is built in steps 3 and 4 of Phase 7,
and points 6 and 7 in steps 6 to 8. Changes to these points come back to the owner.

**Context.** In the simulation, people and vehicles are points on lines. In the picture they have a size, so people walked through each other, and cars drove through people at doors.
In five minutes after 17:00, 370 to 560 pairs of a vehicle and a person met inside each other in a large city.

**Decision.** The details are in [PHASE_7_PLAN.md](../implementation/phase-7/PHASE_7_PLAN.md) §5 and §10.
1. **The picture keeps people and vehicles apart, and not the simulation.** People step aside, and cars wait for them, only in the picture. Nobody comes later because of it.
   Whoever walks is at most 1.5 m to the side of their place in the simulation, and up to 3 m behind it in the rows at a zebra crossing or while they let a car pass.
   Whoever leaves the rows at a stop begins where they stood, up to 10 m from their place, and walks back to it instead of jumping. Up to 5% more of the
   cars and buses may be further than a car length from their place because they wait for people or catch up after it, never more than 120 m, and never the train.
   From 30× on, people and vehicles still go through each other, because everything jumps from picture to picture.
   *Measured in step 1:* 7 in 100 of the contacts between people and vehicles are left, and not the 1 in 100 of the plan. On the zebra crossings themselves there are few, but more than before:
   23 pairs instead of 14 in an hour of three other cities, because vehicles now stop there and start again. The owner accepted 8 in 100 on 2026-12-28 for step 1. Measured again after step 2: 112 pairs in the same six windows, after 177 in step 1 and 2,379 before Phase 7. The owner decides about the rest in the review after step 5.
2. **Cars that touch each other stay as rare as in Phase 6:** at most 0.5% of all cars and buses looked at.
3. **Car parks become real, in all three cities:** about one in five empty lots. Family houses keep their own drive.
   *Built in step 2:* 18% of the empty lots in the grid city, 12% in the old town and 26% in the garden suburb. People walk to their car park, so some leave the car at home, and the jam at 17:00 became too small.
   So the owner decided on 2026-12-28 that more households have a car: 65 of 100 in the grid city (ADR-040: 50) and 80 in the garden suburb (70). The old town keeps its 40.
   Since step 1 of Phase 8, it is 83 in the garden suburb (the owner, 2026-12-31): with 80, two of six had too few late buses at 17:00.
4. **People wait for the train on the platform.** On the stairs and on the platform, they can be up to about 40 m from their place in the simulation, which stays below at the crossing.
5. **Houses beside a station have at most two floors.**
6. **After a fire alarm, workers go back in on the same day.**
7. **About two events a day** in the whole city. The numbers are data.

**What it changes.**

| Older rule | Now |
| --- | --- |
| ADR-042, point 5: what is visible close up is exactly what happens | Who goes where and when stays exactly that. Only the place in the picture may differ, by the limits of Phase 6 and the distances of points 1 and 4, and by no others |
| ADR-042, point 3: car parks are decoration, and nobody goes there | Car parks are part of the city. Gardens and courtyards stay decoration |
| Criterion 6 of Phase 6: who walks is at most 1 m from their place, and at most 5% of the cars further than their length | The distances of points 1 and 4 |
| `EVENT_SYSTEM.md` §5: every contact that no event has asked for is prevented | Nearly every contact, at 1× and 5× |
| Saves from before | Saves from before step 2 of Phase 7 no longer load, because the generated cities change. The program refuses them with a message |

**Alternatives.** People and cars that really wait in the simulation, which is several times the work and changes all numbers of earlier phases; real lanes in the simulation, which is a phase of its own;
car parks only in the grid city; people who wait below the platform, with empty stairs; narrower platforms, which are not the designs that the owner chose; an office that stays closed until the next working day.

**Consequences.** `packages/presentation` gets the file `apart`, and no package gets a new dependency. The simulation is the same with and without the picture.

## ADR-046 Bus stops: one list of places, far-side only, and a shelter where it fits

**Status.** Accepted in principle by the owner on 2026-12-29, who gave the go to build it on 2026-12-30. All points are built in Phase 7.5. Changes to these points come back to the owner.

**Context.** Buses have had fixed stops since Phase 5, and people wait and board there. The 3D view shows no sign or shelter, although people already run to a stop when it rains.
At most stops a lamp post stands inside the waiting bus, and at a few stops, mostly in the old town, the bus stands on the zebra crossing.

**Decision.** The details are in [PHASE_7_5_PLAN.md](../implementation/phase-7-5/PHASE_7_5_PLAN.md).
1. **One list of physical stops,** calculated from the lines and streets when a city is created or loaded. It is not saved.
2. **The simulation decides where buses and people stop.** The picture decides where the sign and the shelter fit around that place.
3. **Far-side stops only.**
4. **One design of shelter wherever it fits, and a sign everywhere else.** No level of a stop is stored.
5. **No limit on how many people wait.**
6. **Stopping positions are corrected,** so that the whole bus is clear of the zebra crossing and two buses fit where several lines stop. The distances are data in the `cities` pack.

**Alternatives.** Bus stations, which need a lot, lanes and rules for platforms, for at most three lines; near-side stops, where cars wait for green; mid-block stops, which change four modules;
another crossing chosen by the generator, which repairs only half of the faults; a level for each stop, which is one more thing to save.

**Consequences.** Saves from before the first step no longer load. The version of the `cities` pack goes up, so the program names both versions and says why. The generated cities stay the same.
No new package, dependency or transport system.

## ADR-047 The economy: one payday, companies, and tickets at the moment of boarding

**Status.** Accepted by the owner on 2026-12-29 with the plan of Phase 8, and built from 2026-12-31 on. Changes to these points come back to the owner.

**Context.** Money came from outside to workers, went to shops and stayed there. Retired people had no income. The list of payments grew without end. ADR-029 and `ARCHITECTURE.md` §6.7 describe a much larger economy, with leases, production, dynamic prices and a labour market.

**Decision.** The details are in [PHASE_8_PLAN.md](../implementation/phase-8/PHASE_8_PLAN.md), §5.
1. **All regular payments happen in one event,** on Friday at 12:00. Then the payments of the week become one row of sums for each account.
2. **The city is an account of its own.** It gets the tickets, and pays the school, pensions, child benefit and the lines.
3. **Shops of one type are one company** with an account of its own. It helps its weak shops. The outside helps a company, never a single shop. Unpaid bills are forgiven and counted, and there is no debt.
4. **Prices are fixed.**
5. **A ticket is for a whole journey** and is paid when people board. Nobody is refused.
6. **Money never takes somebody's home, ride or school away.**
7. **Stock and deliveries come after 3.0.**
8. **`mobility` keeps the planned and the actual arrival of each journey,** and tells everybody. The planned one never changes, and a journey that is given up has no actual one. It does not know the reason, and nothing reacts to it yet.

**Alternatives.** The economy of `ARCHITECTURE.md` §6.7 in full; bills on different days; every shop on its own; tickets that change who takes the bus.

**Consequences.** `economy` still imports no other domain. Saves from before each of the steps 1 to 3 no longer load, and the program names both versions of the `core` pack. Details of single payments are gone after a week.
Dynamic prices, production and a labour market can come after 3.0.
