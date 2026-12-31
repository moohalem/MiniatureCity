# Cityscape 3.0: Development Roadmap

**Status:** Phase order accepted (ADR-030, 2026-12-24); later phases Proposed · **Branch model:**
`v3-development` is the integration branch; each phase is delivered as reviewed PRs from feature
branches. `main`-equivalent release tags are cut at phase milestones (`v3.0.0-alpha.N`).

Every phase ends with something that **runs headless and is tested**, and from Phase 1 on,
something **visible**. No phase may leave a domain without serialization, invariants and tests
(SD-8).

---

## 1. Phase overview

```mermaid
flowchart LR
  P0["Phase 0\nFoundations"] --> P1["Phase 1\nLiving district"]
  P1 --> P2["Phase 2\nCity generation\n& scale"]
  P2 --> P3["Phase 3\nCitizens &\nfacilities complete"]
  P2 --> P6a["Phase 6a\nStatic city\nrendering"]
  P3 --> P4["Phase 4\nCars and\nrush hour"]
  P4 --> P5["Phase 5\nPublic transport\n(buses and a train)"]
  P4 --> P6["Phase 6\nPresentation\nparity"]
  P6a --> P6
  P6 --> P7
  P5 --> P7["Phase 7\nOrder in the streets\n& city events"]
  P5 --> P8["Phase 8\nEconomy"]
  P7 --> P75["Phase 7.5\nBus stops"]
  P7 --> P8
  P3 --> P8
  P75 --> P9["Phase 9\nScale, stability\n& 3.0 release"]
  P8 --> P9
  P6 --> P9
  P9 --> P10["Phase 10+\nGrowth & development\n(post-3.0)"]
```

| Phase | Theme | Depends on | Indicative size |
| --- | --- | --- | --- |
| 0 | Foundations: repo, tooling, kernel, host, protocol, headless | — | M |
| 1 (built) | Living district: one authored district, about 100 citizens, walking and one bus route, economy core, 2D debug map | 0 | L |
| 2 | Character-driven city generation in small steps, population at city scale, 1k/10k scale gates | 1 | L |
| 3 | Citizens and facilities complete: commitments, children and escort, all capabilities, holidays and calendar | 2 | L |
| 4 | Cars and rush hour: household cars, crossings that let one car through at a time, jams, by events only (ADR-040) | 3 | L |
| 5 | Public transport: three bus lines and a train, changes, late and full buses, jobs in the whole city (ADR-041) | 4 | L |
| 6 | The city in 3D: the look of Version 1 on V3 contracts (ADR-042, steps 1 to 3 approved), and traffic with lights and lanes (not approved yet) | 2, 4 | XL |
| 7 | First half: people and vehicles keep their distance, car parks that work, new train stations. Second half: a small framework for city events, with three or four of them (ADR-043) | 5, 6 | L |
| 7.5 | Bus stops: signs, shelters and benches at the stops that exist, and buses that stand clear of zebra crossings (ADR-046) | 7 | S |
| 8 | Economy: rent, pensions, companies, fares. Planned and actual arrival of journeys | 3, 5, 7 | S |
| 9 | Scale to targets, governor, save/load hardening, 90-day soak, UX polish → **3.0** | 6, 7, 7.5, 8 | L |
| 10+ | Population dynamics, urban development, player intervention | 9 | — |

Phases 6a and 3 can run in parallel. Phases 7.5 and 8 both begin after Phase 7 is accepted and the owner has given the go for each, and neither needs the other. Planning Phase 8 and preparing Phase 7.5 can go on earlier, side by side.
The reviews of Phases 7, 7.5 and 8 follow [REVIEW_PROCESS.md](../implementation/REVIEW_PROCESS.md).

**Old phase numbers.** ADR-030 put the living district first and moved the other phases. The other
architecture documents and ADR-001…029 still use the earlier numbers. Read them like this:

| Earlier number | Now |
| --- | --- |
| 1 World model and generation | 2 |
| 2 Citizens and facilities | 1 (first slice), 2 (population at city scale) and 3 (the rest) |
| 3 Mobility core | 4 (meso walking is in 1, the micro model is in 6, bus delays are in 5, taxis are not in 3.0) |
| 4 Public transport | 5 (one bus route is in 1) |
| 5 Presentation, 5a static city | 6, 6a |
| 6 Events and emergency | 7 (a small part, ADR-043) |
| 7 Economy | 8 (the economy core is in 1) |
| 8 Scale and release | 9 |
| 9+ Growth | 10+ |

