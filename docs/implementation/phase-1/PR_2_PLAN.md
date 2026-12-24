# PR 2 implementation plan: `packages/world` (M2)

**Status:** approved. Reviewed and merged in #25; the owner gave the go on 2026-12-24. The record of the
implementation is PHASE_1_PLAN §6.3.

**Spec:** PHASE_1_PLAN M2 and PR table row 2; ADR-031 (revised, D3); PHASE_1_ARCHITECTURE §5.2.

## 1. Goal

The smallest immutable world that one district needs: a pedestrian graph, facilities and one bus
route, validated and hashed. It has no state, no domain, no JSON and no randomness, and it depends
only on `kernel`. PR 3 builds the real district and connects the world to the host.

## 2. Interface

```ts
/** Plain construction input. Ids are array positions. Lengths and positions are in metres. */
type WorldParts = {
  nodes: readonly { x: number; y: number }[];
  edges: readonly { a: number; b: number }[];             // two-way, straight
  facilities: readonly {
    type: number;                                         // facility type id, an integer >= 0
    footprint: readonly { x: number; y: number }[];
    entrances: readonly number[];                         // pedestrian nodes
    capacity: { staff: number; visitor: number; resident: number; student: number };
  }[];
  route: {
    path: readonly { x: number; y: number }[];
    stops: readonly { at: number; node: number }[];       // `at`: path vertex; `node`: pedestrian node
  };
};

function createWorld(parts: WorldParts): Result<WorldView, readonly WorldIssue[]>;
type WorldIssue = { path: string; message: string };      // e.g. 'facilities[3].entrances[0]'
```

`WorldView` is a class whose arrays are in `#private` fields, so they are private at run time too. It
returns numbers only:

- **graph:** `nodeCount`, `nodeX(n)`, `nodeY(n)`, `forEachNeighbour(n, (node, length) => …)`;
- **facilities:** `facilityCount`, `facilityType(f)`, `capacity(f, role)`, entrances and footprint
  points by count and index;
- **route:** path points and stops by count and index, `stopDistance(s)`, `routeLength`;
- **`hash`:** computed once at creation. `computeHash()` recomputes it, for the
  world integrity check (PHASE_1_VALIDATION, D13).

An index out of range throws `KernelError('range')`.

## 3. Choices that keep it small

- **Edges are straight.** Their length comes from the two node positions. A curved path is more nodes.
- **`world` does not know the pack.** It checks that a facility type is an integer ≥ 0. `worldgen`
  (PR 3) checks that the type exists in `packs/core`.
- **A stop is a vertex of the route's path,** so it lies on the route by construction, and its
  distance along the route is a running sum. A looping route repeats its first point at the end.
- **A footprint is only drawn** (debug map). Nothing computes with it, so the checks stop at a real,
  non-zero shape. Crossing sides are not checked: they would draw oddly but change no behaviour.
- **An entrance is the pedestrian node where people go in and out.** It is a link, not a point on the
  wall: it may lie on the boundary or on the path beside the building. A walk ends at that node, and
  no walk from the node to the footprint is simulated. So `world` checks no distance between them;
  the author of the district places them sensibly.
- **Validation happens inside `createWorld`.** There is no separate `validateWorld`: nothing needs to
  validate a world that already exists.
- **Not included:** spatial indexes, serialization, roads, zones, parcels, a road graph for the bus, a
  shortest-path function (mobility, PR 7).

## 4. Validation

- Numbers are finite; ids are whole numbers in range.
- No edge joins a node to itself, has zero length or appears twice.
- All pedestrian nodes are connected.
- A footprint has at least 3 points, all different, and its area is finite and not zero. The last point joins
  back to the first, which is not repeated. Either direction around is accepted.
- A facility has at least 1 entrance, and no entrance is listed twice.
- Capacities are whole numbers ≥ 0, with at least one above 0.
- The route path has at least 2 points. The distance along it stays finite and grows at every point, so
  no two consecutive points are the same.
- The route has at least 2 stops. Their path indexes are in range and strictly increasing.
- A stop's path point and its pedestrian node have exactly the same coordinates, so passengers can
  walk to it.

## 5. Files

- `packages/world`: `package.json`, `tsconfig.json`, `README.md`, `src/index.ts`, `src/world.ts`,
  `test/world.test.ts`.
- `tsconfig.json` and the coverage thresholds list the package.
- The dependency rule `world → kernel` already exists.

## 6. Tests

1. A small hand-built world: neighbours, lengths, capacities, stop distances.
2. One failing world per rule in §4, with the reported path.
3. The hash is stable, changes with every field, and equals a committed golden value.
4. Changing `parts` after creation changes nothing.
5. No public member returns an array or a typed array.

Plus the usual full checks.

## 7. Differences from the approved docs

PR 2 updates these lines when it lands:

1. **`validateWorld` and `hashWorld`** are listed as functions. Here they are part of `createWorld` and
   `WorldView`.
2. **"Capacities are positive"** becomes "≥ 0, at least one above 0": a home has no students, and a
   shop has no residents.
3. **"Every entrance reaches every other"** becomes "all pedestrian nodes are connected". It is one
   simple walk over the graph, it also covers the bus stops, and it rejects stray nodes.
