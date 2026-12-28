# Cityscape 3.0: World Model and Procedural Generation

**Status:** Proposed; the Phase 2 scope in §1.1 is agreed (2026-12-24) · **Packages:**
`packages/world` (model, indexes), `packages/worldgen` (pipeline, validators) · **Depends on:**
kernel, data.

The generator produces a **semantically meaningful, operational city**: terrain, networks,
parcels, zoning, facilities with functions and capacities, transit infrastructure and
timetables, and a synthesized population, all validated. Geometry for rendering is *derived* from
that semantic world by visual recipes; it never defines it.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| W-1 | Same seed + size preset + data packs → identical `WorldDefinition` (hash-verified). |
| W-2 | Terrain and geography: relief, water (river or coast), buildable slope limits. |
| W-3 | General road network (not a grid) with hierarchy, junctions, sidewalks, crossings, paths. |
| W-4 | Parcels and zoning; residential, commercial, mixed, office, industrial, civic, parks. |
| W-5 | Facilities with semantic identity (type, capabilities, capacities, entrances) independent of visuals. |
| W-6 | Transit infrastructure: bus routes/stops/depots, rail line(s)/stations/platforms/depot, timetables. |
| W-7 | Every generated city passes validation (navigable, serviced, operational) or the generator repairs/regenerates. |
| W-8 | Generation of the "medium" preset completes in ≤ 10 s on M1 Pro (in a worker, with progress). |

### 1.1 What Phase 2 builds

This document describes the full 3.0 generator. Phase 2 (`DEVELOPMENT_ROADMAP.md`) builds a small part
of it. A stage or requirement not listed here waits for the phase that needs it.

**Urban character comes first.** The user picks a named character and a seed, and the generator
produces a city that fits it. A character is a data-pack entry with a few parameters:

| Parameter | From step |
| --- | --- |
| Street pattern: grid, organic or curvilinear | 2.1 (curvilinear 2.2) |
| Typical block size | 2.1 |
| Street connectivity: how often streets carry on across a junction instead of ending there | 2.1 |
| Building density, land-use mix | 2.4 |

A parameter is added only together with the step that uses it.

| Step | Takes from §4 | Leaves out |
| --- | --- | --- |
| 2.1, 2.2 Streets | W4: one pattern for the whole city. One network, for people on foot, along the middle of the streets (ADR-038). It is no road model | W1 terrain (the land is flat); W2 centres and several districts; W3 rail and bridges; W5 lanes, signals and junction geometry |
| 2.3 Blocks and lots | W6 | |
| 2.4 Land use and buildings | W7 and W8 for the facility types that exist. W11: one bus route | Visual recipes; W9 parks and plazas; W11 rail, several routes, depots and parking |
| 2.5 Scale | W12 at 1k and 10k citizens | |

Every step also adds the W13 checks for what it builds.

**One package.** All of this lives in `worldgen`, as separate modules: the authored district, streets,
blocks and lots, and land use with building placement. There is no `citygen` package. People stay in
`citizens` (W12).

**One world representation.** The authored district and the generator both end in
`world.createWorld`, so both give a `WorldView`. Domains and rendering cannot tell how a city was made.
The authored district stays as a test world.

**The world model grows in Phase 2.** The Phase 1 `world` package had footpaths, facilities
and exactly one bus route. Phase 2 lays the network of the footpaths along the middle of the streets, makes the bus route
optional, because steps 2.1–2.3 have none, and adds lots with the number of their block. Existing
facility, building and transport concepts stay compatible wherever possible.

**The plan counts.** For Phase 2, `../implementation/phase-2/PHASE_2_PLAN.md` replaces what W-1, §2, §4 and §5
say about three size presets, repairs, regenerating with another seed, and which golden worlds there are:
it has two sizes of whole blocks, and a failed check is an error. Phase 4 only writes down which
streets there are, on the same network (ADR-040). Separate networks for roads and pavements (§3) come in Phase 6, from the same planned streets.

### 1.2 What Phase 2 built

- **Code:** `worldgen` has the board and its three patterns, the lots, the buildings, the lines of public transport, the checks and the measurements.
  `packs/cities` has the characters and sizes. The generator version is 7: since Phase 3, there are parks and swimming pools,
  since Phase 4, the world has its streets for cars, from crossing to crossing, since Phase 5 several lines (W11),
  and since Phase 7 car parks on some of the empty lots, one building for the fire engine and the police car, and no apartments beside a platform of the train.
