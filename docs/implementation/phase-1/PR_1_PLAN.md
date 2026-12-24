# PR 1 implementation plan: ports and request scopes under the ownership audit (M1)

**Status:** plan for Technical Director review. No code has been written. Implementation starts
only after this plan is approved.
**Base:** `v3-development` at `5be6f3f`.
**Decision implemented:** ADR-032, Option C (host-mediated request scopes). The owner accepted it on
2026-12-24 (#18).
**Spec:**

- `PHASE_1_PLAN.md`, "M1 Host contract" and PR table row 1;
- `PHASE_1_DECISIONS.md`, ADR-032;
- `PHASE_1_ARCHITECTURE.md`, §2.2 G2/G3 and conflicts C3/C4;
- `PHASE_1_RISKS.md`, R2;
- `ARCHITECTURE.md`, §6 and §7.1 to §7.3.

## 1. Objective

Make ARCHITECTURE §7.2 implementable under the Phase 0 ownership audit (D7). A domain can call
another domain's request port synchronously. The owner's writes inside that call are legitimate.
Any other write to a store the running scope does not own is still reported as an
`OwnershipViolation`. No Phase 1 domain is written in this PR.

## 2. Current state (verified at `5be6f3f`)

- **The audit has one frame.** `OwnershipAudit.run(dispatcher, fn)` (`packages/kernel/src/store/audit.ts`)
  hashes every store the dispatcher does not own, before and after `fn`. Because of this, a
  legitimate request into another domain is reported as a violation (G2).
- **Every handler is wrapped in `audit.run`.** `Simulation` (`packages/sim-host/src/simulation.ts`)
  wraps every event, message, command and micro handler this way.
- **`init` is not audited.** `mod.init(...)` is called directly.
- **There are no ports (G3).** `RegisterContext` (`packages/sim-host/src/domain.ts`) has no
  `exposePorts` or `portsOf`. `DomainModule.requires` already exists, and `composeDomains` checks
  that every required domain is listed earlier.
- **Imports across domains are already restricted.** `.dependency-cruiser.cjs` rule
  `domain-ports-only` lets a domain import another domain only through `src/ports.ts`.
- **Clients have no domain queries yet.** The fixed `host.*` list is the only query surface; the
  query registry arrives in PR 4 (ADR-036).

## 3. Scope

**In:**

1. **Kernel:** a scope stack in `OwnershipAudit`, with `request(owner, fn)`, nesting, the
   re-entrancy check and a scope path on `OwnershipViolation`; and a new error, `ReentrantRequest`.
2. **Host:** `RegisterContext.exposePorts` and `RegisterContext.portsOf`; port wrapping at
   registration; a `requires` check for `portsOf`; and the rule on when ports may be called.
3. **Testkit:** a three-domain request fixture (test-only domains), with a legal path and a
   deliberate-violation path.
4. **Tests:** as listed in §6.
5. **Docs:**
   - ADR-032 appended to `ARCHITECTURAL_DECISIONS.md` (as `PHASE_1_DECISIONS.md` requires for
     accepted ADRs);
   - ARCHITECTURE §6 and §7.2 updated to describe the implemented contract (C3, C4);
   - the kernel and sim-host READMEs;
   - `PHASE_1_PLAN.md` §6 implementation record and `PHASE_1_STATUS.md`.
6. **An informational micro-benchmark** of the port-call overhead with the audit off.

**Out:**

- No Phase 1 domain packages or `ports.ts` files.
- No world lifecycle (PR 3) and no domain query registry (PR 4).
- No change to messages, commands, the scheduler, snapshots or the frame protocol.
- No change to any other ADR.
- No new dependencies.

## 4. Design

### 4.1 Kernel: `OwnershipAudit` scope stack

`run(dispatcher, fn)` keeps its signature and behaviour. It opens the outermost frame.

**New method:** `request<R>(owner, fn): R` opens a nested frame for `owner`.

**Frames.** Each frame holds its owner, the hashes taken at entry and the set of owners entered
beneath it. The method works in three steps:

1. **On entry (sampled):** hash the stores `owner` does not own.
2. **On exit (sampled):** re-hash those stores and compare. Skip any store whose owner was entered
   in a deeper frame. A difference throws `OwnershipViolation`, naming the inner owner and the scope
   path.
3. **After the frame closes:** record `owner`, together with the owners it entered, as entered in
   every outer frame. Outer frames skip stores of entered owners when they compare.

This is ADR-032's rule as written.

**Sampling.** The outermost `run` decides whether the call is sampled. Every frame nested inside it
follows that decision, so one dispatch is audited completely or not at all. `calls` and `audited`
count outermost calls only. Existing counts and tests therefore stay unchanged.

**Re-entrancy.** `request(owner, …)` throws `ReentrantRequest` when `owner` is already on the
stack, the dispatcher included. The stack holds only domain names, and it is kept whenever the
audit is not `'off'`, including in unsampled calls. A cycle is therefore caught on every call in
test builds, not only on sampled ones. In `'off'` mode there is no stack and no check, as ADR-032
specifies.

**Errors** (in `packages/kernel/src/store/ownership.ts`, exported):

- `OwnershipViolation` gains `scope: readonly string[]`, the path from the dispatcher to the
  offending frame, for example `['citizens', 'mobility', 'facilities']`.
  - The message is unchanged for a one-frame scope, so every Phase 0 assertion still holds.
  - Nested scopes get the suffix ` (in request citizens > mobility > facilities)`.
  - `dispatcher` stays the outermost domain. The new field `scope.at(-1)` is the scope that wrote.
- `ReentrantRequest` is new. It carries `scope` (the stack when the call was made) and `target`
  (the domain called again). It extends `KernelError` with code `state`, like the other usage errors
  the host throws.

**Limitation (documented, not fixed).** Once domain X has been entered inside an outer call, the
outer frame skips X's stores for the rest of that call. Suppose the outer domain also writes X's
stores directly, through a laundered `Table`, in the same call. That write is missed. Catching it
would mean re-hashing X's stores at every scope boundary, which ADR-032 does not ask for. The
limitation is listed alongside the audit's existing limits (unsampled calls, restored bytes, hash
collisions).

