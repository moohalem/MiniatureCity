# @cityscape/worldgen

L1 builder of the world from data (PHASE_1_ARCHITECTURE.md, ADR-031). It turns the `district` section of
the `core` data pack into a `WorldView`. Nothing is random: the same district gives the same world hash.

```ts
const r = buildDistrict(district, facilityTypes); // Result<WorldView, WorldIssue[]>
```

- **`districtSchema`** checks the shape of the section. Places, buildings and types are named.
- **`buildDistrict`** turns names into positions, takes each building's capacity from its type, closes
  the bus route, and calls `createWorld`, which checks the rest.
- Issue paths point into the pack, such as `$.sections.district.facilities[3].entrances[0]`. The point
  that closes the route is not in the pack, so a problem there names the route.

The district is in `packs/core/pack.json`. Changing it changes the golden hash in
`packages/sim-host/test/world.test.ts`, and older saves no longer load.
