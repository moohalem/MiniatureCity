# Phase 1 architecture decision records (Deliverable B)

> **Scope review pending (2026-12-24).** [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) proposes
> reducing the Phase 1 scope, and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) has been revised to match. Where
> this document differs, the review's proposals apply once the owner decides (review §7). This
> document will be updated after those decisions; until then it describes the original proposal.

**Status:** ADR-032 **Accepted** by the owner on 2026-12-24. ADR-030…031 and ADR-033…037
remain **Proposed**. They continue the numbering of
`docs/architecture/ARCHITECTURAL_DECISIONS.md` (ADR-001…029, still Proposed). Accepted decisions
are appended to that file in the first implementation PR, with any change the review asks for.
Superseding or amending an existing ADR is stated explicitly.

Only decisions that must be settled **before** implementation are recorded. Implementation
details (column layouts, file names, exact data values) are in the plan, not here.

| # | Title | Amends | Reversibility | Blocks |
| --- | --- | --- | --- | --- |
| 030 | Phase 1 is a living-district vertical slice (roadmap re-sequenced) | `DEVELOPMENT_ROADMAP.md` §1–§3 | Medium (documents only, but later phases plan around it) | all PRs |
| 031 | World source: authored district template, deterministic builder, regenerate-and-verify on load | `ARCHITECTURE.md` §5.1 (worldgen → data) | High for the template; low for the world contract | PR 2, PR 3 |
| 032 | Cross-domain ports and request scopes under the ownership audit | `ARCHITECTURE.md` §6, §7.2; plan D7 | Low once domains depend on it | PR 1 |
| 033 | Persistent external identifiers (`uid`) separate from handles | `SIMULATION_DESIGN.md` §7.1 (RNG keys) | Low once in snapshots and logs | PR 2 onward |
| 034 | Citizen behaviour: confirm ADR-012, one wake-up per citizen, fixed-point needs, policy seam | refines ADR-012 | Medium | PR 10, PR 11 |
| 035 | Phase 1 mobility: meso-only real journeys, walking plus one bus route, no teleport stub | refines roadmap Phase 2/3 sequencing, ADR-014/015 | High (executors are replaceable) | PR 9, PR 12 |
| 036 | Simulation-to-client contract for Phase 1: frame sections, static world, query registry, Canvas 2D debug map | refines ADR-004, ADR-021 timing | High for the map; medium for frame schema 2 | PR 4, PR 14, PR 15 |
| 037 | Economy core is part of Phase 1 | refines ADR-029 phasing | High | PR 7 |

---

## ADR-030 Phase 1 is a living-district vertical slice

**Problem.** The roadmap (`DEVELOPMENT_ROADMAP.md` §1) makes Phase 1 "World model + generation
v1" (size L) and puts citizens in Phase 2, real mobility in Phase 3 and transit in Phase 4. The
owner's brief for Phase 1 asks for the first meaningful autonomous simulation. Following the
roadmap means a full phase of size L (world generation) before any citizen exists, and two more
phases before citizens travel for real, which is exactly risk R9 ("too many domains before anything is visible") and
leaves the riskiest integration (citizens ↔ facilities ↔ mobility ↔ economy under single-owner
state) unproven the longest.

**Options.**

| Option | Description | For | Against |
| --- | --- | --- | --- |
| A | Follow the roadmap: Phase 1 = worldgen W1–W13 | Matches the approved plan; a generated city is a strong demo | No behaviour for two phases; worldgen designed before any consumer has exercised the world model; R9 |
| **B** | **Vertical slice on an authored district: world model + facilities + economy core + citizens + meso mobility (walk + one bus) + debug map** | Proves every cross-domain mechanism early; worldgen later targets a world model already used by real consumers; something autonomous and visible | Roadmap must be rewritten; the authored district is not a generated city |
| C | Vertical slice with a minimal procedural generator | One less "throwaway" artefact | Generation risk (junction geometry, R5) enters the critical path of the first behavioural phase |

**Recommendation.** Option B.

**Consequences.** Proposed new phase order (sizes indicative; to be confirmed in the roadmap
update PR after approval):

| New phase | Content | Old phase content it absorbs |
| --- | --- | --- |
| 1 | Living district (this plan) | parts of old 1 (world model), 2 (citizens, facilities, economy core), 3 (walking), 4 (one bus route) |
| 2 | World generation v1 (W1–W13) + population synthesis at city scale + skims; Phase 5a static city rendering can start | rest of old 1, W12 at scale |
| 3 | Citizens and facilities complete: commitments (ADR-028), children and escort, social ties, all capabilities, queues | rest of old 2 |
| 4 | Mobility core: cars, parking, taxis, micro + meso road traffic, micro pedestrians | old 3 |
| 5 | Public transport complete: RAPTOR, rail, multi-route, disruptions | old 4 |
| 6–9 | Presentation parity, events and emergency, economy, scale and release | old 5–8 |