### 4.2 Host: `exposePorts` and `portsOf`

These are added to `RegisterContext`. `DomainModule` gains no members, so Phase 0 domains are
unaffected.

```ts
/** Registers this domain's ports, once, in register(). */
exposePorts<P extends object>(impl: P, opts?: { readonly read?: readonly (keyof P & string)[] }): void;
/** The ports of a domain this one `requires`. The object may be taken in register(); its
 *  functions may be called from init() on. */
portsOf<P extends object>(domain: string): P;
```

- **Wrapping.** At registration the host builds one frozen object, with one wrapper per function
  property, created once:
  - a **request port** runs as `audit.request(owner, () => impl.fn(...args))` when the audit is on;
  - a **read port** (named in `opts.read`; see question T1) is called directly with no scope. Any
    write it makes is then charged to the caller's frame and reported. A read port that writes is
    therefore caught.
  - With the audit `'off'`, a wrapper forwards the call directly: one extra function call and no
    per-call closure.
  - Non-function properties are rejected with `KernelError('state')`.
- **Checks**, each a `KernelError('state')` with a clear message:
  - `exposePorts` may be called only in `register()`, and at most once per domain;
  - `portsOf(d)` requires `d` to be in this module's `requires` and to have called `exposePorts`;
  - a port call before the registry is sealed is refused, the same way the scheduler refuses use
    before `init`.

  Because `requires` must already list earlier domains, the runtime cannot reach a domain the
  compile-time `domain-ports-only` and layer rules forbid.
- **Types.** The caller names `P` by importing the provider's `ports.ts` type, which depcruise
  allows. The host does not check types at runtime.
- **Message timing.** A port that sends a message only queues it. Delivery stays at the normal flush
  (ARCHITECTURE §7.1), so a request never reaches the caller's domain synchronously. This is already
  true of `MessageBus`; a test pins it.
