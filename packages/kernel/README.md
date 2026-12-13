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
| `snapshot` | SIMULATION §8 | E |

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
  hash is bitwise (`-0` ≠ `+0`, NaN payloads differ) and includes the free-list order, because it
  decides future handles.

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
  against the closed `kinds` list and must be JSON-plain (16 levels at most). It is deep-copied and
  frozen, and appended to `log`.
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
