# Cityscape 3.0: Rendering Architecture

**Status:** Proposed · **Packages:** `packages/presentation`, `packages/ui`, `packages/protocol`
(frame schemas) · **Depends on:** `world` (immutable definition), `protocol`. **Never** on any
simulation domain package.

The renderer consumes simulation state and presents it. It owns no simulation truth: nothing it
computes can influence a simulation decision. **Since ADR-042, Version 1 is the look to match,** and Version 2 lends faster methods.
Before, Version 2 was the visual reference
(`assets/v2-reference/screenshots/`); its rendering techniques are ported per
`../v2-audit/ASSET_AUDIT.md`.

**What is built** is simpler than this document, and is described in [PHASE_6_PLAN.md](../implementation/phase-6/PHASE_6_PLAN.md) §2 and in
`packages/presentation/README.md`. For the static city (§4), there is no worker, no recipe registry and no terrain: `layout` calculates from the answer to `city.map`
where everything stands, and `scene` makes the meshes. The limits of §10 are replaced by §7.1 of the plan (ADR-042). What the plan proposes in place of
frames, interpolation and synthesis (§3, §5) is not approved yet.

---

## 1. Requirements

| ID | Requirement |
| --- | --- |
| R-1 | Three.js renderer with V2-level or better visuals: procedural buildings, detailed vehicles, animated pedestrians, lighting and shadows, weather, wet surfaces and reflections, cinematic optics. |
| R-2 | Smooth display at display refresh independent of the simulation's step rate and speed. |
| R-3 | No access to simulation internals; inputs are static world data, frames, event-log records and query results only. |
| R-4 | Interest management: only what the camera needs is sent. |
| R-5 | Works at every speed preset, including speeds where nothing is micro-simulated. |
| R-6 | Quality presets with measured budgets on the reference machine. |

---

## 2. Pipeline overview

```mermaid
flowchart LR
  subgraph Inputs
    WD["WorldDefinition\n(once per city)"]
    FR["Frames\n(10 Hz-ish, typed arrays)"]
    EL["Event-log records\n(subscribed kinds)"]
  end
  subgraph presentation
    SB["StaticSceneBuilder\nrecipes → chunked meshes,\ninstanced props, terrain, networks"]
    FB["FrameBuffer\n(2–3 latest frames)"]
    IN["Interpolator\nrenderTime = latest − 100 ms game time"]
    VD["VisualDynamics\nvehicle suspension, steering, wheel spin;\npedestrian gait; door/boarding choreography"]
    SY["Synthesizer\nmeso layers → plausible\nvehicles/people (visual only)"]
    VW["Views\nTraffic, Transit, Rail, People,\nEvents, Facilities (windows, fire), Weather"]
    LT["Lighting & Atmosphere\nday/night, sky, PMREM, shadows,\ndynamic light pool"]
    PP["Post\nbloom, DoF/tilt-shift, grade,\nAO (Ultra)"]
    CAM["CameraController\n+ attention region"]
  end
  WD --> SB --> VW
  FR --> FB --> IN --> VD --> VW
  FR --> SY --> VW
  EL --> VW
  VW --> LT --> PP --> OUT["Canvas"]
  CAM -->|"setAttention command"| SIM(("sim worker"))
  CAM --> VW
```

---

## 3. Synchronization with the simulation

### 3.1 Frames

A frame is a set of typed arrays with a header, defined in `protocol` (versioned schema).

```ts
interface FrameHeader { schema: u16; seq: u32; now: SimTime; speed: f32; attentionVersion: u32; }

// Micro entities in the attention region. Fixed-stride records in one ArrayBuffer per section.
// Pedestrians (stride 24 B): id u32 | x f32 | z f32 | heading u16 | animState u8 | animPhase u8 |
//                             look u32 (body, clothes, hair seeds) | flags u16 (umbrella, carry, child, followed)
// Vehicles   (stride 32 B): id u32 | class u8 | flags u8 (brake, indicators, hazard, siren, lights) |
//                             link/lane u32 | s f32 (distance along lane) | x f32 | z f32 | yaw u16 | speed f16 | look u32
// Transit    (stride 40 B): vehicle fields + route u16 + load u8 (0–255 of capacity) + doorsOpen u8
// Trains     (stride 48 B): id, consist len, head x/z/yaw, track id, s, speed, load, doors
// Event props: id, template, x, z, rot, state (stage lit, stalls open, cordon, flames intensity)
// Facility deltas: id, lights level (occupancy-driven), damage/fire state, open/closed
// Aggregate layers (meso): per visible link: density u8, mean speed u8, queue length u8;
//                          per visible stop/platform: waiting u16; per visible ped edge: density u8
```

- Published by the host after an `advanceTo` slice when a frame is due (≤ 30 per wall second, and
  at most one per 100 ms of game time at low speeds). Publishing never creates simulation instants.
  Between micro steps, meso positions are derived on demand at the frame's `now`.
- Transferred, not copied (`postMessage(frame, [buffers])`); the client returns spent buffers to a
  pool (no per-frame allocation on either side).
