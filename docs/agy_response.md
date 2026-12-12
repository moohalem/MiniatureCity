Analyzed PedestrianSystem.ts:L1335-1455
Analyzed PedestrianSystem.ts:L1840-2170
Analyzed PedestrianSystem.ts:L2290-2450
Ran locate crossing and group paths
Analyzed PedestrianSystem.ts:L625-725
Analyzed PedestrianSystem.ts:L2165-2260
Analyzed CityLifeSystem.ts:L1-450
Analyzed CityLifeSystem.ts:L451-776
Analyzed PedNetwork.ts:L720-873
Analyzed PedestrianSystem.ts:L830-965
Analyzed Simulation.ts:L140-257
Analyzed CitizenTypes.ts:L1-130
Analyzed PedestrianSystem.ts:L1245-1295
Analyzed PedestrianSystem.ts:L2610-2730
Analyzed PedestrianSystem.ts:L100-140
Analyzed types.ts:L220-310
Analyzed PedestrianSystem.ts:L1135-1200
Analyzed types.ts:L380-479
Analyzed ActivityPlanner.ts:L180-260
Analyzed CitizenRegistry.ts:L385-450
Ran inspect TrafficSystem CrosswalkGate usage
Ran run consolidated 8D.3 verification traces

# Phase 8D.3 Consolidated Implementation Specification
## PedNetwork Dynamic Edge Costs & Computationally Bounded `RouteQueue` (Design Correction Round 2)

**Status:** Design-only consolidated specification incorporating all findings from Claude Opus 5.5's independent audit against commit `6ad2b03eebd9c851855beb13f58737fa51416369`. **Zero source, test, documentation, configuration, or Git modifications have been made.**

**Epistemic Tags Used Throughout:**
- `[PROVEN]` — derived algebraically from exact discrete equations or verified directly in Phase 8D.2 source.
- `[TRACE-VALIDATED]` — verified via deterministic simulation traces (Section 9).
- `[ASSUMED]` — relies on an explicitly stated precondition or system boundary.
- `[UNRESOLVED]` — open limitation or residual risk monitored during implementation.

---

## 1. Executive Verdict

**VERDICT: READY FOR IMPLEMENTATION REVIEW (pending explicit authorization).**

All three P0 critical blockers (`BLK-1`, `BLK-2`, `BLK-3`), all three P1 high-priority findings (`HIGH-1`, `HIGH-2`, `HIGH-3`), all medium-priority audit findings (`MED-1`–`MED-6`), and three additional real-codebase interactions discovered while re-inspecting `6ad2b03` (Section 9) are resolved cleanly inside the Phase 8D.3 boundary without modifying frozen Phase 6, 7, 8B, 8C, 8D.1, 8D.2, `TrafficSystem`, `CityGenerator`, or legacy `{ cityLife: false }` behavior.

---

## 2. Independent Audit Findings & Resolutions (Summary)

| Finding | Severity | Root Defect in Earlier Proposal | Consolidated Resolution |
|---|---|---|---|
| **BLK-1** | **P0** | `commitAttachment()` unconditionally reset `crossOk = false; onRoad = false; crossing = -1`, releasing active crosswalk reservations while a pedestrian stood on tarmac. | Physical crossing state (`physCrossingId`, `physCrossingPhase`, `p.onRoad`, `p.crossing`, `p.crossOk`) is owned **exclusively** by `PedestrianSystem`'s physical crossing state machine. `computeValidatedAttachment()` rejects (`false`) while `isPhysicallyInCrossing(p)`; `commitAttachment()` **never** writes crossing occupancy fields; mid-crossing reroutes are deferred until physical roadway exit & node arrival (`physCrossingPhase === 'none'`). |
| **BLK-2** | **P0** | Existing `updateFollower()` line 1666 (`if (p.progress < 0) p.progress = 0`) and line 1665 (`Math.min(goal + 0.02, ...)`) clamped negative initial projections forward or snapped backward; far-behind followers had no envelope rejection. | `computeValidatedAttachment()` enforces strict spatial envelope (`projS >= -0.85 m`, `|projLat| <= 1.15 m`, `distU <= 1.35 m`, `!(e0.crossing >= 0 && projS > WALK_C - 0.5)`). In CityLife `updateFollower()`, progress advances non-negatively without clamping negative `progress` to `0`, bounded below by `minAttachPi` until `progress >= cum[minAttachPi]`. Out-of-envelope followers are rejected with zero mutation and recover deterministically via continued approach to `u` or legal detour `w → u`. |
| **BLK-3** | **P0** | Obstruction on currently occupied edge `p.pi` could set `stopCoord = cum[p.pi] < p.progress`, snapping `p.progress` backward. | Obstruction scanning searches **strictly ahead** (`j >= p.pi + 1`) for edge-level obstructions (`stopCoord = cum[j] > p.progress`). Pedestrians already past the start of `e_cur` (`p.s > 0`, whole-edge obstruction) finish `e_cur` safely forward to `path[p.pi + 1]`. Hard guard rejects any `stopCoord < p.progress`. Optional point-barrier ahead on `e_cur` (`obsS > p.s`) computes `stopCoord = cum[p.pi] + obsS > p.progress` with physical braking fallback. |
| **HIGH-1** | **P1** | `new Array(8)` creates sparse holes, not initialized `AttachmentPlan` objects; overflow behavior unspecified. | Preallocated flat SoA typed scratch `AttachmentPlanScratch` (`Int32Array` + `Float64Array`, `capacity = MAX_GROUP_SIZE = 8`, `320 B`, zero sparse holes). Groups exceeding `MAX_GROUP_SIZE` are **never** silently truncated: rejected atomically (`'group_capacity_exceeded'`, zero mutation, zero allocation) with deterministic `leaveGroup` + independent solo recovery. |
| **HIGH-2** | **P1** | `PedestrianSystem` reuses `groups[]` slots (`groups.indexOf(null)`) and lacked monotonic generation checks across queued/in-flight/completed routes. | Explicit validation of `pedGen`, `groupId` + monotonic `groupGen` (+ `groupEpoch`), `destGen`, `obstructionVersion`, `restrictionVersion`, and `networkVersion` at dequeue, A* resume, and pre-commit. Completed paths also revalidate every edge against live `costModel` right before attachment. |
| **HIGH-3** | **P1** | `PedestrianSystem.ts:1696` (`L.path !== p.path`) falsely treated independently rerouted or leader-rerouted followers as `leaderCommitted = true`; `leaveGroup` leader promotion dropped `crossOk` on a mid-crossing promoted follower (`PedestrianSystem.ts:1380-1388, 1496, 1529`). | Explicit crossing authorization ownership on `Group` (`authorizedCrossingId`, `authorizedCrossingPi`, `authorizedPathRef`) and `Pedestrian.crossingAuthOwner` (`'none' \| 'self' \| 'group_leader'`). Independently walking followers (`walking_rejoin`) run `followRoute()` (`crossingAuthOwner = 'self'`, obey `canStart(cr)`). Leader promotion inside `leaveGroup` preserves `crossOk = true` & crossing authority if the promoted member is physically in a crossing, and cleanly splits incompatible detached branches. |
| **MED-1** | **P2** | Destination change during pending route could reserve B before releasing A. | Strict **increment `destGen` → cancel queued request → `releaseReservationIfAny` (A) → reserve (B)** ordering; citizen holds at most one reservation at every intermediate line. |
| **MED-2** | **P2** | Leader promotion lacked crossing & route handoff contract. | Unified into `promoteGroupLeader()` (Section 7.2). |
| **MED-3** | **P2** | Potential arrival snap at destination re-sync or node halt. | Arrival transitions (`waiting_at_u`, `resyncFollowerAtV`, `arriveMember`) never directly overwrite `(x, z)`; off-graph final steps always execute via smooth `LocalMove`. |
| **MED-4** | **P2** | Single-owner exact-once rollback across sync rejection + async terminal outcomes. | `CityLifeSystem.releaseReservationIfAny(c)` is the sole owner; `RouteRequest.resolved` enforces exact-once emission across all 8 terminal outcomes + synchronous `'rejected_overloaded'`. |
| **MED-5** | **P2** | `+2Δt` termination bound omitted tick-alignment and entry-transition slacks. | Adopted Claude's `+6Δt` bound classified strictly as `[TRACE-VALIDATED]`, preserving A1–A5 and adding explicit crossing-signal assumption A6. |
| **MED-6** | **P2** | Watchdog `40 s` rescue snap (`PedestrianSystem.ts:1547`) and tick-order crossing visibility (`Simulation.ts:227-249`). | Halted/routing states set `waiting = true` (immune to `40 s` rescue snap across blocked edges); `routeQueue.step()` runs before `traffic.step()` and never mutates physical crossing occupancy. |

