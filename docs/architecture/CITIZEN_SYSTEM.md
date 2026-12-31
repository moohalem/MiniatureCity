# Cityscape 3.0: Citizen System

**Status:** Proposed · **Package:** `packages/citizens` · **Depends on:** kernel, data, world,
environment, facilities (ports), economy (ports), mobility (ports).
Covers citizen and household data, needs, preferences, agendas, decision making, reactions,
social relationships and shared commitments, the household economy and citizen fidelity.

---

## 0. What Phase 1 built

This document describes the whole 3.0 design. The first part of it runs since Phase 1, with 100 people in one district:

- **Works:** households with homes, savings, school seats and jobs; one plan a day, at 03:00; hunger; eating at home or
  out, shopping and free time; the choice of a place by its score and keyed chance; the faster way there, on foot or by
  bus; reactions to closed and full places, and to full buses.
- **Simpler than below:** hunger is the only need. The plan has fixed obligations and at most one outing. The
  score of a place is made of straight lines, not curves. What people do is a short list of activities instead of a state
  machine (§8). Everybody is simulated in the same detail.
- **Since Phase 3:** jobs with shifts, holidays, and places that open when the first of their staff is inside. In their
  free time, people go to a park, a swimming pool or a café. The activities for this are data.
  In front of a full place, they wait for up to 15 minutes, first come, first served. Children from 4 to 10 go to school with a parent
  and are never alone. Families go out together, and friends from work, school or the neighbourhood meet (ADR-039).
- **Not yet:** relationships that change, invitations, preferences, weather, events and learned habits.

Details: `../implementation/phase-1/PHASE_1_ARCHITECTURE.md`, ADR-034 in
`../implementation/phase-1/PHASE_1_DECISIONS.md`, and the plans of PR 6, 8, 9 and 11 there.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| C-1 | Every citizen is a persistent individual with identity, household, home, job or school, money, needs, preferences, relationships and a current activity. |
| C-2 | Citizens plan their day, choose destinations, times, companions and travel modes themselves. |
| C-3 | Citizens react to unexpected circumstances (closures, delays, incidents, weather, invitations) and change plans. |
| C-4 | All citizens participate in the economy and in facility occupancy at every fidelity tier. |
| C-5 | Decisions are deterministic, explainable (traceable utility scores) and cheap enough for 50,000 citizens. |
| C-6 | New activity kinds and needs are added through data and registries. |

---

## 2. Data model

