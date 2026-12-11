# Phase 8 Design: Park Social Hubs & Public Gathering Events

**Status:** Planning & Architecture Specification (Not Yet Implemented — Phase 8B Has Not Started)  
**Branch:** `phase-8-city-life`  
**Related Documents:**
- `docs/phase-8a-city-life-audit.md`
- `docs/phase-8a-city-life-architecture.md`
- `docs/phase-8-roadmap.md`
- `docs/phase-8-foundation-prerequisites.md`

---

## 1. Current Implementation vs. Planned Capabilities

To keep planning grounded in the actual repository, this specification explicitly separates **already implemented** infrastructure from **planned Phase 8B–8F** capabilities:

| Area | Implemented Today (Verified in Code) | Planned in Phase 8B–8F |
| --- | --- | --- |
| **Park generation & geometry** | `src/world/Parks.ts` generates `cross` (bandstand), `diagonal` (fountain), and `pond` layouts with playgrounds, flower beds, benches, and `walkways`; `CityGenerator.ts` builds `civic-plaza` blocks with fountains and benches. | **8B:** Derive typed `ParkVenueProfile` capability metadata (usable lawn/plaza area, facility flags, seating/gathering capacity, transit/parking proximity) without perturbing `cityFingerprint()`. Connect `civic-plaza` walkways in `PedNetwork`. |
| **Event engine** | `src/simulation/events/CityEvents.ts` (`EventSystem`) runs deterministic `market`, `concert`, `festival`, `roadworks`, and `incident` lifecycles (`scheduled → setup → active → teardown → ended / cancelled`), rain cutoffs (`RAIN_OFF = 0.45`, `RAIN_STOP = 0.75`), rewind on backward jumps, and `EventProp`/`EventPlace` layouts. | **8F:** Generalize `EventSystem` with data-driven `EventDefinition` templates, `ScheduledEvent` occurrences, and active `EventInstance` state covering recurring, special, and spontaneous park/plaza events across a broad cultural and community catalogue. |
| **Citizen attendance** | `PedestrianSystem.inviteToEvents()` pulls idle nearby residents (`d < 420 m`) from home to fill `EVENT_FILL`; `crewSpots()` spawns staff pool workers at stalls/stage/roadworks. | **8C–8F:** Replace push-scripted invitations with genuine schedule/need/archetype-driven participation, companion/household group attendance, reusable event behavior profiles, cross-neighborhood bus/car/taxi arrivals, and zero-teleportation staggered dispersal. |
| **Event transport & parking** | `TrafficSystem.classes.park` is currently `[]` (no vehicle visits parks or event venues); roadworks close 4 curb slots. | **8E–8F:** Channel event car/taxi trips, drop-offs/pickups, parking pressure, and post-event dispersal through `TrafficDemandCoordinator` → `TrafficDemandGate` on the single existing `TrafficSystem`. |

---

## 2. Core Concept & Architectural Principles

Parks and public plazas should operate as **living social hubs and multi-purpose gathering venues**, not decorative green fillers. The same park block should seamlessly transition between ordinary everyday social life and organized public gatherings of varying scale:

- **Everyday micro-social life:** Three retirees chatting on a park bench; friends meeting on a lawn for a casual picnic; joggers and walking groups circling park paths; parents watching children near the playground.
- **Recurring community gatherings:** A weekly farmers' market; Sunday morning group yoga or tai chi; a weekly cycling club meetup; a monthly community barbecue.
- **Special & city-wide public events:** An evening outdoor jazz or rock concert; an open-air cinema screening; a weekend food truck festival; a multi-zone holiday cultural festival or city-wide celebration.

### Non-Negotiable Architectural Principles

1. **Zero duplicated simulation engines:** Events MUST NOT create a second pedestrian simulation, an independent citizen population, or a separate traffic simulation.
2. **Demand-driven integration:** Active events register as typed temporary destinations in `DestinationIndex` and emit participation demands and activity intents consumed by the existing `CityLifeSystem`, `ActivityPlanner`, `PedestrianSystem`, and `TrafficSystem` (`TrafficDemandGate`).
3. **Data-driven templates, not per-event classes:** Events are composed from reusable `EventDefinition` templates, venue capability profiles, and shared citizen behavior profiles — never bespoke simulation classes per catalogue item.
4. **Deterministic, bounded, and Three.js-free:** All scheduling, venue selection, participation, and dispersal use the authoritative `ClockView` (`SimTime` + `Calendar`) and isolated forked/stateless `Rng` streams, obey strict population/capacity/route/traffic budgets, and never import Three.js or modify frozen Phase 6 / Phase 7A–7D systems.