- **Characters:** `grid-city`, `old-town`, `garden-suburb`. **Sizes:** `town` (700 m, 1,000 people) and `city` (2 km, 10,000).
- **Parameters of a character:** the pattern, the block size, how often a street ends at another one, and which share of the beds is in
  apartments and which share of the businesses is on the main street.
- **Checks (W13):** junctions, crossings, angles, dead ends and lots. A city that fails is an error and is not repaired.
- **Time:** streets and buildings of a city of 10,000 people take about 0.1 s in the cloud container.

`../implementation/PHASE_2_REPORT.md` has the evidence, the measurements of each city and the known limits.

---

## 2. Spatial conventions

- Units: metres. Coordinates: right-handed, **y up**, x east, z south (matches Three.js and V2),
  origin at the city centre. Ground height `y = h(x,z)` from the terrain.
- Size presets (developed area): small 1.5 × 1.5 km (~5k citizens), medium 2.5 × 2.5 km (~15k),
  large 4 × 4 km (~50k).
- Geometry types: `Vec2` (plan), `Polyline`, `Polygon` (simple, CCW, no holes for parcels;
  holes allowed for parks), stored in arenas of `Float64Array` coordinates.

---

## 3. The world model

```ts
interface WorldDefinition {                 // immutable after generation; shared read-only
  meta: { seed: string; preset: SizePreset; dataPacks: PackRef[]; generatorVersion: string; hash: u32 };
  terrain: Terrain;                         // heightfield + water polygons + land cover
  districts: District[];                    // character areas: CBD, residential-north, port…
  zones: Zone[];                            // analysis zones (skims, statistics), 200–500
  roads: RoadNetworkDef;                    // nodes, links, lanes, turn connectors, junction geometry
  peds: PedNetworkDef;                      // sidewalks, crossings, paths, plazas, entrances, accesses
  rail: RailNetworkDef;                     // tracks, switches, blocks, signals, platforms
  transit: TransitSupplyDef;                // stops, stop areas, routes, patterns, trips, blocks, depots
  parking: ParkingDef[];
  blocks: BlockDef[];                       // faces of the road graph
  parcels: ParcelDef[];                     // land-use units
  facilities: FacilityDef[];                // semantic buildings & sites (see ARCHITECTURE §6.5.1)
  sites: SiteDef[];                         // parks, plazas, sports fields, event grounds (non-building places)
  props: PropDef[];                         // street furniture with semantics where relevant (bench seats, bus shelters, lamps)
  vegetation: TreeDef[];
  indexes: WorldIndexes;                    // built after load, not serialized
}

interface ParcelDef {
  id: ParcelId; block: BlockId; polygon: PolygonRef; area: number;
  frontage: { link: LinkId; side: 0|1; length: number }[];   // street frontages
  zoning: ZoningClass;                     // R1, R2, R3, C1, C2, MX, O, I1, I2, CIV, PARK, TRANSPORT
  maxFloors: number; slope: number;
  facility?: FacilityId; site?: SiteId;
}

interface EntranceDef {
  kind: 'pedestrian'|'vehicle'|'service'|'emergency';
  pos: Vec2; pedNode?: PedNodeId; roadAccess?: { link: LinkId; offset: number };
}

interface VisualRecipeRef { recipe: RecipeId; params: ArenaRef<number>; seed: u32 } // presentation only
```

`WorldDefinition` contains no runtime state. Runtime overlays (closures, damage, occupancy) live in
domain stores.

### 3.1 Spatial indexes (`world/indexes`)

| Index | Structure | Used for |
| --- | --- | --- |
| Static polygons (parcels, facilities, sites) | Packed Hilbert R-tree (flatbush-style, typed arrays) | Picking, containment, hazard zones |
| Network elements (links, ped edges) | Packed R-tree over segment bounds | Nearest link/edge, attention region → links |
| Facilities by capability | Per-capability uniform grid (200 m cells) with CSR buckets (V2 `DestinationIndex` idea) | Candidate generation for decisions |
| Zones | Point-in-zone lookup grid (25 m) | Skims, statistics |
| Dynamic micro entities | Uniform grid hash (2 m), rebuilt per micro step into preallocated arrays | Avoidance, perception (owned by mobility) |

---

## 4. Generation pipeline

