# Phase 1 ADR review and scope reduction

**Status:** Proposed, for Technical Director review and owner decisions. Docs only. Nothing in this
document accepts an ADR:

- ADR-032 Option C stays Accepted (#18);
- every other ADR keeps its current status (Proposed) until the owner decides.

**Base:** `v3-development` at `5be6f3f`.
**Asked for by:** the owner's technical direction of 2026-12-24 ("Phase 1 ADR Review and Scope
Reduction").
**Goal:** build the MiniatureCity simulator that was designed, not a general-purpose simulation
framework.

Where this review and the older Phase 1 documents disagree, this review is the proposal under
review. The older documents are:

- `PHASE_1_ARCHITECTURE.md`;
- `PHASE_1_DECISIONS.md`;
- `PHASE_1_VALIDATION.md`;
- `PHASE_1_COMPLETION.md`;
- `PHASE_1_RISKS.md`.

They are not rewritten in this PR. Once the owner has decided (§7), one docs PR brings them in line.
`PHASE_1_PLAN.md` is revised in this PR because it is the work plan.

---

## 1. Outcome in brief

- **What stays.** The fundamentals the owner listed all stay:
  - determinism and reproducible runs;
  - single-owner state;
  - discrete-event simulation;
  - a modular monolith;
  - simulation separate from rendering;
  - agenda + utility + HFSM;
  - journeys and legs;
  - a double-entry economy;
  - one PR at a time.
- **What goes.** The cuts remove general-purpose machinery that the first district does not use:
  - the world replicator and the 1k/10k presets;
  - the second identifier system (`uid`);
  - the reinforcement-learning policy seam;
  - the JSON scenario language;
  - the capability plug-in framework;
  - the R-tree and capability grid;
  - world serialization for the browser;
  - bus delay propagation, blocks and transfers;
  - the walk-time cache;
  - ledger compaction;
  - the environment domain.
- **PR count.** 17 implementation PRs become **14** (§3 of the revised plan). Four PRs shrink from
  L to M. No PR grows.
- **Scale.** Phase 1 becomes a one-district simulator (about 100 citizens). The 1k and 10k
  performance targets move to the world-generation phase, where real larger worlds exist. This is
  the largest change and needs the owner's decision (D2).
- **Phase 0 is untouched.** No Phase 0 code, test or benchmark changes.

---

## 2. Principles applied

Each ADR was checked against four questions:

1. Does a Phase 1 acceptance criterion need it?
2. What is the smallest version that delivers that criterion correctly?
3. Does it only prepare for a later phase? If so, defer it. Postponing it must not make later work
   harder than doing it now.
4. Does it preserve determinism, ownership and save/load correctness? Cuts that would weaken these
   were rejected.

"Defer" means not built in Phase 1. The ADR text stays, and the later phase that needs it builds
it. No ADR is deleted.

---

## 3. ADR-by-ADR review

Each ADR is listed with:

- **Decision**: the current decision and its purpose;
- **Phase 1**: whether Phase 1 needs it;
- **Excessive?**: whether its implementation scope is too large;
- **Minimum**: the least Phase 1 must build;
- **Defer**: what waits for a later phase;
- **Why**: the technical justification.

"Implemented" means it was built and tested in Phase 0.

### ADR-001 Modular monolith with enforced package boundaries

- **Decision.** pnpm packages, one public API each, and dependency rules checked by
  dependency-cruiser.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** Add each new domain package with the existing rules.
- **Defer.** The `worldgen → data` edge is still needed (ADR-031). Phase 1 drops
  `environment` (ADR-030 below), so it gets no rules.
- **Why.** Boundaries are what keep single ownership real. They cost nothing at run time.

### ADR-002 TypeScript as the single language

- **Decision.** Strict TypeScript everywhere.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** As is.
- **Defer.** Moving kernels to WASM stays a "keeps open" note.
- **Why.** No Phase 1 hot path needs WASM at 100 citizens.

### ADR-003 Simulation in a Web Worker; same code headless

- **Decision.** `sim-host` runs in a worker in the browser and in-process in Node.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** Reuse it as is.
- **Defer.** Nothing.
- **Why.** Already built and tested. Rendering separation depends on it.

### ADR-004 Frame transport by transferable buffers; shared memory optional

- **Decision.** Frames are typed-array buffers moved with transfer lists and recycled through a
  pool. A `SharedArrayBuffer` triple buffer is optional, both behind one `FrameTransport` interface.
- **Phase 1.** Partly. Transfer is implemented.
- **Excessive?** Yes, for Phase 1: the optional shared-memory transport and the
  `FrameTransport` interface.
- **Minimum.** Keep the existing transfer-based frames, and add entity sections (ADR-036).
- **Defer.** The `SharedArrayBuffer` transport, the `FrameTransport` abstraction and the buffer
  pool, until a profile shows frame allocation matters.
- **Why.** Frames at 100 citizens are a few KB. One implementation needs no interface.

### ADR-005 One honest game-time base

- **Decision.** All simulation uses game time; speed comes from running more of it.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** As is.
- **Defer.** Nothing.
- **Why.** Schedules and walking times must agree.

### ADR-006 Hybrid discrete-event scheduling + fixed micro step

- **Decision.** A DES scheduler for discrete happenings, plus a 100 ms micro step only while micro
  entities exist.
- **Phase 1.** DES yes. The micro step is implemented but unused.
- **Excessive?** No. The micro step already exists and costs nothing when unused.
- **Minimum.** DES only. Phase 1 registers no micro participant.
- **Defer.** Any micro movement.
- **Why.** All Phase 1 movement is meso: one event per walk leg and per bus stop.

### ADR-007 Integer time and integer money

- **Decision.** Time in integer ms; money in integer cents.
- **Phase 1.** Yes. Time is implemented; money arrives with the economy.
- **Excessive?** No.
- **Minimum.** As is.
- **Defer.** Nothing.
- **Why.** Exact accounting and exact scheduling.

### ADR-008 Keyed randomness at runtime; forked streams for generation

- **Decision.** Runtime draws come from `rand(seed, stream, entity, counter)`. Generation uses
  sequential forked streams.
- **Phase 1.** Keyed draws, yes: citizen choices and population synthesis. Forked streams: no.
- **Excessive?** No. Both are implemented.
- **Minimum.** Keyed draws keyed by citizen handle (see ADR-033).
- **Defer.** Forked generation streams. An authored district needs no randomness to build.
- **Why.** Determinism and order independence of choices.

### ADR-009 Determinism scope and deterministic math

- **Decision.** Bit-exact on V8 for the same build, config, packs and commands. `dmath` replaces
  `Math.*` transcendentals.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** As is. Utility scoring uses `dmath.exp`.
- **Defer.** Nothing.
- **Why.** Replays and determinism tests depend on it.

### ADR-010 Data-oriented stores instead of an ECS

- **Decision.** SoA tables with generational handles; no ECS framework.
- **Phase 1.** Yes. Implemented.
- **Excessive?** No.
- **Minimum.** As is.
- **Defer.** Nothing.
- **Why.** Already the simplest store that snapshots, hashes and audits.

### ADR-011 Single-owner state; queries, requests, messages, impositions

- **Decision.** Every piece of state has one owner. Interaction goes only through queries, requests,
  messages and impositions.
- **Phase 1.** Queries, requests and messages, yes. Impositions, no.
- **Excessive?** No.
- **Minimum.** Requests through ADR-032. Messages are implemented.
- **Defer.** Impositions, with city events (ADR-018).
- **Why.** Phase 1 has no city events, so nothing imposes.

### ADR-012 Citizen AI: agenda + utility + HFSM

- **Decision.** A daily agenda gives structure, utility picks, an HFSM executes, and messages
  trigger reactions.
- **Phase 1.** Yes. This is a fundamental the owner listed.
- **Excessive?** No. The refinements in ADR-034 are where the excess was.
- **Minimum.** See ADR-034.
- **Defer.** BTs for specialised roles (already a "keeps open" note).
- **Why.** The owner keeps this architecture.

### ADR-013 Fidelity tiers with conservation; fidelity policy as logged input

- **Decision.** Micro and meso tiers, transitions at edges, attention and governor changes logged
  as commands.
- **Phase 1.** No. Everything is meso and canonical.
- **Excessive?** Yes, for Phase 1, if any of it were built.
- **Minimum.** None. Conservation of citizens across journeys is still checked; that is part of
  ADR-014.
- **Defer.** All tiers, attention regions, the fidelity governor and tier-transition logging.
- **Why.** With no micro movement, there is nothing to switch between.

### ADR-014 Unified multimodal mobility: one Journey/Leg model, one owner

- **Decision.** `mobility` owns journeys, legs, vehicles, passengers and queues. Every movement is
  a journey of legs.
- **Phase 1.** Yes. This is a fundamental the owner listed.
- **Excessive?** Partly. "Registered leg executors" would be a plug-in mechanism.
- **Minimum.**
  - Journeys, legs and the leg kinds `walk`, `wait` and `ride`.
  - One `switch` on leg kind inside `mobility`.
  - Citizens are the only source of journeys.
- **Defer.**
  - The executor registry.
  - Party journeys (ADR-028).
  - `transfer` legs: one route has no transfers.
  - Business-sourced journeys (freight).
- **Why.** Three leg kinds need no registry. Adding a leg kind later is a local change inside
  `mobility`.

### ADR-015 Routing algorithms: A*/ALT, RAPTOR, skims

- **Decision.**
  - Walk: A*.
  - Drive: A* with ALT landmarks.
  - Transit: RAPTOR.
  - Zone skims for choice; habit reuse and caching.
- **Phase 1.** Only walk routing and a one-route bus option.
- **Excessive?** Yes, for Phase 1.
- **Minimum.**
  - Walk routing: Dijkstra with a binary heap and deterministic tie-breaks, on the pedestrian
    graph.
  - The bus option: nearest stops to origin and destination, plus the next scheduled departure on
    the one route.
- **Defer.**
  - A* and ALT.
  - RAPTOR, and any `RouteService` interface "that RAPTOR implements later".
  - Zone skims.
  - Route caching and habit reuse.
- **Why.**
  - The district's pedestrian graph has a few hundred nodes, so Dijkstra answers in microseconds.
    That makes a heuristic and a cache pure overhead to build and to test (the old property test
    "A* = Dijkstra" disappears).
  - An interface shaped for an algorithm that does not exist yet is speculative. The future RAPTOR
    PR can define it against real needs.

### ADR-016 Event-based mesoscopic link-queue traffic

- **Decision.** Road vehicles outside the attention region move through link queues with
  spillback.
- **Phase 1.** No. There are no cars.
- **Excessive?** Not applicable.
- **Minimum.** None. The bus runs on scheduled free-flow times.
- **Defer.** All of it, to the mobility-core phase with cars.
- **Why.** One bus on an otherwise empty road has no queue to model.

### ADR-017 Facility capability model

- **Decision.** A facility is a composition of capabilities from a data-defined type. Each
  capability kind is a code module implementing a common interface.
- **Phase 1.** Data-defined types, yes. Capability modules, no.
- **Excessive?** Yes. A capability registry with plug-in modules is a framework, and Phase 1's six
  facility kinds behave the same way: they open by hours, admit by role and capacity, and offer
  activities.
- **Minimum.**
  - Facility types in the data pack. Each lists:
    - the activities it offers;
    - capacity per role (`staff`, `visitor`, `resident`, `student`);
    - opening hours by day kind;
    - prices (economy).
  - One admission function in `facilities`. Citizens still search by activity, not by building
    type.
  - Adding a shop type stays data-only (completion AR6).
- **Defer.** Capability modules and their registry, until a capability needs its own behaviour
  (for example a hospital's triage).
- **Why.** Writing one function for one behaviour is the smallest understandable form, and it keeps
  the data-only extension the ADR wanted. Amending ADR-017 for Phase 1 is an owner decision (D7).

### ADR-018 City events act through impositions

- **Decision.** City events are entities with lifecycles. Their consequences are impositions.
- **Phase 1.** No.
- **Excessive?** Not applicable.
- **Minimum.** None. The director command `setFacilityOpen` covers the one "event" Phase 1 tests:
  a closed shop.
- **Defer.** All of it, to the events phase.
- **Why.** No city events exist in Phase 1.

### ADR-019 General planar road graph from day one

- **Decision.** Roads and junctions form a general planar graph with polylines. The generator
  constrains angles and junction degrees.
- **Phase 1.** The graph shape, yes, but only what the district uses.
- **Excessive?** Partly. The junction geometry builder and road network beyond the bus route are
  not needed.
- **Minimum.**
  - A pedestrian graph in CSR form, with node positions and edge lengths.
  - The bus route as a polyline with stop positions along it.
  - The authored district includes one non-orthogonal street and a degree-3 junction, so grid
    assumptions cannot creep in.
- **Defer.** Road links not used by the bus, the junction geometry builder, lanes and road classes.
- **Why.** The data shape stays general. The content and builders wait for generation.

### ADR-020 Semantic-first world generation; visuals derived

- **Decision.** Generation decides function first, then visual recipes.
- **Phase 1.** The principle, yes. Recipes, no.
- **Excessive?** Not applicable to an authored district.
- **Minimum.**
  - The district template holds function (types, capacities, entrances) and 2D footprints only.
  - Nothing visual is stored in the world.
- **Defer.** Visual recipes and all generation stages, to the world-generation phase.
- **Why.** The debug map draws footprints. Visual recipes have no consumer in Phase 1.

### ADR-021 Three.js WebGL2 renderer, WebGPU evaluated later

- **Decision.** Three.js with ported V2 GLSL.
- **Phase 1.** No. ADR-036 uses a Canvas 2D debug map.
- **Excessive?** Not applicable.
- **Minimum.** None.
- **Defer.** All of it, to the presentation phase. The ADR itself is unchanged.
- **Why.** Phase 1 proves the frame contract, not visuals.

### ADR-022 Visual-only dynamics live in presentation

- **Decision.** Animation details are computed in presentation from frames.
- **Phase 1.** The rule, yes. Nothing is built.
- **Excessive?** No.
- **Minimum.** The rule: no visual-only state in simulation stores.
- **Defer.** Nothing.
- **Why.** It is a constraint, not code.

### ADR-023 Versioned chunked binary snapshots + command log

- **Decision.**
  - Chunked binary snapshots with schema versions and CRCs, compressed.
  - The world regenerated and verified by hash.
  - Command logs for replay.
  - IndexedDB and files for storage.
- **Phase 1.** Yes. Mostly implemented.
- **Excessive?** No.
- **Minimum.**
  - Every new store is snapshotted automatically, as in Phase 0.
  - The world hash is written to the snapshot header. Restore rebuilds the world and verifies it.
- **Defer.** Writing chunk migrations until a schema version actually changes. The mechanism
  exists.
- **Why.** Save/load correctness is a fundamental to preserve.

### ADR-024 Build and distribution

- **Decision.**
  - pnpm, Vite and esbuild.
  - A static site first, with an optional single-file build.
- **Phase 1.** Yes. Implemented, except the single-file build.
- **Excessive?** No.
- **Minimum.** As is.
- **Defer.** The single-file build (open question U2).
- **Why.** Not needed to run the district.

### ADR-025 Data packs in JSON with runtime schemas

- **Decision.** Tunables and content in versioned JSON, validated by Zod, hashed into the run.
- **Phase 1.** Yes. The mechanism is implemented.
- **Excessive?** No. The section list was too long.
- **Minimum.** One pack, `packs/core`, with sections only for what Phase 1 reads:
  - `district`: the world template;
  - `facilityTypes`;
  - `prices`, `wages`;
  - `households`: household templates;
  - `activities`, `needs`, `dayTemplates`, `decisions`: utility weights;
  - `transit`: vehicle capacity and timetable.
- **Defer.**
  - `calendar` (holidays);
  - `traits` beyond the two values Phase 1 uses;
  - `capabilities`;
  - `openingTemplates` as a separate section (hours live in `facilityTypes`);
  - `vehicleClasses`;
  - names.
- **Why.** Fewer sections means fewer schemas and fewer golden updates.

### ADR-026 Testing strategy and tools

- **Decision.**
  - Vitest and fast-check.
  - Headless scenario tests as executable files.
  - Golden hashes and Playwright.
  - "Each domain ships a test harness with fake ports."
- **Phase 1.** Yes, in proportion.
- **Excessive?** Partly:
  - a fake-port harness per domain;
  - a separate JSON scenario language;
  - property tests for algorithms that are no longer built.
- **Minimum.**
  - Unit tests for each new function that carries rules.
  - Property tests only for real invariants:
    - citizen conservation across hand-overs;
    - facility capacity;
    - ledger conservation;
    - bus riders and capacity;
    - snapshot equivalence.
  - Scenarios written as TypeScript tests in `packages/testkit`, which read state through queries
    and views.
  - Determinism tests on the district.
  - One Playwright smoke test.
  - Fake ports only where a domain is tested before its real dependency exists.
- **Defer.**
  - The `cityscape scenario` JSON runner and its assertion language.
  - Per-domain harness packages.
  - Nightly 1k/10k runs.
- **Why.**
  - A JSON assertion language is a small programming language that must be designed, documented
    and tested. TypeScript tests already express every Phase 1 scenario.
  - The Phase 0 coverage rule (≥ 90% lines per package) stays.

### ADR-027 One simulation thread; parallelism only for pure queries

- **Decision.** One thread mutates state. A route-query worker pool is allowed only when profiling
  shows routing at ≥ 25% of simulation time.
- **Phase 1.** One thread, yes. The pool, no.
- **Excessive?** No. The pool was already conditional.
- **Minimum.** As is.
- **Defer.** The worker pool.
- **Why.** Routing on the district is microseconds.

### ADR-028 Shared plans as owned commitments

- **Decision.** A `Commitment` entity for every group plan, with RSVPs, travel policies, party
  journeys and rendezvous.
- **Phase 1.** No. There are no group activities and no children under 11.
- **Excessive?** Yes, if built now.
- **Minimum.** None.
- **Defer.**
  - Commitments.
  - Party journeys.
  - Escort and pick-up legs.
  - Children under 11, who need escort.
- **Why.** Every Phase 1 citizen acts alone. The old plan already placed this in a later phase, and
  this review confirms it.

### ADR-029 Economy as a double-entry domain with no outgoing dependencies

- **Decision.**
  - `economy` owns accounts, postings, leases, positions, businesses, stock and freight orders.
  - It imports no other domain.
- **Phase 1.** Yes, as a core. This is a fundamental the owner listed.
- **Excessive?** Its full ownership list is, for Phase 1.
- **Minimum.** See ADR-037.
- **Defer.** Leases, stock, freight orders, fares and the messages `FreightOrderCreated`,
  `ShiftCancelled` and `BusinessHoursChanged`.
- **Why.** Phase 1 money is wages in, purchases out.

### ADR-030 Phase 1 is a living-district vertical slice

- **Decision.**
  - Phase 1 is a vertical slice: world, facilities, economy, citizens, walking and a bus, and a
    debug map, on an authored district.
  - The roadmap is re-sequenced.
- **Phase 1.** Yes. It defines Phase 1.
- **Excessive?** Partly. The slice included scale presets (1k, 10k) and an `environment` domain
  that the slice itself does not need.
- **Minimum.**
  - One district, about 100 citizens.
  - Domains: `world`, `worldgen`, `facilities`, `economy`, `citizens`, `mobility`.
  - Presentation: the debug map.
  - Day kinds come from `ClockView.dayKind` (weekday or weekend), which is already implemented.
- **Defer.**
  - **The `environment` domain:** calendar data, holidays, `declareHoliday`, `DayStarted` and
    daylight. Facilities schedule their own opening events from their hours. Citizens plan at their
    own staggered wake-up, not on a day-start message. Nothing renders daylight.
  - **1k and 10k scale runs and gates:** see D2.
- **Why.** Without holidays, `environment` would only re-publish the clock. The scale presets need
  the replicator, which is generic infrastructure (ADR-031).
- **Still the owner's decision.** The roadmap re-sequencing itself.

### ADR-031 World source: authored template, deterministic builder, regenerate-and-verify

- **Decision.**
  - An authored JSON template in a data pack.
  - A `worldgen` builder taking `(template, replicas, rng)`.
  - A replicator for district10 and district100.
  - An opaque `WorldView` with copy-out helpers, R-tree and capability-grid indexes.
  - `serializeWorld` and `deserializeWorld`.
  - Regenerate-and-verify on load.
- **Phase 1.** One authored, validated, immutable, hashed district: yes.
- **Excessive?** Yes:
  - the replicator;
  - the generation RNG;
  - the R-tree and the capability grid;
  - world serialization for the browser;
  - several world API tests that exist only to police those features.
- **Minimum.**
  - **`world`:**
    - `WorldParts` (the construction input), and `createWorld(parts)`, which copies the arrays,
      validates them and hashes them.
    - A `WorldView` class with private storage and read-only scalar accessors.
    - Neighbour iteration over the pedestrian CSR graph.
  - **`worldgen`:** `buildDistrict(template)`. It is a straight translation of the JSON template
    into `WorldParts`, with no replicas and no RNG. It owns the `district` section schema, which
    needs the `worldgen → data` edge.
  - **Host:**
    - `RegisterContext.world`;
    - `worldHash` in the snapshot header;
    - restore rebuilds the world and refuses a different hash.
  - **Immutability:**
    - by encapsulation: no API returns a backing array;
    - plus the world hash re-checked at the end of determinism and scenario runs.
- **Defer.**
  - The replicator and lattice links.
  - `sizePreset` and `replicas` in `SimConfig`.
  - Forked generation streams.
  - The facility R-tree; picking on the map scans about 50 facilities.
  - The capability grid; candidate search scans facilities offering the activity.
  - `serializeWorld` and `deserializeWorld` (see ADR-036).
  - Golden hashes for three presets: one district hash stays, checked in Node and Chromium.
- **Why.**
  - One authored district makes generation machinery dead code.
  - Linear scans over about 50 facilities are simpler and fast enough.
  - The indexes belong with the generated city that needs them.
  - Immutability, validation and hashing stay, as the owner asked.

### ADR-032 Cross-domain ports and request scopes under the ownership audit

- **Decision.**
  - Option C, host-mediated request scopes.
  - **Accepted by the owner on 2026-12-24. Not reopened.**
- **Phase 1.** Yes. Every cross-domain request needs it.
- **Excessive?** No. The contract is kept whole, including the boundary between read-only ports
  and mutating request ports. The closed PR 1 plan (#19) raised four questions, answered here
  (revised after the Technical Director's review on #20):
  - **T1, read ports and request ports stay distinct.** The distinction is made once, at
    registration. Two rules follow from it:
    - Only request ports enter the owner's request scope.
    - Read ports and queries are read-only, and cannot invoke request ports.

    The details are under "Minimum" below.
  - **T2, initialization is separate from cross-domain requests.**
    - `init` builds the domain's own initial state, inside `audit.run(domain, …)`. It may write
      only its own stores, exactly like an event handler.
    - `init` gains no extra authority: from `init` it may call another domain's read ports
      (read-only) and request ports (in that owner's scope), as a handler may.
    - Auditing `init` only adds the check that it writes nothing it does not own.
  - **T3, micro-benchmark.** A one-off measurement goes in the PR description. No benchmark code
    is committed.
  - **T4.** The documented limitation is accepted.
- **Minimum.**
  - **Registration:** `exposePorts({ read, request })` takes two groups of functions, and
    `portsOf(domain)` returns the same two groups. `portsOf` only reaches domains in
    `requires`.
  - **Request ports:**
    - each call runs in `audit.request(owner, …)`;
    - calls nest;
    - calling a domain already on the scope stack throws `ReentrantRequest`;
    - calling from a read-only context throws `ReadOnlyViolation` (`KernelError`, `state`).
  - **Read ports:**
    - Each call runs in a read-only context. This is a depth counter kept in the kernel
      `StoreRegistry` and checked in every audit mode, `'off'` included.
    - A read port opens no request scope.
  - **Read-only means no writes at all, including to the caller's or the port owner's own
    stores** (Technical Director, #20). Three layers enforce it:
    1. **Every audit mode: guards on the kernel write path.** While the counter is above zero,
       the owner capabilities throw `ReadOnlyViolation`. The guarded calls are:
       - `Table.alloc`, `free` and `col`, where `col` hands out the raw writable array;
       - `Arena.push`, `release`, `set` and `data`.

       Reads go through `view()` (`ReadonlyTable.col`, `ReadonlyArena.get`/`read`), which stay
       allowed. The cost is one integer compare per guarded call.
    2. **Audit on: hashing every store.** A read-only frame hashes every store, the owner's
       included, and reports any change as `ReadOnlyViolation`. This catches writes the guards
       cannot see.
    3. **Residual limit with audit `'off'`.** A raw column or arena array obtained *before* the
       read-only context was entered, and kept in a variable, can still be written through
       without detection. Plain typed-array writes cannot be intercepted without proxies or
       copies, which ADR-010 and D7 rule out on cost. The arrays are already replaced when a
       store grows, so keeping them is unsafe practice anyway. The kernel README states the rule
       ("never keep `col()` or `data` across calls"), and layer 2 catches any breach in tests.
  - **Queries:** from PR 12, client queries run in the same read-only context, and under
    `audit.run` with a dispatcher that owns no store. They therefore cannot invoke request ports,
    and any write they make is reported.
  - **Audit:** the scope stack, with the scope path in `OwnershipViolation`.
  - **Fixture:** a three-domain test fixture.
  - **Not added:** no transaction, rollback, messaging or plug-in framework.
- **Defer.** Nothing.
- **Why.**
  - The read/request boundary is part of the accepted contract, and it stops a query path from
    mutating another domain. It costs two wrapper shapes and one counter.

### ADR-033 Persistent external identifiers separate from handles

- **Decision.** A `uid` column and a never-reused counter for long-lived entity kinds, distinct
  from handles. Uids are used for RNG keys, the protocol and logs.
- **Phase 1.** No. **No concrete need exists in Phase 1.**
- **Excessive?** Yes. It is a second identifier system.
- **Minimum.**
  - Use handles.
  - In Phase 1, citizens, households, accounts, positions and buses are created at `init` and
    never freed, so their handles never change for the whole run and are restored exactly by
    snapshots (Phase 0 guarantee).
  - Facilities use their world index, which is immutable.
  - Keyed RNG keys use the handle value.
  - The protocol and inspector send the handle as an opaque `u32`.
  - Journeys and legs are short-lived and never addressed from outside except through their
    citizen.
  - A debug invariant asserts that these tables never free a row in Phase 1.
- **Defer.** A separate uid, until births, deaths, migration or household changes free and reuse
  citizen slots. The phase that adds those adds the uid column with a snapshot migration. The
  mechanism exists (ADR-023).
- **Why.** The owner asked for a demonstrated need. Without row reuse, a handle is already a
  persistent identifier. What makes it stable is a rule (no frees), and the invariant checks that
  rule.

### ADR-034 Citizen behaviour: one wake-up per citizen, fixed-point needs, policy seam

- **Decision.**
  - Keep ADR-012.
  - One pending wake-up per citizen.
  - i32 fixed-point needs.
  - A `ChoicePolicy` seam over fixed-layout observations for future reinforcement learning.
  - A four-step agenda planner.
  - Decision traces, a plausibility checker and habits.
- **Phase 1.** Agenda + utility + HFSM, one wake-up and fixed-point needs: yes.
- **Excessive?** Yes:
  - the reinforcement-learning seam;
  - the agenda planner's flexible-window filling and feasibility pushing;
  - habits;
  - full decision traces;
  - the general plausibility checker.
- **Minimum.**
  - **Needs:** three needs (energy, hunger, leisure) and household supplies.
    - Each is stored as a fixed-point integer with a rate set by the current activity.
    - The crossing time of a threshold is computed exactly with integer ceil division.
    - This is deterministic and exact, and needs no floats in state.
  - **Wake-up:** exactly one pending wake-up per citizen, holding a reason code. This keeps event
    count proportional to the population, and gives one place to look when a citizen is stuck.
  - **Agenda:** fixed items only.
    - The sleep window and the work or school obligation come from the day template (by life stage
      and weekday or weekend).
    - Departure time = obligation start − walk or bus estimate.
    - Meals and free time are not pre-planned: when a fixed item ends or a need turns urgent, the
      citizen decides then.
  - **Utility:**
    - one function in `citizens`;
    - candidates (activity, place) scored by weighted response curves from data, with zero vetoes;
    - a softmax with `dmath.exp`, and a keyed-RNG sample;
    - a total order on ties.
  - **HFSM:** a small transition table: `AtPlace{Performing, Deciding}`,
    `Travelling{OnJourney, AwaitingEntry}`.
  - **Debugging:** the inspector shows the followed citizen's last decision (candidates and
    scores). It is a side channel and does not change the state hash.
- **Defer.**
  - **The `ChoicePolicy` interface, observation layouts and `featureSchema`:** all reinforcement
    learning.
  - **Flexible-window planning with projected needs, and feasibility rescheduling:** a later
    phase adds these if the simple agenda produces implausible days.
  - **Habit reuse.**
  - **The full trace side channel and the plausibility checker as a reusable component:** its
    checks become assertions in the E2E test.
- **Why.**
  - The utility function is already a pure function of state. A learned policy can replace it
    later behind the same call without any seam built now.
  - Deciding meals and leisure at the moment they become relevant uses the same utility that
    pre-planning would. It is simpler, and it reacts better to delays.
  - Keeping obligations fixed preserves the agenda's role: structure for the day.

### ADR-035 Phase 1 mobility: meso-only real journeys, walking plus one bus route

- **Decision.**
  - Meso walking on the pedestrian graph.
  - One bus route with:
    - blocks and pull-out from the depot;
    - delay propagation and a dwell formula;
    - FIFO queues, capacity and manifests;
    - `wait`, `ride` and `transfer` legs;
    - `deniedBoarding` and `noService` disruptions.
  - A walk-time cache.
- **Phase 1.** Walking, one working bus route, journeys and legs: yes.
- **Excessive?** Yes:
  - blocks and depot pull-out;
  - delay propagation with dwell-dependent delays;
  - `transfer` legs;
  - the `noService` disruption;
  - the walk-time cache;
  - a RAPTOR-shaped transit interface.
- **Minimum.**
  - **Walking:** one DES event per walk leg. Position is interpolated along the path for frames.
  - **Hand-over:** `start` calls `facilities.leave` in a request scope. On arrival, the
    `JourneyArrived` message is followed by the citizen's `requestEntry`.
  - **Bus timetable:** one route, timetabled by first departure, headway and last departure per
    day kind (data). A fixed fleet loops the route, and trips are assigned to buses in order.
  - **Stops:** a FIFO queue per stop; a fixed dwell; capacity; boarding and alighting in manifest
    order.
  - **Legs:** `walk`, `wait` and `ride`.
  - **Denied boarding:** sends `JourneyDisrupted{deniedBoarding}`. The citizen chooses between
    waiting for the next bus and walking.
  - **Conservation:** citizens = occupants + travellers, checked as an invariant.
- **Defer.**
  - Blocks and the depot.
  - Delay propagation and the dwell formula.
  - Transfers and `noService`.
  - The walk-time cache, and the test asserting that the cache changes nothing.
  - Crews and fares.
- **Why.**
  - The owner asked for walking and one functional bus route, with capacity, boarding, alighting
    and journeys. The minimum is exactly that.
  - A fixed dwell keeps buses on schedule. Capacity still produces real denied boarding and
    re-decisions.
  - Delays become meaningful when there is traffic, in the mobility-core phase.
  - The pedestrian graph is small, so Dijkstra per trip is cheaper than maintaining and testing a
    cache.

### ADR-036 Simulation-to-client contract for Phase 1

- **Decision.**
  - Frame schema 2, with sections for travellers, vehicles, and changed facilities.
  - Domain frame contributors.
  - A serialized world copy transferred to the main thread and hash-verified there.
  - A general domain query registry.
  - A Canvas 2D debug map.
  - The Playwright suite, including the RA-4 renderer restart and long-task checks.
- **Phase 1.** Frames, inspector, follow and the 2D map: yes.
- **Excessive?** Yes:
  - a full world serialization and hash verification on the main thread, just to draw a map;
  - change-tracking for facility rows;
  - a generic query registry with JSON schemas;
  - the Playwright breadth.
- **Minimum.**
  - **Frames:** frame schema 2, keeping the existing header and adding three fixed-stride
    sections:
    - `travellers`: handle, x, z, mode, state;
    - `vehicles`: handle, x, z, load;
    - `facilities`: open, occupancy. All rows are sent each frame; at about 50 facilities this is
      under 1 KB.
  - **Who fills frames:** domains, through `RegisterContext.frame(section, write)`, read-only.
  - **Map geometry:** sent once as a plain copied object, by structured clone:
    - pedestrian node positions and edges;
    - facility footprints and types;
    - the stop and route polyline.

    The main thread never builds a `WorldView`.
  - **Queries:** `RegisterContext.query(name, fn)` for the few queries the inspector uses:
    `citizen`, `facility`, `bus`.
    - Results are plain JSON, answered between instants.
    - Queries are read-only: they run in the ADR-032 read-only context and cannot call request
      ports.
  - **Presentation:**
    - `packages/presentation` with a frame buffer, interpolation and the Canvas 2D map;
    - `apps/web` with an inspector panel and follow.
  - **Playwright:** one smoke test. The map draws, the inspector answers, there are no console
    errors, and rendering on or off leaves the state hash unchanged.
- **Defer.**
  - **Static world serialization and main-thread hash verification:** to the presentation phase,
    where Three.js needs the full world.
  - **Facility change tracking.**
  - **Command-line `inspect --citizen`.**
  - **The long-task trace at 600×:** reported, not gated.
- **Why.**
  - The map needs geometry, not the simulation's world object. A structured-clone copy is one
    function and cannot detach or alias the worker's world. So the detach-safety tests for the
    old transfer path disappear.
  - The query surface is sized to the inspector.

### ADR-037 Economy core is part of Phase 1

- **Decision.**
  - Accounts and double-entry postings.
  - Daily ledger summaries with 7 days of detail and compaction.
  - Positions from workplace capacity, weekly payroll and fixed prices.
  - Purchases, attendance and an external account.
- **Phase 1.** Yes. This is a fundamental the owner listed.
- **Excessive?** Partly: ledger summaries and compaction, and attendance records.
- **Minimum.**
  - **Accounts:** one per household, one per business (each non-residential facility), and one
    external account.
  - **Postings:** debit and credit in integer cents, kept in a postings table for the run.
  - **Starting balances:** household savings from the household template, funded by the external
    account.
  - **Positions:** created at `init` from the world's staff capacities. Each holds a wage and a
    holder.
  - **Payroll:** weekly, from the business to the household. Office and school businesses are
    funded by the external account, so money is conserved.
  - **Prices:** a fixed list by activity.
  - **`purchase`:** refuses only for insufficient funds. A discretionary budget is the balance
    minus a reserve.
  - **Conservation:** the sum of all balances is constant, checked as an invariant every day.
- **Defer.**
  - Daily summaries and compaction: about 500 postings a day at 100 citizens is about 3 MB of
    store per simulated year.
  - Attendance records.
  - Inventory, freight, production, rent, fares and dynamic prices, as the owner asked.
- **Why.** The owner's list was:
  - accounts;
  - double-entry postings;
  - starting balances;
  - payroll;
  - fixed prices;
  - purchases.

  The minimum is exactly that list.

---

## 4. What the Phase 1 slice becomes

**A weekday and a weekend in one authored district of about 100 citizens:**

- Citizens wake, go to work or school on foot or by one bus route, eat, shop and sleep.
- Facilities open by their hours, admit up to capacity and refuse with reasons.
- The bus runs a headway timetable with capacity and denied boarding.
- Wages and purchases move money through double-entry postings that always balance.
- The whole run is deterministic, can be saved and loaded at any instant, and is visible on a 2D
  map with an inspector and follow.

---

## 5. Removed, deferred and simplified features

**Removed from Phase 1** (deferred to the named later phase; the ADR text stays):

| Feature | Old place | Goes to |
| --- | --- | --- |
| World replicator, `district10`/`district100`, `sizePreset`/`replicas` | ADR-031, PR 3 | World generation phase |
| 1k and 10k runs, gates PF2–PF5, nightly 1k/10k determinism | ADR-030, PR 16/17 | World generation phase |
| `environment` domain: calendar, holidays, `declareHoliday`, `DayStarted`, daylight | ADR-030, PR 5 | Events or presentation phase (whichever needs it first) |
| Persistent `uid` identifiers | ADR-033 | When citizens can be freed (births, deaths, migration) |
| `ChoicePolicy` seam, observations, `featureSchema`, reinforcement-learning rules | ADR-034 | When a learned policy is attempted |
| Habit reuse in mode choice | ADR-034, PR 13 | Mobility-core phase |
| JSON scenario runner (`cityscape scenario`) and its assertion language | ADR-026, PR 4 | Not planned; scenarios are TypeScript tests |
| Capability modules and registry | ADR-017, PR 6 | When a capability needs its own behaviour |
| Staffed opening (facility opens on first staff admission) | PR 6 | Later citizens/facilities phase |
| Facility R-tree and capability grid | ADR-031, PR 2 | World generation phase |
| World serialization and main-thread `WorldView` | ADR-031/036, PR 2/14 | Presentation phase |
| Bus blocks, depot pull-out, delay propagation, dwell formula | ADR-035, PR 12 | Mobility-core phase |
| `transfer` legs, `noService` disruption | ADR-035, PR 12 | Public-transport phase |
| Walk-time cache | ADR-035, PR 9 | When routing shows in profiles |
| A*, ALT, RAPTOR-shaped interface | ADR-015, ADR-035 | Mobility and public-transport phases |
| Ledger daily summaries and compaction; attendance records | ADR-037, PR 7 | Economy phase |
| Facility frame change tracking | ADR-036, PR 14 | Presentation phase |
| `inspect --world`, `inspect --citizen` CLI commands | PR 3, PR 8 | Not planned; tests and the inspector cover them |
| `SharedArrayBuffer` transport, `FrameTransport` interface | ADR-004 | When profiling shows the need |
| Leg executor registry | ADR-014 | When a leg kind needs to be pluggable |

**Simplified:**

| Area | Before | After |
| --- | --- | --- |
| Walk routing | A* with heuristic, memoized | Dijkstra per trip, deterministic ties |
| Transit option | Single-route scan behind a RAPTOR-ready interface | Nearest stops + next departure, a plain function |
| Agenda | Skeleton + templates + flexible windows by projected needs + feasibility pushing | Fixed obligations and sleep; meals and free time decided when they come up |
| Facilities | Capability modules | Data-defined types and one admission function |
| Queries | General registry (`ctx.queries`), worker kinds, headless | `ctx.query` for the inspector's three queries |
| Ports (PR 1) | Read/request ports, a query guard, plus open questions T1–T4 | Unchanged contract: `exposePorts({ read, request })`. Read ports and queries are read-only and cannot call request ports. `init` is audited like a handler. No committed microbenchmark |
| Synthesis | Distance-weighted job assignment, trait distributions, names | Household templates placed in residences; greedy nearest job and school seat with capacity |
| Tests | Fake-port harness per domain; 10 property families; 13 determinism tests | Property tests for real invariants only; determinism D1–D6, D9, D12–D13 on the district |
| Gates | G1s at 100/1k/10k + memory + decision cost | `g1s-day-100`, `g1s-week-100` mandatory; decision cost reported |

**Kept unchanged:**

- determinism;
- single ownership with the audit;
- DES;
- the modular monolith and its dependency rules;
- rendering isolation;
- agenda + utility + HFSM;
- journeys and legs;
- double-entry money;
- immutable, validated, hashed world;
- save/load at any instant with world verification;
- the command log and replay;
- one PR at a time.

---

## 6. Effect on completion criteria

`PHASE_1_COMPLETION.md` will change as follows once the owner decides. It is not edited in this PR.

| Criterion | Change |
| --- | --- |
| F1 | One district (~100 citizens); no larger presets |
| F2 | Households from templates; students 11+; jobs by nearest capacity; starting savings; no trait distributions |
| F3 | Daily agenda of obligations and sleep; meals and free time decided at decision points |
| F6 | Capacity, hours and refusals; staffed opening deferred (`late-staff.json` dropped) |
| F7 | Headway timetable, capacity, FIFO boarding, denied boarding; no dwell-dependent delays |
| F9 | Weekdays and weekends differ; holidays deferred |
| F11 | `run` and `verify` on the district (no scenario command) |
| AR1 | Packages `world`, `worldgen`, `facilities`, `economy`, `citizens`, `mobility`, `presentation` (no `environment`) |
| AR7 | Handles are the identifiers; long-lived tables never free rows (invariant) |
| AR8 | The world is immutable by encapsulation and its hash is unchanged after every run; the browser receives map geometry only |
| AR9 | Removed (no policy seam) |
| PF2–PF5 | Moved to the world-generation phase |
| PF6 | Browser at the district size, 600×: achieved speed ≥ 95%; long tasks reported |

---

## 7. Decisions that need the owner

Each decision is listed separately. Each can be taken alone, except where noted.

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Accept the revised scope of **ADR-030** (one district, no `environment` domain) and the roadmap re-sequencing it proposes | Accept |
| D2 | Move **1k/10k scale** (presets, gates PF2–PF5, nightly runs) out of Phase 1 into the world-generation phase | Accept; the kernel's 50k store benchmarks (G0) already bound the core costs |
| D3 | Accept the revised **ADR-031** (authored district, no replicator, no RNG, no spatial indexes, no world serialization) | Accept |
| D4 | **Withdraw ADR-033** for Phase 1 (handles as identifiers, no-free invariant), to be re-proposed when citizens can be freed | Accept |
| D5 | Accept the revised **ADR-034** (no policy seam, simpler agenda, no habits) | Accept |
| D6 | Accept the revised **ADR-035** (fixed dwell, fixed fleet, no blocks, delays, transfers or cache) | Accept |
| D7 | Amend **ADR-017** for Phase 1: data-defined facility types with one admission function instead of capability modules | Accept |
| D8 | Accept the revised **ADR-036** (geometry copy instead of world serialization, small query set, one smoke test) | Accept |
| D9 | Accept the revised **ADR-037** (no ledger compaction, no attendance) | Accept |
| D10 | Replace the JSON scenario runner (ADR-026) with TypeScript scenario tests | Accept |
| D11 | Holidays and staffed opening leave Phase 1 (F6, F9) | Accept |
| D12 | The PR 1 answers (§3, ADR-032 T1–T4): read/request ports kept distinct, `init` audited like a handler, a one-off microbenchmark, the T4 limitation accepted | Accept. The Technical Director reviews them as part of the resubmitted PR 1 plan |

The base ADRs 001–029 keep their status: Proposed. This review only says which parts Phase 1 builds.
Accepting any of them, or all of them as written, is a separate owner decision (former O4). It is
not needed for the deferrals above.

After the decisions, one docs PR does three things:

- updates `PHASE_1_ARCHITECTURE`, `DECISIONS`, `VALIDATION`, `COMPLETION` and `RISKS`;
- marks each decided ADR as the owner chose;
- resubmits the PR 1 plan.
