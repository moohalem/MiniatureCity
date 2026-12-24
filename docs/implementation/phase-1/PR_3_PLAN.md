# PR 3 implementation plan: the district and the host's world (M2)

**Status:** plan for Technical Director review. No code is written before it is approved and the owner
gives the go.

**Spec:** PHASE_1_PLAN M2 and PR table row 3; ADR-031 (revised, D3); PHASE_1_ARCHITECTURE §1.

## 1. Goal

One authored district, built from data into a `WorldView`, and a host that gives that world to the
domains and checks it on load. No domain uses it yet: `facilities` (PR 4) is the first.

## 2. The data: `packs/core/pack.json`

One pack, version `0.1.0`, with two sections. `worldgen` owns both schemas.

```jsonc
"facilityTypes": [
  { "id": "cafe", "capacity": { "staff": 3, "visitor": 20, "resident": 0, "student": 0 } }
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

- **Names instead of numbers,** so the file can be edited by hand. The world still uses array
  positions, in file order.
- **Lists, not objects keyed by name.** The pack hash ignores the order of object keys, so with keyed
  objects two files with one pack hash could give two different worlds.
- **A stop in the route is a node name.** Its coordinates come from the node, so the two cannot differ.
- **Capacity comes from the facility type.** There is no override per building until one is needed.
- PR 4 adds activities and opening hours to `facilityTypes`.

**Content.** About 1.8 × 0.4 km: enough homes for about 100 people, one school, two offices, three
shops and a café; one looping bus route. It includes a street that is not at a right angle, a junction
of three paths, and a footpath that follows no street (ADR-030).

## 3. `packages/worldgen`

```ts
const corePackSections = { facilityTypes, district };     // Zod schemas, for definePackSchema
function buildDistrict(sections): Result<WorldView, readonly WorldIssue[]>;
```

`buildDistrict` looks up the names, makes `WorldParts` and calls `createWorld`. It reports an unknown or
repeated name itself. An issue from `createWorld` keeps its message, and its path becomes the path in the
pack, so the author can find it (`$.sections.district.facilities[3].entrances[0]`).

The new dependency edge is `worldgen → data`: for the types of a loaded pack and the shared path style.
Zod is already used by `data` and is pinned; `worldgen` uses the same version. No new library.

## 4. The host

- `SimulationOptions.world?: WorldView`, for fresh runs and for restores.
- `RegisterContext.world`: throws `KernelError('state')` when the run has no world, so domains need no
  "is there a world" checks. The toy and shell runs have none and do not change.
- `save` writes `world.hash` to the header, or 0 without a world.
- `restore` refuses a snapshot whose `worldHash` differs, with `incompatible`.

The snapshot format does not change: the header already has `worldHash`.

## 5. Tests

1. **Template errors:** unknown and repeated names, a wrong shape, and an issue from `createWorld`, each
   with its path in the pack.
2. **Golden district hash** in Node, and the same value in Chromium (one small test in the existing
   `chrome-determinism` tool).
3. **District content:** the building counts of §2, and room for at least 100 residents.
4. **Host,** using the toy domain and the district:
   - a domain reads `ctx.world`; without a world, reading it throws;
   - save, restore and continue gives the same minute hashes;
   - restore with a changed district, or with no world, is refused;
   - `computeHash()` at the end of the run equals `hash`.
5. **Dependency fixtures:** `worldgen → data` passes; `world → data` still fails.

Plus the usual full checks. The determinism run and its golden values must not change.

## 6. Differences from the approved docs

PR 3 updates these lines when it lands:

1. **The caller builds the world, not the host.** The docs say that the host builds it before `register`.
   Passing it in is one option instead of a builder hook, and it keeps `worldgen` out of the
   simulation core. The guarantee is the same: a restore with a different world is refused.
2. **`createCityModules` moves to PR 4.** In PR 3 it would return an empty list, and the host needs at
   least one module. PR 4 brings the first one.

## 7. Not included

Apps and the command line stay as they are. Also not included: random generation, larger districts,
storing the world in snapshots, opening hours, activities, the bus timetable, and any drawing of the map.
