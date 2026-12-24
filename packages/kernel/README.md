# @cityscape/kernel

L0 infrastructure for the simulation (ARCHITECTURE.md §6.2, SIMULATION_DESIGN.md). Imports nothing
from the project (ARCHITECTURE.md §5 rule 4). Every module here is deterministic: no wall-clock
time, no host timers, no `Math.random`, no transcendental `Math.*` (lint-enforced).

| Module | Spec | Phase 0 PR |
| --- | --- | --- |
| `time` | SIMULATION §2.1, ADR-005, ADR-007 | B |
| `ids` | ARCHITECTURE §8 | B |
| `result`, `errors`, `log` | ARCHITECTURE §11, SIMULATION §9 | B |
| `collections` | SIMULATION §7.2 | B |
| `dmath` | SIMULATION §7.3, ADR-009 | B |
| `rng` | SIMULATION §7.1, ADR-008 | B |
| `store`, `hash`, ownership | ARCHITECTURE §8, SIMULATION §5, §7.4 | C |
| `scheduler`, `messages`, `commands` | SIMULATION §3.2, §6; ARCHITECTURE §7.1 | D |
| `snapshot` | SIMULATION §8, ADR-023 | E |

## Stores, ownership and hashing (PR C)

Specified in ARCHITECTURE §8, SIMULATION §5 and §7.4, ADR-010/011, and PHASE_0_PLAN §4.2, §4.6
and §9 D7/D8. This section is the contract that domain code relies on.

### Stores

- **`StoreRegistry`** issues one `OwnerToken<D>` per domain (`registerDomain(name, order)`), creates
  tables and arenas for a token, and serves read-only views by name (`table(name)`, `arena(name)`).
  Lifecycle: *open* (register domains and stores) → `seal()` (store set and order fixed). Hashing
  and the audit need a sealed registry; registration after sealing throws `KernelError('state')`.
  Rows can be allocated in both phases. Order: domains by `(order, name)`, then stores in
  registration order. Domain and store names are unique and match `/^[a-z][A-Za-z0-9_]*$/`.
- **`Table<S, D>`** (`createTable(token, schema, { initialCapacity, maxRows })`): SoA typed-array
  columns (`u8 u16 u32 i32 f64 handle`) indexed by handle slot index; generational handles; LIFO
  free list; capacity doubles up to `maxRows` (default and maximum `MAX_ROWS` = 2^24 − 1).
  - `alloc()` returns a handle to a zeroed row; `free(h)` clears the row, bumps the generation and
    pushes the slot; `isLive(h)` never throws; `index(h)` returns the slot index of a live handle.
  - Errors: `NULL_HANDLE`, the reserved index or a never-allocated index → `KernelError('range')`;
    freed slot or wrong generation → `KernelError('stale-handle')`; `alloc` with `maxRows` rows
    live → `KernelError('overflow')`. Generations are 8-bit and wrap after 256 reuses of a slot.
  - `col(name)` returns the raw typed array (no wrapper on hot paths). **Growth replaces the arrays**:
    never keep a column across an `alloc`, and write `const i = t.index(t.alloc()); t.col('x')[i] = v`
    rather than `t.col('x')[t.index(t.alloc())] = v` (JavaScript evaluates `col` first).
  - `forEachLive(fn)` visits live slots in ascending index, whatever the alloc/free history.
  - `checkInvariants()` verifies I1–I4 (see `store/table.ts`).
- **`Arena<T, D>`** (`createArena(token, name, 'u32' | 'i32' | 'f64', opts)`): variable-length
  blocks addressed by `(offset, length)`, first-fit placement, coalesced free list, released
  ranges zeroed, `top` lowered when the tail is released. Releasing or reading anything other than a
  live block throws `KernelError('state')`. `checkInvariants()` verifies A1–A3. Memory: one u32
  length slot per element (simple, O(1) validation; revisit if arenas become large).

### Ownership

- The `Table`/`Arena` object is the owner's write capability; it can be created only with the
  domain's token, and the registry checks token identity, so lookalike tokens are rejected.
- Other domains get `view()` / `registry.table(name)`: a frozen `ReadonlyTable` whose columns have
  only `get(i)` and `length`; the typed array is never exposed. `Table` is deliberately not
  assignable to `ReadonlyTable`, so passing the owner object where a view is expected fails to
  compile.