### 2.1 Citizen (SoA store, one row per citizen)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | handle | `CitizenId` |
| `household` | handle | `HouseholdId` |
| `birthDay` | i32 | game day of birth (age = derived) |
| `lifeStage` | u8 enum | `child`, `student`, `adult`, `retiree` |
| `educationLevel` | u8 enum | none / primary / secondary / tertiary |
| `occupation` | u8 enum | from data pack (`office`, `service`, `industrial`, `healthcare`, `teacher`, `driver`, `emergency`, `unemployed`, `none`) |
| `job` | handle | `JobPositionId` (economy) or nil |
| `school` | handle | `EnrollmentId` (facilities Education) or nil |
| `traits` | u8 × 8 | preference vector, see 2.4 |
| `walkSpeed` | f32 | m/s, immutable base (fixes V2's `v0` decay class of bug) |
| `mobilityFlags` | u8 bits | driving licence, has transit pass, mobility-impaired, needs escort |
| `needs` | (f32 n0, i32 t0, f32 rate) × N | analytic needs (§4) |
| `location` | u8 tag + handle | `AtFacility(f)`, `AtSite(siteId)`, `InJourney(j)`. `Incapacitated(f)` is not in 3.0 (ADR-044) |
| `activity` | u16 kind + i32 start + i32 plannedEnd | current activity |
| `agenda` | arena ref | today's agenda (§5) |
| `state` | u8 | execution HFSM state (§8) |
| `pendingEvent` | EventHandle | next DES wake-up |
| `awareness` | arena ref | small list of known city events / disruptions (§11.3) |
| `fidelity` | u8 | tier (§13) |
| `rngCounters` | u32 × K | per-purpose counters for keyed RNG |
| `mood` | f32 | single wellbeing scalar, slow-moving (diagnostic + mild utility effect) |

Approximate size: 260 bytes per citizen plus arenas (agenda ~12 entries × 16 B, relationships
~10 × 8 B, awareness ~4 × 8 B) ≈ 0.5 KB per citizen → 25 MB at 50,000.

### 2.2 Household

| Column | Notes |
| --- | --- |
| `id`, `members` (arena, 1–8), `home` (ResidenceUnitId) | |
| `account` | `AccountId` in economy |
| `vehicles` | arena of `VehicleId` (private cars owned) |
| `supplies` | f32 0–1: groceries/household goods level; consumed per member-day; restored by shopping |
| `incomeBand` | derived weekly from ledger |
| `obligations` | arena: escort duties (child ↔ adult), shared meals |

### 2.3 Relationships (social graph)

- Implicit ties: household (from `members`), coworkers (same workplace), classmates (same
  enrollment group). Not stored per pair.
- Explicit ties: `friend`, `partner (non-cohabiting)`, `relative (other household)`. Stored as a
  CSR adjacency (`offset`, `count`, `target`, `strength u8`, `lastMetDay i32`), capped at 12 per
  citizen. Generated at synthesis by homophily (age band, area, workplace) and maintained over
  time: strength decays without contact, grows with joint activities.

### 2.4 Preferences (traits)

Eight 0–255 values from the data pack's trait definitions (default set): `sociability`,
`thrift`, `activeness`, `foodieness`, `culture`, `outdoors`, `carAffinity`, `punctuality`.
Plus a small categorical taste profile (`cuisine` bitmask, `retail` bitmask). Traits enter
utilities as weights; they are immutable in 3.0.

### 2.5 Demographics policy

Demographics are abstract and limited to what drives behaviour: age, life stage, education,
occupation, income band, household structure. No ethnicity, religion or similar sensitive
attributes are modelled (assumption A7). Names are generated from a neutral name list in the
data pack.

---

## 3. Population synthesis (worldgen stage W12, owned by `citizens`)

Input: facilities with Residence capacity, Workplace jobs by type and shift, Education seats,
data-pack demographic targets (age distribution, household size distribution, employment rate,
car ownership by income and density).

1. **Households:** fill residential units by unit type (studio→1–2 people, family units→3–5) to a
   target occupancy (92% default); draw household composition from the target distribution
   using iterative proportional fitting against age and size marginals.
2. **Persons:** age, life stage, education conditioned on household role.
3. **Schools:** children and students enrolled in the nearest school with seats of the right level
   (catchment by travel time; capacity-respecting assignment in order of distance).
4. **Jobs:** doubly-constrained gravity assignment between workers and job positions with
   deterrence `exp(−β · t_commute)`, using initial skims (free-flow); occupation must match the
   position's type; leftover workers are unemployed; leftover positions are vacancies.
5. **Cars:** per household by income band and local transit accessibility.
6. **Traits** drawn from data-pack distributions conditioned on age.
7. **Social ties** (§2.3).
8. **Initial accounts:** savings by income band.
9. **Validation:** see `WORLD_GENERATION.md` §6 (every child has a school seat, ≥ 95% of
   positions in a typical city are filled, no citizen without a home, etc.).

All draws use the `popsynth/<stage>` sequential streams, so synthesis is deterministic.

---

## 4. Needs

| Need | Decreases during | Restored by | Notes |
| --- | --- | --- | --- |
| `energy` | being awake (faster at work) | sleep | Drives bedtime, naps (retirees) |
| `hunger` | time since last meal | eat (home, restaurant, canteen, takeaway) | 3 meals/day pattern emerges |
| `social` | time without social contact | social activities, work (small), household time | Drives meetups |
| `leisure` | work/study time, chores | leisure activities (park, sport, culture, events) | |
| `supplies` (household) | per member-day | grocery shopping | Household-level |
| `errands` | accumulates by Poisson draws | errands (post, pharmacy, services) | |
| `health` | illness events | clinic/hospital, rest | *Not in 3.0 (ADR-044)* |

Representation: value in [0, 1], 1 = satisfied. Analytic linear model per activity (rate table in
the data pack). The citizen schedules a single `NeedsReview` DES event at the earliest threshold
crossing (`urgent` threshold 0.25 by default). Needs are not decisions by themselves; they feed
utilities (§6) via response curves (logistic, from data).

---

## 5. Daily agenda

At a planning time (03:00, or on waking for night-shift workers) each citizen gets an agenda for
the day: an ordered list of planned activities.

```ts
interface AgendaItem {
  activity: ActivityKind;          // work, school, eat, shop.grocery, leisure.park, social.meet, sleep…
  place: PlaceRef;                 // facility, site, or Flexible (choose later)
  earliestStart: Duration;         // time of day
  latestStart: Duration;
  duration: Duration;              // planned
  priority: u8;                    // mandatory = 255
  flags: u8;                       // joint (with companions), escort, booked (has ticket/reservation)
  companions?: ArenaRef<CitizenId>;
}
```

Construction (cheap, deterministic, ~20–50 µs per citizen):

1. **Skeleton from obligations:** sleep; job shift or school timetable (from economy/facilities);
   escort duties (drop child at school); booked items (concert ticket, friend meetup accepted).
2. **Day template** by life stage and day kind (data pack): e.g. adult-weekday = sleep, morning
   routine, obligation, lunch window, after-work window, evening window.
3. **Fill flexible windows** with candidate activities ranked by projected need urgency and
   traits (utility at plan time, §6), leaving slack. Places for flexible items are usually left as
   `Flexible`, chosen when the item starts, because conditions (weather, crowds, events) change.
4. **Feasibility pass:** estimate travel times between consecutive fixed places using skims;
   push or drop low-priority items that do not fit.

The agenda is a plan, not a script: execution (§8) and reactions (§11) revise it.

---

## 6. Decision architecture

### 6.1 Evaluation of options

| Pattern | Strengths | Weaknesses for our needs | Verdict |
| --- | --- | --- | --- |
| **Finite state machine** | Simple, fast, debuggable | State explosion when combining activities × travel × interruptions; poor at choosing among many options | Used only inside small executors |
| **Hierarchical FSM** | Structures lifecycle (at activity / travelling / interrupted), clean interrupt handling via parent states, cheap | Does not choose *what* to do | **Selected for execution** (§8) |
| **Utility AI** | Scores many options with smooth trade-offs (needs, money, distance, weather, preferences, crowding); naturally varied behaviour; explainable scores; cost linear in candidates | Needs candidate generation and tuning; no lookahead | **Selected for choice** (what, where, how, with whom) |
| **Behaviour trees** | Great for reactive moment-to-moment NPC behaviour with many conditions | Our agents spend 95% of time in long activities; BTs re-tick to stay reactive (cost) or need an event-driven variant; choosing among many destinations still needs utility; adds a second authoring paradigm | **Rejected** for 3.0; may be used later for emergency-unit on-scene procedures if FSMs grow too large |
| **GOAP** | Composes novel action sequences from preconditions/effects | Our action space is small and structured (activity chains + journeys); planning search per decision is too costly at 50k agents; hard to make deterministic and debuggable; the "plan" here is a day agenda with time windows, closer to scheduling than STRIPS planning | **Rejected** |
| **Activity-based travel demand (transport research)** | Proven model of daily activity chains, time windows and mode choice; aligns with transport outputs we need | Usually offline/iterative (e.g. MATSim co-evolution) | **Adopted as the structure of the agenda**, with within-day utility decisions instead of iterative replanning |

### 6.2 Selected hybrid

```
Agenda planner (daily, activity-based)  → what the day should look like
Utility selector (at decision points)    → exact choice: activity, place, time, mode, companions
Execution HFSM (event-driven)            → carrying it out; interrupts; hand-over to mobility
Reaction handlers (messages)             → convert circumstances into decision points
```

This is suitable because it (1) matches how cities produce travel (activity chains), (2) makes
the expensive step (choice) happen only at decision points, ~10–20 per citizen per day, (3) is
deterministic and traceable, and (4) separates concerns so each part is testable alone.

### 6.3 Decision points

A decision is evaluated only when: the agenda item starts or ends; a need crosses its urgent
threshold; a journey is disrupted or the destination refuses entry; an invitation arrives; a
city event the citizen is aware of starts nearby; a hazard affects the citizen; a long idle at home
passes 45 game minutes (slack check). There are no per-step decisions.

### 6.4 Utility selection

For a decision of type *D* (e.g. "choose where to eat lunch"):

1. **Candidates:** query `facilities.findCandidates(activity, origin, time, k=12)` which uses the
   destination index (capability × spatial grid) and travel-time skims to return the k best by a
   cheap prior (attractiveness / travel time). Include "stay/home" options where meaningful.
2. **Considerations** per candidate, each normalised to [0,1] by a data-defined response curve:
   need relief, trait affinity (cuisine, culture …), generalized travel cost (from skims or the
   journey planner for top-3), price vs. budget (household thrift), expected crowding (facility
   occupancy forecast), weather exposure, social bonus (companion present / likes it), habit
   (visited before, decaying), schedule fit (does it fit before the next fixed item).
3. **Score:** weighted geometric mean (any zero consideration vetoes, e.g. closed or unaffordable):
   `U = Π c_i^{w_i}` with weights from traits and the data pack.
4. **Choice:** softmax over scores with temperature τ (data pack, per decision type), sampled with
   the citizen's keyed RNG. τ → 0 for obligations, larger for leisure, producing variety.
5. **Trace:** for followed citizens, candidates and considerations are written to the trace log.

Cost: ~12 candidates × ~9 considerations ≈ 1–3 µs per candidate → ≤ 40 µs per decision.
At 50k citizens × 15 decisions/day = 750k decisions/day ≈ 30 s of CPU per simulated day in the
worst case; typical is ~10 s because many decisions are obligations with 1–2 candidates.
(See `PERFORMANCE_STRATEGY.md` for how this is budgeted at speed.)

### 6.5 Mode and route choice (with Mobility)

The citizen asks Mobility for options; Mobility computes them; the citizen chooses:

```ts
const opts = mobility.ports.planner.options({
  citizen, from, to, departAfter: now, arriveBy?: deadline,
  modes: allowedModes(citizen, household),     // walk; car if licence + car free; transit; taxi if affordable
  maxOptions: 4,
});
// opts: JourneyOption[] each with legs, departure, arrival, walkTime, waitTime, transfers,
//       inVehicleTime, cost (cents), reliability, crowding estimate
const chosen = chooseMode(citizen, opts);       // utility: time value by income, transfer penalty,
                                                // walking tolerance (activeness, weather), carAffinity,
                                                // crowding aversion, cost, punctuality vs reliability
mobility.ports.journeys.start(chosen, onBehalfOf: citizen);
```

Habit: when the same (origin, destination, time band) recurs (commutes), the previous choice is
re-used with a validity check (`mobility.validate(option, now)`), which avoids a full re-plan.

---

## 7. Activities

An `ActivityKind` is data: `{ id, needsEffects (rates), defaultDuration, allowedPlaces
(capability + activity tag), indoor/outdoor, joint allowed, costModel }`. The facility side says
which activities it supports (`CapabilityModule.activities`). Adding an activity = data + optional
facility capability support. Examples: `sleep`, `home.routine`, `work`, `school`, `study.university`,
`eat.home`, `eat.out`, `eat.takeaway`, `shop.grocery`, `shop.retail`, `errand.service`,
`leisure.park`, `leisure.sport`, `leisure.culture`, `social.visit`, `social.meet`,
`event.attend`, `medical.visit`, `escort.dropoff`.

---

## 8. Execution: hierarchical state machine

```mermaid
stateDiagram-v2
  [*] --> AtPlace
  state AtPlace {
    [*] --> Performing
    Performing --> Deciding: activity end / need urgent / slack check
    Deciding --> Performing: stay or start next activity here
  }
  AtPlace --> Travelling: journey started (hand-over to mobility)
  state Travelling {
    [*] --> OnJourney
    OnJourney --> Reconsidering: JourneyDisrupted / refused entry
    Reconsidering --> OnJourney: continue / replan
  }
  Travelling --> AtPlace: JourneyArrived + Admitted
  Travelling --> Queueing: Queued at facility
  Queueing --> AtPlace: Admitted
  Queueing --> Travelling: gives up (patience)
  AtPlace --> Emergency: HazardNearby / evacuation
  Travelling --> Emergency: HazardNearby (on route)
  Emergency --> Travelling: evacuate to safe point
  Emergency --> Incapacitated: injured
  Incapacitated --> AtPlace: discharged
```

**Not in 3.0:** the states `Emergency` and `Incapacitated` (ADR-043, ADR-044). Nobody is injured, and nobody dies.

- **Parent-state interrupts:** `Emergency` can be entered from any state; it suspends the agenda
  item (stored) and resumes or replans when the hazard ends.
- States are a `u8` column; transitions are table-driven; entry/exit actions schedule DES events
  or issue requests. No per-step update.
- While `Travelling`, the citizen's moment-to-moment movement is executed by Mobility (micro or
  meso). Citizens only receive journey messages.