---

## 3. Updated State Model & Ownership Boundaries

### 3.1 Module Ownership Boundaries

| Module | Sole Authoritative Ownership | Explicitly Forbidden |
|---|---|---|
| **`PedEdgeCostModel`** (`src/simulation/pedestrians/PedEdgeCostModel.ts`) | Edge flags (`OBSTRUCTED`, `RESTRICTED`, `BLOCKED_AB`, `BLOCKED_BA`), `edgePenalty`, smoothed 1 Hz `edgeCrowd`, `obstructionVersion`, `restrictionVersion`, `costVersion`, local $O(\deg)$ `isNodeAccessible(nodeId, policy)`, `hasTraversableOutgoingEdge(nodeId, policy)`. | Mutating `PedNetwork` static geometry/base `e.cost`; touching `Pedestrian`, `TrafficSystem`, or `BuildingRegistry`. |
| **`RouteQueue`** (`src/simulation/pedestrians/RouteQueue.ts`) | Fixed request pool (`256` / `512`), `high`/`normal` FIFO rings, 3:1 WRR + 15-tick aging, single non-preemptive `RouteScratch`, Lazy Snapshot-on-Pause (`snapCrowd`, `snapPenalty`), per-tick expansion/resolution budgets, max 2 restarts, exact-once `onRouteOutcome` dispatch. | Mutating `Pedestrian` coordinates/routes/crossing flags; calling `BuildingRegistry.releaseArrival()`; wall-clock timing or `Math.random()`. |
| **`PedestrianSystem`** (`src/simulation/pedestrians/PedestrianSystem.ts`) | Physical locomotion, **physical crossing occupancy & reservation** (`physCrossingId`, `physCrossingPhase`, `onRoad`, `crossing`, `crossOk`, `Crossing.onRoad`/`claim`), `Group` lifecycle (`gen`, `epoch`, `authorizedCrossing*`), `pedGen`, atomic `AttachmentPlanScratch`, two-stage discrete braking, 1 Hz crowd sampling hook. | Directly calling `BuildingRegistry.reserveArrival()` or `releaseArrival()`; modifying frozen `{ cityLife: false }` path or `PedNetwork.route()`. |
| **`CityLifeSystem`** (`src/simulation/citylife/CityLifeSystem.ts`) | **Sole authoritative reservation owner** (`releaseReservationIfAny`), `CitizenRecord.destGen`, staggered 1/30th scan, `RouteQueue` submission & outcome orchestration, 8-step home fallback, clock-jump flush & reconciliation, LOD/conservation/drift diagnostics. | Directly writing `Pedestrian.onRoad`, `crossing`, `crossOk`, `physCrossing*`, `path`, `s`, or `progress`. |

### 3.2 New Plain Scalar Fields (Zero Per-Tick Heap Allocations)

**On `Pedestrian` (`src/simulation/pedestrians/Pedestrian.ts`):**
- `pedGen: number` (`0`, incremented on every lifecycle boundary)
- `physCrossingId: number` (`-1`), `physCrossingEdgeId: number` (`-1`), `physCrossingDir: -1 | 0 | 1` (`0`)
- `physCrossingPhase: 'none' | 'approaching' | 'waiting_curb' | 'committed_entering' | 'on_road' | 'exiting_curb'` (`'none'`)
- `crossingAuthOwner: 'none' | 'self' | 'group_leader'` (`'none'`)
- `deferRerouteUntilClear: boolean` (`false`)
- `rejoinStage: 'none' | 'braking_to_stop' | 'waiting_at_u' | 'routing_rejoin' | 'walking_rejoin'` (`'none'`)
- `obsStopPi: number` (`-1`), `obsStopCoord: number` (`-1`), `blockedAtNode: number` (`-1`), `rejoinTargetNode: number` (`-1`)
- `minAttachPi: number` (`-1`), `regroupWaitT: number` (`0`)
- `brakeEstablished: boolean` (`false`), `brakeDecel: number` (`3.0`)
- `walkPriority: 0 | 1` (`0` = standard resident, `1` = generic priority-movement seam for future phases; never emergency-specific)

**On `Group` (`src/simulation/pedestrians/PedestrianSystem.ts`):**
- `members: number[]`, `readonly gen: number`, `epoch: number`
- `authorizedCrossingId: number` (`-1`), `authorizedCrossingPi: number` (`-1`), `authorizedPathRef: number[] | null` (`null`)

**On `CitizenRecord` (`src/simulation/citylife/CitizenTypes.ts`):**
- `destGen: number` (`0`, incremented on every intent/destination/fallback change or abort)
- `pendingRouteId: number` (`-1`), `pendingRouteKind: 'none' | 'start_trip' | 'reroute_dest' | 'rejoin_group' | 'fallback_home'` (`'none'`)

---

## 4. Crossing Occupancy & Authorization Invariants (BLK-1 + HIGH-3)

### 4.1 Physical Crossing Helper Predicates

```ts
/** True iff pedestrian physically holds roadway commitment or has not finished clearing the crossing edge. */
function isPhysicallyInCrossing(p: Pedestrian): boolean {
  return (
    p.onRoad ||
    p.physCrossingPhase === 'committed_entering' ||
    p.physCrossingPhase === 'on_road' ||
    p.physCrossingPhase === 'exiting_curb'
  );
}

/** True iff pedestrian currently blocks vehicles at `p.physCrossingId`. */
function occupiesCrossingRoadway(p: Pedestrian): boolean {
  return (
    p.physCrossingId >= 0 &&
    (p.physCrossingPhase === 'committed_entering' || p.physCrossingPhase === 'on_road')
  );
}
```

### 4.2 Behavior Across All 5 Crossing States Upon Obstruction or Route Invalidation

| Crossing Phase | Physical Position on Edge `e` (`e.crossing = cr.id`) | `p.onRoad` / `cr.onRoad` | Route Install / Reroute Behavior |
|---|---|---|---|
| `'approaching'` | `s < WALK_C - 0.5` (`< 1.75 m`, near sidewalk) | `false` / not counted | **Allowed.** No physical roadway reservation held. |
| `'waiting_curb'` | `s ∈ [WALK_C - 2.0, WALK_C - 0.5]`, `!crossOk` (stopped at near curb) | `false` / not counted (only transient per-tick `cr.claim`) | **Allowed.** Safely on near sidewalk; reroute clears `waiting_curb` cleanly. |
| `'committed_entering'` | `s < WALK_C - 0.35` (`< 1.90 m`), authorized (`crossOk` or valid group auth) | **`true` / counted** | **DEFERRED (`deferRerouteUntilClear = true`).** `computeValidatedAttachment` rejects (`false`). Pedestrian finishes crossing across tarmac to far sidewalk first. |
| `'on_road'` | `s ∈ [1.90 m, len - 1.90 m]` (physically on tarmac) | **`true` / counted** | **STRICTLY FORBIDDEN & DEFERRED.** Pedestrian continues forward (`avoidFactor >= 0.35`, never stops on tarmac). |
| `'exiting_curb'` | `s ∈ [len - 1.90 m, len)`, `y === curbHeight` (on far sidewalk) | **`false` / cleared for traffic** | **Traffic release boundary crossed at `s >= len - 1.90 m && y === curbHeight`.** Route attachment remains deferred for the final `<= 1.90 m` on the far sidewalk until exact arrival at far node `u` (`s = len`, `physCrossingPhase → 'none'`), keeping all route splices cleanly at graph nodes. |

### 4.3 Formal Crossing Invariant Table