---

## 2. Phases in detail

### Phase 0 — Foundations

**Scope.** pnpm workspace, TS project refs, lint rules (bans from `ARCHITECTURE.md` §5),
dependency-cruiser, Vitest, Playwright skeleton, CI. `kernel`: handles, SoA store + arena,
`SimTime`, scheduler (heap + far queue), pipeline, keyed RNG + forked streams, dmath, message bus,
command queue, snapshot writer/reader, state hashing, invariants, logging. `data`: pack loader +
schemas. `protocol`: commands, frame header, query envelope. `sim-host`: pipeline runner, worker
and node hosts, pacing loop, telemetry. `testkit`: test-only toy domain (Phase 0 plan deviation
D5). `apps/headless` CLI (`run`, `verify`, `bench`). `apps/web` boots a worker and shows the clock as
DOM text only: no `presentation`, `ui`, Three.js or canvas in Phase 0 (deviation D6). The task
breakdown is in `../implementation/PHASE_0_PLAN.md`.

**Acceptance.**
- A0-1 `cityscape verify --determinism` passes for a toy domain (10k "dummy agents" scheduling
  random DES events) across 2 processes and save/load mid-run.
- A0-2 Scheduler: 10⁶ events drain ≤ 1.5 s (M1 Pro); property tests for ordering.
- A0-3 Keyed RNG passes a statistical battery (chi-square, serial correlation) in CI.
- A0-4 Dependency rules and lint bans enforced (a deliberate violation fails CI).
- A0-5 Worker host runs at 1×/5×/600× with correct achieved-speed telemetry; pause/resume works.

### Phase 1 — Living district

**Built** with PR 1 to PR 14. `../implementation/PHASE_1_REPORT.md` has the evidence for each requirement, and
`../implementation/PHASE_1_POST_MERGE_AUDIT.md` confirms it.

**Scope and acceptance.** `../implementation/phase-1/` is authoritative: scope in
`PHASE_1_ARCHITECTURE.md` §3, completion criteria in `PHASE_1_COMPLETION.md`. This roadmap adds
nothing to Phase 1.

### Phase 2 — Character-driven city generation and scale

**Built** in six steps. `../implementation/PHASE_2_REPORT.md` has the evidence for each criterion.

**Goal.** The user picks an urban character and a seed, and gets a coherent city with its own
identity. Not every city is a grid. The generator stays small and deterministic.

**Scope.** Generation grows inside `worldgen`, in steps that each end with something visible on the 2D
debug map. What each step takes from the full pipeline is in `WORLD_GENERATION.md` §1.1.

| Step | Adds | Result |
| --- | --- | --- |
| 2.1 | Seeded streets, as a network for people on foot: grid and organic | Two clearly different street networks |
| 2.2 | Curvilinear streets | A third character |
| 2.3 | Blocks and building lots | Land that can be built on |
| 2.4 | Land use, buildings and facilities, one bus route | Citizens live in a generated city |
| 2.5 | Population at city scale; walking distances are exact and remembered (up to a limit), so no estimates (skims) | The 1k and 10k scale gates |

**Not in Phase 2.** Radial, cul-de-sac and hybrid patterns; terrain, rivers and rail; car lanes,
signals and parking; 3D buildings; city editing and growth.

**Before code.** The plan is reviewed first: `../implementation/phase-2/PHASE_2_PLAN.md`. It chooses the
street-generation algorithms, the city sizes and the exact changes to `world`.

**Acceptance.**
- A2-1 The same city configuration, seed and generator version give the same world hash in Node and
  Chromium, with golden hashes for each character.
- A2-2 100 seeds per character pass every check that applies to the finished steps.
- A2-3 The characters are easy to tell apart on the debug map, and the city report shows it in
  numbers (junction types, block sizes).
- A2-4 The Phase 1 simulation runs a full weekday in a generated city of each character. No domain
  can tell whether a world was authored or generated, and the authored district still passes its
  tests.