---

## 9. Facility interaction protocol

```ts
// facilities ports
findCandidates(activity, near: Vec2|PlaceRef, t: SimTime, k: number, filter?): Candidate[];
requestEntry(c: CitizenId, f: FacilityId, activity: ActivityKind, t: SimTime): Admission;
//   Admission = Admitted{serviceEnd?} | Queued{ticket, estWait} | Refused{reason}
leave(c: CitizenId, f: FacilityId, t: SimTime): void;
occupancyForecast(f, t): number;          // for crowding consideration
book(c|group, f, activity, at: SimTime): Booking | Refusal;   // tables, tickets, appointments
```

- **Capacity** is per capability and role (residents, staff, customers, students, audience).
- **Opening hours** come from the facility type's schedule template with per-facility jitter;
  staffed capabilities only open if minimum staff are present (staff are citizens at `work`), so a
  bus strike or an accident that delays staff can delay a shop opening.
- **Service time** (e.g. restaurant meal 35–60 min, grocery 10–25 min) is drawn when admitted and
  becomes the activity's planned end.
- **Queues:** FIFO per capability; a queued citizen waits outside (visible in micro) and gives
  up at its patience limit (trait-based).

---

## 10. Household economy (citizen side)

> **3.0 builds something simpler (ADR-047, Phase 8).** Wages, pensions, child benefit, the rent (a share of the income) and a fixed cost for the car are all paid once a week, on payday.
> A ticket is paid at the first boarding of a journey. There are no monthly bills, taxes, passes or costs for each kilometre, and no debt: what a household cannot pay is forgiven and counted.
> The table below is the design for what may come after 3.0.

