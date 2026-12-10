# Miniature City 2.0: Phase 6 vehicle architecture

**Vehicle geometry, mechanical realism and rendering architecture: audit and implementation plan.**

Baseline: v0.5.2. Date: 2026-12-06. Target machine: MacBook Pro, M1 Pro, 16 GB.

This began as an inspection-only report (sections 1–10, written against unchanged v0.5.2 code). **Phases 6A, 6B and 6C have since been implemented**: their results, measurements and deviations from this design are in **§11 (6A)**, **§12 (6B)** and **§13 (6C)**. Nothing in sections 1–10 was rewritten except the status lines in §10.

**How the figures were obtained.** Every claim below was checked against the source. Figures marked *measured* come from three throwaway scripts run outside the repository against the unchanged v0.5.2 code:
- a geometry census of every vehicle model;
- 3 game hours of driving in `miniature` 8×8 and `zz-top` 10×10 at 100 % population, Friday 07:30, recording pose, implied steering, lateral acceleration and sideways slip every tick;
- a per-frame matrix-writing microbenchmark.

---

## Summary

- **Vehicles are boxes, including the wheels.**
  - Every vehicle is one non-indexed `BufferGeometry` of axis-aligned boxes, five faces each with no bottom. That is 160–210 triangles a vehicle.
  - Each wheel is one 10-triangle box, square in side view, baked into the body geometry.
  - There are no tyres, rims, hubs or axles, and nothing can steer or spin.
  - Where the body box meets the wheel box there is no wheel arch: the body hides the top half of every wheel.
- **Motion is kinematic, not physical.**
  - Speed comes from the Intelligent Driver Model (IDM) along a 1-D position `s` on lane and turn edges.
  - The body is placed on the chord between the front-bumper point and the rear-bumper point on the path polyline.
  - Nothing represents steering, wheels, mass, tyre forces or suspension.
- **Turn paths are very tight.** Turns are 10-segment quadratic Béziers whose radius falls to **2.3 m** (right) and **4.8 m** (left) mid-turn.
  - *Measured:* the steering a car would need to follow its body's yaw is above 38° in 0.8–5 % of turning samples.
  - It reaches 42–48° at worst, and trucks have the highest share.
  - So exact Ackermann steering cannot match every frame: it needs a clamp.
- **Bodies slide sideways.**
  - *Measured:* the body centre's sideways velocity, relative to its heading, is 0.55–1.05 m/s at p95 and up to 2.3 m/s.
  - Causes: pulling in and out, yielding to sirens, and bus-stop approaches all shift the lane offset with no yaw. The bumper chord also slides at turn entry and exit.
  - Once tyres are visible and rolling, this reads as skidding.
- **Recommended architecture.**
  - A **pure-TypeScript `VehicleDynamics` module** in the simulation layer, with no Three.js. It holds structure-of-arrays state: steering per front wheel, wheel spin, yaw rate, lateral and longitudinal acceleration, and a damped roll/pitch/heave model. It is derived from the existing pose each tick and **never feeds back into traffic**, so traffic behaviour stays exactly as in v0.5.2.
  - A **renderer that draws bodies and wheels as separate instanced meshes**: one shared tyre-and-rim geometry per wheel style, with per-wheel instance matrices written on the CPU without allocation.
  - **Measured cost** of writing about 2,940 wheel and 700 body matrices: **0.12 ms per frame**. Added draw calls: **+2, plus 2 in the shadow pass**.
- **Phased plan (6A–6E).** Phases 6A–6C change visuals only. Phase 6D is the one, guarded, pose change: lateral moves get yaw. Phase 6E holds the optional extras.

---

## 1. Existing vehicle architecture

### 1.1 Files

| File | Lines | Role |
|---|---|---|
| `src/simulation/traffic/Vehicle.ts` | 219 | `VehicleKind`, `SPECS` (length, width, IDM parameters), the `Vehicle` record, `idmAccel()` |
| `src/simulation/traffic/TrafficNetwork.ts` | 394 | Lane and turn edges as polylines, `pointAt()`, parking and bus slots |
| `src/simulation/traffic/TrafficSystem.ts` | 1495 | Fleet, trips, signals, reservations, yielding, IDM integration, `updatePose()` |
| `src/simulation/traffic/Signals.ts`, `Routing.ts` | 84, 140 | Signal phases; route choice |
| `src/renderer/VehicleModels.ts` | 288 | Box-list vehicle models (`boxesGeometry`, `sedan`, `hatchback`, `suv`, `pickup`, `vehicleGeometry`), plus signals, shelters and stop signs |
| `src/renderer/TrafficView.ts` | 374 | One `InstancedMesh` per (kind, variant); interpolated pose; light state; contact shadows; headlight pools; signals |
| `src/renderer/WeatherView.ts` | – | Reads the vehicle pose for spray and wet-road light streaks |
| `src/simulation/pedestrians/PedestrianSystem.ts` | – | `vehicleDoor()` uses `v.x + v.hx · along` to put people beside parked vehicles |

Nothing in `src/simulation/` or `src/world/` imports Three.js. The only non-renderer file that does is `src/core/Application.ts`. The simulation-and-rendering separation the brief asks for is already in place and must be kept.

### 1.2 How bodies are built

- **Primitive.** `boxesGeometry(list)` turns a list of axis-aligned boxes into a non-indexed geometry of 5 faces × 2 triangles per box (no bottom face).
  - The local frame is +x forward, +z right, y up, with the origin at the body centre on the road.
  - The attributes are `position`, `normal`, `color` (linear albedo), `aPaint` (1 where the instance colour applies) and `aEmit` (light kind 1–7).
- **Body styles** (`VehicleModels.ts`):

  | Kind / variant | Body boxes | Wheel boxes | Notes |
  |---|---|---|---|
  | car 0 sedan | lower body, glass, roof, grille | 4 | 8 light boxes |
  | car 1 hatchback | lower body, glass, roof, hatch | 4 | modelled 0.4 m shorter than the spec |
  | car 2 SUV | lower body, glass, roof, 2 rails, grille | 4 | |
  | car 3 pickup | lower body, cab, roof, bed walls ×3, bed floor | 4 | modelled 0.4 m longer than the spec |
  | taxi | sedan + roof sign | 4 | |
  | police | sedan + stripe + light bar | 4 | |
  | bus | box, window band, windscreen, roof, destination sign | 4 | |
  | truck | cab, 2 glass, box body, chassis rail | **6** (tandem rear) | |
  | ambulance | box, cab, glass, stripe, 2 light bars | 4 | |
  | fire | body, cab, glass, ladder, stripe, light bar | **6** (tandem rear) | |

- **Materials.** All vehicles share one `MeshStandardMaterial` (vertex colours, roughness 0.42, metalness 0.15). It is patched in `onBeforeCompile`: `iColor` (per-instance body colour) and `iState` (brake, siren, headlights on, indicator or hazard) drive the emissive light boxes in the fragment shader. Tyres therefore have the same roughness and metalness as the paint.

### 1.3 How wheels are generated

```ts
function wheels(xs: number[], halfW: number, r: number, w = 0.3): BoxSpec[]
// for each axle x and side s: { x: [x - r, x + r], y: [0, 2r], z: <0.3 m strip at the body side, 0.04 m proud>, c: TYRE }
```

- **Shape:** a box of 2r × 2r × 0.30–0.36 m. In side view it is a **square**, and there is no circular geometry anywhere.
- **Separate components:** none. There is no tyre, sidewall, rim, hub or axle; a wheel is one black box.
- **Position:** hard-coded per model as `±(length/2 − offset)` (for example `hl − 0.85` for the sedan), with the box flush against the body side, 0.04 m proud.
- **Articulation:** none. The wheels are vertices of the body geometry, so they move only with the body instance matrix. Front and rear wheels cannot steer or spin independently.
- **Visibility:** the body box starts at y = 0.30–0.45 m, so the top half of each wheel is buried in the body. There are no arches.

### 1.4 Dimensions and proportions (*measured* geometry census)

| Model | Rendered L × W × H (m) | Spec L × W | Wheelbase* | Track* | Wheel radius | Triangles (wheels) |
|---|---|---|---|---|---|---|
| sedan | 4.48 × 1.88 × 1.53 | 4.4 × 1.8 | 2.70 | 1.58 | 0.33 | 160 (40) |
| hatchback | 4.08 × 1.88 × 1.58 | 4.4 × 1.8 | 2.45 | 1.58 | 0.32 | 160 (40) |
| SUV | 4.69 × 1.98 × 1.90 | 4.4 × 1.8 | 2.90 | 1.68 | 0.40 | 180 (40) |
| pickup | 4.88 × 1.96 × 1.70 | 4.4 × 1.8 | 3.10 | 1.66 | 0.38 | 190 (40) |
| taxi | 4.68 × 1.88 × 1.78 | 4.6 × 1.8 | 2.90 | 1.58 | 0.33 | 170 (40) |
| police | 4.88 × 1.98 × 1.69 | 4.8 × 1.9 | 3.10 | 1.68 | 0.33 | 190 (40) |
| bus | 10.59 × 2.58 × 3.14 | 10.5 × 2.5 | 6.00 | 2.16 | 0.50 | 170 (40) |
| truck | 7.88 × 2.40 × 3.35 | 7.8 × 2.4 | 5.1 (front to tandem centre) | 2.02 | 0.46 | 190 (60) |
| ambulance | 6.28 × 2.28 × 2.91 | 6.2 × 2.2 | 4.10 | 1.90 | 0.40 | 200 (40) |
| fire | 9.08 × 2.58 × 3.01 | 9.0 × 2.5 | 5.8 (front to tandem centre) | 2.14 | 0.50 | 210 (60) |

\* Derived from the axle positions and wheel-box centres in `VehicleModels.ts`.

- **The overall sizes are realistic.** A sedan's 2.7 m wheelbase, 1.58 m track and 0.66 m tyre diameter match a typical European car. A 6 m bus wheelbase and 1 m tyre diameter are typical of a 10–12 m city bus.
- **What looks wrong is the detail, not the size:** square wheels, no arches, a slab-sided lower body, and a greenhouse that is a box of glass.
- **Rendered and simulated lengths differ for three variants.** The sim footprint is `spec.length` = 4.4 m for every car. The hatchback is drawn 0.32 m short, and the SUV and pickup are drawn 0.29 m and 0.48 m long. With the 2 m jam distance this is harmless, but the new geometry should come from one shared source of dimensions.

### 1.5 Instancing, sharing and disposal

- `TrafficView` builds one geometry and one `InstancedMesh` for each (kind, variant) that has at least one vehicle: up to 4 car variants plus 6 kinds, so **up to 10 vehicle draw calls**. Vehicles within a mesh share geometry.
- The per-instance attributes are `iColor` (static) and `iState` (dynamic, four floats). The instance matrices use `DynamicDrawUsage`, `frustumCulled = false`, and cast and receive shadows.
- **The fleet is fixed** when `TrafficSystem` is built (`spawnFleet()` is the only caller of `add()`). Density and population changes only change how many vehicles are active. Parked vehicles are still drawn. There are 234 vehicles on 8×8, 359 on 10×10 and 691 on 14×14.
- **Geometry is not shared across regenerations.** `Application` disposes of the `TrafficView` and builds a new one with each new `TrafficSystem`. `dispose()` frees the owned geometries and materials and calls `disposeInstances(group)` (the M2 fix), so the 0.5.2 robustness run shows no GL buffer growth.
- **Extras:**
  - one contact-shadow `InstancedMesh` (a soft quad per vehicle);
  - one headlight-pool `InstancedMesh`, at night only;
  - instanced signal poles and lamps, shelters and stop signs.
- **Share of the scene:** about 0.04 M (8×8) to 0.12 M (14×14) of the 1.4–3.5 M scene triangles (about 3 %), and about 12 of the 101–191 draw calls, plus the shadow pass.

### 1.6 The render update

`TrafficView.update(alpha, night)` runs every frame:
- **Pose.** It interpolates between the previous and current tick (`px, pz, phx, phz` → `x, z, hx, hz`), re-normalises the heading, and writes a yaw-only matrix with no roll or pitch, at y = 0.
- **Lights.** It writes `iState`: braking, siren, driving, blinker or hazard.
- **Extras.** It moves the contact shadows and headlight pools, and recolours the signal lamps.
- **Allocation.** There is none per vehicle, but the loops use `forEach` closures. The signal colour loop calls `setColorAt` per lamp.

---

## 2. Vehicle movement and steering

### 2.1 The simulation step

`TrafficSystem.step(dt)` runs at the fixed 30 Hz simulation rate. Vehicles move in simulation seconds (`dt = 1/30`); the 60× time scale applies to the clock, not to vehicle motion. In order:

1. `manageTrips` (every 0.5 s): start and end trips, plan routes (`Router`), reserve slots.
2. `updateSignals`: signal phases (`Signals.ts`).
3. `updateReservations`: grant turn edges through junctions. Conflicting turn edges are mutually exclusive; stop signs and gaps apply.
4. `updateYielding`: vehicles ahead of a siren pull over (`yieldT`, 0 → 1); the L1/L1b rules.
5. `computeAccelerations`: IDM for each driving vehicle, `idmAccel(spec, v, v0, gap, Δv, headway)`.
   - The gap is the bumper-to-bumper distance to the leader along the route, or to a stop line, red light, ungranted junction, works zone or destination.
   - `v0` is the minimum of the desired speed, the edge limit (the turn limit is `√(2.6 r)` clamped to 3.5–8 m/s) and the siren boost (×1.35).
   - The result is clamped to −9 … +a m/s².
6. `integrate`:
   - It copies the pose to `px…phz`.
   - It updates `v ← max(0, v + a·dt)` and `ds = ½(v + v′)·dt`, clamped to the gap minus 5 cm.
   - It advances `s` and crosses edges: a lane end needs a granted turn edge, otherwise the vehicle stops at the line.
   - It sets `braking`, the wait and stop timers, the lateral blend `lat` and arrival or bus-stop events.
   - It calls `updatePose(v)`.
7. `resortOvertakes`, `updateBlinkers`, `updateTails`, `updateDwelling`.

### 2.2 Paths

- **Lane edges** are straight polylines along one directed lane. There is one lane per direction (`lanesPerDirection = 1`) and **no lane changes**.
- **Turn edges** cross the junction box:
  - straight through: a 2-point line;
  - left or right turn: a quadratic Bézier sampled at 11 points (10 segments), with its control point at the corner where the two lane centre lines meet.
- **The geometry is very tight.** With 10 m roads, 3.5 m lanes and one lane per direction:
  - the Bézier legs are d = 5 − 1.75 = **3.25 m** for a right turn and 5 + 1.75 = **6.75 m** for a left turn;
  - the radius of curvature of a right-angled quadratic Bézier runs from 2d at its ends to d/√2 at its middle;
  - **so a right turn runs from 6.5 m down to 2.3 m, and a left turn from 13.5 m down to 4.8 m.**
  - A real car's minimum kerb-to-kerb turning radius is about 5–5.5 m, and a bus's about 10.5–12 m.
- **Positions** come from `pointAt(edge, s, out, lat)`. It walks the polyline linearly, interpolates within a segment, extrapolates past either end along the end tangent, and offsets `lat` metres to the right. The returned tangent is the direction of the current segment, so it is constant per segment.

### 2.3 Pose (`TrafficSystem.updatePose`)

```
latM  = v.lat · PARK_OFFSET                      // PARK_OFFSET = 2.3 m; lat ∈ [0, 1] blends lane centre → curb
F     = pointAt(edge, s, latM)                   // front bumper
R     = pointAt(edge′, s − spec.length, latM)    // rear bumper, walking back over prevEdge / prevEdge2
h     = normalise(F − R)                         // heading = bumper chord
x, z  = (F + R) / 2                              // body centre
```

**The mathematical model.** The body is a rigid segment whose two ends, the bumpers, both lie on the offset path, like a carriage on rails with two bogies. It is purely kinematic. There is no bicycle model, no turning radius, no steering angle, and no vehicle mass or tyre force: speed comes from IDM, and orientation comes only from the path geometry.

**What happens in a turn.** On an arc of radius R, the chord of length L sits a sagitta of R − √(R² − L²/4) inside the path. Its heading is the tangent at the arc point halfway between the two bumpers.
- For a sedan at the tightest point of a right turn (R = 2.3 m, L = 4.4 m) the sagitta is about 1.6 m, so the body centre cuts well inside the lane line.
- A bus (L = 10.5 m) is longer than the whole turn, so its rear point is still on the incoming straight lane while the front point is on the far side of the curve.

**Lateral moves.** Pulling out of a slot (`departLane`, over 7 m), approaching a destination slot (over 9 m), approaching a bus stop (`lat` up to 0.85 over 12 m) and yielding to sirens (`yieldT · 0.9`) all change `lat`. **The same `latM` is used for both bumpers, so the body translates sideways with no yaw.**

**Discontinuities.**
- `parkAt()` and bus spawns set the pose directly and snap the previous pose. *Measured:* no position jump at a park transition (`parkSnap` = 0 m in 272 events), because the approach blend already reaches the slot.
- *Measured:* 37 and 52 small out-of-step moves of at most 1.2 m in 3 h, from edge-end clamps and extrapolation.
- `rescue()` (watchdog) re-parks a vehicle, which is a true teleport.

### 2.4 Speed, acceleration and braking

- `v ≥ 0` always: **there is no reverse driving.** Parking is a lateral blend from the lane, not a manoeuvre.
- `acc` is the IDM output, clamped to [−9, a_max]. *Measured:* −9.0 to +2.0 m/s².
- `braking` is `acc < −0.6 || v < 0.3` and drives the brake lights.
- Signals, stop signs, ungranted junctions, works, bus stops and destinations all act only as virtual obstacles in the IDM gap.
- Junction conflicts are resolved by reserving turn edges, not by geometry.

### 2.5 What the current pose implies (*measured*, 3 h, 2 cities, driving vehicles at v > 0.5 m/s)

**Implied bicycle steering** is δ = atan(wheelbase · ω / v), where ω is the body yaw rate from consecutive poses.

| Kind | δ p95 | δ p99 | δ max | Share > 38° | Lateral acceleration p95 / max (m/s²) | Yaw rate p99 (°/s) | Sideways slip of body centre p95 / p99 / max (m/s) |
|---|---|---|---|---|---|---|---|
| car | 16.9–21.3° | 37.5–37.8° | 42.5° | 0.8–0.9 % | 2.0–2.3 / 4.3 | 58–60 | 0.55–0.61 / 1.33–1.35 / 2.28 |
| taxi | 21.8–24.3° | 41.0–41.4° | 43.5° | 1.5–1.6 % | 2.2–2.5 / 4.2 | 60 | 0.65–0.74 / 1.45–1.47 / 1.82 |
| police | 4.4–28.1° | 42.2–42.9° | 45.0° | 1.8–2.9 % | 0.4–2.6 / 4.2 | 60–62 | 0.72–0.79 / 1.52–1.57 / 1.91 |
| bus | 0–1.7° | 42.7–43.8° | 45.6° | 1.7–2.2 % | 0–0.12 / 3.3 | 35–38 | 1.03 / 1.31–1.32 / 1.76 |
| truck | 35.9–38.1° | 46.9–47.8° | 48.4° | 4.6–5.0 % | 2.2–2.3 / 4.0 | 44–47 | 0.90–1.05 / 1.21–1.26 / 1.51 |
| fire | 34.7° | 42.2° | 43.8° | 4.3 % | 3.0 / 4.3 | 43 | 0.94 / 1.27 / 1.42 |

- **Steering:** a front-wheel-steer model can follow the current body yaw in 95–99 % of turning samples with ≤ 38–40°. The tightest right turns need 42–48°.
- **Sideways slip:** this is how much the body moves sideways relative to where it points. With rolling tyres the 0.55–1.05 m/s p95 would look like skidding. It comes from the lateral blends (no yaw) and the bumper chord at turn entry and exit.
- **Yaw rate:** no yaw-rate sign reversals were found (0.00 %), but the yaw rate is piecewise constant, because the turn polyline has 10 segments.
- **Acceleration:** lateral acceleration peaks at 4.3 m/s² (0.44 g) and longitudinal acceleration ranges from −9.0 to +2.0 m/s². These drive the roll and pitch design in §3.3.

### 2.6 Front-wheel steering in the current code

**There is none.** There is no steering state, wheel state or axle position in the simulation, and the wheels are body vertices in the renderer. Independent front-wheel steering needs new state, specified in §4, and separate wheel instances, specified in §7.

---

## 3. Mechanical realism design

### 3.1 Conventions