- A2-5 Scale gates on the M1 Pro, moved here from Phase 1 (D2): one headless day ≤ 3 s at 1k and
  ≤ 30 s at 10k, with zero invariant violations; at 10k, save ≤ 1 s, load ≤ 2 s and heap ≤ 250 MB.
  These are the values of the first Phase 1 plan; the Phase 2 plan confirms them.
- A2-6 WG-4 (facility semantics), and creating a run with a 10k city takes ≤ 10 s, with
  placing everybody (WG-3).

### Phase 3 — Citizens and facilities complete

**Scope.** What the Phase 1 slice left out: friends and shared plans in a simple form (the way to school, family
outings, friends who meet; ADR-039), children under 11, staffed opening, shifts and queues, holidays and the
calendar, and the facilities that people need in their daily life: parks and swimming pools are new. The other
capabilities come with the phase that uses them ([PHASE_3_PLAN.md](../implementation/phase-3/PHASE_3_PLAN.md) §3).

**Built** in six steps. `../implementation/PHASE_3_REPORT.md` has the evidence for each criterion. All limits hold on the M1 Pro. The owner accepted it on 2026-12-25, with the exceptions in §13 of the report.

**Acceptance.**
- A3-1 7 simulated days (10k, canonical): CS-2, CS-4, CS-6; occupancy conservation zero errors.
- A3-2 Plausibility checklist passes for 100 sampled citizens.
- A3-3 CS-8 ("add sauna" fixture is data-only).

### Phase 4 — Cars and rush hour

**Scope.** Extends the journeys of Phase 1 (ADR-035) with cars that households own: driving to every kind of building and back, riding
along, and waiting at crossings, by events only (ADR-040). Generation writes down which streets there are. The plan is
[PHASE_4_PLAN.md](../implementation/phase-4/PHASE_4_PLAN.md).

**Acceptance.** §9 of the plan has the full criteria.
- A4-1 MO-1, MO-3 (without the border between two models), MO-7 (drive part). The week of Phase 3 holds with cars.
- A4-2 CS-1 with cars: ≥ 97% at work at most 15 minutes after the start of their shift.
- A4-3 Rush hour emerges: at least 2.5 times as many cars leave between 08:00 and 09:00 as at noon and as at 03:00, without any demand
  curve, and drives in the rush hour wait at crossings.
- A4-4 Headless 1 day ≤ 10 s (10k), as in Phase 3.

### Phase 5 — Public transport

**Scope.** A city of 10,000 people gets three bus lines and a train. Buses stand in the traffic and are late, vehicles are full,
people change between lines, and everybody can work anywhere in the city (ADR-041). The plan is
[PHASE_5_PLAN.md](../implementation/phase-5/PHASE_5_PLAN.md).

**Acceptance.** §9 of the plan has the full criteria.
- A5-1 MO-2 (one journey on foot, by bus, by train and on foot), MO-3, MO-6. The weeks of Phases 3 and 4 hold with the lines.
- A5-3 On working days, at least 10% of the ways to work are by line in each city, and at least 5% of the journeys by line have a
  change. It replaces the target bands for all ways, because most ways are too short in a city of 2 km.
- A5-4 At least 95% of the beds are within 600 m of a stop.

Not here any more: A5-2 (a broken bus) is in Phase 7, and tickets are in Phase 8. MO-8 (route workers) and MO-10 (drivers and depots) end,
until a phase needs them.

### Phase 6 — Presentation parity (6a: static city may start after step 2.4)

**The plan is [PHASE_6_PLAN.md](../implementation/phase-6/PHASE_6_PLAN.md).** The owner has approved all its steps (ADR-042). Steps 1 to 3
(the city stands in 3D, the look of Version 1, the speed check) replace 6a below. The rest of the plan goes simpler ways for most of the scope
and acceptance below, and where the two differ, the plan counts.

**Scope.** 6a: static scene builder (networks, terrain once it exists, recipes ported from V2,
props, chunking), camera controller, day/night lighting, sky. 6: frames + interpolation, visual
dynamics (ported V2 vehicle dynamics), pedestrians, transit and trains, synthesizer for meso,
weather, wet surfaces, reflections, optics, quality presets, UI (HUD, inspector, follow, overlays),
WebGPU evaluation gate.

**ADR-042 replaces parts of this scope:** Version 1 is the look to match, and there is no close-up model beside the events and no border between
two models. Lights, lanes, pavements and zebra crossings are part of the events.

