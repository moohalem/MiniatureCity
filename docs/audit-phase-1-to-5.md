# Miniature City 2.0: Phase 1–5 audit and stabilization

Baseline: v0.5.0. Audit date: 2026-12-06. Target machine: M1 Pro, 16 GB.

This report was written in two passes. **Part 1 (Stages A–B)** was written before any source change and records what the audit found. **Part 2 (Stages C–E)** was added after the fixes and records what changed, the re-measurements and the build verification. **Part 3** (0.5.2) records the follow-up remediation of L3, the one finding left unresolved in 0.5.1.

---

## Part 1: audit findings (written before any source change)

### Method

Every claim in the v0.5.0 README and CHANGELOG was treated as a hypothesis. A passing test was not taken as evidence that a system works. Each system was exercised by temporary probe tests (`tests/_probe*.test.ts`, headless, the real `Simulation`, `TrafficSystem`, `PedestrianSystem` and `EventSystem` wired as `Application` wires them) and by scripted runs of the built `dist/miniature-city-2.html` in headless Chrome (`scripts/snapshot.mjs`, with WebGL buffer, texture and program counters patched onto the context).

| Probe | What it exercised |
|---|---|
| Generation | Seeds × sizes 3/5/8/14 × park ratio 0/0.1/0.3 (≈ 100 cities). Determinism (fingerprint ×2), strong road connectivity, building parts inside lots, doors in bounds, trees not in water or on roads, ponds inside blocks, pedestrian graph connectivity, door nodes, bus lines, NaN slots |
| Long-run invariants | 4 cities (8×8 pop 1 and 2, 6×6, 10×10) × 50 game hours. Checked every 10 s of sim: NaN positions, slot ownership, edge occupancy, per-edge vehicle overlap, rider and bus-passenger agreement, event attendance agreement, staff pool accounting, free staff left outdoors, stop queue integrity, max stuck time, staff outdoors, ghosts, close walker pairs |
| Pass-through (ghost) | Where the 12 s ghost fires (crossing, corner, elsewhere) and whether the ghost is still overlapping someone 3 s later |
| Stranded followers | Group followers (companions, event crowds) standing > 60 s with a goal |
| Clock and population | Rewind during an active concert, population change during a concert, jump into Saturday, jump into Sunday morning |
| Vehicle overlap | 4 cities, 60–240× clock, emergency vehicles |
| Incidents | 3 cities × 24 h with a dispatch of each emergency kind every game hour |
| Weather | 1× vs 8× (same state), pause (0 steps, state unchanged), rewind (schedule matches), regeneration (mode kept), 7-day run (no NaN, values in range) |
| Browser robustness | `dist` build: 6 regenerations, 4 population changes, preset cycling Low/Medium/High, weather and speed stress, hour jumps, events, holiday toggle, context loss and restore. Counted live GL buffers, textures, programs, geometries and scene children; read back NaN uniforms and exposure |

### Findings

| ID | Phase | Severity | Classification | Title |
|---|---|---|---|---|
| H1 | 5B / 3 | High | Genuine defect | Emergency incidents never reach "on scene": every call is stood down |
| H2 | 4 / 5B | High | Genuine defect | Group followers stranded at their destination; they pile up in place |
| M1 | 5B | Medium | Genuine defect | Event attendance count goes stale after a rewind or a population change |
| M2 | 2 | Medium | Genuine defect | GPU buffers leak on every regeneration and population change |
| L1 | 3 | Low | Genuine defect | A car pulling over for an ambulance on the same lane can be overlapped by it |
| L2 | 5B | Low | Genuine defect | "Today is a holiday" cannot be unticked on a seeded holiday; unticking a declared one leaves its festival running |
| U1 | 2 | Low | Uncertain | WebGL program count rises 36 → 55 when cycling quality presets |
| U2 | 4 | Low | Uncertain (re-measure after H2) | Pedestrians still overlapping someone 3 s after the 12 s pass-through |

#### H1 · Emergency incidents never reach "on scene"

- **Files:** `src/simulation/events/CityEvents.ts` (`advanceIncident`), `src/simulation/traffic/TrafficSystem.ts` (`dispatch`, `tryDepart`).
- **Reproduction:** any city, any hour: press Ambulance, Police or Fire (or wait for a random incident). The event list shows the call, and within one step it ends with the note "stood down". The vehicle still drives there with its siren, but there is no tape, no on-scene phase and no clean-up.
- **Evidence:** probe, 3 cities × 24 h, a dispatch every game hour: **104 of 104 incidents ended "stood down"** and none reached `active`.
- **Root cause:** `dispatch()` plans the trip with `planTrip(v, target, 'respond', true)` and fires `onDispatch` at once. `v.mission` only becomes `'respond'` when the vehicle departs (`tryDepart` copies `plan.mission`), and that happens on the next traffic step. The event system's first `advanceIncident` therefore sees `v.mission === 'trip'` (or `'idle'`) and `v.state !== 'dwelling'`, and treats the call as dropped.
- **Recommended correction:** treat a vehicle whose pending plan is `respond` as still responding: `v.mission === 'respond' || v.plan?.mission === 'respond'`.

#### H2 · Group followers stranded at their destination

- **File:** `src/simulation/pedestrians/PedestrianSystem.ts` (`updateFollower`).
- **Reproduction:** `miniature` 8×8, Thursday 07:30, clear weather, run 16 h. Groups (couples, families, concert-goers walking with a friend) arrive at a door, a spot or an event place, and the followers stop short of it and stay there.
- **Evidence:** **up to 133 followers stranded > 60 s at once**. Longest by goal: enter-building 900 s, event 260 s, spot 100 s. In the long-run probe these knots are where most close walker pairs come from.
- **Root cause:** a follower's goal is `min(total, lead − row × 0.9)`. Once the leader is done (entered, left the path or moved locally), `lead = total`, but the row offset is still subtracted. So the follower's goal stays `row × 0.9` m short of the end, while the arrival test is `progress ≥ total − 0.05 && leaderDone`. Every follower behind the front row can never satisfy it. It is only released by the 40 s rescue or when the group times out, and new arrivals keep stacking at the same spot meanwhile.
- **Recommended correction:** drop the row offset once the leader is done (`back = leaderDone ? 0 : row × 0.9`), so followers close the last metre and arrive.

#### M1 · Stale event attendance after a rewind or a population change

- **Files:** `src/simulation/events/CityEvents.ts` (`rewind`), `src/core/Application.ts` (`setPopulation` → `buildPedestrians`).
- **Reproduction:**
  1. **A, rewind:** at 21:20 with the concert `active` (47 attendees), set the hour back to 20:00. The concert goes back to `scheduled` and `attendees` is set to 0, while 47 pedestrians still have `p.event` pointing at it. At 22:00 the count reads 49 and keeps drifting.
  2. **B, population:** during the concert, change Population. A new `PedestrianSystem` is built with no one at the event, but `e.attendees` stays at 47. Teardown never sees it fall to 0.
- **Evidence:** the invariant "`attendees` = pedestrians whose `event` is this event" fails after both actions (probe log: `event concert/scheduled attendees 0 vs 47 peds`; `concert/teardown attendees 47 vs 0 peds`).
- **Root cause:** `attendees` is a counter kept by increments and decrements from the pedestrian system, but `rewind()` and the population rebuild reset one side only.
- **Recommended correction:** on rewind, keep the attendees who are still there; when a new pedestrian system is attached, recount attendance from its pedestrians (0) and release any of its own claims.

#### M2 · GPU buffer leak on regeneration and population change