The old acceptance criteria (A1-x, A2-x, …) move with their content; nothing is dropped. Gate G1
(generation time) moves to new Phase 2; a new gate **G1s** measures the slice (PHASE_1_PLAN §5).

**Reversibility.** Medium. The decision changes documents and order, not code contracts; if the
owner rejects it, the same world, facilities and citizens PRs are still valid inside the old
phases, only regrouped.

**Risks.** The authored district could hide world-model gaps that only generation exposes
(non-grid geometry, large graphs). Mitigation: the world types are the full general-graph types
from `WORLD_GENERATION.md` §3 (trimmed in content, not in shape), and the template includes at
least one non-orthogonal street and a junction of degree 3.

---

## ADR-031 World source: authored district template, deterministic builder, regenerate-and-verify

**Problem.** Phase 1 needs a world. Three sub-questions: where it comes from, how it is identified
in snapshots, and where its input schema lives. The host today refuses any snapshot whose
`worldHash` is not 0 and gives domains no world (gap G1). `WORLD_GENERATION.md` says worldgen
depends on data packs, while `ARCHITECTURE.md` §5.1 and `.dependency-cruiser.cjs` forbid
`worldgen → data` (conflict C2).

**Options.**

| Sub-question | Options | Trade-offs |
| --- | --- | --- |
| Source | (a) hand-written TypeScript fixture; (b) **authored JSON template in a data pack + builder in `worldgen`**; (c) procedural generator | (a) is code, not data, and duplicates in tests; (b) is data-driven (P4), hashed into the run identity, and the builder is the start of worldgen; (c) is ADR-030 option C |
| Snapshot identity | (a) **regenerate from config + packs and verify `worldHash`** (ADR-023 as written); (b) embed the world in every snapshot | (a) keeps saves small and matches the spec; (b) is needed only once the world can change at runtime (player edits, post-3.0) |
| Schema location | (a) **`worldgen` owns the `district` section schema and may import `data`**; (b) sim-host parses the template and hands worldgen plain objects | (a) keeps the schema next to its only consumer (data README rule); (b) keeps the current rule but moves world knowledge into the host |

**Recommendation.** Source (b), identity (a), schema (a): add the edge `worldgen → data` to
`ARCHITECTURE.md` §5.1 and to `.dependency-cruiser.cjs` (with a passing fixture and a still-failing
`world → data` fixture). The builder takes `(template, replicas, rng)`, assembles the general
world content (`WorldDefinition` in `WORLD_GENERATION.md` §3) as a `WorldParts` construction record,
and returns only the opaque `WorldView` produced by `world.createWorld(parts)`, which copies the
arrays into private storage (see "Immutability" below). `SimConfig.sizePreset` names the preset (`district`, `district10`,
`district100`), and `SimConfig.domains.world` may carry `{ replicas }`; both are part of the run
identity. Larger worlds for scale tests replicate the template on a lattice with inter-replica
pedestrian links, each replica keeping its own bus route; they are explicitly synthetic scale
fixtures, not plausible cities.

**Consequences.** `RegisterContext` gains a read-only `world` (a `WorldView`, see below); `create`
builds and hashes the world before modules register; `restore` rebuilds it and refuses a mismatching `worldHash`. World
golden hashes join CI (Node and Chrome). The district template becomes a maintained asset; its
data-pack version bumps when it changes.

**Immutability.** `Object.freeze` throws on non-empty typed arrays, so "frozen world" (ARCHITECTURE
§8, conflict C12) is implemented by encapsulation: the world's typed arrays are private to the
`world` package; other packages receive a read-only `WorldView` (an opaque class with private
fields) with scalar accessors, index-range iteration and copy-out helpers, and no API returns a
backing array or a view of its buffer. Raw typed arrays exist publicly only in `WorldParts`, the
construction input of `world.createWorld`, which copies them, so the builder's arrays never alias
the world.
Metadata objects are deep-frozen. Tests and the daily debug invariant re-hash the world and compare
it with `worldHash`, which catches any write that slips through package-internal code.

**Reversibility.** High for the template (data), low for the `WorldDefinition` shape (every
domain reads it), which is why the shape follows `WORLD_GENERATION.md` §3 rather than the
district's needs.

