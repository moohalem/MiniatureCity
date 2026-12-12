# Phase 8D.3 Independent Architecture Review and Implementation Specification

## PedNetwork Dynamic Edge Costs and Computationally Bounded RouteQueue

**Baseline audited:** `phase-8-city-life` @ `6ad2b03eebd9c851855beb13f58737fa51416369` (Phase 8D.2)
**Proposal audited:** Antigravity "Phase 8D.3 Consolidated Implementation Specification (Design Correction Round 2)", supplied as `docs/agy_response.md`
**Status:** Design only. No source, test, documentation, configuration or Git state was modified by this review. This document does not authorize implementation.

### Claim classification

| Tag | Meaning |
|---|---|
| `[PROVEN]` | Follows by algebra or by construction from the stated design, independent of simulation traces. |
| `[SOURCE-VERIFIED]` | Read directly in the baseline source at the cited file and line. |
| `[TRACE-VALIDATED]` | Expected to hold from reasoning about the update loop, but must be confirmed by the named test. Never upgraded to proven by a passing trace. |
| `[ASSUMED]` | Precondition this design depends on. Listed again in Section 19. |
| `[UNRESOLVED]` | Open; not solved by this design. |

Line numbers refer to `src/simulation/pedestrians/PedestrianSystem.ts` (PS), `PedNetwork.ts` (PN), `src/simulation/traffic/TrafficSystem.ts` (TS), `Signals.ts` (SG), `src/simulation/citylife/CityLifeSystem.ts` (CL), `BuildingRegistry.ts` (BR) and `src/simulation/Simulation.ts` (SIM) at the baseline commit.

---

## 1. Executive verdict

**Verdict on the Antigravity proposal: NOT READY. Replace the mid-route attachment, crossing, braking and group-recovery parts. Keep the computational core.**

What is sound in the proposal and is retained here, with corrections:

- `PedEdgeCostModel` as a separate owner of dynamic edge state, versioned hard closures, 1 Hz crowd sampling over the 8D.1 dense outdoor index.
- `RouteQueue`: fixed pool, high and normal rings, 3:1 weighted round robin with aging, one non-preemptive in-flight search, one reusable scratch, per-tick expansion and resolution budgets, per-route cap `max(512, 2N)`, two restarts, explicit terminal outcomes, zero-allocation search.
- `CityLifeSystem` as the single owner of reservation rollback. The 40 s watchdog finding (MED-6). The leader-promotion finding (part of HIGH-3).

What is rejected, and why (details in Section 2.3):

1. **The point-obstruction fallback walks through a hard obstruction** (P0). "rem < 0.02 m and v > 0.6 m/s: finish clearing forward" crosses the barrier.
2. **Trailing followers are left on the old path array while the leader gets a new one** (P0). In the baseline that makes `leaderDone` true (PS:1637): those followers' goal becomes the end of the old route and `leaderCommitted` becomes true (PS:1696), so they walk the old route through the obstruction and across every crossing without authorization.
3. **Inherited crossing authorization is still unbounded in time** (P0, pre-existing, not fixed by INV-X3). A follower can step onto a roadway long after the group's occupancy lapsed and traffic grants resumed.
4. **A second crossing state machine (`physCrossingPhase`) duplicates `crossing/crossOk/onRoad` and has a missing transition** (P1). A pedestrian that leaves a crossing edge without a sampled tick in `exiting_curb` (watchdog snap, PS:1551) keeps `on_road` forever, so every later reroute is deferred forever.
5. **Negative follower progress with `minAttachPi`, the attachment envelope and the two-stage braking controller are unnecessary.** Their constants are not derived from source geometry, and the existing curb-limit controller already guarantees no overshoot and no backward motion.
6. **The termination bound is not a bound** (P1). It is contradicted by three source facts (Section 2.3, A6). It is replaced by a provable decision-time bound plus a conditional physical bound.
7. **`setOutdoorHold()` on a pedestrian on the roadway is left `[UNRESOLVED]`** although it is a reachable P0 traffic-safety hole in the shipped 8D.2 API.

**Replacement design ("prefix splice"), in one paragraph.** A route change never touches any pedestrian's current edge. Trip starts install exactly as the baseline `startTrip()` does, only with a path computed asynchronously. Mid-route reroutes (8D.3 needs them only for hard closures) choose a hold node `u` strictly ahead of every member of the walking unit. The walking unit is a solo walker or a whole group. The new route is computed from `u`, and the shared path array is replaced by `prefix(…u) ++ route(u…)`. Every member's `(path prefix, cum prefix, pi, s, lat, progress, crossing, crossOk, onRoad)` is unchanged by the install, so physical continuity and crossing occupancy are preserved by construction. Only two other operations exist. A solo walker may turn around on its current edge, which is exact algebraically and only allowed off the roadway. A group that straddles a closure dissolves into solo walkers. There is no follower re-projection, no negative follower progress, no rejoin protocol and no second crossing state machine. Crossing safety rests on one representation: per-member `crossOk`, plus a group crossing token that is only valid while the group's occupancy of that crossing is continuous.

**Scope boundary.** 8D.3 adds no closure producer (no cordons, no 8E.1 behavior). Closures are an API exercised by tests. Restricted-access policies, directional blocks and priority walkers are deferred (Section 12.4).

---

## 2. Source audit findings

### 2.1 Verified execution model

**Tick order** `[SOURCE-VERIFIED SIM:211-249]`: `environment` → `buildingRegistry.syncClock` + `cityLife.step` (CL:108; dispatches trips) → `traffic.step` → `cityEvents.step` → `pedestrians.step`.

**Within `PedestrianSystem.step`** `[SOURCE-VERIFIED PS:616-709]`:
1. Reset every crossing's `claim = false; waiting = 0` (PS:633-636).
2. `findSirens`, then the 0.5 s management cadence.
3. `buildHash`.
4. CityLife mode: snapshot `activeOutdoorIds`, then per pedestrian either the LOD 2 settled fast path (PS:663-675) or `updateFollower`/`updateLeader` followed by `animate`.
5. Recount `crossing.onRoad` from scratch as the number of outdoor pedestrians with `p.onRoad && p.crossing >= 0` (PS:680-685).

**Traffic consumes the crossing state on the next traffic step** `[SOURCE-VERIFIED]`:
- `TS:949` `updateReservations` refuses a new turn grant while `blocks(inLane, outLane, wait)` is true. `blocks` is true if any crossing on that in-lane or out-lane has `onRoad > 0`, or `claim && wait < 6` (PS:2212-2223).
- `TS:860` `holdsPhase` keeps the green only while `t < MAX_GREEN + 30 = 56 s` (SG:55). **Signals can change while people are on the road. Roadway safety is enforced by grant gating, not by the signal.**
- **Grants already issued are never revoked by pedestrians.** They are excluded only at the moment a walker starts, by `canStart → lanesClear` (PS:2160-2208). `lanesClear` checks granted vehicles, vehicles past `length − 3.9`, braking distance, reserved turns into the out-lanes and vehicles near the out-lane start.

**Traffic-safety theorem of the baseline** `[PROVEN from the above]`. A pedestrian on crossing `c` is safe from vehicles if:
- (a) at the tick it acquired occupancy, `canStart(c) === 0`, and `c.onRoad > 0` at the end of every pedestrian tick since then until it leaves the roadway; or
- (b) it acquired occupancy while `c.onRoad > 0` was continuously true since some (a)-event.

Any acquisition outside (a) and (b) may meet a vehicle granted while `c.onRoad` was 0. This is the safety contract 8D.3 must preserve (Section 5).

**Crossing geometry** `[SOURCE-VERIFIED PN:30, 618-619, PS:1481, 1529, 1602-1610]`:
- `WALK_C = 2.25`. Roadway is `s ∈ [WALK_C, len − WALK_C]`.
- Waiting point `waitS = WALK_C − 0.5 = 1.75`. `crossOk` may be decided from `s ≥ waitS − 1.5 = 0.25`.
- Leader `onRoad = crossOk && s < len − WALK_C + 0.35`. Occupancy is held from the decision until 0.35 m past the far curb line, the **traffic-clear boundary**.
- `y` reaches curb height for `s > len − WALK_C + 0.15`, 0.20 m before the traffic-clear boundary. **The body is fully on the far curb before traffic is released** `[PROVEN from PS:1609-1610]`.
- The far graph node is at `s = len`, 2.25 m past the curb line. Both boundaries are verified, and they are distinct by design. In this specification only the traffic-clear boundary has safety meaning. The graph node has none, because installs never modify a current edge (Section 6).

**Leader motion** `[SOURCE-VERIFIED PS:1463-1562]`:
- `limit` caps the target speed at `1.6·(limit − s)`.
- Acceleration is clamped to `[−3, +1.4] m/s²` per step and `v ≥ 0`.
- After integration, `if (s > limit) s = max(s − v·dt, limit)`.
- `nextEdge` (PS:1583-1600) re-projects the current `(x, z)` onto the next edge, with `s = max(−1.5, proj)`. **Leaders already support `s ∈ [−1.5, 0)` on an edge.** `placeOnEdge` is exact for negative `s` (PS:1603-1604). `y` clamps (PS:1610, 1612) and `latFloor` with `t` outside `[0, len]` returns `latMin` (PN:726-730).

**Follower motion** `[SOURCE-VERIFIED PS:1619-1712]`:
- Followers track `progress` along the shared `path/cum` arrays.
- `goal = min(total, lead − back)`, where `lead = L.cum[L.pi] + max(0, L.s)`.
- `progress = min(goal + 0.02, progress + v·dt)`, then `progress = max(progress, 0)`.
- The edge index `k` is relocated from `progress` every tick, `s = progress − cum[k]`, and `lat` is re-projected only when `k` changes.

**Clock jumps** `[SOURCE-VERIFIED SIM:196-209, CL:161-271]`:
- `pedestrians.onTimeJump` runs first (calendar only), then the other subscribers, including `cityLife.onTimeJump → reconcileAllAtClock`.
- `reconcileAllAtClock` zeroes `pendingArrivals`, sets every `reservedBuildingId = −1`, and calls `reconcileCitizenAtBuilding` for every resident. That moves every resident indoors and clears route, group and crossing fields (PS:931-990). Staff are not touched.

**Reservations** `[SOURCE-VERIFIED CL:274-430, BR:219-232]`:
- Reservations are **per member**, acquired synchronously in `executeIntent` before `dispatchCitizenTrip`, and rolled back if dispatch fails.
- `releaseArrival` clamps at 0, so a double release is silent and corrupts another citizen's slot. Only `reservationDrift()` (CL:694) detects it.
- Reservations are consumed in `onCitizenEnteredBuilding` and released in `onCitizenArrivedOutdoor`, `onCitizenTripAborted` and `onCitizenHoldChanged(true)`.