- **Vehicle local frame:** +x forward, +z right, +y up, as already used by `VehicleModels`.
- **Heading:** ψ, with unit vector h = (hx, hz).
- **Steering angle δ:** positive is a turn towards +z (right).
- **Geometry:**
  - wheelbase L, the distance from the steered axle to the rear reference axle;
  - front track t_f and rear track t_r;
  - wheel radius r.
- **Rear reference axle:** for tandem rears (truck, fire) it is the midpoint of the tandem. Real tandems scrub; that is acceptable.

### 3.2 Steering: bicycle model, then Ackermann split

**Step 1, the bicycle steering angle** for the virtual centre wheel. Compute it each simulation tick from the pose the traffic system already produces, so traffic behaviour cannot change:

```
ω      = wrap(ψ_t − ψ_{t−1}) / dt                  // body yaw rate (rad/s), from h and the previous heading
v_r    = ds / dt                                    // distance along the path this tick (signed, for future reverse)
κ_b    = ω / v_r                                    // body path curvature, valid when |v_r| > v_min (0.8 m/s)
δ_kin  = atan(L · κ_b)                              // kinematic bicycle angle
δ_geo  = signedAngle(h, t_F)                        // geometric fallback: angle between body heading and the path
                                                    //   tangent at the front-axle point (s − front overhang)
δ_tgt  = |v_r| > v_min ? δ_kin : δ_geo              // low speeds and standstill: wheels still point along the path
δ_tgt  = clamp(δ_tgt, −δ_max, +δ_max)               // δ_max ≈ 38° cars, 45° heavy vehicles (measured need: §2.5)
δ     += clamp(δ_tgt − δ, −ρ·dt, +ρ·dt)             // rate limit ρ ≈ 90°/s at the road wheel
δ     += (δ_tgt − δ) · (1 − e^(−dt/τ))              // optional extra smoothing, τ ≈ 0.12 s, hides the 10-segment polyline
```

**Step 2, the Ackermann split.** The instantaneous centre of rotation lies on the rear-axle line, at R = L / tan δ from the rear-axle centre (signed: positive is to the right). Each front wheel is perpendicular to the line from the centre of rotation to its kingpin:

```
if |δ| < 1e-4:  δ_L = δ_R = 0
else:
  R    = L / tan δ
  δ_in = atan(L / (|R| − t_f/2))     // inner wheel, larger angle
  δ_out= atan(L / (|R| + t_f/2))     // outer wheel, smaller angle
  turning right (δ > 0):  δ_R = +δ_in,  δ_L = +δ_out
  turning left  (δ < 0):  δ_L = −δ_in,  δ_R = −δ_out
```

- **Ackermann identity:** cot δ_out − cot δ_in = t_f / L. This is the unit-test invariant.
- **Clamping:** clamp the inner wheel at δ_max and derive the outer wheel from the same R. Do not clamp them separately, or the identity breaks.
- **Worked example, sedan:** L = 2.70 m, t_f = 1.58 m, at the measured p99 of δ = 37.8°.
  - R = 2.70 / tan 37.8° ≈ 3.49 m.
  - δ_in = atan(2.70 / 2.70) = 45.0°.
  - δ_out = atan(2.70 / 4.28) = 32.2°.
  - Clamping the inner wheel at 40° gives R = 2.70 / tan 40° + 0.79 ≈ 4.01 m, and then δ_out ≈ 29.4°.
- **Rear wheels** stay at 0°. Their tracks matter only for per-wheel spin (below).

**Integration with the movement model.** Steering is derived from the path-bound pose; it does not drive it. That keeps IDM, reservations, spacing and all v0.5.2 behaviour bit-for-bit identical. Rear-wheel slip remains where the pose itself slides (§2.5) until Phase 6D removes the main source.

### 3.3 Wheel rotation from distance travelled

- **Per tick:** Δφ = −ds / r. The sign is negative because, about the local +z (right) axis, a forward roll turns the top of the wheel forward, which is a negative rotation. `ds` is the distance the vehicle actually advanced this tick, taken from `integrate()`. It is already gap-clamped, and it is signed if reverse is ever added.
- **Rear axle and tandems:** φ_rear += Δφ, the same for all rear axles, since they share a radius.
- **Front axle, Recommended:** each front wheel rolls along its own arc:

  ```
  ds_FL = ds · √(L² + (R + t_f/2)²) / |R|    (left wheel when turning right: outer)
  ds_FR = ds · √(L² + (R − t_f/2)²) / |R|    (right wheel when turning right: inner)
  ds_RL = ds · (R + t_r/2) / R,  ds_RR = ds · (R − t_r/2) / R    (rear differential)
  ```

  As R → ∞, each factor tends to 1. The per-wheel differential is invisible at this scale, so it is **Optional**. One spin phase per axle is **Essential**.
- **Storage:** keep the phase wrapped to [0, 2π), and also keep the last tick's Δφ. The renderer then uses φ_prev + α·Δφ, which is exact across wrap-around and needs no double-precision odometer. A Float32 odometer would lose about 6 cm of resolution after 1,000 km.
- **Different wheel orientations:** the spin rotation is applied about the wheel's own axle, before steering:

  ```
  M_wheel = T(body pose) · T(wheel offset) · R_y(δ_wheel) · R_z(φ)
  ```

  Left and right wheels use the same geometry. Mirror the rim face with a scale of −1 on z for the left side, or build the rim symmetric.
- **Aliasing:** at 11 m/s a 0.33 m wheel turns at 33 rad/s. At 8× speed that is about 4.4 rad per frame, beyond any spoke pattern's Nyquist limit. **Recommended:** a per-instance blur factor, b = smoothstep(0.5, 1.2, |Δφ per frame|), that fades spoke contrast towards an even disc.

### 3.4 Suspension and body dynamics: simplified model

A full multi-body model is unnecessary: motion is kinematic and the road is flat (y = 0). The recommendation is **three decoupled, damped second-order "visual springs"** per vehicle: roll φ_b, pitch θ_b and heave y_b. They are driven by accelerations derived from the pose and integrated semi-implicitly at the simulation rate.

```
a_lat  = v · ω                                   // centripetal, + towards the right (measured max 4.3 m/s²)
a_long = (v_t − v_{t−1}) / dt                    // actual, not the IDM request (integrate() may clamp)
target_roll  = clamp(−G_roll  · a_lat,  ±roll_max)     // body leans to the outside of the turn
target_pitch = clamp(−G_pitch · a_long, ±pitch_max)    // nose dives under braking, squats under acceleration
target_heave = −G_heave · |a_long|                      // optional, a few mm
for each q ∈ {roll, pitch, heave}:
  q̈ = ω_n²(q_target − q) − 2ζω_n q̇
  q̇ += q̈ · dt;  q += q̇ · dt                    // semi-implicit Euler
```

| Parameter | Cars | Taxi and police | Bus | Truck and fire | Ambulance |
|---|---|---|---|---|---|
| ω_n (natural frequency) | 2π·1.5 Hz | 2π·1.6 Hz | 2π·1.1 Hz | 2π·1.2 Hz | 2π·1.3 Hz |
| ζ (damping ratio) | 0.6 | 0.6 | 0.7 | 0.7 | 0.65 |
| G_roll (°/(m/s²)) | 0.55 | 0.5 | 0.6 | 0.5 | 0.6 |
| roll_max (°) | 2.5 | 2.5 | 2.0 | 2.0 | 2.5 |
| G_pitch (°/(m/s²)) | 0.30 | 0.30 | 0.20 | 0.20 | 0.25 |
| pitch_max (°) | 2.0 | 2.0 | 1.2 | 1.2 | 1.5 |

- **Stability:** ω_n·dt ≤ 9.4 × 0.033 ≈ 0.31, well inside the stable range of semi-implicit Euler (< 2). The gains are about 1.5× real values so the motion reads at miniature scale. At the measured 4.3 m/s² the roll target of 2.4° is within its clamp.
- **Rendering:** the body is rotated about a pivot at roll-centre height h_rc (about 0.35 m for cars, 0.6 m for heavy vehicles), above the wheel contact centre line:

  ```
  M_body = T(x, y_b, z) · R_yaw(ψ) · T(0, h_rc, 0) · R_x(φ_b) · R_z(θ_b) · T(0, −h_rc, 0)
  ```

  The wheels do **not** inherit body roll or pitch: they stay on the ground, which gives the suspension look. The wheel-to-arch gap absorbs a few centimetres of relative movement.
- **Wheel-ground contact:** the wheel centre is at y = r. The road is flat, so contact is exact with no ray casts. The existing contact-shadow blob stays.
- **Not recommended:**
  - per-wheel spring compression, which needs a road height field that does not exist (no kerbs are driven over);
  - tyre deformation;
  - load transfer feeding back into speed.

---

## 4. Simulation and rendering separation

### 4.1 State inventory

| Quantity | Exists today | Where | New state needed |
|---|---|---|---|
| Speed | yes | `Vehicle.v` (scalar, ≥ 0) | – |
| Linear velocity (vector) | implicitly | from `x, z` − `px, pz` | none (derive), or store `ds` per tick |
| Distance this tick `ds` | computed, discarded | local in `integrate()` | **`ds` per vehicle** |
| Heading | yes | `hx, hz` (+ previous) | – |
| Yaw rate | no | – | **`yawRate`** |
| Path tangent at the front axle | computable | `pointAt()` | computed in dynamics (no storage) |
| Steering angle (bicycle) | no | – | **`steer`** |
| Per-wheel steering (L / R) | no | – | **`steerL`, `steerR`** (+ previous) |
| Wheel rotation | no | – | **`spinFront`, `spinRear`, `dSpinFront`, `dSpinRear`** (Optional: per wheel) |
| Longitudinal acceleration | requested only | `Vehicle.acc` (IDM, before clamp) | **`aLong`** (actual) |
| Lateral acceleration | no | – | **`aLat`** |
| Roll, pitch, heave | no | – | **`roll`, `pitch`, `heave`** + rates + previous |
| Wheelbase, track, wheel radius, axles | only as render constants | `VehicleModels.ts` | **`VehicleMechanics` table (simulation)** |
| Brake, siren, blinker, hazard, headlights | yes | `Vehicle` flags | – |

### 4.2 Layering

```
src/simulation/traffic/         (no three)
  Vehicle.ts              SPECS, Vehicle record           (unchanged in 6A–6C)
  VehicleMechanics.ts     NEW: axles, wheel radius, track, steering and suspension constants per kind/variant
  VehicleDynamics.ts      NEW: structure-of-arrays derived state; step() after integrate(); snap(id) on teleports
  TrafficSystem.ts        owns `readonly dynamics: VehicleDynamics`; records ds; calls dynamics.step() and snap()

src/renderer/vehicles/          (three)
  WheelGeometry.ts        NEW: lathe-built tyre + rim + hub per wheel style, LOD by segment count
  BodyGeometry.ts         NEW: profile-extruded bodies with wheel arches; light boxes keep aEmit
  VehicleMaterials.ts     NEW: body material (existing shader patch) + wheel material (per-vertex roughness/metalness)
  VehicleInstances.ts     NEW: builds the instanced meshes from VehicleMechanics, writes body and wheel matrices
src/renderer/TrafficView.ts     keeps signals, shelters, stop signs, pools, blobs; delegates vehicles to VehicleInstances
```

**Dependency rules:**
- Renderer → simulation: types and read-only data only, as today.
- Simulation → renderer: **never**.
- `VehicleMechanics` is plain data (numbers and string ids), so both sides read it and it is the single source for both physics and geometry. This removes the rendered-versus-spec length mismatches of §1.4.
- A unit test fails if any file under `src/simulation/` or `src/world/` imports `three`.

### 4.3 How the renderer consumes state

The renderer gets a read-only view of two flat arrays and interpolates them with the same `alpha` it already uses for the pose:

```ts
export interface VehicleDynamicsView {
  readonly count: number;                 // = fleet size (fixed for a TrafficSystem's lifetime)
  readonly stride: number;                // floats per vehicle in cur/prev
  readonly cur: Float32Array;             // written by the simulation at the end of each tick
  readonly prev: Float32Array;            // copy of `cur` from the previous tick (one .set() per tick)
}
// field offsets (stride 10): 0 steerL, 1 steerR, 2 spinF, 3 spinR, 4 dSpinF, 5 dSpinR, 6 roll, 7 pitch, 8 heave, 9 spinBlur
```

- There is no callback, event or object per vehicle: the simulation writes and the renderer reads, as with `x/px` today.
- Teleports (`parkAt`, the bus spawn, `rescue`, `warmUp`) call `dynamics.snap(id)`, which copies `cur` to `prev` and zeroes the spring rates. This avoids interpolating suspension across a jump, mirroring `snapPose()`.
- Parked and dwelling vehicles keep their last steering and spin, and their springs settle to 0.

---

## 5. Traffic simulation compatibility

| Area | Effect of Phases 6A–6C (derived state + rendering) | Effect of Phase 6D (lateral-yaw pose) | Conflicts and mitigations |
|---|---|---|---|
| Traffic flow, IDM, spacing | None: dynamics are outputs only | None: `s`, `v` and gaps are unchanged | – |
| Lane following | None | The body yaws during pull-in, pull-out and yield; the path is unchanged | The rear-axle lateral lag (§7.3) must converge before the next manoeuvre; tested by sideways-slip p95 |
| Intersections and reservations | None: reservations are per turn edge | None | **The right-turn path radius is 2.3–6.5 m; real cars need ≥ 5 m.** Steering clamps at 38–45° in 1–5 % of turning samples, so wheels under-steer the body yaw at the apex. Accept it (barely visible), or change the road and corner geometry in a later phase (out of scope) |
| Collision avoidance | None: 1-D gaps and turn-edge conflicts | None: footprints are not used for collision | – |
| Buses | None | Bus-stop approach (`lat` → 0.85 over 12 m) gains yaw; pedestrians board via `vehicleDoor()` on a **dwelling** vehicle, whose pose is unchanged | The bus is longer than the tightest turn: the rear wheels skid visibly at the apex. Accepted; rear off-tracking (6E) is not possible on these paths |
| Emergency vehicles | None. Sirens raise speed ×1.35, and a_lat stays within the measured 4.3 m/s² | Yielding cars (`yieldT`) yaw as they pull over; ambulance overtakes (L1b) still use `s` and `lat` only | Keep the L1/L1b regression tests |
| Delivery vehicles | None | Pull-in to the curb slot gains yaw | Hazard lights unchanged |
| Spawning and despawning | The fleet is fixed. `parkAt` and bus spawn must call `dynamics.snap` | Same | A missing snap only shows one frame of interpolated suspension or spin, never a sim error |
| Rescue (watchdog) | `snap` required | Same | – |
| City regeneration | A new `TrafficSystem` brings new `VehicleDynamics` buffers, and a new `TrafficView` brings new meshes | Same | Wheel meshes must be in `owned` and the group, so `disposeInstances` frees them. Extend the M2 test |
| Pedestrians | None: `vehicleDoor` reads the parked or dwelling pose | Parked pose unchanged, set directly by `parkAt` | Doors could align to modelled door positions later (Optional) |
| Weather spray and light streaks | None | Use the yawed pose (better) | – |
| Determinism | Dynamics use no random numbers and write nothing that traffic reads | The pose is still a pure function of (`s`, edges, lateral history) | A golden-hash test of all vehicles' `s, v, edge, x, z` after N ticks, identical with dynamics on and off |
| Performance (lesson from L3) | Hot-loop functions must stay monomorphic: fixed arity, no optional parameters, no closures | – | Benchmark against a same-session v0.5.2 rerun |

**Why not drive the vehicles with Ackermann (steering → pose)?** Integrating a bicycle model would make each vehicle's position depend on its own control loop:
- vehicles would drift off the lane polyline;
- the 1-D `s` used by IDM, reservations, tails, bus stops and slots would no longer equal the true position;
- the tight Bézier turns could not be followed at all by buses and trucks.

Every guarantee in the 0.5.1 audit (no overlaps, no rescues, no starvation) rests on the 1-D model. **Migration strategy: keep the 1-D path-following model authoritative and derive the mechanics from it.** The only pose change (6D) is local, bounded by `PARK_OFFSET`, and guarded by the existing invariant tests plus new ones.

---

## 6. Performance and resource management

### 6.1 Budget today (v0.5.2, `bench:browser`, M1 Pro, headless, 1600×1000)

- **Frame p50:** 3.1–5.9 ms on Low, 5.7–7.9 ms on Medium and 8.2–11.6 ms on High.
- **Frame p99:** at most 17.1 ms, with run-to-run variance up to about 2.7 ms at p50.
- **Scene:** 101–191 draw calls and 1.4–3.6 M triangles.
- **Vehicles:** about 0.12 M triangles and about 12 draw calls, plus the shadow pass.

### 6.2 Estimated cost of the proposal

| Item | Today | Proposed | Estimate at 14×14 (691 vehicles, ≈ 2,940 wheels) |
|---|---|---|---|
| Wheel triangles | 40–60 per vehicle (boxes) | tyre + rim + hub, lathe with N segments: High N = 16 (≈ 300 tris), Medium 12 (≈ 220), Low 10 (≈ 180) | High ≈ 0.88 M, Medium 0.65 M, Low 0.53 M |
| Body triangles | 120–150 | profile extrusion with arches, bevelled greenhouse: ≈ 400–700 | ≈ 0.28–0.48 M |
| Vehicle triangles in total | ≈ 0.12 M | ≈ 0.8–1.4 M | scene +25–35 % on 14×14 High |
| Draw calls (main) | ≤ 10 bodies + 2 | ≤ 10 bodies + 2 wheel styles + 2 | **+2** |
| Draw calls (shadow) | ≤ 10 | ≤ 10 + 2 (High and Ultra only; wheels do not cast on Low and Medium) | **+0 to +2** |
| CPU per frame: matrices | ≈ 700 matrices | 700 bodies (with roll and pitch) + 2,940 wheels | **measured 0.12 ms** (avg; p95 0.125 ms, Node/V8, no allocation) |
| GPU upload per frame | 700 × 64 B ≈ 44 KB | 3,640 × 64 B + 2,940 × 4 B ≈ 245 KB | negligible on unified memory |
| CPU per tick: dynamics | – | ≈ 40 flops + 2 `atan` + 1 `pointAt` (low speed only) per driving vehicle | ≈ 0.02–0.05 ms per tick at 14×14 (estimate; to be benchmarked) |
| Memory | ≈ 25 KB per model, non-indexed | indexed bodies (≈ 15–30 KB each), 2–3 wheel styles (≈ 15 KB each), instance buffers ≈ 250 KB | < 1 MB in total |

**Expected frame impact at 14×14 High:** about +1–2 ms at p50, mostly vertex work for wheels and shadow casting. That is inside the 16.7 ms budget at p50 but close at p99 (about 17 ms today in the worst cell).

**Mitigations, in order:**
1. Wheels cast no shadows below High; the contact blob grounds them.
2. Wheel segments by preset.
3. Optional: skip the wheel update for parked vehicles, whose matrices do not change, using a dirty flag.
4. Optional: distance LOD, swapping to a 10-segment wheel beyond about 120 m. It needs per-LOD instance compaction, so it is Optional only.

### 6.3 Allocation and disposal rules

- **No per-frame allocation.** Use plain `for` loops (no `forEach` closures) and preallocated Float32Arrays for wheel offsets, owner indices and per-wheel radius. Write instance matrices in place, as `TrafficView.update` already does for the pose.
- **Lifetime.** Geometry, materials and instanced meshes are created once per `TrafficView` and listed in `owned`. `dispose()` and `disposeInstances(group)` free them.
- **Acceptance check:** the 0.5.1 robustness script (6 regenerations, 5 population changes, preset cycle) must show the same alternating GL-buffer counts and no growth.

---

## 7. Proposed implementation architecture

### 7.1 Module structure

See §4.2. New simulation modules: `VehicleMechanics.ts` and `VehicleDynamics.ts`. New renderer modules: `renderer/vehicles/{WheelGeometry, BodyGeometry, VehicleMaterials, VehicleInstances}.ts`. `VehicleModels.ts` keeps the signal, shelter and stop-sign builders; its vehicle builders are retired at the end of 6C.

### 7.2 Interfaces and data structures

