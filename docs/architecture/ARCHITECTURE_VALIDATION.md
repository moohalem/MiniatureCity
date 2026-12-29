# Cityscape 3.0: Architecture Validation Scenarios

**Purpose.** Demonstrate, before implementation, that the architecture handles the seven required
scenarios. For each: which systems interact, what data is exchanged, how the simulation
progresses, and what the executable scenario test asserts. These walkthroughs become the scenario
files run by `cityscape scenario` in CI (`DEVELOPMENT_ROADMAP.md` §4).

Notation: `domain.port.call()` is a request or query; `Message{…}` is a domain message;
`Imposition{…}` is an event consequence; ⏱ marks a DES event; ▶ marks micro-step work.

---

## Scenario 1: Morning commute (walk → bus → train → walk)

**Setup.** Citizen *Ana* (office worker, shift 08:30–17:00, no car, transit pass). Home in
residential district north; office in CBD. Bus 4 stops 350 m from home and serves Central Station;
rail line R1 runs Central → Harbor (2 stops); office 400 m from Harbor station.

### Systems involved
citizens (agenda, decisions, HFSM), facilities (Residence, Workplace admission), mobility
(planner, RAPTOR, JourneyManager, walk executor, TransitOps bus, RailOps train, manifests),
economy (fare via pass, lateness KPI), environment (weather for walking utility), sim-host
(fidelity), presentation (if watched).

### Progression

```mermaid
sequenceDiagram
  participant C as citizens (Ana)
  participant F as facilities
  participant M as mobility
  participant T as TransitOps/RailOps
  Note over C: 03:00 ⏱ agenda built: wake 06:40, work 08:30–17:00 (mandatory)…
  C->>C: 06:40 ⏱ wake (needs review: energy restored, hunger low)
  C->>C: 06:40–07:40 home.routine + eat.home (activity, DES end)
  C->>M: 07:40 ⏱ planner.options(home→office, arriveBy 08:30)
  M-->>C: options: [walk 52 min], [walk+bus4+R1+walk 41 min, 1 transfer], [bus4 only + walk 48 min]
  C->>C: utility (time, transfers, walking tolerance, crowding est.) → choose transit option
  C->>M: journeys.start(option)  (habit cached for tomorrow)
  M->>F: leave(Ana, home)
  M->>M: leg 1 walk 350 m (meso: one ⏱ at 07:44:20, or micro ▶ if in attention region)
  M->>T: leg 2 wait at stop 14 for trip 4-0731 (queue append)
  T->>T: ⏱ bus arrives 07:52 (delay +1 min from congestion upstream)
  T->>M: boarding: Ana boards (load 38/60), manifest += (Ana, alight=Central)
  T->>T: bus runs links (meso queues / micro IDM) … ⏱ arrive Central 08:08
  T->>M: alight Ana → leg 3 transfer walk 120 m to platform 2
  M->>T: leg 4 wait platform 2 for R1 08:13
  T->>T: ⏱ train arrives, dwell, boards (manifest) … ⏱ Harbor 08:21
  M->>M: leg 5 walk 400 m → ⏱ arrive office entrance 08:26
  M-->>C: JourneyArrived{j, entrance}
  C->>F: requestEntry(Ana, office, work)
  F-->>C: Admitted (staff count +1, office opens fully at min staff)
  C->>C: location = AtFacility(office), activity work until 17:00 ⏱
```

### Data exchanged

