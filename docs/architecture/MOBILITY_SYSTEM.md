# Cityscape 3.0: Mobility System

**Status:** Proposed · **Package:** `packages/mobility` · **Depends on:** kernel, data, world,
environment. **Used by:** citizens, economy (freight).
**Reads:** the active effects of city events (ADR-043).

Mobility is the critical subsystem. It owns **all movement in the city**: every network's
runtime status, every journey, every vehicle (private, taxi, bus, train, freight, emergency),
every passenger and every waiting queue. There is one journey model for all modes, so walking,
buses, trains and cars cannot drift into independent systems that cannot talk to each other.

---

## 0. What Phase 1 built

This document describes the whole 3.0 design. The first part of it runs since Phase 1, in one district:

- **Works:** journeys with legs (walk, wait, ride, walk) that end with the two-phase hand-over to a facility; the shortest
  walk on the paths; one bus route with a timetable, boarding in the order of arrival, a capacity, and people left behind
  who decide again; the position of everybody at any moment, for the map.
- **Simpler than below:** all movement is meso. A bus is not stored: the timetable says where it is, and it is never late. A
  traveller has two options, walking and the best ride, and takes the faster.
- **Not yet:** cars, parking, taxis, trains, freight, transfers, traffic, delays, disruptions and the micro model.

Phase 4 added cars and traffic (ADR-040), and Phase 5 more bus lines, a train, changes and late buses (ADR-041, and §7 below).

Details: `../implementation/phase-1/PHASE_1_ARCHITECTURE.md`, ADR-035 in
`../implementation/phase-1/PHASE_1_DECISIONS.md`, and the plans of PR 7, 10 and 11 there.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| M-1 | Walking, private cars (with parking), taxis (not in 3.0, ADR-043), buses, trains and freight on shared, connected networks. |
| M-2 | Multimodal journeys, e.g. Home → walk → bus → train → walk → Work, planned and executed as one journey. |
| M-3 | Timetables, stops, stations, platforms, depots, vehicle capacity, boarding/alighting, waiting. |
| M-4 | Congestion emerges from vehicles on roads; transit delays emerge from congestion and dwell times. |
| M-5 | Disruptions (closures, breakdowns, cancellations) propagate to affected journeys, which are re-evaluated. |
| M-6 | Two movement fidelities (micro, meso) with conservation of vehicles and people across them. |
| M-7 | Deterministic; routing queries may run in workers without affecting results. |
| M-8 | New modes (bicycle, tram) can be added as a network layer + leg executor, without changing journeys. |

---

## 2. Structure

```mermaid
flowchart TB
  subgraph mobility
    NS["NetworkState\n(status overlays: closures,\nlane limits, speed factors)"]
    TT["TravelTimeModel\n(time-dependent link costs,\nobserved speeds, skims)"]
    RS["RouteService (pure)\nwalk A*, road A*/ALT,\nRAPTOR transit, multimodal"]
    JP["JourneyPlanner\n(options for a request)"]
    JM["JourneyManager\n(owns journeys & legs,\nmonitors, disruptions)"]
    subgraph Exec["Leg executors"]
      WX["Walk\n(micro peds / meso links)"]
      RX["Road\n(micro IDM / meso queues)"]
      TX["TransitOps\n(buses: duties, stops,\nboarding, dwell)"]
      RLX["RailOps\n(trains: blocks, signals,\nplatforms)"]
      PX["Parking & Taxi"]
    end
    FL["Fleets\n(private, taxi, bus, rail,\nfreight, emergency)"]
  end
  NS --> TT --> RS --> JP --> JM --> Exec
  Exec --> FL
  Exec -->|observations| TT
  JM -->|messages| OUT(("JourneyArrived,\nJourneyDisrupted,\nVehicleArrived…"))
```

| Component | Owns | Public port |
| --- | --- | --- |
| `NetworkState` | link/lane/stop/platform/block status overlays | `status(link)`, request APIs used by imposition handlers |
| `TravelTimeModel` | per-link travel time profiles (15-min bins), observed transit delays, skims | `linkTime(link, t)`, `skim(mode, zoneA, zoneB, t)` |
| `RouteService` | nothing mutable (pure over snapshots) | `walk()`, `drive()`, `transit()`, `multimodal()` |
| `JourneyPlanner` | nothing (stateless façade) | `options(request)`, `validate(option, now)` |
| `JourneyManager` | journeys, legs, reverse indexes | `start`, `cancel`, `extend`, `get` |
| `TransitOps` | bus duties, stop queues, onboard manifests | `departures(stop)`, `vehicleState(v)` |
| `RailOps` | trains, block occupancy, platform queues | as above |
| `Fleets` | vehicle records of every kind | `dispatch(vehicleRequest)` for emergency/freight/taxi |