- **Audit (debug/test):** `new OwnershipAudit(registry, mode)`; the host wraps each dispatch in
  `audit.run(domain, handler)`. Audited calls hash every store the domain does not own before and
  after and throw `OwnershipViolation { dispatcher, owner, store, column }` on change. Modes:
  `'always'`, `{ sampleEvery: N }` (calls 1, N+1, 2N+1 … audited; deterministic), `'off'`
  (release). Misses: unsampled calls, writes undone before return, 2^-32 collisions; a handler
  that throws is not audited.
- **Request scopes (ADR-032):** `audit.request(owner, fn)` nests inside `run`. In it, `owner` may
  write its own stores only; `OwnershipViolation.scope` gives the request path. When the frame closes,
  the frames around it skip the stores of the domains it entered, so a foreign write to a domain that
  the same call also enters is missed. Entering a domain already on the chain throws
  `ReentrantRequest`, in every mode. A request outside `run` throws `KernelError('state')`.
- **Read-only context (ADR-032):** `audit.readOnly(fn)`. While it runs, `Table.alloc`/`free`/`col`
  and `Arena.push`/`release`/`set`/`data` throw `ReadOnlyViolation`, in every mode, whoever owns the
  store. Read through `view()`. An audited frame also hashes every store and reports any change.
- Request and read-only frames are checked whether `fn` returns or throws. A detected change wins and
  carries the callback's error as `cause`; otherwise that error propagates unchanged.
  A handler cannot swallow a detected change: if it catches the violation and returns, `run` throws it.
- **Rule: never keep a `col()` or `data` array across calls.** The write guards sit on the methods, so
  a write through an array kept from before a read-only context is seen only by an audited call, never
  with the audit `'off'`.

### Hashing

- `xxhash32(bytes, seed)` is the kernel's only hash (D8), in-house, checked against the published
  values and 200 libxxhash vectors. Typed-array bytes are hashed directly, so the kernel asserts a
  little-endian platform at load.
- `hashState(registry, extras)` returns `{ global, perDomain }`. Each store contributes its data
  columns and structural columns (`$meta`, generations, live flags, free list; for arenas `$meta`
  and block lengths), **used range only**. Records `(domainId, storeId, segmentId, hash)` are
  hashed per domain and globally; extras (scheduler, messages, commands, clock: PR D/G) are
  appended to the global hash in list order.
- Guarantees: equal logical state ⇒ equal hash, whatever the capacities or growth history. The
  hash is bitwise (`-0` ≠ `+0`, subnormals exact) and includes the free-list order, because it
  decides future handles. The one exception is NaN: every f64 NaN (any sign, quiet or signalling,
  any payload) is hashed as the canonical `0x7ff8000000000000`, because the bits of a NaN produced
  by arithmetic depend on the CPU (x86-64 `0xfff8…`, ARM64 `0x7ff8…`). f64 columns and f64 arena
  data are canonicalized as their segments are emitted (a copy only when a non-canonical NaN is
  present; live state is never changed), and `f64leBytes` writes NaN canonically
  (`hash/nan.ts`, Phase 1 plan PR 0). State hashing takes f64 segments raw and hashes them with
  `xxhash32F64`, which swaps NaN words for the canonical ones inside the hash loop: the same
  value as hashing the canonical bytes, without a separate scan or copy.

## Scheduler, messages and commands (PR D)

Specified in SIMULATION §3.2–3.3 and §6, ARCHITECTURE §7.1, ADR-006, PHASE_0_PLAN §4.4–4.5 and
§9 D1/D2. Clarifications made while implementing are listed in PHASE_0_PLAN §9.2 (E1–E8).

### Scheduler (`createScheduler(clock, { initialCapacity, maxEvents, farBucket })`)

- **Order:** the total order `(time, order, seq)`. `seq` is a global counter of scheduled
  occurrences. `order` is the same-time class (0..65535; environment 0 … mobility 60,
  housekeeping 1000). `kind` (0..65535), `target` and `arg` (u32) are opaque to the kernel; the
  host maps each kind to its owning domain's handler.
- **Instants:** `peekTime()` gives the next pending time (+Infinity when empty). `drainAt(t, fn)`
  runs every event at `t` that was queued when the call started, in `(order, seq)` order. Events
  scheduled at `t` during the call, whatever their `order`, run in the next pass (call `drainAt(t)`
  again while `peekTime() === t`). `drainAt` refuses to run if an earlier event is pending, and it is
  not reentrant. Scheduling before `clock.now` throws `KernelError('range')`. The handler receives
  one reused `ScheduledEvent` object, so copy any fields you keep.
