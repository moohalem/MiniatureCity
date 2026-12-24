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

## 3. `packages/worldgen`

```ts
const coreSections = { facilityTypes, district };         // Zod schemas, for definePackSchema
function buildDistrict(sections: PackSections<typeof coreSections>): Result<WorldView, readonly WorldIssue[]>;
```

Problems are found in three steps, and each step runs only if the one before found nothing:

1. **`loadPack`** (exists) checks the shape. The schema also refuses a facility type with room for nobody.
2. **`buildDistrict`** looks up the names, and reports every unknown or repeated one.
3. **`createWorld`** (PR 2) checks the geometry. The builder only rewrites its paths to match the file:
   it adds `$.sections.district.` in front, and `route.path` and `route.stops` both become `route`. An
   issue on the closing point, which is not in the file, is reported on `route` itself.

So every issue points into the pack, for example `$.sections.district.facilities[3].entrances[0]`.

**Dependencies.** The new edge is `worldgen → data`, as accepted in ADR-031. The source uses it for the
section type and the path format; the tests use it to load the pack. `worldgen` also imports Zod directly,
at the version `data` already pins (ADR-025: each package owns its section schemas). No new library.

## 4. The host

- `SimulationOptions.world?: WorldView`, for fresh runs and for restores. The worker host already uses
  one set of options for both, so it needs no change.
- `RegisterContext.world` throws `KernelError('state')` when the run has no world, so domains need no
  "is there a world" checks. The toy and shell runs have none and do not change.
- `save` writes `world.hash` to the header, or 0 without a world.
- `restore` refuses a snapshot whose `worldHash` differs, with `incompatible`.

**What each check catches.** An edited pack is already refused today: its hash is pinned in `SimConfig`,
which must match the snapshot. The world hash catches what that cannot see: the same pack giving a
different world because the builder changed, or a caller passing the wrong world.

The snapshot format does not change: the header already has `worldHash`.

## 5. Tests

1. **Template errors,** each with its path in the pack: a wrong shape, a type with room for nobody,
   unknown and repeated names, and a `createWorld` issue in a facility and in the route.
2. **Golden district hash** in Node, and the same value in Chromium: one small test in the existing
   `chrome-determinism` tool, which passes the pack text to the page.
3. **District content:** the building counts and the minimum room of §2.
4. **Host,** with a small test domain and the real district:
   - a domain reads `ctx.world`; without a world, reading it throws;
   - save, restore and continue gives the same minute hashes as an uninterrupted run;
   - restore is refused with an edited pack, with the same config but another world, and with no world;
   - `computeHash()` at the end of the run equals `hash`.
5. **Dependency fixtures:** `worldgen → data` passes; `world → data` still fails.

Plus the usual full checks. Existing golden values must not change.

## 6. Differences from the approved docs

PR 3 updates these lines when it lands, together with the `worldgen → data` arrow in `ARCHITECTURE.md` §5.1:

1. **The caller builds the world, not the host.** The docs say that the host builds it before `register`.
   Passing it in is one option instead of a builder hook, and it keeps `worldgen` out of the simulation
   core. The cost: on a fresh run, the host cannot tell that a caller passed a world from another pack. So
   one function will build the world and the modules together, from PR 4 on, and the apps use only that.
2. **`createCityModules` moves to PR 4.** It becomes that function. In PR 3 it would return an empty list,
   and the host needs at least one module.

## 7. Not included

Apps and the command line stay as they are. Also not included: random generation, larger districts,
storing the world in snapshots, the bus timetable, and any drawing of the map. PR 4 adds activities and
opening hours to `facilityTypes`, and its plan settles how `facilities` reads them, because `facilities`
may not import `worldgen`.