**Risks.** Builder outputs depend on float geometry; the world hash must be computed over the
canonical typed arrays produced in a fixed order (covered by Node vs Chrome world-hash tests).

---

## ADR-032 Cross-domain ports and request scopes under the ownership audit

**Status:** **Accepted** by the owner (Mohalem) on 2026-12-24. The owner accepts the recommended
Option C, host-mediated request scopes, as the architectural direction. This records the
architectural decision; PR 1 must still implement it and pass its stated tests and review.

**Problem.** ARCHITECTURE §7.2 makes requests synchronous calls into the owner. The implemented
host has no way for one domain to reach another's ports (G3), and the Phase 0 ownership audit
(D7) hashes every store the *dispatching* domain does not own around each handler, so a
legitimate request (citizens → `facilities.requestEntry`, which writes facility occupancy) is
reported as an `OwnershipViolation` (G2). Nested requests are normal: citizens →
`mobility.start` → `facilities.leave`.

**Options.**

| Option | Description | For | Against |
| --- | --- | --- | --- |
| A | Turn the audit off for cross-domain calls | Trivial | Loses the only runtime check of single-owner state (ADR-011) exactly where it matters |
| B | All cross-domain changes as messages (asynchronous) | No audit change | The hand-over becomes multi-instant with intermediate states where neither or both own the citizen; refusals arrive later; more HFSM states; contradicts §7.2 and §7.3 |
| **C** | **Host-mediated request scopes**: ports are registered with the host; every port method runs inside `audit.enter(owner)`; the audit treats stores of domains entered through a scope as legitimately changed for the outer call, while auditing the inner call against its own owner | Keeps synchronous semantics and the audit; nesting works; ownership violations inside a request are still caught | Small kernel and host change; per-call overhead when the audit is on (off in release) |
| D | Proxy objects wrapping ports | Transparent | Proxies cost on hot paths and are harder to type |

**Recommendation.** Option C.

- `RegisterContext.exposePorts<P>(impl: P)`: the owner registers its port object once. The host
  wraps each function property so that it runs as `audit.request(owner, () => impl.fn(...))`.
  With the audit off, the wrapper is a direct call (no closure allocation on hot paths: wrappers
  are created once at registration).
- `RegisterContext.portsOf<P>(domain)`: returns the wrapped ports of a domain constructed earlier
  (`requires`), available from `init` onward. The allowed edges remain those of `.dependency-cruiser.cjs`
  (types come from `ports.ts`), so the runtime cannot reach a domain the compile-time rules forbid.
- `OwnershipAudit` keeps a stack of active scopes. On exit from an inner scope it audits stores not
  owned by the inner owner (minus deeper scopes), then records the inner owner as "entered" for
  every outer frame. Outer frames skip stores of entered owners when comparing.
- Ports may be called only from inside a dispatched handler, `init`, or a query (read-only ports).
  Calling a request port from a query is an error (queries are read-only).
- A request never sends a message to the caller's domain synchronously; reactions arrive through
  the normal message flush (ARCHITECTURE §7.1).

**Consequences.** `DomainModule` gains no new required members (ports are registered in
`register`), so Phase 0 domains are unaffected. ARCHITECTURE §6 is updated to describe the
implemented contract (conflict C3). Tests: a three-domain fixture in testkit with legal nested
requests (no violation) and an illegal write inside a request (violation names the inner owner).

**Reversibility.** Low once domains are written against `portsOf`; the audit change itself is
local to the kernel.

**Risks.** Re-entrancy: a request that triggers another request back into the caller's domain.
Rule: a port implementation may not call a port of a domain that is already on the scope stack;
the audit throws `ReentrantRequest` in test builds. This forbids cycles at runtime the same way
depcruise forbids them at compile time.

---

## ADR-033 Persistent external identifiers separate from handles

**Problem.** Handles are slot index + 8-bit generation; freed slots are reused LIFO (G8). Handles
are fine inside the simulation, but logs, scenario assertions, UI follow, decision traces and keyed
RNG keys outlive individual handles once entities are created and destroyed (journeys today;
citizens later with births, deaths and migration).

**Options.** (a) Use handles everywhere; (b) **add a `uid` u32 column to long-lived entity tables
(citizens, households, facilities, vehicles, accounts), assigned from a per-kind monotonic
counter that is never reused and is part of state**; (c) use world indices for facilities only.