| From → To | Data |
| --- | --- |
| citizens → mobility | `PlanRequest{citizen, from, to, arriveBy, modes}`; chosen `JourneyOption` |
| mobility → citizens | `JourneyOption[]` (legs, times, transfers, cost, crowding); `JourneyArrived`; ETA updates |
| mobility → facilities | `leave(home)` at start |
| citizens → facilities | `requestEntry(office, work)` → `Admitted` |
| TransitOps internal | stop queue entries, manifests `(citizenId, alightSeq)`, dwell counts |
| mobility → TravelTimeModel | observed link times, trip delays (feeds tomorrow's skims and RAPTOR real-time) |
| sim → presentation | if micro: Ana's pedestrian record, bus and train records with load and door state |

### Assertions (scenario test)
Ana arrives before 08:30; journey has 5 legs with consistent timestamps; Ana is in exactly one
container at every check (home → walk → stop queue → bus manifest → transfer → platform queue →
train manifest → walk → office); bus and train loads match manifests; fare/pass usage recorded.

---

## Scenario 2: School day

**Setup.** Primary school (420 seats, 30 staff), 08:00–15:00 on school days. 390 enrolled
children; 25 teachers live across the city; parents with escort duties.

### Systems involved
citizens (children, parents' escort obligations, teachers' work), facilities (Education
capability: timetable, seats, admission; Workplace for staff), mobility (walking parties, car
drop-off with short curb stops, buses), calendar (school days vs. holidays), economy (teacher wages).

### Progression

1. ⏱ 03:00 agendas: children get `school 08:00–15:00` (mandatory) from their enrollment;
   parents with escort duty get `escort.dropoff` (07:35–07:55) and `escort.pickup` (15:00–15:20)
   unless another household adult takes it (household obligation assignment, deterministic by
   availability); children ≥ 10 may travel alone (data-pack rule); teachers get
   `work 07:30–16:00` from the staff timetable.
2. ⏱ 07:30–07:55: escort pairs travel as **parties** (one journey, two travellers: walk together or
   one car with drop-off leg). Car drop-off: drive leg to the school's curb point, short stop
   (`dropoff` dwell 30–60 s in micro, capacity of the curb zone respected; queue forms if full) →
   child's walk leg to the pedestrian entrance; parent continues to work (journey extension).
3. Admission: `requestEntry(child, school, school)` → `Admitted` while seats remain; the Education
   capability counts students and staff separately; **capacity is respected by construction**
   because enrollment never exceeds seats and admission refuses non-enrolled visitors.
4. Teachers arrive (own commutes); the school capability's `isOpen` requires minimum staff for
   lessons; if a teacher is late (e.g. disrupted journey), the class still runs (data rule) and a
   lateness KPI is recorded.
5. ⏱ 15:00 school ends: children's activity ends; those with pickup wait at the entrance (queue
   in facility forecourt site) until the escort arrives (`JourneyArrived` of escort → party
   formed) or walk home in friend groups (joint activity "walk home" for neighbours).