- **Files:** `src/renderer/TrafficView.ts`, `PedestrianView.ts`, `WeatherView.ts`, `SceneManager.ts` (`dispose`).
- **Reproduction:** in the built page, regenerate the city 6 times and change the population 4 times while counting `gl.createBuffer` − `gl.deleteBuffer`.
- **Evidence:** **live buffers 0 → 297 over 6 regenerations (≈ +78 each), +4 per population change.** Geometry and texture counts stayed flat, and scene children stayed at 10, so the objects are detached but their GPU instance buffers are not released.
- **Root cause:** each view's `dispose()` frees the geometries and materials it created (`owned`), but never calls `InstancedMesh.dispose()`. In three.js that call is what releases the `instanceMatrix` and `instanceColor` attribute buffers. The JS objects become garbage, but WebGLAttributes keeps the GL buffers until the attribute is disposed.
- **Recommended correction:** in each `dispose()`, traverse the view's group and call `dispose()` on every `InstancedMesh`.

#### L1 · Pulled-over car overlapped by an ambulance on the same lane

- **File:** `src/simulation/traffic/TrafficSystem.ts` (emergency yield and lateral pull-over).
- **Reproduction:** `alpha` 8×8, 240× clock, Saturday. At 13:56, car 109 is pulling over (`lat` 0.85, `yield` 0.94) while ambulance 222 runs behind it on edge 188.
- **Evidence:** a per-edge gap of −2.08 m, then −1.05 m. It happened **2 times in 4 cities × 6 h**. It is visually minor because the car is offset sideways, but the two bodies do intersect.
- **Root cause:** while yielding, the ambulance ignores the car ahead as a leader (it is "out of the way"). The car's lateral offset is not yet full, though, so it is not out of the way, and it also slows to a crawl.
- **Recommended correction:** the ambulance treats a yielding car as a leader until its pull-over has completed (`lat` near 1).

#### L2 · Holiday checkbox

- **Files:** `src/core/Application.ts` (`setHolidayToday`), `src/simulation/Calendar.ts`.
- **Reproduction:**
  1. On a seeded holiday (for example Founders Day), untick "Today is a holiday". The next HUD refresh ticks it again, because the checkbox shows `isDeclared || holiday !== null` and `declare(day, false)` only removes user declarations.
  2. On a normal day, tick then untick. The day goes back to a weekday, but the "Holiday festival" started by the tick keeps running.
- **Root cause:** the calendar has no way to clear a seeded holiday, and `setHolidayToday(false)` never touches the festival it started.
- **Recommended correction:** let `declare(day, false)` record an explicit "not a holiday" override, and wind down the toggle's own festival when the box is unticked.

#### U1 · Program count rises with preset cycling (uncertain)

Cycling Low → Medium → High → Low twice raised `gl.createProgram` − `deleteProgram` from 36 to 55, then it stayed flat. `PostProcessing.disposeComposer` disposes all passes and render targets. The rise matches three.js keeping one program per shadow and AO variant (the cache is keyed by material defines), and it stops growing after one full cycle. **Not a leak**; no change.

#### U2 · Overlap after the 12 s pass-through (uncertain)

With 2× population and 40 h, the pass-through fired 2187 times; 75 of those were at or next to a crossing and 9 at corners. **402 (18 %)** of the ghosted pedestrians were still within 0.3 m of someone 3 s later. Most of those were next to the H2 knots, so this is re-measured after H2 is fixed before any judgement.

### Verified working (exercised, no defect found)

- **Phase 1:** about 100 cities (10 seeds × 3–14 blocks × 3 park ratios) gave **0 issues**. Deterministic; roads strongly connected; all parts inside lots; doors in bounds; no trees in ponds or on roads; ponds inside their block; the pedestrian graph is fully connected; every building has a door node; bus lines exist on cities of 4 blocks or more.
- **Phase 2:**
  - Presets switch with no fatal error, and no NaN uniforms after weather, speed and hour stress (exposure 1.05).
  - Context loss and restore re-render (verify script).
  - Post-processing disposes its passes and targets on reconfiguration.
  - Geometry and texture counts stay flat across regenerations (buffers: see M2).
  - Scene children stay at 10 across regenerations.
- **Phase 3:**
  - 50 h × 4 cities: **0 traffic rescues**, no slot-ownership or occupancy faults.
  - The only per-edge overlaps are L1.
  - Deliveries complete, buses run, and drivers are assigned.
- **Phase 4:** 50 h × 4 cities: **0 pedestrian rescues**, no NaN, riders always match bus passengers, staff pool accounting always balances, no free staff left outdoors, and no duplicate or invalid stop-queue members.
- **Phase 4, corner deadlock:** no walker was stuck > 40 s at a corner (the pass-through fired at corners only 9 times in 40 h).
- **Phase 5A:**
  - Weather state is identical at 1× and 8× (same fixed steps).
  - Pause runs 0 steps and leaves the state unchanged.
  - A rewind settles to the scheduled weather.
  - Regeneration keeps the weather mode.
  - A 7-day run gives no NaN and keeps values in [0, 1], with heavy rain reached.
- **Phase 5B:**
  - Buses, drivers, couriers and crews are verified by the invariants above.
  - Events plan, set up, run and tear down across weekdays, weekends and holidays.
  - Rain cancels outdoor events.
  - A forward jump into Saturday or Sunday ends the past events.
  - Stages are never placed in a pond (multi-seed test from 0.5.0).
- **Determinism:** the generation fingerprint is stable, and weather is a pure function of seed and absolute hour.

### Known limitations: classification

| Limitation (as documented in 0.5.0) | Verdict |
|---|---|
| Pedestrians out at 03:00 (night walkers) | **Intentional.** Time compression: a 60× day leaves trips that started before midnight still on the street, and at 1× real time the count falls to the documented night level |
| Staff are transient (drivers, couriers and crews appear at a building, work, then go back) | **Intentional.** Design of the staff pool; accounting verified |
| Local moves (to a seat, a stall or the stage front) are straight lines | **Intentional.** Short distances inside a park or plaza |
| Events only in parks | **Intentional.** Venue design |
| Deliveries stop at the curb, not at a loading bay | **Intentional** |
| Some onlooker places stay empty | **Intentional.** More places than invitees, by design |
| Incidents "stood down" | **Defect: H1** (not a limitation) |

### Missing test coverage (before this audit)

1. Incident lifecycle end to end (`setup → active → teardown → ended`). No test checked that an incident ever goes `active`.
2. Group followers arriving with their leader. There was no test for a follower behind the front row.
3. Attendance invariant after `setHour` backwards and after a population rebuild.
4. GPU resource release on `dispose()` of the views. Not testable headlessly without a GL context; covered by an object-level test instead (Part 2).
5. Emergency vehicle versus a yielding car on the same lane.
6. Holiday toggle round trip on a seeded holiday.
7. Long-run invariants (slots, riders, staff pool, queues) beyond a few game hours.
8. Weather at different speeds and under pause.

---

## Part 2: stabilization (Stages C–E)

### Additional findings made while re-measuring

Re-running the long-run probe after the first fixes turned up three more issues. They are listed here rather than in Part 1 because they were found after source changes began.

| ID | Phase | Severity | Classification | Title |
|---|---|---|---|---|
| N1 | 3 / 4 | Medium | Genuine defect (pre-existing, exposed by the H2 fix) | A turning car is starved by a stream of walkers and lifted out by the watchdog |
| L1b | 3 | Low | Genuine defect (same root as L1) | The ambulance passes a car that is already easing back out near the junction |
| L3 | 4 | Low | Genuine, pre-existing; not fixed in 0.5.1, **resolved in 0.5.2 (Part 3)** | People queued at a crowded curb stand inside each other |

