# Cityscape 3.0: Phase 0 Implementation Plan (Foundations)

**Status:** Approved by the owner on 2026-12-13, including deviations D1–D8. The architecture
specification (PR #1) is merged into `v3-development`; its ADRs remain Proposed.
**Scope source:** `docs/architecture/DEVELOPMENT_ROADMAP.md` §2 "Phase 0 — Foundations" and
§5 (process notes: each phase starts with a design delta reviewed before code).
**Normative references:** every task below cites the section or ADR it implements. Where this plan
needs something the specification does not say, or says differently, it is listed in §9
(deviations and clarifications) and needs approval before the affected task starts.

---

## 1. Goal and boundaries

Phase 0 delivers the deterministic simulation foundation that every later phase builds on, and the
tooling that keeps it honest:

- a pnpm/TypeScript workspace with enforced package boundaries, tests and CI;
- the `kernel`: game time, handles, SoA stores, deterministic collections, keyed RNG, dmath,
  DES scheduler, message bus, command queue, state hashing, snapshots, invariants, logging;
- `sim-host`: the next-event advance loop, the pacing loop, domain registration, Node and Worker
  hosts, telemetry;
- `apps/headless` (`run`, `verify`, `bench`) and a minimal `apps/web` that boots the worker and shows
  the clock as text;
- a test-only toy domain that exercises all of the above, and reproducible benchmarks for gate G0.

**Out of scope (explicitly):**

| Not in Phase 0 | Why / where it lives |
| --- | --- |
| Any real simulation domain (`world`, `worldgen`, `environment`, `facilities`, `citizens`, `mobility`, `economy`, `cityevents`, `emergency`) | Phases 1–7. Not even empty packages are created; their dependency rules are pre-declared in the dependency-cruiser config so that they are enforced from the first commit that adds them. |
| Rendering, `presentation`, `ui`, Three.js, shaders, assets | Phase 5a/5. `apps/web` in Phase 0 is DOM text only (§9 D6). |
| City generation | Phase 1. |
| Version 2 code or architecture | Not consulted except through `docs/v2-audit/ASSET_AUDIT.md`. Nothing in `assets/v2-reference/` is imported. `assets/` and `docs/v2-audit/` are not modified. |
| Route workers, fidelity governor policies, attention regions | Phase 3+. Phase 0 provides only the host hook points (`fidelity.applyPending`, governor command kind). |

---

## 2. Deliverables traced to the specification

| # | Deliverable | Specification |
| --- | --- | --- |
| D-01 | pnpm workspace, TS project references, strict compiler settings | ADR-002, ADR-024, ARCHITECTURE §10 |
| D-02 | Lint bans for L0–L2 (`Math.random`, `Date`, `performance`, timers, DOM, `three`, transcendental `Math.*`, raw `Map`/`Set`) | ARCHITECTURE §5 rule 5, ADR-009 |
| D-03 | dependency-cruiser rules for the full layer graph (including future packages) | ARCHITECTURE §5 rules 1–4, §5.1, ADR-001 |
| D-04 | Vitest + fast-check, coverage, Playwright skeleton | ADR-026, ROADMAP §4 |
| D-05 | CI (PR tier and nightly tier) | ROADMAP §4, PERFORMANCE §9 |
| D-06 | `kernel/time`: `SimTime`, `Duration`, `ClockView` | SIMULATION §2.1, ADR-005, ADR-007 |
| D-07 | `kernel/ids`: 24+8-bit generational handles | ARCHITECTURE §8 |
| D-08 | `kernel/store`: SoA tables, free lists, arenas, read-only views, ownership | ARCHITECTURE §8, SIMULATION §5, ADR-010, ADR-011 |
| D-09 | `kernel/collections`: deterministic map/set/queue | SIMULATION §7.2 |
| D-10 | `kernel/rng`: keyed counter-based RNG + sequential forked streams | SIMULATION §7.1, ADR-008 |
| D-11 | `kernel/dmath`: deterministic `sin cos tan atan2 exp log pow` | SIMULATION §7.3, ADR-009 |
| D-12 | `kernel/scheduler`: 4-ary heap + far-queue calendar, cancel, reschedule, recurring | SIMULATION §3.2, ADR-006 |
| D-13 | `kernel/messages`: message bus with deterministic delivery and depth limit | ARCHITECTURE §7.1 |
| D-14 | `kernel/commands`: command queue and command log | SIMULATION §6 |
| D-15 | `kernel/hash`: column, store, domain and global state hashes | SIMULATION §7.4 |
| D-16 | `kernel/snapshot`: CSSNAP writer/reader, chunk CRCs, schema versions, compression | SIMULATION §8, ADR-023 |
| D-17 | `kernel/invariants`, `kernel/log`, `kernel/result` | SIMULATION §9, §11; ARCHITECTURE §11 |
| D-18 | `contracts`: domain names, message-kind and event-kind registry types (no domain content) | ARCHITECTURE §5 |
| D-19 | `data`: data-pack manifest, loader, Zod validation, pack hashing | ADR-025 |
| D-20 | `protocol`: Phase 0 commands, frame header, query envelope, event-log record | SIMULATION §6, §9; ARCHITECTURE §9 |
| D-21 | `sim-host`: domain registry, advance loop, pacing loop, housekeeping, save/load, telemetry | SIMULATION §2.2, §3.3; ARCHITECTURE §6.10 |
| D-22 | `NodeHost` and `WorkerHost` | ADR-003 |
| D-23 | `apps/headless`: `run`, `verify --determinism`, `bench` | SIMULATION §10 |
| D-24 | `apps/web`: Vite app that boots the worker and shows clock, speed, achieved speed | ROADMAP Phase 0, A0-5 |
| D-25 | `tools/bench` + `tools/determinism-diff` | PERFORMANCE §8, §9; SIMULATION §7.4 |
| D-26 | Test-only toy domain (10k dummy agents) | ROADMAP A0-1 (§9 D5) |
| D-27 | Gate G0 report with measured numbers | PERFORMANCE §12 |

---

## 3. File structure at the end of Phase 0

```
.
├── package.json                  # private root; scripts only; "packageManager": "pnpm@…"
├── pnpm-workspace.yaml           # packages/*, apps/*, tools/*
├── tsconfig.base.json            # strict, exactOptionalPropertyTypes, noUncheckedIndexedAccess
├── tsconfig.json                 # solution file: project references only
├── eslint.config.js              # flat config; layer-specific bans (D-02)
├── .dependency-cruiser.cjs       # layer graph incl. not-yet-created packages (D-03)
├── vitest.workspace.ts           # one project per package
├── .node-version                 # Node 24 LTS
├── .github/workflows/
│   ├── ci.yml                    # PR tier
│   └── nightly.yml               # nightly tier
├── bench-results/
│   ├── README.md                 # machine ids, how to record a baseline
│   └── reference-m1pro/          # committed reference-machine results (§7)
├── packages/
│   ├── kernel/src/
│   │   ├── time.ts  ids.ts  result.ts  errors.ts
│   │   ├── store/       table.ts  column.ts  arena.ts  view.ts  ownership.ts  registry.ts
│   │   ├── collections/ det-map.ts  handle-set.ts  int-queue.ts
│   │   ├── rng/         keyed.ts  stream.ts   (battery statistics live in test/support/stats.ts)
│   │   ├── dmath/       index.ts  trig.ts  exp-log.ts  vectors.test-data.ts
│   │   ├── scheduler/   heap4.ts  far-queue.ts  arena.ts  scheduler.ts  recurring.ts
│   │   ├── messages/    bus.ts  registry.ts
│   │   ├── commands/    queue.ts  log.ts
│   │   ├── hash/        xxhash32.ts  state-hash.ts
│   │   ├── snapshot/    format.ts  writer.ts  reader.ts  crc32.ts  codec.ts  migrate.ts
│   │   ├── invariants.ts  log.ts
│   │   └── index.ts
│   ├── contracts/src/   domains.ts  kinds.ts  index.ts
│   ├── data/src/        manifest.ts  loader.ts  hash.ts  json.ts  issues.ts  index.ts   (§9.4 G8)
│   ├── protocol/src/    commands.ts  frame.ts  query.ts  event-log.ts  common.ts  index.ts
│   ├── sim-host/src/
│   │   ├── domain.ts           # DomainModule contract
│   │   ├── composition.ts      # builds domains in dependency order
│   │   ├── advance.ts          # advanceTo (SIMULATION §3.3)
│   │   ├── micro.ts            # MicroParticipant hook (§9 D3)
│   │   ├── pacing.ts           # owed/backlog loop (SIMULATION §2.2)
│   │   ├── housekeeping.ts     # minute hash, invariant sampling
│   │   ├── save-load.ts  telemetry.ts  inspection.ts
│   │   ├── node-host.ts  worker-host.ts  worker-entry.ts
│   │   └── index.ts
│   └── testkit/src/            # test-only fixtures (§9 D5)
│       ├── toy-domain.ts  toy-micro.ts  synthetic-stores.ts  scenarios.ts
├── apps/
│   ├── headless/src/    cli.ts  cmd-run.ts  cmd-verify.ts  cmd-bench.ts
│   └── web/             index.html  src/main.ts  src/clock-view.ts  vite.config.ts
│       └── e2e/         smoke.spec.ts  determinism.spec.ts
└── tools/
    ├── bench/src/       harness.ts  machine.ts  compare.ts  suites/g0.ts
    ├── determinism-diff/src/  bisect.ts
    └── lint-fixtures/   # deliberate violations; CI asserts these FAIL (A0-4)
```

Each package has `package.json` (`"type": "module"`, `exports` only for `src/index.ts` and, for
domains later, `ports.ts`), `tsconfig.json` with `composite: true` and references matching the
layer graph, and a `README.md` naming its owner section in the architecture.

---

## 4. Interfaces

These are the Phase 0 public interfaces. Signatures follow the specification; additions are
marked **(new)** and listed in §9.

### 4.1 Time and handles (SIMULATION §2.1, ARCHITECTURE §8)

```ts
export type SimTime = number & { readonly __brand: 'SimTime' };   // integer ms, safe integer
export type Duration = number & { readonly __brand: 'Duration' }; // integer ms
export const TICK = 100 as Duration;
export const MINUTE = 60_000 as Duration, HOUR = 3_600_000 as Duration, DAY = 86_400_000 as Duration;
export function simTime(ms: number): SimTime;          // asserts Number.isSafeInteger
export function nextGrid(now: SimTime): SimTime;       // smallest k·TICK strictly > now

export interface ClockView { readonly now: SimTime; readonly microSteps: number;
  readonly day: number; readonly timeOfDay: Duration;
  readonly dayOfWeek: 0|1|2|3|4|5|6; readonly dayKind: 'weekday'|'weekend'|'holiday'; }

export type Handle<T extends string> = number & { readonly __entity: T }; // 24-bit index | 8-bit gen
export const handleIndex: (h: Handle<any>) => number;
export const handleGen:   (h: Handle<any>) => number;
```

In Phase 0 `dayKind` is `weekday`/`weekend` only; holidays arrive with `environment` (Phase 1).

### 4.2 Stores and ownership (ARCHITECTURE §8, SIMULATION §5, ADR-010/011)

```ts
export type ColumnType = 'u8'|'u16'|'u32'|'i32'|'f64'|'handle';
export interface TableSchema { readonly name: string; readonly version: number;
  readonly columns: Readonly<Record<string, ColumnType>>; }

export interface Table<S extends TableSchema> {
  readonly owner: DomainName;
  readonly schema: S;
  alloc(): Handle<S['name']>;                    // free list, grow by doubling
  free(h: Handle<S['name']>): void;              // bumps generation
  isLive(h: Handle<S['name']>): boolean;
  readonly count: number; readonly capacity: number;
  col<K extends keyof S['columns']>(k: K): MutableColumn<S['columns'][K]>; // owner only (typed token)
  view(): ReadonlyTable<S>;                      // what other domains receive
}
export interface Arena { push(data: ArrayLike<number>): { offset: number; length: number };
  read(offset: number, length: number): ReadonlyColumnSlice; release(offset: number, length: number): void; }
```

- **Compile time:** mutable columns are reachable only through the owning domain's
  `OwnerToken` (received at `register()`); other domains get `ReadonlyTable`, whose columns
  expose `get(i)` and `length` but no `set`/`fill`/index assignment.
- **Run time (test/debug builds):** the host wraps each event dispatch and message delivery with an
  ownership audit: it hashes the columns of every store *not* owned by the dispatching domain before
  and after, and throws `OwnershipViolation` on change. Sampled (every Nth dispatch, N configurable)
  because it is expensive; always on in the toy determinism tests. Release builds skip it.
  (SIMULATION §5 rule 1 says "write guards"; typed-array writes cannot be intercepted cheaply, so
  the audit is the concrete mechanism, §9 D7.)
- Tables register with the kernel `StoreRegistry`, which gives snapshotting and hashing a fixed
  order: `(domain order, registration order)`.
- As implemented in PR C (details and error behaviour in `packages/kernel/README.md`; the
  clarifications are listed in §9.1): tables are created with `registry.createTable(token, schema)`;
  `Table` also has `index(h)`, `forEachLive`, `highWater` and `checkInvariants`; `Arena` also has
  `get`/`set`, `data`, `view()` and `checkInvariants`; the audit is `OwnershipAudit.run(domain, fn)`.

### 4.3 Randomness (SIMULATION §7.1, ADR-008)

```ts
export type StreamId = number & { readonly __brand: 'StreamId' };
/** Stateless: the same key always yields the same number in [0,1). 32-bit resolution. */
export function rand(seed: number, stream: StreamId, entity: number, counter: number): number;
/** 53-bit resolution variant for values where resolution matters. */
export function rand53(seed: number, stream: StreamId, entity: number, counter: number): number;

export interface KeyedRng { next(): number; at(counter: number): number; }
export function keyed(seed: number, stream: StreamId, entity: number, counters: Uint32Array): KeyedRng;
// `MutableColumn<'u32'>` (PR C) is exactly `Uint32Array`, so a counters column passes as is.

/** Sequential stream for generation; fork(label) derives an independent child from the label. */
export interface Rng { next(): number; int(lo: number, hi: number): number; fork(label: string): Rng;
  state(): Uint32Array; } // state() for snapshots
export function createRng(seed: number, label: string): Rng;
```

- Keyed: lowbias32-style avalanche over the four words chained (spec choice); `rand53` combines two
  chained outputs. Counters live in the owner's store, so they are snapshotted and hashed.
- Sequential: a small-state generator (sfc32) seeded from `hash32(seed, label)`. Used in Phase 0
  only by tests and the toy domain's setup; it is the generator `worldgen` will use in Phase 1.
- Stream ids come from a registry in `contracts` so two domains cannot collide.

### 4.4 Scheduler (SIMULATION §3.2, ADR-006)

```ts
export interface ScheduledEvent { time: SimTime; order: number; seq: number;
  kind: EventKind; target: number; arg: number; }

export interface Scheduler {
  schedule(time: SimTime, kind: EventKind, target: number, arg?: number, order?: number): EventHandle;
  cancel(h: EventHandle): void;                         // O(1): generation bump, skipped on pop
  reschedule(h: EventHandle, time: SimTime): EventHandle;
  every(period: Duration, phase: Duration, kind: EventKind, target: number, order?: number): RecurringHandle;
  cancelRecurring(h: RecurringHandle): void;            // (new)
  peekTime(): SimTime | number;                         // (new; +Infinity when empty; used by advanceTo)
  drainAt(t: SimTime, dispatch: (e: ScheduledEvent) => void): number;  // (new; replaces drainUntil, §9 D2)
  readonly size: number; readonly seq: number;
}
```

- Ordering is the total order `(time, order, seq)`. `seq` is a global monotonic counter stored in
  the scheduler state (snapshotted).
- `drainAt(t)` pops every live event with `time === t` that is in the queue when the call starts,
  in `(order, seq)` order. Events scheduled at `t` by handlers during the drain are queued and run in
  the *next pass* of the same instant (SIMULATION §3.3 step 2). Scheduling into the past
  (`time < now`) throws.
- Far queue: events more than 1 game hour ahead go into hour buckets (a calendar keyed by
  `floor(time / HOUR)`), migrated into the heap when `peekTime()` would otherwise cross the bucket
  boundary. Migration is deterministic because it preserves `seq`.
- Arena: SoA columns `time f64, order u16, seq f64, kind u16, target u32, arg u32, gen u8` plus a free
  list; the heap stores arena slots. Serialized as columns.

### 4.5 Messages and commands (ARCHITECTURE §7.1, SIMULATION §6)

```ts
export interface MessageBus {
  register<K extends MessageKind>(kind: K, owner: DomainName): void;      // closed registry
  subscribe<K extends MessageKind>(kind: K, sub: DomainName, h: (m: Message<K>) => void): void;
  send<K extends MessageKind>(kind: K, payload: PayloadOf<K>): void;      // stamped time + seq
  flush(t: SimTime): number;          // delivers in (seq, subscription order); depth limit 8
  readonly pending: number;           // always 0 between instants (asserted)
}

export interface CommandQueue {
  submit(cmd: Command, receivedAt: SimTime): StampedCommand;  // applyAt = receivedAt + 1 ms (§9 D1)
  nextDueTime(): SimTime | number;                      // +Infinity when empty
  takeDue(t: SimTime): readonly StampedCommand[];             // in (applyAt, cseq) order
}
export interface StampedCommand { readonly applyAt: SimTime; readonly cseq: number; readonly cmd: Command; }
export interface CommandLog { append(c: StampedCommand): void; entries(): Iterable<StampedCommand>;
  toNdjson(): string; }
export function commandLogFromNdjson(s: string): Result<CommandLog, CommandLogError>;
```

- Subscriptions are fixed at `register()` time; delivery order is subscription order, which is
  domain construction order (ARCHITECTURE §7.1).
- Commands that are not part of the deterministic identity (`setSpeed`, `pause`, `resume`) bypass
  the queue and act on the host's pacing loop; everything else is logged.

### 4.6 Hashing and snapshots (SIMULATION §7.4, §8; ADR-023)

```ts
export function xxhash32(bytes: Uint8Array, seed?: number): number;
export interface StateHash { global: number; perDomain: ReadonlyDetMap<DomainName, number>; } // §9.1 C2
export function hashState(registry: StoreRegistry, extras: HashContributor[]): StateHash;

export interface SnapshotWriter { header(h: SnapshotHeader): void;
  chunk(id: ChunkId, schemaVersion: number, bytes: Uint8Array): void;
  finish(codec: 'none'|'deflate'): Promise<Uint8Array>; }
export interface SnapshotReader { readonly header: SnapshotHeader;
  chunk(id: ChunkId): { schemaVersion: number; bytes: Uint8Array } | undefined; }
export function readSnapshot(bytes: Uint8Array): Promise<Result<SnapshotReader, SnapshotError>>;
```

- Hash: xxHash32 (SIMULATION §7.4 allows FNV-1a or xxHash32; xxHash32 is faster on typed-array
  bytes). Implemented in-house, tested against published test vectors. Byte order is
  little-endian; the host asserts a little-endian platform at start-up.
- Global hash = xxHash32 over the ordered list of `(domain id, store id, column id, column hash)`,
  plus scheduler state, message seq, command cursor and clock.
- CSSNAP layout exactly as SIMULATION §8.1. Phase 0 has no world, so `worldHash = 0` and data-pack
  ids are the test pack's. Every chunk has a CRC32 and schema version; the reader validates magic,
  format version, lengths, bounds and CRCs before any allocation sized from the file (save files are
  untrusted input, ARCHITECTURE §11).
- Compression: `CompressionStream('deflate-raw')` in both Node 24 and browsers. Snapshots are taken
  only between instants (after step 5), when the message queue is empty (SIMULATION §8.3).
- Migration: `migrate.ts` holds per-chunk `(fromVersion → toVersion)` functions; Phase 0 ships the
  mechanism and one test migration on a toy chunk. A golden schema manifest test fails on any
  unversioned column change (SIMULATION §8.2).
- As implemented in PR E (contract in `packages/kernel/README.md`, clarifications F1–F11 in §9.3):
  `captureSnapshot` / `restoreSnapshot` over the host's kernel objects, all-or-nothing restore,
  `manifest` and `cmdq` chunks added, `SnapshotError` codes, configurable size limits.

### 4.7 Domain contract and host (ARCHITECTURE §6.10, SIMULATION §3.3)

```ts
export interface DomainModule {
  readonly name: DomainName;
  readonly order: number;                 // same-time order class (SIMULATION §3.3)
  register(ctx: RegisterContext): void;   // tables, event kinds + handlers, message kinds,
                                          // subscriptions, command kinds, micro participation
  init(ctx: InitContext): void;           // build initial state from config + seed
  extraChunks?(): SnapshotChunkCodec[];   // state not in tables (rare)
  checkInvariants(ctx: InvariantContext): InvariantReport;
}

export interface MicroParticipant {       // (new, §9 D3) mobility is the only real one, from Phase 3
  active(): boolean;
  step(t: SimTime): void;                 // integrate [t − TICK, t]
  resolveBoundaries(t: SimTime): void;
}

export interface SimHost {
  readonly clock: ClockView;
  advanceTo(target: SimTime, budget: WallBudget): AdvanceResult;
  submit(cmd: Command): void;
  stateHash(): StateHash;
  save(): Promise<Uint8Array>;
  telemetry(): TelemetrySnapshot;
}
export function createSimHost(config: SimConfig, domains: readonly DomainModule[],
  opts?: { snapshot?: Uint8Array; commandLog?: CommandLog; audit?: AuditMode }): Promise<SimHost>;
```

`advanceTo` is the SIMULATION §3.3 pseudocode, with the micro calls going through the registered
`MicroParticipant`s in registration order and `fidelity.applyPending` a no-op hook in Phase 0.

**Housekeeping (§9 D4):** a recurring kernel-owned DES event every game minute (order 1000) only
*sets a flag*. The host computes the state hash and samples invariants after step 5 of that instant,
so the hash covers same-time events scheduled later in the instant.

**Pacing (SIMULATION §2.2):** `owed += wallElapsed × speed`; `target = now + min(owed, maxBacklog)`;
`advanceTo(target, sliceBudget)`; telemetry reports achieved speed and "speed limited". Wall time is
read only in the host adapters (`node-host.ts`, `worker-host.ts`), never in kernel or domains.

---

## 5. Task breakdown

Sizes: S ≤ 1 day, M 2–3 days, L 4–5 days of focused work. Each task ends with its tests green.
Tasks are grouped into reviewable PRs into `v3-development`.

| ID | Task | Depends on | Size | Spec | Done when |
| --- | --- | --- | --- | --- | --- |
| **PR A — workspace and guard rails** |||||
| T0.1 | Workspace: pnpm, root scripts, TS 7 project refs, `tsconfig.base.json`, `.node-version`; toolchain compatibility spike (TS 7 × typescript-eslint × Vitest) | — | S | ADR-002, ADR-024 | `pnpm build` and `pnpm test` run on an empty package |
| T0.2 | ESLint flat config with layer-scoped bans; `tools/lint-fixtures` with one violation per ban | T0.1 | S | ARCH §5 r5, ADR-009 | Each fixture fails lint; clean tree passes |
| T0.3 | dependency-cruiser with the full §5.1 graph (incl. future packages), cycle ban, `ports.ts`-only cross-domain imports, `testkit` only from tests/apps/tools | T0.1 | S | ARCH §5 r1–4 | A deliberate cross-layer import fixture fails CI (A0-4) |
| T0.4 | Vitest workspace, fast-check, coverage thresholds (kernel ≥ 90% lines), Playwright skeleton | T0.1 | S | ADR-026 | Sample unit, property and e2e tests run |
| T0.5 | CI: `ci.yml` (install, build, lint, depcruise, unit+property short, determinism short, bench smoke), `nightly.yml` (long property runs, RNG battery long, cross-process + Chrome determinism, G0 bench vs runner baseline) | T0.2–T0.4 | S | ROADMAP §4, PERF §9 | Green on PR; negative-fixture job proves rules bite |
| **PR B — kernel primitives** |||||
| T1.1 | `time`, `ids`, `result`, `errors`, `log` (ring buffer, sim-time stamped) | T0.1 | S | SIM §2.1, ARCH §8, §11 | Unit tests incl. handle generation wrap, safe-integer guards |
| T1.2 | `collections`: `DetMap` (insertion-ordered by construction), `HandleSet` (bitset + dense list), `IntQueue` | T1.1 | S | SIM §7.2 | Property: iteration order independent of deletion history where specified |
| T1.3 | `dmath` | T0.1 | M | SIM §7.3, ADR-009 | ≤ 2 ulp vs `Math.*` over 10⁶ sampled inputs per function + golden bit vectors (same bits in Node and Chrome) |
| T1.4 | `rng`: keyed + sequential + statistical battery | T1.1 | M | SIM §7.1, ADR-008 | A0-3: battery passes (§6.3) |
| **PR C — stores, hashing, ownership** |||||
| T2.1 | `store`: tables, columns, free list, grow-by-doubling, arenas, read-only views, `OwnerToken` | T1.1, T1.2 | M | ARCH §8, ADR-010/011 | Unit + property (alloc/free sequences keep invariants) |
| T2.2 | `hash`: xxHash32 + state hash over registry | T2.1 | S | SIM §7.4 | Published vectors pass; hash independent of capacity slack (only live range hashed) |
| T2.3 | Ownership audit (debug/test) | T2.1, T2.2 | S | SIM §5 r1 | Foreign write in a fixture throws `OwnershipViolation` |
| **PR D — scheduling, messages, commands** |||||
| T3.1 | Scheduler arena + 4-ary heap | T2.1 | M | SIM §3.2 | Property: pop order equals sort by `(time, order, seq)` for random schedule/cancel/reschedule mixes |
| T3.2 | Far queue + migration; recurring events | T3.1 | M | SIM §3.2 | Property: heap-only and heap+far-queue configurations pop identical sequences |
| T3.3 | Message bus + registry; command queue + NDJSON command log | T1.1 | S | ARCH §7.1, SIM §6 | Delivery order, depth-limit and replay-equality tests |
| **PR E — snapshots** |||||
| T4.1 | CSSNAP writer/reader, CRC32, codec, header, migrations, schema manifest | T2.1, T3.2, T3.3 | M | SIM §8, ADR-023 | Round-trip property; corrupted/truncated/oversized inputs rejected without crash (fuzz) |
| **PR F — contracts, data, protocol** |||||
| T5.1 | `contracts`: `DomainName`, order classes, kind registries (types + registry builders) | T1.1 | S | ARCH §5 | Compiles; no domain-specific kinds |
| T5.2 | `data`: pack manifest schema (Zod), loader, canonical-JSON pack hash, one test pack | T0.1 | S | ADR-025 | Invalid pack rejected with path-specific errors; hash stable across key order |
| T5.3 | `protocol`: Phase 0 `Command` subset, `FrameHeader`, `QueryEnvelope`, `EventLogRecord` | T5.1 | S | SIM §6, §9; ARCH §9 | Type tests; structured-clone round-trip |
| **PR G — host and toy domain** |||||
| T6.1 | `sim-host` composition, domain registry, `advanceTo`, `MicroParticipant`, housekeeping, `SimConfig` identity | T3.*, T4.1, T5.* | L | SIM §3.3, ARCH §6.10 | Scheduler/loop tests in §6.2 pass |
| T6.2 | `testkit`: toy domain (§6.1) and toy micro participant; synthetic 50k-row stores | T6.1 | M | ROADMAP A0-1 | Toy runs 1 game day headless |
| T6.3 | Save/load through host (between instants), command-log replay | T6.1, T4.1 | M | SIM §6, §8 | SD-3 on toy domain |
| T6.4 | `NodeHost` + pacing loop + telemetry | T6.1 | S | SIM §2.2 | SD-4 on toy domain |
| **PR H — headless CLI and determinism tooling** |||||
| T7.1 | `apps/headless`: `run`, `verify --determinism` (same-process, cross-process, save/load), `bench` | T6.* | M | SIM §10 | A0-1 |
| T7.2 | `tools/determinism-diff`: bisect by game time, then by store column | T7.1 | S | SIM §7.4 | Finds an injected divergence to the minute and column |
| **PR I — worker and browser shell** |||||
| T8.1 | `WorkerHost` + `worker-entry`; `apps/web` DOM clock, speed buttons (pause, 1×, 5×, 600×), achieved speed | T6.4 | M | ADR-003, A0-5 | A0-5 Playwright test |
| T8.2 | Chrome determinism: toy run in headless Chromium worker, hash compared with Node | T8.1, T7.1 | S | SD-2 | Nightly job green |
| **PR J — benchmarks and gate G0** |||||
| T9.1 | `tools/bench` harness: warm-up, iterations, median/p95, GC counts, machine fingerprint, JSON output, compare vs baseline | T6.* | M | PERF §8, §9 | Stable within ±5% across 5 runs on one machine |
| T9.2 | G0 suite (§7) + reference run on the M1 Pro + `docs/implementation/PHASE_0_REPORT.md` | T9.1 | S | PERF §12 G0 | Report filed with [M] numbers and pass/fail per gate |

```mermaid
flowchart LR
  A["PR A\nworkspace, lint,\ndepcruise, CI"] --> B["PR B\ntime, ids,\ncollections, dmath, rng"]
  B --> C["PR C\nstores, hash,\nownership"]
  C --> D["PR D\nscheduler, messages,\ncommands"]
  D --> E["PR E\nsnapshots"]
  B --> F["PR F\ncontracts, data,\nprotocol"]
  E --> G["PR G\nsim-host,\ntoy domain"]
  F --> G
  G --> H["PR H\nheadless CLI,\ndeterminism-diff"]
  G --> I["PR I\nworker + web clock"]
  H --> J["PR J\nbenchmarks, G0"]
  I --> J
```

Critical path: A → B → C → D → E → G → H → J. PR F and PR I can proceed in parallel with D/E and H.

---

## 6. Test plan

### 6.1 The toy domain (`testkit`, test-only)

Deterministic but busy enough to catch ordering bugs:

- `N` agents (default 10,000) in a SoA table: `counter u32`, `energy f64`, `pings u32`, `rngCtr u32`.
- Event `act` per agent: draws from `rand(seed, TOY_ACT, agent, rngCtr++)`; schedules its next `act`
  at `now + delay` where `delay` is exponential (via `dmath.log`), rounded to whole ms, with a 5%
  chance of delay 0 (same-time cascade); 20% chance to `send(ToyPing{to})` to a keyed-random agent.
- Subscriber updates `energy` of the recipient and occasionally schedules an event at the current
  time with a lower `order` than the sender (tests the pass rule).
- Recurring event every 15 game minutes (tests `every`), cancellations of 3% of pending events
  (tests lazy cancel), and an occasional far-future event > 1 h (tests the far queue).
- Toy micro participant: 500 particles active only in configured windows; positions integrated
  with `dmath.sin/cos` per micro step (tests grid alignment and the micro/event order at shared
  instants).
- Toy command `poke{agent}` (tests command stamping and replay).
- Invariants: `sum(pings)` equals messages delivered; every agent has exactly one pending `act`.

### 6.2 Test matrix

| Area | Tests | Tier |
| --- | --- | --- |
| Clock | `nextGrid`; day/time-of-day/day-of-week maths across epochs; safe-integer limits | unit |
| Scheduler ordering | Property: random interleavings of schedule/cancel/reschedule/every → pop sequence equals reference model sorted by `(time, order, seq)`; far queue equivalent to heap-only; same-time insertion during drain runs in next pass; past-time schedule throws | property (PR short 1k runs, nightly 100k) |
| Scheduler correctness at scale | 10⁶ events with duplicate timestamps; cancel half; drain; zero leaks in arena | unit + bench |
| Advance loop | Events processed at exact timestamps; micro step precedes events at shared grid instants; off-grid materialisation waits for grid; empty instants (target-only) change no state; `MAX_SAME_TIME_PASSES` overflow continues deterministically | unit |
| SD-9 equivalence | Toy day with micro inactive: "force grid step every 100 ms" vs "jump between events" → identical minute hashes | PR |
| SD-10 | All-inactive toy day: zero micro steps; instants ≤ 1.1 × distinct event timestamps (+ housekeeping) | PR |
| Determinism A0-1 / SD-1 | Same config twice in one process; two Node processes; paced at 1× and 5× (simulated wall clock) vs headless → identical hashes every game minute | PR (2 game hours), nightly (3 game days) |
| Save/load SD-3 / A0-1 | Save at random instants (property) and at fixed checkpoints, load into a fresh host, continue → hash equal to uninterrupted run at every later minute; with and without pending commands, far-queue events, recurring events, mid-cascade boundaries | PR + nightly |
| Snapshot robustness | Round-trip for every column type; truncated, bit-flipped, wrong-version and oversized-length files rejected with `SnapshotError`, no throw, no huge allocation; schema manifest golden | PR (fuzz 1k), nightly (fuzz 100k) |
| Commands | Live run with commands vs replay from command log → identical hashes; `setSpeed`/pause do not change hashes | PR |
| Ownership | Foreign write detected; owner write allowed; read-only view has no mutators (type test) | PR |
| Throttling SD-4 | Slice budget 25% → achieved speed lower, hashes identical | PR |
| RNG battery A0-3 | §6.3 | PR short, nightly long |
| dmath | Accuracy and golden bit vectors; Node vs Chrome bit equality | PR / nightly |
| Lint and boundaries A0-4 | Negative fixtures must fail | PR |
| Browser A0-5 | Worker boots; clock advances at 1×/5×/600×; achieved-speed telemetry within ±10% of requested when not limited; pause stops game time; resume continues; no console errors | PR (smoke) |

### 6.3 RNG statistical battery (A0-3)

For `rand` and `rand53`, keyed over consecutive and random keys:

- chi-square uniformity over 1,024 bins (p in [0.001, 0.999]);
- lag-1..8 serial correlation |r| < 4.5/√n (0.0045 at n = 10⁶; see the note below);
- cross-key independence: correlation between adjacent `entity`, adjacent `stream` and adjacent
  `counter` sequences, and between sibling forks of a sequential stream, |r| < 4.5/√n;
- avalanche: flipping any input bit flips each output bit with probability 0.5 ± 0.01;
- monobit and runs tests on the bit stream.

PR tier uses 10⁶ draws per test with a fixed seed set; nightly uses 10⁸ and rotating seeds (the
seed is printed on failure). Thresholds are chosen so a correct generator fails < 1 in 1,000 runs;
a failure is re-run once with the same seed before it is reported, so flakiness is visible.

*Correction (PR B):* the original bound |r| < 0.002 at n = 10⁶ is only 2 standard deviations
(σ ≈ 1/√n = 0.001), so a correct generator would fail it about 5% of the time per lag, which
contradicts the < 1-in-1,000 requirement above. The battery uses 4.5/√n, as do the monobit and
runs z-scores (|z| < 4.5). The avalanche bound ±0.01 is kept, with ≥ 10⁵ trials per bit pair
(about 6σ). Each test also checks that an obviously broken generator fails it.

---

## 7. Benchmarks and the M1 Pro reference (PERFORMANCE §8, §9, §12 G0)

### 7.1 G0 suite

| Bench | What | Gate [T] | Spec |
| --- | --- | --- | --- |
| `sched-1e6` | Schedule 10⁶ events (random times over 1 game day, 10% duplicates), drain all | ≤ 1.5 s | A0-2, SD-6 |
| `advance-sparse` | `advanceTo` over 10⁶ sparse no-op events, micro inactive | per-instant overhead ≤ 2 µs | G0 |
| `advance-equivalence-cost` | Same with forced 100 ms grid, to show the cost the next-event loop avoids | reported only | SIM §3.4 |
| `snapshot-50k` | Save and load synthetic stores sized like 50k citizens (≈ 25–30 MB raw: 50k rows × 40 f64/u32 columns + arenas) | save ≤ 1.5 s, load ≤ 3 s; size reported (synthetic data does not compress like real data, so no size gate) | G0, SD-7 (partial) |
| `hash-50k` | Global state hash of the same stores | reported; informs minute-hash budget | SIM §7.4 |
| `rng-throughput` | `rand` and `rand53` per second | reported | — |
| `toy-day` | 10k toy agents, 1 game day headless | reported (no gate in Phase 0) | A0-1 |

### 7.2 Method

- Node 24 LTS pinned; run with `--expose-gc`; GC before each sample; 3 warm-up + 10 measured
  iterations; report min, median, p95, GC count and heap delta.
- Every result file records: commit SHA, Node version, OS, CPU model, core count, power source
  (macOS `pmset`), and a `machineId` label.
- Results are JSON in `bench-results/<machineId>/<date>-<sha>.json`. `bench-results/local/` stays
  git-ignored.
- **Reference results** (`reference-m1pro`) are produced on the M1 Pro 16 GB, on mains power, with
  other apps closed, by one command: `pnpm bench:reference`. They decide gate pass/fail and replace
  [E] values with [M] values in `PERFORMANCE_STRATEGY.md` (PERF §12). The owner runs it at the
  end of PR J (Q1, §10); the procedure is in §7.3.
- **CI** cannot run on an M1 Pro. CI benchmarks compare against a baseline recorded on the same
  runner type (PERF §9 "relative gates"): PR tier runs a smoke subset with no gate; nightly runs the
  full G0 suite with a +10% regression gate against the runner baseline.

### 7.3 Reference run procedure (owner, M1 Pro, end of PR J)

1. In a fresh clone checked out at the PR J head commit, on mains power with other apps closed:
   `pnpm install --frozen-lockfile && pnpm bench:reference`.
2. The command builds, runs the full G0 suite (§7.1) and writes exactly **one file**:
   `bench-results/reference-m1pro/<YYYY-MM-DD>-<short-sha>.json`. It also prints a one-screen
   summary with PASS/FAIL per gate. It refuses to run with uncommitted changes or on battery power,
   so every result is tied to a commit.
3. **What to hand back:** that one JSON file, either attached to a comment on PR J or committed on
   the PR J branch. Nothing else from the Mac is needed. The file contains only the machine
   fingerprint (§7.2), commit SHA and timings; no paths, user names or environment variables.
4. The implementer then records the numbers in `PHASE_0_REPORT.md` and updates the [E] values
   the run makes measurable. The clone can be deleted afterwards.

---

## 8. Acceptance criteria for Phase 0

Phase 0 is done when all of the following hold on `v3-development`:

| ID | Criterion | Source | Evidence |
| --- | --- | --- | --- |
| A0-1 | `cityscape verify --determinism` passes for the toy domain (10k agents) across 2 processes and save/load mid-run | ROADMAP | CI log |
| A0-2 | Scheduler: 10⁶ events drain ≤ 1.5 s on the M1 Pro; ordering property tests pass | ROADMAP, SD-6 | Reference JSON + CI |
| A0-3 | Keyed RNG passes the §6.3 battery in CI | ROADMAP | CI log |
| A0-4 | Dependency rules and lint bans enforced; deliberate violations fail CI | ROADMAP | CI negative job |
| A0-5 | Worker host runs at 1×/5×/600× with correct achieved-speed telemetry; pause/resume works | ROADMAP | Playwright test |
| P0-6 | SD-1, SD-3, SD-4, SD-9, SD-10 pass on the toy domain | SIM §12 | CI |
| P0-7 | Snapshot reader rejects malformed input without crashing (fuzz) | ARCH §11, SIM §8 | CI |
| P0-8 | Per-instant loop overhead ≤ 2 µs and `snapshot-50k` save ≤ 1.5 s / load ≤ 3 s on the M1 Pro | PERF §12 G0 | Reference JSON |
| P0-9 | Node and headless Chrome produce identical toy hashes (3 game days) | SD-2 | Nightly |
| P0-10 | No package imports `assets/`, V2 code or a not-yet-allowed layer; `assets/` and `docs/v2-audit/` unchanged | Owner constraints | depcruise + `git diff --stat` |
| P0-11 | `PHASE_0_REPORT.md` filed: measured numbers, gate results, any fallback taken, spec updates made | PERF §12, ROADMAP §5 | PR |

A gate failure does not silently pass: the report states the measurement and the fallback from
PERF §12 (e.g. calendar queue instead of heap; column codec tuning).

---

## 9. Deviations and clarifications (approved 2026-12-13)

Each is small, but each changes or sharpens what the specification says. If approved, the spec
documents are updated in the same PR as the code (ROADMAP §5).

| ID | Topic | Specification says | Plan proposes | Why |
| --- | --- | --- | --- | --- |
| D1 | Command timing | SIM §6: commands are stamped with the current `now` and "applied at the next instant ≥ that time". | Stamp `applyAt = now + 1 ms` (strictly after the last processed instant) and log `applyAt`. | With `≥ now`, a live run applies the command *after* the events already drained at `now`, but a replay that has the command queued from the start would apply it *before* them. Same log, different result. `now + 1` makes live and replay identical. |
| D2 | Scheduler interface | SIM §3.2 lists `drainUntil(t, …)`; the §3.3 pseudocode calls `peekTime()` and `drainAt(t, …)`. | Interface is `peekTime` + `drainAt` (+ `cancelRecurring`); `drainUntil` removed. | Align the interface with the advance-loop contract. |
| D3 | Micro hook | SIM §3.3 pseudocode calls `mobility.microStep` directly. | Host calls registered `MicroParticipant`s; `mobility` registers in Phase 3. | Phase 0 has no mobility; keeps `sim-host` free of a hard mobility dependency and lets the toy domain test grid logic. Same order and semantics. |
| D4 | When the minute hash is taken | SIM §7.4: "a recurring housekeeping DES event". | The event only sets a flag; the hash is computed after step 5 of that instant. | Same-time events scheduled during the instant would otherwise run after the hash. |
| D5 | Toy domain package | Not in ARCH §5. | New `packages/testkit` (test fixtures only); importable only from tests, `apps/headless` (`verify`, `bench`) and `tools`; enforced by depcruise. | ROADMAP A0-1 needs a toy domain; it must not look like a real domain. |
| D6 | `apps/web` in Phase 0 | ROADMAP: "boots a worker and shows the clock". | DOM text only: clock, speed buttons, achieved speed. No `presentation`, `ui` package, Three.js or canvas. | Honours "no rendering in Phase 0". |
| D7 | Ownership enforcement | SIM §5: "debug builds wrap stores with write guards". | Compile-time owner tokens + read-only views, and a sampled before/after column audit in debug/test builds. | Typed-array writes cannot be intercepted cheaply; the audit is the practical guard. |
| D8 | Hash function | SIM §7.4: "FNV-1a/xxHash32". | xxHash32 only. | Faster on bytes; one algorithm keeps golden hashes simple. |

### 9.1 Clarifications made while implementing PR C (for review)

None of these changes an approved decision. Each one fills in something §4 left open.

| ID | Topic | Plan said | Implemented | Why |
| --- | --- | --- | --- | --- |
| C1 | `Table` vs `ReadonlyTable` | `Table` lists the members of both | `Table` is not a subtype of `ReadonlyTable`: its `col` returns the raw array | Passing the owner object where a view is expected becomes a compile error (stronger D7) |
| C2 | `StateHash.perDomain` | `ReadonlyMap` | `ReadonlyDetMap` (read-only face of `DetMap`) | Kernel code may not build on raw `Map` (lint, SIM §7.2); iteration is in registry order |
| C3 | What a store hash covers | "column hash" | Data columns plus structural columns (`$meta`, generations, live flags, free list; arena block lengths), used range only, freed rows zeroed | Two states hash equal only if future `alloc`/`push` would behave the same too, and capacity slack never counts (T2.2) |
| C4 | Registry lifecycle | Fixed order | `open` → `seal()`; hashing and the audit need a sealed registry; domain ties broken by name | A fixed order must not change after the first hash |
| C5 | Capacity limits | "grow by doubling" | `maxRows` option on tables (default 2^24 − 1, every usable index), `maxLength` on arenas (default 2^28); exceeding throws `KernelError('overflow')` | Defined behaviour at the limits (brief §4) |

---

### 9.2 Clarifications made while implementing PR D (for review)

None of these changes D1, D2 or an ADR. Each one fills in behaviour that §4.4 and §4.5 left open.
The contracts are in `packages/kernel/README.md`.

| ID | Topic | Plan said | Implemented | Why |
| --- | --- | --- | --- | --- |
| E1 | `cancel` result | `void` | `boolean`: false for stale, consumed or already-cancelled handles; malformed handle → `KernelError('range')`; an occurrence of a series → `KernelError('state')` | Cancelling an event that already fired is a normal race for domains (e.g. a citizen's `pendingEvent`) |
| E2 | `ScheduledEvent` | 6 fields | Adds `handle` (consumed) and `recurring`; one object is reused per dispatch | Lets a recurring handler stop its own series; no allocation per event |
| E3 | First occurrence of `every` | Not specified | Smallest `phase + k·period` strictly after `now` | Avoids a same-instant surprise when a series is created during a drain |
| E4 | `MessageBus` typing and lifecycle | `register`/`subscribe`/`send`/`flush` | Generic over a payload map (`contracts` supplies it in PR F); `source` = the kind's owner; explicit `seal()`; payloads validated as plain objects of finite numbers, copied and frozen | Closed registry; ARCH §7.1 "plain numbers / handles only" |
| E5 | `CommandQueue.submit` errors | Returns `StampedCommand` | Same signature; invalid commands throw `KernelError('range')`; `validate()` returns a `Result` first; `enqueue()` added for replay | Keeps the plan's interface and gives the host a non-throwing check |
| E6 | `takeDue(t)` | "commands due" | Exactly `applyAt === t`; an overdue command throws `KernelError('state')` | A skipped instant would break live/replay equality (D1) |
| E7 | Hash contributors (§4.6 extras) | "scheduler state, message seq, command cursor" | Scheduler: pending events and series by slot + `seq`; bus: `seq` + every pending message's seq, time, depth, kind, source and payload; queue: the command cursor (commands applied) | Replay preloads future commands, so queued ones must not be hashed |
| E8 | File layout | `messages/registry.ts` | Registry folded into `messages/bus.ts`; `commands/command.ts` holds validation and canonical JSON | Small modules; no behaviour difference |

### 9.3 Clarifications made while implementing PR E (for review)

None of these changes D1–D8, an ADR or a PR A–D contract. Each fills in something §4.6 and
SIMULATION §8.1 left open. The contract is in `packages/kernel/README.md` ("Snapshots").

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| F1 | Container layout | SIM §8.1 field list | Fixed 20-byte header (magic, version, flags, header length, chunk count, header CRC) + canonical-JSON header; 20-byte chunk descriptors; chunk CRC covers descriptor *and* bytes; ids strictly ascending; no trailing bytes | Every byte under a CRC (any 1-bit change detected); one byte form per state |
| F2 | Chunk set | stores, `sched`, `msgq`, optional `cmdlog` | Adds `manifest` (store names, kinds, versions, columns) and `cmdq` (queue counters + commands stamped but not yet applied); store ids `(domainId + 1) << 16 \| storeId`, kernel ids 1–5 | Without `cmdq` a save between a command's receipt and its `applyAt` (D1) would lose it; the manifest lets restore match stores by name and detect unversioned column changes |
| F3 | Codec | "codec: none\|deflate", `finish(codec)` | Per chunk; deflate kept only when smaller; CRC over stored bytes; declared raw length bounds decompression | Deflate bytes differ between hosts, so only decoded bytes and hashes are canonical |
| F4 | Header values | SimConfig, data-pack ids + hashes, world hash, … | `config` is a JSON value (SimConfig arrives in PR G); `dataPacks: { id, hash: u32 }` (xxHash32, D8; confirmed in PR F, §9.4 G6); `stateHash` is re-checked after restore (`hash-mismatch`) | Kernel cannot depend on `data`/`sim-host`; the hash check catches anything CRCs cannot |
| F5 | Restore mechanics | `SnapshotReader.chunk` only | All-or-nothing: `exportState`/`prepareRestore` on scheduler, bus and queue, `prepareRestore` on stores (`StoreSegments`), validated first and installed together; free lists, heap array, far buckets and horizon restored exactly; `DesScheduler.farBucket` getter | Future handles and slot recycling must match the uninterrupted run, not just the pending set |
| F6 | Errors | `SnapshotError` | Codes `bad-magic`, `unsupported-version`, `truncated`, `corrupt`, `malformed`, `too-large`, `incompatible`, `hash-mismatch`, `internal`; read/restore never throw; capture throws `KernelError` for programming errors | Untrusted input vs. caller mistakes (ARCH §11) |
| F7 | Compatibility | "current and previous version via per-chunk migrations" | Exact store set and kinds; same version ⇒ identical columns; older ⇒ registered `SnapshotMigrations` chain; newer, missing step, unknown chunk (unless listed in `otherChunks`) or different far-queue bucket ⇒ `incompatible` | Refuse clearly rather than load something half-converted |
| F8 | Golden schema manifest | "fails on any unversioned column change" | Golden snapshot file + manifest JSON in `packages/kernel/test/fixtures/` (kernel test scenario; no real domains yet); byte-exact capture test; regenerate only with a version bump | Pins the whole byte layout, not only column lists |
| F9 | Limits | "before any allocation sized from the file" | Header ≤ 1 MiB; decoded chunk ≤ 256 MiB, total ≤ 1 GiB (both configurable); counts checked against remaining bytes before allocating | Bounded memory on hostile files; 50k-citizen saves are ~25–30 MB |
| F10 | File layout | `format, writer, reader, crc32, codec, migrate` | Also `bytes.ts` (LE reader/writer, strict UTF-8: no `TextEncoder` in the kernel's ES2023 lib), `json.ts` (canonical JSON), `state.ts` (kernel chunks) | Small modules; no behaviour difference |
| F11 | `-0` in commands | — | Capture refuses a queued command, or a command in the `cmdlog` chunk, containing `-0` (no exact JSON form) | **Pre-existing PR D gap, not changed here:** `checkCommand` accepts `-0` but canonical JSON writes `0`, so a live run and its log replay could differ. Proposed follow-up: reject or normalise `-0` in `checkCommand` (needs your decision) |

What PR E leaves to PR G (T6.3): taking the snapshot at step 5 of the advance loop, the SimConfig
and data-pack values in the header, the hash contributor list (including the clock), domain
`extraChunks`, autosave, and replaying the command log after a load.

---

### 9.4 Clarifications made while implementing PR F (for review)

None of these changes D1–D8, an ADR or a PR A–E contract; the kernel is unchanged. Each fills in
something T5.1–T5.3 left open. The contracts are in the READMEs of `packages/contracts`,
`packages/data` and `packages/protocol`.

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| G1 | Domain table | "`DomainName`, order classes" | `DOMAIN_ORDER` = SIMULATION §3.3 order (environment 0 … mobility 60, gaps of 10); `DomainName` is its key union; orders 0–999 for domains, ≥ 1000 host (D4); two domains may not share an order; `defineDomains` builds other tables (toy domain, D5) with the same rules | A total same-time order; room to insert domains without renumbering |
| G2 | Kind registries | "kind registries (types + registry builders)" | Four spaces: `event` (explicit u16 ids), `stream` (explicit u32 ids), `message` (names + payload-map type), `command` (names). Names unique per space across the run, ids unique per space; atomic `add` that re-validates every entry (names, id ranges, duplicate names/ids within the set and against the registry), `seal()`, sorted listings | Ids live in snapshots and RNG keys, so they must not depend on registration order; §4.3 "two domains cannot collide" |
| G3 | Wiring | — | `contracts` does not call the kernel's `MessageBus`/`CommandQueue`; the host (PR G) passes `commandNames()` and registers message kinds | Keeps contracts a vocabulary; no kernel change |
| G4 | Pack document | ADR-025 "versioned JSON data packs" | One JSON document `{ manifest, sections }`; strict manifest `{ format: 1, id, version (MAJOR.MINOR.PATCH), title, description? }`; sections validated by schemas owned by consumers; unknown keys rejected everywhere | One file = one hash; no silent ignoring |
| G5 | JSON reading | — | Own strict reader: duplicate keys, `"__proto__"` keys, depth > 64 and text > 16 Mi are errors with paths; `-0` read as `0` | `JSON.parse` keeps the last duplicate silently, and Zod drops `__proto__`, so the hashed and the used value could differ |
| G6 | Pack hash (PR E F4) | "`dataPacks[].hash` u32, xxHash32, to be confirmed by PR F" | **Confirmed, no change:** xxHash32 (seed 0, D8) of the UTF-8 canonical JSON (kernel `canonicalJson`) of the whole *validated* document (Zod output after defaults/transforms, which must be exact JSON) → u32 = `DataPackRef.hash`, so it identifies the values the simulation uses. Version is inside the hashed document; SimConfig (PR G) carries ids and versions (ARCH §11). Golden value pinned in tests | Fits the existing header without a kernel or format change. Limits: 32 bits, an identity check against drift, not a security digest |
| G7 | Load errors | "path-specific errors" | `DataIssue { path, code, message }` with codes `syntax`, `duplicate-key`, `reserved-key`, `too-deep`, `too-large`, `schema`, `mismatch`; sorted by path; never thrown | Deterministic, testable reports |
| G8 | File layout | `data/src/schemas/pack.ts` | Manifest schema in `manifest.ts`; `json.ts` (reader) and `issues.ts` added; `protocol/src/common.ts` holds shared rules | Small modules; no behaviour difference |
| G9 | Command subset | SIM §6 union | Phase 0: `setSpeed` (presets 1, 5, 30, 120, 600 only), `pause`, `resume` (time control), `save`/`load` (session), plus generic domain commands from the closed registry; host kinds reserved; the protocol boundary refuses `-0` in domain commands. `setAttention`, `setWeather`, `triggerEvent`, `closeRoad`, `declareHoliday`, `governor` come with their systems | Phase 0 needs only what `apps/web` and save/load use (A0-5, T6.3); refusing `-0` at the boundary avoids the F11 live/replay gap for client input without touching the kernel (F11 itself stays open) |
| G10 | Frame header bytes | `{ schema: u16; seq: u32; now: SimTime; speed: f32; attentionVersion: u32 }` | 24 bytes LE: schema u16, reserved u16 (0), seq u32, **now f64**, speed f32, attentionVersion u32 | A u32 of ms overflows after 49.7 game days; f64 holds every SimTime exactly |
| G11 | Query envelope | "inspection queries" | `{ v, id: u32, kind: dotted, args: JSON object }` → `{ v, id, ok: true, result } \| { v, id, ok: false, error: { code, message } }`; read-only, not logged | Request/response matching over `postMessage` |
| G12 | Event-log record | SIM §9 shape | Same shape; limits: dotted `kind` ≤ 64, `subject` u32, `seq` safe integer, `data` ≤ 16 flat fields, strings ≤ 256 | "small, flat" made checkable |
| G13 | Versioning | "versioned schema" | `PROTOCOL_VERSION` = 1 for commands, queries and log records (queries carry `v`; log streams state it in their header); `FRAME_SCHEMA` = 1 in every frame header; `PACK_FORMAT` = 1 in every manifest | One explicit number per format; readers refuse unknown versions |

What PR F leaves open: whether `save`/`load` are written to the command log (PR G, T6.3); the
`governor` command shape (with the fidelity governor); F11 for kernel `checkCommand`.

### 9.5 Clarifications made while implementing PR G (for review)

None of these changes D1–D8, an ADR or a PR A–F contract; the kernel, `contracts`, `data` and
`protocol` are unchanged. Each fills in something T6.1–T6.4 left open. The contracts are in the
READMEs of `packages/sim-host` and `packages/testkit`.

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| H1 | Host API | §4.7 `SimHost` + `createSimHost(config, domains, { snapshot?, commandLog?, audit? }): Promise<SimHost>` | `Simulation` class: `createSimulation(config, modules, opts)` (fresh run; `opts.replay` queues a command log) and `restoreSimulation(bytes, config, modules, opts): Promise<Result<Simulation, SnapshotError>>` (fresh modules, no `init`). Same members as `SimHost` (`clock`, `advanceTo`, `submit`, `stateHash`, `save`, `telemetry`) plus `checkInvariants`, `commandLog`. Pacing lives in `Pacer`/`PacedHost`/`NodeHost`, not in `Simulation` | A bad save file is a `Result`, not a throw (ARCH §11); building fresh vs restoring are different paths (no `init` on restore) |
| H2 | File layout | §3 `composition.ts advance.ts housekeeping.ts save-load.ts telemetry.ts inspection.ts worker-host.ts worker-entry.ts` | `config.ts domain.ts micro.ts simulation.ts pacing.ts host.ts node-host.ts`; composition, the advance loop, housekeeping, save/load and telemetry share private state and are one class in `simulation.ts`. `worker-host.ts`, `worker-entry.ts` and inspection queries come with the browser host (PR I, T8.1) | Splitting them would expose the loop's private state across modules; no behaviour difference |
| H3 | Housekeeping (D4) | "kernel-owned DES event every game minute (order 1000)" | Host-owned recurring event, kind `0xffff` (reserved; domains may not register it), order `HOUSEKEEPING_ORDER` = 1000, first at 00:01. Its handler only sets a flag; the minute hash and invariant sampling run when the instant is complete, i.e. after a `MAX_SAME_TIME_PASSES` continuation too | Matches D4; the hash always covers the whole instant |
| H4 | Clock hash contributor (PR E open item) | "hash contributor list (including the clock)" | Contributors: `scheduler`, `bus`, `commands`, `clock` = xxHash32 of `now` (f64 LE) only, then one per extra chunk. `microSteps` is in the snapshot header for telemetry but not hashed | `microSteps` counts work, not state; SD-9 requires forced-grid and event-jump runs to hash equal |
| H5 | Same-time overflow | SIM §3.3 `MAX_SAME_TIME_PASSES` | After 8 passes at `t` the loop returns to the top at the same `t` (no time passes; the micro step does not repeat); `advanceTo` always completes such an instant even if the budget is used up; > 100,000 passes at one `t` → `KernelError('overflow')`; each overflow is counted in telemetry and logged (`host.sameTimeOverflow`) | Deterministic continuation, bounded runaway, and the budget never splits an instant |
| H6 | Micro activity | D3 `active()` | `active()` must depend only on state; activation and deactivation happen in events (the toy opens a window by event, particles materialise at the next grid instant in `resolveBoundaries`). Option `forceGrid` makes every grid point an instant without stepping inactive participants (SD-9 test only) | Off-grid materialisation waits for the grid; SD-9 is testable |
| H7 | `save`/`load` and the command log (PR F open item) | — | **Neither is written to the command log.** `save` changes no state. The log runs from the start of the run: `PacedHost` saves with `includeLog`, and a load continues the log stored in the snapshot, extended by later commands. Replay = a fresh run from the same `SimConfig` with `replay: log` (all domain commands since the start, including those submitted before any load). Queued commands are in both the `cmdq` chunk and the log, so they are not applied twice | A load is not a game event; a replay from the seed needs only the config and one continuous log. Tested: save → load → more commands, then replay of the full log from the seed equals the live run |
| H8 | Snapshot details | PR E leaves header values and `extraChunks` to PR G | Header: canonical `SimConfig` JSON, `packRefs(config)`, `worldHash` 0 (Phase 0 has no world), seed, state hash, `now`, `microSteps`. Extra chunks: id `storeChunkId(domainIndex, 0xff00 + i)` (store ids from `0xff00` reserved), restored all-or-nothing after kernel chunks. Restore refuses with `incompatible` (other config text or packs, a world, missing or other-version extra chunk), `malformed` (extra chunk rejects its bytes), `hash-mismatch` (recomputed state hash ≠ header). Autosave is not in Phase 0 | Same config ⇒ same composition; every failure is a `SnapshotError` |
| H9 | Lint for sim-host | "wall time only in host adapters" | New ESLint block `cityscape/sim-host-core` applies the deterministic-package rules to `packages/sim-host/src/**` except `node-host.ts`, `worker-host.ts`, `worker-entry.ts`. `PacedHost` reads time only through an injected `WallClock` | Makes the rule checkable; adapters stay the only wall-clock users |
| H10 | Pacing parameters | SIM §2.2 | `maxBacklog` = speed × 250 wall ms; `target = floor(now + min(owed, maxBacklog))`; pause sets `owed = 0` (no catch-up); achieved speed = game ms / wall ms over the last 1000 wall ms; `PacedHost` slice budget 6 wall ms; `NodeHost` runs a slice every 8 ms; speeds are the protocol presets (default 5×) | A quarter second of backlog keeps catch-up bursts short; whole-ms targets keep `SimTime` integral |
| H11 | `SimConfig` | "SimConfig identity, seed and data-pack identity" | `{ format: 1, seed u32, sizePreset, fidelity: canonical \| attention, startDayOfWeek, dataPacks: [{id, version, hash}] (sorted, unique), features, domains: { name: JSON } }`; validated with JSON paths, frozen; identity = xxHash32 of its canonical JSON. Loaded packs passed to the host must match the pins exactly | One value names a run; replay and load check it |
| H12 | Debug options | ARCH §11 | `audit` (D7) default `'off'`, tests use `'always'` or sampling; `invariants` default `'off'`, or `{ everyMinutes, onViolation: 'throw' \| 'count' }` on housekeeping instants (`InvariantError` lists violations) | Release runs pay nothing; tests catch violations at the instant they happen |
| H13 | Toy domain details | §6.1 | Extra columns `pending` (id of the agent's pending `act`) and `self` (handle); a `stats` table; extra chunk `stats` (messages delivered) to exercise `extraChunks`; far events 0.5% at 1–3 h; `nudge` (order 40 < `act` 50) for every eighth sender; default windows 06:00:00.050–06:15 (off-grid open) and 18:00–18:10; invariants also check scheduled − fired − cancelled = N | Makes every §6.1 behaviour observable and checkable |
| H14 | Test scope in PR G | §6.2 | Same-process determinism, paced (simulated wall clock) vs headless, SD-3, SD-4, SD-5, SD-9, SD-10 and the toy day run in `packages/testkit/test` (sim-host tests may not import testkit). Two Node processes and the nightly 3-day runs need the headless CLI (PR H, T7.1). `instants` telemetry counts pacing targets, so it is not compared across pacing settings; events and micro steps are | Keeps PR G to T6.1–T6.4 |
| H15 | Commands during save/load (PR #9 review) | — | While `PacedHost` is saving or loading, domain commands, `save` and `load` are refused with `HostError` `busy`: nothing is stamped, queued or logged. `setSpeed`/`pause`/`resume` stay available (they act on the pacer, which a load keeps). Clients resend after the load completes | A command accepted during a load would be queued on the simulation the load replaces and silently lost; refusing is explicit and keeps one continuous log |

### 9.6 Clarifications made while implementing PR H (for review)

No kernel change; no change to D1–D8, an ADR, the dependency rules or a PR A–G contract. `sim-host`
gains two read-only additions that the headless CLI and the diff tool share. The contracts are in
the READMEs of `apps/headless`, `tools/determinism-diff` and `packages/sim-host`.

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| I1 | Commands | §3 `cli.ts cmd-run.ts cmd-verify.ts cmd-bench.ts`; T7.1 `run`, `verify --determinism`, `bench` | Those three plus **`probe`** (`cmd-probe.ts`): re-run a spec, print hash detail at given game ms. Also `spec.ts` (run options), `record.ts`, `children.ts`, `fault.ts`, `main.ts` (Node entry). `replay`, `scenario`, `inspect` (SIM §10) are not in Phase 0 | T7.2 bisects *by game time*, which needs hashes at times between minute checkpoints; a CLI command is the one contract that works across builds and machines |
| I2 | Run records | — | NDJSON format in `sim-host/src/run-record.ts`: header (config, `configId`, `until`, detail level, `reproduce` args, producer), one checkpoint per game minute (global + per-domain; contributors + per-store + per-segment hashes at `--detail stores/columns` every `--detail-every` minutes), end line; strict parser | The diff tool reads what any host writes; in sim-host because apps may not import tools and the format belongs with the hashes |
| I3 | `Simulation.hashDetail()` | SIM §7.4 per-column hashes | Read-only breakdown: domains, host contributors, stores (summary hash), segments (data columns, then `$` structure), via the kernel's `hashStoreSegments`; callable from `onMinute` | "Bisect … then by store column" needs column hashes; same algorithm as the state hash, no kernel change |
| I4 | Kernel values for apps | ARCH §5.1: apps import only sim-host (and testkit for headless) | `sim-host` re-exports `simTime`, `SimTime`, `MINUTE`, `HOUR`, `DAY`, `CommandLog`, `commandLogFromNdjson` | Keeps the layer rule instead of widening it |
| I5 | Cross-process check | "two processes" | `verify` spawns `--processes` (default 2) concurrent `node dist/src/main.js run … --record` children; compares every minute with in-process run A and so with each other; timeout + kill on exit; temp records deleted on pass, kept on fail | Real processes, real files, no shared state |
| I6 | Save/load check | SD-3 "save at T" | Save 12.345 s into `--save-at` minute (default half way), between arbitrary instants; restore with `includeLog` into freshly built modules; compare minutes before and after with run A. CI: 2 h, save in minute 60; nightly: 72 h, save at day 2 12:00:12.345 | Mid-minute is the harder case; nightly matches SD-3's day-2 checkpoint |
| I7 | Fault injection | T7.2 "finds an injected divergence" | `--inject t:store.column[@row]` (debug): +1 to one cell at the owning domain's first event at or after `t`, inside its own dispatch (ownership holds); config unchanged; a restored run does not repeat a fault that fired before the save | A divergence with known time, domain, store and column to test `verify` and the diff tool end to end |
| I8 | Output and timing | — | `run` stdout is deterministic JSON (byte-identical for the same spec); wall-clock timing on stderr only. `bench` JSON separates `deterministic` (checked equal across iterations; exit 1 if not) from `timing` and `machine`. Exit codes 0 / 1 (check failed or simulation error) / 2 (usage) | Timing can never be mistaken for state; scripts can rely on exit codes |
| I9 | `bench` scope | T7.1 `bench`; T9.1 harness in PR J | Suite registry (`toy-smoke`, `toy-hour`, `toy-meso-hour`, `toy-day`), warm-up, iterations, median/min/max, game-ms per wall-ms; no GC counts, fingerprint, baselines or gates | PR J adds suites and `tools/bench` behind the same command |
| I10 | Diff verdicts | T7.2 "bisect by game time, then by store column" | identical (only when both records are complete, end at their requested `until`, hold every game-minute checkpoint up to it and cover the same times; otherwise equal-where-compared is `insufficient`, exit 3) / not comparable / divergent at column, store, domain or host level / insufficient; never names a level the record lacks; detail from a later checkpoint is labelled as such; bisection outcomes `found`, `not-reproduced`, `bad-probe` (probe disagrees with its record) | Honest diagnosis when records come from other machines or builds |
| I11 | CI | T0.5 "determinism steps added by PR H" | PR tier: `verify --determinism --hours 2` (10k agents) after the guard rails. Nightly: `verify --determinism --hours 72 --save-at 2160` | A0-1 and SD-2 (Node part) run where the plan puts them |

### 9.7 Clarifications made while implementing PR I (for review)

No kernel change; no change to D1–D8, an ADR, a lint or dependency rule, or a PR A–H contract.
`protocol` gains the worker channel envelopes; `sim-host` gains the worker host, the worker entry
and the main-thread client. The contracts are in the READMEs of `packages/protocol`,
`packages/sim-host`, `apps/web` and `tools/chrome-determinism`.

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| J1 | Worker channel | ARCH §9 lists commands, frames, queries; no envelope | `protocol/src/channel.ts`: every message has `v` and `t`. Main → worker: `command {id, command}`, `query {request}`, `shutdown`. Worker → main: `ready {configId, commandKinds, queryKinds, speed, paused}` (once, first), `frame {frame: ArrayBuffer}` (transferred, starts with the 24-byte header), `command-result {id, ok, outcome \| error}`, `query-result {response}`, `error {fatal, message}`, `closed` (last). `validateToWorker` / `validateFromWorker` (the latter also reads the frame header); payloads keep their own validators | `postMessage` needs a discriminated wrapper; one validated shape per direction keeps the boundary checkable. A request whose envelope is readable but whose payload is not (e.g. `-0`) still gets its one answer, so no client promise hangs |
| J2 | `WorkerHost` | T8.1 "WorkerHost + worker-entry" | `PacedHost` in a slice loop (`sliceMs` 8, budget 6 ms) on host timers; a frame after each slice whose time or speed changed (`speed` = achieved game ms per wall ms, 0 paused), and at once after time control or a load. A throw while building or advancing is fatal: `error {fatal: true}`, loop stopped, commands refused with `stopped`, queries still answered. Wall clock and timers are injectable for tests | Same pacing code as Node (SD-4), testable without a browser; a failed worker stays inspectable |
| J3 | What `apps/web` runs | A0-5 "worker boots; clock advances" | A **shell domain** (`apps/web/src/shell-domain.ts`) that owns and schedules nothing: the clock, housekeeping and minute hashes run | A simulation needs ≥ 1 domain module, the toy domain is test-only (D5, `not-to-testkit-from-runtime`) and real domains start in Phase 1. Replaced, not grown, in Phase 1 |
| J4 | Main-thread client | — | `sim-host/src/worker-client.ts` `WorkerClient`: `ready`, `command`, `query`, `shutdown`, `terminate`, `onFrame`, `onError`; validates every message; frame `seq` gaps reported. sim-host re-exports `FRAME_HEADER_BYTES`, `SPEED_PRESETS`, `FrameHeader`, `QueryResponse`, `SpeedPreset` | Apps import only sim-host (ARCH §5.1), as in I4. It runs on the page thread, holds no simulation state, uses `DetMap` and no timers, so it stays under the sim-host core lint rules (no new exemption) |
| J5 | Inspection queries | H2: "inspection queries come with the browser host" | Read-only `host.config`, `host.telemetry`, `host.stateHash`, `host.hashDetail {level}`, `host.minuteHashes {from}` (ring of the last `minuteHistory` minute checkpoints, default one game day; cleared by a load). Domain inspection queries (`facility.info`, …) come with their domains | What the shell, the Chrome check and diagnosis need; never stamped, logged or hashed |
| J6 | Harness mode | T8.2 "toy run in headless Chromium worker" | `WorkerHostOptions.runUntil`: simulate unpaced (slice budget, no pacing) to exactly that game time, then pause there | The comparison needs the whole run quickly; same host, same message path as the shell |
| J7 | Chrome determinism | T8.2 "hash compared with Node", nightly | `tools/chrome-determinism` (tools may use testkit): a Vite-built page + toy worker; a Playwright project `chrome-determinism` runs `cityscape run --record`, runs the same spec in Chromium, writes the browser's minute checkpoints as a run record and requires `determinism-diff` exit 0 (every minute, both complete). On a mismatch it keeps both records, prints the diff report, compares the final domain / store / column hashes with `cityscape probe` and prints the reproduce commands. A self-test makes the browser run diverge on purpose and checks the report. PR tier: 10 000 agents, 2 game hours; nightly: 3 game days (P0-9) | Compares every minute, not one final hash; reuses the PR H diagnosis instead of a second comparer |
| J8 | Build | D-24 "Vite app" | Vite 8.4.2 (already in the lockfile via Vitest) in `apps/web` and `tools/chrome-determinism`; packages resolve through the `source` export condition. `pnpm build` = `tsc -b` then both bundles; tsc writes `dist/tsc`, Vite writes `dist/app` | Type checking stays on TS 7 project references; the bundles are what Playwright serves |
| J9 | A0-5 test | §6.2 "achieved speed within ±10% when not limited" | `apps/web/e2e/app.spec.ts`: after each speed change, the achieved-speed telemetry must settle within ±10% (its window is one wall second); an independent page-side measurement of game time must be within ±20%; pause holds game time for 1 s; resume continues; no console errors or warnings. A second test checks that the simulation code is in the worker bundle and not in the page bundle | The telemetry bound is the spec's; the looser page measurement guards against a telemetry bug without flaking on CI timer jitter |
| J10 | Save slots and UI | — | The browser shell keeps `MemorySlots` and shows no save/load buttons; D6 DOM text only | IndexedDB slots and a save UI are not Phase 0 scope |
| J11 | Coverage | 90% lines for packages and tools | Thresholds added for `apps/web/src` and `tools/chrome-determinism/src`; the browser-only entry files (`apps/web/src/worker.ts`, `main.ts`, the harness `page.ts`, `toy-worker.ts`) are excluded from Node coverage and exercised by Playwright | Node cannot run a worker global scope; Playwright covers them end to end |

### 9.8 Clarifications made while implementing PR J (for review)

No change to the kernel, sim-host, D1–D8, an ADR, a lint or dependency rule, or a PR A–I
contract. New package `tools/bench`; results and baselines in `bench-results/`. Methodology,
fixtures and gates are in `tools/bench/README.md`; results are in `PHASE_0_REPORT.md`.

| ID | Topic | Plan / spec said | Implemented | Why |
| --- | --- | --- | --- | --- |
| K1 | Where G0 runs | §3 `tools/bench/src/harness.ts machine.ts compare.ts suites/g0.ts`; I9 "PR J adds suites … behind the same command" | `tools/bench` with its own CLI `cityscape-bench` (`run`, `compare`, `reference`, `stability`, `list`) and root scripts `pnpm bench`, `bench:smoke`, `bench:reference`. `cityscape bench` (apps/headless) keeps its toy suites | Apps may not import tools (ARCH §5.1), so G0 cannot sit behind the app's command without moving the harness into an app |
| K2 | Bench fixtures | `snapshot-50k`: "50k rows × 40 f64/u32 columns + arenas, ≈ 25–30 MB" | Bench-only modules in `tools/bench/src/suites/fixtures.ts`: a 40-column table (24 f64 + 16 u32) plus u32 (60/row) and f64 (10/row) arenas = 26.7 MiB raw at 50k rows, keyed-random contents; a chain domain of no-op events for the advance benches. testkit's 6-column synthetic domain is unchanged | Matches the plan's size; random contents are the worst case for deflate |
| K3 | Snapshot codec | "save ≤ 1.5 s, load ≤ 3 s" (codec not named); SD-7 "≤ 15 MB compressed" | Gates use **deflate** (`save`, `load`), the codec a shipping save needs for SD-7's size bound; uncompressed `saveRaw`/`loadRaw` and the compressed size are reported. A load includes building the simulation and is checked against the saved state hash | The stricter, realistic choice; reporting both shows the codec's share |
| K4 | Per-instant overhead | "advanceTo over 10⁶ sparse no-op events"; equivalence "same with forced 100 ms grid" | A chain of 10⁶ no-op events 1009 ms apart (each schedules the next; the queue stays tiny); `perInstantUs` = advance time / instants, the instants including the minute-housekeeping instants (1.7%). `advance-equivalence-cost` runs 10⁵ of the same events with the forced grid (≈ 10 grid instants per event, so ~10⁶ instants, the same order of work); compare per event | Measures the loop, not heap depth; counting housekeeping makes the figure conservative; a tenth of the events keeps the suite's run time reasonable |
| K5 | `sched-1e6` | "schedule 10⁶ events (random times over 1 game day, 10% duplicates), drain all" | Times precomputed (keyed RNG; every 10th equals the previous); the timed section schedules and drains; a hash of the drain order is a deterministic fact | Times only the scheduler |
| K6 | Method | §7.2 | As §7.2, plus: GC events attributed by start time; every sample's deterministic facts must be identical or the run fails; nearest-rank p95 | Detects benches that change results |
| K7 | Gates | P0-8, A0-2 on the M1 Pro | Evaluated in every G0 result; `decisive: true` only for `reference-m1pro` with the full suite; smoke results carry none | One code path; no false PASS/FAIL claims from other machines |
| K8 | CI relative gate | "nightly … +10% regression gate against the runner baseline"; R4 re-run once | Nightly `bench-g0`: compare with the newest baseline in `bench-results/ci-ubuntu-latest/` recorded on a comparable machine (CPU model, cores, OS, arch, Node major); every timed median and derived metric of the baseline must be compared, otherwise (no overlap, a baseline bench/metric missing, a derived metric whose unit or better direction changed, or a bench whose deterministic facts changed) the verdict is not comparable unless a compared metric regressed; regression re-run once. No comparable baseline or incomplete coverage → exit 3, job passes with a notice and uploads the result to commit as the baseline. PR tier: smoke suite, uploaded, no gate | GitHub runners vary in CPU model; comparing across models would make the gate flap. No runner baseline exists yet (the nightly runs only from the default branch) |
| K9 | Reference preflight | §7.3: refuse with uncommitted changes or on battery | Also refuses off macOS arm64 and without `--expose-gc`; `reference --check-only` runs only the checks | So the one file handed back is always a valid reference |
| K10 | T9.1 stability | "Stable within ±5% across 5 runs on one machine" | `cityscape-bench stability --runs 5` runs the suite in 5 separate processes and reports every median's spread (max \|x/mean − 1\|); the container result is in `PHASE_0_REPORT.md` | Separate processes include JIT and GC variation, as real runs do |
| K11 | Report | T9.2 "report filed with [M] numbers and pass/fail per gate" | `PHASE_0_REPORT.md` holds the method, the development-container numbers (not decisive) and the acceptance status; the reference section and the gate verdicts are filled from the owner's M1 Pro file, followed by [E] → [M] updates in `PERFORMANCE_STRATEGY.md` | The decisive numbers can only come from the M1 Pro |
| K12 | dmath NaN bits (PR B fix, found on the owner's M1 Pro) | T1.3: dmath gives identical bits on every engine; golden vectors pass in Node and Chromium | Every dmath function returns the canonical quiet NaN `0x7ff8000000000000` (the bits of the `NaN` literal) whenever its result is NaN. Invalid operations (Inf − Inf, 0 / 0) make `0xfff8…` on x86-64 and `0x7ff8…` on ARM64, and engines pass those bits through, so `sin(±Infinity)`, `cos`, `tan` and `log` of negative inputs differed between the CI runner and Apple silicon (15 golden rows). The golden file now holds `0x7ff8…` for those rows (canonical value, not the Mac's output); regression tests cover every function with invalid-operation and signed/payload NaN inputs; checked on x64 and on arm64 Node 24 (qemu) | T1.3 was only proven on one CPU family; the contract is cross-platform |

---

## 10. Open questions for the owner

| ID | Question | Status |
| --- | --- | --- |
| Q1 | Who runs the reference M1 Pro benchmarks? | **Answered** (PR #2 comment): the owner runs `pnpm bench:reference` on the M1 Pro at the end of PR J and returns the one JSON file described in §7.3. |
| Q2 | Where does implementation run? | **Answered** (PR #2 comment): primarily in cloud sessions on `claude/*` branches with the reviewable PRs in §5. Fallback to the owner's server (HP NAS) only when a task cannot be done reliably in the cloud (missing permissions or tooling, session limits, e.g. workflow files, R3). The fallback uses the same Git history, branches, PRs, tests and reviews; no separate or untracked implementation path. |
| Q3 | Approve D1–D8? | **Approved** by the owner on 2026-12-13. Each is written into the architecture docs in PR A, before the code that relies on it. |

---

## 11. Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | TypeScript 7 toolchain compatibility (typescript-eslint, dependency-cruiser and Vitest with the native compiler). | **Outcome (PR A):** TS 7 builds and project references work; Vitest needs no TypeScript. TS 7 has no JS compiler API, so typescript-eslint 8.75 (peer `<6.1`) and dependency-cruiser 18.9 cannot use it. `tools/lint` pins `typescript@6.0.3` as their parser only; builds and type checks stay on TS 7 with no option weakened (`tools/lint/README.md`). |
| R2 | `dmath` accuracy vs. speed trade-off. | Accept ≤ 2 ulp; benchmark; functions are pure so they can be swapped without touching callers. |
| R3 | Pushing `.github/workflows/*` from a cloud session may need a token scope the session lacks. | Push workflows from the server clone (authenticated `gh`) if refused; everything else from the cloud. |
| R4 | Shared CI runners are noisy, so benchmark gates flap. | Relative gates on nightly only, median of 10, re-run once on failure before reporting. |
| R5 | Scope creep into Phase 1 (e.g. "just a little world"). | Out-of-scope table in §1; depcruise has no allowance for domain packages in Phase 0. |

---

## 12. What happens after approval

1. PR #1 (architecture) is approved and merged into `v3-development`; ADRs move from Proposed to
   Accepted only when you say so.
2. This plan is approved, including the owner's decision on D1–D8 (Q3); approved deviations are written into
   the architecture docs in PR A.
3. PRs A → J are opened in order, each linked to its tasks here and reviewed before merge.
4. Phase 0 closes with `PHASE_0_REPORT.md` and tag `v3.0.0-alpha.0` (ROADMAP §1 milestone M0).