6. After school: utility decisions (playground, friend's home, home) with parental rules.
7. Holiday or weekend: calendar `dayKind` ≠ weekday → no school items in agendas.

### Data exchanged
Enrollment and timetable (facilities → citizens at agenda time); household obligation assignment
(citizens internal); party journeys (`travellers` arrays) in mobility; curb zone occupancy (mobility
parking/curb); admission results; teacher payroll postings (economy, weekly).

### Assertions
School occupancy ≤ seats at all times; every enrolled child present by 08:15 on undisrupted days
(≥ 98%); no child < 10 travels without an adult; all children home or at a supervised activity by
18:00; curb-zone queue length bounded and cleared by 08:10.

---

*ADR-043 made scenarios 3 to 6 smaller. They describe what the second half of Phase 7 builds (`EVENT_SYSTEM.md`), and its plan sets the numbers that are missing here.
Each event is started by command, with random events off.*

## Scenario 3: Concert in a park

**Setup.** On a Tuesday, a park has a concert in the evening. The city knows it before people plan their day at 03:00.

**Systems.** cityevents (the event), citizens (the outing), facilities (room in the park), mobility (the ways there and back), presentation (stage and audience).

**Progression.**
1. At 03:00, some people choose the concert as their outing, alone, with family or with friends. How many come is a result, not a target.
2. They leave home in time, and walk, drive or take a line, as for every outing.
3. The park lets them in while there is room.
4. After the end, they leave over a few minutes and decide what to do next.

**Assertions.** There are never more people in the park than it has room for. Nobody loses work or school for the concert, and no small child is alone. After the end, everybody has left, and the park has its normal room again.
The speed limits hold at the end of the concert (gate G4).

---

## Scenario 4: Small car bump (only if it is built)

**Setup.** At 08:05 on a working day, two cars bump into each other on a main street that a bus line uses.

**Systems.** cityevents, mobility (the slower street, the police car), presentation.

**Progression.**
1. The event begins, by command. No overlap of vehicles has a part in it.
2. Cars and buses pass the line at the next crossing with larger gaps. A longer line forms, and buses can be late.
3. A police car comes, stays for a while, and drives back. The street is as before.

**Assertions.** Nobody is hurt. No car and no bus takes another way because of it. After the end, the gaps are as before, and the line gets shorter again. The police car is back at its station.

---

## Scenario 5: Fire alarm

**Setup.** At 14:20 on a working day, there is a fire alarm in an office.

**Systems.** cityevents, facilities (closed), citizens (what to do next), mobility (the ways, the fire engine), presentation (smoke, alarm, fire engine).

**Progression.**
1. The office is closed. Everybody inside walks out over a short time. Workers wait in front of it, and visitors decide what to do next.
2. The nearest fire engine drives there. It may pass waiting cars and red lights.
3. It stays for a while, and drives back. The event is over, and the workers go back in, on the same day (`EVENT_SYSTEM.md` §4).

**Assertions.** Everybody is out within the time that the plan sets, and nobody goes in before the end. Nobody is hurt, and nothing is damaged. If the fire engine does not come, the time limit ends
the event. A second alarm in the same office at the same time keeps it closed until both are over.

---

## Scenario 6: Bus breakdown

**Setup.** At 17:20 on a working day, a full bus has a problem at a stop. This was criterion A5-2.

**Systems.** cityevents, mobility (the trip that ends), citizens (another way), presentation.

**Progression.**
1. The bus opens its doors at the stop, and its trip ends there.
2. Everybody aboard gets off and looks for the best way again: the next bus, another line, or on foot.
3. The people at the later stops do not know it, and take the next bus. It can be full, and then they decide again, as today.

**Assertions.** Nobody is left in the bus, and all of its riders reach their goal or choose something else. The next trips start on time. No small child is alone.

---

## Scenario 7: Long-term simulation (several months)

**Setup.** Medium city (15k citizens), 90 days canonical mode at maximum headless speed, then
continued interactively.

### Systems involved
All. Key long-run mechanisms: calendar (weeks, holidays, seasons), environment (seasonal weather),
economy (payroll cycles, rent, prices, business solvency), citizens (needs,
habits, social tie maintenance, budgets), facilities (hours, staffing, damage repair), mobility
(skims learned from observations), cityevents (the events of 3.0, by chance), sim-host (autosaves, log
compaction, invariants).

### Progression and what keeps it stable

| Cycle | Mechanism | Stability property |
| --- | --- | --- |
| Daily | Agenda rebuild, habits, skims update, ledger compaction into daily summaries, event programme proposals | Agendas regenerate from obligations; no accumulation of stale plans |
| Weekly | Payroll, school week, weekend patterns, market days, social tie decay/strengthening | Wages = sum of postings; ties bounded (cap 12) |
| Monthly | Rent, transit passes, business accounting (profit) | Ledger conservation; solvency KPIs |
| Seasonal | Weather distributions, daylight, holiday calendar | Outdoor activity shares shift plausibly |
| Continuous | City events by chance | Every event ends within its time limit and leaves nothing behind (EV-2) |

**Data growth control:** event log `city` level only kept long-term (compact), domain logs in ring
buffers; journeys freed on arrival (arena free lists); ledger detail kept for 7 days then summarised;
autosnapshots rolling; scheduler far-queue buckets recycled.

**Urban activity changes over time:** restaurant popularity follows habits and word of mouth
(social channel), businesses with low revenue cut hours (data policy) or, post-3.0, close;
unemployment and vacancies are matched weekly by a simple labour market (economy: vacancy →
citizens with matching occupation within commute tolerance apply → hire), so employment persists
while individual jobs change.

### Assertions
- Zero invariant violations over 90 days; state hash stable when the 90-day run is repeated.
- Employment rate stays within ±3 points of initial; school attendance ≥ 97% on school days.
- Household balances: median grows or is stable; distress rate within band.
- Business solvency ≥ 95%, where a business is one of the four companies of Phase 8. (Freight on-time ≥ 98% moved to Phase 10+ with the freight, 2026-12-29.)
- Transit KPIs on undisrupted weekdays stable (on-time ≥ 85%).
- Sim worker memory growth ≤ 5% per 30 days after day 7; headless throughput constant (no slowdown
  over time).
- Save at day 45, load, continue → identical hash at day 90.

---

## Cross-scenario check: does any interaction bypass the architecture?

| Interaction | Mechanism used | OK |
| --- | --- | --- |
| Citizen enters/leaves a building | requests to facilities, two-phase hand-over with mobility | ✓ |
| Any movement | mobility journeys/legs only | ✓ |
| Event consequences | four effects, read from the active events (ADR-043) | ✓ |
| Money | economy requests/postings at activity completion or schedules | ✓ |
| Fire engine, police car | a service vehicle of mobility, sent because of an active event | ✓ |
| Rendering | frames only; commands back | ✓ |
| Randomness | keyed RNG per entity/purpose | ✓ |
| Time | One advance loop: next-event DES + gated 100 ms micro steps | ✓ |

No scenario requires a domain to write another domain's state, a renderer to decide anything, or a
subsystem to generate demand on behalf of citizens.
