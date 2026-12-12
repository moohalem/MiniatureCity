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

## Scenario 3: Concert with thousands of visitors

**Setup.** Arena (capacity 6,000) books a concert Saturday 20:00–22:30 (gates 18:30). Announced 10
days earlier.

### Systems involved
cityevents (gathering template, programme, announcement, phases, `DemandAttractor`), facilities
(Venue capability: tickets, gates, capacity; FoodService), citizens (awareness, attendance decision,
companions, travel mode choice), economy (ticket sales, F&B spend), mobility (car trips, parking
capacity, taxis, transit crowding, extra services, crowd cohorts at egress), emergency (police
presence per template), presentation.

### Progression

1. ⏱ Day −10: the arena's Venue programme (facilities) reserves the slot → `cityevents.schedule()`
   → `CityEventAnnounced{event, genre, price}` (broadcast channel; reach by traits).
2. Days −10…0: citizens aware of it evaluate attendance during agenda planning or social
   invitations (utility: culture trait, genre taste, price vs. budget, travel time skim, friends
   going). Accepting buys a ticket: `facilities.book()` (seat capacity) + `economy.book()` (payment).
   Joint activity groups form. Expected ~5,200 tickets sold (an outcome, not a target).
3. The venue emits `VenueDemandForecast{event, ticketsSold}` (facilities message). The transit
   operator's `OperatorPolicy.onEventDemand` (`MOBILITY_SYSTEM.md` §7.5) decides: above a threshold, add
   **extra trips** on lines serving the venue's station (timetable extension ⏱ applied at
   −1 day; RAPTOR sees them).
4. Day 0 ⏱ 17:00–19:45: attendees' agendas contain `event.attend` with gate time; each chooses a
   departure time and mode: car (parking capacity near venue limited → planner's parking choice
   returns farther garages, walking egress), transit (crowding forecast lowers utility), taxi
   (taxi dispatcher sees demand; rebalancing rule moves idle taxis to venue rank). Road meso queues
   on links near the arena exceed capacity → speeds drop → observed in TravelTimeModel → other
   citizens' routes avoid the area.
5. ⏱ 18:30 `gatesOpen`: arrivals → `requestEntry(arena, event.attend)` with ticket → admitted
   through gates with service rate (gate queue in forecourt; micro if watched).
6. ⏱ 20:00 `show`; F&B purchases during the event (economy postings at activity completion).
7. ⏱ 22:30 `egress`: ~5,000 activity ends at once. Journeys start in a burst. The routing budget
   queues requests; most are **habit/precomputed reverse options** (the arrival journey reversed,
   validated), so few exact queries are needed. Walkers to the station travel as **crowd cohorts**
   (meso) or individuals (micro). Station platform queues grow; denied boardings trigger
   `JourneyDisrupted{crowding}` → some choose to walk, wait, or take taxis.
8. ⏱ 23:30 `resolving`: venue teardown; event resolved; summary in event log (attendance, revenue,
   peak station crowding, average egress time).

### Data exchanged
`CityEventAnnounced`, bookings and tickets, ticket/F&B postings, extra trips (timetable delta),
parking capacity queries, taxi requests, link observations, platform queue sizes, crowding
messages; frames with high pedestrian counts (presentation uses crowd LOD).

### Assertions
Attendance ≤ capacity; every attendee holds a ticket; ≥ 90% of attendees arrive before 20:15;
egress: venue empty by 23:15; station queue drains by 00:15; no conservation errors; arena-area link
speeds drop ≥ 30% during arrival peak (traffic changes) and recover after.

---

## Scenario 4: Road accident

**Setup.** 08:05 weekday, wet road. A collision on arterial link *L* (2+2 lanes) used by bus 7.

### Systems involved
cityevents (hazard model, collision template, impositions, cascade to medical), mobility (vehicles
involved, closure overlay, rerouting, bus detour, disrupted journeys), citizens (drivers, bus riders,
waiting passengers, onlookers), emergency (dispatch police, ambulance, tow), facilities (hospital
admission), economy (lateness), presentation.

### Progression