```mermaid
flowchart TB
  W1["W1 Terrain\nheightfield, water, land cover"] --> W2["W2 Macro plan\ncentres, districts, density field"]
  W2 --> W3["W3 Primary network\narterials & rail corridor"]
  W3 --> W4["W4 Secondary network\ncollectors & local streets per district"]
  W4 --> W5["W5 Network finishing\njunction geometry, lanes, signals,\nsidewalks, crossings"]
  W5 --> W6["W6 Blocks & parcels\nface extraction, subdivision"]
  W6 --> W7["W7 Zoning & programme\nland use + facility programme to targets"]
  W7 --> W8["W8 Facilities\nsemantic defs, capacities, entrances"]
  W8 --> W9["W9 Sites & public space\nparks, plazas, event grounds, props"]
  W9 --> W10["W10 Pedestrian network\npaths, plazas, entrances, accesses"]
  W10 --> W11["W11 Transit supply\nstations, stops, routes, timetables,\nblocks, depots; parking"]
  W11 --> W12["W12 Population synthesis\n(citizens package)"]
  W12 --> W13["W13 Validation & repair"]
  W13 -->|fail & repairable| R["Repair actions\n(local)"] --> W13
  W13 -->|fail & not repairable| X["Regenerate with\nsub-seed + 1 (max 3)"]
  W13 -->|pass| OUT["WorldDefinition + initial population\nhash, freeze"]
  W8 -. "visual recipes chosen\n(params only)" .-> VIS["Visual recipe params\n(presentation builds meshes)"]
```

Every stage:
- is a pure function `(inputs, data, rng: Rng.fork('wN/<label>')) → outputs`;
- validates its own postconditions (cheap) before handing on;
- reports progress (0–1) to the host;
- is individually testable with fixture inputs.

### W1 Terrain
fBm/ridged noise heightfield (4 m grid over the base area) with low amplitude in the developed
core (≤ 12 m relief) and more at edges; a river (spline carved with banks) or coastline (from a
signed distance band) chosen by seed; land cover (grass, woods, sand). Outputs slope map and
buildability mask (slope ≤ 12%, not water).

### W2 Macro plan
Place 1 CBD + 1–3 sub-centres (by preset) on buildable land, weighted toward the river/coast and
away from edges; a density field = sum of decaying kernels around centres; districts as a
Voronoi partition of seeded points, classified (CBD, mixed inner, residential, industrial near
water or edge, port/logistics) from density and adjacency rules in the data pack.

### W3 Primary network
- **Arterials:** connect centres with least-cost paths over terrain (slope and water costs, bridge
  cost) → smoothed polylines; add a ring or radial arterials by preset.
- **Rail corridor:** one line (medium) or two (large) through the CBD and sub-centres, grade
  separated (viaduct/cut as visual), with 4–8 station sites at centres and at spacing ≥ 800 m.
- **Bridges** where arterials cross water (max 3).

### W4 Secondary network
Each district gets a street pattern from its urban character. There is one generator: a pattern is a
rule for where streets go, and the steps after it are shared.

| Pattern | When |
| --- | --- |
| **Grid:** straight streets, aligned to the nearest arterial if there is one | Step 2.1 |
| **Organic:** irregular, like a historic centre | Step 2.1 |
| **Curvilinear:** long curved streets, like a planned suburb | Step 2.2 |
| **Radial and concentric**, **cul-de-sac and dendritic** | Later, when justified |
| **Hybrid:** districts with different patterns in one city | Later, when justified |

The Phase 2 plan chooses the algorithms.

Shared steps: clip to the district and terrain; snap and merge to arterials; remove dangling ends
shorter than 30 m; ensure 2-connectivity for emergency access (add connectors). Block size follows
the character and density, 60–140 m for a grid.

Constraint (ADR-019, risk R5): junctions with 3–4 legs, angles 60°–120°; near-collinear nodes merged.
Grid, organic and curvilinear streets keep to it. Radial centres (more legs) and cul-de-sacs (dead
ends) may not, so this constraint and the 2-connectivity rule are reviewed before those are added.

### W5 Network finishing
- Lane configuration per road class (arterial 2+2 with turn pockets; collector 1+1 with
  parking; local 1+1), one-way streets by rule in dense grids.
- Junction geometry: corner radii, stop lines, turn connectors (cubic Béziers as in V2),
  conflict sets computed from swept paths with clearance (V2 `CONFLICT_CLEARANCE` method).
- Control: signals on arterial–arterial and arterial–collector junctions; stop/yield signs
  elsewhere by priority; signal plans (cycle 60–100 s) from approach volumes estimated by an
  all-or-nothing assignment of expected demand from W7 programme.
- Sidewalks on both sides (width by class), zebra crossings at junction legs, mid-block crossings
  on long links (> 160 m).

