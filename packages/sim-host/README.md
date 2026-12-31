# @cityscape/sim-host

L3 simulation host (ARCHITECTURE.md §6.10; SIMULATION_DESIGN.md §2.2, §3.3, §6, §8; PHASE_0_PLAN
T6.1, T6.3, T6.4). It composes domain modules on top of the kernel, runs the advance loop, owns
housekeeping, hashing, snapshots and the command log, and paces the run against a wall clock.
Imports `kernel`, `contracts`, `data` and `protocol`, `world` and `worldgen` to build the world, and the
city's domains (the toy domain lives in `@cityscape/testkit`).

## Files

| File | Contents |
| --- | --- |
| `city.ts` | `createCityModules()`: the city's domains in construction order, new for each simulation. `loadCity(packText, seed, choice?)`: all that a run of the city needs, for `startWorker` or `createSimulation`. `choice` is a character and a size of the `cities` pack; without it, the run has the authored district |
| `city-queries.ts` | `cityQueries(pack)`: what a page can ask about the city |
| `config.ts` | `SimConfig` (format 1; the type is in `contracts`): seed u32, size preset, fidelity, start day of week, pinned data packs `{id, version, hash}`, feature flags, per-domain settings, and optionally the generated `city` (character and generator version). `validateSimConfig` (paths in errors, frozen copy), `simConfigText` (canonical JSON), `simConfigIdentity` (xxHash32 of it), `defaultSimConfig` |
| `world.ts` | `corePackSchema`, `citiesPackSchema`, and the builder of the run's world from these packs |
| `simulation.ts` | `Simulation` (`createSimulation` / `restoreSimulation`): composition, `advanceTo`, housekeeping, state hash, `submit`, `save`, telemetry, invariant sampling |
| `pacing.ts` | `Pacer`: owed/backlog model, speed presets, pause/resume, achieved speed, "speed limited" |
| `host.ts` | `PacedHost`: one `Simulation` + `Pacer` + save slots behind `protocol.validateCommand`; `WallClock` and `SaveSlots` are injected |
| `node-host.ts` | `NodeHost`: `PacedHost` on Node timers and `performance.now()` |
| `run-record.ts` | Run records (PR H): NDJSON hash history of a run (header with config, config id, `reproduce` arguments; one checkpoint per minute, detailed every n minutes; end line); `parseRunRecord` validates strictly with line numbers |
| `worker-host.ts` | `WorkerHost` (PR I): a `PacedHost` in a Web Worker, talking only through the protocol's worker channel; frames, command results, inspection queries, fatal errors, `runUntil` harness mode |
| `worker-entry.ts` | `startWorker(opts)`: starts a `WorkerHost` on the worker's global scope |
| `worker-client.ts` | `WorkerClient` (PR I): the page-thread end of the channel; typed promises for commands and queries, `onFrame`, `onError` |

The contract that domains implement (`DomainModule`, `RegisterContext`, `MicroParticipant`) is in
`@cityscape/contracts`, so that domains can import it. This package exports the same names.

## Ports between domains (ADR-032)

```ts
export type VenuePorts = {                       // `type`, not `interface`
  read: { count(spot: number): number };
  request: { enter(spot: number): void };
};
// venue.register(ctx)
ctx.exposePorts<VenuePorts['read'], VenuePorts['request']>({ read: { count }, request: { enter } });
// visitor.register(ctx), with requires: ['venue']
const venue = ctx.portsOf<VenuePorts>('venue');  // call from init() on
```