**Group sizes** `[SOURCE-VERIFIED]`:
- CityLife groups are at most 4: the leader plus at most 3 companions (`ActivityPlanner.selectCompanions`, `out.length < 3`).
- Legacy household outings are capped at `ids.length >= 4` (PS:836, 850); event outings at 3 (PS:2951).
- Spot goals hold at most `SPOT_SLOTS = 6`.

**PedNetwork is immutable after construction** `[SOURCE-VERIFIED]`. There are no public mutators of nodes or edges (PN:232-873). `addEdge` sets `cost = len = hypot(B − A)` (PN:669-673). Crossings use `cost = len + 7` (PN:651). Therefore **`cost ≥ Euclidean length` for every edge, and the Euclidean heuristic is consistent** `[PROVEN]`.

**Legacy A\*** (PN:770-847) has no closed set and no stale-entry skip. It is correct with consistent costs, but a node can be expanded more than once, so "expansions" are not a meaningful budget unit for it. It allocates a closure (`h`), JS-array heap growth and the result array.

**Synchronous `startTrip` call sites remain in CityLife mode** `[SOURCE-VERIFIED]`:
- Staff jobs (PS:2441, 2463, 2560) and events (PS:2955).
- `finishActivity` for attending residents via the LOD 2 path (PS:666-669, 2105-2152).
- Bus alight and give-up (PS:2716, 2779) and browse → enter (PS:2112-2130).

### 2.2 Pre-existing defects in the frozen baseline that 8D.3 must handle

| ID | Sev | Finding | Evidence | Failure scenario |
|---|---|---|---|---|
| **S1** | **P0** | `setOutdoorHold()` on a pedestrian on the roadway clears `onRoad` and `crossing` and freezes the person in place as LOD 2 `held`. Settled pedestrians are never re-evaluated, so occupancy is not re-acquired. | PS:997-1049 (1037-1039); LOD 2 path PS:663-675; recount PS:680-685 | A resident at `s = len/2` on a zebra is held. At the end of the tick `c.onRoad` drops to 0. On the next traffic step `blocks()` is false and a turn through the zebra is granted while the person stands on the road. Reachable today through the public 8D.2 API exercised in `tests/phase8d2-behavior-lod-lifecycle.test.ts:285`. |
| **S2** | **P0** | Leader promotion mid-crossing. Followers never set `crossOk`. When the leader leaves the group (`leaveGroup` from `setOutdoorHold`, or `startTrip` with `ids.length === 1`), the new slot 0 runs `followRoute` with `crossOk = false`. Then `limit = waitS` is below `s`, so the walker is pinned on the tarmac with `onRoad = false`. | PS:1377-1394, 1482-1496, 1509-1513, 1529 | Leader held mid-crossing (S1). The promoted follower on the road stops, `onRoad` becomes false, and traffic resumes through two people. |
| **S3** | **P0** | Inherited crossing authorization is unbounded in time. `leaderCommitted = L.path !== p.path \|\| L.pi > k \|\| (L.pi === k && L.crossOk)` stays true after the leader has crossed and left. | PS:1696-1697 | A follower held 4 m back by strangers lags. The leader crosses and clears, so `c.onRoad = 0` and traffic is granted. The leader waits on the far side (`groupWait`). The follower reaches the crossing edge; `L.pi > k` makes it `onRoad` and it walks onto the road with no `canStart` and no `lanesClear`, into a vehicle granted in the gap. |
| **S4** | P1 (latent) | `leaderDone` includes `L.path !== p.path`, which sets the follower goal to the route end with `back = 0`. Together with S3, the follower walks the remaining route ignoring formation, closures and crossings. | PS:1637-1648 | Unreachable in the baseline, because every path assignment covers the whole group. It **becomes P0 in any design that gives the leader a new array without the followers**, as the Antigravity design does (Section 2.3, A2). |
| **S5** | P1 | Follower backward snap. `progress = min(goal + 0.02, …)` moves progress backward when `goal` drops. `goal` drops when `back` toggles from 0 to `row·0.9` (the `p.onRoad && !L.onRoad && L.v < 0.2` term, PS:1647), and by up to `v·dt` at a leader node transition, because `lead` uses `max(0, L.s)` after `s` overshoots `len`. | PS:1647-1648, 1665 | A follower in row 2 closes level on the road. When it steps off, `back` becomes 1.8 m and the follower jumps up to 1.8 m backward in one tick. |
| **S6** | P1 | The 40 s watchdog teleports the walker forward to `s = len` (up to a full edge). `groupWait` stops do not count as waiting, so a leader waiting for a lagging follower accrues `stuck`. | PS:1542-1553, 1502, 1724-1738 | (a) A walker held before a closed edge with `waiting` false is snapped to the node and then steps onto the closed edge. (b) Under the S3 fix, followers legitimately wait at red lights for up to about 60 s, so leaders waiting for them would be snapped forward. |
| S7 | P2 | Legacy `route()` has no closed set and no stale skip, so it can't be the basis of a budgeted search. | PN:827-841 | Expansion caps would count duplicate expansions. |
| S8 | P2 | The signal hold is capped at 56 s. People can be on the road during the cross axis's green. Safety depends solely on `blocks()` (S9). | SG:55 | Documentation only. No test may assume "red for traffic while people are on the road". |
| S9 | P2 | Traffic safety covers new grants only (Section 2.1 theorem). | TS:908-955 | Any `onRoad` acquisition that is neither (a) nor (b) is unsafe. This is the basis of S3. |

### 2.3 Findings against the Antigravity proposal

| ID | Sev | Finding |
|---|---|---|
| **A1** | **P0** | §6.1(3) "if `rem < 0.02 m` while `p.v > 0.6 m/s`, finish clearing forward" walks through a hard point obstruction. This violates "no hard physical obstruction may be bypassed". The existing limit controller can stop positionally at any distance ≥ 0 without moving backward (Section 7.2), so no fallback is needed. |
| **A2** | **P0** | §7.1 Cases A and C install the new route on the leader and on co-located followers only. Trailing followers keep the old array. In `updateFollower` that makes `L.path !== p.path`, so `leaderDone` sets `goal = total` (end of the old route) and `leaderCommitted` becomes true. The proposal's `braking_to_stop`/`obsStopCoord` states are not wired into `goal`, `leaderDone` or `leaderCommitted`, which are the actual drivers of follower motion (PS:1637-1697). So trailing followers walk the old route through the closure and across later crossings without authorization. |
| **A3** | **P0** | S3 is not fixed. INV-X3 lets a follower inherit authorization whenever `gen`, `authorizedPathRef`, `authorizedCrossingId` and `authorizedCrossingPi` match. There is no occupancy-continuity condition, so the S3 scenario still produces an unauthorized entry. |
| **A4** | P1 | The duplicate state machine `physCrossingPhase` has a missing exit transition. `updatePhysicalCrossingState` on a non-crossing edge clears only `exiting_curb`, `approaching` and `waiting_curb`. A pedestrian whose last crossing-edge tick was `on_road` or `committed_entering` (watchdog snap `s = len` at PS:1551, or one integration step from `s < clearS` to `s ≥ len` on a short tail) enters the next edge in `on_road`. `isPhysicallyInCrossing` is then true forever, and every reroute is deferred forever. Two sources of truth for one physical fact is the root cause, so it is rejected (Section 5.1). |
| **A5** | P1 | Negative follower progress (BLK-2) needs new state (`minAttachPi`), a new relocation rule and an envelope whose constants (0.85, 1.15, 1.35 m, "\|lat\| ≤ 0.75 on a 3 m sidewalk") do not come from source. Sidewalk lateral bounds are `[MIN_C − WALK_C, MAX_C − WALK_C] = [−1.20, +0.53]` m (PN:31-33, 338). Door edges are ±0.25 and venue paths ±half-width. Out-of-envelope followers fall into a detour sub-protocol (independent follower routing) that reintroduces A2 and A3. Rejected in favor of prefix splice, where no follower is re-attached (Section 6). |
| **A6** | P1 | The termination bound `20r₀ + 14.5⌈r₀/Δr⌉ + 6Δt` is falsified by the source. (i) The follower ghost cycle is `30 + 2.5 = 32.5 s`, not 14.5 s, whenever `L.state === 'waiting'` (PS:1705), and the proposal's own halted leaders are in waiting states. (ii) `stuck` accrues only if `gap > 0.3` (PS:1703), so a follower within 0.3 m of its goal behind a stationary same-direction stranger never ghosts and stalls without bound. (iii) Follower target speed is `min(1.45·v0, 1.6·gap + L.v)` (PS:1650), so "cruise at `v_c` during ghost" fails for small gaps with a stopped leader. (iv) `canStart` can return 2 indefinitely while traffic flows (`starvedAt`, `lanesClear`), so A6 can't be discharged even for "authorized" paths. 15,000 traces with 0 failures do not cover these domains. Replaced by Section 19. |
| A7 | P1 | Synchronous callers (staff, events, bus alight, browse) keep legacy `route()`, which ignores closures. The proposal's "D1 sync boundary" gives no rule that stops these walkers from entering closed edges. Fixed here by state-driven closure scanning on every route install (Section 7.1). |
| A8 | P1 | The clock-jump flush is unordered. `Simulation.setAbsHour` notifies `pedestrians` before `cityLife`. If the queue flush emits outcomes into CityLife before `reconcileAllAtClock` resets reservations, rollbacks run against state that is about to be wiped. The result is consistent only by accident of the clamp at BR:231. Fixed: the flush is silent and runs inside `reconcileAllAtClock` (Section 10.4). |
| A9 | P2 | Two rollback predicates (`releaseReservationIfAny` plus `destGen === req.destGen`). These are replaced by one handle-equality predicate (Section 10). |
| A10 | P2 | The crowd cost `min(25, 3.5·count/max(4, len))` is additive per edge and independent of length, so it penalizes short edges about 10× more than long edges at equal density. It should scale with length (Section 12.2). |
| A11 | P2 | `MAX_GROUP_SIZE = 8` is arbitrary. The source maximum is 4. With prefix splice there is no per-member scratch, so no cap is architecturally required (Section 8.7). |
| A12 | P2 | `networkVersion` is unnecessary because PedNetwork is immutable. `restrictionVersion`, `EDGE_RESTRICTED`, directional blocks, `walkPriority` and `PRIORITY_ROUTE_POLICY` have no 8D.3 producer and are 8E.1 scope (Section 12.4). |
| A13 | P2 | Physical retry timers in game hours ("retry every 0.15 h") mix clock domains. Pedestrians move in fixed sim seconds (SIM:247) while game hours scale with `timeScale`. All physical timers here use sim seconds. Planner timers may stay in game hours. |
| A14 | P0 | S1 is left `[UNRESOLVED]`. It is a shipped, reachable traffic-safety hole and must be closed in 8D.3 with a minimal guard (Section 5.6). |
| A15 | — | **Agreed:** MED-6 (route holds must count as `waiting`), the leader-promotion symptom in HIGH-3, single-owner rollback in CityLife, the RouteQueue computational parameters, forward-only scanning of closures from `pi + 1`, and keeping legacy `{cityLife:false}` untouched. |