```ts
// src/simulation/traffic/VehicleMechanics.ts — pure data, no three
export type WheelStyle = 'alloy' | 'steel' | 'heavy';
export type BodyStyle = 'sedan' | 'hatchback' | 'suv' | 'pickup' | 'taxi' | 'police' | 'bus' | 'truck' | 'ambulance' | 'fire';

export interface AxleSpec {
  /** Axle centre along the body, m from the body centre (+ forward). */
  x: number;
  /** Distance between the left and right wheel centres, m. */
  track: number;
  steered: boolean;
  /** Twin tyres per side (rendered as one wider wheel or two). */
  dual: boolean;
}

export interface VehicleMechanics {
  body: BodyStyle;
  wheelStyle: WheelStyle;
  /** Overall body length and width used by the geometry; must equal the simulation footprint ± 0.1 m. */
  length: number;
  width: number;
  wheelRadius: number;
  tyreWidth: number;
  /** Rim radius / wheel radius (sidewall height follows). */
  rimRatio: number;
  axles: readonly AxleSpec[];
  /** Steered axle x minus rear reference x (tandem midpoint). */
  wheelbase: number;
  /** Rear reference axle x (for the bicycle model and roll centre). */
  rearRefX: number;
  /** Front bumper to steered axle, m (for the δ_geo lookup point). */
  frontOverhang: number;
  maxSteer: number;            // rad, at the inner wheel
  steerRate: number;           // rad/s
  rollCentreHeight: number;    // m
  suspensionHz: number;
  damping: number;             // ζ
  rollGain: number;            // rad per m/s²
  pitchGain: number;
  rollMax: number;             // rad
  pitchMax: number;
}

export function mechanicsFor(kind: VehicleKind, variant: number): VehicleMechanics;
```

```ts
// src/simulation/traffic/VehicleDynamics.ts — no three, no allocation in step()
export const DYN_STRIDE = 10;
export const enum Dyn { SteerL, SteerR, SpinF, SpinR, DSpinF, DSpinR, Roll, Pitch, Heave, Blur }

export class VehicleDynamics implements VehicleDynamicsView {
  readonly count: number;
  readonly stride = DYN_STRIDE;
  readonly cur: Float32Array;
  readonly prev: Float32Array;
  /** Internal state not needed by the renderer. */
  private readonly steer: Float32Array;     // bicycle δ
  private readonly rate: Float32Array;      // roll, pitch, heave velocities (×3)
  private readonly lastV: Float32Array;
  private readonly mech: VehicleMechanics[]; // per vehicle, resolved once
  constructor(vehicles: readonly Vehicle[]);
  /** After TrafficSystem.integrate(); `ds[i]` is the distance vehicle i advanced this tick. */
  step(vehicles: readonly Vehicle[], ds: Float32Array, dt: number, net: TrafficNetwork): void;
  /** Teleport: no interpolation or spring motion across it. */
  snap(id: number): void;
}
```

```ts
// src/renderer/vehicles/VehicleInstances.ts
interface WheelSlot { vehicle: number; axle: number; side: -1 | 1 } // flattened into typed arrays:
// wheelVehicle: Uint16Array, wheelLocal: Float32Array (x, y = r, z, steeredFlag, sideFlag), per style mesh
export class VehicleInstances {
  constructor(traffic: TrafficSystem, mats: VehicleMaterials, quality: { wheelSegments: number; wheelShadows: boolean });
  update(alpha: number): void;   // bodies (pose + roll/pitch/heave), wheels (pose + offset + steer + spin), iState, blur
  dispose(): void;
}
```

### 7.3 Formulas

| Quantity | Formula |
|---|---|
| Yaw rate | ω = atan2(h_prev × h, h_prev · h) / dt |
| Bicycle steering | δ_kin = atan(L·ω / v), with v = ds/dt; for \|v\| ≤ 0.8 m/s use δ_geo = atan2(h × t_F, h · t_F), with t_F the path tangent at s − frontOverhang |
| Clamp and rate | δ ← δ + clamp(clamp(δ_tgt, ±δ_max) − δ, ±ρ·dt) |
| Ackermann | R = L / tan δ; δ_in = atan(L / (\|R\| − t_f/2)); δ_out = atan(L / (\|R\| + t_f/2)); cot δ_out − cot δ_in = t_f / L |
| Spin | Δφ_axle = −ds / r (per wheel, Optional: ds scaled by R_w / R); φ = wrap(φ + Δφ, 2π) |
| Render spin | φ_render = φ_prev + α·Δφ (no wrap problem) |
| Lateral acceleration | a_lat = v·ω |
| Longitudinal acceleration | a_long = (v − v_prev) / dt |
| Springs | q̈ = ω_n²(q* − q) − 2ζω_n q̇; semi-implicit Euler at 30 Hz |
| Spoke blur | b = smoothstep(0.5, 1.2, \|Δφ\|·ticksPerFrame) |
| Body matrix | T(x, y_b, z) · R_yaw · T(0, h_rc, 0) · R_x(roll) · R_z(pitch) · T(0, −h_rc, 0) |
| Wheel matrix | T(x, 0, z) · R_yaw · T(axle.x, r, side·track/2) · R_y(δ_wheel) · R_z(φ) |
| **6D lateral yaw** | lat_F = lat (as today); lat_R tracks lat_F with a spatial lag, dlat_R/ds = (lat_F − lat_R) / L; front point uses lat_F·PARK_OFFSET, rear point uses lat_R·PARK_OFFSET |

**Effect of the 6D rule.** The body yaws by ≈ atan((lat_F − lat_R)·PARK_OFFSET / L) during a pull-in. That is the trailer (tractrix) response, so the rear wheels roll without sideways slip. When `lat` is steady the two converge, and the pose equals today's.

### 7.4 Simulation update pipeline (per 30 Hz tick)

```
TrafficSystem.step
  … updateSignals, updateReservations, updateYielding, computeAccelerations
  integrate()              // unchanged, plus: ds[i] recorded;  6D: lat_R lag + per-point lat in updatePose
  resortOvertakes, updateBlinkers, updateTails, updateDwelling
  dynamics.step(vehicles, ds, dt, net)    // NEW, last: reads pose and v; writes only its own arrays
parkAt / bus spawn / rescue / warmUp → snapPose(v) + dynamics.snap(v.id)
```

### 7.5 Renderer update pipeline (per frame)

```
Application.frame(alpha)
  trafficView.update(alpha, night)
    vehicles.update(alpha)
      for each body mesh: for each vehicle → interpolate pose; roll, pitch, heave = lerp(prev, cur, α); write matrix; write iState
      for each wheel mesh: for each wheel → owner pose (cached per vehicle this frame), steer = lerp(prev, cur) of that side,
                           spin = prev + α·dSpin; write matrix; write blur
    blobs, pools, signal lamps (as today)
```

Per-vehicle interpolated pose, sin/cos and yaw are cached in a preallocated scratch array, so wheels do not recompute them.

### 7.6 Migration strategy from v0.5.2

1. Land **simulation-only** state first (6A), with a golden-hash test proving that traffic is unchanged.
2. Change rendering behind a temporary preset-independent switch, `vehicleDetail: 'classic' | 'detailed'`, during 6B–6C. Benchmarks and screenshots can then compare both on one build. Remove the switch and the box builders at the end of 6C.
3. Do the only pose change (6D) last, in isolation, with its own before/after measurements, as for L3.
4. After every phase, rerun the 0.5.x verification set: `npm test`, typecheck, `npm run bench` (same-session baseline), `bench:browser`, the 50 h probe, the robustness and leak script, and the build with `verify`.

### 7.7 Testing strategy

**Unit tests (`tests/vehicle-mechanics.test.ts`):**
- Ackermann: cot δ_out − cot δ_in = t_f / L to 1e-6; δ_in ≥ δ_out; δ_L = −δ_R mirrored for left turns; reduces to the bicycle angle as t_f → 0; inner clamp keeps the identity.
- Spin: distance d gives −d/r; reverse gives the opposite sign; wrap-around interpolation is exact; tandem axles stay in phase.
- Springs: bounded for a_lat ∈ [−10, 10] and a_long ∈ [−12, 4]; settle to 0 within 3 s at rest; no NaN over 10⁶ steps.
- `mechanicsFor`: for every kind and variant, length and width within 0.1 m of `SPECS`, wheelbase > 0, axles inside the body, wheel radius < body ride height + 0.1.

**Integration tests:**
- *Traffic unchanged (6A–6C):* a golden hash of all vehicles' `s, v, edge, x, z, hx, hz` after 3 game hours (two seeds), equal to v0.5.2's value.
- *Dynamics plausibility:* over 3 h in two cities:
  - p99 |δ| ≤ δ_max;
  - the inner wheel turns more than the outer in every sample with |δ| > 2°;
  - wheels at 0° when parked, after 1 s;
  - spin advances only when ds > 0;
  - |roll| ≤ roll_max.
- *6D:* sideways slip p95 below 0.25 m/s (from 0.55–1.05). All stabilization tests pass: L1/L1b, N1, H2, the invariants and group spacing. No new rescues in the 50 h probe.

**Separation test:** no file under `src/simulation/` or `src/world/` imports `three`.

**Rendering tests (`tests/vehicle-geometry.test.ts`):**
- Every tread vertex lies at r ± 1 mm from the axle, so the wheels are circular.
- The rim radius equals r · rimRatio.
- Vertex counts per LOD stay within budget.
- Body bounding box equals the mechanics length and width ± 0.1 m.
- Disposal: every `InstancedMesh` in the vehicle group is freed (extends the M2 test).

**Visual check:** `scripts/snapshot.mjs` close-ups of a car mid right turn (inner wheel visibly more steered), a bus at a stop, and a truck with its tandem. Day and night, Low and Ultra.

### 7.8 Performance benchmarks and acceptance thresholds

| Benchmark | Baseline (same session) | Threshold |
|---|---|---|
| `npm run bench` (Node), pedestrian + traffic tick | v0.5.2 rerun | traffic tick avg +≤ 0.06 ms on 14×14 stress; p99 unchanged ±10 % |
| `npm run bench:browser`, full matrix | v0.5.2 build, A/B with alternating runs (thermal noise is ±2 ms) | frame p50 +≤ 1.5 ms on 14×14 High; every cell p99 ≤ 16.7 ms on High at 8×8 and ≤ 18 ms at 14×14 (today ≤ 17.1); draw calls +≤ 4 |
| New microbenchmark for `VehicleInstances.update` | – | ≤ 0.25 ms per frame at 700 vehicles in Chrome |
| `npm run bench:soak` (20 game hours) | v0.5.1 soak | no upward trend in frame time, heap or GL resources |
| Robustness and leak script | v0.5.2 log | identical GL-buffer pattern |

### 7.9 Feature classification

| Feature | Class | Phase |
|---|---|---|
| `VehicleMechanics` single source of dimensions (fixes rendered ≠ simulated length) | **Essential** | 6A |
| `VehicleDynamics`: structure-of-arrays state, interpolation buffers, `snap` on teleports | **Essential** | 6A |
| Bicycle steering from yaw rate, geometric fallback, clamp and rate limit | **Essential** | 6A |
| Ackermann split per front wheel | **Essential** | 6A |
| Spin from distance travelled (per axle) | **Essential** | 6A |
| Circular tyre with sidewall, rim and hub geometry (lathe), 2–3 wheel styles | **Essential** | 6B |
| Wheels as separate instanced meshes, CPU matrices, no per-frame allocation | **Essential** | 6B |
| Wheel shadows on High/Ultra only, segment LOD per preset | **Essential** | 6B |
| Disposal and leak coverage for wheel meshes; three-free simulation test | **Essential** | 6B |
| Body geometry with wheel arches, per-kind silhouettes (car variants, bus, truck, emergency vehicles) | **Recommended** | 6C |
| Roll, pitch and heave visual springs | **Recommended** | 6C |
| Separate wheel material: per-vertex roughness and metalness (rubber vs alloy) | **Recommended** | 6B |
| Spoke-blur factor against aliasing at high spin | **Recommended** | 6B |
| Lateral yaw during pull-in, pull-out, yield and bus stops (rear-lat spatial lag) | **Recommended** | 6D |
| Per-wheel differential spin (inner and outer rolling distance) | Optional | 6E |
| Dual rear tyres drawn as two wheels (bus, truck, fire) | Optional | 6E |
| Rear off-tracking (tractrix rear axle) for cars only | Optional (risky: cuts kerbs on 2.3 m turns) | 6E |
| Distance LOD with instance compaction | Optional | 6E |
| Brake discs and calipers, mud flaps, mirrors, door seams | Optional | 6E |
| Modelled door positions for `vehicleDoor()` | Optional | 6E |
| Wider junction corner radii, so that Ackermann is never clamped | Optional, out of scope (road geometry; changes traffic) | – |

---

## 8. Visual target

| Target | How the proposal meets it |
|---|---|
| Properly circular tyres | Lathe tyre with N = 10–16 radial segments by preset. At the default camera (fov 30°, city-scale distances) a 0.66 m wheel spans about 6–20 px, and 12–16 segments are visually round |
| Visible sidewalls and rims | Profile: tread with rounded shoulders, sidewall about 30 % of r (cars) or 40 % (heavy), rim lip, a recessed rim face with spokes (alloy) or a dished steel face with lug nuts (heavy), and a hub cap. Rubber is rough (about 0.9) and non-metallic; rims are metallic (about 0.7) and smoother (about 0.35) |
| Realistic proportions | From `VehicleMechanics`. The current wheelbases, tracks and radii are already realistic (§1.4); arches are cut 2–4 cm larger than the tyre |
| Correct front-wheel steering | Ackermann per wheel (§3.2), with the inner wheel always more steered; clamped at 38–45° |
| Rotation synchronised with movement | Δφ = −ds / r, interpolated per frame |
| Subtle suspension | Roll ≤ 2.5°, pitch ≤ 2°, heave of a few mm, 1.1–1.6 Hz damped |
| Distinct geometry per class | Car variants (sedan, hatchback, SUV, pickup), taxi, police, bus (low floor, long overhangs, a large-radius steel wheel), truck (cab plus box, tandem), ambulance (box body), fire engine (tandem, ladder) |
| Consistent miniature scale | The same metric units as the city; no exaggeration of size, only of motion (about 1.5×) |
| Performance | +2 draw calls, about 0.12 ms CPU per frame, ≤ 1.4 M added triangles on 14×14 High, with LOD and shadow mitigations |

---

## 9. Integration risks and trade-offs

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Turn paths tighter than any real vehicle can follow (2.3 m minimum radius), so steering is clamped in 1–5 % of turning samples | Certain | Low (visual, brief) | Clamp at δ_max; document; road-geometry change out of scope |
| R2 | Bodies slide sideways (p95 0.55–1.05 m/s) and look like skids once tyres roll | Certain until 6D | Medium (visual) | 6D lateral-yaw pose; accept chord slip at turn entry |
| R3 | Pose change in 6D shifts `x, z, hx, hz` seen by weather and pedestrians | Low | Low | Parked and dwelling poses unchanged; full stabilization suite plus 50 h probe |
| R4 | Wheel aliasing at high spin or 8× speed | Certain | Low | Spoke-blur factor |
| R5 | Triangle and shadow cost pushes 14×14 High p99 over budget | Medium | Medium | Wheel shadows High+ only; segment LOD; parked-wheel dirty flag |
| R6 | V8 de-optimization in new hot loops (L3 showed a 1.9× slowdown from one optional parameter) | Medium | Medium | Fixed arity, no closures, typed arrays; same-session A/B benchmarks |
| R7 | Interpolation artefacts across teleports (`parkAt`, rescue) | Low | Low | `dynamics.snap(id)` wherever `snapPose` is used |
| R8 | Determinism broken by dynamics reading or writing shared state | Low | High | Dynamics write only their own arrays and use no random numbers; golden-hash test |
| R9 | GPU leaks from new meshes on regeneration | Low | Medium | `owned` + `disposeInstances`; extend the M2 test and the robustness script |
| R10 | New body silhouettes no longer match the simulated length, reintroducing visual overlaps in queues | Medium | Low | `mechanicsFor` length within 0.1 m of `SPECS` (unit test) |
| R11 | Buses and fire engines are longer than the turn: the body sweeps across the junction corner (already true today) | Certain | Low | Unchanged by Phase 6; off-tracking not attempted |

**Trade-offs chosen:**
- **Derived mechanics instead of driven mechanics.** This keeps every traffic guarantee, at the cost of small visual inconsistencies where the paths are unrealistic.
- **CPU wheel matrices instead of vertex-shader articulation.** They cost about 0.12 ms per frame, but get correct shadows for free (shader articulation would need a custom depth material) and keep the shaders simple.
- **One wheel geometry per style, scaled per instance.** This minimises draw calls; per-vehicle wheel models would multiply them.

---

## 10. Phased implementation plan and acceptance criteria

### Phase 6A: mechanics data and dynamics state (simulation only, no visual change)

**Status: implemented. All acceptance criteria met; see §11.**

**Work:**
- `VehicleMechanics.ts` with every kind and variant, derived from today's models (§1.4).
- `VehicleDynamics.ts`: structure-of-arrays state, `step()`, `snap()`.
- `TrafficSystem`: record `ds`, call `dynamics.step()`, call `snap` at every teleport.

**Acceptance:**
- Golden hash of traffic identical to v0.5.2 (two seeds, 3 h).
- All 103 tests pass, plus the new unit tests (Ackermann identity, spin, springs, mechanics bounds).
- Dynamics plausibility test passes (§7.7).
- `npm run bench`: traffic tick +≤ 0.06 ms at 14×14 stress, same-session A/B.
- Simulation stays three-free (test).

### Phase 6B: wheels (rendering)

**Status: implemented; see §12. Main-pass draw calls are +3, with no extra shadow-pass calls below Ultra; frame times were unchanged within noise in the A/B. The `vehicleDetail` switch was not added (§12.7).**

**Work:**
- `WheelGeometry` (lathe tyre, rim and hub; 2–3 styles; LOD by preset).
- A wheel material with rubber and alloy parameters.
- `VehicleInstances`: separate wheel instanced meshes; steering (Ackermann) and spin from dynamics; spoke blur.
- Remove the wheel boxes from the body geometry; temporary `vehicleDetail` switch.

**Acceptance:**
- Circularity test: tread vertices at r ± 1 mm.
- In close-up screenshots of a right turn, the inner front wheel is visibly more steered than the outer; parked cars have straight wheels; wheels roll with no visible slip on straights (spin per metre = 1/r, checked numerically).
- Draw calls +≤ 4 (main + shadow).
- `bench:browser` 14×14 High frame p50 +≤ 1.0 ms (A/B), p99 ≤ 18 ms.
- Robustness script shows no GL growth; `npm run verify` passes.

### Phase 6C: bodies and suspension (rendering + derived state)

**Status: implemented and corrected for final acceptance; see §13.**
- Body bounds are within 0.1 m of the mechanics, including the hatchback at 4.36 m.
- Arches clear the tyres by ≥ 2 cm at the limits.
- Draw calls are unchanged, and 14×14 High p50 is +1.1 ms against 6B.
- Exception, recorded as a known limitation: the 8×8 p99 ≤ 16.7 ms holds in normal running, but not in the occasional slow-state episodes (p99 27–34 ms; §13.8, §13.9).

**Work:**
- `BodyGeometry`: profile extrusion with arches; per-class silhouettes; emissive light boxes kept (`aEmit` scheme and the `iState` shader unchanged).
- Roll, pitch and heave applied to the body matrix about the roll centre.
- Retire the box builders and the `vehicleDetail` switch.

**Acceptance:**
- Body bounds within 0.1 m of the mechanics; arches clear the tyres by ≥ 2 cm at the maximum roll and pitch.
- |roll| ≤ roll_max and |pitch| ≤ pitch_max in the 3 h plausibility run; springs settle at rest.
- Night lights, brake lights, indicators, hazards and beacons render as in v0.5.2 (screenshot comparison).
- `bench:browser` cumulative 14×14 High p50 +≤ 1.5 ms; every 8×8 High cell p99 ≤ 16.7 ms.
- Soak: no upward trend.

### Phase 6D: lateral yaw pose (simulation pose, guarded)

**Status:** implemented as a derived render pose; the traffic pose and golden hashes are unchanged. See §14 for the results and the deviations from this plan.

**Work:** a rear-lateral spatial lag in `integrate()` / `updatePose()` (§7.3). This is the only pose change.

**Acceptance:**
- Sideways slip of the body centre p95 ≤ 0.25 m/s (from 0.55–1.05).
- Turning-sample yaw unchanged where `lat` is steady.
- Stabilization suite (L1/L1b, N1, H2, invariants), city-life, group-spacing and pedestrian tests all pass.
- 50 h probe: 0 invariant violations, 0 rescues, all incidents complete.
- Traffic trips and stats within ±2 % of 6C over 14 h.

### Phase 6E: optional enhancements

Per-wheel differential spin, dual rear tyres, distance LOD, modelled door positions, brake discs and mirrors, and car-only rear off-tracking (only if junction corner radii are revisited). Each one is measured and accepted individually against the 6C budget.

---

## 11. Phase 6A implementation results