- **Where ports may be called:** inside a dispatched handler, inside `init` (see T2), or from a
  query (from PR 4).

### 4.3 Testkit: three-domain request fixture

**Domains.** `packages/testkit/src/request-fixture.ts` defines three test-only domains, each with
one small table. They mirror the shape of the citizen hand-over without being city domains:

- `venue` (order 10) owns occupancy and exposes:
  - `enter`, `leave` (request);
  - `count` (read).
- `courier` (order 20) requires `venue`. It owns trips and exposes `depart`, a request that calls
  `venue.leave`.
- `visitor` (order 30) requires both. It owns visitors. Its events call `courier.depart` and then
  `venue.enter`, which produces nested requests two deep.

**Options:**

- `violate: 'none' | 'inner' | 'outer'`:
  - `inner`: `courier.depart` writes a `visitor` store;
  - `outer`: a `visitor` handler writes a `venue` store directly, with no request.
- `reenter: boolean`: `venue.leave` calls back into `courier`.

**Exports.** `createRequestFixture(opts)` returns modules and config, like `createToyRun`. It uses
fixed seeds and keyed RNG only.

## 5. Files

| File | Change |
| --- | --- |
| `packages/kernel/src/store/audit.ts` | Scope stack, `request`, re-entrancy, scope path |
| `packages/kernel/src/store/ownership.ts` | `OwnershipViolation.scope`, `ReentrantRequest` |
| `packages/kernel/src/store/index.ts`, `src/index.ts` | Export `ReentrantRequest` |
| `packages/sim-host/src/domain.ts` | `exposePorts`, `portsOf` on `RegisterContext` |
| `packages/sim-host/src/simulation.ts` | Port registry, wrappers, checks; `init` handling per T2 |
| `packages/testkit/src/request-fixture.ts`, `src/index.ts` | Fixture and export |
| `packages/kernel/test/ownership-audit.test.ts` | Scope-stack unit tests |
| `packages/sim-host/test/ports.test.ts` (new) | Host registration and wiring tests |
| `packages/testkit/test/requests.test.ts` (new) | Fixture day, violations, determinism |
| `tools/bench/src/suites/…` | Informational `port-call` workload, not gated (see T3) |
| `docs/architecture/ARCHITECTURE.md` | §6 contract (`register`/`init`/`exposePorts`/`portsOf`; stores snapshotted by the host), §7.2 request scopes |
| `docs/architecture/ARCHITECTURAL_DECISIONS.md` | Append ADR-032 (Accepted, 2026-12-24) |
| `packages/kernel/README.md`, `packages/sim-host/README.md` | Audit scopes; ports |
| `docs/implementation/phase-1/PHASE_1_PLAN.md`, `PHASE_1_STATUS.md` | Implementation record; status |

## 6. Tests

**Kernel unit tests** (`ownership-audit.test.ts`):

1. A legal nested request, two deep, writes the inner owners' stores: no violation under
   `'always'`.
2. An illegal write inside a request names the inner owner, the store, the column and the scope
   path.
3. An illegal write in the outer frame after a request is still caught. A write to a store of a
   domain that was *not* entered stays a violation.
4. `ReentrantRequest` is thrown for a call back into any domain on the stack, the dispatcher
   included. It is thrown on unsampled calls too when the mode is `{ sampleEvery }`.
5. Sampling:
   - an unsampled outer call hashes nothing in nested frames;
   - `calls` and `audited` count only outermost calls;
   - the existing counts are unchanged.
6. `'off'`: `request` just calls `fn`. There is no stack and no check.
7. Every existing audit test passes unchanged, including the one-frame message text.

**Host tests** (`ports.test.ts`):