- Typical size at 5×: 3,000 pedestrians × 24 B + 1,500 vehicles × 32 B + layers ≈ 140 KB/frame
  → ≤ 1.4 MB/s. Trivial for postMessage transfer.

### 3.2 Interpolation

- `renderTime = latestFrame.now − 100 ms` of game time (a one-step presentation delay, ~20 ms
  wall at 5×), so there are always two frames bracketing the render time.
- Entities are matched by id; positions/yaw interpolated linearly (vehicles interpolate along lane
  distance `s` where both frames share the lane, which keeps cars on curves); new entities fade in,
  removed ones fade out over 150 ms wall.
- When paused, the last frame is shown with no interpolation; the camera remains live.

### 3.3 What the renderer never does

- Decide anything a citizen, vehicle or facility does.
- Feed values back into the simulation (the only messages it sends are commands: attention,
  follow, director actions).
- Keep state the simulation needs to be correct. Visual state (suspension, gait phase) is
  disposable: if the renderer is restarted, the simulation is unaffected.

---

## 4. Static scene

Built once per city on the main thread (or in an `OffscreenCanvas`-free worker that produces
geometry buffers, then transferred), from `WorldDefinition`:

| Element | Technique (ported from V2 unless noted) |
| --- | --- |
| Terrain | Heightfield mesh per 256 m tile with skirts; splat by land cover; water plane with reflections (new). |
| Roads, sidewalks, markings | Generated meshes from link and junction geometry (new: general graph) per chunk; markings as decals-in-mesh. |
| Buildings | Visual recipes (ported V2 recipes generalised to arbitrary parcel frames) → `Primitive`s → merged per 2×2-block-equivalent chunk (~150 m), one shared building material with per-vertex channels and the procedural facade shader. |
| Props, trees | `InstancedMesh` per kind, per chunk for culling. |
| Rail | Track, viaducts/cuts, platforms, catenary (instanced). |
| Transit furniture | Shelters, signs, station canopies (instanced). |

Recipes are registered in `presentation/recipes` keyed by `RecipeId` (from facility
`VisualRecipeRef`). The semantic world never depends on them (WG-7).

**Dynamic facility state** (from frames): window lighting by actual occupancy (replaces V2's
global `uLit` curve; per-building occupancy level in a data texture indexed by facility id),
fire/smoke effects, closed shutters, damage blackening.

---

## 5. Presentation at low fidelity: synthesis

When an area is meso (outside the attention region, or everywhere at ≥ 120×), there are no
individual micro entities to draw, but the city must still look alive. The **Synthesizer**
renders plausible traffic and crowds from aggregate layers:

- For each visible link: number of cars ≈ density × length, placed deterministically
  (hash of link id + frame time bucket) with spacing respecting the queue length; moving at the
  link's mean speed along lanes.
- For each visible pedestrian edge: walkers ≈ density × length × width; at stops: waiting count.
- Transit vehicles and trains are always real entities (few, cheap), sent in every frame for the
  visible area at every fidelity.

Synthesized objects are visual only. When an area switches to micro, real entities fade in and
synthesized ones fade out (150–300 ms). This is presentation; the simulation's conservation
invariants are unaffected.

---

## 6. Animation and visual dynamics