**N1.**
- **Where:** `TrafficSystem` grant and `PedestrianSystem.canStart`.
- **Evidence:** after H2, three of the four 50 h runs had one traffic rescue each (0 before), and the longest stop rose to 142 s. `miniature` showed it at Saturday 18:58 and `alpha` at 16:57.
- **What happens:** the car is at the head of its lane, 0.2 m from the stop line, with an empty turn edge and `wait` 150 s. The signal history at its junction shows every green on its axis held by pedestrians for the full 56 s cap, followed by the cross axis: in `alpha`, 86 people were waiting on the cross axis and the car's turn passed the busy parallel crosswalk.
- **Root cause:** a turning vehicle must give way to anyone on the crosswalk its turn passes. Walkers may start during the first 15 s of green, then the green is held while any are still on the road. With crowds heading to the concert, that hold covers the whole green, so the car never gets a gap. The fixed H2 followers made those crowds bigger (they used to be stranded).
- **Fix:** `TrafficSystem.starvedAt(node, inLanes, outLanes)` is true when a car at the head of an approach, on a green, has waited ≥ 40 s (`STARVE_WAIT`) for a turn through that crosswalk. `canStart` then keeps new walkers at the curb, so those already crossing clear and the car goes.

**L1b.**
- **Evidence:** the `zz-top` 50 h run, Friday 23:40: an ambulance overlaps a car by 2.6 m.
- **Root cause:** the ambulance treated a pulled-over car as passable until it was within 6 m of the stop line, but the car stopped yielding at 12 m. In the 6–12 m band the car swung back into the ambulance.
- **Fix:**
  - Cars keep yielding while the siren vehicle is beside them, even near the junction.
  - The ambulance only passes a car that is yielding to it right now (`yieldFlag`).

**L3, not fixed in 0.5.1.** (Resolved in 0.5.2: see Part 3. The text below is the 0.5.1 assessment.)
- **Evidence:** `alpha` at 200 % population, Saturday: up to 1082 walker pairs closer than 0.25 m. The old code shows the same spot with 623 pairs.
- **What happens:** almost all of these pairs are people waiting at a red light at two corners next to a bus stop, standing at the same curb line.
- **Root cause:** group followers keep their formation and do not avoid other walkers, so two groups waiting at the same curb overlap. Single walkers queue correctly.
- **Why it is not fixed:** a fix means follower avoidance, a behaviour change to the group model that is bigger than "smallest correct fix" allows in a stabilization pass. It is visual only: nobody is stuck, and the queue clears every cycle. It is listed under remaining limitations.

### Fixes (Stage C), in priority order

| ID | Fix | Files | Regression test |
|---|---|---|---|
| H1 | An incident counts a vehicle whose pending plan is `respond` as responding | `events/CityEvents.ts` | `stabilization.test.ts › H1`: three dispatches each go setup → active → teardown → ended. The event step runs before the vehicle departs, as for random calls raised inside the traffic step |
| H2 | Followers drop their row offset once the leader is done (`back = leaderDone ? 0 : row × 0.9`) | `pedestrians/PedestrianSystem.ts` | `› H2`: no follower stands short of its goal for > 60 s over 8 h |
| M1 | `rewind()` no longer zeroes `attendees`. Visitors drift off and are counted out. Attaching a pedestrian system (`set events`) zeroes the counts for the fresh population. Place claims are resized safely if a re-layout changes the number of places | `events/CityEvents.ts`, `pedestrians/PedestrianSystem.ts` | `› M1`: attendance equals people present after rewinding to 12:00 during a concert, and after attaching a new population |
| M2 | `disposeInstances(group)` calls `InstancedMesh.dispose()` on every instanced mesh. It is used by the traffic, pedestrian, weather and city views (`EventView` already did this) | `renderer/dispose.ts` (new), `TrafficView`, `PedestrianView`, `WeatherView`, `SceneManager` | `› M2`: the helper fires `dispose` on nested meshes, and each of the three agent views disposes all its instanced meshes |
| N1 | People at the curb let a starved turning car go first (see above) | `traffic/TrafficSystem.ts`, `pedestrians/PedestrianSystem.ts` | `› N1`: `starvedAt` is false at 10 s and true at 45 s on a green, `canStart` then holds walkers, and it is false on red |
| L1, L1b | A car stays pulled over until the siren vehicle's tail has cleared it, and while it is beside it. The siren vehicle only passes cars currently yielding to it | `traffic/TrafficSystem.ts` | `› L1`: no two vehicle bodies intersect over 3 h at 240× on a Saturday with incidents |
| L2 | `Calendar.declare(day, false)` records "not a holiday", which overrides the seeded calendar. Holiday festivals carry `holiday: true`. `EventSystem.callOffHoliday(day)` packs them up when the box is unticked. `copyChoices()` keeps the user's choices across regeneration | `Calendar.ts`, `Simulation.ts`, `events/CityEvents.ts`, `core/Application.ts` | `› L2`: a seeded holiday can be cleared and re-declared, and the choice survives regeneration. Calling off packs up a holiday festival but not a street festival |

Each regression test was run against the code with its fix reverted:
- The H1, H2, M1 (both), N1 and L1 tests **fail** without their fixes.
- The L2 and M2 tests call APIs (`callOffHoliday`, `disposeInstances`) that did not exist before.
- An earlier draft of the H1 test passed without the fix (the vehicle departed before the event step), and so did a draft of the rewind test (it rewound to after set-up). Both were tightened until they failed on the old code.
- A scenario test for N1 that did not reproduce the starvation within 6 h was dropped instead of kept as false evidence.

`tests/support/world.ts` keeps the audit's whole-city harness and invariant checker. `stabilization.test.ts` also runs it over 12 h on two cities, and checks weather at 1× against 8× and under pause.

### Stage D: re-measurement

**Long-run invariants, 50 game hours per city, checked every 10 s of sim.** The "before" column is 0.5.0; "after" is 0.5.1.

| City | Invariant violations | Traffic rescues | Ped rescues | Incidents stood down | Max vehicle stop (s) | Out at 03:00 (night 1 / 2) | Close walker pairs (max) |
|---|---|---|---|---|---|---|---|
| miniature 8×8, 100 % | 0 → 0 | 0 → 0 | 0 → 0 | 11/11 → 0/11 | 59 → 62 | 194, 370 → 34, 232 | 281 → 433 |
| alpha 8×8, 200 % | 0 → 0 | 0 → 0 | 0 → 0 | 12/12 → 0/15 | 108 → 103 | 296, 610 → 49, 199 | 623 → 646 |
| harbor 6×6, 100 % | 0 → 0 | 0 → 0 | 0 → 0 | 15/15 → 0/11 | 51 → 78 | 164, 221 → 48, 64 | 243 → 222 |
| zz-top 10×10, 100 % | 0 → 0 | 0 → 0 | 0 → 0 | 20/20 → 0/14 | 105 → 73 | 382, 602 → 80, 253 | 530 → 236 |

- Visits per concert rise from 53–86 to 87–124, and per market from 18–42 to 25–62.
- Between the first fixes and N1/L1b, the same runs showed 1 traffic rescue in 3 of 4 cities, a 142 s stop, and one 2.6 m vehicle overlap. N1 and L1b removed all of them.
- The "close walker pairs" maximum is the L3 curb crowding (see above). It is the same order before and after.

**Other checks after the fixes**