Moved here from Phase 4 (ADR-040), before ADR-042: the close-up model of traffic near the camera (car following, lanes, traffic lights), the shapes
of crossings (W5), pavements and pedestrian crossings, close-up pedestrians, the attention region with its command, and runs that are the same for every camera
position. The events change first: streets with limited room, and crossings with lights. The phase starts with a short trial of how many
close-up cars the M1 Pro can calculate, before its plan.

**Acceptance.**
- A6-1 RA-1 visual parity sign-off by the owner; RA-2 frame budget; RA-3/RA-4 isolation tests.
- A6-2 Follow mode shows a citizen's agenda, journey legs and live position at all speeds.
- A6-3 RA-6 synthesized traffic at 600×.
- A6-4 MO-3 across the border between the two models (10⁵ transitions fuzz), MO-4 and CS-7 (both models agree), WG-6 (junction geometry), formerly A4-1 and A4-5.

### Phase 7 — Order in the streets, and city events

**Scope.** The owner decided it on 2026-12-26 (ADR-043). The phase has two halves, and **the owner reviews the first one before the second one begins.**

1. **First half: the city behaves properly.** People and vehicles do not pass through each other, public car parks work, and the elevated train gets new stations. The
   three notes below describe them.
2. **Second half: the city surprises.** The event framework of [EVENT_SYSTEM.md](EVENT_SYSTEM.md) in the package `cityevents`, the bus breakdown (moved here from Phase 5, ADR-041), the park
   concert, the fire alarm, and as an option the small car bump. If the phase exceeds its budget, the car bump is removed first.

**The plan is [PHASE_7_PLAN.md](../implementation/phase-7/PHASE_7_PLAN.md).** The owner approved it on 2026-12-27 (ADR-045). It answers the open questions of the three notes below.

**Not in 3.0:** medical emergencies, burglaries, closed streets and stops, detours, extra buses, taxis, and a separate `emergency` domain. `EVENT_SYSTEM.md` §8 lists what can come later.
Nobody is injured, and nobody dies (ADR-044).

**Acceptance.**
- A7-1 First half: each of the three notes below meets its "Done when". The collision note has none yet, so the plan writes one from its goals and tests.
- A7-2 Second half: EV-1 to EV-8 (`EVENT_SYSTEM.md` §7), with scenarios 3, 5 and 6 of `ARCHITECTURE_VALIDATION.md`, and scenario 4 if the car bump is built. Scenario 6 (bus breakdown) was A5-2.
- A7-3 The criteria and speed limits of earlier phases hold with random events off.

**For the plan of the second half:**
- The fire engine needs a station. That is a new building, and car parks change the generated cities too. If both come in one step, the cities change only once.
- People inside a park are not drawn today, so a concert would look empty. A park has room for 60 visitors.
- After a concert or an alarm, hundreds of people would come out of a door in the same instant. They should leave over a few minutes.

**Backlog: people and vehicles do not pass through each other.** The owner asked for this on 2026-12-26. It is a note for the plan of Phase 7,
not a plan. Phase 6 and its criteria stay as they are.

*What the owner saw,* while they followed a person at the end of Phase 6: people and vehicles overlap or pass through each other. In their
picture, at 08:14 on the first day, people cross a zebra crossing in two groups, and those of each group stand inside each other.

*What Phase 7 should reach:*
- **People and people:** they do not walk through each other and keep a little distance, also in groups and crowds, without trembling.
- **People and vehicles:** a vehicle slows down or stops for somebody in its way, and people let traffic pass. No vehicle drives through people
  on a pavement or a zebra crossing.
- **Vehicles and vehicles:** they keep their distance and do not visibly overlap. The traffic of today stays and is not designed again.

*Limits:* believable, not physically exact. One small addition to the simulation, with no physics engine, rigid bodies or
ragdolls, and no new dependency. The same result in every run, independent of the picture. Thousands of people and vehicles: never compare all
with all, only those nearby, and calculate nothing for each picture that is not needed. The limits for the speed of the simulation and of the picture stay, also on the M1 Pro.

*Ways the owner named,* to weigh and not decided: simple 2D outlines, looking ahead on the way, small steps aside, sorting by place, and rules for who
goes first.