### 2.4 Other contradictions found

| ID | Sev | Contradiction | Failure scenario | Resolution |
|---|---|---|---|---|
| C1 | P1 | A pending START request vs CityLife re-planning. An outdoor idle citizen (`path = []`, `goal = null`, `state = walking`) still matches `idleUnrouted` (CL:130-135) while its route is queued. | The same citizen is planned and submitted again, reserving twice. | `c.pendingRoute >= 0` is an O(1) bypass in `CityLifeSystem.step` (Section 10). |
| C2 | P1 | Companions reserved at submission are free indoor citizens until the group forms in `startTrip`. | A companion is planned independently while the leader's request is pending. | All members carry the same `pendingRoute` handle and are skipped. |
| C3 | P1 | `groupWait` stops vs the watchdog (S6b). | A leader is snapped forward while waiting for a follower at a red light. | In CityLife mode a `groupWait` factor of 0 sets `waiting = true` (Section 8.4). |
| C4 | P2 | LOD 2 settled pedestrians and crowd sampling. | Settled or held pedestrians are not on an edge. | The sampler skips `isSettledOutdoorPed(p)`, `p.local !== null` and `p.path.length < 2`. |
| C5 | P2 | Crowd costs changing mid-search vs determinism and optimality. | A search paused across a 1 Hz sample mixes cost versions. | The search pins a crowd buffer (Section 12.3). Determinism holds either way. |

---

## 3. Architectural ownership model

| Owner | Owns (sole writer) | Must never |
|---|---|---|
| `PedEdgeCostModel` (new, `pedestrians/PedEdgeCostModel.ts`) | Per-edge closure intervals, `closureVersion`, per-edge penalty, double-buffered crowd arrays, `crowdEpoch`, `edgeCostFor(e)`, `isEdgeOpen(e)`, `closureAhead(...)`. | Touch `Pedestrian`, `PedNetwork` static data, traffic or reservations. |
| `RouteQueue` (new, `pedestrians/RouteQueue.ts`) | Request pool, rings, scheduling, `RouteScratch`, budgets, restarts, terminal outcomes, handle serials. | Mutate any pedestrian, crossing or reservation. Read wall clock or `Math.random`. |
| `PedestrianSystem` | All physical state: `path`, `cum`, `pi`, `s`, `lat`, `progress`, `v`, `crossing`, `crossOk`, `onRoad`, `Crossing.onRoad/claim/waiting`, group membership and the group crossing token. Route installation (START install, prefix splice, turnaround, dissolution). REROUTE requests (owner tag `REROUTE`). Crowd sampling. | Call `BuildingRegistry` reservation methods. |
| `CityLifeSystem` | Reservations (`reservedBuildingId`, `pendingArrivals` via `BuildingRegistry`) and `CitizenRecord.pendingRoute`. START requests (owner tag `START`). Their outcomes and retry policy. Silent flush on clock jump. | Write any physical pedestrian field. |
| `TrafficSystem` | Unchanged. Reads `blocks/holdsPhase/demand`. | — |

**Rule O1** `[PROVEN by construction]`. Exactly one function releases reservations: `CityLifeSystem.releaseReservationIfAny(c)`. It also severs `c.pendingRoute` (cancels the queue entry). Exactly one function family writes `onRoad`: the per-tick crossing evaluation in `followRoute` and `updateFollower`, plus the explicit clears in teleporting transitions that remove the person from the road (`goHomeQuietly`, `enterBuilding`, `reconcileCitizenAtBuilding`, `offstage`, and the guarded `setOutdoorHold`).

---

## 4. Complete pedestrian state model

### 4.1 Fields added (all plain scalars; no per-tick allocation)

**`Pedestrian`:**

| Field | Init | Meaning |
|---|---|---|
| `routeToken: number` | 0 | Monotonic. Bumped on every change of route ownership: START install, splice, turnaround, abort, hold, `goHomeQuietly`, reconcile, enter building, board vehicle, `leaveGroup`, `makeGroup`. |
| `holdIdx: number` | −1 | Path index of the hold node `u` while a reroute is pending, else −1. Set on the unit leader (or the solo walker). |
| `holdSince: number` | 0 | Sim time (`this.time`) when the hold began. Used for patience timers. |
| `rerouteReq: number` | −1 | Queue handle of the pending REROUTE (slot·2²⁰ + serial), else −1. |
| `closureSeen: number` | −1 | `closureVersion` at which this walker's remaining path was last scanned. |
| `rerouteTries: number` | 0 | Failed reroute attempts in the current trip. |

**`Group`** (PS:122):

| Field | Init | Meaning |
|---|---|---|
| `token: number` | global counter | Monotonic across all groups (never per slot). Bumped on any membership change. Slot reuse can never alias. |
| `crossCr: number` | −1 | Crossing id of the group crossing token. |
| `crossIdx: number` | −1 | Path index of that crossing edge. |

**`CitizenRecord`:** `pendingRoute: number = −1`. This is the START handle shared by all members of a pending trip.

**Rejected Antigravity fields** (not added): `pedGen` (subsumed by `routeToken`), `groupGen`/`groupEpoch` (subsumed by `Group.token`), `destGen` (unnecessary under C1/C2 and handle equality), `networkVersion`, `restrictionVersion`, `physCrossing*` (4 fields), `crossingAuthOwner`, `deferRerouteUntilClear`, `rejoinStage`, `obsStopPi`, `obsStopCoord`, `blockedAtNode`, `rejoinTargetNode`, `minAttachPi`, `regroupWaitT`, `brakeEstablished`, `brakeDecel`, `walkPriority`, `authorizedPathRef`, and the `AttachmentPlanScratch` arrays.

### 4.2 Derived predicates (pure; no stored state)

```ts
// travel-coordinate roadway bounds on a crossing edge
const ROAD_IN  = WALK_C - 0.35;          // 1.90 m: start of counted roadway band
const roadOut  = (e: PEdge) => e.len - WALK_C + 0.35; // traffic-clear boundary

/** Physically within the counted roadway band. */
onTarmac(p, e)        = e.crossing >= 0 && p.s > ROAD_IN && p.s < roadOut(e)
/** Occupancy as seen by traffic (single formula for leaders AND followers, CityLife mode). */
occupies(p, e)        = e.crossing >= 0 && p.s < roadOut(e) && (p.crossOk || onTarmac(p, e))
/** No route operation may alter this pedestrian's current edge orientation or position. */
crossingLocked(p, e)  = e.crossing >= 0 && p.s < roadOut(e) && (p.crossOk || p.s > ROAD_IN)
```

`occupies` reproduces the leader formula at PS:1529 exactly, and adds the follower `onTarmac` safety term from PS:1693-1697 for leaders, which is defensive and has no effect on authorized leaders `[PROVEN by comparison]`.

### 4.3 Walking-unit states (CityLife mode)

A walking unit is a solo walker or a group (leader plus followers sharing one path array, invariant G1).

```
IDLE (indoor | settled | idle-outdoor, pendingRoute = -1)
  └─ CityLife submits START ──► PENDING_START (pedestrian physically unchanged)
         ├─ completed + valid ──► WALKING  (install = baseline startTrip body)
         └─ any failure       ──► IDLE (reservations released, retry later)
WALKING
  ├─ closure ahead on remaining path ──► HOLDING(u) + REROUTE pending
  │       ├─ completed + valid ──► WALKING (prefix splice; hold cleared)
  │       ├─ closure cleared   ──► WALKING (request cancelled; hold cleared)
  │       └─ failure / patience ─► WALKING-HOME (re-target home, re-request) ─► … ─► last resort goHomeQuietly
  ├─ closure ahead on CURRENT edge, solo, not crossingLocked ─► TURNAROUND pending (stopped) ─► WALKING
  ├─ unit straddles a closure / group needs turnaround ─► DISSOLVE into solo units (each re-evaluated)
  └─ arrive ──► existing arrive / arriveMember
```

`HOLDING` is not a new `PedState`. The pedestrian state stays `walking` or `waiting`, driven by the existing `waiting` flag.

---

## 5. Crossing occupancy and authorization model

### 5.1 One authoritative representation `[PROVEN by construction]`

Physical crossing occupancy is the triple already in the source: `(current edge e, p.s, p.crossOk)`, evaluated by `occupies(p, e)` and published as `p.onRoad`/`p.crossing`, then aggregated into `Crossing.onRoad` at the end of each pedestrian step (PS:680-685, unchanged). No other field may influence traffic. Antigravity's `physCrossing*` and `crossingAuthOwner` are rejected (A4).

### 5.2 Authorization rules

**X-AUTH-1 (self).** A pedestrian sets `p.crossOk = true` on crossing edge `e` only when `canStart(cr) === 0` in the current tick. This applies to the leader (unchanged, PS:1482-1495) and, in CityLife mode, to followers too. Followers obtain it through the self-authorization branch in Section 8.3.

**X-AUTH-2 (inherited via group token).** A follower on crossing edge `e` at path index `k`, with `p.s ≤ ROAD_IN`, sets `p.crossOk = true` without calling `canStart` iff `g.crossCr === e.crossing && g.crossIdx === k` and the token is live.

**X-TOKEN.** `g.crossCr/crossIdx` is set when any member sets `crossOk` by X-AUTH-1 on that crossing edge. At the end of every pedestrian step, during the `Crossing.onRoad` recount, each group's token is cleared if no member had `p.onRoad && p.crossing === g.crossCr` in that recount.

**X-CARRY.** `crossOk` is per pedestrian and per edge. It is cleared on every edge change: `nextEdge` (PS:1585, unchanged) and follower `k` changes (PS:1674, unchanged). Turnaround is the one exception (Section 6.4).

**X-NONE.** No other path sets `crossOk`. Leader promotion, detachment, splices, START installs and dissolution never set it. A START install sets `crossOk = false` as the baseline does (PS:1304), because the pedestrian is never on a crossing edge at that point: it is indoors, settled, or on a `LocalMove`.

### 5.3 Safety theorem `[PROVEN]`

**Claim:** every acquisition of occupancy (`occupies` changing from false to true) satisfies condition (a) or (b) of the baseline traffic-safety theorem (Section 2.1).

*Proof:*
- **X-AUTH-1 gives (a).** `canStart === 0` this tick, so the pedestrian's own `p.onRoad` is true at the end of the tick.
- **X-AUTH-2 gives (b).** The token is live at tick t only if, at the end of every tick since the authorizing X-AUTH-1 event, some member counted on `c`. So `c.onRoad > 0` at the end of each of those ticks, and traffic issued no new grant for `c`'s lanes in between (TS:949).
- **Physical entry without `crossOk`** (the `onTarmac` term) is impossible for leaders: `limit = waitS < ROAD_IN` while `!crossOk` (PS:1496, 1513). For followers it is impossible because the follower goal is capped at `cum[k] + waitS` while unauthorized (Section 8.3).