| Invariant | Owner | State Protected | When Checked | On Violation | Verifying Test |
|---|---|---|---|---|---|
| **INV-X1 (Route-Commit Crossing Immunity)** | `PedestrianSystem` | `physCrossingId`, `physCrossingPhase`, `onRoad`, `crossing`, `crossOk`, `Crossing.onRoad` | Every `computeValidatedAttachment()` & `commitAttachment()` call; end-of-tick `Crossing.onRoad` recount | `computeValidatedAttachment()` returns `false` with zero mutation; reroute deferred via `deferRerouteUntilClear = true`; `commitAttachment()` never writes crossing occupancy fields | `BLK1-T1`, `BLK1-T2`, `BLK1-T5` |
| **INV-X2 (Traffic Clear Boundary)** | `PedestrianSystem` | `p.onRoad` & `Crossing.onRoad` | Every tick inside `updatePhysicalCrossingState(p)` and `PedestrianSystem.step()` recount | `p.onRoad` clears to `false` **only** when `s >= e.len - WALK_C + 0.35 && p.y === city.curbHeight` (or on physical building/vehicle entry / clock jump); `TrafficSystem.blocks()`/`holdsPhase()` reads exact count | `BLK1-T5`, `B12a–B12e` |
| **INV-X3 (Authoritative Crossing Authorization)** | `PedestrianSystem` (`Group` + `Pedestrian`) | `Group.authorizedCrossing*`, `p.crossOk`, `p.crossingAuthOwner` | Every `updateFollower()` crossing approach and `followRoute()` curb gate | Follower inherits crossing auth **only** when `g.gen === F.groupGen && g.authorizedPathRef === F.path && g.authorizedCrossingId === cr.id && g.authorizedCrossingPi === k && F.rejoinStage ∈ {'none','braking_to_stop'}`; otherwise must obey `canStart(cr)` via `followRoute` or curb stop | `HIGH3-T1`–`HIGH3-T5` |
| **INV-X4 (Leader-Promotion Crossing Continuity)** | `PedestrianSystem` | Promoted leader `newL.crossOk`, `newL.onRoad`, `g.authorizedCrossing*` | Inside `leaveGroup(p)` when `p.slot === 0` | If `isPhysicallyInCrossing(newL)`: promote `newL.crossOk = true`, `newL.crossingAuthOwner = 'self'`, retain `g.authorizedCrossing*`; else clear `g.authorizedCrossingId = -1` | `HIGH3-T3` |

---

## 5. Route Attachment & Physical Continuity Model (BLK-2 + HIGH-1 + MED-3)

### 5.1 Preallocated Flat Scratch (`HIGH-1`)

```ts
export const MAX_GROUP_SIZE = 8;

export interface AttachmentPlanScratch {
  readonly capacity: number;     // = MAX_GROUP_SIZE (8)
  readonly pi: Int32Array;
  readonly s: Float64Array;
  readonly lat: Float64Array;
  readonly progress: Float64Array;
  readonly minAttachPi: Int32Array;
}
```

Initialized once in `PedestrianSystem`'s constructor (`320 bytes`, zero sparse holes, zero hot-path allocations). `makeGroup` and companion recruitment enforce `members.length <= MAX_GROUP_SIZE`. If `installGroupMidRouteReroute` ever receives `members.length > scratch.capacity`, it **rejects atomically (`false`, reason `'group_capacity_exceeded'`, zero silent truncation, zero partial commits)** and falls back deterministically via `leaveGroup` + single-owner reservation rollback / independent solo routing.

### 5.2 Exact Spatial Envelope & Relationship Between `(x, z)` and `progress` (`BLK-2`)

Constants (derived from `PedNetwork` 3 m sidewalk geometry where `WALK_C = 2.25 m`, `|lat| <= 0.75 m`):
- `MAX_ATTACH_BACK = 0.85` m (maximum backward projection `projS >= -0.85 m` behind node `U`)
- `MAX_ATTACH_LAT = 1.15` m (maximum lateral offset `|projLat| <= 1.15 m`)
- `MAX_ATTACH_DIST = 1.35` m (maximum Euclidean distance from node `U`)
- `MAX_SHORT_EDGE_HOPS = 4` (maximum consecutive short edges skipped)

**Exact physical–progress identity `[PROVEN]`:**
On attached edge `e0 = (U, V)` at index `pi`:
$$F.x = U_x + dx_0\,F.s + nx_0\,F.\text{lat}, \qquad F.z = U_z + dz_0\,F.s + nz_0\,F.\text{lat}, \qquad F.\text{progress} = F.\text{cum}[F.\text{pi}] + F.s.$$
Because `(dx0, dz0)` and `(nx0, nz0)` are orthonormal (`|d0|² = |n0|² = 1`, `d0 · n0 = 0`), setting `F.s = projS`, `F.lat = projLat`, `F.progress = newCum[pi] + projS` reproduces `(F.x, F.z)` to `<= 1e-12 m` (**0.0 m discontinuity**), even when `projS < 0`!

### 5.3 Handling All Physical Follower Positions Relative to Route Start `U`

| Follower Position Relative to `U` | `computeValidatedAttachment` Result | Deterministic Recovery & First-Tick Behavior |
|---|---|---|
| **At or slightly behind `U` (`-0.85 <= projS < 0`, `|projLat| <= 1.15`, `distU <= 1.35`)** | **Accepted (`true`).** Sets `F.s = projS < 0`, `F.progress = newCum[pi] + projS`, `F.minAttachPi = pi`. | Zero jump (`<= 1e-12 m`). CityLife `updateFollower()` uses monotonic non-negative advance `adv = Math.min(Math.max(0, goal + 0.02 - p.progress), p.v * dt)` (NEVER clamps negative `progress` to `0`, NEVER snaps backward!) and bounds `k >= minAttachPi` until `p.progress >= cum[minAttachPi]`. |
| **Beside `U` within sidewalk (`|projLat| <= 1.15`, `distU <= 1.35`)** | **Accepted (`true`).** Exact `(projS, projLat)` preserved. | Zero jump; lateral steering relaxes smoothly at `<= 1.6 * dt` (`0.053 m/tick`). |
| **Far behind or outside envelope (`projS < -0.85` or `|projLat| > 1.15` or `distU > 1.35`)** | **Rejected (`false`, zero mutation).** | (a) If `F` is still on a valid shared prefix leading to `U`: `F` keeps its prefix, brakes to exact node `U` (`braking_to_stop → waiting_at_u`), then attaches cleanly at `U` (`0.0 m` jump). (b) If `F` has no prefix to `U`: finish current edge to safe node `w`, enqueue `high`-priority rejoin `w → U`, walk legally to `U`, attach cleanly (or `leaveGroup` + single-owner rollback + home fallback if unreachable). |
| **Beyond `e0` (`projS >= e0.len - 1e-6`)** | Short-edge loop advances `pi++` (up to `MAX_SHORT_EDGE_HOPS`), **revalidating edge & recomputing `(projS, projLat, distU)` fresh from scratch** on each edge. | Succeeds if a valid edge `pi` satisfies the envelope; if already within `MAX_ATTACH_DIST` of the final destination node, triggers smooth `LocalMove` arrival (`0.0 m` snap); otherwise rejects (`false`, zero mutation) into deterministic recovery. |
| **Physically in a crossing (`isPhysicallyInCrossing(F)`)** | **Rejected (`false`, zero mutation).** | Deferred via `F.deferRerouteUntilClear = true` until `F` exits the crossing and arrives at far node `u` (BLK-1). |

### 5.4 Formal Attachment & Continuity Invariant Table

| Invariant | Owner | State Protected | When Checked | On Violation | Verifying Test |
|---|---|---|---|---|---|
| **INV-A1 (Zero-Displacement Attachment)** | `PedestrianSystem` | `F.x, F.y, F.z, F.progress, F.pi, F.s, F.lat` | Immediately before/after every `attachRouteContinuously()` & ticks `1..5` | `computeValidatedAttachment()` returns `false` with zero writes; deterministic recovery runs | `BLK2-T1`–`BLK2-T6` |
| **INV-A2 (Progress–Coordinate Identity)** | `PedestrianSystem` | `F.progress === F.cum[F.pi] + F.s` | Post-install and every active tick in `followRoute` / `updateFollower` | Maintained directly in `commitAttachment`, `followRoute`, `nextEdge`, and `updateFollower` | `B1–B9`, `BLK2-T1`–`BLK2-T6` |
| **INV-A3 (No Silent Group Truncation)** | `PedestrianSystem` | `Group.members`, `AttachmentPlanScratch` | Every `installGroupMidRouteReroute()` & `makeGroup()` | Rejects (`false`, `'group_capacity_exceeded'`) with zero member mutations; deterministic `leaveGroup` + rollback | `HIGH1-T1`–`HIGH1-T3` |
| **INV-A4 (Arrival Continuity)** | `PedestrianSystem` | `(p.x, p.z)` at `waiting_at_u`, `resyncFollowerAtV`, `arriveMember` | Every arrival tick | No direct position overwrite; off-graph completion strictly via `LocalMove` | `BLK2-T5`, `B1–B9` |

---

## 6. Obstruction Detection & Two-Stage Braking Model (BLK-3)

### 6.1 Strict Forward-Only Obstruction Classification (`BLK-3`)

For any outdoor walking/following pedestrian `p` currently on edge `e_cur = (p.path[p.pi], p.path[p.pi + 1])` at forward position `p.s` (`p.progress = p.cum[p.pi] + p.s`):