1. `exposePorts` and `portsOf` wiring.
2. `portsOf` refuses a domain that is not in `requires`, or one that exposed no ports.
3. `exposePorts` refuses use outside `register` and a second call.
4. A port call before the registry is sealed is refused.
5. A non-function port is rejected.
6. A read port that writes is reported against the caller.
7. A message sent inside a request is delivered at the flush, not synchronously.
8. With the audit `'off'`, behaviour and state hashes are identical to `'always'` on a legal run.

**Fixture tests** (`requests.test.ts`):

1. **Acceptance.** One game day under `'always'` with zero violations and a non-zero count of
   nested requests.
2. **Acceptance.** `violate: 'inner'` and `violate: 'outer'` are each caught with the expected owner
   and scope path. `reenter` throws `ReentrantRequest`.
3. The minute-hash trail is identical:
   - between `'always'` and `'off'`;
   - between an in-process run and a run in a worker thread (cross-process determinism);
   - between a straight run and a save-and-load at midday.
4. **Phase 0 guard.** The existing toy determinism tests, the guard-rail fixtures and the golden
   snapshot pass unchanged.

**Full checks before review:**

- `pnpm build`, `lint`, `deps`, `test:coverage`;
- guard-rail fixtures, e2e;
- `verify --determinism`;
- `hash-50k`/`snapshot-50k` in the container, for information only, since this PR does not touch
  hashing.

## 7. Performance

- **Audit `'off'` (release).** A request costs one extra function call. A read port costs the same.
  The micro-benchmark reports ns per call, wrapped against direct, for information.
- **Audit on (tests).** Each sampled request hashes the stores its owner does not own, twice. This
  is acceptable on small fixtures. Large runs already use `sampleEvery`.

No gated benchmark changes, because hashing and snapshots are not touched.

## 8. Questions for the Technical Director

**T1. Read ports and request ports.**

ADR-032 says the host "wraps each function property" and that "calling a request port from a
query is an error". It does not say how a port is marked as read-only.

- **Proposal:** `exposePorts(impl, { read: [...] })`.
  - Read ports run with no scope of their own, so their writes are charged to the caller. They also
    cost nothing extra when the audit is on.
  - Request ports open a scope.
- **Alternative:** wrap every port as a request. This is simpler, but every read call made under
  `'always'` would hash all foreign stores twice. A write by a read port would also be allowed
  silently, because the owner's own scope permits it.
- **Related.** Domain queries do not exist until PR 4. I propose that PR 1 records the read/request
  split, and that PR 4 adds the "request port called from a query" check along with the query
  registry. That moves the M1 scope line "queries may call only read ports" from PR 1 to PR 4.

**T2. Requests during `init`.**

ADR-032 allows ports "from `init` onward", and PR 8 hires through `economy.hire` during init. Today
`init` is not audited at all. Two ways to handle requests made there:

- **Option a (proposed):** wrap each `mod.init` in `audit.run(mod.name, …)`, the same as handlers.
  - Requests in `init` nest normally.
  - This closes the current gap where foreign writes in `init` go unchecked.
  - `auditedCalls` grows by the number of domains, once per fresh run. Tests assert only `> 0`.
- **Option b:** leave `init` unaudited, and audit a request made outside any frame as its own
  top-level scope.

**T3. Where the micro-benchmark lives.**

- **Proposed:** an ungated `port-call` workload in `tools/bench`, outside the `g0` gate list.
- **Alternative:** a one-off measurement reported in the PR, with no committed code.

**T4. The limitation in §4.1.** Accept and document it, as proposed, or ask for boundary re-hashing.

## 9. Deviations from the plan text, and risks

**Deviations:**

- *Query guard.* "Queries may call only read ports" moves its enforcement to PR 4 (T1), if
  approved.
- *Error type.* `ReentrantRequest` is a `KernelError` (`state`), and `OwnershipViolation` keeps its
  class but gains `scope`. The plan names both types, so this is a refinement, not a change.

There are no other deviations.

**Risks:**

- R2, request-scope semantics. The fixture's two-deep nesting, the violation variants and the
  re-entrancy test cover it, before any real domain depends on it.
- Audit cost under `'always'`. This is limited to small fixtures.
