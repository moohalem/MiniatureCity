# PR 1 implementation plan: ports and request scopes under the ownership audit (M1)

**Status:** approved. The Technical Director's review closed on 2026-12-24 (#22) and the owner gave the
go the same day. Implemented; the record, with deviations, is in PHASE_1_PLAN §6.2.

**Base:** `v3-development` at `6e2da9b` (after the Phase 1 docs sync, #21).

**Decision implemented:** ADR-032 Option C, accepted on 2026-12-24 (#18), with the port contract
refined by scope review decision D12, which the owner accepted on 2026-12-24 (#20).

**Spec:**

- `PHASE_1_DECISIONS.md`, ADR-032 (the D12 contract);
- `PHASE_1_PLAN.md`, M1 and PR table row 1;
- `PHASE_1_ARCHITECTURE.md`, §5.2, §9 and §14 C3/C4;
- `PHASE_1_RISKS.md`, R2;
- `ARCHITECTURE.md`, §6 and §7.1–§7.3.

Supersedes the closed plan in #19.

## 1. Objective

Make ARCHITECTURE §7.2 requests work under the Phase 0 ownership audit (D7), with the D12
contract:

- A domain can call another domain's **request port** synchronously, and the owner's writes inside
  that call are legitimate.
- A **read port** can never write, in any audit mode.
- Every other write to a store the running scope does not own is still reported.

No Phase 1 domain is written in this PR.

## 2. Current state (verified at `6e2da9b`; no code changed since `5be6f3f`)

- **One audit frame.** `OwnershipAudit.run(dispatcher, fn)` (`packages/kernel/src/store/audit.ts`)
  hashes every store the dispatcher does not own, before and after `fn`. A legitimate request into
  another domain is therefore reported as a violation (G2).
- **Every handler is wrapped.** `Simulation` (`packages/sim-host/src/simulation.ts`) wraps every
  event, message, command and micro handler in `audit.run`. `mod.init(...)` is called directly,
  without the audit.
- **No ports.** `RegisterContext` (`packages/sim-host/src/domain.ts`) has no ports (G3).
  `DomainModule.requires` exists, and `composeDomains` checks that required domains are listed
  earlier.
- **Writes go through the owner capability.**
  - The owner capability is `SoaTable` (`alloc`, `free`, `col`, which returns the raw writable
    array) and `PooledArena` (`push`, `release`, `set`, `data`).
  - Read-only views (`view()`) read through `readAt`/`get`.
  - Hashing and snapshots use internal segment access (`forEachSegment`), not these methods.
- **Import rules.** `.dependency-cruiser.cjs` `domain-ports-only` already restricts cross-domain
  imports to `src/ports.ts`.

## 3. Scope

**In:**

1. **Kernel audit:**
   - a scope stack in `OwnershipAudit`, with `request(owner, fn)`;
   - the read-only frame;
   - `ReentrantRequest`, `ReadOnlyViolation`;
   - a scope path on `OwnershipViolation`.
2. **Kernel stores:** a read-only depth counter in `StoreRegistry`, and write-path guards on the
   owner `Table` and `Arena`.
3. **Host:**
   - `exposePorts({ read, request })` and `portsOf(domain)`;
   - port wrappers;
   - read-only guards on the domain's message sender and scheduler;
   - each `init` audited.
4. **Testkit:** a three-domain request fixture.
5. **Tests:** as in §6.
6. **Docs:**
   - ADR-032, with its D12 contract, appended to `ARCHITECTURAL_DECISIONS.md`;
   - ARCHITECTURE §6 and §7.2 updated to the implemented contract (C3, C4);
   - the kernel README, including the rule "never keep `col()` or `data` across calls";
   - the sim-host README;
   - the `PHASE_1_PLAN.md` §6 implementation record and `PHASE_1_STATUS.md`.
7. **A one-off microbenchmark** in the PR description: the port-call overhead with the audit
   `'off'`. No benchmark code is committed.

**Out:**

- No transaction, rollback, messaging change or plug-in framework.
- No client queries; they come in PR 12 and reuse the read-only context.
- No Phase 1 domain packages.
- No change to snapshots, the frame protocol or any other ADR.
- No new dependency.

## 4. Design

### 4.1 Kernel: request scopes

- **`run` is unchanged.** `run(dispatcher, fn)` keeps its signature and behaviour. It opens the
  outermost frame.
- **`request<R>(owner, fn): R`** opens a nested frame. When the outermost call is sampled:
  - **on entry**, it hashes the stores `owner` does not own;
  - **on exit**, it re-hashes them, skipping stores of owners entered in deeper frames. A change
    throws `OwnershipViolation`, naming the inner owner and the scope path;
  - **after the frame closes**, `owner` and the owners it entered are recorded as entered in every
    outer frame. Outer frames skip their stores.
- **Sampling** is decided once by the outermost `run`, so a dispatch is audited completely or not
  at all. `calls` and `audited` count outermost calls only, so existing counts are unchanged.
- **Re-entrancy, in every mode.** `request(owner, …)` throws `ReentrantRequest` (scope, target)
  when `owner` is already on the active chain, the dispatcher included. This is a request-scope
  rule, not an audit diagnostic, so the owner stack is kept in **every** audit mode, `'off'`
  included:
  - `run` pushes the dispatcher and `request` pushes the owner;
  - both pop in a `finally`, so a throw cannot leave a stale entry.

  The mode only decides whether frames hash. With `'off'`, a request costs a push, a pop and a
  scan of a stack that is a few entries deep.
- **Throwing callbacks.** A sampled request frame runs its exit check on success **and** on
  throw, with the precedence rule of §4.2.
- **Errors:**
  - `OwnershipViolation` gains `scope: readonly string[]`. The one-frame message is unchanged.
    Nested frames add ` (in request a > b > c)`.
  - `ReentrantRequest` is a new `KernelError` (`state`).
- **Documented limitation (accepted by ADR-032 T4).** Once domain X has been entered inside an
  outer call, the outer frame skips X's stores for the rest of that call.

### 4.2 Kernel: read-only context

- **The counter.** `StoreRegistry` gains a read-only depth counter, with `enterReadOnly()`,
  `exitReadOnly()` and `get readOnly(): boolean`. The registry passes it to every `SoaTable` and
  `PooledArena` it creates.
- **Write-path guards, in every audit mode.** While the counter is above zero, these throw
  `ReadOnlyViolation` (a new `KernelError`, `state`, naming the store and the operation):
  - `SoaTable.alloc`, `free` and `col`;
  - `PooledArena.push`, `release`, `set` and `data`.

  Views, `forEachSegment`, hashing and snapshots are not guarded. The cost is one integer compare
  per guarded call.
- **The audit's read-only frame.** `OwnershipAudit.readOnly(fn)`:
  1. enters the counter;
  2. when sampled, hashes **every** store before and after `fn`;
  3. reports any change as `ReadOnlyViolation`.

  It follows the outer call's sampling decision. With `'off'` it only maintains the counter.

  The counter is decremented in a `finally`.
- **Throwing read callbacks.** When sampled, the after-check runs whether `fn` returns or throws, so
  a retained-array write followed by a throw is still detected under `'always'`. The precedence
  rule, the same for request frames (§4.1):
  1. **The after-check finds a change.** It throws the violation (`ReadOnlyViolation`, or
     `OwnershipViolation` for a request frame). If `fn` threw, that error is attached as `cause`.
  2. **The after-check finds nothing.** The callback's own error is rethrown unchanged, or its
     result is returned.

  A detected integrity breach therefore always wins, and no error is lost. `KernelError` gains an
  optional `{ cause }` argument for this, which is an additive change.
- **Accepted limitation (D12), unchanged.** With `'off'`, a write through a raw array obtained
  *before* the context was entered, and kept, is not detected. This is the only exclusion: under
  `'always'` it is detected on both the success and the throw path. The kernel README states the rule. An
  `'always'` test shows the breach is caught when audited.

### 4.3 Host: ports

```ts
interface RegisterContext {
  /** Once, in register(). Two groups of functions; nothing else. */
  exposePorts<R extends PortGroup, Q extends PortGroup>(ports: { readonly read: R; readonly request: Q }): void;
  /** The ports of a domain in this module's `requires`. May be taken in register(); callable from init() on. */
  portsOf<R extends PortGroup, Q extends PortGroup>(domain: string): { readonly read: R; readonly request: Q };
}
type PortGroup = Readonly<Record<string, (...args: never[]) => unknown>>;
```

- **Wrappers** are built once, at registration, into frozen objects:
  - **Request port:** if the registry is read-only, it throws `ReadOnlyViolation`. Otherwise it
    **always** runs `audit.request(owner, () => fn(...args))`, in every audit mode.
    - `request` always maintains and checks the owner stack.
    - It skips hashing when the audit is `'off'` or the outermost call is unsampled.
    - The host already wraps every handler in `audit.run` in every mode, so the dispatcher is always
      on the stack.
  - **Read port:** it runs `audit.readOnly(() => fn(...args))`.
- **Checks**, each a `KernelError('state')` with a clear message:
  - `exposePorts` only in `register()`, at most once per domain;
  - every property must be a function;
  - `portsOf(d)` requires `d` to be in `requires` and to have exposed ports;
  - a port call before the registry is sealed is refused.
- **Domain sender and scheduler.** The domain's `MessageSender.send` and the `DomainScheduler`
  mutators (`schedule`, `cancel`, `reschedule`, `every`, `cancelRecurring`) also refuse in a
  read-only context. Both change hashed kernel state, so "read-only rejects all writes" covers them
  too.
- **Messages from a request** only queue, as before. Delivery stays at the flush (§7.1), so a
  request never reaches the caller synchronously.

### 4.4 Host: initialization

- Each `init` runs inside `audit.run(mod.name, …)`, exactly like a handler. It may write only its
  own stores.
- From `init` on it may call read ports (read-only) and request ports (in the target's scope).
  It gains no extra authority.
- With the audit on, `auditedCalls` grows by the number of domains once per fresh run. Existing
  tests assert only `> 0`.

### 4.5 Testkit fixture

`packages/testkit/src/request-fixture.ts` defines three test-only domains.

**Domains:**

| Domain | Order | Requires | Owns | Read ports | Request ports |
| --- | --- | --- | --- | --- | --- |
| `venue` | 10 | — | occupancy | `count` | `enter`, `leave` |
| `courier` | 20 | `venue` | trips | `active` | `depart(id, onLeft?)`, which calls `venue.leave`, then `onLeft` |
| `visitor` | 30 | both | visitors | — | — |

`visitor`'s events call `venue.count`, then `courier.depart`, then `venue.enter`. That gives
nested requests two deep.

**Options:**

- `violate`:
  - `'inner'`: `depart` writes a `visitor` store;
  - `'outer'`: a `visitor` handler writes `venue` directly;
  - `'readOwn'`: `count` writes `venue`'s own store;
  - `'readRequest'`: `courier.active` calls `venue.enter` through `portsOf('venue')`;
  - `'retained'`: `count` writes through a column kept from `register`;
  - `'retainedThrow'`: the same write, followed by a throw.
- `reenter`: `visitor` passes `courier.depart` an `onLeft` callback that calls `courier.depart`
  again, while `courier` is still on the stack.

**How re-entry can happen at all.** `requires` is acyclic and `portsOf` reaches only required
domains, so a domain cannot obtain its caller's ports. Re-entry through the host is possible only
through a callback argument, as above, or a port reference passed between domains. The guard covers
both.

`createRequestFixture(opts)` returns modules and config, with fixed seeds.

## 5. Files

| File | Change |
| --- | --- |
| `packages/kernel/src/store/audit.ts` | Scope stack, `request`, `readOnly`, re-entrancy, scope path |
| `packages/kernel/src/errors.ts` | `KernelError` optional `{ cause }` (additive) |
| `packages/kernel/src/store/ownership.ts` | `OwnershipViolation.scope`; `ReentrantRequest`; `ReadOnlyViolation` |
| `packages/kernel/src/store/registry.ts` | Read-only counter, passed to tables and arenas |
| `packages/kernel/src/store/table.ts`, `arena.ts` | Write-path guards |
| `packages/kernel/src/store/index.ts`, `src/index.ts` | Exports |
| `packages/sim-host/src/domain.ts` | `exposePorts`, `portsOf`, `PortGroup` |
| `packages/sim-host/src/simulation.ts` | Port registry and wrappers; sender and scheduler guards; `init` in `audit.run` |
| `packages/testkit/src/request-fixture.ts`, `src/index.ts` | Fixture |
| `packages/kernel/test/ownership-audit.test.ts`, `store.test.ts` | Scope, read-only and guard tests |
| `packages/sim-host/test/ports.test.ts` (new) | Host wiring and refusal tests |
| `packages/testkit/test/requests.test.ts` (new) | Fixture day, violations, determinism |
| `docs/architecture/ARCHITECTURE.md`, `ARCHITECTURAL_DECISIONS.md` | §6, §7.2; ADR-032 appended |
| `packages/kernel/README.md`, `packages/sim-host/README.md` | Scopes, read-only context, the retained-reference rule; ports |
| `docs/implementation/phase-1/PHASE_1_PLAN.md`, `PHASE_1_STATUS.md` | Implementation record; status |

## 6. Tests and acceptance criteria

**Kernel:**

1. **A legal two-deep request** writing the inner owners' stores gives no violation under
   `'always'`.
2. **An illegal write inside a request** names the inner owner, store, column and scope path.
3. **Writes outside a request.** A write in the outer frame after a request is still caught, and
   so is a write to a store of a domain that was not entered.
4. **Re-entrancy.** `ReentrantRequest` is thrown for a call back into any domain on the stack, with
   the audit `'always'`, with it sampled out, and with it `'off'`. After a throw inside a request,
   the stack is empty again: a following legal request succeeds.
5. **Write-path guards.** In a read-only context, each of `alloc`, `free`, `col`, `push`,
   `release`, `set` and `data` throws `ReadOnlyViolation`, with the audit `'always'` and with
   it `'off'`.
6. **Read-only frame.** Under `'always'`, a change to any store, the owner's included, through a
   retained array is reported as `ReadOnlyViolation`. This holds:
   - when the callback returns;
   - when it writes and then throws. The violation carries the callback's error as `cause`.

   A callback that throws without writing rethrows its own error unchanged. After any throw, the
   read-only counter is back to zero.
7. **Request frame on throw.** Under `'always'`, a foreign write inside a request that then throws
   is reported as `OwnershipViolation`, with `cause` set.
8. **Sampling.** An unsampled outer call hashes nothing in nested or read-only frames. `calls` and
   `audited` are unchanged for existing patterns.
9. **Phase 0.** Every existing audit and store test passes unchanged, including the one-frame
   message.

**Host:**

1. `exposePorts`/`portsOf` wiring.
2. `portsOf` refuses a domain that is not in `requires` or that exposed no ports.
3. `exposePorts` is refused outside `register` and on a second call.
4. A non-function port is refused.
5. A port call before sealing is refused.
6. **A read port writing its own domain's store** is rejected with `ReadOnlyViolation`, with the
   audit `'always'` and `'off'`.
7. **A read port calling a request port** is rejected with `ReadOnlyViolation`, with the audit
   `'always'` and `'off'`.
8. **Re-entry through host ports** is rejected with `ReentrantRequest`, with the audit `'always'`
   and `'off'`. The test uses real `exposePorts`/`portsOf` wiring and a callback argument (§4.5),
   not a direct kernel call.
9. **A read port sending a message or scheduling an event** is rejected with `ReadOnlyViolation`.
10. **Legitimate read-port calls** return their values in every mode.
11. **`init`:**
    - a foreign write is caught under `'always'`;
    - a request from `init` runs in the target's scope;
    - a read port from `init` is read-only.
12. **Messages** sent inside a request are delivered at the flush, not synchronously.

**Fixture (acceptance):**

1. **One game day** under `'always'` with zero violations, and non-zero counts of nested requests
   and read-port calls.
2. **Each violation variant is caught** with the expected error and scope path:
   - `inner`, `outer`;
   - `readOwn`, `readRequest`, in both audit modes;
   - `retained`, under `'always'`.
3. **`reenter`** throws `ReentrantRequest` with the audit `'always'` and `'off'`.
4. **`readOwn` with a throw.** Variant `'retainedThrow'`: `count` writes through a retained column,
   then throws. Under `'always'` this is reported as `ReadOnlyViolation` with `cause`.
5. **Identical minute-hash trails:**
   - between `'always'` and `'off'`;
   - between in-process and worker-thread runs;
   - between a straight run and a save and load at midday.
6. **Phase 0 guard.** The toy determinism tests, guard-rail fixtures and golden snapshot pass
   unchanged.

**Full checks before review:**

- `pnpm build`, `lint`, `deps`, `test:coverage`;
- guard-rail fixtures, e2e;
- `verify --determinism`;
- `hash-50k` and `snapshot-50k` in the container, for information. They are expected unchanged:
  the guards are on owner methods, not on the hashing path.

## 7. Performance

- **Audit `'off'` (release):**
  - a request port costs one extra call, one counter check, and a push, scan and pop on the owner
    stack (the re-entrancy guard);
  - a read port costs one extra call and a counter increment and decrement;
  - a guarded store method costs one integer compare.
- **Reporting.** The one-off microbenchmark reports ns per call (wrapped against direct, and the
  guarded `col` against the base), in the PR description.
- **Audit on.** Each sampled request or read-only frame hashes stores twice. That is fine on small
  fixtures; large runs already use `sampleEvery`.

## 8. Deviations and points to confirm

- **T1. Sender and scheduler guards (§4.3).** Confirmed by the Technical Director on #22: kept.
- **T2. `ReadOnlyViolation` and `ReentrantRequest`** are `KernelError` subclasses with code
  `state`. Confirmed on #22.
- **T3. Review on #22.** Two changes follow from it:
  - **Re-entrancy is enforced in every audit mode** (§4.1).
  - **Read-only and request frames run their exit check on throw too**, with the precedence rule of
    §4.2.
- **T4. The outermost `run` is unchanged.** Its Phase 0 behaviour is kept: a throwing handler skips
  its after-check. The host does not catch handler errors, so they propagate out of the step. The
  Technical Director accepted this as documented Phase 0 behaviour on #22.
- **T5. Request-port wrappers always go through `audit.request`** (§4.3), so the re-entrancy guard
  holds through the host in every mode. Follow-up review on #22.
- **No other deviations** from ADR-032 as accepted with D12.

## 9. Risks

- **R2, request-scope and read-only semantics.** Covered by the fixture's variants before any real
  domain depends on them.
- **Guard overhead.** One compare per guarded call. If the microbenchmark shows a measurable cost
  in `hash-50k`/`snapshot-50k`, I report it; I would not expect one, since those paths are
  unguarded.
