# Cityscape 3.0: Event System and Emergency Simulation

**Status:** Proposed · **Packages:** `packages/cityevents`, `packages/emergency` · **Depends on:**
kernel, data, world, environment; `emergency` also uses mobility and facilities ports.

Two different things are called "events" in a simulation. This document keeps them apart:

| Term | What it is | Owner |
| --- | --- | --- |
| **City event** | Something that happens in the city with a lifecycle and consequences: a concert, a fire, an accident, a breakdown, a storm. An entity with state. | `cityevents` |
| **Message** | A notification between domains (`JourneyDisrupted`, `FacilityClosed`). Fire-and-forget. | sending domain (`SIMULATION_DESIGN.md` §3, `ARCHITECTURE.md` §7.1) |
| **DES event** | A scheduled callback in the kernel scheduler. | kernel |

City events cause consequences in other domains only through **impositions**: declarative
effects that the affected domain implements. That is the core mechanism that prevents the event
system from becoming a web of direct calls into every subsystem.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| E-1 | Support gatherings (concerts, festivals, markets, sports), incidents (traffic accidents, building fires, medical emergencies, crime, vehicle breakdowns), transit disruptions, weather disruptions and infrastructure failures. |
| E-2 | Each city event has an explicit lifecycle, an owner, propagation rules and a resolution. |
| E-3 | Consequences reach multiple systems (traffic, transit, journeys, facilities, citizens, emergency services, economy). |
| E-4 | New event types are added as data templates plus, where needed, one new imposition kind or behaviour module. |
| E-5 | Incidents arise from hazard models driven by simulation state (not random scripts); the player can also trigger them. |
| E-6 | Emergency services dispatch, travel through real traffic, act on scene and resolve incidents. |

---

## 2. City event model

```ts
interface CityEvent {
  id: CityEventId;
  template: EventTemplateId;          // data pack, e.g. "incident.traffic.collision"
  category: 'gathering'|'incident'|'disruption'|'weather'|'infrastructure';
  phase: Phase;                       // see §3
  phaseSince: SimTime;
  location: EventLocation;            // facility | site | link+offset | area polygon | vehicle | network element
  severity: u8;                       // 0–255, template-defined meaning
  params: ArenaRef<number>;           // template-specific (attendance target, fire intensity…)
  causes: ArenaRef<CityEventId>;      // parent events (a collision causing a fire)
  impositions: ArenaRef<ImpositionId>;
  responders: ArenaRef<UnitId>;       // emergency units assigned
  awareness: { radius: number; broadcast: boolean };
  createdBy: 'hazard'|'schedule'|'player'|'cascade';
}
```

### 2.1 Event templates (data)

```jsonc
{
  "id": "incident.traffic.collision",
  "category": "incident",
  "phases": ["triggered","reported","responding","onScene","clearing","resolved"],
  "severity": { "dist": "weighted", "values": [[60,0.6],[140,0.3],[220,0.1]] },
  "impositions": {
    "triggered":  [{ "kind": "LinkClosure", "target": "event.link", "lanes": "severity>100 ? all : 1" },
                   { "kind": "VehicleDisabled", "target": "event.vehicles" }],
    "clearing":   [{ "kind": "LinkClosure", "target": "event.link", "lanes": 1 }],
    "resolved":   []
  },
  "casualties": { "probBySeverity": [[100,0.1],[200,0.6]] , "spawns": "incident.medical.trauma" },
  "response": [{ "service": "police", "units": 1 }, { "service": "ambulance", "units": "casualties" },
               { "service": "tow", "units": "event.vehicles.count" }],
  "durations": { "clearing": { "min": "10m", "max": "40m" } },
  "awareness": { "radius": 80, "broadcast": "severity>140" }
}
```

Behaviour that cannot be expressed as data (fire spread, crowd arrival profile) lives in a small
**event behaviour module** registered by template id (`FireBehaviour`, `GatheringBehaviour`).

---

## 3. Lifecycle

Generic phases (templates choose a subset and may add custom ones between `active` and
`resolving`):

```mermaid
stateDiagram-v2
  [*] --> Proposed: schedule / hazard / player / cascade
  Proposed --> Scheduled: validated (venue booked, preconditions)
  Proposed --> Rejected: invalid (venue unavailable)
  Scheduled --> Preparing: start - setup lead time
  Scheduled --> Cancelled: weather / precondition lost
  Preparing --> Active
  Active --> Active: template phases (e.g. reported → responding → onScene)
  Active --> Resolving: resolution condition met
  Resolving --> Resolved: all impositions lifted, responders released
  Resolved --> Archived: summary written to event log
  Active --> Escalated: spawns child event (cascade)
  Escalated --> Active
```

