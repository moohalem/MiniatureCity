# @cityscape/mobility

L2 domain for getting around (PHASE_1_ARCHITECTURE.md §5.2, §7.1, §7.2; ADR-035): it takes people from one
building to another, on foot, by the city's bus, if it has one, or in their car (ADR-040). `citizens`
decides which.

```ts
const mobility = ctx.portsOf<MobilityPorts>('mobility');   // with requires: ['mobility']
mobility.read.options(traveller, facility);                // { walk, bus?, drive? }: how long each way takes from now, in ms
mobility.request.start(traveller, facility, 'bus');        // or 'walk' or 'drive': leaves the building they are in and sets off
mobility.request.start(parent, school, 'walk', [child]);   // with companions
// ... later, on the message journeyArrived{traveller, facility}:
mobility.request.enter(traveller, 'eat');                  // 'admitted' | 'closed' | 'full' | 'notEligible'
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports and the messages `journeyArrived` and `boardingDenied`: all that other domains may import, from `@cityscape/mobility/ports` |
| `route.ts` | `createRoutes(world)`: the shortest route on the pedestrian graph, with remembered distances, and the point at some distance along it |
| `drive.ts` | The `traffic` data of the `core` pack. `createDrives(world, speed)`: how long cars take on empty streets, and which crossing comes next |
| `bus.ts` | The `bus` data of the `core` pack, the timetable, and the best ride between two places |
| `mobility.ts` | The domain: the tables `journey`, `car` and `crossing`, setting off, waiting, riding, driving, arriving and entering |

Things to know:

- **Everybody is in one place:** inside a building (`facilities`), or on a journey, which lasts until `enter`
  lets them in. Use `start` and `enter`, not `leave` and `requestEntry`, to move somebody between buildings.
- **Companions** are where the traveller is until they arrive, also in the bus: a party gets on as a whole or not at all, and
  only the traveller hears `boardingDenied`. On arrival, everybody is on their own again.
  With `enter(traveller, 'eat', [child])`, they go in together or not at all.
- **Somebody who is refused** stays at the entrance. They may try `enter` again or `start` to somewhere else.
- **Walking times** are whole seconds at 1.35 m/s, rounded up, and at least one second.
- **Equally long routes** always give the same choice: the lower node index wins.
- **Distances are remembered:** the first walk from a node calculates how far it is to every other node, and keeps these
  numbers (`PHASE_2_PLAN.md` §6.1). They take 64 MiB at most, belong to one simulation, are in no save and in no hash,
  and never change a route.
- **The path is not stored.** It is found again from the first and last node when somebody asks for a position.
- **Only the first line has a bus** so far. The others get theirs in step 2 of Phase 5.
- **A world without a line** has no bus, and `options` never offers one.
- **Buses are not stored.** They are always on time, so the timetable says where each one is.
- **A bus stops at a stop in one moment:** people get off, then those who waited get on, first come, first served.
  Who comes in the same moment or later takes the next bus.
- **A full bus** sends `boardingDenied` to everybody left behind. They keep their place in the queue, or `start`
  anew from the stop. After the last bus they must do so: nobody may wait for a bus that does not come.
- **`buses`** has every bus on the road, with its position and riders.
- **`options` is exact** unless a bus is full. It never counts on a bus of the next day.

- **A drive:** the driver walks to the building where their car stands, gets in, drives from crossing to crossing, and parks.
  The rules are in `PHASE_4_PLAN.md` §5.1. Nobody has a car until `giveCar`.
- **A crossing** lets one car through every three seconds, first come, first served. So a drive has one event for each
  crossing, and `options` is only exact on empty streets.
- **The way of a car is not stored.** Each crossing gives the next one, always on the fastest way for empty streets.
- **`cars`** has every car on the road. Cars that wait stand in a line. This is only a picture: a line can be longer
  than its street, and then the last cars are on top of each other.

The tests with the real host are in `packages/sim-host/test/{mobility,bus,traffic}*.test.ts`, because a domain may not import
`sim-host`.
