# @cityscape/mobility

L2 domain for getting around (PHASE_1_ARCHITECTURE.md §5.2, §7.1, §7.2; ADR-035): it takes people from one
building to another, on foot, by the city's buses and trains (ADR-041), or in their car (ADR-040). `citizens`
decides which.

```ts
const mobility = ctx.portsOf<MobilityPorts>('mobility');   // with requires: ['mobility']
mobility.read.options(traveller, facility);                // { walk, ride?, drive? }: how long each way takes from now, in ms
mobility.request.start(traveller, facility, 'ride');       // or 'walk' or 'drive': leaves the building they are in and sets off
mobility.request.start(parent, school, 'walk', [child]);   // with companions
// ... later, on the message journeyArrived{traveller, facility, ...}:
mobility.request.enter(traveller, 'eat');                  // 'admitted' | 'closed' | 'full' | 'notEligible'
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports and the messages `journeyArrived`, `boardingDenied` and `boarded`: all that other domains may import, from `@cityscape/mobility/ports` |
| `route.ts` | `createRoutes(world)`: the shortest route on the pedestrian graph, with remembered distances, and the point at some distance along it |
| `drive.ts` | The `traffic` data of the `core` pack. `createDrives(world, speed)`: how long cars take on empty streets, and which crossing comes next |
| `parking.ts` | `createParking(…)`: the car parks near each building, and which of their spaces are free. It is counted from the table `car`, and not saved |
| `lines.ts` | The data of the lines, from the section `transport` of the `cities` pack or `bus` of the `core` pack, and the timetable |
| `ways.ts` | `createWays(lines, routes)`: the best way by public transport, with one change at most |
| `vehicles.ts` | `createVehicles(…)`: buses and trains on their way from stop to stop, with the table `vehicle` |
| `rescue.ts` | `createRescue(…)`: the fire engines on their way to a building that an event closed, and back, with the table `rescue` |
| `moves.ts` | `createMoves(…)`: what everybody and everything outside of the buildings does, and what they did in the last moments, for the 3D view. It is not part of the state |
| `rain.ts` | `createRain(…)`: how somebody on foot without an umbrella goes on in the rain: hurry to a roof, wait there, hurry on |
| `mobility.ts` | The domain: the tables `journey`, `car`, `crossing` and `weather`, the command `setRain`, setting off, waiting, riding, driving, arriving and entering |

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
- **A world without a line** has no buses, and `options` never offers a ride.
- **A ride** is a walk, a bus or a train, for some a change with another short walk and a second one, and a walk. `options` offers it only if
  it saves `mustSave` against walking: five minutes in a city, nothing in a town or the district.
- **Every trip starts on time.** A bus then drives from crossing to crossing in the same lines as the cars, and can be late. A train is never late.
  The bus of the district is not either, because the district has no streets.
- **A bus stops behind its crossing** (`PHASE_7_5_PLAN.md` §5.2), with all of it clear of the zebra crossing, and further on where several lines stop. `createJunctions` calculates this place, and nothing else does. `busStops()` gives all of them.
- **Nobody leaves too early:** a bus that is early waits at its stop, and opens its doors at the time of the timetable. Who comes until then gets on.
- **The doors open in one moment:** people get off, then those who waited get on, first come, first served.
  Who comes in the same moment or later takes the next one. The vehicle then stands there for some seconds more.
- **People plan with the timetable**, and take the first vehicle of their line that comes with a seat, also one that is late. Whoever gets off looks again
  from there: they change, or walk if that is sooner now.
- **A ticket** is for a whole journey. `boarded` says that somebody gets in for the first time on their journey, for each companion too, and `citizens`
  lets the household pay. `ticket` stays 1 when they change, or set off again from a stop to the same place.
- **Planned and actual arrival:** `start` writes down the time and when they should arrive, as `options` says at that moment. Neither changes on the way, whatever happens there.
  The actual arrival is the moment at the door. `journeyArrived` and `journeyTimes` give all three times, for companions too. Whoever has a planned time that has passed, and no actual one, is late already.
  Coming out of a building (`goOutside`) is no journey and changes none of them. Nothing in the simulation reacts to a delay yet.
- **A full bus or train** sends `boardingDenied` to everybody left behind. They keep their place in the queue, or `start`
  anew from the stop. After the last bus they must do so: nobody may wait for something that does not come.
- **Rain** (`PHASE_6_PLAN.md` §5.4) starts and stops with the command `{ k: 'setRain', raining }`. Half of the people have an umbrella and do not notice it.
  The others hurry, and whoever is on foot when it starts first waits up to five minutes under a roof on their way. Ways, timetables and plans stay the same, so they can miss
  a bus. If that was the last one of the day, they hear `boardingDenied` at the stop. In a world without streets, rain is only a look.
- **`vehicles`** has every bus and train on the way, with its position, its riders and how late it is.
- **`options` is exact** for a ride unless something is full or late. It never counts on the next day.

- **A drive:** the driver walks to where their car stands, gets in, drives from crossing to crossing, parks, and walks from the car park to the goal.
  The rules are in `PHASE_4_PLAN.md` §5.1. Nobody has a car until `giveCar`.
- **A space in a car park** is theirs from the start of the journey: the nearest free one within `walk` metres of the goal. The one that they leave is free when they drive off.
  Without a free one, and at buildings with `"cars": "own"`, the car stands at the building. `carOf` is the building for which it is parked, and `carStands` where it is.
- **The stairs of a station** take `stairs` seconds. In this time, people stand at the stop below, and the 3D view leads them up or down.
- **A crossing** lets one car through every three seconds, first come, first served. So a drive has one event for each
  crossing, and `options` is only exact on empty streets.
- **A fire engine** uses the streets and the speed of the cars and waits at no crossing. So it is known from the beginning when it is where. It does not turn round on a
  street, but drives round the block.
- **The way of a car is not stored.** Each crossing gives the next one, always on the fastest way for empty streets.
- **`cars`** has every car on the road. Cars that wait stand in a line. This is only a picture: a line can be longer
  than its street, and then the last cars are on top of each other.

The tests with the real host are in `packages/sim-host/test/{mobility,bus,traffic,transport}*.test.ts`, because a domain may not import
`sim-host`.