Incident-specific phases (used by templates in the `incident` category):

| Phase | Meaning | Typical exit |
| --- | --- | --- |
| `triggered` | It happened (state changed in the world) | detection |
| `reported` | Emergency services know (call placed by a witness, sensor, or self-report) | dispatch |
| `responding` | Units en route | first unit arrives |
| `onScene` | Units working | procedure complete |
| `clearing` | Scene being cleared, residual effects | timer |
| `resolved` | Over | — |

- **Detection:** most incidents are reported by citizens who become aware (proximity channel,
  `CITIZEN_SYSTEM.md` §11.3): the first aware citizen places a call after a short delay (1–3 min,
  keyed RNG). Some are auto-detected (fire alarms in large facilities, transit operators for
  breakdowns). An incident in an empty area at night may go unreported for longer, which is
  emergent and intended.
- **Phase transitions** are DES events (timers) or condition checks triggered by messages
  (e.g. `UnitArrived`, `FireExtinguished`). There is no per-step polling of events.

---

## 4. Ownership

- `cityevents` owns every `CityEvent` and every `Imposition`. Only it creates, updates or lifts
  them. It imports no other domain (`ARCHITECTURE.md` §5.1); everything reaches it through its
  request API (`schedule`, `report`, `cancel`, `markPhase`).