---

## 3. Networks

All infrastructure geometry is immutable in `WorldDefinition`; runtime status is overlaid by
`NetworkState`. Networks are stored as CSR graphs (offsets + flat arrays) for cache efficiency.

### 3.1 Layers

| Layer | Nodes | Edges | Notes |
| --- | --- | --- | --- |
| **Road** | junctions, link ends | directed links (lanes, length, speed limit, capacity, class) + turn connectors (lane-to-lane, with conflict sets) | Link graph for routing/meso; lane graph for micro. |
| **Pedestrian** | sidewalk nodes, crossing ends, path junctions, plaza nodes, entrances, platform access points, curb points | sidewalk segments (with width), crossings (linked to road lanes they cut, signal group), paths, stairs/ramps, plaza area edges | Width enables density-dependent speed (meso) and lane bands (micro). |
| **Transit** | stop points (one per direction/bay), stop areas (group of points) | route patterns (ordered stop sequences mapped to road links), footpath transfers between stop points | Timetable data: trips, stop times, blocks (vehicle duties). |
| **Rail** | track nodes, switches, platform tracks | track segments grouped into **block sections** with signals | Grade-separated in 3.0 (U4); level crossings designed: a block that overlaps a road link closes it while occupied. |
| **Parking** | parking facilities (on-street segments, lots, garages) | access links to road and pedestrian graphs | Capacity counts, not individual stalls, except on-street segments in micro. |

### 3.2 Transfer links (the glue)

| From | To | Edge |
| --- | --- | --- |
| Facility entrance | pedestrian node | `entrance` edge (always exists; validated) |
| Pedestrian node | stop point / platform | `access` edge with walk time (incl. stairs) |
| Pedestrian node | parking facility | `park-access` edge |
| Road link position | parking facility / curb pick-up point | `curb` edge (car ↔ walk switch) |
| Stop point | stop point (same stop area or ≤ 400 m) | `transfer` footpath (precomputed walk time) |

Because every mode change happens on an explicit transfer link, a journey is always a connected
path through a single multimodal graph, even though each layer is routed by the best algorithm
for it.

### 3.3 Representative types

```ts
interface RoadLinkDef {
  id: LinkId; from: NodeId; to: NodeId;
  geometry: PolylineRef; length: number;            // m
  lanes: LaneDef[];                                 // ordered right→left, with allowed turns, bus-only flag
  speedLimit: number;                               // m/s
  capacityPerLane: number;                          // veh/h (data-pack by class)
  roadClass: 'arterial'|'collector'|'local'|'service';
  sidewalks: [PedEdgeId?, PedEdgeId?];              // left/right
}
interface TransitTrip { id: TripId; pattern: PatternId; block: BlockId; stopTimes: ArenaRef<i32>; } // dep times ms of day
interface TransitPattern { id: PatternId; route: RouteId; stops: ArenaRef<StopPointId>; links: ArenaRef<LinkId|TrackId>; }
interface Block { id: BlockId; vehicleClass: VehicleClassId; depot: DepotId; trips: ArenaRef<TripId>; }
```

---

## 4. Journeys and legs

### 4.1 Model

```ts
interface Journey {
  id: JourneyId;
  travellers: ArenaRef<CitizenId>;         // 1 for most, a party for household trips; 0 for empty vehicle runs
  vehicle?: VehicleId;                     // private car / taxi / freight / emergency if the journey has its own
  purpose: TripPurpose;                    // commute, school, shop, leisure, freight, emergency, …
  origin: PlaceRef; destination: PlaceRef;
  legs: ArenaRef<Leg>;
  current: u8;                             // index of active leg
  state: 'planned'|'active'|'awaitingDecision'|'arrived'|'cancelled';
  plannedArrival: SimTime; expectedArrival: SimTime;
  createdAt: SimTime; planVersion: u16;    // bumped on replan
}

type Leg =
  | { k: 'walk';     path: PedPathRef; dist: number }
  | { k: 'wait';     stop: StopPointId; trip: TripId; plannedDep: SimTime }   // transit wait
  | { k: 'ride';     trip: TripId; board: StopSeq; alight: StopSeq }
  | { k: 'drive';    vehicle: VehicleId; path: LinkPathRef; parking?: ParkingRef }
  | { k: 'taxi';     request: TaxiRequestId; path?: LinkPathRef }
  | { k: 'transfer'; from: StopPointId; to: StopPointId; walk: PedPathRef }
  | { k: 'pickup';   citizens: ArenaRef<CitizenId>; curb: CurbPointRef }   // car: add riders
  | { k: 'dropoff';  citizens: ArenaRef<CitizenId>; curb: CurbPointRef }   // car: remove riders
  | { k: 'rendezvous'; place: PlaceRef; commitment: CommitmentId; patience: Duration };
//   rendezvous: travellers wait at a place for companions, then the party continues together
```