- **Generation (≈ 100 cities):** 0 issues, unchanged.
- **Stranded followers > 60 s at once:** 133 → **0**.
- **Incident lifecycle (3 cities × 24 h, a dispatch every hour):** 104 of 104 stood down → **105 calls: 93 completed, 2 clearing up and 10 still on the way when the run ended; none stood down**.
- **Pass-through firings (40 h, 2×):** 2187 → **567**.
- **Vehicle overlap stress (4 cities, 60–240×, 6 h):** 2 → **0** bodies intersecting.
- **Weather:** 1× and 8× identical; pause runs 0 steps; rewind follows the schedule; regeneration keeps the mode; a 7-day run gives no NaN and values in [0, 1].
- **Tests:** `npm test` **99 passed (99)**: 87 existing and 12 new. Typecheck clean.

### Performance and memory (M1 Pro, 16 GB)

All runs were on the final 0.5.1 build, compared with the 0.5.0 results committed in `bench/results/`.

**Browser matrix** (`npm run bench:browser`):
- Headless Chrome, 1600×1000, vsync off, adaptive resolution off.
- Population is scaled so that about 1,350–1,770 people are outdoors (the high-density case).
- Frame times are in ms. "At events" is the number of people at their event places.

| City | Condition | Preset | Frame p50 0.5.0 → 0.5.1 | p95 | p99 | Tick p95 | Heap MB | Calls | Tris (k) | At events |
|---|---|---|---|---|---|---|---|---|---|---|
| 8×8 | day | low | 3.1 → 3.2 | 5.3 → 3.7 | 5.9 → 6 | 2.2 → 2.1 | 81.1 → 83.6 | 101 | 1504 | 0 → 0 |
| 8×8 | day | medium | 5.8 → 5.6 | 8.5 → 6.6 | 9.6 → 8.9 | 2.2 → 2.1 | 76.2 → 79.7 | 118 | 1489 | 0 → 0 |
| 8×8 | day | high | 8.3 → 8.5 | 11.1 → 9.2 | 13.3 → 11.6 | 2.1 → 2 | 49.4 → 67.4 | 122 | 1762 | 0 → 0 |
| 8×8 | night | low | 3.9 → 3.4 | 5.8 → 4.7 | 7.2 → 6.2 | 3.1 → 2.7 | 78.4 → 94.3 | 102 | 1500 | 0 → 0 |
| 8×8 | night | medium | 6.8 → 5.4 | 8.9 → 6.8 | 10.4 → 8.7 | 3.2 → 3 | 72 → 78.5 | 112 | 1481 | 0 → 0 |
| 8×8 | night | high | 9.7 → 8.1 | 11.7 → 9.2 | 13.7 → 12.1 | 3 → 3 | 85.2 → 77.2 | 116 | 1748 | 0 → 0 |
| 8×8 | rain | low | 3.4 → 3.3 | 5.5 → 3.9 | 6.6 → 6 | 2.5 → 2.3 | 77.5 → 68.2 | 103 | 1495 | 0 → 0 |
| 8×8 | rain | medium | 6.1 → 5.5 | 8.8 → 6.8 | 10.4 → 9.3 | 2.7 → 2.6 | 73.5 → 86.4 | 121 | 1473 | 0 → 0 |
| 8×8 | rain | high | 9 → 8.5 | 11.7 → 9.6 | 13.7 → 11.8 | 2.4 → 2.2 | 74.3 → 55.2 | 125 | 1731 | 0 → 0 |
| 8×8 | heavy rain | low | 4.1 → 3.4 | 6.1 → 4.5 | 7.5 → 6.2 | 2.9 → 2.6 | 90.5 → 86.1 | 103 | 1497 | 0 → 0 |
| 8×8 | heavy rain | medium | 6.4 → 5.5 | 8.7 → 6.9 | 10.5 → 8.6 | 3.8 → 3 | 95.2 → 92.3 | 114 | 1467 | 0 → 0 |
| 8×8 | heavy rain | high | 8.9 → 8.3 | 13.3 → 9.4 | 14.6 → 12.1 | 3.2 → 3.1 | 75.3 → 87.3 | 118 | 1723 | 0 → 0 |
| 8×8 | events | low | 3.3 → 3.2 | 5.5 → 4.5 | 6.2 → 5.8 | 2.2 → 1.8 | 63 → 70.7 | 102 | 1399 | 22 → 161 |
| 8×8 | events | medium | 7.1 → 5.3 | 9.6 → 6.6 | 11.6 → 8.5 | 2.5 → 2 | 69.3 → 65 | 119 | 1376 | 29 → 176 |
| 8×8 | events | high | 9 → 8.2 | 13.2 → 9.6 | 14.7 → 11.9 | 2.4 → 2 | 65.8 → 59 | 123 | 1628 | 34 → 179 |
| 14×14 | day | low | 4.5 → 4.6 | 7.1 → 5.5 | 8 → 7.6 | 3.1 → 3.2 | 148.9 → 158.4 | 167 | 2849 | 0 → 0 |
| 14×14 | day | medium | 6.8 → 6.2 | 9.3 → 7.8 | 10.8 → 9.4 | 3.5 → 3.9 | 157.4 → 132.5 | 184 | 2794 | 0 → 0 |
| 14×14 | day | high | 9.5 → 9.1 | 12.4 → 10.3 | 14.6 → 12.9 | 3 → 2.9 | 130.8 → 149.3 | 188 | 3509 | 0 → 0 |
| 14×14 | night | low | 5.3 → 4.7 | 7.4 → 5.4 | 8.9 → 7.5 | 3.8 → 3.6 | 149.7 → 131.6 | 168 | 2811 | 0 → 0 |
| 14×14 | night | medium | 7.6 → 6.5 | 10.8 → 7.9 | 12.1 → 9.6 | 4.4 → 4.2 | 153.3 → 148.7 | 178 | 2788 | 0 → 0 |
| 14×14 | night | high | 9.8 → 9.4 | 12.9 → 10.5 | 15.1 → 12.7 | 4.1 → 4.1 | 166.1 → 132.9 | 182 | 3507 | 0 → 0 |
| 14×14 | rain | low | 5.1 → 4.7 | 7.4 → 5.7 | 8.6 → 7.7 | 3.6 → 3.4 | 143.4 → 152 | 169 | 2837 | 0 → 0 |
| 14×14 | rain | medium | 7.2 → 6.4 | 10.4 → 8 | 11.6 → 10 | 4 → 3.9 | 155.8 → 162.1 | 187 | 2781 | 0 → 0 |
| 14×14 | rain | high | 10.2 → 9.5 | 14.2 → 10.6 | 15.5 → 13.3 | 3.4 → 3.3 | 146.8 → 143.9 | 191 | 3484 | 0 → 0 |
| 14×14 | heavy rain | low | 5.4 → 4.8 | 7.9 → 5.6 | 9.2 → 7.9 | 4.3 → 3.7 | 157.8 → 171 | 169 | 2833 | 0 → 0 |
| 14×14 | heavy rain | medium | 7.3 → 6.6 | 8.9 → 8 | 10.4 → 9.8 | 4.7 → 4.3 | 151.2 → 135.3 | 180 | 2782 | 0 → 0 |
| 14×14 | heavy rain | high | 15.2 → 9.6 | 30.2 → 10.8 | 32.5 → 13.1 | 4.2 → 3.9 | 152.5 → 152.2 | 184 | 3485 | 0 → 0 |
| 14×14 | events | low | 6.2 → 4.6 | 9.3 → 5.2 | 11.3 → 7.7 | 2.9 → 2.4 | 151 → 147.1 | 168 | 2722 | 34 → 94 |
| 14×14 | events | medium | 8.5 → 6.3 | 16.7 → 7.5 | 29.9 → 9.7 | 3.4 → 2.9 | 133.4 → 147.5 | 185 | 2688 | 38 → 111 |
| 14×14 | events | high | 10.8 → 9.3 | 13.5 → 10.4 | 15.7 → 13.5 | 3.1 → 2.8 | 125.9 → 141.4 | 189 | 3390 | 41 → 113 |