Separately, `onRoad` cannot clear while the body is on the tarmac. `occupies` is monotone along forward motion, and `crossOk` is only cleared at `nextEdge`, which happens at `s ≥ len > roadOut`. Teleporting transitions remove the body from the road together with the flag. ∎

### 5.4 Required properties

| Property | Holds because | Tag |
|---|---|---|
| Route changes cannot release a crossing reservation. | Every install leaves each member's current edge and its `(s, crossOk)` untouched (Section 6.2). Turnaround is only allowed when `!crossingLocked` or `s < ROAD_IN`, and the result is off the roadway (Section 6.4). | `[PROVEN]` |
| Traffic cannot resume while a pedestrian occupies the roadway. | `onTarmac` implies `occupies` implies `p.onRoad`, so `c.onRoad > 0` and `blocks()` refuses grants. Earlier grants were excluded at acquisition (Section 5.3). The signal may change (S8); grants may not. | `[PROVEN]` given `[SOURCE-VERIFIED TS:949]` |
| No entry without valid authorization. | Section 5.3. | `[PROVEN]` |
| Followers cannot inherit authorization incorrectly. | X-AUTH-2 needs a live token, matching crossing and matching path index, and the follower must still be at or before `ROAD_IN`. The S3 lag scenario clears the token, so the follower falls back to X-AUTH-1. | `[PROVEN]` |
| Leader removal cannot invalidate an occupied crossing. | Each member's `crossOk` is its own. A promoted or detached member keeps its `(pi, s, lat, crossOk)` and runs `followRoute` with `crossOk` already true, so `limit` stays Infinity (PS:1496). This fixes S2. | `[PROVEN]` |
| Clock jumps preserve physical invariants. | Reconcile moves all residents indoors and clears their flags, so no resident body is on any road. Staff are untouched and keep consistent flags. The queue is flushed silently (Section 10.4). | `[PROVEN]` |
| Holds cannot strand a body on the road. | Section 5.6. | `[PROVEN]` |

### 5.5 Far-curb and graph-node boundaries

- The traffic-clear boundary `roadOut = len − 1.90` is safety-relevant. It must not move. `[SOURCE-VERIFIED PS:1529]`
- The graph node `s = len` matters for routing only. Installs never splice at or behind any member's current edge, so no install depends on where on its current edge a member stands. The proposal's "defer attachment until node arrival after far-curb exit" is unnecessary.

### 5.6 `setOutdoorHold` guard (fixes S1, S2 reachability)

```ts
setOutdoorHold(pedId): boolean {
  …existing argument checks…
  // NEW (CityLife and legacy alike; legacy golden runs never call this API)
  if (this.unitCrossingLocked(p)) return false;   // caller retries next tick; no mutation
  …existing body unchanged…
}
unitCrossingLocked(p) = crossingLocked(p, edgeAt(p))   // members are handled by promotion (5.4)
```

The hold on a follower is allowed when that follower is not crossing-locked. The hold on a leader is refused while the leader is crossing-locked. This is a deliberate, minimal behavior change to a frozen 8D.2 API, justified as P0. The 8D.2 idempotency contract is preserved: still `false` when it does not mutate. `[PROVEN]`

---

## 6. Route attachment and physical continuity model

### 6.1 Installation operations (the complete list)

| Op | When | Who | Physical change at install |
|---|---|---|---|
| **START** | A START request completes. | Unit members that are indoor, settled, idle-outdoor or still pending. | Exactly the baseline `startTrip` body from PS:1277 onward with the precomputed path (`exitBuilding` or a `LocalMove` to `path[0]`). No new continuity question. `[SOURCE-VERIFIED parity]` |
| **SPLICE** | A REROUTE completes for hold node `u = path[ku]`. | Whole unit. | **None.** |
| **TURNAROUND** | A solo walker whose current edge has a closure ahead on it. | Solo only. | **None in position.** Edge orientation reversed (Section 6.4). |
| **DISSOLVE** | The unit straddles a closure, or a group needs a turnaround. | Group. | None. Members become solo units (`leaveGroup`) and keep `(pi, s, lat, crossOk, path ref)`. |

No operation sets negative follower `progress`, re-projects a follower, or moves any `(x, z)`.

### 6.2 SPLICE `[PROVEN]`

**Preconditions, checked at install:**
- (P1) `unit.leader.routeToken === req.token` and, for a group, `g.token === req.groupToken`.
- (P2) `path[ku] === req.from`.
- (P3) leader `pi ≤ ku − 1`, and every follower `progress < cum[ku]` (equivalently `k ≤ ku − 1` under the locate rule at PS:1668-1670).
- (P4) Every edge of the result is open under the live `closureVersion` (O(len) check).

```ts
newPath = path.slice(0, ku + 1).concat(result.slice(1));   // result[0] === u
newCum  = cum.slice(0, ku + 1); for (i = ku+1 …) newCum[i] = newCum[i-1] + edgeLen(newPath[i-1], newPath[i]);
for each member q of unit: q.path = newPath; q.cum = newCum; q.routeToken++;
leader.holdIdx = -1; leader.rerouteReq = -1; leader.closureSeen = -1 (forces rescan)
```

**Continuity proof.** For every member, its current edge index is at most `ku − 1` (P3). Indices `0..ku` of `newPath` and `newCum` equal the old values. `pi`, `s`, `lat` and `progress` are not written. `placeOnEdge` and the follower locate loop read only `path[k]`, `path[k+1]`, `cum[k]`, `cum[k+1]` with `k ≤ ku − 1`, where `k + 1 ≤ ku`. So every member's computed `(x, y, z)` in the next tick is identical to what it would have been without the install, for that tick ∎.

**Crossing state.** `crossing`, `crossOk` and `onRoad` are not written, and they derive from the unchanged current edge ∎. The group token's `crossIdx` refers to an index at most `ku − 1`, so it stays valid. The leader later transitions at `u` through the unchanged `nextEdge`, which is the baseline node-transition continuity, including its `s = max(−1.5, proj)` handling `[SOURCE-VERIFIED]`.

A new array is allocated rather than mutated in place. Detached former members may still hold the old array (Section 8.6), and `L.path !== p.path` identity must remain meaningful.

### 6.3 Choosing the hold node `u` `[PROVEN for safety; TRACE-VALIDATED for comfort]`

Let `m` be the most advanced member position along the unit path: `m = max(L.cum[L.pi] + L.s, max over followers of progress)`. Let `j` be the index of the first closed edge at or after the current edge (Section 7.1). Then:

- `ku` is the smallest index with `cum[ku] − m ≥ D_HOLD` and `ku ≤ j`, where `D_HOLD = HOLD_MARGIN + v_L²/(2·3) + 0.05` and `HOLD_MARGIN = 0.15 m`.
- If no such index exists, `ku = j`, a possibly abrupt positional stop that is still never backward.
- If `ku = j` and some member is already past the entry tolerance of edge `j`, the unit straddles and DISSOLVE applies.

While the request is pending:
- The leader uses `limit = len(ku−1) − HOLD_MARGIN` when `pi === ku − 1`, with `waiting = true` (Section 7.3).
- Followers use `goal ≤ cum[ku] − HOLD_MARGIN` (Section 8.3).

P3 at install then holds `[PROVEN]`:
- The leader can't pass `limit`, because of the clamp at PS:1513.
- Followers are bounded by `max(goal_t) + 0.02 ≤ cum[ku] − 0.13` and by monotonic progress (Section 8.3), unless a follower was already beyond `cum[ku] − 0.13` at trigger time. `D_HOLD ≥ 0.20` makes that impossible, because `m` includes followers.
- P3 is still checked explicitly at install. If it fails, the install is skipped, the hold remains and P3 is re-checked next tick. It can't fail forever, because a member beyond `u` contradicts the choice of `ku` (the defensive path is logged).

**Hold point safety for crossings** `[PROVEN]`. If edge `ku − 1` is a crossing edge, the hold position `len − 0.15 > roadOut = len − 1.90`, which is on the far curb and off the roadway. The hold limit is applied only on edge `ku − 1`, so no member is ever stopped on a roadway by a hold. On a crossing edge, followers' barrier positions are behind `cum[ku] − 0.15`; a follower on the road keeps its `occupies` true and the leader-side rule from PS:1727 still forbids `groupWait` from stopping a leader on the road.

### 6.4 TURNAROUND (solo only) `[PROVEN]`

**Preconditions:**
- The walker is solo.
- Current edge `e = (A = path[pi], B = path[pi+1])`.
- A closure interval on `e` lies ahead: `σ0 > s` in travel coordinates (Section 7.1).
- `!(onTarmac(p, e))`. If `e` is a crossing, the walker is before `ROAD_IN`. A walker with `crossOk` on the near curb is allowed, because it has not entered the tarmac.

The request is from `A` to the destination. On completion:

```ts
p.path = [B, A, ...result.slice(1)];  p.cum = [0, e.len, ...];  p.pi = 0;
p.s = e.len - p.s;          // reversed coordinate; lat unchanged
if (e.crossing >= 0) p.crossOk = true;   // see below
p.routeToken++; p.holdIdx = -1; p.rerouteReq = -1;
```

**Continuity.** Let `d` be the unit vector from A to B. The old position is `A + d·s + n·lat`. The new position, from `placeOnEdge` with node B and direction `−d`, is `B − d·(len − s) + n·lat = A + d·len − d·len + d·s + n·lat`, which is identical. `placeOnEdge` uses `e.nx, e.nz` independent of direction (PS:1603-1604). `latFloor` uses `t = rev ? len − s' : s'`, which equals the old `t` (PS:1516). ∎

**Crossing.** The new `s' = len − s > len − ROAD_IN = roadOut`, so `occupies` is false and `onRoad` clears on the next evaluation. That is safe because the body is on the near curb (`y` = curb, since `s < ROAD_IN` gives `d < −0.35`, PS:1609-1610). `crossOk = true` is required. Otherwise `!crossOk && s' ≥ waitS − 1.5` imposes `limit = waitS < s'` and pins the walker (PS:1482-1496, 1513). This authorization covers only motion where `s' > roadOut`, so it never touches the roadway, and it is cleared at the next `nextEdge`. If `s < 0`, then `s' > len` and the next `followRoute` immediately runs `nextEdge` from `A`, which is baseline-continuous.

While waiting for the result, the walker is stopped by `limit = max(s, σ0 − 0.05)` with `waiting = true`.

### 6.5 Why not the alternatives

| Alternative | Verdict |
|---|---|
| Negative follower progress (Antigravity) | Works mathematically (consumers of `s < 0` verified: `placeOnEdge`, `y`, `latFloor`, `onTarmac`). It needs `minAttachPi` to defeat the relocation loop (PS:1670), an envelope with ungrounded constants, and a detour protocol for rejects. More state, and same outcome as splice. Rejected. |
| Delay attachment to a shared node | This is what splice does for the unit (`u`). Splicing the shared array also removes the need for per-follower attachment. Adopted in this form. |
| Temporary old-route prefix | Adopted, and it is the core of splice. |
| Explicit attachment offset | Not needed: the offset is zero for every member. |
| Bounded rejoin route | Not needed: no follower is separated from the unit path except by DISSOLVE, which makes it solo. Rejoin is out of 8D.3 scope. |