**Parties.** A journey with several `travellers` is a party: all travellers move together on
every leg (same vehicle, same walking group, same boarding decision; if the vehicle is too full
for the whole party, the party waits unless its policy allows splitting). `pickup` and `dropoff`
legs change the traveller set of a car journey; riders' locations are `InJourney(thatJourney)`
while aboard. Commitments that create parties are owned by citizens (`CITIZEN_SYSTEM.md` §12).

Every leg kind has an executor registered with the JourneyManager:

```ts
interface LegExecutor<L extends Leg> {
  kind: L['k'];
  begin(j: Journey, leg: L, now: SimTime, tier: FidelityTier): void;   // takes travellers
  estimate(leg: L, now: SimTime): Duration;                           // for ETA updates
  abort(j: Journey, leg: L, now: SimTime): PlaceRef;                   // where travellers are left
  // completion is signalled back via JourneyManager.legDone(j, now)
}
```

A new mode (e.g. bicycle) = a network layer, a route function and a leg executor. Journeys,
citizens and events do not change (M-8).

### 4.2 Lifecycle

```mermaid
stateDiagram-v2
  [*] --> planned: planner returns option, citizen chooses
  planned --> active: start() — travellers handed over
  active --> active: legDone → next leg
  active --> awaitingDecision: disruption affects remaining legs / entry refused at destination
  awaitingDecision --> active: citizen accepts replan / waits
  awaitingDecision --> cancelled: citizen abandons (travellers placed at nearest safe place)
  active --> arrived: last leg done → JourneyArrived
  arrived --> [*]
```

### 4.3 Planned and actual arrival (ADR-047, built in Phase 8)

Every journey has three times: when it began, when the traveller thought then that they would arrive, and when they stood at the entrance.

- The planned arrival is what `options()` said when they left the place. It never changes on the way. Whoever sets off again from a stop to the same place, for example because a bus was full, keeps it. Going to another place from there is a new journey.
- The actual arrival is missing until they are there. Somebody without one, whose planned arrival has passed, is late already. A journey that is given up never gets one. Coming out of a building in a fire alarm is no journey and changes nothing.
- The times stay until the next journey of this person begins. Companions have their own.
- `JourneyArrived` carries them, and the port `journeyTimes(traveller)` answers with them at any time.

`mobility` does not say why somebody is late or from when on a delay counts, and nothing reacts to it yet. The page of the city calls 10 minutes late.

### 4.4 Reverse indexes (for disruption propagation)

JourneyManager maintains, incrementally:
- `byTrip[TripId] → journeys with a future wait/ride leg on that trip`
- `byStop[StopPointId] → journeys waiting there`
- `byLinkSoon[LinkId] → drive legs whose remaining path uses the link within the next 30 min`
  (maintained as legs progress; bounded size)
- `byVehicle[VehicleId] → journeys aboard`

These make "who is affected by X" a lookup, not a scan.

---

## 5. Routing (ADR-015)

### 5.1 Algorithms by layer

| Query | Algorithm | Why |
| --- | --- | --- |
| Walk | A* (Euclidean heuristic) on the pedestrian CSR graph, stamped reusable buffers (V2 technique); bounded Dijkstra for "stops within 800 m" | Graph ~50–200k edges; A* with good heuristic visits a small fraction. |
| Drive | A* with **ALT** (landmarks, 16 precomputed) on the link graph, time-dependent link costs from `TravelTimeModel` at departure time (FIFO piecewise-linear profiles) | ALT preprocessing is cheap and remains *valid when costs increase* (closures, congestion), unlike Contraction Hierarchies, which need re-customisation. Customizable CH (CCH) is the long-term upgrade if drive routing dominates. |
| Transit | **RAPTOR** (round-based, Pareto on arrival time × transfers) over the timetable, with real-time adjustments (known delays shift stop times; cancelled trips removed) | Designed exactly for timetable routing; fast (few ms) on city-sized networks; naturally multimodal with footpaths. |
| Multimodal (walk + transit + walk) | Access: bounded Dijkstra from origin over pedestrian graph to stop points (≤ 15 min); RAPTOR; egress: reverse bounded Dijkstra from destination | Standard decomposition. |
| Park & ride / kiss & ride | Drive to candidate P+R stations (precomputed list), then RAPTOR | Kept to a small candidate set. |
| Taxi | Drive routing for the taxi from its location + the trip | |