### W6 Blocks and parcels
- Blocks = bounded faces of the planar road graph (doubly-connected edge list face walk), inset by
  sidewalk width.
- Parcels: oriented-bounding-box recursive split for regular blocks (target frontage/depth by
  zoning); perimeter strips (straight-skeleton-based) for large/irregular blocks so every parcel
  has street frontage; parks and civic blocks kept whole.

### W7 Zoning and programme
1. Zone each parcel from district rules, frontage road class, distance to station (transit-oriented
   density bonus), slope.
2. **Programme solver:** compute targets from the preset population (e.g. medium: 15k people →
   ~6.5k housing units, ~7k jobs, ~3k students, retail floor area per capita, restaurants per 1k,
   healthcare beds per 1k, schools by child count, police/fire coverage by response time).
   Assign facility types to parcels greedily by suitability score until targets are met, with
   constraints: schools within 800 m walk of 90% of homes with children (approximated by
   residential parcels), fire stations covering 95% of parcels within 6 min drive (free-flow),
   ≥ 1 hospital, venues near arterials and stations, industrial near rail/water edges.
3. The programme is data-driven (`data/programme/*.json`); adding a facility type = adding its
   suitability rule and targets.

*Not in 3.0 (ADR-043):* hospitals and healthcare beds, and police and fire stations placed by response time. 3.0 only needs a station for each kind of service vehicle.

### W8 Facilities
For each programmed parcel: `FacilityDef` with type, capabilities, `grossFloorArea` (from
footprint × floors; footprint from parcel × coverage ratio), derived capacities (data-pack
densities: m² per worker by type, m² per customer, seats per m², units by unit mix), entrances
(pedestrian on frontage with a clear straight path to the sidewalk, V2 rule; vehicle/service on
secondary frontage), and the **visual recipe** choice with parameters (floors, roof style,
facade style, palette index). V2 recipes are ported as recipe modules in presentation;
the generator only selects recipe ids and parameters.

### W9 Sites and public space
Parks (layouts from ported V2 park styles, but emitting walkable path polylines, seats, event
zones and capacities), plazas (civic, station forecourts) with walkable areas (fixing V2's
unreachable plaza benches), sports fields, playgrounds, street furniture with semantics
(bench seats, shelters, lamps, hydrants, bins), street trees respecting sight lines.

### W10 Pedestrian network
Sidewalk centre-line bands with width and lateral limits (narrowings at trees/shelters, V2
technique), crossings linked to the road lanes they cross and their signal groups, park paths,
plaza area graphs (visibility graph over plaza polygon), entrance edges, station access edges
(stairs/ramps to platforms), parking accesses.

### W11 Transit supply and parking

**Phase 5 builds something simpler (ADR-041):** every generated city has a bus along its main street. `packs/cities` lists further lines for a size, each with
the places that it passes, from 0 to 1 across the city. Each place becomes the nearest crossing. A bus takes the fastest way by car between them and stops at
crossings, about 400 m apart. A train goes straight from place to place and stops only there. A city of 2 km gets two more buses and a train, and a town nothing more. At least
95% of the beds are within 600 m of a stop. There are no depots, vehicle duties or generated timetables, and no parking.

- **Rail:** stations at W3 sites with 2 platforms each; service pattern (e.g. every 6 min peak,
  10 min off-peak, 05:30–00:30); depot at a line end on industrial land; train consists
  (capacity ~600); blocks (vehicle duties).
- **Bus routes:** generated by a coverage + demand heuristic: candidate corridors along arterials
  and collectors; greedy selection maximising residential population within 400 m of a stop and
  connecting to stations and centres; 4–12 routes by preset; stops every 300–450 m at
  junction-adjacent positions with shelters; headways from expected demand (5–15 min peak);
  depots (1–2) on industrial parcels; fleet size = ceil(cycle time / headway) + 10% spares.
- **Timetables** expanded into trips; blocks by chaining.
- **Parking supply:** on-street segments on collectors/locals (except near junctions and stops),
  lots and garages at commercial/office/venues by data-pack ratios.

### W12 Population synthesis
Specified in `CITIZEN_SYSTEM.md` §3. Owned by the citizens package; invoked here so a generated
world always comes with a consistent initial population.

---

## 5. Determinism and versioning of generation

- **A generated world is reproducible from three things:** the city configuration (character, size,
  data packs), the seed and the generator version. The same three always give the same world.
