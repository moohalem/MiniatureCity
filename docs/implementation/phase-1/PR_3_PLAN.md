# PR 3 implementation plan: the district and the host's world (M2)

**Status:** plan for Technical Director review. No code is written before it is approved and the owner
gives the go.

**Spec:** PHASE_1_PLAN M2 and PR table row 3; ADR-031 (revised, D3); PHASE_1_ARCHITECTURE §1.

## 1. Goal

One authored district in a data pack, and a host that builds its world, gives it to the domains and
checks it on load. No domain uses it yet: `facilities` (PR 4) is the first.

## 2. The data: `packs/core/pack.json`

One pack, id `core`, version `0.1.0`, with two sections. `facilities` owns the schema of `facilityTypes`,
and `worldgen` owns the schema of `district` (ADR-025).

```jsonc
"facilityTypes": [
  { "id": "cafe", "capacity": { "staff": 4, "visitor": 20, "resident": 0, "student": 0 } }
],
"district": {
  "nodes": [{ "id": "park-gate", "x": 120, "y": 40 }],
  "edges": [["park-gate", "main-2"]],
  "facilities": [
    { "id": "corner-cafe", "type": "cafe", "footprint": [[100, 50], [112, 50], [112, 60]], "entrances": ["main-2"] }
  ],
  "route": [{ "stop": "main-1" }, [300, 0], { "stop": "main-9" }]
}
```

- **Names instead of numbers,** so the file can be edited by hand. The world uses array positions, in
  file order: node 0 is the first node, and facility type 0 is the first entry of `facilityTypes`. Later
  domains rely on this to find a facility's name and type in the pack.
- **Lists, not objects keyed by name.** The pack hash ignores the order of object keys, so with keyed
  objects two files with one pack hash could give two different worlds.
- **A stop in the route is a node name.** Its coordinates come from the node, so the two cannot differ.
- **The route is always a loop.** The builder adds the way back to the first point. The file does not
  repeat that point, so the first stop cannot be counted twice by accident.
- **Capacity comes from the facility type.** There is no override per building until one is needed.

**Content.** About 1.8 × 0.4 km: homes, one school, two offices, three shops, a café, and a bus route. It
includes a street that is not at a right angle, a junction of three paths, and a footpath that follows
no street (ADR-030). It has room for what PR 6 will place there (100 ± 5 citizens):

| Room for | At least | Why |
| --- | --- | --- |
| Residents | 120 | Households must fit whole into a home, so some places stay empty |
| Staff | 60 | Every worker gets a job |
| Students | 30 | Every student gets a seat |

These numbers are a first estimate. PR 6 may change them, with a new pack version.

## 3. The packages

**`packages/facilities`** starts with one thing: the `facilityTypes` schema (id and capacity per role). It
refuses a repeated id and a type with room for nobody. PR 4 adds activities, opening hours and the domain
itself. Starting the package now means the schema has its permanent owner from the first day.

**`packages/worldgen`** has the `district` schema and the builder:

```ts
function buildDistrict(
  district: District,
  types: readonly { id: string; capacity: Record<CapacityRole, number> }[],
): Result<WorldView, readonly WorldIssue[]>;
```

`types` is a plain parameter with only what the builder needs, because `worldgen` may not import
`facilities`. The host passes the parsed `facilityTypes`.

Problems are found in three steps, and each step runs only if the one before found nothing:

1. **`loadPack`** (exists) checks the shape, with the two schemas.
2. **`buildDistrict`** looks up the names, and reports every unknown or repeated one.
3. **`createWorld`** (PR 2) checks the geometry. The builder only rewrites its paths to match the file:
   it adds `$.sections.district.` in front, and `route.path` and `route.stops` both become `route`. An
   issue on the closing point, which is not in the file, is reported on `route` itself.

So every issue points into the pack, for example `$.sections.district.facilities[3].entrances[0]`.

**Dependencies.** `worldgen → data` is the only new edge, as accepted in ADR-031; `worldgen` uses it for the
path format. The host may already import `facilities` and `worldgen`. Both packages import Zod directly, at
the version `data` already pins. No new library.

## 4. The host

The host builds the world, before any domain registers. There is no option to pass one in.

- **`corePackSchema`** in `sim-host` puts the two section schemas together. Callers load the pack with it
  and pass it in `packs`, as today.
- **A run with the `core` pack has a world.** The constructor checks the pack against its pinned hash (as
  today), builds the world, then registers the domains. Fresh runs and restores use the same constructor,
  so a restore rebuilds the world. If the district is invalid, it throws a `KernelError` that lists the
  issues, like other invalid packs. The host reads both sections through their schemas, so a `core` pack
  loaded with some other schema is refused too.
- **A run without the `core` pack has no world.** The toy and shell runs do not change.
- **`RegisterContext.world`** throws `KernelError('state')` when the run has no world, so domains need no
  "is there a world" checks. `Simulation.world` is `undefined` in that case.
- **`save`** writes `world.hash` to the header, or 0 without a world.
- **`restore`** refuses a snapshot whose `worldHash` differs, with `incompatible`.

**What each check catches.** An edited pack is already refused today: its hash is pinned in `SimConfig`,
which must match the snapshot. The world hash catches what that cannot see: the same pack giving a
different world because the builder changed.

The snapshot format does not change: the header already has `worldHash`.

## 5. Tests

1. **Schemas:** a wrong shape, a repeated type id and a type with room for nobody are refused.
2. **Builder errors,** each with its path in the pack: unknown and repeated names, and a `createWorld`
   issue in a facility and in the route. The same district gives the same hash twice.
3. **The real district:** the building counts and the minimum room of §2.
4. **Host,** with a small test domain and the `core` pack:
   - the domain reads `ctx.world` in `register`; without the pack, reading it throws;
   - save, restore and continue gives the same minute hashes as an uninterrupted run;
   - restore is refused with an edited pack, and separately with the same pack when the snapshot's
     `worldHash` is another one (the test rewrites the header);
   - `computeHash()` at the end of the run equals `hash`.
5. **Golden district hash** in Node, and the same value in Chromium: one small test in the existing
   `chrome-determinism` tool, where the page creates a run with the `core` pack and returns the hash.
6. **Dependency fixtures:** `worldgen → data` passes; `world → data` still fails.

Plus the usual full checks. Existing golden values must not change.

## 6. Corrections to the approved docs

Made in the same PR as this plan:

1. **`facilities` owns `facilityTypes`.** The table in PHASE_1_PLAN §4 gave it to `worldgen`, which
   contradicted ADR-025.
2. **`createCityModules` moves to PR 4.** In PR 3 it would return an empty list, and the host needs at
   least one module.

The PR 3 code adds the `worldgen → data` arrow to `ARCHITECTURE.md` §5.1, together with the rule itself.

## 7. Not included

Apps and the command line stay as they are. Also not included: random generation, larger districts,
storing the world in snapshots, the bus timetable, and any drawing of the map.