*What is there already.* The plan looks at these first, and proposes something new only where they are not enough:

| Today | Where | What it means for this |
| --- | --- | --- |
| The whole walk is laid when somebody leaves, with all times | `mobility`, `pavement.ts` | Nobody can react on the way. Everybody who waits for the same zebra crossing on the same side of the street waits at one point, and all start at the same moment, at the same speed. This most likely explains the two groups in the picture |
| Crossings with lights, and lines of cars with a gap for each lane | `mobility`, `junctions.ts` and `traffic.ts` | By rule, people and cars never have the same zebra crossing at the same moment. The way to give way exists there |
| Places beside the line: at most 0.3 m for who walks, families side by side, rows at stops and doors | `presentation`, `motion.ts` (Phase 6 step 5) | Rows exist for people at stops and doors, but not at zebra crossings. Criterion 6 of Phase 6 keeps walkers at most 1 m from their place in the simulation |
| Lanes, a gap to the vehicle in front, waiting for room to come out of a building | `presentation`, `motion.ts` and `roads.ts` (Phase 6 step 5) | Vehicles already look only at those on the same street and crossing. This sorting can also find people nearby |
| Who is where outside of the buildings, and from when to when | `mobility`, `moves.ts` (Phase 6 step 5) | It knows the whole walk of a person, and the way of a car up to the next crossing. So the picture can find a meeting before it happens. The simulation must never decide with this list: it exists only while somebody watches, and it is not saved |

*What Phase 6 step 5 measured:* in 24 minutes of the evening, about 500 to 600 different pairs of a car and a person met inside each other on
the pavement, where cars come out of buildings or go in (grid city and garden suburb). No rule exists for this yet. On zebra crossings, it was
1 to 10 vehicles in a city in 21 minutes. At most 0.3% of the cars and buses touched another one. Overlapping people were not counted.

*The first question for the plan:* what can the picture solve alone, and what must the simulation decide? Somebody who really waits for a car
arrives later, and that changes the day. The simulation must not depend on whether somebody watches.

*To test:* two people who walk towards each other; crowds; people who go into and come out of buildings; vehicles in front of a zebra
crossing with people on it; vehicles that pass a bus stop; vehicles beside people on the pavement; several vehicles at one crossing; the
same result in every run, saving and loading, and the speed with the existing measurements.

**Backlog: public car parks that work.** The owner asked for this on 2026-12-26. It is a note for the plan of Phase 7, not a plan. Phase 6 stays as it is.

*What the owner saw:* car parks without a way in from the street, and cars on the grass beside apartment buildings although a car park is near.

*What Phase 7 should reach:*
- **Car parks:** each has a way in and out for cars, and a way for people on foot. It has a fixed number of spaces, with one car in each.
- **People:** who drives somewhere takes the nearest car park with a free space within a reasonable walk, parks, gets out and walks to the goal.
  Later they walk back to their car and drive on.
- **What comes first:** a real space before grass or pavement. If no space is near, everything stays as it is today, without complicated rules.

*Limits:* the smallest thing that looks right. Car parks are part of `mobility`, not a simulation of their own. No fees, fines, prices, personal
tastes, clever search or new model of traffic jams. The same result in every run.

*What is there today* (cities of seed 1, on the first Tuesday, with the code of Phase 6 step 5):

| Question of the owner | Answer from the code |
| --- | --- |
| Why has no car park a way in? | Car parks are decoration (ADR-042, point 3). `presentation` picks them among the lots without a building, and the simulation does not know them. The hedge should leave the side at the street open, but the picture takes the wrong side: **all 377 car parks of the grid city have a hedge at the street** |
| Why do cars stand on the grass? | In the simulation, a car stands "at a building", and any number fits. The picture finds up to six places beside each building, on whatever ground is there. The others are not drawn: at 11:00, 811 of 2,032 cars that stand in the grid city |
| Do the streets need other rules? | **Probably not.** Every lot has its front on a street, and every building uses one of three points on it, for people and for cars. A car park can use such a point in the same way. `worldgen` must decide which lots are car parks, instead of the picture. So the generated cities change, and old saves no longer load |
| Is there enough room? | In the grid city, yes: about 9,000 painted spaces for about 2,000 cars. **The old town and the garden suburb have no car park at all.** At 11:00, up to 22 to 35 cars stand at one office or school. In the grid city, each of these has a car park at most 154 m away |
| What does it mean for a journey? | Half of it exists: who has their car elsewhere walks to it first, and then drives (`mobility.ts`). New is the walk from the car to the goal, which bus riders have already after they get off. The time of a drive must count both walks, or people come late |
| What does it mean for who owns a car? | Nothing changes: each car belongs to one person, and `mobility` knows where it stands. But `citizens` asks in a few places whether the car stands exactly where a way begins: for bringing children to school and fetching them, and in `travelTime` (`people.ts`) for every way, also to work and to outings. With a car that stands nearby, it would count the way as a walk, and people would leave much too early. These places must change too |