Phase 6A adds a **derived mechanical dynamics layer**. It is not a physical vehicle simulation: there are no forces, masses, tyre models or load transfer. The traffic system's path-following stays authoritative. IDM, routes, reservations and spacing are untouched. After each traffic tick, steering, wheel spin and body motion are computed from the pose the traffic system already produced. Nothing in traffic reads them. Nothing is rendered yet: Phase 6B is the first phase to use the state.

### 11.1 Changed files

| File | Change |
|---|---|
| `src/simulation/traffic/VehicleMechanics.ts` | **New.** `mechanicsFor(kind, variant)` for all 7 kinds and the 4 car bodies (10 specs). Covers dimensions, axles, tracks, wheels, steering limits and suspension constants. Frozen data with no three.js. Also exports `maxCurvature(m)`. |
| `src/simulation/traffic/VehicleDynamics.ts` | **New.** `VehicleDynamics` keeps structure-of-arrays state: `cur` and `prev` (`Float32Array`, stride 10), plus `motion` (yaw rate, a_lat, a_long). Methods: `step()`, `snap()`, `syncPrev()`. Exports the pure helpers `ackermann()`, `maxBicycleSteer()` and `wrapPhase()`. No three.js, no allocation in `step()`. |
| `src/simulation/traffic/TrafficSystem.ts` | Small additions: <ul><li>a `dsBuf` written in `integrate()`;</li><li>`readonly dynamics`;</li><li>`dynamics.step()` called last in `step()`;</li><li>`snap()` calls in `parkAt` and `placeOnLine` (bus spawn and bus rescue), so car rescue and arrival are covered through `parkAt`;</li><li>`syncPrev()` in `warmUp`;</li><li>the option `dynamics?: boolean` (default on).</li></ul> No traffic logic changed. |
| `tests/vehicle-mechanics.test.ts` | **New**, 21 unit tests: the mechanics table, Ackermann, steering from the pose, spin, springs, NaN recovery and `snap`. |
| `tests/vehicle-dynamics.test.ts` | **New**, 12 integration tests: <ul><li>three golden hashes against v0.5.2;</li><li>dynamics on/off equality and determinism;</li><li>a 3-hour plausibility run in two cities;</li><li>teleport resets and three-free imports.</li></ul> |
| `tests/support/trafficHash.ts` | **New.** FNV-1a hash of traffic state (`state, edge, s, v, lat, x, z, hx, hz, px, pz`) and of people, plus a run helper. |
| `tests/support/world.ts` | New optional argument `dynamics = true`. |
| `docs/phase-6-vehicle-architecture.md`, `CHANGELOG.md` | This section and an *Unreleased* entry. |

The renderer, `TrafficView`, `VehicleModels`, weather, pedestrians, lighting and configuration are unchanged.

### 11.2 Mathematics as implemented

Each tick, after `updateDwelling()`, `VehicleDynamics.step(vehicles, ds, dt, net)` runs once per vehicle.

- **Yaw rate:** ω = atan2(h_prev × h, h_prev · h) / dt, from `phx, phz` → `hx, hz`. Positive is a turn to the right (+z).
- **Speed:** v = ds / dt, where `ds` is the distance the front bumper actually advanced on its path. That is the gap-clamped step, minus any overshoot when the vehicle is held at an ungranted junction.
- **Bicycle steering target:**
  - For v ≥ 1.0 m/s: δ_kin = atan(L·ω / v).
  - For v ≤ 0.6 m/s: δ_geo, the signed angle from h to the path tangent at s − frontOverhang. This walks back over `prevEdge` and `prevEdge2`, like `updatePose`.
  - Between the two speeds: a linear blend.
  - While a vehicle stands still with an unchanged pose, the last δ_geo is reused, so there is no path lookup.
  - Parked and dwelling vehicles hold their wheel.
- **Limit through the turning centre:**
  - The inner wheel's limit δ_max fixes the smallest turning radius: R_min = L / tan δ_max + t_f / 2, so κ_max = 1 / R_min.
  - The bicycle target is clamped to ±atan(L·κ_max).
  - The two wheels are never clamped independently.
- **Rate and smoothing:** δ ← δ + clamp((δ_tgt − δ)·(1 − e^(−dt/τ)), ±ρ·dt), with τ = 0.12 s and ρ = 90°/s (75°/s for bus, truck and fire).
- **Ackermann:**
  - R = L / tan|δ|; δ_in = atan(L / (R − t_f/2)); δ_out = atan(L / (R + t_f/2)).
  - Turning right: steerR = +δ_in and steerL = +δ_out. Turning left: steerL = −δ_in and steerR = −δ_out.
  - At |δ| = atan(L·κ_max), δ_in equals δ_max exactly, and δ_out comes from the same centre.
  - Rear wheels have no steering state; `AxleSpec.steered` is false for every rear axle.
- **Spin:**
  - Δφ = −ds / r for each axle. The phase is wrapped to [0, 2π) in double precision and copied to Float32.
  - Δφ is stored in `dSpinF` and `dSpinR`, so the renderer can use φ_prev + α·Δφ.
  - No distance means no spin.
- **Spoke blur:** b = smoothstep(0.5, 1.2, |Δφ|) for one tick per frame.
- **Accelerations:**
  - a_lat = v·ω and a_long = (v − v_prev) / dt.
  - Both are clamped to ±12 m/s² and ±15 m/s² as pose-glitch guards; these limits are never reached in normal driving.
  - They are exposed in `motion`.
- **Body springs:**
  - q̈ = ω_n²(q* − q) − 2ζω_n·q̇, integrated by semi-implicit Euler at 30 Hz, using the per-class ω_n, ζ and gains from §3.4.
  - Roll* = clamp(−G_roll·a_lat). Pitch* = clamp(−G_pitch·a_long). Heave* = max(−G_heave·|a_long|, −heave_max).
  - Sign conventions: positive roll leans the top to the right (+z), so a right turn rolls negative and the body leans out. Positive pitch is nose down, so braking dives. Heave is negative downwards.
  - A vehicle that is not driving and has settled below 1e-6 is marked at rest and skipped.
- **Teleports:**
  - `snap(id)` zeroes steering, springs, rates, dSpin and the accelerations, keeps the spin phase, copies cur to prev, and skips that vehicle's update on the same tick. That tick's pose jump therefore never becomes a yaw rate.
  - `syncPrev()` after `warmUp` copies cur to prev for all vehicles and clears dSpin, keeping steering.
- **Guards:** if anything non-finite appears (it never has), the vehicle is reset as by `snap`.

### 11.3 Mechanics table

The lengths and widths are the simulation footprint (`SPECS`). The axles, radii and front tracks come from the v0.5.2 models (§1.4).

| Body | L × W | Axles x (m) | Wheelbase | Track F / R | r | Tyre | Style | Front overhang | Inner-wheel limit | Bicycle limit | R_min |
|---|---|---|---|---|---|---|---|---|---|---|---|
| sedan | 4.4 × 1.8 | +1.35 / −1.35 | 2.70 | 1.58 / 1.58 | 0.33 | 0.22 | alloy | 0.85 | 42° | 35.5° | 3.79 m |
| hatchback | 4.4 × 1.8 | +1.20 / −1.25 | 2.45 | 1.58 / 1.58 | 0.32 | 0.21 | alloy | 1.00 | 42° | 34.9° | 3.51 m |
| SUV | 4.4 × 1.8 | +1.45 / −1.45 | 2.90 | 1.64 / 1.64 | 0.40 | 0.25 | alloy | 0.75 | 42° | 35.7° | 4.04 m |
| pickup | 4.4 × 1.8 | +1.55 / −1.55 | 3.10 | 1.64 / 1.64 | 0.38 | 0.25 | steel | 0.65 | 42° | 36.0° | 4.26 m |
| taxi | 4.6 × 1.8 | +1.45 / −1.45 | 2.90 | 1.58 / 1.58 | 0.33 | 0.22 | steel | 0.85 | 42° | 35.9° | 4.01 m |
| police | 4.8 × 1.9 | +1.55 / −1.55 | 3.10 | 1.68 / 1.68 | 0.33 | 0.23 | steel | 0.85 | 42° | 35.9° | 4.28 m |
| bus | 10.5 × 2.5 | +2.95 / −3.05 (twin) | 6.00 | 2.16 / 1.90 | 0.50 | 0.34 | heavy | 2.30 | 45° | 40.3° | 7.08 m |
| truck | 7.8 × 2.4 | +2.80 / −1.70 / −2.90 (twin) | 5.10 | 2.02 / 1.84 | 0.46 | 0.32 | heavy | 1.10 | 45° | 39.9° | 6.11 m |
| ambulance | 6.2 × 2.2 | +2.10 / −2.00 | 4.10 | 1.90 / 1.90 | 0.40 | 0.26 | steel | 1.00 | 45° | 39.1° | 5.05 m |
| fire | 9.0 × 2.5 | +3.30 / −1.90 / −3.10 (twin) | 5.80 | 2.14 / 1.90 | 0.50 | 0.34 | heavy | 1.20 | 45° | 40.2° | 6.87 m |

R_min is measured from the turning centre to the vehicle's centre line.

### 11.4 Regression results

- **Golden hashes against v0.5.2.**
  - Method: the v0.5.2 tree was snapshotted before any change. The same hash helper ran on both trees.
  - Each run covers 3 game hours from 06:00 on a Thursday. Every vehicle's state is hashed every 5 game minutes (36 samples), and every person is hashed at the end.

  | City | Traffic hash | People hash | v0.5.2 | 6A |
  |---|---|---|---|---|
  | `miniature` 8×8, 100 % | `379bf468` | `d9d75f3d` | ✓ | ✓ identical |
  | `harbor` 6×6, 100 % | `b2a26e92` | `5d0e4c05` | ✓ | ✓ identical |
  | `alpha` 10×10, 200 % | `dad9fe5e` | `0812fe1a` | ✓ | ✓ identical |

  The hashes are fixed in `tests/vehicle-dynamics.test.ts`. A further test runs one city with the dynamics on and off in the same process and gets identical traffic.
- **Tests:** the 103 existing tests and 33 new ones (21 unit, 12 integration) give **136 in total, all passing**. `tsc --noEmit` is clean.
- **Plausibility** (3 h each in `miniature` and `alpha` 8×8, every tick, every vehicle):
  - no NaN or Infinity;
  - no bicycle angle beyond its limit, and no wheel beyond its own;
  - in every sample with |δ| > 2°, the inner wheel steers more than the outer and the Ackermann identity holds (to 2e-3, in Float32);
  - parked vehicles have straight wheels;
  - wheels never turn on a vehicle that is not driving;
  - roll and pitch stay within 1.25× their limits.
- **Teleports.** Each of these was checked: prev = cur, zero roll and zero dSpin on the tick it happens.
  - every vehicle at construction (parked vehicles and buses placed on their lines);
  - every `parkAt` (arrivals and rescues);
  - a forced bus rescue (re-placed on its line);
  - a forced car rescue mid-turn;
  - `warmUp`.
- **Separation.** No file under `src/simulation` or `src/world` imports `three`.

**What the derived state looks like** (driving vehicles at v > 0.5 m/s, both cities):

| Kind | Bicycle δ p95 / p99 | Inner wheel p99 / max | Roll max | Pitch max | Heave max |
|---|---|---|---|---|---|
| car | 20.1–20.3° / 34.8° | 41.4–41.5° / 42° | 2.3° | 1.9–2.0° | 13–15 mm |
| taxi | 23.6–25.6° / 35.6–35.8° | 41.7–41.8° / 42° | 2.0° | 1.0–2.1° | 7–15 mm |
| police | 26.0–26.1° / 35.8° | 41.9° / 42° | 2.0° | 0.8–1.1° | 5–7 mm |
| bus | 3.3–3.8° / 40.3° | 45° / 45° | 1.9–2.0° | 0.45° | 3 mm |
| truck | 37.8–38.8° / 39.9° | 45° / 45° | 1.8–1.9° | 0.4–0.5° | 3–4 mm |
| ambulance | 35.2° / 39.1° | 45° / 45° | 2.5° | 0.7° | 6 mm |

- As §2.5 predicted, the tightest right turns need more lock than a front-steered vehicle has.
- Trucks and buses sit at their inner-wheel limit through the tightest part of those turns. Cars come within 0.5° of it.
- The wheels then show a turning circle slightly wider than the path. The body still follows the path exactly.
- This is the intended, documented clamp.

### 11.5 Performance

`npm run bench` (Node) was run on the v0.5.2 snapshot and on 6A alternately (A, B, A, B) in one session. The whole-tick averages lie within the run-to-run noise of about ±0.05 ms. For example, at 14×14 stress the traffic tick averaged 0.321 and 0.347 ms on v0.5.2, and 0.388 and 0.304 ms on 6A.

To resolve the overhead itself, a same-process A/B was run on a 14×14 city at 12:30, warmed up for 120 s. It ran two `TrafficSystem`s, one with dynamics on and one off, for 6 alternating rounds of 1,800 ticks:

| 14×14 scenario | Vehicles (driving) | `dynamics.step` per tick | Traffic tick, on − off |
|---|---|---|---|
| Stress: 100 % population, 1.0× traffic | 691 (333) | **0.027 ms** | +0.012 ms (0.336 vs 0.324) |
| Heavy: 260 % population, 1.7× traffic | 691 (470) | **0.034 ms** | +0.031 ms (0.421 vs 0.391) |

Both are within the **≤ 0.06 ms** budget. The cost scales with driving vehicles, about 0.07 µs each. Parked vehicles at rest are skipped.

### 11.6 Deviations from the approved design

1. **The steering limit acts on the inner wheel.**
   - §3.2 clamped the bicycle angle at ±38° (cars) or ±45° (heavy vehicles), then clamped the inner wheel.
   - As implemented, `maxSteer` is the inner road-wheel limit (42° for cars, taxis and police; 45° for buses, trucks, ambulances and fire engines). The bicycle angle is limited to the matching turning-centre curvature: 34.9–36.0° for cars and 39.1–40.3° for heavy vehicles.
   - The inner wheel therefore never exceeds its own limit, and the outer wheel always comes from the same centre, as the 6A brief requires.
2. **The low-speed switch is a blend.** §3.2 switched hard at 0.8 m/s. Here δ_geo and δ_kin are blended linearly between 0.6 and 1.0 m/s, which avoids a step in the target.
3. **Smoothing and rate limit are one update.** The low-pass step is computed first and then rate-limited, instead of two sequential updates. The rate limit is still a hard bound per tick, and a unit test checks it.
4. **Spin is one phase per axle group, taken from the path distance.**
   - Front and rear use the same Δφ = −ds / r; the per-wheel and front-arc differential of §3.3 is left to 6E, where it was already Optional.
   - Tandem axles are in phase by construction.
5. **Spoke blur assumes one tick per frame.** It is stored as smoothstep(0.5, 1.2, |Δφ per tick|), and 6B rescales it by the actual ticks per frame.
6. **Mechanics refinements.**
   - **Length and width** are the simulation footprint for every body. The hatchback, SUV and pickup keep their v0.5.2 axles and wheelbases inside a 4.4 m body: the single source of dimensions §1.4 asked for.
   - **Front tracks.** The SUV and pickup front track is 1.64 m (models: 1.68 and 1.66), so the tyres stay inside the 1.8 m footprint.
   - **Twin rear tyres.** The bus, truck and fire engine have twin rear tyres on a narrower rear track (1.90, 1.84 and 1.90 m).
   - **Ambulance** has single rear tyres.
   - **New fields:** `frontTrack`, `heaveGain` and `heaveMax`. The heave gain is 1.5–2 mm per m/s², capped at 12–15 mm, the "few mm" of §3.4.
   - **Wheel styles** per body are new choices: alloy, steel or heavy.
7. **Interfaces.**
   - `ds` is passed as a `Float64Array`, not a `Float32Array`.
   - `DYN` is a plain `as const` object, not a `const enum`, so it survives isolated-module transpilation.
   - `dynamics` is nullable. With `{ dynamics: false }` it is skipped entirely; this is used by the on/off equality test and the A/B.
   - `warmUp` uses a new `syncPrev()` instead of `snap()`, so traffic that is already flowing keeps its steering.
   - `motion` (yaw rate, a_lat, a_long) is exposed for inspection and tests. It is not part of the 10-field renderer view.

### 11.7 Remaining risks

- **Tightest turns clamp visibly.** In the tightest right turns (2.3 m path radius), heavy vehicles hold full lock while the body yaws faster than that lock implies. Once wheels are visible (6B), the front of a truck will appear to scrub. Options: §2.5 and 6E (junction corner radii), or accept it.
- **Sideways slip is untouched.** The body still slides sideways during pull-in, pull-out and yield moves (§2.5: 0.55–1.05 m/s at p95). With rolling wheels in 6B this may read as skidding until 6D adds lateral yaw.
- **Steering lags slightly.** δ_kin follows the 10-segment turn polyline through a 0.12 s low-pass, so steering trails the body yaw by about 0.1 s. This is invisible at normal speed. It is noticeable only if frames are stepped one at a time.
- **The golden hashes are tied to v0.5.2 behaviour.** Any later intentional traffic change, such as 6D, must update them, and should say so in its report.
- **Float32 view.** Phases are wrapped and stored in Float32 (resolution about 5e-7 rad), which is ample. The internal state is Float64.
- **Benchmark noise.** The Node whole-tick bench cannot resolve a 0.03 ms change. The same-process on/off A/B is the reliable measure and should be reused in 6B–6D.

---

## 12. Phase 6B implementation results

Phase 6B replaces the square box wheels with **circular, separately instanced wheels**. They are positioned from `VehicleMechanics` and steered and spun only from `VehicleDynamics`. It is a rendering change alone. The simulation, the 6A dynamics maths, traffic and pedestrians are untouched: the v0.5.2 golden traffic and pedestrian hashes still pass. There is no suspension, roll or pitch (6C), no change to lateral motion or yaw (6D), and no lighting work.

### 12.1 Audit of the renderer before the change

- **Bodies.** `TrafficView` drew one `InstancedMesh` per (kind, variant) present: up to 10 body draw calls.
  - Each body was a non-indexed box geometry from `VehicleModels`.
  - The wheels were 2r × 2r × 0.3 m boxes baked into it, at hard-coded `±(L/2 − offset)` positions.
  - The lower body box started 0.30–0.45 m above the road, so the top half of every wheel was buried.
- **Pose.** Each frame interpolates `px, pz, phx, phz` → `x, z, hx, hz` and writes a yaw-only matrix.
- **Other instanced meshes.** Contact blobs, headlight pools, and signal poles and lamps.
- **Lifetime.** Everything is disposed through `owned` and `disposeInstances`. On regeneration, `Application` builds a new `TrafficView`; a quality change did not touch it.
- **Every kind's representation:**
  - sedan, hatchback, SUV and pickup (car variants 0–3);
  - taxi and police (the sedan body plus a sign or light bar);
  - bus, truck (cab and box, three axles), ambulance (box and cab) and fire engine (three axles).
  - The wheel positions in the models already matched the 6A mechanics table.
- **Baseline.** The baseline is the Phase 6A tree, snapshotted before any 6B change. The `bench:browser` A/B in §12.6 ran in the same session.

### 12.2 Wheel geometry (`src/renderer/vehicles/WheelGeometry.ts`)

- **One unit wheel, scaled per instance.** It has tread radius 1 and width 1, with the axle along +z and the outer face at +z. Each instance scales it by (r, r, tyreWidth), so one geometry serves every size.
- **Tyre.** A lathe of a cross-section profile around the axle:
  - an inner face;
  - rounded shoulders;
  - a flat tread at exactly radius 1;
  - an outer sidewall down to the bead.

  Every vertex of a ring is at the same distance from the axle, so the tyre is circular at any segment count. A test checks the tread to 1e-6 of r.
- **Rim.**
  - a metal flange lip and an inner barrel, which make a recessed dish;
  - a face with a solid outer band;
  - a band of windows (recessed floor, inner and outer walls, spoke sides) between spokes;
  - a solid inner band;
  - a hub cylinder and cap.
- **Styles** (from `VehicleMechanics.wheelStyle`):
  - **alloy:** bright metal, shallow face, open spokes;
  - **steel:** painted grey disc, vent holes, chrome cap;
  - **heavy:** deep dish, hand holes, protruding dark hub.
- **Spokes.** There are 5 spokes or holes when they divide the segment count, otherwise 4.
- **Materials.** Roughness and metalness are per vertex (`aMat`) in one `MeshStandardMaterial`, so rubber and metal share one draw call.
- **One geometry per style.**
  - Rim ratios differ within a style (alloy 0.60 and 0.62; steel 0.55 and 0.58).
  - The bead, rim, face and hub vertices carry `aRim = 1`. The vertex shader scales them radially by each instance's `iRim = rimRatio / STYLE_RIM[style]`. The tread and sidewall are never scaled.
  - This keeps the wheels to **3 meshes**, one per style.