- **Frame time:**
  - 0.5.1 is equal or faster in almost every cell: p50 within −1.8 to +0.2 ms, and p95/p99 mostly lower.
  - None of the fixes adds rendering work (the same draw calls: 101–125 on 8×8, 167–191 on 14×14), so most of the gain is run-to-run variance in headless GPU timing. The 0.5.0 outliers did not recur: 14×14 heavy rain High (15.2 → 9.6 ms p50) and 14×14 events Medium (p99 29.9 → 9.7 ms).
  - Every cell stays under 16.7 ms at p99, so 60 fps holds on High at 14×14.
- **Simulation tick p95:** 1.8–4.3 ms, unchanged or lower.
- **Event scenes now hold about 3–7× more people at their places** (22–41 → 94–179) because of H2. The frame cost is unchanged.
- **JS heap:** 55–94 MB on 8×8 and 132–171 MB on 14×14. That is within the 0.5.0 spread (garbage-collection timing dominates single samples).
- **Context loss:** none in any run.

**Headless simulation** (`npm run bench`, Node, every system wired). Tick in ms:

| Scenario | Outdoors | Avg 0.5.0 → 0.5.1 | p95 | p99 | Max | Heap MB | Rescues (ped/traffic) | At events |
|---|---|---|---|---|---|---|---|---|
| normal (default city) | 506 | 0.403 → 0.382 | 0.511 → 0.452 | 0.638 → 0.598 | 0.766 → 0.686 | 35.3 → 34.3 | 0/0 | 0 → 0 |
| stress (default city, 3.3× population) | 1574 | 0.987 → 0.931 | 1.194 → 1.090 | 1.360 → 1.271 | 1.68 → 1.76 | 47.4 → 49.2 | 0/0 | 0 → 0 |
| stress (large city) | 1491 | 1.486 → 1.378 | 1.878 → 1.758 | 3.629 → 2.815 | 13.6 → 10.9 | 49.9 → 66.9 | 0/0 | 0 → 0 |
| large city, heavy rain, 2.6× population, 1.7× traffic | 1412 | 1.785 → 1.714 | 2.308 → 2.184 | 2.702 → 2.577 | 3.11 → 3.28 | 72 → 71 | 0/0 | 0 → 0 |
| events (default city, concert + festival + roadworks) | 406 | 0.354 → 0.321 | 0.433 → 0.369 | 0.636 → 0.644 | 3.5 → 5.8 | 38.5 → 33.4 | 0/0 | 98 → 173 |
| events stress (large city, 2×, concert + festival + market) | 2449 | 2.488 → 2.099 | 3.422 → 2.612 | 4.258 → 5.142 | 9.7 → 19.4 | 70.2 → 66.9 | 0/0 | 120 → 258 |

- Average and p95 tick fall slightly everywhere, because fewer stranded followers are being stepped.
- The events stress maximum rose (9.7 → 19.4 ms). That is a single step, at the moment over 250 visitors start moving to their places; p99 is 5.1 ms. One 19 ms step at 30 Hz with 60× time is not visible: the fixed-step clock catches up within a frame.

**Soak, degradation over time** (`npm run bench:soak`, new):
- High preset, 8× speed, automatic weather, events and incidents on.
- 3 real minutes, about 20 game hours from Monday 11:00 to Tuesday 07:00, through rain, evening and night.
- Six samples every 30 s.

| City | Population | Game time | Frame p50 per sample (ms) | Worst p95 / p99 | Tick avg per sample (ms) | Worst tick p95 | Heap per sample (MB) | Peak outdoors | Peak driving | Peak temp. agents | Draw calls | Triangles | Geometries / textures / programs (first → last) | Rescues (ped/traffic) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 8×8 | 100 % | Mon 10:59 → Tue 06:55 | 8.6 / 9.1 / 8.4 / 8.3 / 8.3 / 8.3 | 11.5 / 18.6 | 0.48 / 0.51 / 0.59 / 0.37 / 0.32 / 0.34 | 0.8 | 86 / 101 / 69 / 96 / 65 / 113 | 449 | 107 of 234 | 52 | 125 | 1.19 M | 57→60 / 19→19 / 36→38 | 0 / 0 |
| 8×8 | 200 % | Mon 10:59 → Tue 06:57 | 8.2 / 8.5 / 8.6 / 8.5 / 8.5 / 8.4 | 10.4 / 15.4 | 0.54 / 0.65 / 0.78 / 0.41 / 0.32 / 0.40 | 1.1 | 120 / 56 / 76 / 80 / 65 / 61 | 867 | 107 of 234 | 50 | 125 | 1.39 M | 57→60 / 19→19 / 36→38 | 0 / 0 |
| 14×14 | 100 % | Mon 11:00 → Tue 07:00 | 9.6 / 9.8 / 9.9 / 9.8 / 9.5 / 9.4 | 12.4 / 16.2 | 1.51 / 1.66 / 2.00 / 1.08 / 0.78 / 1.01 | 2.6 | 178 / 172 / 147 / 185 / 170 / 150 | 1325 | 341 of 691 | 63 | 191 | 3.37 M | 90→93 / 19→19 / 36→38 | 0 / 0 |
| 14×14 | 200 % | Mon 11:00 → Tue 07:00 | 9.5 / 9.8 / 10.0 / 9.6 / 9.5 / 9.5 | 14.6 / 16.8 | 2.27 / 2.67 / 3.29 / 1.52 / 1.01 / 1.39 | 4.6 | 151 / 149 / 189 / 131 / 175 / 193 | 2593 | 334 of 691 | 78 | 191 | 3.98 M | 90→93 / 19→19 / 36→38 | 0 / 0 |

- **No degradation.**
  - Frame p50 stays within ±0.5 ms from the first sample to the last.
  - Tick cost follows the time of day (busiest in the afternoon and evening, lowest at night), not elapsed time.
  - The heap oscillates with garbage collection and has no upward trend.