**Recommendation.** (b). Facilities use their world index as uid (the world is immutable).
Journeys and legs keep handles only (short-lived, never referenced externally except through the
citizen). Keyed RNG keys use the uid (conflict C11). The protocol and inspection queries speak
uids; handles never cross the worker boundary.

**Consequences.** One column and one counter per kind (in the domain's extra chunk or a
single-row table so it is hashed and snapshotted). A uid → handle index (dense array for citizens)
for queries.

**Reversibility.** Low after the first snapshots and recorded scenarios use uids; that is why it is
decided now.

**Risks.** Two identifiers can be confused in code; mitigated by distinct branded types
(`CitizenUid` vs `Handle<'citizen'>`).

---

## ADR-034 Citizen behaviour: confirm ADR-012, one wake-up per citizen, fixed-point needs, policy seam

**Problem.** ADR-012 chose agenda + utility + HFSM. Before writing the citizens domain, three
choices that affect scalability, determinism and future AI research must be fixed: how citizens
are scheduled, how needs are represented, and how a future learned policy would fit.

**Options and recommendation.**

| Choice | Options | Recommendation and reason |
| --- | --- | --- |
| Decision architecture | ADR-012 hybrid; BT; GOAP; HTN; RL | **Keep ADR-012.** Re-evaluated in PHASE_1_ARCHITECTURE §7.1 against the implemented DES kernel: BTs need ticking, GOAP needs search per decision; the agenda planner is effectively a one-level HTN already. |
| Scheduling | Several pending events per citizen (one per need, one per activity); **exactly one pending wake-up per citizen with a reason code** | One wake-up: heap size = population, cancellation is a single `reschedule`, and the state after any transition fully determines the next wake-up (easy to test, no orphan events). |
| Needs | f64 values; **i32 fixed point (scale 10⁶) with integer rates per second** | Fixed point: exact arithmetic, threshold crossing time by integer ceil division, no NaN or -0, smaller snapshots. Floats remain in transient utility scoring only. |
| Learned policies | Not considered now; RL agents acting directly; **a pure `ChoicePolicy` seam over fixed-layout observations, with sampling kept in citizens** | The seam costs almost nothing now and keeps RL possible without touching agenda, HFSM, ownership or determinism (rules in PHASE_1_ARCHITECTURE §7.6). |

**Consequences.** Citizen events: `wake` (reason in a column), plus message subscriptions. The
utility is `UtilityPolicy implements ChoicePolicy`. A future RL policy must satisfy: frozen
weights in a data pack, inference in plain TypeScript with `dmath`, no GPU/relaxed SIMD, no online
learning in canonical runs, training outside the runtime packages (`tools/`), research agents only
through logged commands.

**Reversibility.** Medium: the wake-up discipline and fixed-point needs are internal to citizens
and could change behind its ports, but they shape snapshots and tests.

**Risks.** Behavioural tuning (plausibility) is the hardest part of Phase 1 (PHASE_1_RISKS R1).
Utility traces and the plausibility checker are built with the behaviour, not after.

---

## ADR-035 Phase 1 mobility: meso-only real journeys, walking plus one bus route

**Problem.** Citizens must travel. The roadmap planned a "stub mobility" (skim-based travel time,
teleport at ETA) for citizens before real mobility (conflict C5). The brief's hypothesis includes
pedestrian paths and one bus route.

**Options.**

| Option | For | Against |
| --- | --- | --- |
| A Stub: teleport at ETA | Smallest | Citizens would have no position while travelling (nothing to render), no shared resources, and the stub would bypass the Journey/Leg contract that every later mode relies on |
| **B Meso walking on the real pedestrian graph + one meso bus route, real journeys and legs** | A meso walk leg costs one DES event, the same as a stub; positions interpolate; the bus gives timetable, capacity and multimodal journeys | More work than A (≈ 3 PRs instead of 1) |
| C B plus cars | Closer to a city | Cars need parking, road capacity and ideally congestion: roadmap Phase 3 scope (XL) |

**Recommendation.** Option B.

- Walk routing: A* on the pedestrian CSR graph with Euclidean heuristic, handle tie-breaks,
  reusable stamped buffers; results memoized per entrance pair (pure function of the world).
- Transit routing: a single-route scan (board at the best stop pair within walking range, by
  scheduled departures) behind the `RouteService.transit()` signature that RAPTOR implements
  later. Mode choice compares walk and walk+bus+walk options in the citizen's utility.
- Bus operations: blocks built from the timetable; pull-out from the depot; scheduled stop arrival
  events adjusted by accumulated delay; FIFO stop queues; capacity; manifests sorted by alighting
  stop; dwell `t0 + a·alighting + b·boarding`; second denied boarding raises
  `JourneyDisrupted{deniedBoarding}`. Drivers are not citizens in Phase 1 (crew rostering
  deferred), buses run on free-flow link times (no other traffic exists).
