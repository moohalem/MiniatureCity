# @cityscape/world

L1 immutable world of a city (PHASE_1_ARCHITECTURE.md §5.2, ADR-031): a pedestrian graph,
facilities, at most one bus route, building lots, and the streets for cars. It has no state and no randomness, reads no JSON, and imports only
`@cityscape/kernel`. `worldgen` builds the authored district and the
generated cities with it.

```ts
const r = createWorld(parts); // Result<WorldView, WorldIssue[]>
```

- **`WorldParts`** is plain data. Ids are array positions; positions are in metres.
- **`createWorld`** returns every problem it finds, each with its path (`route.stops[1].at`). Whether all
  nodes are connected is checked last, when nothing else is wrong. The rules are in
  `docs/implementation/phase-1/PR_2_PLAN.md` §4.
- **`WorldView`** copies the parts into `#private` arrays and returns single numbers only, so a world
  cannot change. An index out of range throws `KernelError('range')`.
- **`hash`** is computed once, at creation. `computeHash()` hashes the stored arrays again, for
  integrity checks at the end of a run.

Things to know:

- A lot has the number of its block. The lots of a block together are the block. Points 0 and 1 of a lot are its front.
- A street leads from one crossing to another, and its other points are no crossings. The streets of a world cover all edges, or there are none, and then no cars.
- A world without lots or without streets has the same hash as before there were any.
- An entrance is the pedestrian node where a walk ends. It need not touch the footprint.
- A footprint is only drawn. Crossing sides are not refused.
- Neighbours are visited in the order the edges were given, so edge order is part of the world and of
  its hash.