- Other domains own their reaction to impositions. They cannot modify the event.
- Other domains *report* facts (requests): `cityevents.report(kind, location, details)` (e.g. a
  micro collision detected by mobility, a medical collapse from citizens' health need), or
  `cityevents.schedule(template, params)` (a venue capability in facilities scheduling a concert).
- `emergency` owns units, stations, the dispatch queue and on-scene procedures. It updates
  incidents only via `cityevents` requests (`markOnScene`, `markContained`, `requestResolve`).

---

## 5. Impositions (propagation mechanism)

```ts
interface Imposition {
  id: ImpositionId;
  event: CityEventId;
  kind: ImpositionKind;          // registered by the domain that handles it
  target: ImpositionTarget;      // links, lanes, edges, stops, trips, facility, vehicle, area, citizens
  params: ArenaRef<number>;
  from: SimTime; until: SimTime | null;   // null = until lifted by the event
}
```

| Kind | Handler | Effect |
| --- | --- | --- |
| `LinkClosure`, `LaneClosure`, `SpeedFactor`, `TurnBan` | mobility | Network overlays, rerouting, detours (`MOBILITY_SYSTEM.md` §10) |
| `PedEdgeClosure`, `AreaAvoid` | mobility | Pedestrian costs, cordons |
| `VehicleDisabled` | mobility | Vehicle stops, trip cancelled, passengers stranded |
| `StopClosure`, `TripCancellation`, `BlockSectionFailure` | mobility | Transit disruptions |
| `FacilityClosure`, `FacilityCapacityFactor`, `FacilityDamage` | facilities | Closed/limited; occupants told to leave |
| `Evacuation` | facilities → citizens | Occupants leave to assembly point (an `Emergency` interrupt) |
| `HazardZone` | citizens (perception), mobility (costs) | Nearby citizens react; routes avoid |
| `DemandAttractor` | citizens (via awareness) + facilities (venue capability) | Makes a gathering a candidate destination with ticketing/capacity |
| `ServiceSuspension` | facilities/economy | E.g. power outage closes shops in an area, stops production |
| `WeatherSeverity` | environment-derived; mobility (speed factors), citizens (outdoor utility) | Storm/heavy snow effects |

Rules:

1. **Registration:** each domain registers the kinds it handles at startup. An event template
   referencing an unregistered kind fails data-pack validation (no silent no-ops).
2. **Application:** in pipeline phase 5 (`SIMULATION_DESIGN.md` §3.3), new and ended impositions
   are routed to handlers in deterministic order (imposition id).
3. **Lifting:** when an event leaves the phase that applied an imposition (or `until` passes), the
   imposition ends and the handler restores the overlay. Overlays are additive (several events may
   close the same link); the handler keeps a count/max per element so lifting one does not reopen
   a link another event still closes.
4. **Downstream reactions** are messages from the handling domain (e.g. mobility's
   `JourneyDisrupted`), never more impositions. Cascades into new *city events* go through
   `cityevents.report`, which keeps causality explicit (`causes`).

```mermaid
flowchart LR
  HZ["Hazard model\n(accident rate on link)"] -->|report| CE["cityevents:\nCityEvent collision"]
  CE -->|"LinkClosure, VehicleDisabled"| MOB["mobility handlers"]
  MOB -->|"JourneyDisrupted"| CIT["citizens"]
  MOB -->|"TripDelayed"| CIT
  CE -->|"IncidentReported"| EM["emergency: dispatch"]
  EM -->|"dispatch(vehicle)"| MOB
  CE -->|"casualty → report"| CE2["CityEvent medical"]
  EM -->|"markOnScene/Resolve"| CE
  CE -->|"lift impositions"| MOB
```

---

## 6. Event sources

### 6.1 Scheduled gatherings

- **Programme:** venues (capability `Venue`, park/plaza sites with event zones) have programmes from
  the data pack (e.g. concert hall: Thu–Sat 20:00; stadium: Sat 15:00 matches in season; market:
  Wed & Sat 08:00–13:00 on a plaza; festival: holidays). The venue capability (owned by
  facilities) reserves its own slot 7–14 days ahead (DES daily) and calls `cityevents.schedule()`;
  cityevents owns the event from then on and announces it (`CityEventAnnounced`) with lead time.
  cityevents never calls facilities: venue cancellations reach it through `cityevents.cancel()`.
- **Demand:** citizens become aware (broadcast with reach by traits, social invitations), evaluate
  attendance in agenda planning (utility: culture trait, price vs. budget, travel time, companions),
  buy tickets (economy posting, capacity-limited by the venue). Attendance is an *outcome*.
- **Execution phases:** `preparing` (staff/crew arrive, props set; stalls/stage layouts from data,
  V2 layouts ported as data), `active` with sub-phases `gatesOpen → show → egress`, `resolving`
  (teardown). `GatheringBehaviour` drives arrival/egress profiles only through the attendees'
  own agendas (they choose when to leave home based on gate time), and optionally a
  `DemandAttractor` for walk-ins.
- **Weather:** outdoor gatherings check forecast at `preparing` (cancel above rain threshold, V2's
  rule as data) and may end early.

### 6.2 Hazard models (incidents)

Rates are evaluated as **Poisson processes** in DES: each model computes the expected rate λ over
the next interval (e.g. 10 game minutes) from state, draws the next occurrence time with keyed
RNG, and re-evaluates when state changes materially. No per-entity per-step rolls.

| Hazard | Rate driver (data-pack coefficients) | Location selection |
| --- | --- | --- |
| Traffic collision | vehicle-km per link class × wetness × visibility × night × congestion density | Link weighted by vehicle-km in interval; micro: an actual pair of vehicles on that link; meso: vehicles in queue |
| Vehicle breakdown | vehicle-km × vehicle age class (buses tracked individually) | Random active vehicle weighted by km |
| Building fire | facility type risk per day × occupancy × time-of-day (kitchens) × season | Facility weighted |
| Medical emergency | per citizen-day × age band × activity (sport, heat) | Citizen weighted (wherever they are) |
| Crime (theft, burglary, disturbance) | per area × time × crowding × lighting | Site/facility/area |
| Infrastructure failure | per element-day: signal controller fault, power substation, rail signal, water main | Element weighted |
| Weather disruption | environment state thresholds (storm, flood level near river) | Area/links |

Hazard parameters are calibrated so the default city sees roughly: 3–6 collisions/day, 1–3
breakdowns/day, 0.2–0.5 building fires/day, 5–15 medical calls/day, 3–8 crime reports/day (tunable).

### 6.3 Player-triggered events
`Command triggerEvent(template, params)` → `cityevents.schedule` with `createdBy:'player'`. The same
lifecycle and impositions apply; the command is logged, so replays reproduce it.

---

## 7. Emergency services (`packages/emergency`)

### 7.1 Model

```ts
interface Station { id: StationId; facility: FacilityId; service: 'police'|'fire'|'ambulance'|'tow'; bays: u8; }
interface Unit {
  id: UnitId; service: Service; station: StationId; vehicle: VehicleId;
  crew: ArenaRef<CitizenId>;            // employed citizens on shift
  state: 'available'|'dispatched'|'enRoute'|'onScene'|'transporting'|'returning'|'outOfService';
  incident?: CityEventId;
}
```

- Crews are citizens with jobs at stations (shift work); units are staffed only when crews are on
  shift, so staffing levels matter.
- Patrol units (police) drive patrol journeys between incidents (mobility journeys with purpose
  `patrol`).

### 7.2 Dispatch

1. `IncidentReported` → dispatch queue (priority by severity).
2. For each required unit type: candidates = available units (+ patrolling police); estimate ETA
   by drive routing with emergency speed factor; choose min ETA; tie-break by unit id.
3. If none available: queue; escalate to mutual-aid policy (none in 3.0) and log a KPI breach.
4. `fleets.dispatch(unit.vehicle, destination=incident location, priority=emergency)`.
5. Coverage: after dispatch, if a station's area has no available unit of a type, a policy may move
   a unit to a standby point (later; designed as a pluggable policy).

### 7.3 On-scene procedures (template-defined FSMs)

| Incident | Procedure |
| --- | --- |
| Collision | Police secures scene (lane closure kept), ambulance treats casualties (on-scene time by severity), transports patients to hospital (Healthcare capability admission), tow removes disabled vehicles → `clearing` → resolved. |
| Building fire | Fire units suppress: fire intensity decreases by suppression rate per unit; when contained, overhaul timer; facility damage state persists (closure for days by damage). |
| Medical | Ambulance treats; transport to hospital (bed admission; hospital full → next hospital). Patient citizen becomes `Incapacitated(hospital)` for a stay drawn by severity. |
| Crime | Police respond; on-scene report time; optional arrest (citizen removed from agendas for a period: future). |
| Breakdown | Tow (or bus operator recovery vehicle); passengers already handled by mobility. |
| Infrastructure | City maintenance crew (service `maintenance`, same unit model) repairs. |

### 7.4 Fire behaviour (example of a behaviour module)

State per burning facility: `intensity` 0–1, `damage` 0–1. DES every 30 s game time:
`dI = growth(type, fuel) − Σ suppression(units)`, `damage += k·I·dt`. Spread: if `I > 0.6` for
> 5 min, neighbouring facilities within 6 m (adjacent walls) get an ignition hazard rate
(wind-weighted from environment). `HazardZone` radius grows with intensity (smoke), causing
perception and avoidance. `Evacuation` imposition at ignition detection (alarm) or report.

---

## 8. Consequence matrix

| City event | Mobility | Transit | Journeys | Facilities | Citizens | Emergency | Economy |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Collision | lane/link closure, disabled vehicles | detours, delays | reroutes, lateness | — | onlookers, casualties | police, ambulance, tow | vehicle repair costs (abstract), lost work time |
| Building fire | street closure near site | stop closure if adjacent | reroutes | closure, damage, evacuation | evacuation, workers/residents displaced | fire, ambulance, police | business lost revenue, temporary housing costs |
| Medical | — | — | patient's journey cancelled | hospital bed | patient incapacitated, companion reacts | ambulance | — |
| Crime | — | — | — | (store) brief closure | victims' mood/avoid area | police | loss posting |
| Breakdown (bus) | blocked lane | trip cancelled, replacement | stranded riders replan | — | lateness | tow/recovery | operator cost |
| Rail signal failure | — | block closed, train holds | mass replanning (bus alternatives) | station crowding | lateness | maintenance | — |
| Concert | demand surge, parking | crowding, extra demand | many journeys | venue capacity, F&B | attendance, social ties strengthened | police presence (template) | ticket revenue, F&B spend |
| Storm | speed factors | delays | more transit/car use | outdoor sites closed | outdoor activities dropped | more collisions (rate) | retail footfall down |
| Power outage (area) | signals dark → all-way stop rules | — | — | shops/offices closed | agendas rebuilt | maintenance | lost revenue |

---

## 9. Interfaces

```ts
// cityevents ports
schedule(template: EventTemplateId, params: EventParams, at: SimTime): Result<CityEventId, Refusal>;
cancel(id: CityEventId, reason: CancelReason, now: SimTime): void;
report(kind: IncidentKind, loc: EventLocation, details: ReportDetails, now: SimTime): CityEventId;
get(id: CityEventId): Readonly<CityEventView>;
activeNear(area: Area, categories?: Category[]): CityEventId[];
// requests used by emergency
markPhase(id, phase: Phase, now): void;   // validated against template transitions
// messages emitted
CityEventAnnounced, CityEventPhaseChanged, IncidentReported, HazardNearby, CityEventResolved
```

---

## 10. Acceptance criteria

| ID | Criterion |
| --- | --- |
| EV-1 | Each listed event type exists as a template and has a passing scenario test exercising its full lifecycle. |
| EV-2 | Every imposition applied is lifted by resolution (invariant: no impositions referencing resolved events). |
| EV-3 | Overlapping impositions on one element combine correctly (two closures, lift one → still closed). |
| EV-4 | Road-accident scenario: affected drive legs rerouted ≤ 1 game min after `triggered`; buses detoured; ambulance arrives with ETA consistent with routing (±10%); link reopened after `clearing` (see `ARCHITECTURE_VALIDATION.md` §4). |
| EV-5 | Default city, 30 canonical days: hazard counts within configured bands; median emergency response time ≤ 8 min; no incident unresolved > 6 h. |
| EV-6 | Adding a new template that uses existing imposition kinds requires data only (test fixture). |
| EV-7 | Event processing cost ≤ 0.2 ms of CPU per game second on average with 20 active events (M1 Pro). |