### 5.2 Skims (for choice, not execution)

`TravelTimeModel` maintains zone-to-zone matrices for walk, car, transit (in-vehicle + wait +
walk) per time band (6 bands/day) over ~200–500 zones (clusters of parcels). Updated hourly from
completed journeys and link observations with exponential smoothing. Destination choice uses
skims (O(1) lookups); only the chosen option is routed exactly. 400 zones² × 3 modes × 6 bands ×
2 bytes ≈ 5.8 MB.

### 5.3 Caching and reuse

- **Habitual options:** citizens re-use yesterday's option for the same OD + time band when
  `validate()` passes (no closures on path, trips still run, ETA within 20%).
- **Route cache:** LRU keyed by `(mode, originNode, destNode, timeBand, networkVersion)`;
  `networkVersion` increments on any status overlay change in the affected region (regions = 1 km
  tiles), so closures invalidate only nearby entries.
- **Budget:** at most `B` exact route computations per game second (B scales with speed and governor
  state); excess requests queue, and the requesting citizen waits in `Deciding` (deterministic
  FIFO). At 5× the queue is almost always empty.

### 5.4 Route workers (optional, ADR-027)

`RouteService` is pure: `(request, graphSnapshot, costSnapshot) → result`. The host can run it in
N workers. A request issued at game time *t* is sent with the snapshot version; its result is
applied at a scheduled DES event at *t + Δ* (Δ = 100 ms game time by default) **in request
order**, regardless of which worker finished first (the host waits for the result if needed). In
single-thread mode, the same results are applied at the same instants.
Results are therefore identical with 0 or N workers.

---

## 6. Road traffic

**Phase 4 builds something simpler (ADR-040):** traffic by events only. Each crossing lets one car through every three seconds, in the
order of arrival, and streets have room for any number of cars. Drivers take the
fastest way for empty streets. The rules are in `../implementation/phase-4/PHASE_4_PLAN.md` §5.

**Phase 6 adds the rules of the street (ADR-042):** fixed traffic lights at every crossing, two lanes in each direction on main streets, and
zebra crossings. It is still one model by events for the whole city, so the micro model of §6.1 and the border of §6.3 are not built. The rules are
in `../implementation/phase-6/PHASE_6_PLAN.md` §5.1. The taxis of §6.5 are not in 3.0 (ADR-043). 

**Phase 7 adds car parks (ADR-045):** whoever drives keeps the nearest free space within 250 m on foot of their goal from the moment they leave, so nobody searches. Without a free space, the car stands at the building,
as the cars of family houses always do. This is simpler than §6.4. The rules are in `../implementation/phase-7/PHASE_7_PLAN.md` §5.2.

### 6.1 Micro model (attention region)

Ported in spirit from V2 (proven) but on the general road graph:

1. **Signals:** fixed-time or actuated multi-phase plans per junction (data pack + generator),
   with pedestrian phases, detector demand from queues and waiting pedestrians, emergency
   pre-emption.
2. **Junction grants:** reservation of turn connectors with precomputed conflict sets (V2
   approach) + exit-space check; priority rules at unsignalised junctions (stop/yield/right-of-way).
3. **Car following:** IDM with weather-scaled desired speed and headway (V2 `drivingConditions`).
4. **Lane changing:** MOBIL-style for mandatory (turn lane) and discretionary changes on
   multi-lane links.
5. **Integration** with dt = 0.1 s; per-lane occupant lists ordered front to back (spatial index).
6. **Stops and curbs:** bus bays, taxi ranks, loading zones, on-street parking segments.

### 6.2 Meso model (everywhere else) (ADR-016)

Event-based link queue model:

- Each link has free-flow time `T_ff(t)` (from speed limit × weather × imposition factors), flow
  capacity `C` (veh/s), storage capacity `S = Σ lane length / 7.5 m`.