- **Segments by preset** (triangles per wheel, the same for every style):

  | Preset | Segments | Triangles | Vertices | Geometry size |
  |---|---|---|---|---|
  | Low | 10 | 300 | 468 | 29 KB |
  | Medium | 12 | 344–360 | 526–558 | 32–34 KB |
  | High | 16 | 464 | 706 | 44 KB |
  | Ultra | 20 | 580 | 878 | 54 KB |

- **Spoke blur.** The blur is b = smoothstep(0.5, 1.2, |Δφ per tick| × ticks shown this frame). It fades the rim face to its average colour (`aBlur`) when spokes would alias.

### 12.3 Per-vehicle wheel configurations (`src/renderer/vehicles/WheelLayout.ts`)

All of these come from `VehicleMechanics`. Wheel centre = (axle x, r, ±track/2).

| Vehicle | Wheels | Front (steered) | Rear | Style |
|---|---|---|---|---|
| sedan, hatchback, SUV | 4 | single | single | alloy |
| pickup, ambulance | 4 | single | single | steel |
| taxi, police | 4 | single | single | steel |
| bus | 6 | single, track 2.16 | **twin** pair per side, centred on track 1.90 | heavy |
| truck, fire engine | 10 | single | **twin** pairs on both tandem axles | heavy |

- **Twin tyres** are two separate wheels, one tyre width plus a 4 cm gap apart, centred on the rear track. Both face outwards, so the rims are dished the same way.
- **Twin overhang.** With the 6A rear tracks, the outer twin's sidewall stands **4–6 cm proud of the body side**. The v0.5.2 box wheels stood 4 cm proud.
- **Wheel wells** are cut into the box bodies by `VehicleModels`, from the same layout:
  - Every box overlapping a well volume is split. The volume is axle x ± (r + 0.08), from the ground to 2r + 0.06, outside the well's inner wall.
  - The part left between the wells becomes a dark well liner.
  - On steered axles the inner wall leaves room for the tyre's inner corner at full lock: track/2 − (w/2)·cos δ_max − r·sin δ_max − 4 cm.
  - A test checks that no body vertex lies inside any tyre.
  - The old box wheels are removed. Body triangle counts change slightly: car 160 → 180, truck 190 → 280, fire 210 → 330.

### 12.4 Instancing and articulation (`src/renderer/vehicles/VehicleWheels.ts`)

- **Instancing.** There is one `InstancedMesh` per wheel style with every wheel of the fleet: 3,094 wheels at 14×14.
  - Per-wheel constants (position, radius, width, steering side, flip, axle) are in a `Float32Array`.
  - The owner is an `Int32Array`.
  - `iBlur` and `iRim` are instanced attributes.
- **Per frame**, with no allocation and plain `for` loops:
  1. For each vehicle, interpolate the pose (as the body does), the steering angles lerp(prev, cur, α), the spin φ_prev + α·Δφ, and the blur.
  2. Write each wheel's matrix:

     ```
     M = T(pose) · R_yaw · T(axle x, r, z) · R_y(−δ_side) · R_z(φ_axle) · [R_y(π) for left wheels] · S(r, r, w)
     ```
- **Steering axis.** Steering is about the vertical axis through the wheel centre: a kingpin with zero scrub radius.
- **Spin axis.** Spin is about the wheel's own axle, applied inside the steering rotation, so the two never interfere.
- **Left wheels** are turned 180°, not mirrored, so the determinant stays positive. A test checks this.
- **Steering per wheel.**
  - The front-left wheel uses `steerL` and the front-right uses `steerR`: the 6A Ackermann angles, mirrored by sign for left turns.
  - Rear wheels use 0.
- **Spin per axle.** The front axle uses the front spin and every rear or tandem axle uses the rear spin.
- **Nothing is recomputed.** Steering and spin are read from `TrafficSystem.dynamics` only; with dynamics disabled the wheels stay straight and still.
- **Ground contact.** The wheel centre is at y = r with a horizontal axle, so the lowest tread point touches y = 0 at any steer or spin.
- **Unchanged vehicles are skipped.** A vehicle whose interpolated pose, steering, spin and blur equal what was last written (parked, waiting) keeps its matrices.
  - Writes are skipped per vehicle; the buffer is still uploaded.
  - Teleports are caught because the comparison is against the values last written.
- **Quality.**
  - `TrafficView.setQuality()` swaps the shared geometries for the preset's segment count and disposes the old ones; `Application.applyQuality()` calls it.
  - Wheels cast shadows on **Ultra only**. Below that, the body's shadow and the contact blob ground them.
- **Lifetime.** `TrafficView.dispose()` disposes the wheel meshes, their geometries and the wheel material.

### 12.5 Tests

There are 12 new tests in `tests/vehicle-wheels.test.ts`. All 148 tests pass (136 from 6A plus 12 new); the opt-in L3 measurement file is skipped as before. The 6A golden hashes are unchanged.

- **Layout:** for every kind and variant:
  - wheel counts (4, 6 or 10);
  - axle assignment;
  - centre at the radius;
  - twin spacing and centring;
  - outer and inner tyre faces against the body and wells;
  - only the front axle steers;
  - twin tyres on the bus, truck and fire engine only.
- **Body wells:** no body vertex lies inside any tyre, for every kind and variant.
- **Geometry, for every style and preset:**
  - the tread is exactly circular;
  - the rim edge is at the rim ratio;
  - it fits within the tyre width;
  - every triangle is wound to face its normals;
  - spokes divide the segments evenly;
  - the triangle budget holds.
- **Matrix:**
  - positive steering turns the wheel to the right on both sides, about a vertical axis;
  - no camber, no mirroring;
  - negative spin rolls forwards and positive spin rolls backwards (reverse), the same on both sides and in any heading.
- **City, 300 ticks:**
  - each front wheel's angle relative to the body equals the dynamics' steering for its side, and rear wheels show 0;
  - parked wheels are straight;
  - every wheel is on the road;
  - the inner front wheel always turns more than the outer.
- **Continuity, 600 ticks:**
  - the frame at α = 1 of one tick equals the frame at α = 0 of the next for every wheel that was not teleported;
  - wheels of vehicles that did not move are bit-identical within a tick.
- **Distance:** over 3 s of driving, the summed rendered spin of a rear wheel is −distance / r, and its final phase is the dynamics' phase.
- **One geometry per style:** each instance's rim scale reproduces its mechanics rim ratio; the tread and sidewall are never scaled.
- **Resources:**
  - Three views are built and disposed in turn. Each fires dispose on every wheel mesh, geometry and the material.
  - A quality change frees the old geometries.
  - Wheel shadows are on for Ultra only, and only with shadows on.

### 12.6 Performance

**Browser (`bench:browser`).**
- Setup: 6A dist against 6B dist, alternating A, B, A, B; High; 1600×1000; headless Chrome, vsync off; one fresh browser per scenario.
- Frame values are the mean of two runs; the range across all four 6A runs and all four 6B runs is in brackets.

| Scenario | Frame p50, 6A → 6B (ms) | Frame p99 (ms) | Draw calls | Triangles | Geometries |
|---|---|---|---|---|---|
| 8×8 day | 9.05 → 8.95 | 12.3–14.0 → 12.6–13.8 | 122 → 125 | 1.78 M → 2.28 M | 57 → 60 |
| 14×14 day | 10.05 → 9.7 | 13.0–14.9 → 13.1–14.7 | 188 → 191 | 3.57 M → 5.04 M | 90 → 93 |
| 8×8 night | 8.75 → 8.75 | 12.5–13.3 → 12.6–13.1 | 123 → 126 | 1.77 M → 2.27 M | 58 → 61 |
| 14×14 night | 9.75 → 10.1 | 13.2–14.7 → 13.4–14.4 | 189 → 192 | 3.54 M → 5.01 M | 91 → 94 |

- **Frame time:** frame p50 changes by −0.35 to +0.35 ms, inside the run-to-run noise (±0.9 ms between identical runs). Every p99 is at most 14.7 ms, against a budget of 18 ms.
- **Draw calls:** +3 in the main pass and +0 in the shadow pass on High; +3 in each on Ultra. The budget is +4.
- **Triangles:** +0.50 M at 8×8 and +1.47 M at 14×14, about 475 per wheel. That is more than the §6.2 estimate of 300; the frame time shows the M1 Pro absorbs it.
- **Memory:** the JS heap shows no trend across runs (52–167 MB, the same spread as 6A). The extra GPU memory is three wheel geometries (≤ 54 KB each), plus instance buffers of about 64 B per wheel (≈ 200 KB at 14×14).
- **An earlier build** with 5 wheel meshes (one per style and rim ratio) measured +5 draw calls. The per-instance rim scale brought it to +3.

**CPU, Node:** `VehicleWheels.update` writes 3,094 wheel matrices at 14×14 (691 vehicles, 378 driving) in **0.148 ms per frame** (p95 0.164 ms).

**Leaks:**
- In the browser, 5 alternating regenerations (6×6 and 8×8) left WebGL geometry counts alternating 53/60, with no growth.
- A Low → Ultra → High quality cycle returned to the same count.
- `npm run verify` (load from `file://`, context loss and restore) passes with no errors.

### 12.7 Visual inspection, limitations and deviations

**Inspected** at 1600×1000 with the built file (key screenshots in `snapshots/phase-6b/`):
- a sedan and a hatchback mid right and left turns;
- a car on a straight;
- a parked taxi and SUV;
- a bus at its stop and on the tightest turn;
- a truck on the tightest turn and from behind;
- fire engine, ambulance and police on call;
- a car at night;
- the default isometric view and a 45 m street view.

**Findings:**
- **Circular wheels.** Wheels read as circular tyres with visible sidewalls, rims and hubs, down to the street-level camera. At the isometric overview they are a few pixels, as expected.
- **Steering.** The inner front wheel is visibly more steered in turns. Parked and straight-running wheels are straight.
- **Twins.** The truck and fire-engine twins read as two tyres per side from behind.
- **Tightest turns: full lock and scrub.** On the 2.3 m right turns, buses and trucks hold their inner wheel at 45° while the body yaws faster than that lock allows (§11.4).
  - The outer front wheel at about 35–37° then shows its tread side-on beyond the body side.
  - The wheels point slightly outside the path the body follows, so the front tyres appear to scrub. This is the documented 6A clamp, not hidden.
  - The bus body also sweeps over the sidewalk corner on these turns: the path geometry, unchanged.
- **Rectangular wells.** The wheel wells are rectangular notches in box bodies. Proper arches belong to the 6C bodies.
- **Twin overhang.** The outer twin tyres stand 4–6 cm proud of the body side (§12.3).
- **Pre-existing artefact fixed in passing.** The truck's chassis rail and cab front were coplanar and z-fought (visible as a chequered band under the grille). The rail now stops 3 cm short.

**Known limitations:**
- **Steering axis:** wheels steer about their own centre (zero scrub radius) rather than an inclined kingpin.
- **No contact flattening:** tyres don't flatten at the contact patch.
- **Faceting at the ground:** between vertices the tread chord dips up to r·(1 − cos(π/N)), so wheels can sit up to 6 mm above the road for a moment on High. This is invisible at city scale.
- **Shadows:** wheels cast no shadow below Ultra.
- **No reverse to show:** traffic never reverses, so reverse spin is covered by the tests only.
- **Hatchback, SUV and pickup lengths:** these bodies are still drawn at their v0.5.2 lengths (4.0, 4.6 and 4.8 m), with the mechanics' axles inside them. Unifying body geometry with `VehicleMechanics.length` belongs to 6C.

**Deviations from the §10 plan:**
1. **No `vehicleDetail` switch.** The 6A snapshot served as the A/B baseline instead, which keeps `TrafficView` simpler.
2. **Different module.** The wheel module is `VehicleWheels`, owned by `TrafficView`, rather than a `VehicleInstances` that also redraws bodies. Bodies are 6C.
3. **Draw calls: three styles, not two.** The plan assumed 2 wheel styles; there are three (+3 draw calls), still within the +4 budget.
4. **Wheel shadows on Ultra only**, not High and Ultra, because the shadow pass would double the wheel vertex cost for little visible gain.
5. **Bench script options.** `scripts/bench-browser.mjs` gained `--cities` and `--qualities` filters so the A/B could run at High only.

---

## 13. Phase 6C implementation results

**Bodies, curved wheel arches and visual suspension.** Traffic and pedestrians are unchanged: the v0.5.2 golden hashes pass, and nothing here is read by the simulation. The 6A steering and spin mathematics and the 6B wheels are untouched.

### 13.1 Audit before the change

- **Bodies:** `VehicleModels.vehicleBoxes()` built every body from 5–10 axis-aligned boxes (180–330 triangles), with rectangular wheel wells cut by box subtraction (6B).
- **Body matrix:** `TrafficView.update()` wrote a yaw-only matrix at road level. The interpolated roll, pitch and heave of `VehicleDynamics` (`DYN.Roll/Pitch/Heave`, `prev`/`cur`) were computed every tick but drawn by nothing.
- **Material:** one `MeshStandardMaterial` (roughness 0.42, metalness 0.15) for paint, glass and trim alike; lights through `aEmit` and the `iState` shader.
- **Quality:** body geometry did not depend on the preset; only the wheel segments did (6B).
- **Baseline:** the 6B tree was snapshotted and built for the A/B benchmark and for before/after screenshots with the same script (`snapshots/phase-6c/`).

### 13.2 Files

| File | What |
|---|---|
| `src/renderer/vehicles/BodyGeometry.ts` (new) | Geometry toolkit: profile extrusion with rounded bevels, smooth normals along gentle profile curves, local bevel limits on thin sections, panels on surfaces, surface looks (`LOOK`) and `BODY_DETAIL` per preset. |
| `src/renderer/vehicles/BodyStyles.ts` (new) | One builder per body style, `DESIGN` table of heights, `bodyGeometry(m, detail)`. |
| `src/renderer/vehicles/BodyMotion.ts` (new) | `bodyMatrix()` and `bodyPivot()`: the suspended body transform. |
| `src/renderer/vehicles/WheelLayout.ts` | Arch dimensions: `archDrop`, `archGap`, `archRadius`, `archOpenings`, `pitchPivotX`, `outerTyreFace`. The rectangular-well helpers are gone. |
| `src/renderer/VehicleModels.ts` | The box vehicle builders and well subtraction are retired; `vehicleGeometry(kind, variant, quality)` delegates to `BodyStyles`. Signals, shelters and stop signs unchanged. |
| `src/renderer/TrafficView.ts` | Body matrices with interpolated roll, pitch and heave; per-vertex roughness and metalness (`aMat`); body rebuild on `setQuality`; Low-detail shadow-only casters sharing the body matrices (§13.8); `bodyMeshes`, `shadowMeshes`. |
| `src/renderer/layers.ts` (new), `src/renderer/Lighting.ts` | `SHADOW_ONLY_LAYER`; the key light's shadow camera enables it. |
| `src/simulation/traffic/VehicleMechanics.ts` | Suspension constants only: a softer `S_SOFT` set for the SUV and pickup, and restrained bus roll. No change to steering, wheels or the dynamics code. |
| `tests/vehicle-bodies.test.ts` (new) | 13 tests (§13.7). |
| `tests/vehicle-wheels.test.ts`, `tests/vehicle-mechanics.test.ts` | Updated for the new `vehicleGeometry` signature and the soft-suspension limits. |

### 13.3 Body geometry

**Construction.** Each body is a few side profiles in (x, y) extruded across the width:
- a **lower body** (bumpers to beltline, bonnet and boot) with the wheel openings cut into its underside;
- a **greenhouse**, painted, with tumblehome (narrower at the roof), on which the glass is laid as panels: windscreen and rear window on its sloping walls, side windows on its side faces inset by the pillars;
- separate small parts: bumpers, grilles and slats, lamp housings, mirrors, handles, seams, plates, roof equipment.

**Extruder (`BodyBuilder.extrude`).**
- Both long edges get a quarter-circle bevel (1–3 segments by preset) whose normals turn from the wall to the side face, so edges catch light like a die-cast model rather than a box.
- Profile corners gentler than 35° are shaded smooth (roofs, arches); sharper ones keep a crease.
- The bevel inset is limited locally to 40 % of the material across any thin section (a bonnet over an arch, a pickup bed floor), so the inset outline of the side face never folds over itself. An earlier version without this limit let a side-face triangle of the pickup span its rear arch; the clearance test found it.
- Taper (tumblehome) bends the normals by the inverse transpose of the taper map.

**Surfaces.** Every vertex carries `aMat` (roughness, metalness) read by the vehicle shader: paint 0.32/0.3, glass 0.06/0 (dark, reflecting the environment map), plastic trim 0.72/0, grilles, chrome 0.18/1, bare metal, tread-plate shutters, wheel-well liner 0.95/0, lamps. Paint still takes the per-instance colour (`aPaint`/`iColor`); lights keep the v0.5.2 `aEmit` codes and the `iState` shader, so headlights, brake lights, indicators, hazards, beacons and signs work as before. No new lights or lighting.

**Silhouettes** (`DESIGN` and the style builders; every length, axle and wheel from `VehicleMechanics`):

| Body | Length × roof (m) | Silhouette |
|---|---|---|
| Sedan | 4.45 × 1.44 | Raked bonnet, three-box greenhouse, separate boot deck, painted bumpers. |
| Hatchback | 4.36 × 1.47 | Trimmed 4 cm at the front and 5 cm at the rear of its 4.4 m footprint (within the 0.1 m bound). Long roof ending 0.5 m ahead of the tail over a raked tailgate, rear quarter window, roof spoiler (High+). |
| SUV | 4.45 × 1.86 | High sill (0.42 m), upright screen and tailgate, black cladding and fender flares, roof rails (Medium+), skid plate (High+). |
| Pickup | 4.46 × 1.74 | Single cab with rear window; open bed with walls, bulkhead, tailgate and a dark floor; chrome grille and step bumper. |
| Taxi | 4.65 × 1.64 | Sedan body, lit roof sign, checker band (squares from High). |
| Police | 4.87 × 1.63 | Sedan body, blue livery band, lightbar, push bar (Medium+). |
| Ambulance | 6.27 × 2.91 | Van cab with short bonnet, tall patient module, red band, rear-door windows and side window, four corner beacons. |
| Bus | 10.56 × 3.31 | Low floor, glazed bays over a dark window band, two double doors on the kerb side, big windscreen, destination sign, roof units. |
| Truck | 7.87 × 3.35 | White cab-over cab with roof deflector, chassis rails, cargo box above the tandem, flat mudguards, side guards and fuel tank. |
| Fire engine | 9.07 × 3.14 | Red crew cab, compartment body with roller shutters, white stripes, ladder and roof lockers, tread-plate mudguards. |

A test checks that every body's side profile differs from every other by at least 10 cm somewhere.

### 13.4 Wheel arches

- **Openings.** One per axle; a tandem (truck, fire engine) gets one long opening: half circles over both axles joined by a straight top (`archOpenings`). The underside of the profile follows them, so the arch is part of the body outline and its edge is bevelled like every other edge.
- **Radius** about the wheel centre: `archRadius = r + archGap`, with
  `archGap = max(4.5 cm, archDrop + 2 cm + 0.5 cm + lock lift)` and
  `archDrop = heaveMax + max(pitch lever · sin pitchMax, outer tyre face · sin rollMax)`.
  The pitch lever is the distance from the pitch pivot (midway between the steered and rear reference axles) to the axle, plus 0.15 R for the arch ahead of the axle, plus the tread corner a steered tyre swings forwards at full lock.
- **Vertices on the circumscribed circle.** The arch polygon's vertices lie on the circle that circumscribes it, so no chord cuts inside the arch radius (at Low that chord was 8 mm inside).
- **Liners.** Inside every opening a dark liner block fills the body between the inner tyre faces (`wellInner`, unchanged from 6B), so the arches show a dark well, not the street through the car.
- **Heavy vehicles.** Twin tyres sit under flares (bus), flat mudguards (truck) or tread-plate guards (fire engine) that reach 2.5–3 cm past the outer tyre face, which covers the 4–6 cm twin overhang noted in 6B.