---

## 3. Comprehensive Public Event Catalogue

This catalogue documents the breadth of urban park and plaza gathering configurations that the **template-driven architecture** is designed to represent. Entries are data configurations assembled from shared templates and behavior profiles — **not** individual bespoke classes to be implemented one by one.

### A. Music and Entertainment
- Outdoor music concerts
- Rock concerts
- Jazz evenings
- Classical music performances
- Acoustic sessions
- Local band showcases
- DJ performances
- Karaoke gatherings
- Traditional music performances
- Choir performances
- Street musician festivals
- Music competitions
- Open-air cinema
- Outdoor theatre
- Stand-up comedy
- Puppet shows
- Magic shows
- Dance performances
- Cultural storytelling
- Circus performances
- Talent shows

### B. Food and Social Gatherings
- Community barbecue
- Public picnic
- Potluck gathering
- Family gathering
- Community breakfast
- Community dinner
- Food truck festival
- Street food festival
- Night food market
- Coffee festival
- Traditional food festival
- Cooking competition
- Outdoor cooking demonstrations
- Charity food distribution
- Ice cream festival

### C. Markets and Exhibitions
- Farmers' market
- Weekend flea market
- Night market
- Handicraft market
- Art market
- Book fair
- Plant and flower market
- Local business bazaar
- Car exhibition
- Motorcycle exhibition
- Photography exhibition
- Community garage sale
- Trade fair
- Local product exhibition

### D. Sports and Fitness
- Fun runs
- Marathons
- Cycling events
- BMX competitions
- Skateboarding competitions
- Football tournaments
- Basketball tournaments
- Badminton tournaments
- Volleyball tournaments
- Street basketball
- Table tennis competitions
- Tug of war
- Running relays
- Outdoor fitness challenges
- Community sports days
- Group yoga
- Tai chi gatherings
- Aerobics
- Zumba
- Walking clubs
- Outdoor meditation
- Public fitness classes
- Health awareness campaigns
- Blood donation drives

### E. Cultural, Civic, and Religious Events
- Cultural festivals
- Traditional costume parades
- Independence Day celebrations
- Local heritage festivals
- Traditional games festivals
- Cultural dance gatherings
- Community art festivals
- Lantern festivals
- Flower festivals
- Harvest celebrations
- Seasonal celebrations
- Public ceremonies
- Flag-raising ceremonies
- Town hall meetings
- Public speeches
- Peaceful public demonstrations
- Charity campaigns
- Religious celebrations
- Community religious gatherings
- Interfaith gatherings
- Memorial ceremonies
- Public awareness campaigns
- Volunteer appreciation events
- *Extensible cultural & calendar pack examples:* Ramadan night markets, Eid celebrations, Indonesian Independence Day activities (e.g., flag ceremonies and traditional community games), and other regional cultural calendars configurable via data packs without changing core simulation code.

### F. Family and Children's Activities
- Family fun days
- Children's festivals
- Outdoor playground competitions
- Treasure hunts
- Kite festivals
- Bubble festivals
- Puppet workshops
- Face painting
- Petting zoos
- Family picnic days
- Outdoor board game gatherings
- Children's birthday parties
- Community graduation celebrations

### G. Educational Events
- Science fairs
- Robotics exhibitions
- Astronomy observation nights
- Photography workshops
- Painting workshops
- Gardening workshops
- Environmental education days
- Public reading sessions
- Public lectures
- University open days
- Student project exhibitions
- Outdoor history exhibitions

### H. Environmental and Community Activities
- Tree planting campaigns
- Community gardening
- Park cleanups
- Recycling campaigns
- Environmental awareness days
- Wildlife observation
- Birdwatching meetups
- Flower planting days
- Community composting workshops
- Urban farming exhibitions

### I. Special-Interest Meetups
- Dog shows
- Pet adoption days
- Car enthusiast meetups
- Motorcycle gatherings
- Cycling club meetups
- Photography club meetups
- Amateur radio meetups
- Model aircraft exhibitions
- Drone demonstrations
- Cosplay gatherings
- Board game meetups
- Hobbyist exhibitions
- Classic vehicle gatherings

### J. Seasonal and Spectacular Events
- New Year's Eve celebrations
- Fireworks displays
- Christmas markets
- Halloween festivals
- Valentine's Day events
- Summer festivals
- Autumn festivals
- Water festivals
- Light and lantern shows
- Outdoor projection mapping
- Balloon festivals

### K. Fundraising and Community Support
- Charity concerts
- Charity runs
- Fundraising bazaars
- Public donation campaigns
- Community aid distributions
- Blood donation events
- Animal adoption fundraisers
- Benefit auctions
- Volunteer recruitment days