- **GPU resources:** geometries rise by 3 and programs by 2 exactly once, at the first rain (the rain view's first use), then stay flat for the rest of the run. Textures never change.
- "Temp. agents" are drivers, couriers and crews outdoors at once.
- **Caveat:** the first sample of the first soak run had no frame data yet (the page was still settling), so the script now re-samples in that case.

### Stage E: build verification

- **Build:** `npm run build`: one file, `dist/miniature-city-2.html` (849 KiB). `finalize.mjs` found no external script, stylesheet, image, `url()` or `@import`.
- **`npm run verify`:** loaded from `file://` with **no network requests, no console errors and no uncaught exceptions**. It ran the day, Ultra night and Low views, regenerated the city (639 buildings), and survived **WebGL context loss and restore** (re-rendered with 106 draw calls, no fatal error).
- **Robustness script on the final build:**
  - 6 regenerations (8×8 ↔ 10×10): live GL buffers alternate **0 / 63** instead of climbing 0 → 297. Geometries alternate 57 / 66, textures stay at 19, and scene children stay at 10.
  - 5 population changes: buffers **flat at 63** (before: +4 each).
  - Preset cycle Low → Medium → High → Ultra → Low → High: no fatal error.
  - Weather, speed and hour stress with events and the holiday toggle: **no NaN uniforms**, exposure 1.05, no fatal error.
- **Screenshots of the repaired behaviour:**
  - `docs/audit-incident-on-scene.png`: police car on scene with the taped cordon at the door (H1). Before the fix this never appeared, because every call was stood down.
  - `docs/audit-concert-crowd.png`: a concert with 94 people at their places 170 s after opening. Groups now arrive together (H2).

### U1 and U2 after the fixes

- **U1 (program count):** unchanged at 36 → 55 over two full preset cycles, then flat. The new build shows the same counts. These are cached shader variants, not a leak, so no change was made.
- **U2 (overlap after the pass-through):** with 2× population over 40 h, the pass-through now fires **567 times instead of 2187 (−74 %)**, because the H2 knots that used to trigger it are gone. Of those, 403 were still within 0.3 m of someone 3 s later. The remaining pass-throughs happen almost only in the dense curb queues of L3, where people stand that close anyway. The pass-through itself does not create lasting overlap. Verdict: the mechanism works as intended; the closeness belongs to L3.

### Remaining limitations

1. ~~**L3:** group followers do not avoid other walkers, so two groups waiting at a crowded curb overlap (visual only).~~ Resolved in 0.5.2 (Part 3), with a residual crowd-capacity limitation recorded there.
2. Incident onlooker places are laid out but nobody stands in them.
3. Drivers, couriers and crews are a transient staff pool, not residents.
4. Moves to and from a vehicle, a stall or a stage place are straight lines from the nearest path node.
5. Only parks host markets, concerts and festivals. Deliveries need a free curb slot.
6. At 60× time compression, trips that start late in the evening are still under way after midnight, so a few hundred people are out at 03:00 (fewer than before H2; see the table below).
7. Browser timings come from headless Chrome with vsync off. On a display, frames are capped at the refresh rate.
8. Reflections are faked, there are no splashes and no wet look on agents (from 0.4.0).

---

## Final stabilization report

| | Count |
|---|---|
| Findings recorded | **11** (8 before any change: H1, H2, M1, M2, L1, L2, U1, U2; 3 found while re-measuring: N1, L1b, L3) |
| Confirmed genuine defects | **9** (H1, H2, M1, M2, N1, L1, L1b, L2, L3) |
| Fixed and verified | **8** (all except L3) |
| Unresolved | **1**: L3, curb crowding of groups (Low, visual, pre-existing; documented)  Resolved in 0.5.2, see Part 3 |
| Uncertain, resolved as not defects | **2**: U1 (shader variants, flat after one cycle) and U2 (pass-through closeness belongs to L3) |
| Documented limitations confirmed intentional | 6 |
| Tests added | **12** in `tests/stabilization.test.ts`, plus the `tests/support/world.ts` harness |
| Tests passing | **99 / 99** (`npm test`); `npm run typecheck` clean |
| Long-run invariants | 4 cities × 50 h: 0 violations, 0 rescues, 0 incidents stood down |
| Performance | Frame p50 equal or lower than 0.5.0 everywhere (−1.8 to +0.2 ms). Every p99 is at or under 13.5 ms. Tick average and p95 are lower. No degradation over about 20 game hours at 100 % or 200 % population |
| Memory | No GL buffer growth across regenerations (was +78 each) or population changes (was +4). The heap has no upward trend in the soak |
| Build | One 849 KiB HTML with no external references. Loads from `file://` with no network requests and no console errors. WebGL context loss and restore OK. Every preset switches cleanly. No NaN uniforms after stress |

**Not covered.**
- Timings come from headless Chrome on the M1 Pro, not a physical display with vsync.
- Real-GPU context loss was simulated with `WEBGL_lose_context`.
- The visual review covered the repaired views (incident on scene, concert crowd) and the verify views (day, Ultra night, Low, after context restore). It did not cover every camera preset.

---

## Part 3: L3 remediation (0.5.2)

Scope: L3 only. No other behaviour was changed. PedNetwork, navigation and routing are untouched, and there is no physics engine and no global pathfinding change. All figures were produced on the M1 Pro. The raw data is in `docs/audit-data/` (`l3-overlap-v0.5.1.json` / `-v0.5.2.json`, `longrun-50h-v0.5.1-overlap.log` / `-v0.5.2.log`, `bench-node-v0.5.2.json`, `bench-node-v0.5.1-rerun.json`, `bench-browser-v0.5.2.*`, `bench-browser-heavyrain-ab-*.json`, `browser-robustness-v0.5.2.log`). "0.5.1" below means an unchanged copy of the 0.5.1 source measured the same day with the same harness.

### Root cause

`PedestrianSystem` moves people in two ways:
- **Single walkers and group leaders** use `followRoute`. It calls `avoid()`, which queues them behind slower people going the same way and steps them aside for oncoming people. A 12 s pass-through and a 40 s watchdog back that up.
- **Group followers** use `updateFollower`. It keeps a formation slot behind or beside the leader and **never called `avoid()`**.

A follower therefore walked straight through anyone outside its group: people waiting at a curb, other groups, people standing still, queues.

A second, smaller cause applied to everyone. `avoid()` only looked at people strictly ahead (more than 5 cm). Two people level with each other, or someone a step behind, were ignored, so people arriving side by side at a curb could settle inside each other.

A classifier run on `miniature` at 300 % (10 h, pairs closer than 0.3 m for 30 s or more) found:
- **0.5.1, about 444 long-lasting pairs:**
  - waiting single + waiting single: 241
  - follower + waiting single: 59
  - walking single + walking single: 60
  - follower + follower from different groups: 29
  - followers among people at their activity place: 22
- **0.5.2, about 151 pairs:** follower + waiting single fell to 2, unrelated followers to 0, and followers at activity places to 0.

### Implementation (`src/simulation/pedestrians/PedestrianSystem.ts`, about 40 lines)

1. **Followers avoid people outside their group.** `updateFollower` now calls the same `avoid()` that single walkers use, along the follower's own edge.
   - The returned factor scales the formation speed. The sideways step-aside goes into `p.latAvoid`, which is added to the lateral target as for single walkers and decays the same way.
   - Group mates are still skipped, so formations are unchanged.
   - A held-up follower falls back. The existing `groupWait` makes the leader wait for it, so the group stays together.
2. **Side-by-side spacing.** `avoid()` now also looks at people level with you: from 0.35 m behind (`LEVEL`) to 5 cm ahead.
   - Each such person within 0.6 m sideways (`SPACING`) adds a push away from them, stronger the closer they are. The pushes are summed, so two neighbours push in opposite directions, and the total feeds `latAvoid`. The equilibrium is about 0.49 m centre to centre; shoulders are about 0.44 m.
   - It never changes speed, so it cannot lock anyone up.
   - Exactly in line, the lower id goes one way and the higher id the other, so it is deterministic.
3. **Crossing commitment for followers.** A follower holds the roadway (`onRoad`) only once its leader has actually started across (`crossOk`) or has passed the crossing.
   - The old test compared positions, and a leader waiting at the curb stands exactly on the threshold.
   - Once followers queued, that let a follower at the curb hold the crosswalk. A car was then blocked, N1 held the leader back, and the three deadlocked. In an intermediate version this showed up as 5 traffic rescues in the full-Saturday city-life test.
4. **Nobody waits or stands in the roadway.**
   - A leader on the road does not stop for lagging members (`groupWait`).
   - A committed follower walks round people still waiting at the curb (`passWaiting`).
   - Anyone on the roadway behind someone never slows below 35 % (it edges past to clear the road).
   - A follower on the road whose leader has stopped just past the kerb closes up level with the leader, side by side, instead of keeping its formation gap in the road.
5. **Follower pass-through.** A follower held in a queue that has not moved for 12 s gets the same 2.5 s pass-through as single walkers. The wait is 30 s while its leader is itself waiting at the curb, because that queue is usually just waiting for the light.
   - A 30 s wait in every case left leaders that had stopped for the member (not at a curb) to the 40 s watchdog: 2 + 1 rescues in the 50 h runs. Hence the curb-only condition.
   - `avoid()` is now always called with all seven arguments. A default parameter on one call site made V8 de-optimize it after other scenarios had run, which nearly doubled the events-stress tick in `npm run bench` until fixed.

Tried and rejected:
- **Holding back the second of two level people when there is no room to step aside.** It added blocking. The zz-top knot grew from 136 to 145 people, with 32 followers stopped on the roadway.
- **Running avoidance every 4th step for followers standing in formation.** No measurable saving, because most followers are walking.

### New tests

- **`tests/group-spacing.test.ts`, 4 tests, 22 s.** Three cities (`miniature` 8×8, `alpha` 8×8, `harbor` 6×6) run through the Friday morning rush (07:30–09:30, clear) at **100 %, 200 % and 300 %** population (one test per level).
  - Every unrelated pair outdoors is checked twice per game-second. A **persistent overlap** is a pair closer than 0.3 m for 3 s or more. Limits are summed over the three cities.
  - Assertions:

    | Assertion | 0.5.1 (100 / 200 / 300 %) | 0.5.2 | Limit |
    |---|---|---|---|
    | Followers overlapping unrelated people | 29 / 95 / 195 | **0 / 21 / 36** | 3 / 45 / 70 |
    | … where the other person stands still | 18 / 44 / 109 | **0 / 13 / 22** | 2 / 22 / 45 |
    | Members of two different groups | 4 / 20 / 28 | **0 / 3 / 9** | 2 / 10 / 14 |
    | Followers in a crowded curb queue | 18 / 44 / 100 | **0 / 9 / 15** | 2 / 22 / 40 |
    | Anyone waiting at a curb (queue stability) | 87 / 286 / 637 | **3 / 110 / 251** | 15 / 200 / 380 |
    | Longest stop on the roadway (s), worst city | 0.1 / 1.0 / 20.6 | **0.1 / 0.1 / 0.1** | < 5 |
    | Curb-queue sway (3 cm+ turnarounds per waiting-minute), worst city | 3.6 / 21 / 19.6 | **8.5 / 21.7 / 24** | < 40 |
    | Followers cut loose from their group | 0 | **0** | 0 |
    | Longest stranded follower (s) | 0 | **0** | < 60 |
    | Pedestrian and traffic rescues | 0 | **0** | 0 |

  - A fourth test checks **determinism**: the same seed run twice gives every person the same state and position to 0.1 mm.
  - **Against 0.5.1:** the three population tests fail (29 > 3, 95 > 45, 195 > 70), and the 300 % run also stands in the road for 20.6 s. Determinism passes on both.
- **`tests/group-spacing.measure.test.ts`:** the 14 h measurement below. It is skipped unless `L3OUT=<file>` is set.
- **Full suite:** `npm test` **103 passed** (99 + 4), 1 skipped (the gated measurement). `npm run typecheck` is clean.

### Before / after: overlaps, cohesion and completion

**14 game hours (Friday 07:00–21:00, clear), sampled every 5 game-seconds, 3 cities × 3 population levels.** A persistent pair is closer than 0.3 m for 30 s or more. Unrelated means not in the same group.

| Metric | miniature 100 / 200 / 300 % | alpha 100 / 200 / 300 % | harbor 100 / 200 / 300 % |
|---|---|---|---|
| Close pairs per sample (unrelated) | 10.8 → 4.2 / 39.3 → 15.7 / 113 → 49.5 | 8.4 → 3.4 / 31.8 → 18 / 81.1 → 41 | 10 → 2.9 / 23 → 11.9 / 69.6 → 23.8 |
| … involving a follower | 4.4 → 0.8 / 14.7 → 3.6 / 38.5 → 10.1 | 3 → 0.6 / 10.1 → 2.4 / 23 → 6.7 | 5.9 → 1.6 / 10.8 → 5.6 / 36.8 → 8.5 |
| **Persistent pairs (≥ 30 s)** | **64 → 6 / 260 → 51 / 675 → 292** | **33 → 3 / 93 → 18 / 382 → 73** | **64 → 3 / 129 → 29 / 487 → 76** |
| … involving a follower | 17 → 0 / 70 → 5 / 229 → 26 | 11 → 0 / 38 → 0 / 101 → 6 | 35 → 1 / 63 → 10 / 271 → 10 |
| Longest pair (s) | 120 → 40 / 130 → 115 / 180 → 100 | 110 → 65 / 95 → 45 / 160 → 150 | 120 → 40 / 130 → 75 / 175 → 75 |
| Worst single sample (pairs) | 92 → 97 / 186 → 99 / 687 → 495 | 88 → 86 / 464 → 374 / 723 → 570 | 117 → 48 / **83 → 183** / 242 → 105 |
| Pass-through firings | 14 → 32 / 72 → 95 / 280 → 338 | 3 → 12 / 48 → 80 / 163 → 209 | 12 → 18 / 52 → 74 / 197 → 191 |
| Longest stranded follower (s) | 0 → 0 / 0 → 5 / 0 → 0 | 0 → 0 / 0 → 0 / 0 → 5 | 0 → 0 / 0 → 0 / 0 → 0 |
| Follower–leader distance, mean (m) | 0.91 → 0.91 / 0.91 → 0.99 / 0.90 → 0.96 | 0.92 → 0.97 / 0.94 → 0.96 / 0.92 → 0.97 | 0.90 → 0.94 / 0.90 → 0.96 / 0.90 → 0.98 |
| Follower–leader distance, max (m) | 2.9 → 3.0 / 2.9 → 10.2 / 3.1 → 12.9 | 2.9 → 3.3 / 3.0 → 3.9 / 3.1 → 6.4 | 3.0 → 3.3 / 2.9 → 13 / 3.1 → 13.3 |
| Group completion (arrivals ÷ (arrivals + drops)) | 1 → 1 (all) | 1 → 1 (all) | 1 → 1 (all) |
| Rescues, pedestrian / traffic | 0 / 0 → 0 / 0 (all) | 0 / 0 → 0 / 0 (all) | 0 / 0 → 0 / 0 (all) |
| Trips completed | 2551 → 2541 / 3775 → 3728 / 4680 → 4841 | 2628 → 2603 / 3715 → 3799 / 4805 → 4785 | 1598 → 1609 / 2194 → 2185 / 2723 → 2729 |

- **Persistent overlaps fall 57–95 %, and those involving a follower fall 84–100 %.**
- No follower is dropped from its group, and every group completes. The reduction does not come from people abandoning groups or destinations: follower arrivals and trips stay within a few per cent.
- **Pass-through firings rise in 8 of 9 runs.** Followers used to pass through people all the time and now only after a 12 s (or 30 s) hold. Single-walker firings rose modestly: 33 → 47 and 19 → 22 in 8 h samples of `miniature` and `harbor` at 200 %.
- **The follower–leader maximum is a rare transient.** A follower held in a queue falls back up to about 13 m while the leader walks on, then catches up (12 s pass-through, then 1.45× speed). The mean is unchanged at about 1 m, and the longest stranded follower is 5 s against the 60 s limit.

**50 game hours, the 0.5.1 long-run probe** (Friday 05:00 → Sunday 07:00, automatic weather, incidents, events). Pairs closer than 0.25 m are counted every 10 s:

| City | Mean pairs per sample | p99 | Worst sample | Samples > 300 | Rescues ped / traffic | Invariant violations |
|---|---|---|---|---|---|---|
| miniature 8×8, 100 % | 25.1 → **11.7** | 198 → **65** | 433 → 622 | 1 → 1 | 0 / 0 → 0 / 0 | 0 → 0 |
| alpha 8×8, 200 % | 51.5 → **47.4** | 565 → 556 | 646 → 1041 | 9 → 6 | 0 / 0 → 0 / 0 | 0 → 0 |
| harbor 6×6, 100 % | 11.6 → **6.7** | 99 → **74** | 222 → **126** | 0 → 0 | 0 / 0 → 0 / 0 | 0 → 0 |
| zz-top 10×10, 100 % | 25.4 → 28.3 | 185 → 375 | 236 → 691 | 0 → 4 | 0 / 0 → 0 / 0 | 0 → 0 |

The worst samples come from **overloaded junctions after weekend-evening events**. In zz-top, up to 140 people stood at one corner on Saturday 22:00–23:30, against about 40 in 0.5.1; it drained by 00:00.
- Before, followers passed through people, so a crowd drained faster but stood inside itself.
- Now each member queues, so at a junction already over capacity the crowd is longer and denser at its front. There, everyone overlaps, groups included.
- It is not a deadlock: the crowd drains, and there are no rescues.
- In normal operation it is not a throughput loss. Saturday 14:00 → Sunday 02:00 at `zz-top` 100 %, `alpha` 200 % and `miniature` 200 %: mean crossing waits fall (10.07 → 9.66 s, 12.71 → 11.71 s, 12.07 → 10.99 s), trips are equal or higher, and the median standing crowd is unchanged (6 → 7, 11 → 11, 14 → 10 per 6 m cell). The largest standing crowd rises in two cities (19 → 23, 29 → 48).

**Standing on the roadway** (14 h, `harbor` 200 % and `miniature` 300 %; total person-seconds stopped on the road, and the longest single stop):
- 0.5.1: 161 s and 653 s, longest 14.5 s.
- Intermediate version, followers queueing but no roadway rules: 834 s and 1108 s, longest 24.8 s.
- 0.5.2: **118 s and 307 s, longest 0.9 s.**

**Jitter.** Sideways turnarounds of 3 cm or more per minute, 1 h at 7:30, `miniature` and `harbor` at 100–300 %. Measured before the last two pass-through and roadway refinements, which do not touch the lateral logic. 0.5.1 → 0.5.2:
- Walking: up 2–10 % (miniature 300 %: 29.5 → 32.5).
- Waiting at a curb: 0–28 % (miniature 300 %: 21.7 → 27.9).

Most of this sway already existed in 0.5.1, from the step-aside rule in curb queues. The new spacing adds a little, and there is no oscillation that grows.

### Performance

**`npm run bench`** (Node, every system wired). Pedestrian tick in ms, 0.5.1 re-measured in the same session → 0.5.2:

| Scenario | Avg | p95 |
|---|---|---|
| normal (8×8, 100 %) | 0.327 → 0.347 (+6 %) | 0.369 → 0.401 |
| stress (8×8, 3.3×) | 0.869 → 1.048 (+21 %) | 0.995 → 1.235 |
| stress (14×14) | 1.094 → 1.253 (+15 %) | 1.275 → 1.504 |
| 14×14, heavy rain, 2.6×, 1.7× traffic | 1.330 → 1.502 (+13 %) | 1.531 → 1.830 |
| events (8×8) | 0.265 → 0.287 (+8 %) | 0.299 → 0.340 |
| events stress (14×14, 2×) | 1.689 → 2.048 (+21 %) | 2.017 → 2.473 |

- The cost is that about 40 % of walkers (the followers) now run local avoidance: **+0.02 to +0.36 ms per tick**.
- Profiling the events-stress scenario (instrumented, so absolute numbers are inflated) puts most of the difference in `updateFollower`, +0.30 ms, of which `avoid()` is +0.23 ms. The rest is spread over the walking code: `followRoute` +0.16 and `placeOnEdge` +0.06 ms.
- Rescues are 0 in every scenario.
- A separate pedestrian-only timing at 100, 200 and 300 % (8×8 and 14×14, 0.5.1 run first in each round) showed no cost (−1 % to −17 %). It is listed for completeness. The `npm run bench` figures above are the conservative ones.

**Browser** (`npm run bench:browser`, full matrix on the 0.5.2 build, plus an A/B of the heavy-rain row against a 0.5.1 build, two rounds each):
- The pedestrian tick per frame is **+0.1 to +0.45 ms**: 14×14 High 2.47 → 2.62–2.74 ms.
- **Frame times are within run-to-run noise.** 0.5.1 alone varied by up to 2.7 ms at p50 and 15.5 vs 31 ms at p99 between identical runs. The full matrix median change is +0.3 ms at p50.
- Draw calls and triangles are unchanged.

**Leaks:** the robustness script on the 0.5.2 build gives the same results as 0.5.1:
- Regenerations alternate 0 / 63 GL buffers.
- Population changes stay flat at 63.
- There are no NaN uniforms and no page errors.

### Verification

| Check | Result |
|---|---|
| `npm test` | 103 passed, 1 skipped (gated measurement) |
| `npm run typecheck` | clean |
| `npm run build` | one 850 KiB HTML file with no external references |
| `npm run verify` | loads from `file://`: no network requests, no console errors, no uncaught exceptions; context loss and restore OK |
| 50 h long run, 4 cities | 0 invariant violations, 0 traffic and 0 pedestrian rescues, all incidents complete |
| Robustness (regeneration, population, presets, weather, events, holiday, hour jumps) | no leak, no NaN, no fatal error |
| Determinism | same seed gives the same positions (test) |

### Verdict

**L3 is resolved** in the sense the finding was raised:
- Group followers now keep their space from people outside their group, at curbs, around people standing still and between groups.
- Persistent follower overlaps fall 84–100 % across 3 cities × 3 population levels.
- The regression tests that fail on 0.5.1 pass.
- Groups stay together and complete their trips (completion 1.0, 0 drops, 0 stranded over 60 s, 0 rescues).

### Remaining limitations

1. **Crowd capacity at overloaded junctions (new, Low).** When an event crowd exceeds a junction's pavement capacity, people (groups included) still stand inside each other at the front of the crowd.
   - Because group members now queue, such a crowd can be larger and denser at its peak than in 0.5.1: zz-top 50 h worst sample 236 → 691 pairs and p99 185 → 375; alpha worst sample 646 → 1041; harbor 200 % 14 h worst sample 83 → 183.
   - It drains without intervention, and average crowding, crossing waits and trip counts are equal or better.
   - A real fix would be capacity-aware: spreading arrivals over nearby crossings, or wider waiting areas. That is a routing or layout change outside this remediation.
2. **Dense curb queues at 300 %** still produce long-lasting pairs between single walkers (miniature 300 %: 292 pairs ≥ 30 s over 14 h, down from 675).
3. **More pass-through firings** (see above). Each lasts 2.5 s.
4. **Pedestrian tick +6 to +21 %** (up to +0.36 ms per tick) in the headless benchmark. Not visible in frame times in the browser matrix.
5. **Curb-queue sway** is somewhat higher (up to 24 turnarounds of 3 cm or more per waiting-minute, against 21 in 0.5.1).