---

## 7. Obstruction detection and braking model

### 7.1 Closure model and detection

- A closure is `(edge e, interval [t0, t1] in node-a coordinates)`. A whole-edge closure is `[0, len]`.
- A crossing-edge closure given as whole-edge is normalized to the roadway `[WALK_C − 0.35, len − WALK_C + 0.35]`.
- Any closure makes the edge non-traversable for routing: `edgeCostFor = ∞`. Partial-edge routing is not supported, deliberately.
- The interval is the forbidden region for the body center. The producer inflates it by the body radius. `[ASSUMED producer contract]`

**Detection is state-driven and amortized.** A walking unit leader (or solo walker) rescans when `closureSeen !== closureVersion`. That happens after any closure change, and after every install of any kind, because installs set `closureSeen = −1`. This includes synchronous legacy `route()` installs by staff, bus, event and browse callers, which fixes A7. The scan runs at the top of `followRoute`, before the limit computation:

1. **Current edge** `pi`: convert the interval to travel coordinates `[σ0, σ1]`. Then classify:
   - `s < σ0` (with `σ0 = 0`, use `s < ENTRY_EPS = 0.25`): **before**, so stop and turn around (solo) or dissolve (group).
   - `σ0 ≤ s ≤ σ1`: **inside**, so continue forward. The walker never moves backward and never stops inside.
   - `s > σ1`: unaffected.
2. **Future edges** `j = pi + 1 … last`: the first closed `j` gives the hold node selection (Section 6.3).
3. Cleared edges (`< pi`) are never scanned.
4. Group followers are classified individually against the same intervals, with their own `(k, s)`, for the straddle test (Section 8.6).

If nothing is closed: clear any hold and cancel any pending REROUTE.

Cost: O(remaining path) per unit per closure change. Closures are rare. No scan happens otherwise. `[TRACE-VALIDATED by perf test P-3]`

### 7.2 Braking: reuse the existing limit controller `[SOURCE-VERIFIED + PROVEN]`

The baseline controller (PS:1509-1513):

```
vt = min(vt, max(0, limit − s)·1.6);  v += clamp(vt − v, −3·dt, +1.4·dt);  v = max(v, 0)
s += v·dt;  if (s > limit) s = max(s − v·dt, limit)
```

It guarantees:
- **(B1) no overshoot:** after the step, `s ≤ max(s_prev, limit)`.
- **(B2) no backward motion:** `s_new ≥ s_prev`, since `v ≥ 0` and the clamp returns `max(s_prev, limit)` when it triggers.

Both are proven from the two lines: if `s_prev + v·dt > limit`, the result is `max(s_prev, limit)`, otherwise `s_prev + v·dt ≥ s_prev`. ∎

Every obstruction and hold stop sets `limit` and never writes `s` directly. A newly imposed `limit < s` freezes the walker at `s` (B2). The Antigravity Stage 1 and Stage 2 controller (`vExact`, `aExactStop`, immutable `brakeDecel`, `vStall`) is not needed: the guarantees it seeks are (B1) and (B2), which already hold.

**Comfort.** A closure that appears closer than the braking distance gives a positional stop within one tick while `v` decays at 3 m/s² with the position pinned. This is the same as an obstacle-free curb stop with a late limit, and it is accepted. A hard obstruction outranks comfort.

**Followers** use the monotonic progress update (Section 8.3) with the goal barrier. The same two properties hold for `progress` `[PROVEN]`.

### 7.3 Watchdog interaction

Every hold, turnaround wait and closure stop sets `waiting = true` for that tick. That suppresses `stuck` accrual and the 40 s snap (PS:1542). This also fixes S6a. The ghost mechanism bypasses only `avoid()` (PS:1505-1508), never `limit` or the goal barrier, so ghosting can't pass a closure `[SOURCE-VERIFIED]`.

### 7.4 Repeated closure changes

Each version change triggers one rescan per affected unit. Then:
- Hold node unchanged: the in-flight search restarts if it consumed fewer than two restarts. Otherwise the request terminates `invalidated`, and the unit re-requests subject to the patience ladder in Section 8.8.
- Hold node changed: cancel the old request and submit a new one.
- Closure removed: cancel and resume.

The walker never moves backward and never passes a closure during any of this, by (B1), (B2) and Section 7.1. Liveness is bounded by the patience ladder, not by the flapping rate.

---

## 8. Group movement and recovery model

### 8.1 Invariants

- **G1** `[PROVEN by construction]`: all current members of a group share the identical `path` and `cum` array references. Only START installs, SPLICE and `finishActivity` browse (PS:2119-2129) assign paths, and each assigns all members.
- **G2**: membership changes only through `makeGroup`, `leaveGroup` and `disband`. Each bumps `g.token`, and each affected member's `routeToken`.

### 8.2 Ownership

| Item | Owner |
|---|---|
| Group route | The group, through G1. Requests are issued by the slot 0 leader and stamped with `leader.routeToken` and `g.token`. |
| Leader | `members[0]`. Promotion is implicit on `leaveGroup` (PS:1384-1388), unchanged. |
| Crossing authorization | Per member (`crossOk`) plus the group token (Section 5). |
| Destination reservation | Per member, as in the baseline. CityLife only. |
| Detachment | `PedestrianSystem` (DISSOLVE or straddle). The detached member keeps its reservation and goal and becomes a solo unit. |
| Rejoining | Not supported in 8D.3. Detached members walk solo to the same goal. Out of scope. |

### 8.3 `updateFollower` changes (CityLife mode only; legacy branch byte-identical)

1. **Monotonic progress (fixes S5):** `progress = max(progress, min(goal + 0.02, progress + v·dt))`.
2. **Hold barrier:** if `L.holdIdx >= 0`, `goal = min(goal, cum[L.holdIdx] − HOLD_MARGIN)`.
3. **Crossing authorization.** On crossing edge `k` with `!p.crossOk`:
   - If the token is live and matches (X-AUTH-2), set `p.crossOk = true`.
   - Otherwise cap `goal ≤ cum[k] + waitS`. When `s ≥ waitS − 1.5`, evaluate `r = canStart(cr)`. If `r === 0`, set `crossOk` and the token (X-AUTH-1). If `r === 1`, increment `cr.waiting`. If `r === 2`, set `cr.claim`, mirroring PS:1483-1494.
   - `leaderCommitted` is replaced by `p.crossOk`.
   - `p.onRoad = occupies(p, e)`.
4. **`L.path !== p.path`** must not occur under G1. If it does, detach the follower with `leaveGroup` instead of treating the leader as done. This fixes S4 defensively.
5. **`back = 0` close-up term** (PS:1647) keeps its meaning. With (1) the follower no longer snaps backward when it toggles.

### 8.4 `groupWait` (CityLife mode)

The behavior is unchanged except that when the returned factor is 0, the leader's `followRoute` treats the tick as `waiting = true`. This fixes C3 and S6b. The leader never stops on the road for a member, as before: `p.onRoad` returns 1 (PS:1727).

### 8.5 Leader promotion with mixed state `[PROVEN]`

The promoted member keeps `(pi, s, lat, crossOk, path)` and starts `followRoute` next tick, with continuity as in Section 6.2's argument. Remaining followers may now be ahead of the new leader's `lead`, so their `goal < progress`. Monotonic progress makes them wait without moving backward. If the old leader had `holdIdx/rerouteReq`, then `g.token` and the old leader's token changed, so the request is stale. The new leader's `closureSeen` is −1 (set by `leaveGroup`), so it rescans and re-requests. Recovery comes from state, not events.

### 8.6 Straddle and DISSOLVE

When a closure splits members into "before" and "inside/past" (Section 7.1), and the leader is not in the "before" set:
- Members in "before" each `leaveGroup` and become solo.
- Each solo unit runs its own scan next tick, which leads to a hold, a turnaround or continuing.

When the leader is in "before" and a turnaround is needed, the whole group dissolves (`disband`) and every member becomes solo.

Detached members keep their `crossOk` for their current edge only (X-CARRY). Members on the road continue to the far curb, by the inside rule.

### 8.7 Group size

No architectural cap is needed: SPLICE is O(members) with no scratch. The source-derived invariant `members.length ≤ 4` in CityLife and `≤ SPOT_SLOTS` for spot goals should be asserted in tests, not enforced as a new limit `[SOURCE-VERIFIED]`.

### 8.8 Reroute failure ladder (sim-seconds; A13)

| Step | Trigger | Action |
|---|---|---|
| 1 | `unreachable`, `expansion_limit`, `invalidated`, or high-queue rejection persisting > `REROUTE_PATIENCE = 20 s` since `holdSince` | For each resident member: `onCitizenTripAborted(pedId, 'route_failed')` (CityLife releases the reservation). Re-target the goal to home (`enter home`; own home needs no reservation, per CL:378-381). Re-request high from the same `u`. Staff members: goal `offstage` path to their existing offstage logic. |
| 2 | Home re-request fails, or total hold > `HOLD_MAX = 120 s` | `goHomeQuietly(p, 'route_failed')`. This is the existing accepted last resort (PS:1135-1167, already used by bus fallbacks). |

A high-priority request rejected for overload is retried each tick at no queue cost, because rejection is synchronous and allocates nothing.

---

## 9. Request generations and invalidation