---

## 4. Reusable Event-Template Architecture

Rather than hardcoding one class per event type, the system cleanly separates **three layers of event representation**:

1. **`EventDefinition` (Reusable Template):** Static, data-driven specification describing *what* an event class is, what venue capabilities it requires, which citizen archetypes and behavior profiles it activates, and how it reacts to weather and transport demand.
2. **`ScheduledEvent` (Planned Occurrence):** A concrete calendar booking pairing an `EventDefinition` ID with a specific game day, start/end window (`absHour`), reserved `venueId`, occurrence class (`recurring` / `special` / `spontaneous`), and deterministic seeded variation parameters.
3. **`EventInstance` (Active Runtime State):** The live simulation object managed during `setup → active → teardown`, holding active attendance counters, allocated spatial activity zones (`EventZone` / `EventPlace`), active staff/performer bindings, interruption state, and telemetry.

### Conceptual `EventDefinition` Data Model

```ts
export type EventCategory =
  | 'music_entertainment'
  | 'food_social'
  | 'markets_exhibitions'
  | 'sports_fitness'
  | 'cultural_civic_religious'
  | 'family_children'
  | 'educational'
  | 'environmental_community'
  | 'special_interest'
  | 'seasonal_spectacular'
  | 'fundraising_support';

export type OccurrenceClass = 'recurring' | 'special' | 'spontaneous';

export type VenueFacility =
  | 'open_lawn'
  | 'stage'
  | 'amphitheater'
  | 'picnic_tables'
  | 'market_area'
  | 'sports_court'
  | 'playground'
  | 'walking_paths'
  | 'public_seating'
  | 'open_plaza'
  | 'food_stall_area'
  | 'parking_access'
  | 'lighting'
  | 'power_access';

export type ActivityZoneKind =
  | 'audience_zone'
  | 'stage_zone'
  | 'stall_row'
  | 'picnic_cluster'
  | 'route_corridor'
  | 'queue_anchor'
  | 'gathering_circle'
  | 'exhibits_bay';

export interface EventDefinition {
  readonly id: string;                           // e.g. 'jazz_evening', 'farmers_market', 'community_bbq'
  readonly type: string;                         // Reusable template family (e.g. 'concert', 'market', 'picnic', 'run', 'cinema')
  readonly category: EventCategory;
  readonly culturePack?: string;                 // Optional regional/calendar pack tag (e.g. 'default', 'ramadan', 'independence')

  // --- Venue & facility requirements
  readonly preferredVenueTypes: readonly ('central_park' | 'community_park' | 'neighborhood_park' | 'civic_plaza' | 'school_grounds')[];
  readonly requiredFacilities: readonly VenueFacility[];
  readonly optionalFacilities: readonly VenueFacility[];
  readonly minVenueAreaM2: number;
  readonly activityZones: readonly ActivityZoneKind[];

  // --- Scale & timing (authoritative game hours)
  readonly expectedAttendance: number;           // Target attendance at 100% population
  readonly maxAttendance: number;                // Hard cap clamped by physical venue capacity
  readonly defaultStartH: number;                // Nominal start hour in [0, 24)
  readonly defaultEndH: number;                  // Nominal end hour in [0, 24)
  readonly setupDurationH: number;               // Game hours before startAt
  readonly teardownDurationH: number;            // Game hours after endAt

  // --- Attraction, participation & policy
  readonly baseAttraction: number;               // DestinationIndex attraction weight multiplier
  readonly targetArchetypes: Readonly<Partial<Record<CitizenArchetype, number>>>; // Relative interest weights
  readonly behaviorProfile: EventBehaviorProfileId;
  readonly admissionPolicy: 'open' | 'capacity_queued' | 'registered_group'; // No pricing/ticketing in Phase 8
  readonly priority: number;                     // Resolves venue conflicts (e.g. holiday festival > recurring market > spontaneous)

  // --- Environment, mobility & dispersal
  readonly weatherSuitability: {
    readonly maxSetupRain: number;               // Cancels before setup if rain exceeds threshold
    readonly maxActiveRain: number;              // Ends early / relocates if rain exceeds threshold
    readonly requiresLightingAtNight: boolean;
    readonly indoorFallbackAllowed: boolean;     // e.g. civic/commercial relocation or cancellation
    readonly prefersFairWeather: boolean;
  };
  readonly transportDemand: {
    readonly crossNeighborhoodPull: number;      // 0..1 radius & bus/car/taxi affinity
    readonly parkingWeight: number;              // Curb parking & drop-off demand factor
    readonly deliveryTrips: number;              // Setup/food-stall supply truck count (0..N)
  };
  readonly dispersalProfile: {
    readonly windowSimSec: number;               // Staggered exit window so crowd never teleports or spikes A*
    readonly earlyLeaveShare: number;            // Fraction drifting away before official endAt
  };
  readonly variation: {
    readonly startJitterH: number;               // Deterministic seeded jitter
    readonly attendanceScaleRange: readonly [number, number];
    readonly stallOrZoneCountRange: readonly [number, number];
  };
}
```

