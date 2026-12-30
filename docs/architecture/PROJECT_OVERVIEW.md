# Cityscape 3.0: Project Overview

**Status:** Approved for architecture review · **Owner:** Principal Architect · **Audience:** everyone
working on Cityscape 3.0, human or AI.
This is the definitive statement of what Cityscape 3.0 is, what it is not, and where it is going.
Where any other document disagrees with this one about *scope*, this one wins. Where it disagrees
about *design*, `ARCHITECTURE.md` wins.

---

## 1. Vision

Cityscape 3.0 is a **living, autonomous city**. A seed produces a city with streets,
rail lines, parcels and buildings that each have a purpose. The city is then populated by
households of citizens who have homes, jobs or schools, money, friends, needs and plans. They wake
up, travel, work, study, shop, eat out, meet friends, go to concerts and go home again. Buses and
trains run to timetables and fill up. Roads congest. A bus breaks down, a fire alarm
empties an office, a park has a concert, and the city reacts. Over weeks and months, businesses earn and spend,
households budget, and the city's activity shifts.

**The city must feel alive when the player does nothing.** Everything visible is the result of
simulated decisions, not of scripts written to look busy.

Three sentences define success:

1. *Citizens have lives:* every person on screen is a persistent individual who can be followed for
   a month, and whose day makes sense.
2. *Systems have consequences:* a jam delays a bus, its passengers come late to work, and a bus that
   breaks down leaves them looking for another way.
3. *It looks wonderful:* the visual quality of Version 2 (procedural buildings, detailed vehicles,
   lighting, weather, wet streets, cinematic optics) is the floor, not the ceiling.

## 2. What kind of product this is

| Question | Answer |
| --- | --- |
| Genre | Autonomous city *simulation* and observation ("ant farm" / diorama), not a city *builder*. |
| Player role (v3.0) | Observer and director: watch, follow citizens, inspect anything, control time, change weather, trigger or schedule events, regenerate cities. |
| Player role (later) | Light intervention: zoning changes, transit line editing, road closures, policy levers (fares, taxes). See section 7. |
| Platform | Desktop browsers (Chrome/Edge/Safari/Firefox current versions) on laptop-class hardware. Reference machine: Apple M1 Pro, 16 GB. Headless Node.js runner for tests, batch runs and research. |
| Session length | From a few minutes of watching to multi-month simulated runs, saved and resumed. |

## 3. Scope of Cityscape 3.0 (the first complete release)

### 3.1 In scope

**World**
- Generated road hierarchy (arterials,
  collectors, local streets) on a general planar graph, sidewalks, crossings, paths and plazas.
- Districts and zoning: residential (low/medium/high density), commercial, mixed-use, office,
  industrial, civic, parks.
- Parcels, semantic buildings with function, capacities and entrances, then visual buildings.
- Transit infrastructure: bus routes, stops, depots; at least one rail line with stations,
  platforms and a depot.
- Validation that every generated city is navigable and operational.

**Citizens**
- Households, demographics (age, life stage, education, occupation), home, job or school, income,
  car ownership, preferences, needs, daily agendas, social ties.
- Decisions: what to do, where, when, with whom and how to travel; replanning when things go wrong.

**Facilities**
- Homes, offices, factories and warehouses, shops, supermarkets, shopping centres, restaurants and
  cafés, schools, a university, hospital, clinics, police, fire stations, parks, stadium or arena,
  concert venue, transit stations, civic buildings. Hospital, clinics, stadium, arena and concert venue wait for
  events that need them, after 3.0 (ADR-043).
- Capacity, occupancy, opening hours, staffing, services and queues.

**Mobility**
- Walking, private cars with parking, buses, trains, and multimodal journeys
  (walk → bus → train → walk), timetables, waiting, crowding, capacity, congestion and
  disruption. No taxis, and no detours around closed streets or stops (ADR-043).

**Events**
- A small framework for city events, and a few of them: a bus breakdown, a park concert, a fire alarm, and as an
  option a small car bump. Each has a beginning and an end, and the city reacts to it. Nobody is hurt (ADR-043).
- A fire engine that comes to the alarm, and a police car if the car bump is built.
- More kinds of events come after 3.0 (`EVENT_SYSTEM.md` §8).

**Economy (foundations)**
- Jobs and wages, household income and spending, prices, business revenue and costs,
  transit fares, consumer demand, facility capacity. Stock and freight deliveries come after 3.0.

**Simulation management**
- Pause, resume, time acceleration, deterministic runs, save and load, snapshots, event log,
  headless execution, inspection and debugging tools.

**Presentation**
- Three.js renderer at Version 2 visual quality or better, decoupled from the simulation, with
  camera modes (orbit, follow a citizen or vehicle, cinematic), overlays and an inspector.

### 3.2 Out of scope for 3.0

- City building by the player (placing roads or zones). The architecture must not prevent it.
- Terrain with hills, a river or coast, and bridges (`DEVELOPMENT_ROADMAP.md`, "Not placed yet").
- Stock in shops, freight deliveries, production and a labour market (Phase 10+).
- Population growth and urban redevelopment (designed for, implemented after 3.0).
- Multiplayer, networking, mods distributed by third parties.
- Detailed indoor simulation (rooms, furniture). Indoors is abstracted to facility occupancy.
- Bicycles, trams, metros, ferries, air travel. The mobility model must be able to add them as
  new modes without redesign.