| Subject | Source data | Presentation computes |
| --- | --- | --- |
| Pedestrians | position, heading, animState (walk, run, wait, sit, talk, board, carry, umbrella), phase | Vertex-shader gait and poses (V2 technique), arm swing, umbrella, child scale, crowd variety from `look` seed; more body variants than V2 (5–8 silhouettes). |
| Vehicles | lane, s, x/z/yaw, speed, flags | **VisualDynamics** (moved from V2's `VehicleDynamics`): Ackermann steering angles, wheel spin by distance, body roll/pitch/heave from derived accelerations, non-holonomic rear-axle tracking, brake/indicator/hazard/siren lights. Double-buffered per entity, reset on fade-in. |
| Buses, trains | as vehicles + doors, load | Door open/close animation, interior lighting, visible passengers silhouettes by load (instanced, cheap). |
| Boarding | micro: pedestrians walk to door (sim) | Door timing visual. Meso: crowd count decrements at the stop. |
| Event props | prop state | Stage lights, stall awnings, flames/smoke particles, cordon tape. |

---

## 7. Lighting, atmosphere, weather, optics

Ported from V2 Phases 7A–7D with these changes:

- **Inputs** are environment values in frames (time of day, sun elevation, weather state,
  wetness, puddles, visibility) instead of reading `Simulation.environment`.
- **Day/night**: the 9-phase lighting model (`DayNight`) driven by `renderTime`.
- **Shadows**: texel-snapped, fitted cascades (new: 2 cascades on High/Ultra for larger cities),
  16-tap PCF with metric blur.
- **Dynamic light pool**: vehicle/emergency lights, street lamps (V2 pooled approach) with a fixed
  budget per preset.
- **Wet surfaces**: wet asphalt, drainage-guided puddles, ripples, bounded planar reflections (V2).
- **Post**: HDR → GTAO (Ultra) → bloom → unified DoF/tilt-shift pass → grade → ACES output.
- **Weather effects**: rain streak volume around camera, wet-road glints, fog by visibility; new:
  snow (shader variant) designed but optional.

---

## 8. Asset management and pipeline

- **Procedural first.** Like V2, buildings, vehicles, people, textures and patterns are generated
  in code. This keeps the build small and visuals seed-driven.
- **Authored assets (optional, from Phase 5):** hero props or landmark buildings may be authored
  in Blender, exported as **glTF 2.0** with **KTX2 (Basis Universal)** textures and **Meshopt**
  compression via a `tools/assets` build step (gltf-transform). Sources (`.blend`, texture
  sources) live in `assets/source/` tracked by **Git LFS**; built outputs in `assets/build/` are
  generated, not committed.
- **Asset registry:** every recipe and asset has an id, version and a content hash; worlds reference
  ids only.
- **Loading:** static scene built progressively by chunk with a progress bar; GPU resources
  disposed per chunk on regeneration (V2 `dispose` discipline).
- **Shaders:** GLSL modules ported from `assets/v2-reference/shaders/` into
  `presentation/shaders`, imported as strings at build time; uniform contracts documented per
  material.

---

## 9. Camera and attention

- Camera modes: orbit/pan/zoom-to-cursor (V2 controller), follow citizen/vehicle (spring arm,
  auto-switch to transit interior view optional), cinematic paths (spline + optics presets),
  photo mode (pause + optics).
- **Attention region** = camera ground footprint (frustum ∩ ground, expanded 20%) clipped by a
  detail-distance threshold (close views → micro; wide views → meso-only). Sent as a command when
  it changes by > 10% or the camera settles; debounced to ≤ 2 Hz. In follow mode, the followed
  entity's surroundings (radius 150 m) are always included.

---

## 10. Quality presets and budgets (reference: M1 Pro, 1600×1000 CSS px, DPR 2)

**Replaced by §5.5 (the four levels) and §7.1 (the limits) of the [Phase 6 plan](../implementation/phase-6/PHASE_6_PLAN.md), ADR-042.** The table below is the older idea.

| Preset | Render scale | Shadows | Reflections | Post | Lights | Target |
| --- | --- | --- | --- | --- | --- | --- |
| Low | 0.6 | 1×2048 | — | — | 16 | 60 fps p95 |
| Medium | 0.75 | 2×2048 | planar ½ res | bloom, grade, tilt-shift | 32 | 60 fps p95 |
| High | 0.9 | 2×4096 | planar ½ res + puddles | + DoF, CA | 48 | 60 fps p95 |
| Ultra | 1.0 | 2×4096 | full | + GTAO | 64 | 45 fps p95 |

Adaptive render scale (V2) adjusts within a preset when frames exceed 17 ms. Main-thread CPU budget
per frame (High): ≤ 8 ms (interpolation + dynamics ≤ 2 ms, scene update ≤ 3 ms, draw submission ≤
3 ms). Draw calls ≤ 400 at High.

---

## 11. UI (`packages/ui`)

DOM-based (as V2): HUD (time, speed, achieved speed, weather), controls, inspector panels
(citizen, facility, vehicle, stop, link, event), timeline of city events, overlays toggles
(traffic speed, transit load, occupancy, land use, incidents, money), city report. UI state is local;
all data comes from frames, event-log records and inspection queries.

---

## 12. WebGL2 now, WebGPU later (ADR-021)

The renderer targets Three.js `WebGLRenderer` (WebGL2) first because the V2 shader stack is GLSL
and proven. The presentation package isolates materials behind a `MaterialFactory` so a later move
to Three.js `WebGPURenderer` (TSL node materials) can be done per material. Evaluation gate in
Phase 5: if WebGPU is available on all target browsers and gives ≥ 20% frame-time reduction on the
reference scene, migrate in a later phase. Compute-based crowd skinning and GPU culling are the
main expected wins.

---

## 13. Acceptance criteria

| ID | Criterion |
| --- | --- |
| RA-1 | *With Version 1 in place of Version 2 (ADR-042).* Side-by-side comparison with each V2 reference screenshot category (day, night, rain, heavy rain, fog, sunset, traffic, pedestrians, events) judged equal or better by the owner. |
| RA-2 | *Replaced by §7 of the Phase 6 plan (ADR-042).* High preset: p95 frame ≤ 16.7 ms on M1 Pro at 1600×1000 with 3,000 micro pedestrians and 1,500 micro vehicles visible-region load (bench scene). |
| RA-3 | No simulation package is imported by presentation or ui (dependency-cruiser). |
| RA-4 | Killing and recreating the renderer mid-run does not change the simulation state hash. |
| RA-5 | No per-frame heap growth in steady state (≤ 1 MB/min over 10 min soak). |
| RA-6 | At 600× with all-meso simulation, every visible arterial shows synthesized traffic consistent with link density (±20% count). |
| RA-7 | Static scene for the large preset builds in ≤ 8 s with ≤ 800 MB GPU memory at High. |