| Body | r (m) | Arch gap front / rear (m) |
|---|---|---|
| Sedan | 0.33 | 0.100 / 0.089 |
| Hatchback | 0.32 | 0.095 / 0.085 |
| SUV | 0.40 | 0.116 / 0.104 |
| Pickup | 0.38 | 0.120 / 0.108 |
| Taxi | 0.33 | 0.103 / 0.093 |
| Police | 0.33 | 0.108 / 0.096 |
| Ambulance | 0.40 | 0.108 / 0.095 |
| Bus | 0.50 | 0.118 / 0.102 |
| Truck | 0.46 | 0.108 / 0.081, 0.105 (tandem opening uses the larger) |
| Fire engine | 0.50 | 0.116 / 0.087, 0.112 (tandem opening uses the larger) |

The gaps are 8–12 cm, a little more than a real car at rest (5–8 cm), because the arches must clear the tyres by 2 cm at the dynamics' roll and pitch limits (§10 acceptance). They are sized from those limits, not hand-tuned.

### 13.5 Suspension, roll, pitch and heave

- **Inputs:** only `VehicleDynamics` (`prev`/`cur` Roll, Pitch, Heave), interpolated with the frame's α like the pose. The renderer computes no dynamics of its own and adds no state.
- **Body matrix** (`bodyMatrix`): `T(x, heave, z) · R_yaw · T(p) · R_x(roll) · R_z(−pitch) · T(−p)`, pivot p = (pitch pivot x, roll-centre height from the mechanics). Positive roll leans the roof right, positive pitch dives the nose, heave lowers the body.
- **Wheels:** keep their 6B matrices, centred at y = r on the road. The body moves over them, so the arch gaps open and close (compression and rebound) while the tyres stay in contact; nothing moves the whole vehicle vertically.
- **Damping and rest:** the 6A springs (ζ 0.55–0.7) give damped, non-oscillating motion; parked and stopped vehicles settle to exactly zero (test).
- **Vehicle-specific constants** (in `VehicleMechanics`, the only place):

| Class | f (Hz) | ζ | Roll gain (°/(m/s²)) / max | Pitch gain / max | Heave max (m) |
|---|---|---|---|---|---|
| Cars (sedan, hatchback) | 1.5 | 0.6 | 0.55 / 2.5° | 0.30 / 2.0° | 0.015 |
| SUV, pickup (new `S_SOFT`) | 1.35 | 0.55 | 0.65 / 3.0° | 0.35 / 2.3° | 0.018 |
| Taxi, police | 1.6 | 0.6 | 0.5 / 2.5° | 0.30 / 2.0° | 0.015 |
| Bus (roll restrained) | 1.1 | 0.7 | 0.45 / 1.8° (was 0.6 / 2.0°) | 0.20 / 1.2° | 0.012 |
| Truck, fire engine | 1.2 | 0.7 | 0.5 / 2.0° | 0.20 / 1.2° | 0.012 |
| Ambulance | 1.3 | 0.65 | 0.6 / 2.5° | 0.25 / 1.5° | 0.015 |

  The 6A mechanics test capped every vehicle at 2.5° roll and 2° pitch; it now allows 3.0° and 2.3° for the SUV and pickup only.
- **No road irregularities** are represented (the road is flat), so heave comes only from braking and acceleration.

### 13.6 Quality presets (`BODY_DETAIL`)

| Preset | Bevel segments | Arch segments (per half circle) | Small parts |
|---|---|---|---|
| Low | 1 | 8 | Silhouette, arches and liners, glass, bumpers, grille, all lamps, livery, flares and mudguards. |
| Medium | 1 | 10 | + mirrors, roof rails, push bar, roof equipment, cladding, checker band, side guards and fuel tank. |
| High | 2 | 12 | + door seams, handles, grille slats, shutter grooves, ladder rungs, spoiler, bed ribs. |
| Ultra | 3 | 16 | + number plates, wipers, side reflectors. |

Triangles per body: sedan 1,042 / 1,374 / 2,174 / 3,482; bus 1,294 / 1,692 / 2,776 / 4,524; fire engine 1,594 / 2,338 / 4,082 / 6,390 (Low / Medium / High / Ultra). `TrafficView.setQuality` rebuilds each body geometry, moves the instance attributes across and disposes the old geometry.

### 13.7 Tests

`tests/vehicle-bodies.test.ts`, 13 tests:
- **Dimensions:** every body at every preset within its footprint (±5 cm at each end) and within 0.1 m of its overall length (hatchback 4.360–4.366 m), symmetric, off the ground; the main body (Low, no mirrors) within the width; class height ordering (SUV and pickup above the sedan, bus > 3 m, truck > 3.3 m).
- **Distinct silhouettes:** pairwise side-profile difference ≥ 10 cm.
- **Essentials at every preset:** paint, glass, all four lamp kinds, beacons and signs where expected; triangles never fall as detail rises; unit normals.
- **Arch dimensions:** gap ≥ drop + 2 cm, radius = r + gap, ≤ r/3; tandems share an opening; lip vertices on the arch circle on both sides.
- **Clearance:** sampled points on every triangle stay ≥ 2 cm from every tyre at rest, at full lock either way, and at ±roll max and ±pitch max with heave max (Low, High, Ultra).
- **Clearance in traffic:** the worst roll/pitch/heave combinations of a 3 h city run (per body and corner) keep 2 cm.
- **Body matrix:** rigid (det 1), pivot fixed, roll and pitch signs.
- **Vehicle-specific suspension:** SUV and pickup softer than the sedan; bus roll restrained.
- **Rendering the dynamics:** 900 ticks through `TrafficView`: roll and pitch within their limits, parked bodies exactly level, wheel centres on the road, last frame of a tick equals the first of the next (< 10⁻⁶).
- **Determinism:** the same city draws identical body matrices.
- **Resources:** quality changes replace and dispose every body geometry, keep the instance attributes, triangles rise Low → Ultra, dispose frees all.
- **Shadow casters:** one Low-detail caster per body mesh, on the shadow-only layer (invisible to a layer-0 camera, visible to the shadow camera), sharing the body's instance matrix; the detailed body casts nothing; `setShadowCasting` and dispose cover them; they don't change with the preset.

### 13.8 Performance

**Browser (`bench:browser`).**
- **Setup:** the 6B dist was compared with the 6C dist at High, 1600×1000, in headless Chrome with vsync off, using one fresh browser per scenario.
- **Sessions:** two controlled sessions, at 8×8 and at 14×14. Each interleaved 6B, then 6C without the shadow casters below, then 6C as shipped, and repeated the sequence twice.
- **Excluded data:** two earlier uncontrolled A/B sessions (4 runs each) gave the same picture, but they ran at different times with different background load, so they are not tabulated.
- **Slow-state episodes:**
  - Occasionally a whole scenario runs in a slow state: p50 13–15 ms, p99 about 30 ms, with the CPU frame time inflated too (GPU back-pressure).
  - These are left out of the means below and counted separately. A value marked * is the one remaining run.
  - Every slow run from all four sessions, including the two uncontrolled ones, is listed in full after the table. None is discarded.

| Scenario | Frame p50 (ms): 6B / 6C without shadow casters / **6C** | p95 | p99 | Triangles |
|---|---|---|---|---|
| 8×8 day | 8.7 / 8.9 / **8.6** | 10.5 / 10.6 / **9.9** | 12.2 / 12.6 / **12.2** | 2.28 M / 3.47 M / **3.12 M** |
| 8×8 night | 8.6 / 10.0 / **10.6** | 9.8 / 12.6 / **13.2** | 12.1 / 14.6 / **14.8** | 2.28 M / 3.46 M / **3.12 M** |
| 8×8 rain | 9.0 / 9.2 / **slow ×2** | 10.4 / 12.4 / – | 12.4 / 14.6 / – | 2.28 M / 3.46 M / **3.12 M** |
| 8×8 heavy rain | 8.8* / 8.9 / **10.8** | 10.1* / 9.9 / **13.0** | 12.4* / 12.7 / **14.9** | 2.27 M / 3.46 M / **3.11 M** |
| 8×8 events | 8.4 / 8.7 / **9.4*** | 9.6 / 10.1 / **13.9*** | 12.2 / 12.8 / **15.3*** | 2.20 M / 3.38 M / **3.03 M** |
| 14×14 day | 9.6 / 11.1 / **10.8*** | 10.6 / 12.9 / **13.3*** | 13.1 / 14.4 / **14.7*** | 5.05 M / 8.44 M / **7.45 M** |
| 14×14 night | 9.7 / 11.4* / **10.7*** | 10.4 / 15.7* / **12.3*** | 12.9 / 16.8* / **13.9*** | 5.01 M / 8.41 M / **7.42 M** |
| 14×14 rain | 9.8 / 11.7* / **10.9** | 10.9 / 13.6* / **12.6** | 13.1 / 15.1* / **14.1** | 5.04 M / 8.44 M / **7.45 M** |
| 14×14 heavy rain | 9.9 / 11.4* / **11.0** | 10.9 / 13.3* / **12.6** | 13.2 / 14.8* / **14.2** | 5.04 M / 8.44 M / **7.45 M** |
| 14×14 events | 9.6 / 11.0* / **10.6** | 10.6 / 13.1* / **12.1** | 13.4 / 14.3* / **14.2** | 4.92 M / 8.33 M / **7.34 M** |