- A vehicle entering at time `t_in` gets an earliest exit `t_ff = t_in + T_ff`. It may exit at
  `t_exit = max(t_ff, lastExit + 1/C)` **and** only when the next link has storage space
  (spillback). The exit is a DES event; if blocked, the vehicle joins the downstream link's
  "waiting to enter" list and is woken when space frees.
- Junction turns at meso are capacity-split by turn share; signals reduce effective capacity by
  green ratio (`C_eff = C × g/c`).
- Bus dwell at meso stops is computed from boarding/alighting counts (§7.3) and delays the bus's
  link exit.

This is the same family as MATSim's queue simulation, but event-driven rather than 1 s stepped,
so its cost is proportional to vehicle link traversals (~10⁶/day at 50k citizens), not to
links × seconds.

### 6.3 Micro ↔ meso boundary

- Fidelity is assigned per link (the attention region is a set of links/edges).
- A meso vehicle whose next link is micro is **materialised** at that link's entry when its meso
  exit event fires: placed at s = 0 on the lane chosen by its route, with speed = min(link meso
  speed, safe speed behind the last micro vehicle). If unsafe, it waits (still meso) — spillback
  is preserved.
- A micro vehicle reaching the end of its link whose next link is meso is **aggregated**: removed
  from lanes and pushed into the next link's queue with `t_in = now`.
- Conservation invariant: every vehicle is on exactly one link (micro lane or meso queue), parking,
  stop, depot or garage.

### 6.4 Parking

Private-car journeys end with a parking choice made at planning time: destination parking
facility (lot, garage, on-street segment) with capacity accounting. At arrival, if full (capacity
changed meanwhile), search the next nearest within 400 m (bounded list), else illegal-stop
fallback is not modelled; the driver drops passengers and searches up to 3 candidates, then parks
at the best available beyond 400 m and walks. Household cars at home use the residence's parking
or on-street segments near home.

### 6.5 Taxis

A taxi fleet (vehicles operated by citizens employed as drivers, on shifts) with a dispatcher:
requests are matched to the nearest free taxi by drive time estimate; taxis wait at ranks when
idle. Event demand (concert egress) concentrates taxis via a simple rebalancing rule
(move idle taxis toward ranks with long queues).

---

## 7. Public transport

**Phase 5 builds something simpler (ADR-041):** a line is a way there and back with stops, for a bus or a train. The train goes straight
from station to station above the city, without signals, platforms and depots. Every trip starts on time, buses are late because of the
traffic of Phase 4, and people know only the timetable. A plain function finds the best way with at most one change, and whoever gets off decides again. The rules
are in `../implementation/phase-5/PHASE_5_PLAN.md` §5. The broken bus comes with Phase 7 in a simpler form than in §7.2 (ADR-043), and fares (§7.4) with Phase 8. No phase needs the rest of §7.5 yet.

### 7.1 Supply model

| Concept | Definition |
| --- | --- |
| Route | Named line (e.g. "4 · Harbor–Central"), mode bus or rail |
| Pattern | Ordered stop sequence for one direction / variant, mapped to road links or track |
| Trip | One run of a pattern with scheduled stop times |
| Block (duty) | Ordered trips run by one vehicle between depot pull-out and pull-in |
| Depot | Facility (capability `Depot`) where vehicles start/end, with capacity |
| Stop point / platform | Where passengers wait for one direction; queues live here |
| Stop area / station | Group of stop points/platforms linked by footpaths, may contain retail |

Timetables are generated (`WORLD_GENERATION.md` §4, stage W11) as headway-based service periods (e.g.
bus 4: every 8 min 07:00–09:30, every 12 min off-peak) expanded into trips, with blocks built by
chaining trips with layover ≥ 4 min.

### 7.2 Operations (TransitOps / RailOps)

- **Pull-out:** DES event at block start → vehicle leaves depot as a road vehicle (bus) or train.
- **Running:** bus on road links (micro or meso, subject to congestion, bus lanes reduce delay);
  train on track blocks (always simulated kinematically; trains are few and cheap): accelerate to
  line speed, brake to platform; a block may be entered only if free (fixed-block signalling).
- **At stop:** dwell = `t0 + a·alighting + b·boarding` (data pack; e.g. bus t0 = 6 s, a = 1.2 s,
  b = 2.0 s per passenger and door); departure not before scheduled time at timing points
  (holding); boarding stops at capacity (seated + standing). 
- **Real-time information:** each trip carries a delay estimate updated at every stop; published to
  `TravelTimeModel` (RAPTOR real-time) and to JourneyManager (ETA updates).
