# PR 10 implementation plan: one bus route (M7)

**Status:** in review. No code before the review and the owner's go.

**Spec:** PHASE_1_PLAN M7 and PR table row 10; PHASE_1_ARCHITECTURE §5.2 and §7.2; ADR-035 (D6).

**Written against** `v3-development` at `251eb3d` and the approved PR 9 plan. It is checked against the PR 9 code
before it is merged.

## 1. Goal

A bus drives the district's route by a timetable. A traveller can walk to a stop, wait, ride and walk on. A full bus
leaves people behind. The citizens still walk everywhere: they choose the bus in PR 11, so a scripted test domain
plays the passengers here, as in PR 7.

## 2. The data

A new section in `packs/core` (version `0.7.0`), owned by `mobility`:

```jsonc
"bus": {
  "weekday": ["06:00", "21:30"],   // the first and the last departure from the first stop
  "weekend": ["08:00", "21:30"],
  "headway": 10,                   // minutes between departures
  "capacity": 20,
  "speed": 25,                     // km/h between stops
  "dwell": 20                      // seconds at each stop
}
```

**Refused by the schema:** a last departure before the first, a number that is not whole, a `dwell` below 0, and any
other number below 1. **Refused at the start of a run:** a last trip that would not end before midnight.

**First values.** With them, a trip takes 10:53 from the first stop to the last. A rough calculation on the real map
looked at every way between a home and a place to work, learn, eat or shop. On 74 of these 168 ways, the bus is
sometimes faster than walking. On the way from the south-west to the offices it always is: it saves about 6 of 19 to
22 minutes.

## 3. The domain

### 3.1 The timetable

A **trip** starts at the first stop and ends at the last. Trip `n` of a day leaves `n × headway` after the first
departure, and it reaches every stop a fixed time after its start:

```
offset(first stop) = 0
offset(next stop)  = offset(stop) + dwell + distance / speed, rounded up to a whole second
```

Buses are always on time, so this gives the place of every bus at every moment, and none is stored. A trip may start
while the one before is still on its way.

**One event per stop.** `busStops` happens when a trip reaches a stop (`target` = stop, `arg` = trip number of the
day). It schedules the same trip's next stop, and at the first stop also the start of the next trip, today or on the
next day.

### 3.2 The journey

There is no new table. `journey` gains `board` and `alight`, the two stops, and `trip`, the trip they ride on. `alight`
is 0 without a bus, because nobody gets off at the first stop. There are two new legs:

| Leg | From | Until |
| --- | --- | --- |
| `WALK` | `start` | the stop, if a bus follows, otherwise the entrance |
| `WAIT` | arriving at the stop | a bus with room comes |
| `RIDE` | getting on | the stop `alight` |
| `WALK` | getting off | the entrance; then `ARRIVED` as before |

**At a stop,** in this order and all at once, when the bus arrives:

1. Riders with this `alight` get off and walk on, in the order of their index.
2. People who wait here get on while there is room. Who came first goes first, and at the same time the lower index.
3. Everybody left behind gets the message `boardingDenied`. They keep their place in the queue, or answer with a new
   `start`, which gives it up.

Somebody who comes to the stop in the same millisecond as the bus, or during the dwell, takes the next one. Steps 2
and 3 skip them, so the order of events within an instant never matters.

`positionOf` gives the stop while waiting, and while riding the point on the route that belongs to the trip and the
time.

### 3.3 The ports

```ts
read: {
  /** The ways to `to` from where the traveller is now, in ms. */
  options(traveller: number, to: number): {
    readonly walk: Duration;
    /** The best ride: how long it takes from now to the entrance, walking and waiting included. */
    readonly bus?: Duration;
  };
  // walkTime and positionOf stay
},
request: {
  /** Now also from a stop where the traveller waits. Throws for 'bus' if there is none any more today. */
  start(traveller: number, to: number, by: 'walk' | 'bus'): void;
  // enter stays
}

messages: { boardingDenied: { readonly traveller: number; readonly facility: number } }   // where they want to go
```

**The best ride** compares every pair of stops in the direction of the route. For each, it takes the walk to the first
stop, the next trip that reaches it later than that, the ride, and the walk from the second stop. The earliest arrival
wins, then the shorter walk, then the lower stop numbers. `start` with `'bus'` calculates the same ride again.

**Every walk takes at least one second,** as in PR 7, also to and from a stop at the entrance itself.

**The same destination again.** PR 7 refuses a `start` to the place where the traveller already is. This now applies
only inside it and at its entrance. Whoever waits at a stop can start anew to the place they wanted to reach.

There is a ride only if a trip still comes today. A ride can be slower than walking: the choice belongs to the
citizens. `citizens` passes `'walk'` until PR 11.

**Invariants**, in addition to PR 7: no trip has more riders than `capacity`; everybody who rides is on a trip that
still comes to their stop; and for everybody who waits, another bus still comes today. After the last bus, a traveller
who was left behind must therefore answer with a `start`.

## 4. Tests

In `packages/mobility/test` on made-up worlds, and in `packages/sim-host/test` with the scripted domain:

1. **Schema:** each refusal of §2.
2. **Timetable:** the offsets, the first and last trip, weekday and weekend, the change to the next day, and the check
   at midnight.
3. **The best ride:** the nearest stop is not always the best; never against the direction; none after the last trip;
   the order of equal rides.
4. **One ride:** every leg, and the position on each. Property test in the district: from any facility to any other at
   random times, with room on the bus, the traveller arrives exactly when `options` said.
5. **A full bus:** the queue is in order, those left behind get the message, keep their place or walk on, and the last
   bus of the day leaves nobody waiting who answers.
6. **Riders are conserved** (P4 of PHASE_1_VALIDATION §3): with random demand and capacity, everybody who sets off
   arrives, and the invariants hold every minute.
7. **Save, load and continue** with people waiting and aboard gives the same minute hashes.
8. The tests of PR 9 stay as they are, except that `sim.pendingEvents` also counts one event for the next trip and one
   for each trip on its way.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. Corrections to the approved docs

Made in the same PR as this plan. ADR-035 is updated for the first four rows. The owner accepted the first two on
2026-12-24. The next two clarify how a ride is found and what the message is called.

| Was | Now | Why |
| --- | --- | --- |
| A fixed fleet, with trips given to buses in order | Trips only | Every bus is on time, so nothing would ever read which bus drives a trip |
| An arrival and a departure event at each stop | One event, on arrival | Getting off and on takes no time of its own. The dwell is part of the timetable |
| The bus option starts at the nearest stop | It compares all pairs of stops | The route is a one-way loop. The stop next to the homes in the south-west is the last one, from which no trip goes on |
| `JourneyDisrupted`, answered with `chooseWait` or `walkInstead` | `boardingDenied`, answered with nothing or with `start` | There is one cause only, and `start` can already do the rest |
| Tables `vehicle`, `stopQueue` and `rider` | Three columns in `journey` | With about 100 people, the queue and the riders are found by looking through the journeys |
| The estimate uses half the headway | The real next departure | The timetable is known |
| Vehicle positions for frames | In PR 12 | Frames come there. The function that places riders on the route gives them too |

## 6. Known limits

- **The bus is always on time,** however many people get on.
- **Nobody rides past the last stop.** A ride from the south to the first stop needs a walk instead.

## 7. Not included

Choosing the bus, planning the day with it and answering `boardingDenied` as a citizen (PR 11); fares, delays,
transfers and drivers; drawing buses (PR 12 and PR 13).