- **Frame time:** the mean p50 outside slow episodes was:

  | City | 6B | 6C without shadow casters | 6C |
  |---|---|---|---|
  | 14×14 | 9.7 ms | 11.3 ms | **10.8 ms (+1.1 ms)** |
  | 8×8 | 8.7 ms | 9.1 ms | **9.9 ms** |

  The 14×14 cost is within the §10 budget of +1.5 ms. At 8×8 the three builds differ by less than the scenario-to-scenario spread (6C's 8×8 night ran 9.1 and 12.2 in its two runs).
- **p99:** outside slow episodes, every 6C p99 is at most 15.3 ms, except one 8×8 heavy-rain run at 16.9 ms (6B at most 13.5 ms). The 8×8 budget of 16.7 ms is met in normal running but not in slow episodes.
- **Slow episodes** (whole scenario at p99 ≥ 20 ms) happened in:

  | Build | Scenario runs |
  |---|---|
  | 6B | 1 of 20 |
  | 6C without shadow casters | 4 of 20 |
  | 6C | 5 of 20 |

  6B is not immune (8×8 heavy rain, p99 32 ms), so the trigger is at least partly the machine. Heavier GPU load makes these episodes more frequent. The cause was not isolated; GPU timer queries would be the next step.
- **Every slow-state run** (frame p99 ≥ 20 ms; all values in ms):
  - Sessions A (evening) and B (midnight) were the uncontrolled runs with both cities: 6B and 6C were alternated, two rounds each.
  - Session A's 6C was built before the shadow casters; session B's 6C had them.
  - Sessions C (14×14) and D (8×8) are the controlled sessions tabulated above.

  | Session | Build | Scenario | p50 | p95 | p99 | CPU p50 |
  |---|---|---|---|---|---|---|
  | A | 6B | 14×14 events | 14.0 | 17.1 | 32.5 | 13.6 |
  | B | 6B | 14×14 events | 11.9 | 17.0 | 33.9 | 11.8 |
  | B | 6B | 14×14 events | 13.2 | 16.9 | 29.7 | 13.0 |
  | B | 6C | 14×14 night | 13.1 | 17.2 | 31.8 | 12.8 |
  | B | 6C | 14×14 rain | 11.0 | 15.6 | 27.6 | 10.8 |
  | B | 6C | 14×14 rain | 12.7 | 16.6 | 26.9 | 12.4 |
  | B | 6C | 14×14 heavy rain | 13.3 | 20.3 | 33.5 | 13.2 |
  | B | 6C | 14×14 heavy rain | 13.7 | 28.9 | 33.6 | 13.5 |
  | B | 6C | 14×14 events | 10.9 | 17.9 | 33.7 | 10.8 |
  | C | 6C | 14×14 day | 12.9 | 17.2 | 32.6 | 12.7 |
  | C | 6C | 14×14 night | 13.7 | 17.8 | 33.3 | 13.6 |
  | C | 6C without shadow casters | 14×14 night | 11.4 | 17.1 | 32.0 | 11.2 |
  | C | 6C without shadow casters | 14×14 rain | 14.5 | 33.1 | 34.7 | 14.7 |
  | C | 6C without shadow casters | 14×14 heavy rain | 13.4 | 17.2 | 29.9 | 13.1 |
  | C | 6C without shadow casters | 14×14 events | 12.0 | 16.6 | 29.9 | 11.7 |
  | D | 6B | 8×8 heavy rain | 14.7 | 16.8 | 32.3 | 14.4 |
  | D | 6C | 8×8 rain | 13.8 | 16.4 | 30.4 | 13.5 |
  | D | 6C | 8×8 rain | 13.5 | 16.4 | 27.6 | 13.2 |
  | D | 6C | 8×8 events | 13.2 | 16.1 | 29.8 | 13.0 |

  Counts per session (slow runs / scenario runs):

  | Session | 6B | 6C without shadow casters | 6C |
  |---|---|---|---|
  | A | 1/20 | 0/20 | – |
  | B | 2/20 | – | 6/20 |
  | C | 0/10 | 4/10 | 2/10 |
  | D | 1/10 | 0/10 | 3/10 |

  In total: 6B 4 of 60 scenario runs, 6C 11 of 40, 6C without shadow casters 4 of 40. The slow runs sit at p99 26.9–34.7 ms.
- **Hatchback correction.** The benchmarks ran with the earlier 4.11 m hatchback. The final 4.36 m hatchback has the same triangle count on every preset (1,036 / 1,368 / 2,276 / 3,676, checked), so the figures above stand.
- **Draw calls:** unchanged: 125–128 at 8×8 and 191–194 at 14×14 in both builds. The bodies replace the box bodies one for one, and the shadow casters replace the bodies' own shadow draws.
- **Triangles** (`renderer.info`, main and shadow pass):

  | City | Body triangles, main pass (High) | Scene total 6B → 6C |
  |---|---|---|
  | 8×8 | 0.62 M | 2.28 M → 3.12 M (+0.84 M) |
  | 14×14 | 1.83 M | 5.04 M → 7.45 M (+2.41 M) |

  Without the shadow casters it would be +1.19 M and +3.40 M.
- **Geometries:** +10 (93 → 103 at 14×14), the position-only shadow geometries.
- **Memory:**
  - Body geometries take 52 B per vertex: about 4.6 MB for the ten bodies on High (7.4 MB on Ultra), plus 0.5 MB for the shadow geometries.
  - Instance buffers are unchanged, because the shadow casters share the body matrices.
  - The JS heap shows no trend: 136–182 MB at 14×14 for both builds.

**Shadow casters.** The detailed bodies draw only for the camera. Each body's shadow is cast by a second instanced mesh:
- It holds the Low-detail body (positions only, the same silhouette and arches) on `SHADOW_ONLY_LAYER`. The key light's shadow camera renders that layer; the main camera does not.
- It shares the body's `instanceMatrix` attribute, so there are no extra uploads or matrix writes.

Before and after screenshots of the showcase show no visible difference. At 14×14 the shadow casters save 1.0 M triangles and 0.5 ms of p50. At 8×8 they made no measurable difference. They don't change with the quality preset.

**CPU, Node** (14×14, 691 vehicles):
- `TrafficView.update`, which now writes the suspended body matrices, takes 0.26 → **0.35 ms** p50 per frame (p95 0.31–0.34 → 0.43–0.46 ms).
- The extra work is the roll, pitch and heave interpolation and the rigid-body matrix: about 0.13 µs per vehicle.
- Nothing is allocated per frame. `VehicleWheels.update` is unchanged at 0.08 ms.

**Leaks** (built file, in the browser):
- Six alternating regenerations (6×6 and 8×8) left the WebGL geometry count alternating 63/70, with no growth.
- A Low → Ultra → High → Low → High quality cycle returned to 70 geometries and 19 textures.
- The tests check that every replaced body geometry, every shadow geometry and the instance meshes are disposed.
- `npm run verify` passes.

### 13.9 Visual inspection, limitations and deviations

**Inspected** at 1600×1000 with the built file. The same 30-view script ran against the 6B build and the 6C build (`snapshots/phase-6c/`, 01–30; 31–33 add the hatchback's front, three-quarter and rear three-quarter views after the length correction):
- every class front, rear, side and three-quarter;
- a car and an SUV mid turn and under braking, a car accelerating;
- parked vehicles, a bus at its stop, a truck and bus at full lock;
- the emergency vehicles on call;
- night, rain, the street-level view and the isometric overview.

**Findings:**
- **Distinct classes.** Every class reads at a glance, including at the isometric overview. Before 6C the sedan, taxi and police differed only in colour and roof boxes; the hatchback, SUV and pickup only in box heights.
- **Arches.** Curved, bevelled arches with dark liners frame every wheel. Tandems show one long opening; twin tyres stay under the flares and mudguards (the 6B twin overhang is covered).
- **Suspension.** Roll in turns is visible on cars (about 2°) and stronger on the SUV and pickup; braking dive is visible (an SUV at 1.4° pitch); acceleration squat is subtle. Bus roll is restrained, trucks barely move. The arch gap visibly opens on the outside of a turn and closes on the inside, with the tyres on the road. Parked and waiting vehicles are level, with no jitter.
- **Materials.** Glass reflects the sky and reads as glass; chrome bumpers and grilles catch highlights; trim, liners and tyres are matte. Brake lights, indicators, hazards, beacons and signs work as in 6B, day and night.
- **Full lock.** On the tightest right turns the bus and truck still show the 6A/6B tread scrub (§12.7). It is not hidden: the arches clear the tyre at full lock, and the paths and wheel articulation are unchanged.

**Hatchback length (final acceptance correction).** The hatchback was first drawn 0.35 m short (4.11 m). It is now trimmed 4 cm at the front and 5 cm at the rear of its 4.4 m footprint: **4.360–4.366 m** over the bumpers on every preset, within the 0.1 m bound.
- To keep the hatchback look with the longer rear overhang, the roof now ends 0.5 m ahead of the tail instead of 0.32 m, so the tailgate glass is raked rather than upright.
- Axles, wheelbase, wheels, `VehicleMechanics`, arches and clearances are unchanged.
- The other nine classes are byte-identical on all presets.
- Checked from the front, side, three-quarter and rear three-quarter (`04`, `31`–`33`).

**Known limitations:**
- **Slow-state episodes.** Occasionally a whole benchmark scenario runs at p99 27–34 ms (p50 11–15 ms): 11 of 40 scenario runs for 6C against 4 of 60 for 6B (§13.8, every run listed). The cause was not isolated. The trigger is at least partly the machine (6B has them too), and the extra GPU load of 6C makes them more frequent. The 8×8 p99 ≤ 16.7 ms criterion holds in normal running, but not in these episodes.
- **Increased triangle count.** About 1.8 M body triangles in the main pass at 14×14 High (2.2–4.1 k per body on High, against 0.2–0.3 k for the box bodies). The scene goes from 5.04 M to 7.45 M triangles with the shadow casters, which costs +1.1 ms p50, within budget. Indexed geometry and a distant LOD are not part of 6C.
- **Dark bus windows; no interiors.** Bus glass reads very dark against the dark window band; the bays are distinguishable mainly by their pillars. All windows are opaque dark glass, with no seats or drivers.
- **No road-induced heave.** The road is flat, so heave comes only from braking and acceleration.
- **Tight-turn tyre scrub** inherited from 6A/6B. On the tightest right turns, the bus and truck hold full lock while the body yaws faster than that lock allows, so the front tyres appear to scrub (§11.4, §12.7). It is not hidden.
- **Arch gaps of 8–12 cm**, a little more than a real car at rest, because the arches are sized to clear the tyres by 2 cm at the roll and pitch limits.
- **Snapshots** take 20 MB (33 full-size PNGs).

**Deviations from the §10 plan:**
1. **No `vehicleDetail` switch**, as in 6B: the 6B build served as the A/B baseline.
2. **Soft suspension limits.** The SUV and pickup exceed the 6A caps of 2.5° roll and 2° pitch (3.0° and 2.3°); the 6A mechanics test now allows that for them only.
3. **Arch gaps of 8–12 cm**, against the §8 target of arches 2–4 cm larger than the tyre. The §10 acceptance (2 cm clearance at the roll and pitch limits) requires the larger gap once the body's movement at the arch is counted.
4. **Hatchback length: corrected.** The first 6C version drew the hatchback 0.35 m short, outside the 0.1 m bound. The final acceptance correction brought it to 4.36 m (above). Every body is now within 0.1 m of its footprint length, which the dimensions test checks.
5. **Triangles above the §6.2 estimate** (400–700 per body): 1.0–1.8 k on Low and 2.2–4.1 k on High. The detail the brief asks for (bevels, seams, handles, mirrors, lamp housings) costs more than the estimate assumed; §13.8 shows the frame cost.
6. **Bodies are extruded side profiles, not lofted sections.** Plan-view rounding is limited to the bevelled edges and the greenhouse taper; noses are not curved in plan.
7. **Shadow-only casters (not in the plan).** Bodies cast their shadow from the Low-detail body on a shadow-only layer (§13.8), which keeps the 14×14 cost within budget. It adds 10 small geometries and a render layer, and `Lighting` enables that layer on the key light's shadow camera.

## 14. Phase 6D implementation results

**Yaw, lateral motion and cornering.** Vehicles are now drawn with a kinematic **render pose**:
- the front axle follows the lane;
- the rear axle trails the front axle without slipping sideways;
- lateral moves swing the body about its rear axle.

The render pose is derived state in `VehicleDynamics`, computed after each traffic tick from the same path and offsets the traffic system uses. The traffic pose (`x, z, hx, hz`), IDM, routes, reservations and every traffic decision are unchanged. **The v0.5.2 golden hashes pass unchanged.**

### 14.1 Investigation: the pipeline and the two root causes

**Pipeline before the change.**
1. `TrafficSystem.updatePose` places the front bumper at `pointAt(edge, s, lat·2.3)`. It places the rear bumper at `pointAt(…, s − length, …)`, walking back over `prevEdge`/`prevEdge2`.
2. The heading is the bumper chord, and the centre is the bumper midpoint.
3. `VehicleDynamics.step` derives steering, spin and the springs from that pose.
4. `TrafficView`, `VehicleWheels` and `WeatherView` each interpolate `px…phz → x…hz` with α and draw the body and wheels from it.

That pose was the drawn pose.

**Measurement.** Probe: 3 game hours, `miniature` and `alpha` at 8×8, every tick, driving vehicles at more than 1 m/s.

**Root cause 1: rear-wheel yaw in turns.**
- **Measurement:** the rear axle of the drawn pose moved sideways at a slip angle of p95 27–41° and max 33–48° in turns, against about 2° on straights.
- **Cause:** the chord pose keeps both bumpers on the lane. In a turn the body therefore rotates about a point near its rear bumper (the instantaneous centre lies on the rear bumper's normal), so the rear axle, ahead of that point, is carried sideways at ω × its distance.
- **What was ruled out:** the rear wheels themselves were correct. In `VehicleWheels` they have no steer (`L_STEER = 0`), share the body yaw and use `R_y(−steer)·R_z(spin)`, and twin tyres share one transform. The rear wheels looked yawed because the axle they are fixed to crabbed.
- **Conclusion:** the defect was in the pose, not in the wheel transforms.

**Root cause 2: general sliding.**
- **Cause:** the lateral blends (pull-out over 7 m, pull-in over 9 m, bus stop to 0.85 over 12 m, yield `yieldT·0.9`) apply the same offset to both bumpers. The body therefore translates sideways without turning, sustaining about 26° of slip through every pull-in and pull-out.
- **Measurement:** body-centre slip p95 0.6–1.1 m/s (§2.5: 0.55–1.05).
- **Two traffic-side steps the drawn pose copied:**
  - **Bus stop departure:** a bus dwelling at `lat 0.85` departs at `lat 1`, a 0.35 m step in one tick.
  - **First tick:** a bus placed on its line jumps 0.5–1.2 m on its first tick.

**A pure tractrix including the offset was rejected.** The probe also tested letting the rear axle trail a front point that includes `lat`:
- it would need p99 steering of 35–56°, beyond the clamp in 1–4 % of samples;
- it leaves a parked car 0.6 m and 14° off its slot at the end of the 9 m pull-in.

So lateral moves need their own rule.

### 14.2 Model as implemented (`VehicleDynamics`, Phase 6D block)

For each driving vehicle, every tick:

1. **Base pose (lane centre).**
   - The front axle `F` is the lane-centre point an overhang behind the front bumper: `pathPoint(v, frontOverhang)`, lat 0, walking `prevEdge`/`prevEdge2`.
   - The base rear axle trails it as a tractrix: `e = normalize(F − R)`, `R = F − L·e`.
   - The rear axle therefore only ever moves along `e`.
2. **Lateral offset at the rear axle.**
   - `y = lat·PARK_OFFSET`, plus any carried gap (step 4), is applied at the rear axle along the base normal.
   - The body yaws by `ψ = atan(dy/ds)`, clamped to ±0.5 rad.
   - ψ changes no faster than 1.2 rad/s **and** no faster than `|ds|·κ_max`, the vehicle's tightest curvature. A body cannot turn faster than its steering allows over the distance it rolled.
   - The rear axle rides the lateral profile without slipping and the nose leads. When the profile is flat, ψ = 0 and the pose equals the traffic pose.
3. **Render pose.** `H = rotate(e, ψ)`, `C = R + y·n − rearRefX·H`. Stored as `DYN.X, Z, HX, HZ` (the `cur`/`prev` stride goes from 10 to 14).
4. **Continuity.** A restart that is not a teleport (a bus leaving its stop, the first tick) and any lateral step steeper than the traffic's blends (more than 0.1 m plus the distance rolled, per tick) do not jump. The gap between the drawn and the traffic offset is carried and let out along a smoothstep of length `max(4 m, √(6·|gap|/κ_max))`, so its curvature stays within the steering.
5. **Steering.**
   - The target is the angle from `H` to the render front axle's displacement, sign-flipped in reverse.
   - It is held when the front axle moved less than 1e-5 m, clamped at the inner wheel's limit, low-passed (τ 0.12 s) and rate-limited.
   - Ackermann is unchanged.
6. **Spin.** Front and rear spin come from each axle's own travelled distance (`DSpinF`, `DSpinR`), so in a turn the rear wheels roll less (ratio ≈ cos δ).
7. **Yaw rate and lateral acceleration** for the springs come from the render heading.

**Edge cases.**
- **Stopping:** when the vehicle is not driving, the pose and wheel are held.
- **Teleports:** `snap()` (park, placement on a bus line, rescue) copies the traffic pose with `prev = cur`.
- **Restart after a teleport:** starts from the traffic heading.
- **Reverse:** the tractrix runs backwards and the rear axle still does not slip.
- **Spawn:** the constructor copies the traffic pose.

**Renderers.**
- `RenderPose.vehiclePose()` interpolates the render pose, falling back to the traffic pose when dynamics are off.
- Body, contact blob, headlight pool, wheels and wet-road glints all read it, so every part of a vehicle stays together.
- Nothing is allocated: preallocated scratch pose objects, and `forEach` / `arr.set([...])` replaced by indexed writes.

**Unchanged:** `TrafficSystem`, `TrafficNetwork`, `Vehicle`, `VehicleMechanics`, routes, junction geometry, wheelbase, steering limits, Ackermann, dimensions, arches, twin tyres and suspension.

### 14.3 Files

| File | Change |
|---|---|
| `src/simulation/traffic/VehicleDynamics.ts` | Render pose (tractrix base, rear-axle lateral offset with curvature-limited yaw, continuity carry); steering from the render front axle's motion; per-axle spin; `DYN.X/Z/HX/HZ`, stride 14; `LAT_YAW_MAX`, `LAT_YAW_RATE`, `LAT_CARRY_LEN` exported. Still pure TypeScript with no three.js and no allocation in `step()`. |
| `src/renderer/vehicles/RenderPose.ts` (new) | `vehiclePose(traffic, v, α, out)`. |
| `src/renderer/TrafficView.ts` | Body, blobs and headlight pools from the render pose; per-frame allocations removed (`flatMatrix`, reused `Color`). |
| `src/renderer/vehicles/VehicleWheels.ts` | Wheels from the render pose. |
| `src/renderer/WeatherView.ts` | Wet-road glints from the render pose, with no per-frame arrays. |
| `tests/support/pathRig.ts` (new) | A recorded lane made of exact arcs, with a vehicle driven along it by distance and heading change, and the chord traffic pose. |
| `tests/vehicle-yaw.test.ts` (new) | 14 tests (§14.4). |
| `tests/vehicle-mechanics.test.ts` | 6A rig ported to the path rig. Circle steering is now `asin(L/R)` (the lane is the front axle's circle). The standstill test now holds the wheel mid-turn instead of snapping straight. The over-tight test uses a lane 15 % tighter than each vehicle's front-axle minimum. |
| `tests/vehicle-wheels.test.ts` | Steering checked against the render heading; stillness judged on the render pose and both spins. |

### 14.4 Tests

`tests/vehicle-yaw.test.ts` adds 14 tests. Most run on the path rig, where the expected values are exact circle geometry.

| Area | What is checked |
|---|---|
| Straight | The drawn pose equals the traffic pose, heading fixed, steering 0, no rear slip. |
| Gentle curve (car R 40 m), tight curve (car R 8 m), bus R 14 m | The front axle is on the lane circle (to 1e-4 m), the rear axle on √(R² − L²), rear slip < 0.2°, yaw per tick = ds/R, steering asin(L/R). |
| 90° turn: car, taxi, truck, bus, fire engine | Steering winds in monotonically on entry and stays within its rate and the inner-wheel clamp; it takes at least half the lock. Yaw per tick ≤ ds·κ_max (no jumps), rear slip < 0.2°. 60 m out: wheel centred, body along the exit lane. |
| Stop mid-turn | Pose, wheel and yaw rate held exactly, spin 0; moving off continues without a jump. |
| Reverse | Rear axle still without slip, both axles roll backwards, the body stays with the lane. |
| Rear wheels | Rear/front spin = cos δ in a steady turn (to 0.01); every mechanics entry steers only its front axle. |
| Pull-in: car, taxi, truck | Body yaw > 5° and ≤ 0.5 rad; rear slip < 2° (truck < 6°); settles parallel, exactly on the traffic pose. |
| Lateral step (bus leaving its stop) | No drawn jump (< 2 cm on the step tick, < 5 cm per tick after); ends on the traffic pose, parallel. |
| Spawn, teleport (`snap`) | The pose starts as, or jumps to, the traffic pose with prev = cur. |
| City, `miniature` and `alpha` 8×8, 2 min each | No NaN, no drawn jump (< 3° and < 0.7 m per tick outside teleports), parked pose = traffic pose (Float32-exact), within 1.8 m of the traffic pose. Rear slip in turns p99 < 1.5° and max < 3° (measured: 0). |

**Updated tests:**
- `tests/vehicle-mechanics.test.ts`: 21 tests, ported to the path rig (`tests/support/pathRig.ts`).
- `tests/vehicle-wheels.test.ts`: front wheels at their Ackermann angle and rear wheels at 0 relative to the **render** heading, every tick, in a running city; stillness and continuity across ticks.

**Results:**
- `npm test`: 175 passed, 1 skipped.
- Typecheck clean.
- Golden hashes unchanged: `miniature` 8×8 `379bf468`/`d9d75f3d`, `harbor` 6×6 `b2a26e92`/`5d0e4c05`, `alpha` 10×10 at 200 % `dad9fe5e`/`0812fe1a`.
- Dynamics on and off give identical traffic hashes, and the same seed gives the same dynamics state.

### 14.5 Before and after, measured

**Setup.** `miniature` and `alpha` at 8×8, 3 game minutes from 07:00 (5,400 ticks), every driving vehicle above 1 m/s, teleport ticks excluded.
- The 6C drawn pose (the traffic chord) and the 6D render pose are measured **on the same ticks**.
- **Slip** is the angle between the rear axle's displacement and the body heading at the end of the tick. The fixed-step tractrix is exact against that heading; against the mid-tick heading it reads half a yaw step, about 0.5–1° in a turn.
- **Rear lateral** is the rear axle's sideways speed.

| Class | Turns: rear slip p95 / max, 6C → **6D** | Lateral moves: rear slip p95 / max | Lateral moves: rear lateral speed p95, m/s |
|---|---|---|---|
| sedan | 20–22° / 34° → **0 / 0** | 26° / 26° → **0 / 0.5°** | 1.6 → **0.00** |
| hatchback | 19–20° / 33° → **0 / 0** | 26° → **0 / 0.5°** | 1.6 → **0.00** |
| SUV | 21–22° / 36° → **0 / 0** | 26° → **0.2° / 0.6°** | 1.6 → **0.01** |
| pickup | 23–24° / 38° → **0 / 0** | 26° → **0.5° / 0.7°** | 1.6 → **0.01** |
| taxi | 21–23° / 36° → **0 / 0** | 26° → **0.1–0.2° / 44°**¹ | 1.7 → **0.00** |
| police | 20–29° / 37° → **0 / 0** | 26° → **0.4–0.7° / 0.7°** | 1.8 → **0.01–0.04** |
| ambulance | 17° / 32° → **0 / 0** | 26° → **1.9° / 2.0°** | 1.7 → **0.06** |
| truck | 25° / 31° → **0 / 0** | 26° → **4.1° / 4.2°** | 1.2 → **0.12** |
| bus | 3.8° / 12° → **0 / 0** | 26° / 90°² → **2.7° / 15–55°**³ | 1.2 → **0.10–0.12** |

1. One short taxi trip whose pull-out and pull-in profiles meet at a kink (§14.8).
2. 6C: the bus stop departure step (36.7 m/s for one tick).
3. 6D: bus pull-aways from stops, where the profile is steeper than a bus can steer (§14.8). The 55° maximum is a single tick in `miniature`; the `alpha` maximum is 15°.

**Other measurements:**
- **Exit straights:** 6C rear slip p99 28–46° on the first metres after a turn, where the chord still spans the corner. 6D: 0 (trucks and buses at most 6°, from pull-aways).
- **Body-centre sideways speed** (the §2.5 metric): p95 1.0–1.3 m/s in 6D turns, against 0.5–1.1 m/s in 6C. That is expected kinematics, not slip. A rigid body turning about its rear axle moves its centre sideways at ω × (centre − rear axle), about 1.3 m for a car. The §10 target of ≤ 0.25 m/s at the centre assumed a centre-pivot pose; the no-slip condition holds at the rear axle, which is now 0 in turns.
- **Steering at the inner-wheel clamp:** 0 % of turn ticks for every class in this run (the earlier 3 h probe: bus 0.06–0.08 %, truck 0.02 %).
- **Off-tracking:** the rear axle runs inside the 6C chord pose's rear axle by up to 0.33 m (hatchback), 0.45 m (sedan), 0.52–0.67 m (taxi, SUV, pickup, police), 0.69 m (bus) and 0.82 m (truck).
- **Continuity** (3 h probe): no drawn jumps (> 0.12 rad or > 0.8 m in a tick) outside teleports. The largest yaw step is 2.3° per tick (cars) and 1.2–1.8° (bus, truck). Parked poses equal the traffic poses exactly; the pull-in residual is 0.

### 14.6 Tight turns: path curvature against the turning envelope

The right-turn paths are quadratic Béziers with a radius running 6.5 → 2.3 → 6.5 m (Appendix), and left turns 13.5 → 4.8 m. The lane is the front axle's path, so the tightest front-axle circle each vehicle can drive is `L / sin δ_max`:

| Class | Wheelbase L | δ_max (bicycle) | Front-axle R_min | Rear-axle R_min |
|---|---|---|---|---|
| sedan / hatch / SUV / pickup | 2.70 / 2.45 / 2.90 / 3.10 m | 35–36° | 4.65 / 4.28 / 4.97 / 5.27 m | 3.79 / 3.51 / 4.04 / 4.26 m |
| taxi / police | 2.90 / 3.10 m | 35.9° | 4.95 / 5.29 m | 4.01 / 4.28 m |
| ambulance | 4.10 m | 39.1° | 6.50 m | 5.05 m |
| truck | 5.10 m | 39.9° | 7.96 m | 6.11 m |
| fire engine | 5.80 m | 40.2° | 8.99 m | 6.87 m |
| bus | 6.00 m | 40.3° | 9.28 m | 7.08 m |

**Why steering rarely reaches the clamp:** every right-turn apex (2.3 m) is tighter than every vehicle's front-axle minimum, yet the clamp is almost never reached. The apex is short (a right turn is about 7 m long) and the tractrix responds over a wheelbase, so the steering a turn asks for stays below asin(L/R_apex).

**Residual scrub:** where it is reached (bus, truck: under 0.1 % of turn ticks), the front axle still follows the lane while the wheels hold full lock. That front-tyre scrub is the only remaining sign of the path being tighter than the vehicle. The 6A–6C description of bus and truck scrub, caused by the chord pose yawing faster than the lock, no longer applies.

**Planner proposal (documented, not implemented).** Give turn paths a radius floor per lane class. Right-turn legs of d ≥ 6.6 m give R_apex ≥ 4.65 m (cars); bus routes need d ≥ 13 m (R_apex ≥ 9.3 m). This changes junction geometry and traffic trajectories, so it would change the golden hashes. It is left for a planned traffic change.

### 14.7 Performance

**Dynamics cost** (Node, same-process A/B):
- **Method:** the 6C `VehicleDynamics` ran next to 6D on the same vehicles with the same per-tick inputs, alternating order, 5,400 ticks, `miniature`, Thursday, clear.

| Scenario | Vehicles (driving) | 6C mean / p50 / p95 / p99 (ms) | **6D** mean / p50 / p95 / p99 (ms) |
|---|---|---|---|
| 14×14 normal (11:00) | 691 (346) | 0.031 / 0.027 / 0.038 / 0.096 | **0.071 / 0.064 / 0.085 / 0.232** |
| 14×14 heavy (200 %, 08:00) | 691 (338) | 0.032 / 0.030 / 0.037 / 0.067 | **0.073 / 0.070 / 0.085 / 0.156** |
| 8×8 normal | 234 (112) | 0.011 / 0.009 / 0.014 / 0.045 | **0.024 / 0.021 / 0.028 / 0.083** |

- **Cost per vehicle:** about 0.12 µs more per driving vehicle (one lane lookup, the tractrix, two `atan2` and the lateral rule).
- **Target:** mean and p95 are below the 0.1 ms target at 14×14. The p99 is noisy in both builds (GC and JIT; 6C's p99 is 2–3× its p95 as well).
- **Allocations:** none in `step()`, per tick or per frame.
- **Earlier probe:** before the `hypot` and trig shortcuts, 6D measured 0.080 / 0.090 ms mean.

**Renderer, Node** (14×14 High, 691 vehicles):
- `TrafficView.update` p50 0.46–0.48 ms, p95 0.51–0.59 ms.
- `VehicleWheels.update` p50 0.14 ms.
- Both now read the render pose through `vehiclePose()`. The per-frame `forEach` closures and `arr.set([...])` arrays are gone.

**Browser** (`bench:browser`):
- **Setup:** High, 1600×1000, headless Chrome with vsync off, a fresh browser per scenario.
- **Runs:** the 6C dist and the 6D dist interleaved, 6C, 6D, 6C, 6D, at 8×8 and at 14×14: 40 scenario runs.
- **Slow-state episodes** (p99 ≥ 20 ms) are left out of the means and listed below. A value marked * still has one run.

| Scenario | Frame p50 (ms): 6C / **6D** | p95 | p99 | Draw calls | Triangles |
|---|---|---|---|---|---|
| 8×8 day | 8.6 / **8.7** | 10.2 / **10.2** | 12.2 / **12.3** | 125 / 125 | 3.12 M |
| 8×8 night | 8.6 / **8.8** | 9.9 / **10.2** | 12.4 / **12.4** | 126 / 126 | 3.12 M |
| 8×8 rain | 8.9 / **8.9** | 10.4 / **10.4** | 12.6 / **12.6** | 128 / 128 | 3.12 M |
| 8×8 heavy rain | 9.3 / **9.2** | 10.5 / **10.8** | 12.8 / **12.9** | 128 / 128 | 3.11 M |
| 8×8 events | 8.6 / **9.2** | 10.1 / **10.9** | 12.7 / **13.6** | 126 / 126 | 3.04 M |
| 14×14 day | 11.2 / **11.7*** | 14.2 / **15.5*** | 15.7 / **17.8*** | 191 / 191 | 7.45 M |
| 14×14 night | 10.9* / **slow ×2** | 12.8* / – | 14.1* / – | 192 / 192 | 7.42 M |
| 14×14 rain | 11.2* / **12.1*** | 13.5* / **15.7*** | 15.2* / **17.0*** | 194 / 194 | 7.45 M |
| 14×14 heavy rain | 11.1* / **slow ×2** | 12.8* / – | 14.4* / – | 194 / 194 | 7.45 M |
| 14×14 events | 10.8* / **11.4** | 15.0* / **14.7** | 17.0* / **16.2** | 192 / 192 | 7.34 M |

**Reading the table:**
- **Draw calls, triangles and geometries are identical**: 6D adds no geometry, no draw calls and no memory.
- **Mean p50 outside episodes:**
  - 8×8: 8.81 → 8.95 ms, within run-to-run noise.
  - 14×14: 11.08 → 11.62 ms. These are mostly single runs, so the +0.5 ms is not resolved from noise.
- **CPU side:** the dynamics cost is +0.04 ms per tick; `TrafficView.update` is unchanged within noise.

**Slow-state episodes: 10 of 40 runs, all at 14×14.** Each run is listed as p50 / p99 in ms.
- **6C (4 runs):** night 14.0 / 30.3, rain 11.4 / 64.6, heavy rain 21.9 / 34.6, events 21.0 / 35.3.
- **6D (6 runs):** day 20.2 / 35.3, night 12.6 / 27.0 and 19.0 / 35.1, rain 21.8 / 34.8, heavy rain 13.4 / 31.1 and 22.1 / 35.1.

They match the 6B/6C episodes (§13.8): whole scenarios at p50 12–22 ms and p99 27–35 ms, with one 6C run at 64.6 ms. They hit both builds in this session. 6D adds no GPU work, so the 6/4 split is not attributed to it, but the cause is still not isolated.

**Leaks** (built file, in the browser):
- Six alternating regenerations (6×6 and 8×8) left the WebGL geometry count alternating 63/70, as in 6C.
- A Low → Ultra → High → Low → High quality cycle returned to 70 geometries and 19 textures.
- Heap 70 MB at the end. No console errors.
- `npm run build` passes.
- `npm run verify` passes: a single 899 KiB file that loads from `file://` with no network requests, and survives a context loss.

### 14.8 Visual inspection, limitations and deviations

**Showcase.**
- **Script:** the 6D showcase script (29 views) ran against the 6C build and the 6D build.
- **Same moments in both:** the traffic is identical, so both builds show the same vehicles at the same moments.
- **Views:**
  - a sedan 90° right turn from rear three-quarter, front three-quarter, side, rear and high;
  - a hatchback left turn, an SUV tight turn, a taxi sweeping turn, a bus tight turn, a truck tight turn and a fire engine turn;
  - turn entry and exit, a six-frame turn sequence, a pull-out and a pull-in.
- **Saved:** `snapshots/phase-6d/` (the 6D views) and `snapshots/phase-6d/before-6c/` (11 matching 6C views).

**Findings:**
- **Turns.** In 6C, the body swings early about its rear bumper: in the turn sequence (`20-sequence-3`) the rear end is carried out of the lane and the rear wheels crab. In 6D, the body turns later and less at the same moment. The rear stays in its lane behind the steered front wheels and tracks inside them, and the car straightens on the exit as the steering unwinds (`20-sequence-5`).
- **Rear wheels.** Square to the chassis in every view, including the rear three-quarter shots of the bus, truck and taxi. The truck's twin tandem stays parallel. Only the front wheels steer.
- **Pull-out** (`22`). In 6C the SUV slides sideways, perfectly parallel to the lane. In 6D it noses out with its rear on the kerb line, as a car does. The pull-in (`24`) ends parallel in the slot.
- **Straight driving and parked vehicles:** unchanged.

**Known limitations:**
- **Bus and truck pull-aways.** Bus and truck pull-outs over the traffic's 7 m profile ask for more curvature than they can steer. Their yaw is limited to what they can steer and their rear axle slips instead: 2.7–4.1° p95, up to 15° for buses leaving a stop, and one 55° tick in `miniature`. Lengthening the blend for long vehicles is a traffic change, so it is not made here.
- **Kinked lateral profiles.** On a very short trip the pull-out and pull-in blends meet at a kink (`max()` of two profiles). The yaw cannot reverse that fast, so the rear briefly slips: one taxi in 3 h, up to 45°.
- **Off-tracking.** The rear axle runs up to 0.3–0.8 m inside the old chord pose on tight right turns, as a real vehicle's does. Long vehicles' inner rear wheels come close to the inner kerb, and may touch it on the tightest corners. Vehicle-to-vehicle spacing is unchanged in traffic (positions along the path are the traffic's), but bodies are drawn up to 1.5 m (bus) from their traffic pose.
- **Yield at standstill.** A yield (`yieldT`) that changes `lat` while the vehicle is stopped has no distance to yaw over. The lateral change is then drawn as a slide (0–1 occurrences per 3 h).
- **Front-tyre scrub at the clamp.** It remains on the tightest right turns for buses and trucks, under 0.1 % of turn ticks (§14.6).
- **Dynamics cost.** It roughly doubles: 0.071 ms mean at 14×14, against 0.031 ms. The p99 is noisy in both builds.
- **Slow-state episodes** persist in the browser benchmark (10 of 40 runs at 14×14, both builds; §14.7).

**Deviations from the §10 plan:**
1. **No simulation pose change.** §10 planned a rear-lateral lag inside `updatePose()`, which would have changed the traffic pose and the golden hashes. Phase 6D instead keeps `TrafficSystem` authoritative and derives a render pose in `VehicleDynamics`. Traffic and pedestrians see the same traffic pose as before (only drawing reads the render pose), and the golden hashes are unchanged.
2. **Turns are fixed too.** §10 limited 6D to lateral yaw and accepted the chord slip at turn entry and exit. The tractrix base removes it.
3. **The rear axle replaces the body centre as the slip measure.** The acceptance target of centre slip ≤ 0.25 m/s does not hold for a correctly turning body. The no-slip condition is met at the rear axle (§14.5).
4. **Lateral offset at the rear axle, not the §7.3 lag.** The §7.3 tractrix lag would end a 9 m pull-in 0.6 m and 14° off the slot. The rear-axle offset with curvature-limited yaw ends exactly on the slot.
5. **The 50 h probe and 14 h trip statistics** from the §10 acceptance list were not rerun. The traffic is bit-identical: the golden hashes, and dynamics on and off giving identical hashes, show it.

### 14.9 Phase 6D final corrections (2026-12-10)

Following engineering handover, an independent audit of the repository verified the Phase 6A–6D codebase (v0.5.2, 175 passed / 1 skipped tests, clean typecheck, 899 KiB standalone HTML, no `.git` metadata in workspace, stale 2026-12-06 benchmark JSONs on disk) and reproduced every remaining Phase 6D defect before modifying any code.

#### Audit discrepancies & root causes

All four remaining Phase 6D defects shared one architectural cause: `VehicleDynamics.step()` wrote `ye = y + err` directly onto the rear axle while clamping/rate-limiting `latPsi` independently. Whenever the target lateral profile exceeded `kMax`, reversed at a kink, oscillated, or moved at `d = 0`, `Δye` violated the non-holonomic constraint `dy/ds = tan ψ`:

1. **55° bus slip (`miniature`, `bus#227`, `t=4216..4265`) — misattributed in §14.5/§14.8:**
   - Earlier notes attributed the 55° peak to a single tick during a bus stop pull-away. Independent tick-by-tick tracing proved `bus#227` was on lane 121 (`departLane = -1`) yielding to an emergency siren: `yieldT` ramped at `1.1/s` (13–18° slip for 22 ticks), then oscillated `1.00 ↔ 0.98` every tick (`t=4238..4253`, toggling `ye` by `±0.0414 m` while `latPsi ≈ +26°` → **53–55° rear-axle slip**, peaking at **54.93°**), followed by **54° → 47°** slip during recovery.
2. **Bus stop pull-away 15.5° slip + undocumented 1.8–2.2 cm stationary jump (`alpha`, `bus#231`, `t=141, 352..383`; `miniature`, `bus#228/225`):**
   - When `atBusStop()` transitioned `v.state` to `'dwelling'` inside `integrate()`, `VehicleDynamics` cleared `track[i] = 0`; on `tryRejoin()` (`ds = 0`), re-initializing `rear` from `v.s` jumped departing buses by 1.8–2.2 cm while stationary. Moreover, a bus arriving angled at `+15.6°` (`bus#231`) departed with `ye` dropping directly while `latPsi` unwound at `kMax`, sustaining 15.5° rear-axle slip.
   - Separately, `reset()` cleared `cont[i] = 0` on `snap()`, causing parked vehicles departing on tick 0 to jump by that tick's `lat` change (`0.46–0.80°` slip) rather than starting from their synced parked pose.
3. **Taxi short-trip 44.1° kink (`alpha`, `taxi#190`, `t=302..340`):**
   - On a 7 m same-lane trip (`departFront = 19.3`, `destFront = 26.3`), `TrafficSystem` combined the 7 m pull-out and 9 m pull-in with `Math.max()`, reversing slope from `-25.7°` to `+20.6°` in one tick (`44.11°` slip).
4. **Stationary yielding (`d = 0` while `yieldT` changes):**
   - `VehicleDynamics` froze `latPsi` when `d = 0` but still updated `ye = v.lat * PARK_OFFSET`, sliding stopped vehicles sideways at up to `2.28 m/s`.
5. **Bus & truck 7 m pull-outs (2.7° p95 bus, 4.25° max truck):**
   - The 7 m cubic pull-out asks for `0.282 /m` curvature against `kMax` of `0.141 /m` (bus) and `0.164 /m` (truck).
6. **Build script path encoding (`scripts/finalize.mjs`):**
   - `new URL('../dist/', import.meta.url).pathname` failed with `ENOENT` in workspace paths containing spaces; fixed to use `fileURLToPath()`.

#### Technical changes

Only **`src/simulation/traffic/VehicleDynamics.ts`** (plus `scripts/finalize.mjs` for path handling and `tests/vehicle-yaw.test.ts` for tests) was modified. `TrafficSystem`, `TrafficNetwork`, `Vehicle`, `VehicleMechanics`, `RenderPose`, `TrafficView`, `VehicleWheels` and `WeatherView` are unchanged:

- **Non-holonomic rear-axle lateral integration:** The previous drawn rear axle is projected into the new base frame `(e, n)` to obtain longitudinal advance `u` and lateral hold `yHold`. Lateral offset advances exclusively via `ye = yHold + u·tan(ψ)` with `|ψ| ≤ LAT_YAW_MAX` and `|Δψ| ≤ min(|u|·kEff, LAT_YAW_RATE·dt)`. Rear-axle slip is zero by construction across every manoeuvre.
- **Braking-envelope feedback + low-passed slope feedforward:** Target lateral yaw combines a low-passed target slope `mRef` (`LAT_SLOPE_TAU = 0.08 s`, rejecting step discontinuities `|dyTgt| > LAT_STEP + |u|` and `1.0 ↔ 0.98` yield chatter) with a finite-distance braking envelope `min(|ey|/|u|, √(2·LAT_BRAKE_FRAC·kMax·|ey|))` (`LAT_BRAKE_FRAC = 0.35`, sign-flipped in reverse). Step-only recovery (`|mRef| < 1e-3` turning away from 0) uses gentle curvature `0.35·kMax` so long vehicles do not snap to full lock on small steps.
- **Stationary hold (`|d| ≤ 1e-5`):** Pose, `latY`, and `latPsi` are held bit-identical while stationary (`latRef` stays synced and `latSlope` resets to 0); lateral movement is deferred until rolling resumes.
- **Continuous bus-stop dwell:** `track[i]` is preserved across non-teleport dwells (only `snap()` clears `track[i]`), and non-teleport restarts always start from the synced drawn pose within `LAT_CARRY_MAX`, removing tick-0 and `tryRejoin` jumps.
- **C¹ short-trip lateral blend:** For same-lane trips shorter than 16 m (`departLane === edge`, final leg, `0 < destFront - departFront < 16`), the render lateral target uses `1 - smoothstep(0, 7, s - departFront) · smoothstep(0, 9, destFront - s)` (bit-for-bit identical to `v.lat` for trips ≥ 16 m, C¹ smooth with exact final parking alignment on short trips).

#### Before / after measurements (new runs, 2026-12-10)

**Motion probe** (`miniature` and `alpha` 8×8, 5,400 ticks from 07:00, every driving tick > 1 m/s):

| Class | Lateral slip p95 / max: pre-fix 6D → **final 6D** | Turn slip p95 / max (final 6D) |
|---|---|---|
| sedan | 0.03° / 0.55° → **0.01° / 0.03°** | 0.00° / 0.01° |
| hatchback | 0.02° / 0.46° → **0.01° / 0.02°** | 0.00° / 0.01° |
| SUV | 0.21° / 0.63° → **0.01° / 0.03°** | 0.00° / 0.01° |
| pickup | 0.46° / 0.72° → **0.01° / 0.02°** | 0.00° / 0.01° |
| taxi | 0.17° / 44.11° → **0.01° / 0.02°** | 0.00° / 0.01° |
| police | 0.67° / 0.72° → **0.01° / 0.02°** | 0.00° / 0.01° |
| ambulance | 1.90° / 1.95° → **0.01° / 0.02°** | 0.00° / 0.01° |
| truck | 4.13° / 4.25° → **0.01° / 0.02°** | 0.00° / 0.01° |
| bus | 2.72° / 54.93° (min.), 15.38° (α) → **0.01° / 0.03°** | 0.00° / 0.01° |

- Stationary slides (`|ds| ≤ 1e-5`, move > 1 mm): **0** in both cities.
- Large-vehicle 7 m pull-out trade-off (geometric consequence of respecting `kMax` without altering traffic routes): cars settle in 7.1 m (max rear lag 0.049 m), trucks in 10.9 m (max rear lag 0.225 m), buses in 15.1 m (max rear lag 0.449 m), all with **0.00°** rear-axle slip.

**Validation & regression:**
- `npm run typecheck`: clean.
- `npm test`: **183 passed, 1 skipped** (+8 new regression tests in `tests/vehicle-yaw.test.ts` covering bus pull-away after long dwell, bus spawn tick 0, bus siren-yield oscillation, bus/truck 7 m pull-outs, 7 m / 4 m taxi short trips, consecutive lateral manoeuvres, stationary yielding + resumption, interpolated `RenderPose` + `VehicleWheels` orientation, plus tightened city-wide assertions for `< 1°` max slip on all moves and 0 stationary slides).
- **Golden hashes (unchanged against v0.5.2):** `miniature` 8×8 `379bf468`/`d9d75f3d`, `harbor` 6×6 `b2a26e92`/`5d0e4c05`, `alpha` 10×10 200 % `dad9fe5e`/`0812fe1a`; dynamics on/off equality and determinism pass.
- **Build & standalone:** `npm run build` produces `dist/miniature-city-2.html` (900 KiB); `npm run verify` passes offline `file://` execution, zero network requests, zero console errors, regeneration, and WebGL context loss/restore.
- **Leaks:** 6 alternating 6×6/8×8 regenerations keep geometries strictly alternating `63/70`, textures flat at `19`, programs flat at `39`; quality cycle Low → Ultra → High → Low → High returns strictly to `70` geometries and `19` textures.

**Performance (new measurements, 2026-12-10):**
- **Dynamics A/B (Node, same-process alternating, 3,600 ticks after 1,800 warm-up):**

| Scenario | Vehicles (driving) | Pre-fix 6D mean / p50 / p95 / p99 (ms) | **Final 6D** mean / p50 / p95 / p99 (ms) |
|---|---|---|---|
| 8×8 normal (11:00 day) | 234 (59) | 0.010 / 0.006 / 0.019 / 0.026 | **0.014 / 0.007 / 0.025 / 0.034** |
| 8×8 high pop (08:00 rush) | 234 (116) | 0.019 / 0.015 / 0.027 / 0.035 | **0.023 / 0.020 / 0.034 / 0.045** |
| 8×8 night (21:00) | 234 (42) | 0.008 / 0.005 / 0.012 / 0.017 | **0.009 / 0.006 / 0.015 / 0.021** |
| 14×14 normal (11:00 day) | 691 (173) | 0.032 / 0.018 / 0.064 / 0.079 | **0.039 / 0.021 / 0.075 / 0.089** |
| 14×14 high pop (08:00 rush) | 691 (357) | 0.062 / 0.049 / 0.095 / 0.133 | **0.073 / 0.059 / 0.111 / 0.149** |
| 14×14 intersection-heavy (17:30, 1.7×) | 691 (425) | 0.070 / 0.062 / 0.093 / 0.104 | **0.083 / 0.074 / 0.109 / 0.124** |
| 14×14 night (21:00) | 691 (126) | 0.024 / 0.015 / 0.040 / 0.048 | **0.029 / 0.018 / 0.050 / 0.058** |

- **Browser (`npm run bench:browser -- --cities 8,14 --qualities high`, 1600×1000, headless Chrome, vsync off, saved in `bench/results/browser.json`):**
  - 8×8 High: p50 `8.8 / 9.0 / 9.2 / 9.4 / 10.4` ms (day / night / rain / heavy rain / events), p95 `9.8–12.3` ms, p99 `12.5–14.9` ms, draw calls `125–128`, triangles `3.03–3.12 M`, geometries `70–73`, heap `93.6–125.3 MB`.
  - 14×14 High: day `10.9 / 13.5 / 14.3` ms, night `11.2 / 13.5 / 14.5` ms, rain `11.5 / 13.6 / 15.1` ms, events `11.8 / 16.1 / 18.9` ms (p50 / p95 / p99), draw calls `191–194`, triangles `7.34–7.45 M`, geometries `103–106`, heap `157.7–178.5 MB`.
  - **Preserved slow-state episode:** 14×14 heavy rain ran in the pre-existing headless GPU slow state at `16.2 / 33.4 / 34.4` ms (p50 / p95 / p99, CPU p50 `16.1` ms), matching §13.8 and §14.7. Not hidden or claimed fixed.
- **Headless Node (`npm run bench`, saved in `bench/results/pedestrians.json`):** all 6 scenarios pass with 0 pedestrian and 0 traffic rescues (`totalMsAvg 0.355–2.478 ms`).

**Visual verification (`snapshots/phase-6d-final/{before,after}/`):**
- Same-vehicle, same-tick before/after captures verified visually across all 8 showcase views: bus pull-away (rear 3/4 and side), taxi short-trip kink (rear 3/4 and high), stationary yielding and resumption (rear 3/4), 90° intersection turns (sedan, bus, truck), and tandem twin rear tyres mid-turn close-up.

**Remaining limitations (documented honestly):**
- **Large-vehicle 7 m pull-out lag:** Because bus/truck `kMax` cannot match the traffic system's 7 m pull-out curvature, the drawn rear axle trails the traffic offset by up to 0.23 m (truck) / 0.45 m (bus) and finishes centring in ~11 m / ~15 m.
- **Tight 2.3 m intersection turns & off-tracking:** Unchanged (separate road-geometry proposal in §14.6; out of scope for Phase 6D).
- **2.3 cm longitudinal catch-up on bus stop departure:** Because `atBusStop()` advances `v.s` on the dwell-transition tick while `VehicleDynamics` keeps wheels still once `state !== 'driving'`, the bus rolls that final ~2 cm longitudinally along its lane on its first moving tick (`ds > 1e-5`) with 0° slip.
- **Browser p99 slow-state episodes (27–35 ms):** Pre-existing GPU back-pressure episodes persist (1 of 10 runs in this sweep: 14×14 heavy rain at 34.4 ms p99).
- **Dynamics p99 noise:** Node dynamics p99 reaches 0.11–0.15 ms at 14×14 rush/intersection-heavy (mean 0.073–0.083 ms, p95 0.109–0.111 ms).

---

## Appendix: measurement notes

- **Geometry census:** `vehicleGeometry()` was called for every kind and variant at the `SPECS` size. Vertices were non-indexed (3 per triangle). The attribute bytes per model were 21–28 KB.
- **Motion probe:**
  - Setup: `tests/support/world.ts`, Friday 07:30, clear, 100 % population, 3 game hours; `miniature` 8×8 (234 vehicles) and `zz-top` 10×10 (359 vehicles).
  - Samples: every tick for each driving vehicle at v > 0.5 m/s. That is 342,066 car samples in `miniature` and 549,458 in `zz-top`.
  - Implied steering uses the wheelbases in §1.4.
  - Ticks where a vehicle moved more than v·dt + 0.3 m were excluded as teleports: 37 and 52, at most 1.2 m.
- **Matrix microbenchmark:**
  - 700 body matrices with yaw, pitch and roll, plus 2,940 wheel matrices with yaw, steer and spin, written in place into Float32Arrays.
  - Node (V8), 3,000 measured frames after 2,000 warm-up frames: 0.123 ms average, 0.125 ms p95, 233 KB written per frame.
- **Turn radii:** for a quadratic Bézier with equal perpendicular legs d, the curvature is κ(t) = 1/(2d) at t = 0, 1 and √2/d at t = ½. Hence the radius runs from 2d to d/√2: right-turn legs d = 3.25 m give 6.5 → 2.3 m, and left-turn legs d = 6.75 m give 13.5 → 4.8 m.
