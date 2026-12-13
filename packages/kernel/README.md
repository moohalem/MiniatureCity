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