- Each stage uses `Rng.fork('w<N>/<label>')`. Stages iterate inputs in id order.
- The generator version is a whole number in `SimConfig` (`city.generator`), and not part of the world hash, which
  covers only the content of the world; any intentional change to outputs raises it and updates golden hashes.
  Golden worlds: 3 seeds × 3 presets, hashed in CI.
- Snapshots record the generation inputs, the generator version (both in the config) and the world hash; loading regenerates
  and verifies (`SIMULATION_DESIGN.md` §8). A build with another generator version refuses the save and
  names both versions. Recording the version explains the refusal; it does not bring the old generator
  back. Keeping old saves loadable needs the world stored in the save (`--embed-world`, same section).

---

## 6. Validation (W13)

| Check | Rule | Repair |
| --- | --- | --- |
| Road connectivity | Road graph strongly connected (every link reachable from every link) | Add connector or make one-way two-way |
| Emergency access | Every facility vehicle entrance within 6 min free-flow of a fire station | Place additional station (programme rerun locally). *Not in 3.0 (ADR-043)* |
| Pedestrian connectivity | Single connected component; every entrance reachable | Add path/crossing |
| Entrances | Every facility has ≥ 1 pedestrian entrance linked to the network; vehicle entrance if parking/freight needed | Move entrance along frontage |
| Transit coverage | ≥ 90% of residential units within 600 m walk of a stop; every station reachable by ≥ 1 bus route or ≤ 800 m walk from residential areas | Add stop / extend route |
| Timetable sanity | Every trip's run times feasible at free-flow +20%; blocks have layover ≥ 4 min; fleet ≤ depot capacity | Adjust headway/fleet |
| Capacity balance | Jobs/workers 0.9–1.2; school seats ≥ 1.05 × children; retail floor area per capita within data-pack band; hospital beds ≥ target (*not in 3.0, ADR-043*) | Re-programme parcels |
| Geometry | No overlapping facilities; no building on water or slope > limit; junction connectors free of self-intersection | Shrink/remove |
| Population | Every citizen has a home; every child a school seat; household account non-negative | Resynthesize |
| Determinism | Stage outputs hash identical on repeated generation in the same process | Fail build |

Validation results are part of the generation report (shown in the UI as "City report").

---

## 7. Interfaces

```ts
// worldgen public API
generateWorld(input: { seed: string; preset: SizePreset; packs: DataPacks }, onProgress?): GenerationResult;
interface GenerationResult {
  world: WorldDefinition;
  population: InitialPopulation;    // handed to citizens/economy init
  report: ValidationReport;         // checks, repairs, metrics (areas, counts, coverage)
}
// world public API
buildIndexes(world: WorldDefinition): WorldIndexes;
serializeWorld(world): Uint8Array; deserializeWorld(bytes): WorldDefinition;
```

The world definition is transferred to the main thread once (for building static meshes) and to
route workers once; it is immutable thereafter.

---

## 8. Extensibility

| Extension | How |
| --- | --- |
| New facility type | Data pack: type (capabilities, densities), programme rule, visual recipe id. |
| New urban character | Data pack: an entry with the parameters of §1.1. |
| New street pattern | One more rule in the `worldgen` street module (W4). No plug-in registry. |
| New transit mode (tram) | Network layer generator stage + mobility layer + leg executor. |
| Player edits (post-3.0) | Edits produce a new `WorldDefinition` version via the same validators; snapshots then embed the world. |
| Growth (post-3.0) | Redevelopment re-runs W7–W10 locally on selected parcels, guarded by validators. |

---

## 9. Acceptance criteria

These are for the full 3.0 generator. Phase 2 has its own, smaller list in `DEVELOPMENT_ROADMAP.md`.

| ID | Criterion |
| --- | --- |
| WG-1 | 100 random seeds × 3 presets: 100% pass validation (with repairs), ≤ 2% need regeneration. |
| WG-2 | Golden world hashes stable across runs and Node/Chrome. |
| WG-3 | Medium preset generates in ≤ 10 s, large in ≤ 25 s on M1 Pro (worker, including population). |
| WG-4 | Every facility has a semantic type, ≥ 1 capability, capacities > 0 where applicable, and ≥ 1 reachable pedestrian entrance. |
| WG-5 | A generated city supports a full simulated weekday with ≥ 97% of obligations met (CS-1) without manual tuning. |
| WG-6 | Junctions: 100% have valid connector geometry (no self-intersection, conflict sets computed). |
| WG-7 | Facility semantics are unchanged when visual recipes are swapped (test: replace recipe registry with box recipes → identical world hash). |