- **Identity and lifecycle:** `EventHandle` = slot index + 8-bit generation.
  - A pending event is consumed when popped: its handle is stale before the handler runs.
  - `cancel(h)` is O(1). It returns `true`, or `false` for a stale, consumed or already cancelled
    handle, and throws `KernelError('range')` for a malformed handle.
  - `reschedule(h, t)` gives a new handle and a new `seq`, and throws `stale-handle` when `h` is not
    pending.
  - `isPending(h)` never throws.
  - Cancelled slots are recycled when they reach the front of the queue.
- **Recurring:** `every(period, phase, …)` fires at `phase + k·period`, with the first occurrence
  strictly after `now`. The next occurrence is scheduled before the handler runs, so a handler can
  stop its own series with `cancelRecurring`. Single occurrences cannot be cancelled or rescheduled
  (`KernelError('state')`).
- **Far queue:** events beyond the horizon wait in hour buckets (`farBucket`, 0 disables the far
  queue). They migrate into the heap before the heap could pop anything later than them. Pop order
  is identical with and without the far queue (property-tested).
- **Limits:** `maxEvents` pending events (default 2^24 − 1); exceeding it throws `KernelError('overflow')`.
  Times are safe integers; a recurring series whose next occurrence would pass
  `Number.MAX_SAFE_INTEGER` ends cleanly after its last representable occurrence.
- `hash()` covers pending events and live series by slot index, plus `seq`. It never covers the
  free list or the queue layout.

### Messages (`new MessageBus<PayloadMap>(clock)`)

- **Closed registry:** `register(kind, owner)` and `subscribe(kind, domain, handler)` are allowed
  only before `seal()`.