- **Disruptions:** a vehicle breakdown removes the vehicle (passengers aboard are stranded at the
  vehicle's position, or at the next stop if it can reach it); the operator may dispatch a
  replacement from the depot (data-pack policy: if spare vehicle available); cancelled trips are
  removed from the timetable view.

### 7.3 Passengers

- **Waiting:** stop-point queue per route-direction (FIFO by arrival; intended trip recorded).
  A citizen waiting for "any trip of pattern P towards stop X" boards the first that serves X and
  has space.
- **Boarding:** in micro, embodied pedestrians walk to the door (V2 choreography); in meso, the
  queue is processed instantly at dwell start. In both, the same rule decides who boards (queue
  order, capacity).
- **Onboard manifest:** per vehicle, an array of `(citizenId, alightStopSeq)` sorted by alight
  stop; alighting at a stop pops a contiguous range. Passengers aboard are never individually
  simulated: this is the passenger aggregation, and identity is kept at a cost of 8 bytes per rider.
- **Denied boarding:** if full, passengers stay; on second denial the JourneyManager raises
  `JourneyDisrupted{cause:'crowding'}` so the citizen may replan.
- **Crowd cohorts (meso walking):** large simultaneous flows on the same pedestrian path (e.g.
  concert egress to a station) are bundled into a cohort entity: one meso movement with a member
  list and density-dependent speed (Fruin level of service). Members leave the cohort at their
  own branch points. Cohorts make 5,000-person egress cost a few hundred events instead of
  5,000 × edges.

### 7.4 Fares

One ticket is for a whole journey, with all its changes, and is paid at the first boarding (ADR-047). Small children travel free,
and nobody is refused. `mobility` says who boards (`boarded`), and `citizens` pays for the household. The money goes to the city, which
pays for the lines. Passes and other tariffs are not in 3.0.

### 7.5 Operations: ownership, scope and extension points

The **transit operator** is a component inside `mobility` (`TransitOps` for buses, `RailOps` for
trains) with its own economy account. It owns the supply side; citizens, facilities and economy
supply people, places and money through their ports.

**Not in 3.0 (ADR-043):** spare vehicles and replacement trips (also in §7.2), breakdowns that depend on wear, and extra trips for events, although the table marks them with ✓. In 3.0, a breakdown
is a city event, and passengers take the next bus or another way.

| Concept | Owner | Data / mechanism | 3.0 (foundational) | Later extension |
| --- | --- | --- | --- | --- |
| **Vehicle duties (blocks)** | TransitOps/RailOps | `Block{vehicleClass, depot, trips[]}` built at generation by chaining trips with layover | ✓ Static blocks per day type (weekday/weekend/holiday) | Daily re-blocking after timetable changes |
| **Crew shifts (runs)** | TransitOps/RailOps (rostering); economy (job positions); citizens (agendas) | `CrewRun{block, startDepot, start, end, reliefPoint?}`; each run is bound to a `JobPosition` (occupation `driver`/`train operator`) held by a citizen | ✓ One run per block (no mid-block relief); driver must be admitted at the depot (facilities `Workplace`) before pull-out; absence → `CrewMissing` | Relief points and run-cutting; spare-driver pool; overtime rules |
| **Depot pull-out / pull-in** | TransitOps/RailOps | DES at block start/end; depot capacity (facility `Depot` capability: bays, stabling tracks) | ✓ Pull-out only when vehicle and crew are available; pull-in frees the bay | Depot yard movements, refuelling/charging time |
| **Spare vehicles** | TransitOps/RailOps | Spare pool per depot (≥ 10% of peak requirement, generated) | ✓ Replacement policy on breakdown or missing vehicle: dispatch a spare from the nearest depot if available, as a replacement trip (§7.2) | Strategic reserves, inter-depot transfers |
| **Maintenance** | TransitOps/RailOps | Per-vehicle wear counter (km); overnight maintenance window makes a share of vehicles unavailable; breakdown hazard rate grows with wear | ✓ Wear + overnight maintenance + post-breakdown repair time | Workshop capacity, scheduled overhauls, maintenance crews as citizens |
| **Station / platform crowd capacity** | facilities (`TransitStation` capability: concourse and platform areas, capacities); mobility (queues, access edges) | Capacity = usable area × max density (data pack, e.g. 2 persons/m²). When a platform is full, its access edge from the concourse is gated (FIFO queue at the gate); when the concourse is full, the station entrance queues | ✓ Gated access + crowding level exposed to planner (crowding term in utility) | Crowd-flow dynamics on stairs/escalators, fare gates throughput, station closures for overcrowding |
| **Missed connections** | JourneyManager | On each real-time delay update, for journeys with a later `wait` leg: if expected arrival at the transfer stop + transfer walk > planned departure, the connection is at risk | ✓ Automatic rebooking to the next trip of the same pattern if the delay is ≤ 1 headway (message `ConnectionRebooked`, no decision needed); otherwise `JourneyDisrupted{cause:'missedConnection', options}` | Timed-transfer protection (holding the connecting vehicle up to N minutes) |
| **Demand-responsive frequency** | TransitOps (planning component) | Timetables are fixed within a day | ✓ Event-driven extra trips from venue bookings; replacement trips | Weekly timetable adjustment by observed load factor; on-demand microtransit as a new leg kind |
| **Fares and revenue** | economy (accounts); TransitOps (fare events) | One ticket for each journey, paid at the first boarding (ADR-047) | ✓ | Zonal fares, concessions |
| **Real-time information** | TransitOps → TravelTimeModel, JourneyManager | Trip delay estimates, cancellations, detours | ✓ | Passenger information displays in presentation |

**Extension points.**

- `OperatorPolicy` interface (data-selected implementation) decides replacements, extra trips,
  holding and crew shortages:
  ```ts
  interface OperatorPolicy {
    onVehicleUnavailable(block: BlockId, at: SimTime): ReplacementPlan | null;
    onCrewMissing(run: CrewRunId, at: SimTime): 'delay' | 'cancelTrips' | 'useSpareCrew';
    onEventDemand(event: CityEventId, expected: number): TripAddition[];
    onConnectionAtRisk(j: JourneyId, trip: TripId, delay: Duration): 'rebook' | 'notify' | 'hold';
  }
  ```
- New vehicle classes (articulated bus, tram) are data; a new *mode* is a network layer plus a
  leg executor (§4.1).
- Rostering is behind `CrewRostering.build(blocks, positions)` so a smarter solver can replace the
  one-run-per-block rule without touching operations.

---

## 8. Pedestrian movement

**Phase 6 builds something simpler (ADR-042):** people walk on the pavement of one side of the street, and cross at zebra crossings when the
light allows it. Their whole way with its waits is known when they set off, so a walk stays one event. Nobody steps aside or overtakes.
The rules are in `../implementation/phase-6/PHASE_6_PLAN.md` §5.2.

### 8.1 Micro (attention region)

Port of V2's proven behaviour on general geometry: path following on sidewalk bands, right-hand
keeping, overtaking and stepping aside, queueing behind slower walkers, group formations (party
members), obstacle narrowing, crossing logic with **the Phase 8D.3a crossing safety invariants**
(a pedestrian is on the roadway only with an authorisation that traffic respects; traffic never
grants a turn across an occupied or claimed crossing), uniform-grid spatial hash rebuilt per micro step
into preallocated buffers. Animation state (walk, wait, sit, talk, umbrella, carry) is published in
frames.

### 8.2 Meso

Per pedestrian edge: travel time = length / (walkSpeed × f(density) × weather factor) with
crossing delays from signal cycle expectation (half the red time on average, deterministic per
crossing and time). DES at edge ends only when the walker must interact (a transfer point,
a fidelity boundary, its destination); otherwise the whole walk leg is one DES event at its end,
with position interpolated on demand.

---

## 9. Freight and service vehicles

- **Freight:** economy creates `FreightOrder{supplier, receiver, goods, units, window}`; mobility
  assigns a truck from the supplier's fleet (or a logistics depot), plans a drive journey with a
  loading-zone parking choice, executes, and reports `FreightDelivered` (economy updates stock).
  The truck driver is a citizen at work (occupation `driver`) whose activity is "driving duty";
  the driver's citizen location is the vehicle (special `InJourney` of the vehicle's journey).