---

## 5. Park Venue Capability System

Not every park can host every event. A small neighborhood pocket park can host a casual picnic, yoga circle, or board-game meetup, whereas an evening rock concert or large festival requires a large park with sufficient open area, lighting, power access, and nearby curb parking.

### Typed Park & Plaza Facilities

| Facility Flag | Typical Spatial Source (Existing World Data) | Supported Activities & Event Types |
| --- | --- | --- |
| `open_lawn` | Unobstructed dry grass area inside `block.inner` (`standableDry`) | Picnics, barbecue, yoga, tai chi, festivals, kite/bubble days |
| `stage` | Open clear pad (`≥ 10 × 6 m` clear) or existing bandstand (`cross` park) | Concerts, theatre, stand-up, speeches, talent shows |
| `amphitheater` | Large park with deep viewing fan (`≥ 60` dry audience places) | Concerts, open-air cinema, cultural performances |
| `picnic_tables` | Lawn clearings adjacent to benches/paths | Family gatherings, community barbecue, potlucks, board games |
| `market_area` | Perimeter/ring clearings around park walkways or `civic-plaza` | Farmers' markets, flea markets, handicraft/art bazaars, book fairs |
| `sports_court` | School sports field/track (`block.kind === 'school'`) or large lawn court | Football/basketball/badminton/volleyball tournaments, sports days |
| `playground` | Existing playground corner (`Parks.ts#L150-L162`, `CityGenerator.ts#L539-L546`) | Children's festivals, playground competitions, family fun days |
| `walking_paths` | Connected `city.walkways` loop/cross paths (`PedNetwork`) | Fun runs, walking clubs, relays, cycling/birdwatching meetups |
| `public_seating` | Existing `PedNetwork.seats` (park & civic-plaza benches) | Audience gatherings, readings, acoustic sessions, daily resting |
| `open_plaza` | `civic-plaza` paved forecourt (and central park paved hubs) | Ceremonies, flag-raising, town hall meetings, speeches, demonstrations |
| `food_stall_area` | Stall ring sites with curb access for setup/supply | Street food festivals, food trucks, night food markets, coffee festivals |
| `parking_access` | Count of nearby curb `TrafficNetwork.slots` on surrounding block lanes | Large concerts, exhibitions, car/motorcycle meets, regional festivals |
| `lighting` | Street-lamp perimeter coverage (`city.props` `lamp`) + event `lightpole` support | Evening concerts, night markets, open-air cinema, lantern shows |
| `power_access` | Adjacent commercial/downtown/civic grid blocks (`district !== 'industrial'` edge) | Amplified concerts, exhibitions, projection mapping, outdoor cinema |

### Park Archetype Classification (Derived Deterministically in Phase 8B)

Using existing `Block` area, `Parks.ts` layout (`cross`, `diagonal`, `pond`), `PedNetwork.standableDry` clear-area probing, nearby curb parking counts, and surrounding district density (without touching `CityGenerator.ts` RNG):

- **`central_park`:** Largest park(s) near downtown/commercial ring — highest capacity, supports stages, amphitheater seating, markets, lighting, power, and high transit/parking access.
- **`community_park`:** Mid-sized parks with open lawns, paths, benches, playground, and moderate curb parking — ideal for farmers' markets, barbecues, sports days, fitness classes, and community meetups.
- **`neighborhood_park`:** Smaller or pond-dominated residential parks with limited dry open area and stricter quiet-hour/noise limits — ideal for daily social life, picnics, yoga, walking clubs, children's activities, and spontaneous meetups.
- **`civic_plaza`:** Town Hall paved square — ideal for public ceremonies, speeches, exhibitions, book fairs, and daytime/evening plaza markets.
- **`school_grounds`:** School sports track/field (weekends/holidays only when school is closed) — eligible for weekend community sports days and fun runs.

### Deterministic Venue Compatibility & Fallback Evaluation