- **Send:** `send(kind, payload)` validates the payload (a plain object of finite numbers: numbers
  and handles only), copies and freezes it, stamps `time = clock.now`, `seq` and `source` (the
  kind's owner), and queues it.
- **Flush:** `flush(t)` delivers in `seq` order, each message to its subscribers in subscription
  order. Messages sent during the flush are delivered in the same flush, after those already
  queued. Chains deeper than 8 throw `KernelError('overflow')`. `pending` is 0 between instants.
- **Routing:** messages are routed by kind, with no destination address. Unknown kinds throw
  `KernelError('range')`.
- **Stale handles:** payload handles may be stale on delivery. Subscribers check them with the
  owner's view (`view.isLive(h)`).
- `hash()` covers `seq` and, for each pending message, its seq, time, causal depth, kind, source
  and payload (keys sorted, `-0` distinct from `0`), in an unambiguous length-prefixed encoding.
- **Errors:** a handler exception propagates out of `flush`. Later messages stay queued, and the
  host halts the run.

### Commands (`new CommandQueue({ kinds, log })`, `CommandLog`, `commandLogFromNdjson`)

- **Stamping (D1):** `submit(cmd, receivedAt)` stamps `applyAt = receivedAt + 1 ms` and `cseq`.
  `receivedAt` is the last processed instant and never goes backwards. The command is validated
  against the closed `kinds` list and must be JSON-plain (16 levels at most) with finite numbers
  other than `-0`. It is deep-copied and frozen, and appended to `log`. `-0` is refused
  (`bad-value`, ``negative zero (-0) at cmd.<path>: commands must use 0``, with the location in
  `CommandError.at`) because canonical JSON writes it as `0`, so the log, a replay and a snapshot
  could not reproduce it (PHASE_0_PLAN §9.3 F11, Phase 1 plan PR 0). Every stamping path
  (`submit`, `enqueue`, `commandLogFromNdjson`, queue restore) runs this check, so a `-0` never
  reaches the scheduler, the log or a snapshot. Invalid commands throw `KernelError('range')`
  before anything changes.
- **Applying:** the host makes `applyAt` an instant and applies `takeDue(t)` first in it.
  `takeDue(t)` returns exactly the commands with `applyAt === t`, in `cseq` order. Finding an
  overdue command throws `KernelError('state')`.
- **Replay:** `enqueue(stamped)` takes commands from a parsed log; `cseq` must be contiguous and
  `applyAt` non-decreasing. Live and replay runs apply each command at the same instant, in the same
  order.
- **The log:** `toNdjson()` writes canonical JSON (sorted keys), one line per command.
  `commandLogFromNdjson(text, kinds)` validates everything and returns `Result` with the line number
  of the first problem. It never throws.
- `hash()` is the command cursor: the number of commands applied. Queued commands are excluded,
  because a replay holds the whole future log in its queue.
- Time-control commands (`setSpeed`, pause, resume) never enter the queue (host pacing).

### Integration contract for domains and the host (PR G)

The host owns one `SimClock`, one `StoreRegistry`, one scheduler, one bus and one command queue.

- **Order per instant (SIMULATION §3.3):**
  1. `takeDue(t)`.
  2. The micro step.
  3. `while (peekTime() === t) { drainAt(t, dispatch); bus.flush(t) }`.
  4. `bus.flush(t)`.
- **Dispatch:** in debug and test builds, `dispatch` wraps each handler in `OwnershipAudit.run(owner, …)`.
- **Minute hash:** `hashState(registry, [scheduler, bus, queue, clock])`, with each as a `HashContributor`.

## Snapshots (PR E)

Specified in SIMULATION §8, ADR-023, ARCHITECTURE §11 and PHASE_0_PLAN §4.6 / T4.1.
Clarifications made while implementing are listed in PHASE_0_PLAN §9.3 (F1–F11).

### API

- `captureSnapshot(kernel, meta, { codec, commandLog })` → `Promise<Uint8Array>`. `kernel` is the
  host's `{ clock, registry, scheduler, bus, commands }`; `meta` is the header without `now` and
  `microSteps` (taken from the clock). Only between instants: it throws `KernelError` when messages
  are pending, the scheduler is draining or the registry is not sealed. Capturing is pure: it
  changes no state, so a run that saves behaves exactly like one that does not.
- `restoreSnapshot(bytes, kernel, { migrations, stateHash, otherChunks, maxChunkBytes, maxTotalBytes })`
  → `Promise<Result<Restored, SnapshotError>>`. Never throws. All-or-nothing: every chunk is decoded
  and validated against the target objects first, and only then installed; an error result means
  nothing changed. The one exception is `hash-mismatch`: `stateHash()` is recomputed after
  installing and compared with the header, so on that error the targets hold the snapshot's state
  and must be discarded (the host restores into a freshly built simulation).
- Lower level: `createSnapshotWriter()` (`header`, `chunk`, `finish(codec)`), `readSnapshot(bytes)`
  (validated container, decoded chunks), `writeKernelChunks`, `restoreKernelState`,
  `SnapshotMigrations`, `encodeSegments`/`decodeSegments` (store chunk payloads, for migrations).
- Component hooks used by the snapshot module: `exportState()` / `prepareRestore(state)` on
  `DesScheduler`, `MessageBus` and `CommandQueue`, and `prepareRestore(segments)` on every store
  (`StoreSegments`). `prepareRestore` validates and returns the function that installs.

### Format (CSSNAP, little-endian; exact layout in `snapshot/format.ts`)

- Fixed 20-byte header: magic `CSS3`, format version (1), flags (0), header length, chunk count,
  header CRC. Then the header as **canonical JSON** (keys sorted, no whitespace; anything else is
  refused): `config` (the run's SimConfig, PR G), `dataPacks` (`{ id, hash }`), `worldHash`, `now`,
  `microSteps`, `seed`, `stateHash`.
- Chunks in strictly ascending id order, each with a 20-byte descriptor (id, schema version, codec,
  stored length, raw length) and a CRC-32 over the descriptor and the stored bytes. The file ends
  after the last chunk. Every byte is under a CRC, so any single-bit change is detected (tested
  exhaustively on a sample file).
- Chunk ids: `(domainId + 1) << 16 | storeId` for stores (registry order); kernel chunks
  `manifest` 1, `sched` 2, `msgq` 3, `cmdq` 4, `cmdlog` 5 (optional).
  - `manifest`: canonical JSON listing every store chunk with domain, name, kind, schema version and
    columns (`[name, type]` in order) or arena type.
  - Store chunks: the store's segments exactly as hashing sees them (data columns as raw
    little-endian typed-array bytes over the used range, then `$meta`, `$gen`, `$live`, `$free`;
    arenas `data`, `$meta`, `$len`), each length-prefixed. Bitwise for every non-NaN value (`-0`
    survives); every f64 NaN is written as the canonical `0x7ff8000000000000`, and restore
    installs canonical NaNs even from a file written with other NaN bits (Phase 1 plan PR 0).
    Kernel chunks write f64 fields through `ByteWriter.f64`, which also writes NaN canonically.
  - `sched`: the complete scheduler (slot columns, free lists, heap array, far-queue buckets,
    horizon, `seq`, recurring series), explicit little-endian.
  - `msgq`: message `seq` and `delivered`; the pending count is always 0 between instants.
  - `cmdq`: queue counters and the commands stamped but not yet applied (canonical JSON).
  - `cmdlog`: the command log as NDJSON (optional).
- Codec per chunk: `none`, or `deflate-raw` (`CompressionStream`) when that is smaller. The CRC
  covers the stored bytes; the raw length is declared and decompression stops as soon as it would
  be exceeded.

### Validation (save files are untrusted input, ARCHITECTURE §11)

The reader checks magic, format version, flags, header and chunk lengths against the bytes present
and the limits (header ≤ 1 MiB, chunk ≤ 256 MiB and total ≤ 1 GiB decoded, both configurable)
*before* allocating anything sized from the file, then every CRC, codec and chunk order, and refuses
trailing bytes. Decoders bounds-check every read. Each component then refuses any state it could
not have reached: tables I1–I4 (bitwise-zero freed rows, free list exactly the non-live slots),
arenas A1–A3 (free list rebuilt from block lengths), the scheduler (every slot in exactly one of
free list, heap or far queue; heap order; bucket keys; distinct `seq`; no pending event before
`now`; series and their single pending occurrence pointing at each other), the bus (no pending
messages) and the queue (`cseq` continuity, `applyAt > now`, valid commands).

Error codes: `bad-magic`, `unsupported-version`, `truncated`, `corrupt` (CRC), `malformed`,
`too-large`, `incompatible`, `hash-mismatch`, `internal` (an unexpected exception, reported rather
than thrown; fuzzing asserts it never occurs).

### Compatibility and migration (SIMULATION §8.2)

- The store set must match by `(domain, name)` and kind; extra or missing stores are
  `incompatible`. At the same schema version the columns (or arena type) must be identical: a
  column change without a version bump is `incompatible`.
- An older chunk version is upgraded through registered `SnapshotMigrations` steps
  (`kernel.<chunk>` or `<domain>.<store>`); a missing step or a newer version is `incompatible`.
  Which older versions a build reads is decided by the steps it registers (spec: current and
  previous).
- Unknown chunks are refused unless the caller lists them in `otherChunks` (domain extra chunks,
  PR G). The scheduler's far-queue bucket must match the run's.
- Any change to the container or a kernel chunk layout bumps `FORMAT_VERSION` /
  `KERNEL_CHUNK_VERSIONS`. The golden snapshot test (`test/fixtures/snapshot-golden.cssnap`,
  `snapshot-schema-manifest.json`) fails on any byte change of the format; regenerate it only with a
  version bump (`CITYSCAPE_UPDATE_GOLDEN=1`, see the test).

### Determinism guarantees and limits

- Same state ⇒ byte-identical snapshot with codec `none` (canonical header, ascending chunks,
  explicit little-endian, no dependence on object iteration order or platform). Restore followed by
  capture reproduces the file exactly.
- After a successful restore, every later call sequence gives the same results, **handles**, minute
  hashes and command log as the original run from the moment of capture: free-list order, heap
  layout, far buckets and horizon are restored exactly, not rebuilt. Tested against uninterrupted
  runs at fixed and random save points, with and without deflate, chained save/load, pending
  commands, far-queue events and recurring series, and in Chromium (the Node-written golden file
  restores in the browser to the same state hash).
- Limits: deflate output bytes are host-specific (only decoded bytes and hashes are canonical); a
  command value containing `-0` cannot be queued (PR 0), and capture still refuses one in a command
  log built by hand with `CommandLog.append` (defence in depth; PHASE_0_PLAN §9.3 F11); NaN
  payloads are not preserved by save/load (all NaNs become canonical); state outside the kernel objects (domain extra chunks, host pacing, the live-input
  buffer, SimConfig itself) is the host's to save (PR G).