*Written down before:* `MOBILITY_SYSTEM.md` §6.4 and `WORLD_GENERATION.md` W11 describe parking for the whole design. It is more than this item needs.

*Questions for the plan:* how do cars at home change? The owner wants a free car park nearby before grass there too, and at night, 1,744 of 2,032 cars
of the grid city stand at apartment buildings. Does somebody take their space when they leave or when they arrive, and what if the last
one is gone? Do the old town and the garden suburb get car parks? Cars that drive in and out cross the pavement, so this belongs together with
the item above. Point 3 of ADR-042 changes, so the owner decides it with the plan.

*Done when:* cars reach car parks from the street; no car park has more cars than spaces; people park, walk to their goal, and find their car again;
they prefer a free space nearby to the grass; and the earlier criteria and limits for speed still hold. The plan makes these measurable, with a short order of steps.

**Backlog: new stations for the elevated train.** The owner chose this on 2026-12-26: each city gets its own style, and it is built in Phase 7. It is
a note for the plan of Phase 7, not a plan. Until then, the stations keep the look and the stairs of Phase 6.

*What the owner saw:* the stations look too simple, and their stairs do not reach the pavement.

*What Phase 7 should reach:*
- **A style for each city:** glass and steel in the grid city, brick and iron in the old town, wood and a garden roof in the garden suburb. The owner chose them
  from pictures drawn in the 3D city, by day and at night.
- **Stairs that people could use:** they end on a pavement, and they never cut into a building. The second part is the owner's own condition.
- **Room for people on foot:** they walk around the stairs, and not through them.

*What is there today* (code of Phase 6 step 5, and a trial in nine cities: three characters, seeds 1 to 3):

| Today | Where | What it means for this |
| --- | --- | --- |
| The place for the stairs is only checked for roads and houses. Nobody asks if they end on a pavement: 15 of 27 end beside it, up to 24 m away. Only one of the two platforms has stairs | `presentation`, `track.ts` | Look for the place along the pavements around the stop instead. The check must be strict and count walls, roofs, awnings and doorsteps. In the first trial, 17 of 53 stairs touched a building, and 7 of these reached into a wall. After the correction, none did, and 52 of 54 platforms got stairs. The other two need another answer, such as a bridge over the track |
| Houses under the track have at most two floors | `presentation`, `track.ts` | The new platforms are wider (3.6 m), so this must hold for houses within 6 m of a station. In the trial, 21 houses beside the 27 stations became lower |
| Stairs need 1.7 m of the 3 m of pavement. People walk along the middle of it and know nothing about stairs | `mobility`, `pavement.ts` | The simulation or the picture must lead them past, together with the item about people and vehicles above |
| Who waits for a train stands on the pavement below, at the crossing | `mobility`, `pavement.ts` (`stopBeside`) | Whether they wait on the platform instead is a question for the plan, because the way up takes time |

*Limits:* the look belongs to the picture alone, and the simulation does not depend on it. The limits for the speed of the picture stay. All three stations of a
city together have about 35,000 (glass), 80,000 (brick) or 55,000 (wood) triangles, of 1.1 to 2.4 million in a picture. This is counted, and not yet timed on the
M1 Pro.

*Done when:* each city has its own style; all stairs end on a pavement; no stairs cut into a building, in many cities of each character; nobody walks through stairs;
and the earlier criteria and limits still hold. The plan says what happens at a platform without a good place for stairs.

### Phase 7.5 — Bus stops

**Scope.** The owner approved it in principle on 2026-12-29 (ADR-046). The city has had fixed bus stops since Phase 5, but the 3D view shows nothing there. This phase makes them visible and corrects where buses stand, in three steps:
one list of stops with corrected places; signs, shelters and benches in 3D; information on click and the report.