- No micro participant is registered.

**Consequences.** The citizens domain is written against the final Journey/Leg contract; Phase 3
adds `drive` legs and micro executors without changing citizens. Phase 1 mobility has no
congestion, so travel times are deterministic functions of the world and the timetable plus dwell
delays.

**Reversibility.** High: executors and the route scan are replaceable behind their interfaces.

**Risks.** Bus scope creep (crews, fares, disruptions). Kept out explicitly in the plan; a single
route with fixed timetable is the boundary.

---

## ADR-036 Simulation-to-client contract for Phase 1

**Problem.** Phase 1 must be visible and inspectable without letting rendering shape the
simulation. Today frames carry only a header (G5) and queries only `host.*` (G4). ADR-021 picks
Three.js for the renderer but the roadmap starts rendering in Phase 5a.

**Options.**

| Choice | Options | Recommendation |
| --- | --- | --- |
| Frame content | (a) JSON snapshots per frame; (b) **frame schema 2: the existing header plus a section table and fixed-stride typed sections, transferred** | (b), as RENDERING §3.1 intends; sections `travellers`, `vehicles`, `facilities` (changed rows only) |
| Who fills frames | (a) the host reads domain stores directly; (b) **domains register read-only frame contributors** | (b): domains know how to derive meso positions; contributors run between instants and are audited read-only in tests |
| Static world | (a) the main thread rebuilds the world from config itself; (b) **the worker serializes a dedicated copy of the world into a fresh buffer and transfers only that copy, once**; (c) transfer the worker's own buffers; (d) `SharedArrayBuffer` | (b): one builder, one hash, no packs needed on the main thread. (c) is wrong: transfer detaches the worker's buffers, which the simulation still needs (conflict C13). (d) needs cross-origin isolation (ADR-004) and gives the main thread write access to simulation input |
| Inspection | (a) fixed query list in the host; (b) **domain query registry (`ctx.queries`)** with kinds named `<domain>.<name>`, read-only, JSON results | (b) |
| Renderer for Phase 1 | (a) minimal Three.js scene; (b) **Canvas 2D debug map in `packages/presentation`**; (c) DOM text only | (b): proves the contract with no new dependency; `FrameBuffer` and `Interpolator` are reused by Three.js in Phase 5a; ADR-021 unchanged |

**Recommendation.** As in the table.

**Consequences.** `protocol` gets frame schema 2 and a world-transfer envelope carrying the copy
and its `worldHash`; the main thread verifies the hash after deserializing; a test proves the
worker's world is still usable (queries, a walk route, an unchanged hash, non-detached buffers)
after the hand-off; the worker channel version increases; `WORKER_QUERY_KINDS` becomes host kinds + registered domain kinds. `apps/web`
replaces the shell domain with the city modules. Playwright checks: map renders, inspector answers,
no console errors, renderer restart does not change the hash (RA-4).

**Reversibility.** High for the debug map; medium for frame schema 2 (versioned, readers refuse
unknown schemas, so a schema 3 is cheap).

**Risks.** Pressure to add visual-only state to the simulation (animation phases, colours).
Rule: anything that does not influence simulation outcomes is derived in presentation (ADR-022).

---

## ADR-037 Economy core is part of Phase 1

**Problem.** Should Phase 1 include money? Without it, "shopping" and "work" are labels without
consequences, and budgets cannot influence choices. ADR-029 places an economy core in (old)
Phase 2.

**Options.** (a) No economy: purchases are no-ops; (b) **economy core: accounts, double-entry
postings in integer cents, daily ledger summaries with 7 days of detail, job positions from
Workplace capacity, weekly payroll, fixed price lists, purchases that refuse only for insufficient
funds, an explicit external account (office revenue from outside the district, starting savings)**;
(c) full economy with stock and freight.

**Recommendation.** (b). It is small, has no outgoing dependencies (ADR-029), and gives Phase 1 a
real behavioural coupling: households short of discretionary budget eat at home instead of the
café and buy smaller baskets.

**Consequences.** Conservation invariant (A7-1) runs from Phase 1. Stock, production, freight,
rent, fares and dynamic prices stay deferred (U6 not needed yet).

**Reversibility.** High.

**Risks.** Money drift (businesses or households diverging). Mitigation: a 7-day scenario asserts
bounded balances and that every business and household stays within a band.
