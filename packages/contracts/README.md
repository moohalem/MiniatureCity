# @cityscape/contracts

Shared vocabulary (ARCHITECTURE.md §5, PHASE_0_PLAN T5.1): domain names, same-time order
classes and closed registries of kinds. Domains use it to talk about each other's events, messages
and commands without importing each other. It also holds the contract that every domain implements.
Imports `@cityscape/kernel`, and only types from `@cityscape/data` and `@cityscape/world` (§5 rule 4);
none of them imports `contracts`. **Defines no domain-specific kinds**:
each domain declares its own with the builders below.

## The domain contract (`domain.ts`, `micro.ts`, `config.ts`)

`DomainModule`, `RegisterContext` and the types they mention, `MicroParticipant`, `SimConfig`, and
`CORE_PACK_ID`. They are here, and not in `sim-host` that implements them, because every domain needs them
and `sim-host` imports the domains. `sim-host` exports the same names.

## Domains and order classes (`domains.ts`)

| Export | Meaning |
| --- | --- |
| `DOMAIN_ORDER` | Frozen `{ environment: 0, cityevents: 10, emergency: 20, facilities: 30, economy: 40, citizens: 50, mobility: 60 }` (SIMULATION §3.3) |
| `DomainName` | `keyof typeof DOMAIN_ORDER`: the closed union of production domains |
| `CITY_DOMAINS` | `DomainTable<DomainName>` built from `DOMAIN_ORDER` |
| `defineDomains(spec)` | Builds a validated, frozen `DomainTable` (test tables such as the toy domain use it) |
| `HOUSEKEEPING_ORDER` (1000), `MAX_DOMAIN_ORDER` (999) | Orders ≥ 1000 belong to the host (plan D4) |
| `NAME_PATTERN` | `/^[a-z][A-Za-z0-9_]*$/`, the kernel's name rule |

`DomainTable<D>`: `names` (ascending order class), `orderOf(name)`, `has(name)` (own-property type
guard). `defineDomains` throws `KernelError('range')` for an empty table, a bad name or an order that
is not an integer in 0..999, and `KernelError('state')` when two domains share an order (same-time
order must be total).

## Kind registries (`kinds.ts`)

| Space | Builder | Identity | Feeds |
| --- | --- | --- | --- |
| `event` | `eventKinds(owner, { name: id })` | explicit u16 id → `EventKind` | kernel scheduler; ids are stored in snapshots |
| `stream` | `streamIds(owner, { name: id })` | explicit u32 id → `StreamId` | keyed RNG (plan §4.3: two domains cannot collide) |
| `message` | `messageKinds<M>()(owner, names)` | name; payload map `M` as a type | kernel `MessageBus<M>` |
| `command` | `commandKinds(owner, names)` | name | kernel `CommandQueue` `kinds` list |

- Numeric ids are chosen by the owning domain, never assigned in registration order, so they stay
  stable when another domain adds kinds. All domains of a run share one id space, so a city domain
  numbers its events and streams from 100 × its order class + 1 (`facilities`: 3001, 3002, …).
- `messageKinds` is curried so the payload map is an explicit type argument and only its keys are
  accepted as names (compile error otherwise).
- Builders throw `KernelError('range')` for invalid names, owners or ids, and `KernelError('state')`
  for a name or id declared twice in one set. Sets are frozen.

`KindRegistry<D>(domains)` collects every set of a run:

- `add(set)`: all or nothing, and every entry is re-validated (a hand-built set gets the builders' checks). Unknown owner, bad name or id range → `range`; two entries of the set with one name or id, a name already registered in the same space,
  or an id already used in the same space → `state` (the message names both owners). The same name
  may exist in different spaces.
- `seal()`: idempotent; any `add` afterwards → `state`.
- Lookups: `get(space, name)`, `byId(space, id)`, `ownerOfEvent(id)` (routing a scheduled event).
- `list(space)`, `commandNames()`: sorted (ids ascending; names by owner order class, then name), so
  they do not depend on registration order.

Wiring the registry into the kernel's `MessageBus`, `CommandQueue` and scheduler is the host's job
(PR G, T6.1). The kernel is unchanged by this package.