**The plan is [PHASE_7_5_PLAN.md](../implementation/phase-7-5/PHASE_7_5_PLAN.md).** It holds the details, the limits, the effect on saves and what stays out.

**It is built** since 2026-12-30, with the owner's go of that day. The owner accepted it that day with four documented deviations, which count for Phase 7.5 only ([report](../implementation/PHASE_7_5_REPORT.md), §10). Phase 7 itself solves the room for the bus behind a broken bus.

**Acceptance.** The criteria in §9 of the plan.

### Phase 8 — Economy

**Scope.** Extends the economy core of Phase 1 (ADR-037): one payday a week with rent, pensions, child benefit, the costs of businesses and a fixed cost for a car;
shops of one type as one company; a city account; transit fares; a weekly summary of the ledger; and the money on the page. Prices stay fixed.
A step of its own, which belongs to `mobility` and not to the economy, keeps the planned and the actual arrival of each journey, for all systems.

**The plan is [PHASE_8_PLAN.md](../implementation/phase-8/PHASE_8_PLAN.md).** It holds the rules, the limits and all criteria. The plan and the README of the package take the place of an `ECONOMY_SYSTEM.md`.

**All four steps are built** since 2026-12-31, with the owner's go of that day. The [report](../implementation/PHASE_8_REPORT.md) went through ChatGPT's formal audit.
The owner then accepted eight missed goals **for Phase 8 only** (§13 of the report). The targets stay, and the planning of Phase 9 evaluates each of the eight and decides whether to repair it.

**Not in Phase 8, and not in 3.0** (owner, 2026-12-29): stock, production, freight, prices that change (U6), a labour market. They are in Phase 10+.

**Limits towards Phase 7.5** (owner, 2026-12-29). Fares use the moment of boarding that exists. The economy does not depend on how bus stops look, and costs for building or maintaining them are optional at most.
Bus stations stay out of 3.0. Phase 8 can be built after Phase 7 without Phase 7.5.

**Acceptance.**
- A8-1 Ledger conservation invariant (sum over all accounts + external sinks/sources constant).
- A8-2 30 canonical days: ≥ 95% of businesses solvent. A business is one of the four companies, so all four are. In addition, at most 30% of the
  single shops need help from their company. No household's balance diverges unboundedly (criterion 3 of the plan has the numbers).
- A8-3 Moved to Phase 10+, with the freight.
- A8-4 Behavioural coupling test: halving household incomes reduces restaurant visits by ≥ 30% and
  raises grocery share.
- A8-5 Planned and actual arrival: criteria 15 to 18 of the plan.

**Early validation beside the criteria** (owner, 2026-12-31): a first run of 90 days, nightly counts of contacts, a nightly run that can be trusted, and a measurement with 15,000 people
([PHASE_8_PLAN.md](../implementation/phase-8/PHASE_8_PLAN.md) §9.1). They change no criterion. What is not ready before the internal review of the report goes back to Phase 9.

### Phase 9 — Scale, stability and 3.0 release

**Scope.** Performance work to targets (`PERFORMANCE_STRATEGY.md` §10 initial targets), governor
tuning, route workers if needed, large preset, save/load hardening and migrations, 90-day soak,
determinism across Node/Chrome, UX polish (speed presets, notifications, city report), docs.
Before that, one test checks Phases 7, 7.5 and 8 together ([REVIEW_PROCESS.md](../implementation/REVIEW_PROCESS.md) §3).

**Acceptance (= 3.0 release criteria).**
- A9-1 All initial targets in `PERFORMANCE_STRATEGY.md` §10.2 met on M1 Pro.
- A9-2 Scenario 7 (90 days) passes with zero invariant violations and stable KPIs.
- A9-3 All seven validation scenarios pass as executable tests in CI (scenarios 3 to 6 in their smaller form of ADR-043; scenario 4 only if the car bump is built).
- A9-4 SD-1..SD-7.

**All four are proven in full on the final code of Phase 9,** A9-1 with 15,000 people supported and A9-2 with 15,000 people over 90 days. The early validation in Phase 8 does not count as proof.

### Phase 10+ (post-3.0)