When evaluating `(EventDefinition, candidateVenues, window, clock)`:
1. **Hard filters:** Exclude any venue with an overlapping `ScheduledEvent` reservation, `usableAreaM2 < def.minVenueAreaM2`, missing any `requiredFacilities`, failing noise/curfew restriction (e.g. loud concert after 21:00 in a dense `neighborhood_park`), or failing `physicalCapacity < minViableAttendance`.
2. **Deterministic suitability score:** Rank eligible venues by weighted sum of:
   - Preferred venue type match & optional facility coverage
   - Capacity headroom (`min(1, venueCapacity / def.expectedAttendance)`)
   - Pedestrian accessibility (`PedNetwork` door/path connectivity & bus stop proximity)
   - Curb parking availability (`slotsByBlock` count for high-`parkingWeight` events)
   - Nearby residential density (for local community events) or centrality (for city-wide festivals)
   - Tie-break deterministically by ascending `venueId`.
3. **Fallback chain when preferred venue is unsuitable:**
   - **Step 1 (Relocate):** Select next highest-scoring compatible venue (e.g., secondary park or `civic_plaza`).
   - **Step 2 (Scale down):** If only a smaller compatible park exists and `allowDownscale` holds, clamp `instance.capacity` to the venue's safe physical limit.
   - **Step 3 (Defer or Cancel):** If no eligible venue passes hard filters, mark the occurrence `cancelled` with reason `'venue_unavailable'` and increment rejection/fallback telemetry — never force a large concert into an unsuitable pond or tiny residential pocket park.

---

## 6. Citizen Participation & Reusable Social Behavior Profiles

Events do not spawn synthetic background crowds; they attract real `CitizenRecord`s from the single `CitizenRegistry` (plus bounded staff/performer role assignments reusing the existing staff/citizen pool).

### Participant Roles

| Role Category | Roles | How Assigned |
| --- | --- | --- |
| **General Visitors** | `event_attendee`, `casual_visitor`, `curious_passerby` | Citizens in discretionary/leisure blocks scoring the active `EventInstance` in `ActivityPlanner`, plus nearby walkers briefly pausing at low-friction events/incidents. |
| **Interest & Social Groups** | `music_enthusiast`, `family_group`, `friend_group`, `food_visitor`, `market_shopper` | Driven by `archetype` affinity weights (`targetArchetypes`), `householdId` outings, and `companionId` paired meetups. |
| **Audience & Activity Roles** | `seated_audience_member`, `active_participant`, `spectator` | Assigned dynamically upon entering an `EventZone` (e.g., bench/row seating vs. standing crowd vs. active runner/yoga participant vs. pathside spectator). |
| **Operational / Event Roles** | `vendor`, `performer`, `event_organizer`, `security_staff`, `volunteer` | Assigned during `setup` (from service/community citizens or existing bounded `crew` pool) to staff stalls, stage, registration/safety posts, and teardown. |

### Reusable Behavior Profiles (Zero Per-Event Steering Engines)

All physical walking, obstacle avoidance, sidewalk queueing, crossing arbitration, group formations, and Behavior LOD remain owned by **Phase 8D (`PedestrianSystem`)**. Events simply configure a reusable **Behavior Profile** composed of standard zone-level micro-behaviors:

| Behavior Profile | Example Events | Reusable Zone & Activity Choreography |
| --- | --- | --- |
| **`stage_audience`** | Concert, outdoor cinema, theatre, comedy, speeches, lantern show | Citizens arrive via walk/bus/car/taxi before or during start; companions travel together; claim `audience_zone` positions (seated benches first, then ordered standing rows facing stage/screen); a share periodically visits optional `stall_row` food zones; late arrivals fill outer rows; post-event staggered dispersal. |
| **`social_picnic`** | Community barbecue, public picnic, family fun day, potluck | Household/friend groups claim `picnic_cluster` lawn/table zones; children play within adjacent `playground` radius; individuals rotate between `queue_anchor` food stations and their group's seating/lawn cluster; organic staggered departures as `restNeed` rises or weather cools. |
| **`market_browse`** | Farmers' market, night market, flea market, book/art fair, bazaar | Shoppers arrive across the whole active window; chain 2–5 short stops across `stall_row` / `exhibits_bay` spots; queue orderly at popular stalls (reusing Phase 8D bounded storefront queue logic); depart individually once `errandNeed`/`hunger` is satisfied. |
| **`course_event`** | Fun run, marathon, cycling meetup, parade, walking club | `active_participant` citizens assemble at a `gathering_circle` start anchor during late `setup`, then traverse a loop of existing `PedNetwork` park/sidewalk `route_corridor` nodes while `spectator` citizens gather along pathside viewing spots; finishers rest briefly then disperse. |
| **`micro_meetup`** | Group yoga, tai chi, chess/board games, birdwatching, street musician, park cleanup | Lightweight 4–20 person gathering around one `gathering_circle` or `open_lawn` spot; zero heavy props or road closures; short 0.5–1.5 game-hour duration; immediate graceful dispersal on rain. |