1. **Cleared edges (`j < p.pi`):** Never scanned; ignored completely.
2. **Current edge (`j === p.pi`) — edge-level obstruction already entered (`p.s > 0`), or point-obstruction behind `p` (`obsS <= p.s`):**
   - **Never reverses or sets `stopCoord = cum[p.pi] < p.progress`!**
   - Treated as **Case B (already committed)**: `p` continues safely forward along `e_cur` to node `v = p.path[p.pi + 1]` (`groupWait(L)` ignores trailing braking/waiting followers so `L` never stalls on `e_cur`). At `v` (once `!isPhysicallyInCrossing(p)`), checks upcoming edge `p.pi + 1` and reroutes from `v` if needed.
3. **Current edge (`j === p.pi`) — optional future point-obstruction strictly ahead of `p` (`obsS ∈ (p.s, e_cur.len)`):**
   - If `isPhysicallyInCrossing(p)`: **BLK-1 overrides** — finish clearing the roadway to far node `v` first.
   - Otherwise `stopCoord = p.cum[p.pi] + obsS > p.progress` (`rem = stopCoord - p.progress > 0`).
   - If `rem >= 0.02 m`: run Stage 1 envelope establishment (`aExactStop(rem, p.v, dt)`) and stop cleanly at `stopCoord` without overshoot or backward snap.
   - **Fallback when safe braking distance is unavailable (`rem < 0.02 m` while `p.v > 0.6 m/s`, below physical reaction distance):** finish clearing forward to `v` (same as Case 2) rather than snapping backward or instantaneously zeroing velocity.
4. **Future edges (`j >= p.pi + 1`):**
   - Upcoming-obstruction scan starts **strictly at `j = p.pi + 1`**:
     - Leaders / solo walkers (`followRoute`): inspect `j = p.pi + 1` (braking lookahead activates when `rem = p.cum[p.pi + 1] - p.progress <= D_min(v_max, 3.0) + 0.25 m`, stopping smoothly at exact node `u = p.path[p.pi + 1]`!).
     - Followers (`updateFollower`): scan `j = p.pi + 1 .. Math.min(p.path.length - 2, L.pi)` for earliest untraversable edge `obsPi`.
   - **Hard BLK-3 Guard (checked before EVERY Stage 1 / Stage 2 braking step):**
     `if (stopCoord < p.progress - 1e-12) return /* impossible; treat as already committed */`.
   - Because `j >= p.pi + 1` and `p.s < e_cur.len`, `stopCoord = p.cum[j] > p.progress` holds strictly `[PROVEN]`.

### 6.2 Two-Stage Discrete Braking Controller (Exact Equations)

- **Stage 1 (Initial Envelope Establishment — executes ONCE per `obsPi` when `!p.brakeEstablished`):**
  $$v_{\text{exact}}(r, a, \Delta t) = \begin{cases} 0, & r \le 0, \\ \dfrac{r}{(m+1)\,\Delta t} + \dfrac{m}{2}\,a\,\Delta t, & r > 0,\; m = \left\lfloor \dfrac{-1 + \sqrt{1 + 8 r / (a\,\Delta t^2)}}{2} \right\rfloor, \end{cases}$$
  $$a_{\text{exact}}(r, v, \Delta t) = \frac{K\,v\,\Delta t - r}{\frac{1}{2}\,K(K+1)\,\Delta t^2}, \qquad K = \max\!\left(1,\, \left\lceil \frac{2 r}{v\,\Delta t} \right\rceil\right).$$
  If `rem > 0 && p.v - 3.0 * dt > vExact(rem, 3.0, dt) + 1e-12`, set `p.brakeDecel = Math.max(3.0, aExactStop(rem, p.v, dt))`; else `p.brakeDecel = 3.0`. Set `p.brakeEstablished = true`.
- **Stage 2 (`p.brakeEstablished === true` — `p.brakeDecel` strictly immutable `[PROVEN]`):**
  - `vs = vExact(rem, p.brakeDecel, dt)`
  - `vt = Math.min(vCruise, vs) * avoidFactor` (controlled re-acceleration `+2.0 m/s²` permitted below `vs` after avoidance release; strictly bounded by `vs` `[PROVEN]`)
  - `dv = Math.max(-p.brakeDecel * dt, Math.min(2.0 * dt, vt - p.v))`
  - `p.v = Math.max(0, p.v + dv)`
  - `p.progress = (rem - p.v * dt <= 1e-12) ? stopCoord : p.progress + p.v * dt`
  - Transition to `waiting_at_u` **only** when `p.progress === stopCoord && p.v === 0 && !isPhysicallyInCrossing(p)`.
  - Anti-livelock stall tracking during `braking_to_stop`: `vStall = Math.min(0.05, 0.08 * p.v0)`; if `rem > 0 && p.ghost <= 0 && p.v < vStall && (p.v < vs * 0.99 || p.v === 0)`, `p.stuck += dt`; at `p.stuck >= 12.0 - 1e-12`, set `p.ghost = 2.5; p.stuck = 0`; decay `p.stuck = Math.max(0, p.stuck - 0.5 * dt)` only when `p.v >= 0.2`.

### 6.3 Formal Obstruction & Braking Invariant Table

| Invariant | Owner | State Protected | When Checked | On Violation | Verifying Test |
|---|---|---|---|---|---|
| **INV-B1 (Non-Backward Progress)** | `PedestrianSystem` | `p.progress`, `(p.x, p.z)` | Every braking/obstruction tick | Hard guard rejects `stopCoord < p.progress`; edge-level obstructions only scanned for `j >= p.pi + 1` | `BLK3-T1`–`BLK3-T5` |
| **INV-B2 (Stage 2 Constant `brakeDecel` & No Overshoot)** | `PedestrianSystem` | `p.brakeDecel`, `p.v`, `p.progress <= stopCoord` | Every Stage 2 tick | Inductively guaranteed `[PROVEN]` | `B1`, `B2`, `B4`, `B10` |
| **INV-B3 (No Unmodelled Velocity Reset)** | `PedestrianSystem` | `p.v` at arrival & settle tick | Transition `braking_to_stop → waiting_at_u` | Requires `p.progress === stopCoord && p.v === 0 && !isPhysicallyInCrossing(p)` | `B1–B4`, `B6`, `B10` |

---

## 7. Group Rerouting, Leader Authority & Recovery (Cases A, B, C + HIGH-3 + MED-2)

### 7.1 Refined Obstruction Cases Obeying BLK-1, BLK-2, BLK-3

- **Case A (Pedestrian or entire group has NOT entered $E_{\text{obs}}$):**
  - Leader (and any follower) brakes smoothly to exact node `u` (clearing any crossing first per BLK-1).
  - Once leader is at `u` (`!isPhysicallyInCrossing(L)`), `CityLifeSystem` enqueues `high`-priority `u → dest`.
  - When `u → dest` resolves: `installGroupMidRouteReroute` atomically attaches `L` and all co-located followers passing `computeValidatedAttachment` within `u`'s envelope (BLK-2, HIGH-1). Any trailing follower still approaching `u` on a valid preceding edge keeps walking/braking to `u`, then attaches cleanly upon arrival at `u` (`0.0 m` jump).
- **Case B (Solo pedestrian or entire group is ALREADY traversing $E_{\text{obs}}$):**
  - Per BLK-3, everyone already past `cum[obsPi]` finishes $E_{\text{obs}}$ smoothly forward to `v` (never reversing, never stalling on a crossing). Once at `v` and `!isPhysicallyInCrossing`, checks next edge and reroutes from `v` if needed.