| Stamp | Bumped by | Captured at submit | Checked at | On mismatch |
|---|---|---|---|---|
| `slot serial` (handle) | Pool slot reuse | Handle | Every outcome dispatch, cancel | Outcome dropped silently (a reused slot can't receive an old request) `[PROVEN]` |
| `Pedestrian.routeToken` | Section 4.1 list | `req.token` (leader or solo) | Dequeue, every resume tick, install | `cancelled`: no dispatch to CityLife (START handles are severed by `releaseReservationIfAny`). For REROUTE, nothing to roll back. |
| `Group.token` (global counter) | `makeGroup`, `leaveGroup`, `disband` | `req.groupToken` | Same | Same. Group slot reuse via `groups.indexOf(null)` (PS:1367) gets a fresh global token `[PROVEN]`. |
| `closureVersion` | Any closure add or remove | `req.closureVer` | Resume tick; install (P4) | In flight: restart (≤ 2), then `invalidated`. At install: validate edges; if any is closed, treat as `invalidated`. |
| `crowdEpoch` | 1 Hz sampler | Buffer index pinned at search start | — | Never invalidates (Section 12.3). |

**Change classification:**

| Change | Action |
|---|---|
| Lifecycle (hold, abort, reconcile, enter, board, `goHomeQuietly`, membership) | Cancel. |
| Closure change | Restart if in flight, revalidate at install, rescan walkers. |
| Crowd or penalty change | No action. |
| Destination change | Impossible while pending (C1, C2). Planner re-planning is blocked by `pendingRoute`. Clock jump flushes. |
| PedNetwork change | Impossible (immutable). City regeneration constructs a new system. |

A completed but stale route is never installed: install requires P1 through P4 `[PROVEN]`.

---

## 10. Reservation lifecycle

### 10.1 Single owner, single predicate `[PROVEN]`

```ts
// CityLifeSystem — the ONLY releaser
private releaseReservationIfAny(c) {
  if (c.pendingRoute >= 0) { this.routeQueue.cancelSilently(c.pendingRoute); c.pendingRoute = -1; }
  if (c.reservedBuildingId >= 0) { this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1); c.reservedBuildingId = -1; }
}
// START outcome handler: acts on member c only if c.pendingRoute === handle
```

**Exactly once.** A reservation acquired for handle `h` is released by the first of: (i) a lifecycle callback calling `releaseReservationIfAny` (it clears `pendingRoute`, so (ii) can't act), or (ii) a failure outcome for `h` while `c.pendingRoute === h` (it clears `pendingRoute`, so later callbacks see `reservedBuildingId = −1`). Or the reservation is consumed by `onCitizenEnteredBuilding`. Each path writes `reservedBuildingId = −1`, and every release requires it to be ≥ 0. ∎

`cancelSilently` frees or tombstones the queue slot and never dispatches.

### 10.2 Submission (CityLife `executeIntent`)

1. Compute the goal and bus plan. `planBus` is pure geometry plus the current rain, evaluated at submit (PS:2607).
2. Acquire per-member reservations exactly as in CL:372-399.
3. Submit `START(from = startNode(leader), to = targetNode(goal), members, purpose, goal)`.
4. On sync rejection: release all members, set `nextDecisionAbsH += 0.12 h + jitter`.
5. On acceptance: set `pendingRoute = h` on every member and leave the metadata commit (CL:415-427) as is.

### 10.3 Outcome table

| Outcome | Reservation action | Next |
|---|---|---|
| sync `rejected` (normal ring full) | Release all members now. | Retry after 0.12 h plus jitter. |
| `completed` | Keep. For each member with `pendingRoute === h` that is still eligible (same building or still settled, not held), clear `pendingRoute`. Release ineligible members. If the leader is ineligible, release all. Install via `startTripWithPath`. If it installs 0 members, release all. | Walking. Consumed on enter or released on outdoor arrival (baseline). |
| `unreachable`, `expansion_limit`, `invalidated`, `evicted` | Release every member with `pendingRoute === h`. | Retry after 0.15 h plus jitter (planner may pick another destination). |
| `cancelled` (token mismatch) | Release members still holding `h` (the lifecycle event that bumped the token may not have been a CityLife callback, for example a staff-side transition). | Replan. |
| silent cancel or flush | None. The caller already released or reset. | — |

### 10.4 Clock jump `[PROVEN]`

`CityLifeSystem.reconcileAllAtClock` first calls `routeQueue.flushOwner(START, silent)` and `pedestrians.flushReroutes(silent)`, then runs its existing reset. Reroute requests of staff survive only if their owner token is unchanged. Staff are not reconciled, so they stay valid. Ordering relative to `pedestrians.onTimeJump` does not matter, because that handler only updates the calendar (PS:715-729). Drift is 0 because the reset is from scratch (CL:177-194). This fixes A8.

### 10.5 Mid-route reroutes

Mid-route reroutes never touch reservations. The only reservation effect is step 1 of the failure ladder, through the existing `onCitizenTripAborted`.

---

## 11. RouteQueue scheduling and computational budgets

### 11.1 Retained parameters

| Network | Expansions/tick | Resolutions/tick | Pool |
|---|---:|---:|---:|
| ≤ 8×8 blocks | 2000 | 12 | 256 |
| larger | 4000 | 20 | 512 |

- Per-route cap `max(512, 2·N)`. Restarts ≤ 2.
- Rings: `high` (REROUTE) and `normal` (START). 3:1 WRR. Aging: when the normal head waited ≥ 15 ticks, alternate 1:1 until it is served.
- One non-preemptive in-flight search.
- Pool partition: normal may occupy at most `pool − HIGH_RESERVE` slots, with `HIGH_RESERVE = pool/8`.
- When full, an incoming high evicts the **newest** queued normal (outcome `evicted`). If no normal is queued, it is synchronously rejected and retried next tick by the holder.

### 11.2 Search (zero-allocation steady state)

- `RouteScratch`: `g: Float64Array(N)`, `came: Int32Array(N)`, `cameEdge: Int32Array(N)`, `stamp: Int32Array(N)`, `closed: Int32Array(N)` (stamp-based), heap `node: Int32Array(H)`, `f: Float64Array(H)` with `H = 2·E + 2`.
- Standard A* with a **closed set and lazy deletion**: on pop, skip if `closed[n] === run` or `f > g[n] + h(n) + 1e-9`.
- Heap order is the total order `(f, g, nodeId)`, so it is deterministic.
- Neighbor order is `node.edges` order, which is static.
- `h = Math.hypot(Δx, Δz)` (same function as legacy).

**Properties** `[PROVEN]`: every edge cost is ≥ its Euclidean length (Section 2.1), and the crowd and penalty terms are ≥ 0, so `h` is consistent. Each node is expanded at most once. Expansions are ≤ N ≤ cap, so `expansion_limit` is unreachable for reachable targets. It stays as a defensive outcome, and must fire if a future cost term breaks consistency.

**Pause/resume.** At most `budgetLeft` pops per tick. State persists in the scratch, and the in-flight request keeps the scratch until terminal. Path reconstruction allocates the result `number[]` arrays, which are bounded by resolutions per tick. Those are the only allocations.

Even if costs changed mid-search, `came` can't form a cycle with positive costs, so reconstruction terminates `[PROVEN]`. Crowd pinning (Section 12.3) is kept for optimality, not safety.

### 11.3 Placement in the tick

The queue runs inside `PedestrianSystem.step` (CityLife mode only), after crossing reset and `findSirens`, before `buildHash` and movement:

```
queue.process(expBudget, resBudget) → dispatch outcomes in completion order
  START   → CityLife.onRouteOutcome(...) → may call startTripWithPath (installs before this tick's outdoor snapshot)
  REROUTE → PedestrianSystem.onRerouteOutcome(...) → SPLICE/TURNAROUND
```

START submissions from `cityLife.step` (earlier in the same tick) are therefore eligible the same tick, which matches baseline latency for uncongested load. REROUTE submissions made during movement are processed next tick.

### 11.4 Latency bounds `[PROVEN]`

Let `C = max(512, 2N)` and `B` the per-tick expansion budget. An in-flight search finishes within `T_s = ⌈C/B⌉` ticks. A high request with `h` highs ahead completes within `T_s·(1 + ⌈4(h + 1)/3⌉)` ticks, given WRR 3:1 and at most one normal between three highs, aging included. With `HIGH_RESERVE = pool/8`, `h < pool/8`.

Normal requests are served within `T_s·(15 + 2(n + 1))` ticks under aging, unless evicted, and eviction is a terminal outcome with rollback.

---

## 12. Dynamic edge cost and crowd sampling

### 12.1 Cost

```
edgeCostFor(e) = closed(e) ? +∞ : e.cost + e.len·W_CROWD·crowd[e] + penalty[e]
```

- `W_CROWD = 1.0`. `crowd ∈ [0, CROWD_CAP = 1.5]`, which makes an edge at most 2.5× its base cost.
- `penalty ≥ 0` is a test and API hook (default 0).

### 12.2 Sampling (every 30 sim ticks, end of `PedestrianSystem.step`, CityLife mode)

```
count[e] = 0 for touched edges (track a dense touched list; zero only those)
for k in activeOutdoorIds[0..count): p = peds[id]
  skip if isSettledOutdoorPed(p) || p.local || p.path.length < 2 || p.state === 'held'
  e = edgeBetween(path[pi], path[pi+1]); if (e) count[e.id]++
for each edge e in (touched ∪ previously nonzero):
  ρ = count[e]/max(e.len, 2); inst = min(CROWD_CAP, ρ/ρ_REF)   // ρ_REF = 0.8 ped/m
  back[e] = 0.7·front[e] + 0.3·inst; if (back[e] < 0.005) back[e] = 0
publish: swap(front, back) unless the in-flight search pins `back` (then skip this sample)
```

- Counts are integers and independent of iteration order, so the result is deterministic `[PROVEN]`.
- Each pedestrian is counted on exactly one edge.
- Crossings get no special weight. They already carry `+7` in base cost and are naturally length-scaled; the Antigravity ×1.25 multiplier is unjustified.
- Keep the "previously nonzero" list dense so decay is O(nonzero), not O(E).

### 12.3 Pinning

A search captures `crowdBuf = front` at start. The sampler never writes into a buffer pinned by an in-flight search. With two buffers that means at most one skipped sample per in-flight search, and a search lasts ≤ `T_s` ≪ 30 ticks `[PROVEN for N ≤ 15·B]`. Larger graphs need a third buffer `[ASSUMED; assert at construction]`.

### 12.4 Deferred (8E.1)

Restricted-access policy gates, directional blocks, priority walkers and policy weights. The `edgeCostFor` signature takes a `policy` object so these slot in without changing the queue.

---

## 13. Determinism guarantees

| Guarantee | Basis | Tag |
|---|---|---|
| `{cityLife:false}` unchanged | Queue, cost model, sampler, scans and follower and crossing changes all run only when `citizenLifecycle` is non-null. Legacy branches stay byte-identical. `PedNetwork.route()` is untouched. | `[PROVEN by construction]`; golden hashes must pass (test D-1). |
| Queue order | Fixed rings, WRR counters, eviction rule, serials. No time or randomness. | `[PROVEN]` |
| Search result | Total heap order, static neighbor order, pinned costs. | `[PROVEN]` |
| Outcome dispatch order | Completion order within `process`, which is deterministic. | `[PROVEN]` |
| Scans and installs | Executed inside the deterministic snapshot loop order (8D.1). | `[PROVEN]` |
| Floating point | Same-engine IEEE determinism, already relied on by baseline `Math.hypot`. | `[ASSUMED]` |
| CityLife-mode trajectories | Change relative to 8D.2 because of async start latency and crowd costs. There are no frozen cityLife hashes (`tests/phase8-foundation.test.ts:37` is `it.todo`). 8D.3 should register them. | `[SOURCE-VERIFIED]` |

---

## 14. Performance and allocation expectations

- **Search:** zero allocations in `process` except completed-route arrays (≤ resolutions/tick × path length).
- **Scratch memory:** about `N·(8 + 4·4) + H·12` bytes. For N ≈ 6k and E ≈ 8k that is about 0.35 MB.
- **Sampler:** O(active) once per second plus O(nonzero edges). Two Float32 arrays of size E plus a Uint16 count array.
- **Closure scans:** O(remaining path) per unit, only on `closureVersion` change or install. That is zero in steady state with no closures.
- **Per-tick overhead** with no closures: one integer comparison per walker (`closureSeen`), plus queue bookkeeping.
- **Targets:** keep 8D.2 headline p99 within +5% on the five standard workloads (Pass 1). Pass 2 is the 120-request burst: queue depth, p95 latency per ring, max expansions per tick ≤ budget, and 0 B search-time allocation. Methodology as in the proposal §15, which is retained.

---

## 15. Critical-transition pseudocode

### 15.1 `followRoute` additions (CityLife mode)

```ts
private followRoute(p, dt) {
  … A, B, e, rev, len as baseline …
  let limit = Infinity, waiting = false;
  // (1) closure scan (amortized)
  if (this.cityLife && p.closureSeen !== cost.closureVersion) this.scanClosures(p);   // sets holdIdx / turnaround / dissolve / clears
  // (2) turnaround wait or closure-before stop on current edge
  if (p.turnStopS >= 0) { limit = Math.max(p.s, p.turnStopS); waiting = true; }
  // (3) hold at node u
  if (p.holdIdx >= 0 && p.pi === p.holdIdx - 1) { limit = Math.min(limit, len - HOLD_MARGIN); waiting = true; }
  // (4) crossing logic (baseline PS:1478-1497), then group token on authorization
  … if (r === 0) { p.crossOk = true; if (p.group >= 0) this.setToken(p, cr.id, p.pi); … }
  // (5) speed: baseline; if (cityLife && groupWait(p) === 0) waiting = true;
  … integrate (B1/B2 clamp) …
  p.onRoad = this.cityLife ? occupies(p, e) : (baseline formula);
  … placeOnEdge, watchdog (skipped when waiting), nextEdge/arrive …
  // (6) never transition past a hold: guaranteed by limit ≤ len − HOLD_MARGIN
}
```

`turnStopS` is a scratch scalar on the pedestrian (−1 when unused), set by `scanClosures` to `σ0 − 0.05`.

### 15.2 `scanClosures(unitLeader p)`

```ts
p.closureSeen = cost.closureVersion;
const cur = classifyCurrent(p);              // 'before' | 'inside' | 'clear'
const j = firstClosedAhead(p.path, p.pi + 1);  // -1 if none
if (cur === 'clear' && j < 0) { clearHold(p); clearTurn(p); return; }
if (p.group >= 0) {
  const split = classifyMembers(p, cur, j);  // straddle?
  if (split.leaderBefore && cur === 'before') { this.dissolve(p.group); return; }   // members re-scan as solo next tick
  for (const q of split.beforeWhileLeaderPast) this.leaveGroup(q);                 // q keeps path/crossOk; rescans
}
if (cur === 'before' && p.group < 0) {
  if (onTarmac(p, e)) return;               // impossible: 'before' implies s < σ0 ≤ ROAD_IN on crossings
  p.turnStopS = σ0 - 0.05; submitReroute(p, 'TURN', from = path[pi]); return;
}
if (j >= 0) { const ku = chooseHold(p, j); if (ku !== p.holdIdx) { cancelReroute(p); p.holdIdx = ku; p.holdSince = time; submitReroute(p, 'SPLICE', from = path[ku]); } }
```

### 15.3 `onRerouteOutcome(req, outcome, result)`

```ts
const p = peds[req.pedId];
if (p.rerouteReq !== req.handle || p.routeToken !== req.token || (req.group >= 0 && (p.group !== req.group || groups[req.group].token !== req.groupToken))) return; // stale
p.rerouteReq = -1;
if (outcome !== 'completed' || !cost.allOpen(result)) return this.failureLadder(p);
if (req.kind === 'SPLICE') { if (!spliceOk(p, req.from)) return /* keep hold; resubmit next tick */; this.splice(p, result); }
else this.turnaround(p, result);
```

### 15.4 `splice(p, result)`, `turnaround(p, result)`

As in Sections 6.2 and 6.4. Both end with `routeToken++` on each affected member and `closureSeen = −1`.

### 15.5 `updateFollower` deltas

As in Section 8.3. Legacy branch byte-identical.

### 15.6 Token maintenance (inside the end-of-step recount)

```ts
for (const c of crossings) c.onRoad = 0;  stampTick++;
for (k…) { p = …; if (p.onRoad && p.crossing >= 0) { crossings[p.crossing].onRoad++; if (p.group >= 0) groupSeen[p.group] = (groups[p.group].crossCr === p.crossing) ? stampTick : groupSeen[p.group]; } }
for (g of live groups) if (g.crossCr >= 0 && groupSeen[g.id] !== stampTick) { g.crossCr = -1; g.crossIdx = -1; }
```

`groupSeen` is an `Int32Array` resized only when `groups` grows (in `makeGroup`).

### 15.7 START install

`startTripWithPath(p, ids, purpose, goal, path)` is `startTrip` (PS:1265-1324) with lines 1266-1280 replaced by the supplied `from/to/path`. It sets `closureSeen = −1` on all members so the first tick scans the new route.

### 15.8 `setOutdoorHold` guard

As in Section 5.6.

---

## 16. Invariant table

| ID | Invariant | Owner | Protected state | Checked at | Failure response |
|---|---|---|---|---|---|
| X1 | `onTarmac(p,e) ⇒ p.onRoad` at end of step | PedestrianSystem | `p.onRoad`, `Crossing.onRoad` | Debug assertion in recount | Assert (test failure). In release, set `onRoad = true` (fail safe). |
| X2 | Occupancy acquisition satisfies (a) or (b) | PedestrianSystem | `crossOk` writes | Every `crossOk = true` site (3 sites) | Assert. The code shape makes violation impossible. |
| X3 | Token live ⇒ ≥ 1 member counted on `crossCr` last step | PedestrianSystem | `Group.crossCr/crossIdx` | Recount | Clear token. |
| X4 | No install writes a member's current-edge `(pi, s, lat, progress, crossing, crossOk, onRoad)` except TURNAROUND (`s`, `crossOk`, off-road) | PedestrianSystem | Physical fields | `splice`/`turnaround` entry (debug snapshot compare) | Assert. |
| X5 | `setOutdoorHold` never applies to a crossing-locked pedestrian | PedestrianSystem | `onRoad` | Entry | Return false. |
| A1 | Position continuity across any install: \|Δx\| = 0 | PedestrianSystem | `x, z` | Test harness, tick before and after | Test failure. |
| B1 | `s` (and follower `progress`) never decreases within an edge, CityLife mode | PedestrianSystem | `s`, `progress` | Per-tick debug | Assert. |
| B2 | No center inside a closure interval unless it was inside at closure creation | PedestrianSystem | `s` vs intervals | Per-tick debug on closed edges | Assert. |
| G1 | Group members share `path`/`cum` refs | PedestrianSystem | `path` | `updateFollower` | Detach the follower. |
| G2 | Membership change bumps `g.token` (global) | PedestrianSystem | `Group.token` | `makeGroup/leaveGroup/disband` | — (structural) |
| Q1 | Every accepted request reaches exactly one terminal outcome or a silent cancel | RouteQueue | Pool | Pool audit (test) | Test failure. |
| Q2 | Stale handle (serial mismatch) never dispatches | RouteQueue | Serials | Dispatch | Drop. |
| Q3 | Expansions/tick ≤ budget; resolutions/tick ≤ budget | RouteQueue | Counters | `process` | Hard stop for the tick. |
| R1 | `reservationDrift() === 0` | CityLifeSystem | `pendingArrivals`, `reservedBuildingId` | Tests; 8D.2 diagnostic | Test failure. |
| R2 | `pendingRoute ≥ 0 ⇒` citizen is not planned | CityLifeSystem | Planner | `step` bypass | — (structural) |
| L1 | `checkLodConsistency().ok`; `indoor + outdoor + inVehicle === total` | CityLifeSystem | LOD, presence | Tests | Test failure. |
| H1 | Hold ends (install, cancel or ladder) within `REROUTE_PATIENCE + HOLD_MAX` sim seconds | PedestrianSystem | `holdIdx` | Each tick | Failure ladder. |

---

## 17. Acceptance-test matrix

All tests use `dt = 1/30` and seeded worlds, and include the global assertions: R1, L1, `baseV0` immutable, X1 each tick, legacy golden hashes unchanged.

**Closure fixtures** call the cost-model API directly (8D.3 has no producer). To place pedestrians, use the 8D.2 hold and release API or let walkers walk. Never write `s`, `x` or `progress` in tests, except through public APIs or through a documented test-only setter that goes through `placeOnEdge`.

### 17.1 Required adversarial tests (Part 6)

| # | Test | Initial conditions | Sequence | Expected invariants | Exact failure condition |
|---|---|---|---|---|---|
| T1 | Route install during crossing occupancy | Group of 3; leader at `s = 6` on a 14 m crossing edge (`crossOk`, `onRoad`); followers on the same edge; closure on an edge 3 hops ahead | Closure is added; REROUTE completes 2 ticks later | Splice occurs with `ku` beyond all members. Every member's `(pi, s, lat, crossOk, onRoad)` is bit-identical before and after install. `c.onRoad` never drops while any member is on the tarmac. | Any member field changes at install, or `c.onRoad === 0` at the end of a tick while some member has `onTarmac`. |
| T2 | Route install during far-curb exit | Solo walker at `s = len − 1.0` on a crossing edge (`onRoad` false, `crossOk` true); closure on the next edge | Closure is added | Hold node is `path[pi+1]`. If the walker is within `D_HOLD`, it is pinned at its current `s`. No `onRoad` re-acquisition. Hold point is off the roadway. | `onRoad` becomes true, `s` decreases, or the walker enters the closed edge. |
| T3 | Group leader removed during crossing | Group of 3 mid-crossing | `setOutdoorHold(leader)` while the leader is on the tarmac; then again after the leader reaches the far curb | First call returns false with no mutation. Second call succeeds. The promoted follower keeps `crossOk` and moves continuously. `c.onRoad > 0` while anyone is on the tarmac. | The first call mutates, or the promoted member's `s` stalls with `onRoad` false on the tarmac. |
| T4 | Follower rerouted while leader holds authorization | Group; leader committed; one follower on a pre-crossing edge; closure placed so that follower is "before" and the leader is past | Closure is added | The follower is detached (solo) and does not inherit the token. It must pass `canStart` before entering any roadway. | The detached member enters a roadway with no `canStart === 0` that tick and no live own token. |
| T5 | Follower with negative projected progress | Group turning at a corner, where an abreast follower is "beside or behind" `u` in the new edge direction | Splice at the corner | No re-projection. Follower progress is unchanged. Follower `progress < cum[ku]` (P3). | Any follower `progress` write at install, or \|Δx\| > 0. |
| T6 | Follower beyond the route's first edge | Construct P3 failure: inject a test hook placing an abreast follower at `cum[ku] + 0.01` (via the documented setter) | REROUTE completes | Install is skipped (P3 false), the hold remains, and the defensive log fires. No mutation. | Install happens, or any follower field changes. |
| T7 | Obstruction appearing behind | Walker at `s = 5`; interval `[1, 2]` on the current edge | Add closure | Classified clear for this edge. No hold and no stop. | `limit` imposed or a reroute is submitted. |
| T8 | Obstruction millimetres ahead | Walker at `s = 5.000`, `v = 1.4`; interval `[5.002, 6]` | Add closure | `limit = max(s, σ0 − 0.05) = 5.000`, so the walker does not move at all while `v` decays. Turnaround installed when the route arrives. | `s > 5.000` at any tick, or `s` decreases. |
| T9 | Repeated closure version changes | Held walker; toggle 5 different closures over 10 ticks | — | ≤ 2 restarts per request. Hold node recomputed on change. No backward motion and no entry into closures. Ladder fires by 20 s if unresolved. | Any of B1/B2 violated, or the hold exceeds H1. |
| T10 | Group on three edges | Group of 4 with leader, F1, F2, F3 on edges `k+2`, `k+1`, `k`, `k`; closure on edge `k+1`'s tail interval | Add closure | Leader past (continues). F1 inside (continues, detached only if the leader is in "before"). F2 and F3 before: detached and solo, each holding or turning around. Detached members keep reservations. | Any detached member is still in `g.members`, any member passes the interval, or a reservation is released. |
| T11 | Leader promotion with mixed route state | Group with pending REROUTE (`holdIdx` set) | `leaveGroup(leader)` via hold | Old request stale (token). New leader rescans and re-requests. Followers ahead of the new lead wait (monotonic). | Stale request installs, or any follower `progress` decreases. |
| T12 | Group slot reuse with a stale queued request | Group A (slot 3) with queued REROUTE | Disband A; form group B, which reuses slot 3; then complete A's request | Dropped (`g.token` mismatch). B untouched. | Any write to B's members. |
| T13 | Destination change during in-flight A* | Citizen pending START | `setOutdoorHold` (outdoor idle) or clock jump while in flight | Handle severed. Outcome silent or no-op. Drift 0. | `reservationDrift() !== 0`, or the install happens. |
| T14 | Clock jump during pending route | 50 pending START and 5 pending REROUTE | `sim.setAbsHour(+5)` | Queue empty of resident requests. Drift 0. LOD consistent. No outcome callbacks during reconcile. | Any callback fires during reconcile, or drift ≠ 0. |
| T15 | Saturation and high eviction | Fill the normal ring to capacity | Submit 10 high | 10 newest normals evicted (LIFO) with rollback. High served first. Rejections are synchronous for further normals. | Wrong eviction order, a missing `evicted` outcome, or drift ≠ 0. |
| T16 | Rollback after each terminal outcome | One citizen per outcome (`completed`, `unreachable`, `expansion_limit` via a test cost hook, `invalidated`, `evicted`, `cancelled`, sync `rejected`, silent cancel, flush) | — | Exactly 0 or 1 release per reservation as in Section 10.3. Drift 0 after each. | Drift ≠ 0, or a release count of 2. |
| T17 | Watchdog during obstruction recovery | Walker held at `u` for 60 s (force queue starvation with a test hook) | — | `stuck` stays 0 (waiting). No 40 s snap. Ladder step 1 at 20 s. | `s` snaps to `len`, or the walker enters the closed edge. |

### 17.2 Additional suites

| Suite | Tests |
|---|---|
| Crossing (S3 fix) | Lagging follower after the leader clears: the token is cleared and the follower waits for `canStart`. Token survives continuous occupancy. Follower self-authorization records `waiting` and `claim` demand. |
| S5 fix | `back` toggle produces no backward follower motion (CityLife). Legacy reproduces the baseline exactly. |
| Turnaround | Exact continuity (\|Δx\| = 0). On a crossing edge from the near curb: `onRoad` false next tick and no pin at `waitS`. With `s < 0`: immediate `nextEdge` with baseline continuity. |
| Queue | 120-request burst. WRR 3:1 and aging fairness. Budgets 2000/4000 and 12/20. Restart cap. Each node expanded at most once (consistency check). `expansion_limit` unreachable on reachable targets. Determinism: the same seed gives the same outcome sequence. |
| Costs | Crowded parallel edge preferred under load. Length-proportional cost. Sampler counts each pedestrian once. Pinned buffer gives no mid-search cost change. Closed edge never appears in a completed path. |
| Sync callers | A bus alight, staff and browse route through a closed edge triggers a hold or turnaround on install (A7). |
| Determinism | D-1 legacy golden hashes. D-2 register new cityLife golden hash after 600 s. |
| Performance | P-1 Pass 1 headline. P-2 Pass 2 burst. P-3 closure-scan amortization (1000 walkers, 1 closure, single-tick cost). |

---

## 18. Implementation sequence (bounded subphases)

Each subphase must leave all existing suites green, including legacy golden hashes, and adds its own tests.

| Sub | Content | Files | Exit criteria |
|---|---|---|---|
| **8D.3a** | Safety fixes to the baseline in CityLife mode: per-member follower `crossOk` and the group token (S3, S2), unified `occupies`, monotonic follower progress (S5), `groupWait` waiting (S6b), `setOutdoorHold` guard (S1), G1 defensive detach (S4). No routing changes. | `PedestrianSystem.ts`, `Pedestrian.ts` (`routeToken`) | Crossing suite and T3 green. Legacy hashes unchanged. |
| **8D.3b** | `PedEdgeCostModel` (closures, intervals, penalty, double-buffered crowd, sampler). No consumer yet. | New file, sampler hook | Cost suite (sampler, determinism). |
| **8D.3c** | `RouteQueue` plus resumable closed-set A*. Unit tests against static graphs. No integration. | New file | Queue suite. Zero-allocation check. |
| **8D.3d** | START integration: CityLife submission, `pendingRoute`, outcome table, silent flush, `startTripWithPath`. | `CityLifeSystem.ts`, `CitizenTypes.ts`, `PedestrianSystem.ts` | T13-T16, reservation suite, L1. |
| **8D.3e** | REROUTE: scans, hold selection, splice, turnaround, dissolve, failure ladder. | `PedestrianSystem.ts` | T1, T2, T4-T12, T17, turnaround suite, sync-caller suite. |
| **8D.3f** | Benchmarks (Pass 1 and 2), new cityLife golden hash, docs (`docs/phase-8d3-…md`, roadmap). | tests, docs | P-1 to P-3 within targets. |

8D.3a is deliberately first. It closes P0 holes that exist today, independent of routing, and gives a stable base for the rest.

---

## 19. Remaining assumptions and risks

| Item | Tag | Note |
|---|---|---|
| Closure producers inflate intervals by body radius and never place an interval on a crossing so that a body is half on it without counting as inside | `[ASSUMED]` | Contract for 8E.1. |
| Crossing edge `len > 2·WALK_C + 0.35` so the hold point `len − 0.15` is past `roadOut` | `[ASSUMED]` | True for all generated roads (lane width × lanes + 4.5 m); assert at network build. |
| `TrafficSystem.blocks()` is consulted before every grant that crosses a zebra lane, including sirens | `[SOURCE-VERIFIED TS:949]` | Vehicle dynamics honoring "no grant means stop at line" is assumed `[ASSUMED]`. A vehicle that "cannot stop" may still violate; that is traffic-model scope. |
| **Physical arrival time is not universally bounded** | `[UNRESOLVED]` | No closed-form bound is adopted. Signal waits, `canStart === 2` streaks, and same-direction stationary non-group pedestrians within a follower's 0.3 m `gap` dead zone (PS:1703) can delay arrival without bound in the baseline. |
| Conditional physical bound | `[PROVEN]` (conditional) | For a solo walker or leader over a stretch with no crossing, no closure and `avoid() ≥ f_min > 0`: time to the hold point is ≤ `r₀/(f_min·v0) + v0/1.4 + 2Δt`, from the acceleration cap of 1.4 m/s² and the target-speed floor. Decision-time liveness is unconditional: H1, every hold resolves within `REROUTE_PATIENCE + HOLD_MAX = 140 s` sim time. |
| Followers within 0.3 m gap blocked by strangers never ghost | `[UNRESOLVED]`, pre-existing | Left as baseline behavior. A future change should lower the 0.3 m threshold. Out of 8D.3 scope. |
| 40 s forward snap (S6) outside holds | `[UNRESOLVED]`, pre-existing | Still teleports up to one edge length in non-hold stalls. 8D.3 only prevents it from entering closures and during holds. |
| Abrupt positional stops for closures appearing within the braking distance | Accepted | Same class as late curb limits. Comfort is subordinate to hard closures. |
| No group rejoin after dissolution | Accepted scope cut | Detached members complete the trip solo with their own reservations. Rejoin is a candidate for 8D.4. |
| Crowd pinning with two buffers requires `T_s < 30` ticks (N ≤ 15·B) | `[ASSUMED]` | Assert at construction. Use 3 buffers otherwise. |
| CityLife-mode trajectories change vs 8D.2 | `[SOURCE-VERIFIED]` | No frozen cityLife golden exists. 8D.3f registers one. |
| `setOutdoorHold` semantics change (may return false while crossing-locked) | Deliberate | P0 justification (S1). Callers (tests, future 8E.1) must retry. |

---

### Appendix A: Disposition of each Antigravity item

| AGY item | Disposition |
|---|---|
| BLK-1 crossing immunity | **Goal accepted.** Mechanism replaced (prefix splice never touches current edges; no `physCrossing*`). |
| BLK-2 envelope and negative progress | **Rejected** (A5). Splice makes it unnecessary. |
| BLK-3 forward-only scan | **Accepted**, plus the interval classification. Point-barrier fallback **rejected** (A1). |
| HIGH-1 attachment scratch / max 8 | **Rejected** as unnecessary (A11). |
| HIGH-2 generations | **Reduced** to handle serial, `routeToken`, global `Group.token` and `closureVersion`. |
| HIGH-3 authorization | **Problem accepted.** Replaced by per-member `crossOk` and the continuous token (A3). |
| MED-1 release-before-reserve | Made moot: re-planning is blocked while pending (C1, C2). |
| MED-2 promotion | Implicit and safe with per-member `crossOk` (Section 8.5). |
| MED-3 arrival continuity | Accepted (baseline `LocalMove` arrivals unchanged). |
| MED-4 single owner | **Accepted.** Predicate simplified to handle equality. |
| MED-5 bound | **Rejected** (A6). Replaced by Section 19. |
| MED-6 watchdog | **Accepted**, extended to `groupWait` (C3). |
| RouteQueue §10 | **Accepted**, with closed-set A\*, `HIGH_RESERVE` and placement inside `PedestrianSystem.step`. |
| Cost model §11 | **Accepted** with length-proportional crowd and policy features deferred (A10, A12). |
| Subphases §17 | **Reordered:** the safety fixes (8D.3a) come first. |

*End of specification.*
