# @cityscape/mobility

L2 domain for getting around (PHASE_1_ARCHITECTURE.md §5.2, §7.1; ADR-035): it takes people from one building
to another. For now everybody walks; the bus follows in PR 10.

```ts
const mobility = ctx.portsOf<MobilityPorts>('mobility');   // with requires: ['mobility']
mobility.request.start(traveller, facility);               // leaves the building they are in and sets off
// ... later, on the message journeyArrived{traveller, facility}:
mobility.request.enter(traveller, 'eat');                  // 'admitted' | 'closed' | 'full' | 'notEligible'
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports and the `journeyArrived` message: all that other domains may import, from `@cityscape/mobility/ports` |
| `route.ts` | The shortest route on the pedestrian graph, and the point at some distance along it |
| `mobility.ts` | The domain: the `journey` table, setting off, arriving and entering |

Things to know:

- **Everybody is in one place:** inside a building (`facilities`), or on a journey, which lasts until `enter`
  lets them in. Use `start` and `enter`, not `leave` and `requestEntry`, to move somebody between buildings.
- **Somebody who is refused** stays at the entrance. They may try `enter` again or `start` to somewhere else.
- **Walking times** are whole seconds at 1.35 m/s, rounded up, and at least one second.
- **Equally long routes** always give the same choice: the lower node index wins.
- **The path is not stored.** It is found again from the first and last node when somebody asks for a position.

The tests with the real host are in `packages/sim-host/test/mobility*.test.ts`, because a domain may not import
`sim-host`.