- **Case C (Mixed group occupancy: `L` and/or `F1` already on $E_{\text{obs}}$; trailing `F2, F3` still on preceding edge(s) `< obsPi`):**
  - `L` (and `F1`) safely finish $E_{\text{obs}}$ to `v` (`groupWait(L)` ignores members with `rejoinStage !== 'none'`).
  - `F2, F3` brake smoothly along their preceding valid edges (clearing any crosswalk onto far sidewalk per BLK-1) to exact node `u` (`waiting_at_u`), never advancing onto $E_{\text{obs}}$.
  - Once `L` is at `v` (`!isPhysicallyInCrossing(L)`) and `F_i` is in `waiting_at_u`, `CityLifeSystem` enqueues `high`-priority `rejoin_group` (`u → v`, `expectedLeaderId = L.id`, `groupId`, `groupGen`).
  - During `walking_rejoin`, `F_i` runs `followRoute()` with `crossingAuthOwner = 'self'` (HIGH-3 — independently obeys every crossing signal on its detour!).
  - At `v`, `resyncFollowerAtV` re-attaches `F_i` via `attachRouteContinuously(F_i, L.path, L.cum, vIdx)` (zero jump, `minAttachPi = vIdx` if `projS < 0`, never stepping onto `E_obs = vIdx - 1`, never snapping backward when `goal < F_i.progress`).
  - If `u → v` fails or `L` exceeded `REGROUP_WAIT_MAX = 25 s` and left `L.path`: `leaveGroup(F_i)` restores `F_i.v0 = F_i.baseV0`, `CityLifeSystem` runs single-owner `releaseReservationIfAny` (leaving `L`'s reservation intact), and `F_i` executes the 8-step home fallback from `u` or `v`.

### 7.2 Leader Removal, Incapacitation & Promotion (`promoteGroupLeader`)

When `leaveGroup(p)` removes leader `p` (`p.slot === 0`) from a group with `>= 2` remaining members (`newL = peds[g.members[0]]`):
1. `g.epoch++`; cancel any pending `RouteQueue` request owned by old leader `p`.
2. Recompute `groupV = effectiveGroupSpeed(g.members)` (preserving every member's immutable `baseV0`).
3. **Crossing continuity (INV-X4):**
   - If `isPhysicallyInCrossing(newL)`: set `newL.crossOk = true`, `newL.crossingAuthOwner = 'self'`, `g.authorizedCrossingId = newL.physCrossingId`, `g.authorizedCrossingPi = newL.pi`, `g.authorizedPathRef = newL.path`.
   - Else: set `newL.crossOk = false`, `newL.crossingAuthOwner = 'self'`, `g.authorizedCrossingId = -1`, `g.authorizedCrossingPi = -1`, `g.authorizedPathRef = null`.
4. **Branch compatibility:** If `newL.rejoinStage === 'none'` and every remaining member shares `newL.path` (or is braking toward a node on `newL.path`), group continues seamlessly under `newL` (`0.0 m` jump). Otherwise, any member on an incompatible detached branch cleanly leaves via `leaveGroup` (restoring `v0 = baseV0`, keeping its own crossing occupancy per BLK-1, retaining or rolling back its own reservation via `CityLifeSystem`).

---

## 8. Generation & Version Validation (HIGH-2)

Every `RouteRequest` captures 7 immutable stamps at enqueue time:
`pedId`, `pedGen`, `destGen`, `groupId`, `groupGen`, `networkVersion`, `policy` + live-tracked `reqObstructionVer`, `reqRestrictionVer`.

| Check Point | Validated Fields | On Mismatch |
|---|---|---|
| **Dequeue (before A* starts)** | `networkVersion`, `pedGen`, `destGen`, `groupId/groupGen` (if grouped), `expectedLeaderId` (if `rejoin_group`), `!ped.held`, `!disposed` | Emit `'cancelled'` (or `'superseded'` if `destGen` changed) with `0` A* expansions. Update `reqObstructionVer`/`reqRestrictionVer` to current versions (no restart consumed!). |
| **In-Flight A* Resume (every tick)** | Same lifecycle/gen fields + `obstructionVersion` (+ `restrictionVersion` if `!policy.allowRestricted`) | Lifecycle/gen mismatch → abort immediately (`'cancelled'`/`'superseded'`). Obstruction/restriction mismatch → reset `RouteScratch` and restart A* (`restarts++`); on `restarts > 2` → emit `'route_invalidated'`. `costVersion` changes NEVER restart (frozen `snapCrowd`/`snapPenalty`). |
| **Pre-Commit (immediately before installation)** | All 7 stamps + `!isPhysicallyInCrossing(p)` + live edge-by-edge check `costModel.isEdgeTraversable(e, rev, policy)` on every edge of `path` | Lifecycle/gen mismatch → discard (`'cancelled'`/`'superseded'`, no double release). Live edge blocked → treat as `'route_invalidated'`. In crossing → defer (`deferRerouteUntilClear = true`, BLK-1). |

**Invariant `INV-G1`:** Owned by `RouteQueue` + `CityLifeSystem`; checked at all 3 gates above; prevents stale/reused ped or group slot installation (`HIGH2-T1`–`HIGH2-T6`).

---

## 9. Reservation Lifecycle & Exact-Once Rollback (MED-1 + MED-4)

**Invariant `INV-R1` (Single-Owner Exact-Once Reservation Conservation):**
- Owner: `CityLifeSystem` (`releaseReservationIfAny(c)` is the ONLY function calling `BuildingRegistry.releaseArrival`).
- State protected: `CitizenRecord.reservedBuildingId`, `BuildingRegistry.pendingArrivals`.
- Checked: After every destination change, route outcome, clock jump, hold, and `reservationDrift() === 0` diagnostic.
- **Destination-change ordering (`MED-1`):** `c.destGen++` → `routeQueue.cancelByCitizen(c.id)` → `releaseReservationIfAny(c)` → (only if `c.reservedBuildingId === -1`) `reserveArrival(newBuildingId, 1)`.

| Outcome (Submission or Terminal) | Reservation Action (Owned by `CityLifeSystem`) | Citizen Next Action |
|---|---|---|
| Submission: `'enqueued'` | Keep newly acquired reservation (`c.reservedBuildingId`) | Wait for async `onRouteOutcome` |
| Submission: `'coalesced'` | **No duplicate reservation**; if destination changed, release-before-reserve already ran (`MED-1`) | Wait for coalesced request |
| Submission: `'rejected_overloaded'` | Immediate `releaseReservationIfAny(c)` (sync, exact-once) | Staggered `normal` retry (`+0.15 h` + deterministic hash jitter); if `rejoin_group`, `leaveGroup` + home fallback |
| Terminal: `'completed'` | Keep reservation (consumed on `onCitizenEnteredBuilding` or released on `onCitizenArrivedOutdoor`) | Install route via `attachRouteContinuously` / `startTripWithRoute`; if install returns `false`, treat as `'unreachable'` |
| Terminal: `'inaccessible'` / `'unreachable'` / `'expansion_limit'` / `'route_invalidated'` / `'evicted'` | `releaseReservationIfAny(c)` (exact-once, ONLY if `c.destGen === req.destGen`) | For `start_trip`: stagger retry (`+0.15 h`). For `reroute_dest` / `rejoin_group`: execute 8-step **home fallback** (ZERO new reservation for `homeBuildingId`; protected resident home slot; if `!hasTraversableOutgoingEdge(u)`, hold at `u` without flooding `high` queue and retry at `normal` priority every `0.15 h`, escalating to `high` only when `obstructionVersion` / `restrictionVersion` changes). |
| Terminal: `'cancelled'` / `'superseded'` | `releaseReservationIfAny(c)` only if `c.destGen === req.destGen` (idempotent; `'superseded'` already released in `MED-1`) | Clock jump: `reconcileAllAtClock` resets all `pendingArrivals = 0` & `reservedBuildingId = -1` without synthetic physical callbacks (`0` drift). |

---

## 10. `RouteQueue` Scheduling & Computational Budgets

Retained intact from the approved architecture:
- **Queues & Pool:** Fixed request pool (`maxPending = 256` on `<= 8×8` blocks, `512` on `> 8×8`), two FIFO rings (`high`, `normal`), zero per-request heap allocation.
- **Scheduling:** Single non-preemptive in-flight A* search using one preallocated `RouteScratch` (`Float64Array`/`Int32Array` binary heap + monotonic stamp); `3:1` weighted round-robin tightening to `1:1` when `simTick - normalHead.enqueuedTick >= 15` (aging threshold).
- **Overload (D3):** At saturation, incoming `normal` → immediate `'rejected_overloaded'`; incoming `high` → LIFO-evict newest queued `normal` (exact-once `'evicted'` rollback) or `'rejected_overloaded'` if no `normal` exists.
- **Budgets:**
  - `<= 8×8`: `maxExpansionsPerTick = 2000`, `maxRoutesPerTick = 12`.
  - `> 8×8`: `maxExpansionsPerTick = 4000`, `maxRoutesPerTick = 20`.
  - Per-route expansion cap: `max(512, nodes.length * 2)`.
  - Max search restarts per request on obstruction/restriction change: `2` (3rd → `'route_invalidated'`).
- **Consistent Cost Snapshots:** Lazy Snapshot-on-Pause (`snapCrowd: Float32Array(E)`, `snapPenalty: Float32Array(E)` copied via `TypedArray.set()` only when `in_flight` pauses across a tick boundary) guarantees 100% single-version A* optimality with zero restarts on 1 Hz crowd updates `[PROVEN]`.
- **Determinism:** Zero `Math.random()`, zero `performance.now()` decisions; deterministic neighbor expansion order (ascending edge list order) and deterministic binary-heap tie-breaking `(f, g, nodeId)`.

---

## 11. Dynamic Edge-Cost Model & Crowd Sampling

- **Edge flags (`Uint8Array(E)`):**
  - `EDGE_OBSTRUCTED = 1 << 0` (hard physical block — **NEVER** bypassed by any `RoutePolicy`, including priority walking!)
  - `EDGE_RESTRICTED = 1 << 1` (hard policy gate — traversable ONLY when `policy.allowRestricted === true`; standard residents use `allowRestricted: false`)
  - `EDGE_BLOCKED_AB = 1 << 2`, `EDGE_BLOCKED_BA = 1 << 3` (directional blocks)
- **Effective traversal cost:**
  `cost = isTraversable(e, rev, policy) ? (e.cost + edgeCrowd[e.id] * policy.crowdWeight + edgePenalty[e.id] * policy.penaltyWeight) : Infinity`.
  (`DEFAULT_ROUTE_POLICY`: `allowRestricted = false, crowdWeight = 1.0, penaltyWeight = 1.0`; `PRIORITY_ROUTE_POLICY`: `allowRestricted = true, crowdWeight = 0.25, penaltyWeight = 0.25`, still blocked by `EDGE_OBSTRUCTED`!).
- **1 Hz Crowd Sampling (end of `PedestrianSystem.step()` on `simTick % 30 === 0`, zero allocation):**
  - Zero scratch `edgeCounts: Uint16Array(E)`.
  - Iterate `activeOutdoorIds[0 .. activeOutdoorCount - 1]` (dense 8D.1 index).
  - Skip settled LOD 2 (`isSettledOutdoorPed(p)`), `p.path.length < 2`, `p.local !== null`, or `rejoinStage ∈ {'waiting_at_u', 'routing_rejoin'}` (no active edge).
  - Count each moving pedestrian (including each group member individually) on **exactly one** edge `e = edgeBetween(p.path[p.pi], p.path[p.pi + 1])` (zero double-counting).
  - Crossings (`e.crossing >= 0`) are counted explicitly on their crossing edge (capped density denominator `Math.max(4, e.len)`), with crossing congestion weighted by `1.25x` so dense crosswalk bottlenecks naturally encourage nearby alternate crossings when available.
  - Smooth deterministically: `density = count / Math.max(4, e.len)`, `instant = Math.min(25, density * 3.5 * (e.crossing >= 0 ? 1.25 : 1.0))`, `next = 0.7 * old + 0.3 * instant`, clamping `< 0.005` to `0` (`costVersion++` only if any edge changed).

---

## 12. Corrected Termination Bound & Explicit Assumptions

Adopted bound **`[TRACE-VALIDATED]`** (not claimed as a complete proof):

$$T_{\text{arrive}}(r_0) \le 20\,r_0 + 14.5\,\left\lceil \frac{r_0}{\Delta r_{\text{ghost}}^{\text{lb}}(v_c)} \right\rceil + 6\,\Delta t$$

where:

$$\Delta r_{\text{ghost}}^{\text{lb}}(v_c) = (2.5 - 3\,\Delta t)\,v_c - \frac{v_c^2}{2\,a_{\text{acc}}} - \frac{v_c^2}{2\,a_{\text{nom}}} \qquad (\ge 2.3724\text{ m for } v_c \in [1.2673, 2.2475]\text{ m/s}).$$

- **Why `+6Δt` (`0.20 s`) instead of `+2Δt`:** Accounts for (i) final manifold arrival + settle tick (`2Δt`), (ii) end-of-tick `ghost` activation lag (`1Δt` between `stuck >= 12.0` and first `avoidFactor = 1.0` tick), and (iii) up to `3Δt` of discrete Stage 1/2 and `v < vStall` boundary-crossing quantization under alternating avoidance pulses.
- **Explicit Assumptions (all required — termination is CONDITIONAL):**
  - **(A1)** `[ASSUMED]` Speed range `F.v0 >= 0.625 m/s`, `v_c = 1.45 * F.v0 ∈ [1.2673, 2.2475] m/s`, `v_stall = 0.05 m/s`.
  - **(A2)** `[ASSUMED]` Fixed `dt = 1/30 s`, finite `r_0 > 0`, fixed `obsPi` in Stage 2.
  - **(A3)** `[ASSUMED]` `avoid()` returns `[0, 1]` and is bypassed (`1.0`) while `F.ghost > 0`.
  - **(A4)** `[ASSUMED]` No external abort (`setOutdoorHold`, clock jump, `goHomeQuietly`, `leaveGroup`).
  - **(A5)** `[ASSUMED]` No repeated closer secondary obstructions `newObsPi < F.obsStopPi` (each strictly decreases `obsPi`, finite).
  - **(A6 — NEW, from BLK-1 / HIGH-3)** `[ASSUMED]` **No unauthorized red-signal crosswalk lies along the remaining prefix `[F.pi .. obsPi - 1]`.** If a follower must stop at a red walk signal before reaching `u` (e.g., after leader reroute/removal), `ghost` NEVER bypasses traffic signals, so total time becomes $T_{\text{arrive}}(r_0) + T_{\text{signal}}$. *(When already committed/on the crosswalk, `avoidFactor >= 0.35` preserves the bound without extra signal delay.)*

---

## 13. Complete Pseudocode for Critical Transitions

### 13.1 Atomic Two-Phase Route Attachment (BLK-1 + BLK-2 + HIGH-1)

```ts
function computeValidatedAttachment(
  F: Pedestrian,
  newPath: readonly number[],
  newCum: readonly number[],
  startPi: number,
  scratch: AttachmentPlanScratch,
  slot: number,
): boolean {
  // BLK-1 HARD GATE: never attach a new route while physically occupying/exiting a crossing
  if (isPhysicallyInCrossing(F)) return false;
  if (slot < 0 || slot >= scratch.capacity) return false;
  if (!Number.isFinite(F.x) || !Number.isFinite(F.y) || !Number.isFinite(F.z)) return false;

  const n = newPath.length;
  const nodes = this.net.nodes;
  let pi = startPi;
  let hops = 0;

  while (true) {
    if (pi + 1 >= n || hops > MAX_SHORT_EDGE_HOPS) return false;
    const uId = newPath[pi] as number;
    const vId = newPath[pi + 1] as number;
    const U = nodes[uId] as PNode | undefined;
    const V = nodes[vId] as PNode | undefined;
    if (!U || !V || !Number.isFinite(U.x) || !Number.isFinite(U.z) || !Number.isFinite(V.x) || !Number.isFinite(V.z)) {
      return false;
    }
    const e0 = this.net.edgeBetween(uId, vId);
    if (
      !e0 || !Number.isFinite(e0.len) || e0.len <= 0 ||
      !Number.isFinite(e0.dx) || !Number.isFinite(e0.dz) ||
      !Number.isFinite(e0.nx) || !Number.isFinite(e0.nz)
    ) return false;

    // Fresh orthonormal projection from F's exact physical position onto THIS edge
    const rev = e0.a !== uId;
    const dx0 = rev ? -e0.dx : e0.dx;
    const dz0 = rev ? -e0.dz : e0.dz;
    const rx = F.x - U.x;
    const rz = F.z - U.z;
    const projS = rx * dx0 + rz * dz0;
    const projLat = rx * e0.nx + rz * e0.nz;
    const prog = (newCum[pi] as number) + projS;
    if (!Number.isFinite(projS) || !Number.isFinite(projLat) || !Number.isFinite(prog)) return false;

    if (projS >= e0.len - 1e-6) {
      if (pi + 2 < n) { pi++; hops++; continue; }
      return false; // past final edge (caller checks destination arrival separately)
    }
    // BLK-2 ENVELOPE GATE: reject far-behind, off-sidewalk, or mid-crosswalk attachments
    if (projS < -MAX_ATTACH_BACK || Math.abs(projLat) > MAX_ATTACH_LAT || Math.hypot(rx, rz) > MAX_ATTACH_DIST) {
      return false;
    }
    if (e0.crossing >= 0 && projS > WALK_C - 0.5) return false;

    scratch.pi[slot] = pi;
    scratch.s[slot] = projS;
    scratch.lat[slot] = projLat;
    scratch.progress[slot] = prog;
    scratch.minAttachPi[slot] = projS < 0 ? pi : -1;
    return true;
  }
}

function commitAttachment(
  F: Pedestrian,
  newPath: number[],
  newCum: number[],
  scratch: AttachmentPlanScratch,
  slot: number,
): void {
  // BLK-1: NEVER writes F.onRoad, F.crossing, F.crossOk, F.physCrossingId, or F.physCrossingPhase!
  F.path = newPath;
  F.cum = newCum;
  F.pi = scratch.pi[slot] as number;
  F.s = scratch.s[slot] as number;
  F.lat = scratch.lat[slot] as number;
  F.progress = scratch.progress[slot] as number;
  F.minAttachPi = scratch.minAttachPi[slot] as number;
}
```

### 13.2 Physical Crossing State Update (`updatePhysicalCrossingState`)

```ts
function updatePhysicalCrossingState(p: Pedestrian, e: PEdge, authorized: boolean): void {
  if (e.crossing < 0) {
    // Only clear crossing state once physically off any crossing edge
    if (p.physCrossingPhase === 'exiting_curb' || p.physCrossingPhase === 'approaching' || p.physCrossingPhase === 'waiting_curb') {
      p.physCrossingId = -1;
      p.physCrossingEdgeId = -1;
      p.physCrossingDir = 0;
      p.physCrossingPhase = 'none';
      p.crossing = -1;
      p.onRoad = false;
      p.crossOk = false;
    }
    return;
  }
  const crId = e.crossing;
  p.crossing = crId;
  const clearS = e.len - WALK_C + 0.35; // len - 1.90 m
  const enterS = WALK_C - 0.35;         // 1.90 m

  if (p.s >= clearS && Math.abs(p.y - this.city.curbHeight) <= 1e-4) {
    // Traffic-clear boundary crossed: physically on far sidewalk
    p.physCrossingId = crId;
    p.physCrossingEdgeId = e.id;
    p.physCrossingPhase = 'exiting_curb';
    p.onRoad = false;
    return;
  }
  if (p.s > enterS && p.s < clearS) {
    p.physCrossingId = crId;
    p.physCrossingEdgeId = e.id;
    p.physCrossingPhase = 'on_road';
    p.onRoad = true;
    return;
  }
  if (authorized) {
    p.physCrossingId = crId;
    p.physCrossingEdgeId = e.id;
    p.physCrossingPhase = 'committed_entering';
    p.onRoad = true;
    return;
  }
  p.physCrossingId = crId;
  p.physCrossingEdgeId = e.id;
  p.physCrossingPhase = p.s >= WALK_C - 2.0 ? 'waiting_curb' : 'approaching';
  p.onRoad = false;
}
```

### 13.3 Forward-Only Obstruction Scan & Two-Stage Braking (`BLK-3`)

```ts
function findBlockedAheadPi(F: Pedestrian, L: Pedestrian): number {
  const maxJ = Math.min(F.path.length - 2, L.pi);
  // BLK-3: scan STRICTLY ahead (j >= F.pi + 1), never current edge F.pi or cleared edges < F.pi
  for (let j = F.pi + 1; j <= maxJ; j++) {
    const a = F.path[j] as number;
    const b = F.path[j + 1] as number;
    const e = this.net.edgeBetween(a, b);
    if (!e) return j;
    if (!this.costModel.isEdgeTraversable(e.id, e.a !== a, DEFAULT_ROUTE_POLICY)) return j;
  }
  return -1;
}
```

---

## 14. Acceptance-Test Matrix

All tests run deterministically at `dt = 1/30 s` and assert zero conservation drift, zero LOD mismatch, zero reservation drift, immutable `baseV0`, and unchanged v0.5.2 `{ cityLife: false }` golden hashes.

| Category | Test IDs | Exact Verification Coverage |
|---|---|---|
| **Crossing Safety (BLK-1 + HIGH-3)** | `BLK1-T1..T5`, `HIGH3-T1..T5`, `B12a..e` | Route commit attempted while `onRoad === true` rejected (`false`) with `Crossing.onRoad` unchanged; obstruction during crossing defers reroute until far sidewalk; leader crossing with followers waiting; follower rerouted while leader holds crossing auth (must obey `canStart(cr)` independently); leader incapacitated/removed mid-crossing promotes follower preserving `crossOk = true` & `onRoad = true`; group split at crossing; group rejoin after detour; full 8-step crosswalk sequence at min/max speed + blocker + repeated avoidance. |
| **Physical Continuity (BLK-2 + MED-3)** | `BLK2-T1..T6`, `B1..B9` | Follower slightly behind (`-0.37 m`, `0.0 m` jump, no clamp to `0` on ticks `1..5`), far behind (`-2.5 m`, rejected & recovers smoothly), beside within (`0.9 m`) & outside (`1.5 m`), beyond short edges (`>= 2` consecutive short edges with fresh recomputed projections), past end, arrival without snapping (`waiting_at_u`, `resyncFollowerAtV`, `arriveMember`). |
| **Obstruction Handling (BLK-3)** | `BLK3-T1..T6`, `B10`, `B11` | Obstruction ahead on current edge (point barrier), behind/mid-edge on current edge (finishes forward, zero backward snap), on next edge (smooth braking to exact `u`), on cleared edge (ignored), insufficient braking distance (Stage 1 `aExactStop` established once, immutable in Stage 2 + avoidance release), repeated `obstructionVersion` changes (`<= 2` restarts, 3rd → `'route_invalidated'`). |
| **Generations & Stale Requests (HIGH-2)** | `HIGH2-T1..T6` | Pedestrian generation reuse (`pedGen` bump across hold/clock jump/trip); group slot reuse (`groups.indexOf(null)` with fresh `groupGen`); destination change while queued (`destGen` + `MED-1` release-before-reserve); `restrictionVersion` change while queued/in-flight; `obstructionVersion` change during A*; stale/newly-blocked completed path rejected immediately before attachment. |
| **Groups & Scratch Capacity (HIGH-1)** | `HIGH1-T1..T3`, `GRP-T1..T5` | Group size `1` (pass), `MAX_GROUP_SIZE = 8` (atomic pass, zero alloc), `MAX_GROUP_SIZE + 1 = 9` (atomic reject `'group_capacity_exceeded'`, zero silent truncation, zero partial commits); malformed node/edge/direction/normal/cum atomic group rollback (`B13`, `B14`); leader reroute, follower reroute, leader promotion, split, rejoin, mixed edge occupancy. |
| **Reservations & Lifecycle (MED-1 + MED-4)** | `RES-T1..T6` | Every one of the 8 terminal outcomes + synchronous `'rejected_overloaded'` releases at most once (`reservationDrift === 0`); coalesced request does not double-reserve; destination change releases old before reserving new; evicted normal request rolls back exactly once; clock jump clears pending/in-flight searches with zero spurious physical callbacks and `0` drift; home fallback never acquires visitor capacity. |
| **`RouteQueue` & Dynamic Costs** | `RQ-T1..T8`, `DC-T1..T4` | 120-request burst; 3:1 WRR + 15-tick aging fairness; deterministic LIFO normal eviction at saturation; `2000`/`4000` expansion budget; `12`/`20` resolution budget; max `2` restarts; queue saturation & recovery; lazy snapshot consistency across paused A* ticks despite 1 Hz `costVersion` updates; `PRIORITY_ROUTE_POLICY` traverses `EDGE_RESTRICTED` but NEVER bypasses `EDGE_OBSTRUCTED`; 1 Hz crowd smoothing (`0.7/0.3`, `Math.max(4, len)`, crossing weighting). |

---

## 15. Performance & Allocation Verification Plan

Follows the accepted Phase 8D.2 clean benchmark methodology (reporting HP NAS `i7-6500U` timings transparently vs. Mac M1 Pro reference targets):
1. **Pass 1 (Clean Unwrapped Headline `sim.step()`):** Zero spies or hooks across 5 standard workloads (`8×8 busy`, `8×8 full midday`, `8×8 morning rush`, `8×8 night`, `14×14 full midday`), reporting avg, p50, p95, p99 tick ms, 4-point heap (`beforeWarmup → afterWarmup → afterMeasure → afterExplicitGC`), and asynchronously flushed (`await setTimeout(20)`) `PerformanceObserver` GC counts (minor scavenges & major Mark-Sweep).
2. **Pass 2 (Dedicated 120-Route Burst + Subsystem Telemetry):** Separately measures queue depth over time, high/normal avg & p95 completion latency (ticks), max expansions/tick, invalidations/restarts, overload rejections, evictions, reachable route success rate (`>= 99.5%` under normal load, separately reporting overload/inaccessible/unreachable/expansion-limit), **search-time allocations (target `0 B` steady-state)** separated from completed-route `path[]`/`cum[]` allocations, and `AttachmentPlanScratch` zero-alloc hot path.

---

## 16. Remaining Assumptions, Limitations & Unresolved Risks

| Item | Tag | Description & Mitigation |
|---|---|---|
| Speed/timestep/crosswalk bounds (`baseV0 ∈ [0.95, 1.55]`, `dt = 1/30`, crosswalk `len > 3.80 m`) | `[ASSUMED]` | Verified against `CitizenRegistry.ts:370-375` and `PedNetwork.ts`; validated by unit tests. |
| Termination bound `+6Δt` with red-signal exclusion (A6) | `[TRACE-VALIDATED]` / `[ASSUMED]` | Validated across 15,000 adversarial traces (`0` failures, max ratio `0.8619`). Does not include red traffic-light wait `T_signal` if an unauthorized crosswalk precedes `u`. |
| Frozen Phase 8D.2 `setOutdoorHold()` crossing behavior | `[UNRESOLVED]` | Audited `PedestrianSystem.ts:1037-1039`: 8D.2's frozen `setOutdoorHold` clears `p.onRoad = false` unconditionally if invoked while a pedestrian is mid-crosswalk (relevant only to future Phase 8E.1 external holds; left untouched in 8D.3 to preserve frozen 8D.2 behavior, documented as a Phase 8E.1 precondition). |
| Leader `REGROUP_WAIT_MAX = 25 s` vs. congested crosswalk | `[ASSUMED]` | Under heavy crosswalk + far-sidewalk congestion (`> 25 s`), leader resumes at `25 s` to avoid deadlock while follower safely finishes crossing and rejoins or detaches cleanly with zero drift. |
| Extreme `< 0.01 m` toe-of-edge deceleration | `[UNRESOLVED]` | Stage 1 `aExactStop` can reach `~42 m/s²` for 1–2 ticks (`33–67 ms`) if an obstruction materializes millimeters ahead of a moving walker; physically required by hard no-entry. |

---

## 17. Exact Phase 8D.3 Implementation Sequence (Bounded Subphases)

- **8D.3a — `PedEdgeCostModel` & 1 Hz Crowd Sampling:** Create `src/simulation/pedestrians/PedEdgeCostModel.ts`; add versioned flags, dynamic cost evaluation, `isNodeAccessible`, `hasTraversableOutgoingEdge`, and zero-alloc 1 Hz `sampleCrowd()` hook at the end of CityLife `PedestrianSystem.step()`.
- **8D.3b — `RouteQueue` & Lazy Snapshot-on-Pause Dynamic A*:** Create `src/simulation/pedestrians/RouteQueue.ts` (fixed pool, 3:1 WRR + 15-tick aging, LIFO normal eviction, single `RouteScratch`, Lazy Snapshot-on-Pause, max 2 restarts, exact-once outcomes, generation/version checks). Keep legacy `PedNetwork.route(from, to)` untouched.
- **8D.3c — Crossing Isolation, Atomic Attachment, Two-Stage Braking & Group Recovery:** Extend `Pedestrian.ts` (plain scalar fields) and `PedestrianSystem.ts` (`AttachmentPlanScratch`, `computeValidatedAttachment`/`commitAttachment`, `updatePhysicalCrossingState`, `Group` gen/epoch/crossing auth, `promoteGroupLeader`, BLK-3 forward-only obstruction scan, Stage 1/2 discrete braking, CityLife `updateFollower` non-backward/no-zero-clamp advance). Keep `{ cityLife: false }` path untouched.
- **8D.3d — `CityLifeSystem` Async Integration & Single-Owner Rollback:** Integrate `CityLifeSystem` with `RouteQueue` (`destGen`, `MED-1` release-before-reserve, `onRouteOutcome`, 8-step home fallback, clock-jump flush, D1 sync boundary for staff & bus alight).
- **8D.3e — Full Verification, Benchmarks & Documentation:** Implement `tests/phase8d3-dynamic-routing-queue.test.ts` (all Section 14 suites), run full regression (golden hashes, Foundation, 8B, 8C, 8D.1, 8D.2, group spacing, `typecheck`, `build`, `verify`), run Pass 1 + Pass 2 benchmarks with flushed GC observers, write `docs/phase-8d3-dynamic-routing-queue.md`, update roadmap/architecture docs, commit & push.

---

## 18. Source Audit & Independent Verification Log (Section 9 Compliance)

- **Files & Functions Inspected (Commit `6ad2b03eebd9c851855beb13f58737fa51416369`):**
  - `src/simulation/pedestrians/PedestrianSystem.ts`: `step()`, `onTimeJump()`, `reconcileCitizenAtBuilding()`, `setOutdoorHold()`, `goHomeQuietly()`, `startTrip()`, `makeGroup()`, `leaveGroup()`, `disband()`, `effectiveGroupSpeed()`, `followRoute()`, `nextEdge()`, `placeOnEdge()`, `updateFollower()`, `groupWait()`, `avoid()`, `moveLocal()`, `finishLocal()`, `arrive()`, `arriveMember()`, `canStart()`, `lanesClear()`, `blocks()`, `holdsPhase()`, `demand()`, `planBus()`, `giveUpWaiting()`.
  - `src/simulation/pedestrians/Pedestrian.ts`: `Pedestrian`, `isSettledOutdoorPed()`, `makePedestrian()`.
  - `src/simulation/pedestrians/PedNetwork.ts`: `WALK_C`, `latFloor()`, `route()`, `edgeBetween()`.
  - `src/simulation/citylife/CityLifeSystem.ts`: `step()`, `reconcileAllAtClock()`, `executeIntent()`, `releaseReservationIfAny()`, all 8 lifecycle callbacks, `checkLodConsistency()`, `reservationDrift()`.
  - `src/simulation/citylife/CitizenRegistry.ts`, `CitizenTypes.ts`, `ActivityPlanner.ts`, `types.ts`, `Simulation.ts`, and `TrafficSystem.ts` (`CrosswalkGate` calls at lines 855–860, 949).
- **New Real-Codebase Findings Discovered During Inspection:**
  1. **`leaveGroup()` mid-crossing leader promotion bug (`PedestrianSystem.ts:1380-1388` + `1496` + `1529`):** Followers never set `crossOk = true`; promoting a mid-crossing follower to `slot === 0` caused `followRoute()` to apply `limit = waitS` and clear `onRoad = false` on the tarmac. Resolved by `promoteGroupLeader()` (`INV-X4`).
  2. **Legacy `40 s` rescue snap (`PedestrianSystem.ts:1547-1552`):** Could snap `p.s = len` across an obstructed edge if `waiting` wasn't set during halted reroute states. Resolved in `MED-6`.
  3. **Phase 8D.2 `setOutdoorHold()` crossing-clear note (`PedestrianSystem.ts:1037-1039`):** Logged honestly as `[UNRESOLVED]` for future Phase 8E.1 (left untouched in frozen 8D.2).
- **Independent In-Memory Numerical Simulations Executed (Zero Files Modified):**
  - **T1 (`15,000` randomized + adversarial braking traces vs. `+6Δt` bound):** `0` failures, `0` overshoots, `0` Stage-2 `brakeDecel` escalations; worst observed ratio `0.8619` (`53.233 s` vs. `61.764 s` bound at `r_0 = 2.3532 m, v_c = 1.2687 m/s, mode = creep_above`).
  - **T2 (`6` BLK-2 attachment geometry cases including 2-hop short-edge advance):** `6/6` passed; max reconstruction error `<= 1e-12 m`.
  - **T3 (`120`-route burst: 30 high + 90 normal):** Drains in `15` ticks (`0.50 s`), `max_exp/tick = 2000`, high avg `1.77 t` / p95 `4 t`, normal avg `8.12 t` / p95 `13 t`.
  - **T4 (`5` full 8-step crosswalk traces, B12a–B12e):** `5/5` passed (`min_v_onRoad >= 0.490 m/s`, `onRoad` clears at `s >= 12.60 m`, braking starts strictly after `!onRoad`).
- **Key Changes vs. Earlier Proposal:** Removed crossing-field resets from `commitAttachment()`; introduced dedicated physical crossing state machine & explicit `Group` crossing authorization; added BLK-2 spatial attachment envelope & CityLife non-backward/no-zero-clamp follower progress; added BLK-3 forward-only obstruction scanning (`j >= p.pi + 1`); replaced `new Array(8)` with flat typed `AttachmentPlanScratch`; added 7-field generation/version validation; adopted `+6Δt` `[TRACE-VALIDATED]` bound with explicit Assumption A6.

---

**STOP.** Awaiting separate explicit implementation authorization for **Phase 8D.3**.