```mermaid
sequenceDiagram
  participant H as cityevents (hazard)
  participant E as cityevents (event)
  participant M as mobility
  participant C as citizens
  participant EM as emergency
  participant F as facilities
  H->>H: ⏱ Poisson draw: collision on L at 08:05 (rate ∝ vehicle-km × wetness × density)
  H->>E: report(collision, L@offset, vehicles v1,v2) → CityEvent#91 triggered (severity 150)
  E->>M: Imposition LaneClosure{L eastbound, both lanes}
  E->>M: Imposition VehicleDisabled{v1, v2}
  M->>M: overlay: L eastbound capacity 0, micro: vehicles stop behind, meso: queue holds
  M->>M: byLinkSoon[L] → 38 drive legs → reroute (budget) → ETA deltas
  M-->>C: JourneyDisrupted{cause:closure, options} to drivers with ETA +>5 min
  M->>M: bus 7 pattern uses L → detour variant (skip stops S22, S23)
  M-->>C: JourneyDisrupted to riders aboard bus 7 alighting at S22/S23 and to waiting at S22/S23
  C->>C: riders choose: alight earlier + walk, stay and walk back, or other route
  E->>E: awareness radius 80 m: nearby citizen calls after 1.5 min ⏱ → phase reported
  E-->>EM: IncidentReported{#91, needs: police 1, ambulance (1 casualty), tow 2}
  EM->>M: fleets.dispatch(police P3), (ambulance A1), (tow T2, T5) with emergency priority
  M-->>EM: UnitArrived ⏱ 08:15 (A1), 08:13 (P3)
  EM->>E: markPhase(onScene), casualty → report(medical trauma) → CityEvent#92 (cause #91)
  EM->>M: A1 transports patient → hospital, F: requestEntry(hospital ER) → Admitted
  EM->>E: tow complete ⏱ 08:47 → markPhase(clearing) → LaneClosure reduced to 1 lane
  E->>E: ⏱ clearing timer 15 min → resolved: lift impositions
  E->>M: overlays restored, networkVersion bump, detour removed
```

### Effects on systems
- **Traffic:** spillback upstream of L (meso storage fills → upstream links block → measured as
  travel-time increases), alternative routes load up.
- **Buses:** bus 7 runs a detour (delay +6 min), real-time delay propagates to downstream stops
  and to RAPTOR; following trips also delayed until closure lifts (bunching may emerge).
- **Passengers:** riders and waiters replan (walk, other line); some arrive late to work →
  lateness KPI (economy).
- **Emergency:** three units busy ~45 min, reducing coverage (a second incident nearby would get a
  slower response: emergent).
- **Citizens:** onlookers (low-severity curiosity) briefly stop; the injured driver becomes
  `Incapacitated(hospital)`; their household is notified (`HouseholdMemberHospitalised`) and may
  change plans.

### Assertions
Drive legs through L rerouted within 1 game minute; bus 7 detour applied at the same instant; no vehicle
enters closed lanes; ambulance arrival time equals routed ETA ±10%; hospital occupancy +1; all
impositions lifted at `resolved`; event log contains causal chain #91 → #92.

---

## Scenario 5: Building fire

**Setup.** 14:20, a restaurant on the ground floor of a mixed-use building (Residence 24 units +
FoodService) ignites.

### Systems involved
cityevents (fire hazard model, FireBehaviour, impositions), facilities (closure, evacuation,
damage), citizens (occupants evacuate, nearby citizens react, residents displaced), mobility
(street closure, hazard zone costs, stop closure), emergency (fire units, ambulance, police),
economy (lost revenue, temporary housing costs), environment (wind for spread).

### Progression

1. ⏱ Hazard draw → `report(fire, facility B)` → CityEvent#140 `triggered`, intensity 0.1.
2. Large facility with alarm → auto `reported` after 60 s; `Imposition Evacuation{B}`;
   `FacilityClosure{B}`; `HazardZone{circle 30 m, smoke}`.
3. **Facilities** handles evacuation: all occupants (restaurant customers, staff, residents at
   home) receive `EvacuationOrdered` → citizens enter `Emergency` state → mobility walk journeys to
   the assembly point (site in front of the neighbouring plaza) with `AreaAvoid`. Restaurant
   activity aborted: purchases not settled (economy rule: unpaid meals written off to business).
4. **Citizens nearby** (perception via HazardZone) avoid the area or watch from outside the
   cordon (onlooker utility by curiosity trait); passers-by reroute.
5. **Emergency:** fire engines F1, F2 + ambulance + police dispatched; ETA via routing (traffic
   may delay them; signal pre-emption in micro).
6. **FireBehaviour** ⏱ every 30 s: intensity grows until suppression > growth; damage accumulates;
   spread hazard to adjacent building if intensity > 0.6 for 5 min (wind from environment).
7. **Mobility:** `LinkClosure` on the street segment in front (fire engines on scene), bus stop
   in front closed (`StopClosure`) → bus detour/skip, riders notified.
8. ⏱ Contained (intensity → 0) → overhaul 20 min → `clearing` → resolved. Impositions lifted
   except `FacilityDamage{B, 0.35}` which keeps B closed for a repair period (days, by damage) via
   facilities' own state.
9. **Aftermath:** residents of B are **displaced**: households get a temporary residence (Lodging
   capability: hotel/shelter; economy: cost to city account in 3.0) until repair; their agendas use
   the new home; the restaurant's staff have no workplace (shift cancelled → `ShiftCancelled`;
   economy: wages policy), customers choose other restaurants (demand shifts emergently).

### Data exchanged
Evacuation lists (facilities → citizens), hazard zones (citizens perception, mobility costs),
dispatch and unit states, closures, damage state, lodging assignments, postings.