---

## 7. Event Scheduling & Occurrence Classes

All scheduling reads the single authoritative `ClockView` (`absHour`, `day`, `dayOfWeek`, `dayKind`) and uses deterministic seeded RNG keyed by `(city.seed, day, definitionId)` so identical seeds and clock histories always produce identical programmes and survive `setHour()` / `setAbsHour()` jumps.

### Three Occurrence Classes

1. **Recurring Events (`recurring`):**
   - Predictable weekly/bi-weekly/monthly rhythms anchored to `dayOfWeek` and `day` (e.g., Wed/Sat farmers' market, Sunday 07:30 morning yoga/tai chi, weekly cycling meetup, Friday/Saturday evening jazz/acoustic performance, monthly community barbecue).
   - Planned deterministically per day during `planDay(day, dow, dayKind)` just like existing `EventSystem.planDay()`.
2. **Scheduled Special Events (`special`):**
   - Higher-impact, lower-frequency events anchored to holidays (`Calendar.holiday`), seeded weekly/monthly slots, or explicit user triggers (`startNow()`): major concerts, cultural festivals, Independence Day / holiday celebrations, weekend sports tournaments, seasonal spectaculars, and charity runs.
   - Carry higher `priority` so they cleanly win venue reservations over overlapping low-priority recurring events (which either relocate via fallback or cancel with reason `'competing_event'`).
3. **Spontaneous Community Activities (`spontaneous`):**
   - Small, lightweight, organic gatherings (4–16 participants) sparked deterministically when weather is fair, a park has free `open_lawn`/`public_seating`/`sports_court` capacity, and no major event occupies the block: informal football/basketball games, small group picnics, a street musician drawing curious passersby, impromptu dance or chess meetups.
   - **Strict bounding:** Hard-capped per park (≤ 1–2 simultaneous spontaneous pockets), low attraction radius (`≤ 180 m`), zero traffic-demand spikes, and immediately yield if a scheduled event enters `setup`.

---

## 8. Common 12-Stage Event Lifecycle

```mermaid
flowchart TD
    S1["1. Candidate Selection\n(recurring / special / spontaneous)"] --> S2["2. Venue Compatibility\n(facilities, area, access, noise)"]
    S2 -->|Incompatible| FB["Fallback: Secondary Venue\nor Downscale"]
    FB -->|No valid venue| CX1["Cancelled\n(venue_unavailable)"]
    S2 -->|Compatible| S3["3. Venue Reservation\n(conflict check by priority)"]
    FB -->|Valid fallback| S3
    S3 -->|Preempted| CX2["Cancelled\n(competing_event)"]
    S3 -->|Reserved| S4["4. Scheduled\n(ScheduledEvent on ClockView)"]
    S4 -->|"t >= setupAt\nweather > maxSetupRain"| CX3["Cancelled\n(severe_weather)"]
    S4 -->|"t >= setupAt\nweather OK"| S5["5. Setup\n(props, zones, crew, supply trucks)"]
    S5 --> S6["6. Attraction & Arrival\n(DestinationIndex open, walk/bus/car/taxi)"]
    S6 -->|"t >= startAt"| S7["7. Active Event\n(EventInstance live)"]
    S7 --> S8["8. Attendance & Activity Updates\n(zone transitions, queues, capacity cap)"]
    S8 -->|Still active| S7
    S8 -->|"t >= endAt OR\nrain > maxActiveRain OR\ndisruption / low interest"| S9["9. Completion / Interruption"]
    S9 --> S10["10. Teardown\n(props down, venue closing)"]
    S10 --> S11["11. Staggered Dispersal\n(bounded A* & traffic exit waves,\nNO teleportation)"]
    S11 --> S12["12. Venue Release & Stats\n(release slots/zones, archive metrics)"]
```

### Cancellation & Interruption Rules
- **Severe weather:** Rain > `maxSetupRain` cancels before setup (`'severe_weather'`); rain > `maxActiveRain` during `active` either triggers indoor fallback (if `indoorFallbackAllowed`) or transitions immediately to `teardown` (`'ended_early_rain'`).
- **Venue capacity reached:** Once `attendees + pendingArrivals >= instance.maxCapacity`, `DestinationIndex` sets `capacityFactor = 0` so new citizens cleanly choose alternate venues or wait/browse outside instead of overcrowding.
- **Venue unavailable / Competing event:** Resolved at reservation time by `priority` + deterministic fallback relocation; lower-priority event cancels cleanly rather than double-booking physical space.
- **Insufficient interest:** If an active non-mandatory event maintains `< minViableAttendance` past its grace window (e.g., due to gloom or competing city festival), it winds down cleanly to `teardown`.
- **Event disruption:** Nearby emergency `incident` or user cancellation transitions the active instance cleanly to `teardown`.
- **Zero teleportation:** Teardown NEVER teleports citizens home or clears the crowd instantaneously. Each attendee/group receives a deterministic staggered departure delay across `dispersalProfile.windowSimSec`, entering Phase 8D's budgeted A* route queue and Phase 8E's bounded `TrafficDemandCoordinator` exit pool.

---

## 9. Weather, Time & Urban Demand Interactions

- **Fair weather (`rain === 0`, clear/partly cloudy):** Raises outdoor park and event attraction (`1.3×–1.45×`), boosting spontaneous meetups, picnics, and full attendance at markets/concerts.
- **Rain & poor visibility:** Progressively reduces outdoor attendance (`rainDemand`), shifts discretionary citizens toward indoor cafés/shops/home, increases bus/car mode share for active high-priority events, and triggers weather cancellation/early teardown past template thresholds.
- **Evening & nighttime lighting:** Evening events (`defaultEndH ≥ 19`) require `lighting` capability on their venue (street-lamp perimeter + event `lightpole` props) and align naturally with `Environment.state.lights` and Phase 7B street/event illumination (without altering Phase 7B shaders).
- **Warm/strenuous daytime damping (extensible hook):** The weather suitability model reserves an optional thermal/daytime-intensity factor so strenuous `sports_fitness` events favor morning/late-afternoon windows and can respond cleanly if seasonal temperature is introduced post-Phase 8.
- **Attendance determination (9 factors):** Each citizen's decision to attend combines: (1) `archetype` interest weight, (2) schedule availability & non-mandatory window, (3) optional personal interest/favorite affinity (extensible in later phases), (4) travel distance & mode accessibility (walk/bus/car/taxi), (5) weather suitability & citizen `weatherTolerance`, (6) event `baseAttraction`/popularity, (7) remaining venue capacity, (8) competing active events/destinations, and (9) time of day & `dayKind` (weekday/weekend/holiday).
- **Emergent urban waves:** Evening concerts produce concentrated pre-show arrival waves and post-show curb/bus dispersal; weekend markets drive sustained pedestrian browsing plus elevated local curb parking turnover; large holiday festivals draw cross-neighborhood bus and car traffic toward the central park.

---

## 10. Dependencies on Phases 8B–8E

| Phase | Prerequisite Capability Supplied to Park Events (8F) |
| --- | --- |
| **8B: Building Functionality & Destinations** | Typed `ParkVenueProfile` capability metadata (facilities, usable dry area, seating/gathering capacities, lighting/parking access), `civic-plaza` walkways/benches/spots in `PedNetwork`, and `DestinationIndex` spatial/tag buckets. *(No event scheduler in 8B.)* |
| **8C: Citizens, Archetypes & Daily Routines** | `CitizenRecord` archetypes, weekday/weekend/holiday availability windows, household/companion social links, archetype-to-event-category compatibility weights, and routine park visits / informal meetups. *(No mass-event system in 8C.)* |
| **8D: Pedestrian Intelligence & Behavior LOD** | Group arrivals/departures, event-area crowd navigation, bounded stall/facility queues, audience/spectator positioning, crowd-aware `edgeCrowd` A* routing, dense `activeOutdoorIds` iteration, budgeted A* `RouteQueue`, and Behavior LOD 0–3 for large gatherings. |
| **8E: Urban Economy & Traffic Demand** | `TrafficDemandCoordinator` + `TrafficDemandGate` supporting block-targeted park/event parking (`targetBlockId`), car/taxi drop-off & pickup (`dropOffOnly`), setup/food delivery trucks, and bounded post-event traffic dispersal on the single `TrafficSystem`. |

---

## 11. Metrics, Testing Requirements & Performance Budgets

### Planned Phase 8F Event Metrics (`EventMetricsSnapshot`)
1. Event attendance time series (over setup, active, and dispersal windows)
2. Expected vs. actual attendance ratio
3. Venue utilization (`peakAttendance / physicalCapacity`)
4. Attendance breakdown by `CitizenArchetype`
5. Event cancellation rate (segmented by reason: weather, venue, competition, low interest)
6. Venue rejection and fallback relocation counts
7. Average citizen arrival time and post-event departure/dispersal duration
8. Event-related pedestrian trip demand
9. Event-related vehicle trip, drop-off, and curb parking demand
10. Group participation statistics (household & companion group share vs. solo)
11. Event duration and lifecycle completion rate
12. Baseline non-event park occupancy vs. active-event park occupancy delta

### Planned Deterministic Test Matrix (14 Test Cases)
1. **Venue capability matching:** Small neighborhood park rejects a large rock concert while accepting a yoga/picnic meetup; central park accepts the concert.
2. **Event capacity enforcement:** `attendees + pendingArrivals` never exceeds `min(def.maxAttendance, venue.physicalCapacity)`.
3. **Deterministic event scheduling:** Identical seed + calendar produces bit-identical `ScheduledEvent` lists across runs and survives `setHour()`/`setAbsHour()` jumps.
4. **Recurring event behavior:** Weekly markets and Sunday morning exercise recur accurately on their configured `dayOfWeek` across multi-week runs.
5. **Spontaneous activity generation:** Small fair-weather meetups emerge within bounds and yield cleanly to scheduled events.
6. **Citizen attraction and rejection:** Eligible archetypes attend when available; busy/working citizens and incompatible archetypes decline; full venues redirect excess demand.
7. **Weather cancellation and relocation:** Rain > `maxSetupRain` cancels before setup; rain > `maxActiveRain` ends early or relocates via fallback.
8. **Multiple competing events:** Higher-priority special event wins preferred venue; lower-priority event relocates to secondary venue or cancels cleanly without overlap.
9. **Venue reservation and release:** Reservations block conflicting bookings during `setup..teardown` and release cleanly on `ended`/`cancelled`.
10. **Event attendance and departure:** Citizens walk/ride to the venue, participate in typed zones, and transition out cleanly when satisfied or on teardown.
11. **Crowd dispersal without teleportation:** Every attendee exits via budgeted A* walking or transit/car routes with staggered delays (`0` teleport clearances).
12. **Cross-neighborhood attendance:** High-pull festivals/concerts draw citizens from distant blocks via bus, car, and taxi in addition to nearby walkers.
13. **Traffic demand integration:** Active large events elevate curb parking/drop-off demand near `event.block` via `TrafficDemandGate` with `trafficRescues ≤ 1`.
14. **Long-duration stability and occupancy conservation:** 24–72 hour multi-event soaks maintain exact occupancy conservation (`sum(indoor) + outdoors + riding === totalCitizens`), `0` NaN, and flat heap.

### Budget Compliance
All park and mass-gathering workloads MUST remain strictly within the existing Phase 8 performance budgets in `docs/phase-8-roadmap.md` Section 3 (e.g., 8×8 stress ~1,000 active: `≤ 1.45 ms` avg / `≤ 2.20 ms` p95; 14×14 event stress 1,000–2,000 active: `≤ 2.90 ms` avg / `≤ 4.20 ms` p95). Large events may NEVER bypass Behavior LOD, the budgeted A* `RouteQueue`, `TrafficDemandGate` rate limits, or city population caps.

---

## 12. Explicit Scope Boundaries & Unresolved Questions

### Out of Scope (Not Authorized by This Design)
- Creating a second pedestrian simulation, independent citizen population, or second traffic simulation.
- Implementing one bespoke simulation class per event catalogue entry.
- Unbounded crowd spawning or teleportation-based arrivals/departures.
- Full building interiors or interior room simulation.
- Detailed ticketing, dynamic pricing, wages, vendor accounting, or microeconomic simulation.
- New rendering effects, shaders, or modifications to frozen Phase 6 or Phase 7A–7D systems.

### Unresolved Planning Questions (For Approval Before 8B/8F)
1. **Default Cultural Calendar Pack:** Should Phase 8F ship with a neutral default event pack plus an optional selectable cultural pack (e.g., Ramadan night markets / Eid / Independence Day), or blend a curated global set by default?
2. **Visual Prop Reuse vs. Minimal Additions in 8F:** Existing `EventView.ts` already renders `stall`, `stage`, `speaker`, `lightpole`, `cone`, `barrier`, and `tape`. Should Phase 8F map all new event templates strictly onto these existing instanced prop kinds (e.g., reusing `stall` for food/exhibit booths and `stage` for cinema/theatre/ceremony focal points) so zero renderer churn is required in Phase 8? *(Recommended: Yes — keep rendering unchanged in Phase 8 and map templates onto existing `EventPropKind` primitives.)*
3. **School Grounds Weekend Reuse:** Should `block.kind === 'school'` sports fields be eligible as weekend/holiday community sports venues in 8B/8F, or restrict Phase 8 venues strictly to `park` and `civic-plaza` blocks initially?