| Flow | Trigger | Posting (economy request) |
| --- | --- | --- |
| Wages | Payroll DES (weekly/biweekly per employer) | employer → household account |
| Rent / mortgage | Monthly DES | household → landlord / bank account |
| Groceries | `shop.grocery` completes | household → business; `supplies` restored |
| Eating out, retail, leisure | activity completes | household → business |
| Transit fares | boarding (or pass purchase monthly) | household → transit operator |
| Fuel / car costs | per car-km, settled daily | household → fuel retailer (abstract) |
| Taxes | on wages (withheld) | → city account |

**Budgeting:** each household computes a weekly discretionary budget = income − fixed costs −
savings target (thrift). Utilities see `affordability = remainingDiscretionary / expectedCost`;
households that are short shift from eating out to groceries, from taxis to transit. Debt is
allowed to a limit; sustained debt raises a `HouseholdInDistress` message (future: moving out).

---

## 11. Reactions and replanning

**For city events, 3.0 builds something simpler (ADR-043, `EVENT_SYSTEM.md`):** people leave a closed building and decide again, look for another way when their bus breaks down, and
can choose a concert as their outing. There are no hazard zones, onlookers or injuries, and no list of what each person knows (§11.3).

### 11.1 Message handlers

| Message (from) | Reaction |
| --- | --- |
| `JourneyDisrupted{cause, options}` (mobility) | Decision: wait, accept planner's replan, switch mode, change destination, or abandon (and notify obligations, e.g. "late for work"). |
| `EntryRefused{reason}` (facilities) | Decision among alternatives for the same activity, or drop the item. |
| `FacilityClosed`, `ShiftCancelled` (facilities/economy) | Rebuild today's remaining agenda. |
| `HazardNearby{severity, zone}` (cityevents) | Enter `Emergency`: evacuate or avoid; onlookers if severity low and sociable/curious. |
| `Invitation{from, activity, time, place}` (citizens) | Accept if fits agenda and utility > threshold; reply. |
| `CityEventAnnounced{event, attractiveness}` (cityevents) | Add to awareness; may book ticket / add agenda item. |
| `WeatherChanged` (environment) | Re-score not-yet-started outdoor items. |
| `ChildNeedsPickup` (citizens, school closure) | Adult with escort duty gets a mandatory item. |