### Assertions
All occupants out of B within 5 game minutes of evacuation order (or recorded as casualties);
B occupancy 0 until repaired; impositions lifted at resolution except damage-driven closure owned by
facilities; residents have a valid home each night; no citizen enters B while closed.

---

## Scenario 6: Public transport disruption (bus breakdown)

**Setup.** 17:20, bus 4 (trip 4-1712, load 52/60) breaks down between stops S9 and S10.

### Systems involved
cityevents (breakdown hazard or report), mobility (VehicleDisabled handler, TransitOps
cancellation/replacement policy, JourneyManager reverse indexes, planner), citizens (stranded
riders, waiting passengers, planned riders), emergency/service (tow/recovery), presentation.

### Progression

1. ⏱ Breakdown hazard selects bus B-17 (vehicle-km weighted, older vehicle) → CityEvent#201 →
   `VehicleDisabled{B-17}` and `LaneClosure{link, lane 0}` (bus blocks the right lane).
2. **TransitOps:** trip 4-1712 cancelled from current position; operator policy: spare bus at depot
   → replacement trip 4-1712R starting at S10 in ~18 min (block extended); timetable view updated;
   RAPTOR real-time sees cancellation + replacement.
3. **JourneyManager** lookups:
   - `byVehicle[B-17]` → 52 riders aboard: they are **stranded**; mobility moves them to the
     curb (micro: they step off; meso: placed at the link position) and sends
     `JourneyDisrupted{cause:'vehicleDisabled', options}` with options computed by the planner:
     walk to S10 and take the next bus 4 (+12 min), walk to a different line, walk all the way,
     taxi (if affordable).
   - `byStop[S10…S15]` → 31 waiting passengers: notified the trip is cancelled; next trip ETA.
   - `byTrip[4-1712]` → citizens whose planned journeys include this trip later (e.g. planning to
     board at S14) → re-validated; options updated before they arrive at the stop.
4. **Citizens decide** (utility with punctuality, walking tolerance, weather, money): e.g. 20 walk
   to S10, 15 walk to line 9, 10 walk home (short distance), 7 take taxis → taxi demand spike.
5. **Secondary effects (emergent):** next bus 4 trip receives both its own riders and the stranded
   ones → crowding, denied boardings at S11–S12 → more replanning; dwell times increase → that bus
   is delayed → **bunching**; line 9 loads increase; taxi wait times rise; some citizens arrive home
   late → evening agendas shift (e.g. skip gym), restaurants near S10 get walk-in customers.
6. Recovery vehicle (service unit) tows B-17 ⏱ 18:05 → lane reopened; event resolved.

### Assertions
Every rider aboard B-17 gets a disruption message at the same instant; no rider remains in a
manifest of a disabled vehicle; replacement trip appears in RAPTOR results; stranded riders all
reach their destination or a chosen alternative activity by 20:00; conservation holds.

---

## Scenario 7: Long-term simulation (several months)

**Setup.** Medium city (15k citizens), 90 days canonical mode at maximum headless speed, then
continued interactively.

### Systems involved
All. Key long-run mechanisms: calendar (weeks, holidays, seasons), environment (seasonal weather),
economy (payroll cycles, rent, prices, business stock and solvency, freight), citizens (needs,
habits, social tie maintenance, budgets), facilities (hours, staffing, damage repair), mobility
(skims learned from observations), cityevents (programmes, hazards), sim-host (autosaves, log
compaction, invariants).

### Progression and what keeps it stable

| Cycle | Mechanism | Stability property |
| --- | --- | --- |
| Daily | Agenda rebuild, habits, skims update, ledger compaction into daily summaries, event programme proposals | Agendas regenerate from obligations; no accumulation of stale plans |
| Weekly | Payroll, school week, weekend patterns, market days, social tie decay/strengthening | Wages = sum of postings; ties bounded (cap 12) |
| Monthly | Rent, transit passes, business accounting (profit), restock policy adjustment | Ledger conservation; solvency KPIs |
| Seasonal | Weather distributions, daylight, holiday calendar | Outdoor activity shares shift plausibly |
| Continuous | Hazards → incidents → repairs; vehicle wear → breakdown rates | Damage repaired, vehicles replaced from depot spares |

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
- Business solvency ≥ 95%; freight on-time ≥ 98%.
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
| Event consequences | impositions → handlers → messages | ✓ |
| Money | economy requests/postings at activity completion or schedules | ✓ |
| Emergency vehicles | emergency → mobility `dispatch` | ✓ |
| Rendering | frames only; commands back | ✓ |
| Randomness | keyed RNG per entity/purpose | ✓ |
| Time | One advance loop: next-event DES + gated 100 ms micro steps | ✓ |

No scenario requires a domain to write another domain's state, a renderer to decide anything, or a
subsystem to generate demand on behalf of citizens.