- Death, and everything that follows from it: family trees, inheritance, people who replace others (ADR-044).
- Injuries and illness. If they come after 3.0, everybody recovers (ADR-044).
- Medical emergencies, crime, closed streets, outages, strikes and other events of `EVENT_SYSTEM.md` §8.
- Audio (planned later; the event log is designed so audio can subscribe to it).

## 4. Simulation features in detail

### 4.1 A citizen's life

A citizen record persists for the whole run. Example, Monday:

```
06:40  wakes (agenda built overnight: work 08:30–17:00, gym after work, groceries)
07:52  leaves home → walks 350 m → waits 3 min at stop 14 → bus 4 (crowded, 38/60)
08:11  alights at Central Station → walks 120 m → train R1 northbound → 2 stops
08:26  alights → walks 400 m → arrives work (office, Harbor Tower) 4 min early
12:30  lunch: picks a noodle bar 200 m away (hungry, likes Asian food, cheap, open)
17:05  leaves work; bus 4 is delayed by an accident; journey planner offers walk+train
17:40  gym; 18:50 supermarket (household groceries low); 19:30 home
23:10  sleeps. Wages for this week are paid on Friday; groceries cost $34.20 today.
```

At no point does the citizen stop participating in the city: when nobody is watching, the same
day happens at lower movement fidelity, with the same decisions, spending and occupancy.

### 4.2 Emergent behaviour we expect to see

- Morning and evening rush hours that come from schedules, not from demand curves.
- Bus bunching after a delay; crowded platforms after a cancelled train.
- Queues outside a popular café at lunch; empty shops on a rainy Sunday.
- A line of cars behind a small car bump, and buses that are late because of it (if the car bump is built).
- A crowd that walks home or to the next stop after a concert in the park.
- A fire alarm that empties an office, whose workers then go home or shopping.
- A household that cannot afford eating out switching to groceries.

### 4.3 Player-facing features (3.0)

| Feature | Description |
| --- | --- |
| Time control | Pause, 1×, 5×, 30×, 120×, 600× (see `SIMULATION_DESIGN.md` §2 for the honest-time model). |
| Follow | Follow any citizen or vehicle; see its agenda, journey, money and relationships. |
| Inspect | Click any building, stop, vehicle, road or event; see live state and history. |
| Overlays | Traffic flow and speed, transit load, occupancy, land use, incidents, economy heatmaps. |
| Directing | Change weather, start an event (concert, fire alarm, bus breakdown). |
| Cities | Generate from a seed and size preset; save, load and share seeds. |
| Cinematics | Camera optics (DoF, tilt-shift), time-lapse, follow-cam, photo mode. |

## 5. Quality bar

| Area | Bar |
| --- | --- |
| Visual | Equal to or better than V2 screenshots in `assets/v2-reference/screenshots/`. |
| Behaviour | A followed citizen's day passes a plausibility checklist (`CITIZEN_SYSTEM.md` §14). |
| Stability | 90 simulated days without invariant violations or unbounded memory growth. |
| Determinism | Same seed + config + command log → bit-identical state hash on V8 (Chrome, Node). |
| Performance | Targets in `PERFORMANCE_STRATEGY.md` §10.2: 10,000 citizens at launch, 50,000 long-term, on M1 Pro, each validated by a staged benchmark gate (§12 there). |

## 6. Guiding principles (summary)

Simulation first; rendering never owns truth; explicit ownership of state; deterministic and
headless; data-driven; multimodal mobility as a foundation; fidelity scales without citizens ever
leaving the economy; modular monolith with enforced boundaries; every subsystem testable alone.
The full principles and how each is enforced are in `ARCHITECTURE.md` §2.

## 7. Long-term direction (post-3.0)

| Horizon | Direction |
| --- | --- |
| 3.1 | Bicycles and micromobility; trams; richer social life (dating, family events). |
| 3.2 | Population dynamics: births, ageing, migration, household formation. Deaths only after a new decision of the owner (ADR-044). |
| 3.3 | Urban development: vacancy-driven redevelopment, new buildings on parcels, densification. |
| 3.4 | Player intervention: zoning, transit editing, road building, policy levers, budgets. |
| 4.x | Larger regions (several cities), multi-threaded simulation partitions, WebGPU-first rendering. |

The architecture decisions that keep these doors open are flagged in `ARCHITECTURAL_DECISIONS.md`
under "Keeps open".

## 8. Glossary

| Term | Meaning |
| --- | --- |
| **Domain** | A bounded area of the simulation that owns its state (e.g., Mobility, Citizens). |
| **Owner** | The only domain allowed to write a piece of state. |
| **Facility** | The simulation identity of a building or site (independent of its visuals). |
| **Capability** | A function a facility offers (Residence, Workplace, Retail, Venue …). |
| **Agenda** | A citizen's planned activities for a day. |
| **Activity** | Something a citizen does at a place for a time (work, shop, sleep). |
| **Journey** | Travel from one activity location to the next, made of legs. |
| **Leg** | One mode segment of a journey (walk, wait, ride, drive). |
| **City event** | A thing that happens in the city with a beginning and an end (concert, fire alarm, bus breakdown). |
| **Message** | A notification between domains inside the simulation (not a city event). |
| **Imposition** | An effect of a city event that another domain reads (a building is closed, a street is slower …). |
| **Fidelity tier** | How detailed a citizen, vehicle or area is simulated right now. |
| **Attention region** | The area simulated at highest fidelity, usually around the camera. |
| **Tick** | One fixed micro step (100 ms of game time). |
| **DES** | Discrete-event scheduling: processing timestamped events in time order. |
| **Skim** | A zone-to-zone travel-time matrix used for fast destination choice. |