- **Emergency vehicles:** dispatched by `emergency` through `fleets.dispatch()`; they use
  priority rules in micro (signal pre-emption, others yield) and reduced delay in meso
  (emergency vehicles bypass queues with a speed factor of 0.7 × free-flow).

---

## 10. Disruption handling (how events reach journeys)

**3.0 builds something simpler (ADR-043, `EVENT_SYSTEM.md` §4):** a bus can be out of service, a street can be slower, and a service vehicle drives to an event and
back. There are no closed streets and stops, no detours, no extra trips and no taxis. The rest of this section, the emergency vehicles of §9 and MO-5 can come after 3.0.

Mobility registers handlers for imposition kinds:

| Imposition | Mobility reaction |
| --- | --- |
| `LinkClosure{links, lanes?}` | Update `NetworkState`; micro: vehicles on the link stop behind the closure point (or use open lanes); meso: link capacity → 0 (or reduced). Bump network version in tiles. Look up `byLinkSoon` → for each drive leg: reroute (bounded budget) and send `JourneyDisrupted{cause:'closure', delay}` if ETA changes by > 5 min. Transit patterns using the link: operator applies a **detour** (pattern variant computed by drive routing between the last unaffected and next reachable stop; skipped stops marked closed) → `byStop` journeys waiting at skipped stops are notified. |
| `SpeedFactor{links, factor}` | Update link free-flow time (weather, roadworks). No messages unless ETAs shift > 5 min. |
| `VehicleDisabled{vehicle}` | Vehicle stops (micro: blocks lane; meso: blocks link capacity share); if transit: trip cancelled from that point, passengers aboard stranded, `byTrip` journeys notified; operator replacement policy. If private car: its journey becomes `awaitingDecision`. |
| `StopClosure{stops}` | Remove stop from patterns (skip), notify `byStop` and `byTrip` riders who planned to board/alight there. |
| `TripCancellation{trips}` | Remove trips, notify `byTrip`. |
| `BlockSectionFailure{blocks}` | Rail: trains cannot enter; trains held at previous platform; real-time timetable shows delays/cancellations. |
| `HazardZone{area}` | Pedestrian edges and links in the zone get avoid-costs; micro pedestrians inside get a `HazardNearby` hand-off to citizens. |