### 11.2 Lateness and obligations

If a journey ETA exceeds an obligation's latest start, the citizen still goes (obligations are not
dropped lightly). `mobility` keeps the planned and the actual arrival of every journey
(`MOBILITY_SYSTEM.md` §4.3), so everybody can see who is late and by how much.

**Consequences come after Phase 8.** Until then nobody reacts to lateness. The design for later: the employer/school
records it (economy KPI, minor mood effect), and if an obligation becomes impossible (e.g. no route), it is marked missed
and the agenda rebuilt.

### 11.3 Awareness (information model)

Citizens only react to what they know. Knowledge enters through channels:

| Channel | Example | Mechanism |
| --- | --- | --- |
| Proximity | sees a fire, an accident | cityevents publishes events with a perception radius; spatial query on citizens currently in journey/at sites within radius |
| Broadcast | concert announced, storm warning, line suspended | cityevents/mobility announcements with reach probability by trait (keyed RNG) |
| Social | friend invites to festival | invitations along social ties |
| Operator | bus delayed, train cancelled | mobility notifies passengers aboard / waiting / with planned journeys using that trip |
| Workplace/school | office closed due to fire | facility notifies staff/students |

Awareness is a small bounded list per citizen; it expires with the event.

---

## 12. Social relationships, commitments and group activities