- **Read ports** run read-only in every audit mode: no store writes (their own domain's included), no
  request ports, no `send`, no scheduler changes (`ReadOnlyViolation`). They may be called anywhere
  after construction.
- **Request ports** run in the owner's scope of the ownership audit, synchronously, from a handler or
  `init` only. Messages they send wait for the flush. Calling back into a domain on the active chain
  throws `ReentrantRequest`; since `requires` is acyclic, that takes a callback argument or a port
  passed between domains.
- `exposePorts` works once per domain, in `register()`. `portsOf` reaches only domains in `requires`.
- `init` is audited like a handler. State in extra chunks is outside the audit and the write guards.

## The world (ADR-031, ADR-038)

A run whose data packs include `core` has a world. Load the pack with `corePackSchema`, pin it in the
config and pass it in `packs`, as with any pack:

```ts
const pack = loadPack(text, corePackSchema);     // packs/core/pack.json
createSimulation(config, modules, { packs: [pack.value] });
```

- The host builds the world before any domain registers, for a new run and for a load alike. There is
  no other way to supply one. An invalid district throws `KernelError('range')`.
- Domains read it from `ctx.world` in `register()`. Without the `core` pack that throws
  `KernelError('state')`, and `Simulation.world` is `undefined`.
- **A generated city:** `config.city` names the character and the generator version, `config.sizePreset` the size, and
  `packs` has the `cities` pack too. An unknown name or another generator version throws `KernelError('range')`. A
  save from another generator version is refused with both versions named. Domains must not read `config.city`.
- A snapshot stores only the world's hash. A load builds the world again and refuses a different one.

## The advance loop (SIMULATION §3.3)

`advanceTo(target, budget)` processes instants until `now = target` or the budget runs out. Each
instant `t = min(next event, next grid point if a micro participant is active, next command, target)`:

0. commands due at `t` (stamped `applyAt = now + 1`, D1), in `cseq` order;
1. on grid instants with an active participant: `step(t)` for each, in registration order;
2. events at `t` in passes by `(order, seq)`; events scheduled at `t` during a pass run in the next
   pass; messages are flushed after each pass;
3. after `MAX_SAME_TIME_PASSES` (8) passes the loop returns to the top at the same `t` (no time
   passes); more than `MAX_PASSES_PER_INSTANT` (100,000) → `KernelError('overflow')`;
4. `resolveBoundaries(t)` for micro participants on grid instants;
5. when the instant is complete and the housekeeping event fired in it: minute hash, invariant
   sampling (D4).

The budget is checked only between complete instants, so a run stops at the same boundaries a
snapshot may be taken at. Empty instants (pacing targets) move the clock and nothing else.

## Hashing, snapshots, command log

- State hash = kernel `hashState` over every store plus contributors `scheduler`, `bus`,
  `commands`, `clock` (`now` only) and one per extra chunk (xxHash32 of its bytes).
- Extra chunks get ids `storeChunkId(domainIndex, 0xff00 + i)`; store ids from `0xff00` are reserved.
- `save()` refuses during an instant; capture changes nothing. The header carries the canonical
  config, pack refs, `worldHash` (0 without a world), seed, state hash, `now`, micro steps. `includeLog` adds the
  `cmdlog` chunk.
- `restoreSimulation` builds the modules fresh (no `init`), restores kernel chunks and extra chunks
  all-or-nothing, and refuses with `SnapshotError`: `incompatible` (other config text, packs or world,
  missing/other-version extra chunk), `malformed` (extra chunk rejects its bytes), `hash-mismatch`.
- Host `save`/`load` never enter the command log. The log runs from the start of the run; a load
  continues the log stored in the snapshot. Replay = `createSimulation(config, modules, { replay: log })`.
- While `PacedHost` saves or loads, domain commands, `save` and `load` get `busy` (nothing queued or
  logged); time control stays available.

## Diagnostics (PR H)

`hashDetail()` breaks the state hash down: per domain, per host contributor, per store (a summary
hash) and per segment (each data column, then the structural segments). Read-only, also allowed
from `onMinute`. `apps/headless` writes it into run records and `tools/determinism-diff` compares it.
`index.ts` also re-exports the few kernel values an application needs (`simTime`, `MINUTE`,
`HOUR`, `DAY`, `CommandLog`, `commandLogFromNdjson`), because apps may import only sim-host.

## Browser hosting (PR I, ADR-003)

The simulation runs in a module Web Worker; the page thread holds only a `WorkerClient`. A worker
script is two lines:

```ts
import { defaultSimConfig, startWorker } from '@cityscape/sim-host';
startWorker({ config: defaultSimConfig(1), modules: () => [/* domain modules */] });
```

and the page:

```ts
const client = new WorkerClient(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), { onFrame, onError });
const ready = await client.ready;                  // configId, commandKinds, queryKinds, speed, paused
await client.command({ k: 'setSpeed', speed: 600 }); // { ok: true, outcome } or { ok: false, error }
await client.query('host.minuteHashes', { from: 0 }); // QueryResponse
```

- Messages are the envelopes in `protocol/src/channel.ts` (plan §9.7 J1); both ends validate.
- The worker runs a slice every `sliceMs` (8) wall ms with a 6 ms budget and posts a frame (24-byte
  header) whenever game time or achieved speed changed, and right after time control or a load.
- Queries (read-only, work while paused and after a failure): `host.config`, `host.telemetry`,
  `host.stateHash`, `host.hashDetail {level: domains|stores|columns}`, `host.minuteHashes {from}`
  (the last `minuteHistory` minute checkpoints, default 1440; a load clears them).
- `WorkerHostOptions.queries` adds questions, by kind. `cityQueries(pack)` has those about the city (ADR-036):
  `city.map` (footways, buildings and how many people or cars they hold, lines with their stops, and the streets, lots and measurements of a generated city), `city.now` (open places, people inside and in the queue, travellers, how many wait at each stop, cars, which car is in which space of a car park,
  buses and trains), `city.moves {since}` (what everybody and everything outside of the buildings does from which moment on, for the 3D view: all of it, or what became known since that time), `city.citizen {citizen}`, `city.money {facility}` (what a business has, and what it got and paid last week, or the city itself without `facility`), and `city.stop {stop}` (when the next buses come to a stop by the timetable). They use the domains' read ports, which `Simulation.readPorts(domain)` gives.
- A throw while building or advancing stops the worker: `error {fatal: true}`; later commands get
  `stopped`; queries still answer. The client rejects pending commands and reports `onError`.
- `shutdown` → `closed` (last message); the client then terminates the worker.
- `runUntil` (harness use): simulate unpaced to exactly that game time, then pause.

## Pacing (SIMULATION §2.2)

`owed += wallElapsed × speed`; `target = now + floor(min(owed, maxBacklog))`; `advanceTo(target,
budget)`; `owed −= advanced`; `owed > maxBacklog` → clamp and report "speed limited".
`maxBacklog = speed × 250` wall ms. Achieved speed = game ms / wall ms over the last 1000 wall ms.
Pause sets `owed = 0` (no catch-up). Speeds are the protocol presets 1, 5 (default), 30, 120, 600.
`PacedHost` slice budget defaults to 6 wall ms; `NodeHost` runs a slice every 8 ms.

Wall time is read only through `WallClock` in `host.ts` and the host adapters. The lint rule
`cityscape/sim-host-core` applies the deterministic-package bans (wall clock, `Math.random`, host
timers, transcendental `Math`, raw `Map`/`Set`) to every file in `src/` except the host adapters
(`node-host.ts`, `worker-host.ts`, `worker-entry.ts`). `worker-client.ts` stays under the rules.