Population dynamics (births, ageing, migration; deaths only after a new decision of the owner, ADR-044), urban development (vacancy-driven
redevelopment via local regeneration W7–W10), player intervention (zoning, transit editing,
closures, policies), bicycles/trams, long-term targets (50k).

**More of the economy** (moved from Phase 8 by the owner on 2026-12-29): stock in shops, a warehouse, freight orders and lorries first (design in §12 of
[PHASE_8_PLAN.md](../implementation/phase-8/PHASE_8_PLAN.md)), then production, prices that change (U6) and a labour market.
Its criterion is the former A8-3: ≥ 98% of restock orders delivered within their window in undisrupted days.

### Not placed yet

- **Terrain, river or coast, and bridges.** After 3.0 (owner, 2026-12-29, point 7 of the Phase 8 plan). ADR-030
  gives them no phase and Phase 2 leaves them out. Cities are flat until they get one.
- **Traffic mitigation:** other routes around a blocked street, and help for vehicles that are stuck. The owner
  wants its scope assessed on its own (2026-12-29). It is not in Phase 7 or 8.
- **Radial, cul-de-sac and hybrid street patterns.** Added when justified (`WORLD_GENERATION.md` §4, W4).

---

## 3. Milestones

| Milestone | Content | Demo |
| --- | --- | --- |
| M0 | Phase 0 done | Headless deterministic toy sim; worker clock in browser |
| M1 | Phase 1 | A district of about 100 citizens living their week on the 2D debug map, with an inspector |
| M2 | Phase 2 | Cities with different characters, generated from a seed and lived in; 10k citizens headless |
| M3 | Phase 3 | Families, escorts and shared plans; every facility type of daily life at work |
| M4 | Phase 4 | Cars and pedestrians commuting on the 2D debug map; rush hour emerges; follow a citizen |
| M5 | Phase 5 | Multimodal commutes with buses and trains; crowding |
| M6 | Phase 6 | Visual parity with V2 on V3 architecture (6a earlier: a generated city rendered statically) |
| M7/M8 | Phases 7, 7.5 & 8 | Nobody walks or drives through others; a concert, a fire alarm and a bus breakdown, and the city reacts; buses stop at real bus stops; money flows |
| **3.0** | Phase 9 | Release |

---

## 4. Testing strategy

| Level | What | Tooling | When |
| --- | --- | --- | --- |
| Unit | Pure functions, stores, algorithms (graphs, routing, scheduler, IDM, utilities) | Vitest | every PR |
| Property | Ordering, conservation, graph invariants, routing optimality vs. Dijkstra, micro/meso conservation fuzz | fast-check | every PR (short), nightly (long) |
| Domain harness | One domain with fake ports (e.g. citizens + stub mobility) | Vitest | every PR |
| Scenario | The 7 validation scenarios + regression scenarios as JSON scenario files run by `cityscape scenario` with assertions | headless | PR (short ones), nightly (all) |
| Determinism | Same-process, cross-process, save/load, Node vs Chrome | `cityscape verify` | PR (short), nightly (long) |
| Golden | World hashes, snapshot schema manifest, frame schema | Vitest | every PR |
| Performance | `PERFORMANCE_STRATEGY.md` §9 suites | `tools/bench` | nightly; PR for touched packages |
| Browser | Smoke (loads, no console errors, context loss), visual regression vs. approved screenshots | Playwright | PR (smoke), nightly (visual) |
| Soak | 90-day canonical runs | headless | weekly |

**Definition of done for any PR touching a domain:** tests for new behaviour; serialization and
invariants updated; no new lint/dependency violations; determinism tests green; benchmark deltas
within gates or justified in the PR.

---

## 5. Process notes for AI-assisted implementation

- Who reviews what, and when, is in [REVIEW_PROCESS.md](../implementation/REVIEW_PROCESS.md) (Phases 7, 7.5 and 8).
- Each phase starts with a short design delta (what this phase adds to these documents) reviewed
  before code.
- Work in vertical slices: a scenario test is written first (red), then the domain work makes it
  green.
- Agents implement against the interfaces in these documents; any needed interface change is made
  in the document in the same PR.
- Version 2 code is consulted only through `../v2-audit/ASSET_AUDIT.md` and the tag
  `v2.0-final`; ports are recorded in the audit table.