### 12.1 Relationships

Ties are described in §2.3. Joint activities strengthen ties (`strength += k`, `lastMetDay = day`);
ties decay weekly without contact. Households are implicit ties with the strongest weight.

### 12.2 Commitment model

Anything two or more citizens do together is a **commitment**: an explicit shared plan owned by
the `citizens` domain. Individual agendas reference it; nobody's agenda *is* it.

```ts
type CommitmentKind =                 // registry; each kind has a policy (formation, travel, cancellation)
  'meetup' | 'householdOuting' | 'escort' | 'eventGroup' | 'carpool';

interface Commitment {
  id: CommitmentId;
  kind: CommitmentKind;
  organizer: CitizenId;
  activity: ActivityKind;
  place: PlaceRef | 'flexible';        // decided by the organizer at confirmation if flexible
  window: { start: SimTime; end: SimTime };
  recurrence?: { days: u8 /* weekday bitmask */; until?: number /* game day */ };
  travel: 'together' | 'meetAtVenue' | 'rendezvous' | 'pickup';
  rendezvous?: { place: PlaceRef; time: SimTime; patience: Duration };
  quorum: u8;                          // minimum present for the activity to go ahead
  participants: ArenaRef<Participant>;
  bookings: ArenaRef<BookingId>;       // tables, tickets (facilities)
  state: 'proposed'|'confirmed'|'assembling'|'inProgress'|'completed'|'cancelled'|'dissolved';
}

interface Participant {
  citizen: CitizenId;
  role: 'organizer'|'member'|'driver'|'escort'|'dependent';
  rsvp: 'invited'|'accepted'|'tentative'|'declined';
  status: 'pending'|'enRoute'|'waiting'|'present'|'late'|'left'|'withdrawn'|'noShow';
  journey?: JourneyId;
}
```

