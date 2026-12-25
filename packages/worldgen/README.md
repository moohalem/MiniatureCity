# @cityscape/worldgen

L1 builder of worlds. It turns the `district` section of the `core` data pack into a `WorldView` (ADR-031), and it generates
cities from the `cities` pack (ADR-038).

## The authored district

Nothing is random: the same district gives the same world hash.

```ts
const r = buildDistrict(district, facilityTypes); // Result<WorldView, WorldIssue[]>
```

- **`districtSchema`** checks the shape of the section. Places, buildings and types are named.
- **`buildDistrict`** turns names into positions, takes each building's capacity from its type, closes
  the bus route (an empty one means no bus), and calls `createWorld`, which checks the rest.
- Issue paths point into the pack, such as `$.sections.district.facilities[3].entrances[0]`. The point
  that closes the route is not in the pack, so a problem there names the route.

The district is in `packs/core/pack.json`. Changing it changes the golden hash in
`packages/sim-host/test/world.test.ts`, and older saves no longer load.

## Generated cities

```ts
const r = generateCity(character, size, seed); // Result<WorldView, WorldIssue[]>
```

The method is in `docs/implementation/phase-2/PHASE_2_PLAN.md` §4: every city is a chessboard that is bent.

| File | Contents |
| --- | --- |
| `characters.ts` | The schemas of `packs/cities`: characters (pattern, block, share of four-way junctions) and sizes |
| `city.ts` | The generator, and `GENERATOR_VERSION` |
| `checks.ts` | `checkStreets(world)`: crossings without a junction, streets too close to each other, sharp corners, dead ends. `checkLots(world)`: lots turned over or folded, and lots without a street at their front |
| `measure.ts` | `measureCity(world)`: real size, length of the streets, blocks, junctions and lots |

- The same character, size and seed always give the same world, in Node and in every browser. The golden hashes are in
  `test/city.test.ts`.
- **A change that alters an existing city needs a new `GENERATOR_VERSION`.** Saves of older versions are then refused.
- The checks and measurements see only the finished world, so they also find mistakes in the generator.
- A generated city has streets and empty lots: no buildings and no bus yet (PR 5).