Every `JourneyDisrupted` message carries pre-computed **options** (continue/wait with new ETA, best
alternative from the planner) so the citizen's decision is a cheap utility comparison.

---

## 11. Data exchanged with other domains

| Partner | Mobility provides | Mobility consumes |
| --- | --- | --- |
| citizens | `options()`, `start()`, `JourneyArrived`, `JourneyDisrupted`, ETAs | journey choices, cancellations |
| facilities | arrivals at entrances | `leave` and `requestEntry`: mobility calls them when a journey starts and when the traveller goes in; station capability state (concourse capacity) |
| economy | `FreightDelivered`, fare events, fuel use per car-km | `FreightOrder` |
| cityevents | when the service vehicle arrives | the active effects (ADR-043) |
| environment | — | weather, visibility, wetness |
| presentation (via host) | frame data: micro vehicles/pedestrians/trains; meso link densities, stop crowding | attention region |

---

## 12. Acceptance criteria

| ID | Criterion |
| --- | --- |
| MO-1 | Every facility entrance is reachable on foot from every other (validated city); every residential facility reaches ≥ 1 transit stop within 800 m. |
| MO-2 | A journey Home → walk → bus → train → walk → Work is planned by RAPTOR + access/egress and executed with correct boarding/alighting and timestamps (scenario test). |
| MO-3 | Conservation: vehicles and travellers counted per container (lane, queue, stop, vehicle, parking) equal totals at every invariant check, including across micro↔meso boundaries (fuzz test, 10⁵ transitions). |
| MO-4 | Meso vs micro calibration: link travel times agree within ±10% at flows below 80% capacity; queue discharge rate within ±10% of capacity. |
| MO-5 | A link closure on a bus route causes a detour at the same instant, affected riders notified within 1 game minute, no vehicle stranded inside a closed link without a logged reason. *Not in 3.0 (ADR-043).* |
| MO-6 | Transit KPIs reported per day: on-time performance, average load, denied boardings, average wait. Default city: ≥ 85% of departures within 3 min of schedule on an undisrupted weekday. |
| MO-7 | Transit query p95 ≤ 5 ms; drive ALT query p95 ≤ 2 ms; walk query p95 ≤ 1 ms (M1 Pro, large preset). |
| MO-8 | Results identical with 0, 1 and 4 route workers (hash test). *Not needed yet (ADR-041).* |
| MO-9 | Adding a "bicycle" mode in a test fixture touches only mobility (new layer + executor + router) and data packs. |
| MO-10 | Transit operations: every block pulls out only with an admitted crew member and an available vehicle; a missing driver or vehicle produces a logged policy decision; platform occupancy never exceeds capacity (gate queue instead); at-risk connections within one headway are rebooked automatically (scenario tests). *Not needed yet (ADR-041).* |