| Owner | Owns |
| --- | --- |
| citizens | Commitments, participants, RSVPs, the agenda items that reference them |
| mobility | Party journeys, pick-up/drop-off legs, rendezvous waiting at a place |
| facilities | Bookings (tables, tickets, appointments) and admission of the group |
| economy | Who pays: each participant (default) or the organizer for the group (kind policy) |

### 12.3 Formation protocol

1. **Propose:** the organizer creates a `proposed` commitment and sends `Invitation{commitment}`
   messages to chosen ties (strongest first, up to the kind's limit).
2. **Evaluate:** each invitee scores it like any option (§6.4) plus tie strength and the agenda
   conflict rule: obligations > confirmed commitments > flexible items. Response within a
   deadline (game time); `tentative` is allowed when the invitee's agenda is not yet built.
3. **Confirm:** when the quorum has accepted, the organizer fixes place and time, makes bookings
   (all-or-nothing for tickets; partial allowed for tables by kind policy) and the commitment
   becomes `confirmed`. Each accepted participant gets an agenda item with priority 200
   ("soft-mandatory") and the commitment id.
4. **Recurring commitments** (escort, carpool) are created once and expanded into each day's
   agenda at planning time.

### 12.4 Travel coordination

| Policy | Mechanism |
| --- | --- |
| `together` | One **party journey** in mobility (`travellers` = all participants). The leader chooses the option with the group's constraints: slowest walking speed, enough car seats, every member's allowed modes, dependents' rules. Used for household outings. |
| `meetAtVenue` | Each participant plans an individual journey to arrive by the start. The activity starts when the quorum is `present`; later arrivals join. |
| `rendezvous` | Each travels to the rendezvous point, then waits (`wait.forCompanions`, a short activity with patience). When all accepted participants are there, or patience runs out with the quorum present, a party journey continues to the venue. |
| `pickup` | The driver's journey contains `pickup{citizen, curbPoint}` and `dropoff{citizen, curbPoint}` legs (`MOBILITY_SYSTEM.md` §4.1). Passengers wait at the curb point; while aboard, their location is `InJourney(driver's journey)`. |

### 12.5 Cancellation, lateness and partial attendance

| Situation | Rule |
| --- | --- |
| Organizer cancels before start | `cancelled`; `CommitmentCancelled` to all; bookings released (refund policy by kind); agendas rebuilt from that slot. |
| Participant withdraws before start | Status `withdrawn`; if quorum still holds, continue; otherwise `dissolved` and members are notified. Repeated withdrawals lower tie strength. |
| Participant late (journey ETA after start) | Sends `RunningLate{eta}`. `meetAtVenue`: others start if quorum present. `rendezvous`: others wait up to `patience`, then leave; the late one goes straight to the venue. |
| No-show | Marked at `window.end`; tie strength penalty. |
| Disruption during a party journey | The party decides once (the leader's utility over the options, with dependents' constraints); all members follow. |
| Escort withdraws (e.g. parent's journey disrupted) | Reassign to another household adult who is free; otherwise the dependent's item is dropped (e.g. school absence recorded) and the dependent stays with a supervising adult. |
| Venue refuses entry (full, closed) | Organizer picks an alternative venue for the group or cancels; members are notified. |
| Partial attendance | Normal outcome: the commitment is `completed` with participant statuses recorded; costs posted only for those present. |

### 12.6 Examples

| Example | Kind / travel policy | Notes | First phase |
| --- | --- | --- | --- |
| Parents coordinating school drop-off | `escort`, recurring weekdays, `pickup` (car) or `together` (walk) | Household assigns the escort each day by availability; child is `dependent`. | 2 (walk), 3 (car) |
| Friends attending a concert | `eventGroup`, `rendezvous` at the station or `meetAtVenue` | Tickets booked per participant at confirmation; seats adjacent if available. | 6 |
| Family shopping | `householdOuting`, `together` | Party journey; one purchase posted to the household account. | 2 |
| Colleagues sharing transport | `carpool`, recurring weekdays, `pickup` | Driver's car, pick-up points on the route; formed between coworkers with nearby homes. | Model in 3; formation rules 3.1 |
| Friends meeting for dinner | `meetup`, `meetAtVenue` | Table booking for the group; partial attendance allowed. | 2 |

### 12.7 Extension points

- New commitment kinds register a policy object: formation rules (who can be invited, limits),
  allowed travel policies, payment rule, cancellation/refund rule. No changes elsewhere.
- Mobility's party and pick-up legs are generic (any kind may use them).
- In 3.0 the required kinds are `escort`, `householdOuting`, `meetup` and `eventGroup`; `carpool`
  is modelled (data structures and legs exist) but automatic formation is post-3.0.

## 13. Citizen fidelity tiers

| Tier | Where | Behaviour model | Movement model | Cost |
| --- | --- | --- | --- | --- |
| **T0 Dormant** | Asleep or in a long activity | Analytic needs, one DES wake-up | none | ~0 |
| **T1 Scheduled** | Indoors or meso travel anywhere | Full decision architecture (same as T2) | Meso legs (time-based) | DES events only |
| **T2 Embodied** | Travelling or outdoors in the attention region | Same decisions | Micro pedestrian / passenger | per-micro-step steering |

The **decision model is identical in all tiers**; only movement differs. This is how lower
fidelity never removes a citizen from the economy: purchases, wages, occupancy, crowding and
social plans are computed the same way everywhere. Tier changes happen at leg/edge boundaries
(`PERFORMANCE_STRATEGY.md` §3).

---

## 14. Plausibility checklist (used by QA and scenario tests)

A followed citizen's day must satisfy: sleeps 6–10 h; at most one obligation missed without cause
per week; meals at plausible times (≥ 2 per day); commutes ≤ 90 min each way unless no alternative;
no presence at closed facilities; children never travel alone under age 10; money balance consistent
with ledger; no teleporting (location continuity across hand-overs); reacts to a disruption on its
journey within 1 game minute of being aware.

---

---

## 15. Acceptance criteria

| ID | Criterion |
| --- | --- |
| CS-1 | In a canonical 7-day run (10k citizens), ≥ 97% of employed citizens reach work within 15 min of their shift start on weekdays without disruptions. |
| CS-2 | Every school-age child attends school on school days; school occupancy ≤ capacity at all times. |
| CS-3 | 100 randomly sampled followed citizens per run pass the plausibility checklist (§14). |
| CS-4 | Conservation: Σ citizens = Σ facility occupants + Σ in-journey at every check. (Σ incapacitated joins the sum only if injuries come after 3.0, ADR-044.) No event changes the number of citizens. |
| CS-5 | A forced closure of a citizen's destination produces a decision within the same game minute and a valid alternative or a logged drop. |
| CS-6 | Decision cost ≤ 40 µs (p95) per utility decision on M1 Pro; agenda build ≤ 50 µs (p95) per citizen. |
| CS-7 | Tier changes do not bias behaviour: for the same walk or drive, micro and meso travel times differ by ≤ 5% on average and ≤ 15% at p95 (calibration test), and aggregate daily KPIs (trips by purpose and mode, spend) differ by ≤ 2% between "all meso" and "large micro region" runs of the same seed. |
| CS-8 | Adding a new activity kind requires changes only in data packs and (optionally) one facility capability module (verified by an "add sauna" test fixture). |
| CS-9 | Commitments: in a 7-day canonical run, every confirmed commitment ends `completed`, `cancelled` or `dissolved` with a logged reason; no dependent child travels without an escort participant; party journeys keep all travellers together across every leg (scenario tests for drop-off, concert group, family shopping and a withdrawn escort). |
