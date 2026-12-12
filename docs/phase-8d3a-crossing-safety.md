# Phase 8D.3a: Crossing Safety Substrate

**Status:** Accepted & Frozen (independent review of `90e0dcf`; status aligned in `2743aa7`). CityLife mode only; `{cityLife:false}` legacy behavior is byte-identical.
**Baseline:** `phase-8-city-life` @ `6ad2b03`.
**Authoritative design:** `phase-8d3-adversarial-review-corrected-spec.md` as amended by
*Phase 8D.3: Final Specification Closure*. Where the amendment replaces a section (§4.2 unit fields,
§4.3 I-OCC/I-AUTH, the F5 token rule, §4.7), the amendment wins.
**Out of scope:** RouteQueue, dynamic edge costs, `routeSync`, closures and the pre-pass, prefix splice,
DISSOLVE, turnaround, emergency response (8D.3b–8D.3d, 8E.1).

## 1. What changed

| Area | Where | Change |
|---|---|---|
| Occupancy predicate | `PedestrianSystem.ts` `occ()` | The single formula `crossing && s < len−ROAD_EDGE && (crossOk ‖ s > ROAD_EDGE)`; `ROAD_EDGE = WALK_C − 0.35 = 1.90`. |
| Cache discipline (W1) | `followRoute`, `updateFollower` | In CityLife mode `p.onRoad = occ(p, e)`. `followRoute` re-derives it once more as its last statement (`refreshOcc`) after the watchdog snap and `nextEdge`, so the recount always reads `occ` at the final position. |
| Crossing history | `Crossing.lastZeroTick`, `PedestrianSystem.pedTick` | `pedTick++` at the top of every CityLife step; the end-of-step recount writes `lastZeroTick = pedTick` for every crossing it found empty. `attachCityLife` sets `lastZeroTick = pedTick`, which invalidates any token from before a detach. |
| Token fields | `Pedestrian.crossCr / crossIdx / crossAuthTick` | Live only on the unit leader (solo walker or `members[0]`); followers' copies are ignored until promotion. Not hashed. |
| Validity | `tokenValid(L, c, idx)` | `L.crossCr === c.id && L.crossIdx === idx && c.lastZeroTick < L.crossAuthTick`. It replaces F5's `tokenTick` refresh rule. |
| Per-member authorization | `authorizeCrossing(p, L, c, idx)` | Leaders and followers alike, at `s ≥ AUTH_S = 0.25` with `!crossOk`: inherit if `tokenValid`, else `canStart(c) === 0` grants `crossOk` and re-issues the token on `L`. A refused follower counts toward `cr.waiting`/`cr.claim` as a refused leader does. |
| Follower curb hold | `updateFollower` | A follower without `crossOk` has its goal capped at `cum[k] + WAIT_S` on the crossing edge it is on, or the one coming next, so it can never reach the tarmac (1.90 m) unauthorized. |
| F-CLEAR | `updateFollower` | A follower whose cached `p.onRoad` is true gets `goal ≥ cum[k] + roadOut + CLEAR_PAD`: it always finishes the crossing, even when a newly promoted leader is behind it. |
| I-MONO | `updateFollower` | In CityLife mode follower progress never decreases. Without this, F-CLEAR followed by a lead that is behind would snap the follower back onto the roadway. |
| Unit lifecycle | `leaveGroup`, `adoptUnitState` | Promotion (leader leaves a group of 3 or 4) copies the token to the new `members[0]`. A follower that leaves gets a copy. The single survivor of a pair gets a copy. The leaver keeps `crossOk`/`onRoad`/path, so it is still counted while it occupies. `adoptUnitState` also clears `stuck`/`ghost`. |
| N1 hold guard | `setOutdoorHold` | CityLife mode refuses (`false`, retry later) when the walker is counted (`p.onRoad`) or physically on the tarmac of its current edge. |
| Unit size | `makeGroup` | CityLife mode throws if a unit would exceed `MAX_UNIT = 4` (leader + 3 companions). |
| Reservation owner (F6) | `CityLifeSystem.executeIntent` rollback, `dispose` | Both now release through `releaseReservationIfAny`, never a direct `releaseArrival`. |

## 2. Decisions and deviations

These points were identified before implementation and resolved conservatively:

1. **F-CLEAR and I-MONO are included.** The authorization list does not name them, but the corrected
   spec's 8D.3a plan does. Without them, per-member authorization plus promotion freezes or pulls back a
   follower on the roadway (finding F4). Both are CityLife-only.
2. **`adoptUnitState` copies only the 8D.3a fields** (token, `stuck`, `ghost`). `holdIdx`, `holdSince`,
   `rerouteReq`, `routeHandle`, `closureSeen`, `routeToken` and the queue cancel belong to 8D.3b/c.
3. **The N1 guard reads the current edge** (`path[pi]`), not `p.crossing`, which can be stale after a
   transition.
4. **`lastZeroTick` lives on shared `PedNetwork` crossings.** `attachCityLife` stamps it to the current
   `pedTick`, so a detach/attach (or a network reused across systems) can only invalidate tokens, never
   validate a stale one.
5. **Crossing stats and the `onCrossingStart` hook stay leader-only**, as before. Followers do not
   change `crossingsStarted`.
6. **Reservations:** only the rollback and `dispose` call sites move to `releaseReservationIfAny` in
   8D.3a. The queue flush on release and the consumption assert `pendingRoute === -1` need the
   RouteQueue (8D.3b).
7. **`startTrip` does not clear the token.** A new path array makes a copied `crossIdx` refer to the
   old traversal. Safety is unaffected, because validity depends only on the crossing's history (§2.2
   of the amendment); at worst a copy matches by coincidence while the crossing is continuously counted.
8. **Tests adapted to 8D.3a scope:**
   - **T-K6** needs DISSOLVE (8D.3c). Its property is verified on a `leaveGroup` split: two units hold
     equal copies, one inherits while the crossing is counted, the other must call `canStart` after a lapse.
   - **T-O1** runs with outdoor holds; there are no closures before 8D.3c.
   - **T-O2** checks W1 after the watchdog snap and `nextEdge`; the closure transition guard is 8D.3c.
   - **T-O4** covers F-CLEAR and `groupWait` at run time (the static scan was removed in the correction round, §5); turnaround and dissolve do not exist yet.

## 3. Invariants

- **No physical occupant without a count** (amendment §3.5): at every traffic step, for every crossing c,
  `c.onRoad ≥ |{p : PHYS(p) on c}|`. Checked every tick in T-O1.
- **I-AUTH:** in CityLife mode, `p.onRoad ⇒ p.crossOk`, and `crossOk` is set only by `authorizeCrossing`,
  meaning a `canStart` grant or a valid token. Checked every tick in T-O1; the token path is tested in T-K1–T-K7.
- **W1:** for every walking outdoor ped, `p.onRoad === occ(p, currentEdge)` after the step. Checked every
  tick in T-O1, and after a watchdog snap in T-O2.
- **Authorization survives the unit lifecycle:** promotion, departure and single-survivor disband copy
  the token (T-K3, T-K3b, T-K7). A promoted follower on the roadway keeps `crossOk` and clears (T-K5).
- **`setOutdoorHold` never freezes a walker on the roadway** (T-O3, and every hold attempt in T-O1).

## 4. Known limitations

- **N2 (legacy, frozen):** in `{cityLife:false}`, a follower promoted on the tarmac still has
  `crossOk=false` and can stand uncounted until `canStart` or the 40 s watchdog. Fixing it would change
  the v0.5.2 golden hashes.
- **Liveness:** a follower refused at the curb after a lapse makes its leader wait on the far side
  (`groupWait`). If the refusal lasts past 40 s, the leader's existing watchdog moves it on. This is
  pre-existing watchdog behavior; there is no safety impact.
- **No closures before 8D.3c**, so T-O1 covers holds and natural group lifecycles only.

## 5. Correction round: independent audit of `88c5cda` (conditions C1–C5)

The audit (`ACCEPT WITH CONDITIONS`) set conditions C1–C5. This round implements those only. The phase is
**not** accepted or frozen: it waits for independent review.

| Condition | Change | Evidence |
|---|---|---|
| **C1** geometry assertions | `PedestrianSystem.assertCrossingGeometry()` runs at the end of the constructor (read-only: no RNG, no state change). **A2:** every crossing edge has `len > 2·ROAD_EDGE + AUTH_S`, runs straight across its road, and each end node is ≥ `ROAD_EDGE` from its curb, so the counted interval contains the whole roadway. **A1:** no building door, door node, door foot, seat, spot, bus-stop place, curb or inner-line point, and no door point beside any vehicle (largest spec) parked in any slot, lies on a crossing roadway (`onCrossingRoadway`, curb to curb, ±1 m of the zebra along the road). `appearAt` (event crews, vehicle and bus doors) throws in CityLife mode if the point is on a roadway. Point queries use a 16 m crossing index (`buildCrossingCells`). | 98 generated worlds (sizes 2–14 × 7 seeds × legacy/CityLife network variants) build with no violation; no geometry was modified. Measured: crossing len 14.50 (limit 4.05), skew 0, nearest door 5.59 m / door foot 3.57 m / slot centre 6.90 m / stop place 16.86 m from a band. The test builds 30 networks and checks the assertion ran on each; white-box tests show each violation class is rejected; the index matches a full scan on 400,000 random points. Cost at 14×14: 87 ms (a linear scan was 27 s). |
| **C2** stale tokens | Every route installation clears the three token fields in CityLife mode: `startTrip` (all 17 callers install a freshly routed array) and the browse `[foot, door]` path. `startTrip` refuses (returns 0, no mutation, before routing) when any member that would receive the new path occupies a crossing roadway. No current CityLife caller reaches that state (the planner dispatches only idle or settled citizens), so it is a guard. A departing member clears only its own copy; the rest of the unit keeps the grant. `arrive` is unchanged: a token is read only while walking a path, and every path now comes from a clearing installer. | C2 tests: a stale grant still valid by the crossing (kept counted throughout) is cleared by a new trip over the same crossing at the same index; the walker then asks `canStart` and waits; a control that restores the old grant inherits at once. A walker or unit on the roadway is refused with no side effects (the router is never called) and clears under its grant. A follower leaving on a new trip loses its copy while the remaining follower still inherits. |
| **C3** attach | `attachCityLife` marks every active outdoor walker whose route state is on a crossing roadway without its own walk decision as authorized to clear (`crossOk`), re-derives `onRoad = occ()` for every active outdoor walker (`refreshOcc`), and republishes every crossing count before traffic reads it. This also closes the audit's re-attach deadlock (a promoted follower refused by a starved driver parked on the tarmac, waiting, with the watchdog suppressed). | C3 tests in legacy-then-attach rigs: a curb follower counted only through `leaderCommitted` is re-derived to `false` while the crossing stays counted by its leader, and it then waits for its own `canStart`. Tarmac walkers stay counted and a promoted follower clears under a starved driver; a control that removes the authorization reproduces the deadlock. Walkers just beyond the roadway and stale legacy caches are not counted. A follower promoted after attach keeps its occupancy while the curb member decides for itself. Sweep: 120 attaches during 3 min of real legacy foot and vehicle traffic, 101 with someone on a roadway, no crossing published below its occupants by route state or rendered position. |
| **C4** weak tests | **T-K1** runs on real morning traffic. A deterministic negative control (gate blind to c from L's walk decision) must admit a conflicting vehicle, and the real run must show vehicles held by c alone (a `blocks()` refusal that disappears with c blinded) and no conflicting grant. **T-O4**: the source-text regex half is removed. T-O4a checks `groupWait` behaviorally: a leader counted at the curb or on the tarmac never stalls for a member 6 m behind, while the same lag before the curb stops it. T-O4b is the F-CLEAR scenario. The other consumers are checked at run time in T-O1: published count = Σ walker caches, W1 for movers, and the C5 ground truth for removers. **F6** is behavioral: a monitor on `releaseArrival` requires a matching reservation holder, pending > 0 (so the clamp never hides an extra release) and pending = holders at every release, with zero drift every tick through rollback, normal running, repeated releases (3 attempts → 1 release) and double dispose. A sensitivity check shows the monitor flags a release with no reservation and a double release behind a holder's back. | `phase8d3a-crossing-safety.test.ts` (see §7). |
| **C5** physical ground truth | T-O1 (still 20 seeds × 2 game-hours) checks every published state against two independent ground truths: route state (`path/pi/s`) and rendered `x/z` against the crossing geometry (`onCrossingRoadway`, ±1 m). A walker rendered on a roadway must be counted on that crossing; each crossing's count must be ≥ both ground-truth counts and equal Σ caches. A sensitivity test shows it flags a body left on the tarmac, a cache cleared early and a missing count. | T-O1: 3,456,000 crossing·tick checks and 352,376 walker·ticks rendered on a roadway, 0 violations. |

## 6. D6: watchdog rescue mid-crossing (found by C5, outside C1–C5)

- **Defect.** The 40 s watchdog rescue in `followRoute` sets `s = len` after `placeOnEdge` has already placed the
  body. `nextEdge` then projects the stale mid-road `x/z` onto the next sidewalk edge (lat ≈ −11.5 m), so the
  walker drifts back across the road surface for seconds. Its route state has crossed, so the crossing count
  is 0. That breaks invariant 1 (every physical occupant counted).
- **Fix (CityLife only).** One gated call places the body at the snapped `s` before `nextEdge`. The walker lands
  on the far corner, matching its route state. Legacy is untouched.
- **Necessity.** Deterministic reproduction with the fix line removed (same rig, `harbor` 4×4): the walker is
  rendered on the zebra roadway, uncounted, for 57 ticks (1.9 s) while the crossing publishes 0; the D6 test
  fails with `|lat| = 11.47`. With the fix: 0 ticks.
- **Tests.** In CityLife mode the body equals the route-state position exactly, `|lat| < 1.5`, off the roadway,
  `onRoad` false, count 0, and the ground truth is clean for 300 ticks. In legacy mode the same rescue still
  leaves the body at its pre-snap position (unchanged frozen behavior); the golden hashes are unchanged.

## 7. Verification (targeted; the full suite was not run in this subphase)

Final code of the correction round, files run one at a time:

| Command | Result |
|---|---|
| `npx vitest run tests/phase8d3a-crossing-safety.test.ts` | 32/32 passed (occ unit; T-K1–T-K7; T-O1–T-O4b; C5 sensitivity; MAX_UNIT; F6; legacy inertness; C1 ×3; C2 ×3; C3 ×5; D6 ×2) |
| T-O1 detail | 20 seeds × 2 game-hours, 4×4, pop 0.6: 3,456,000 crossing·tick checks, 352,376 walker·ticks rendered on a roadway, 3,954,132 W1 checks, 0 violations; max 15 occupants on one crossing; 1,823 holds, 187 refused on a roadway; 46 unit-state adoptions |
| `npx vitest run tests/phase8d1-dense-spatial-index.test.ts` | 5/5 |
| `npx vitest run tests/phase8d2-behavior-lod-lifecycle.test.ts` | 3/3 |
| `npx vitest run tests/phase8c-citizens-routines.test.ts` | 9/9 |
| `npx vitest run tests/citylife.test.ts` | 17/17 |
| `npx vitest run tests/phase8-foundation.test.ts` | 14 passed, 1 todo (pre-existing) |
| `npx vitest run tests/vehicle-dynamics.test.ts -t "golden contract\|separation"` | 7 passed / 5 skipped, as at baseline: the 6A v0.5.2 legacy `{cityLife:false}` golden hashes are unchanged, and nothing under `src/simulation` or `src/world` imports `three` |
| `npx tsc --noEmit` | clean |
| `npm run build` | OK (single-file bundle) |

**White-box use in tests:** `canStart` is mocked in rig tests (except T-K1 and the C3 sweep, which use real signals and traffic). `authorizeCrossing`, `blocks`, `grant`, `adoptUnitState`, `releaseArrival` and `net.route` are wrapped or mocked. Private methods `startTrip`, `appearAt`, `assertCrossingGeometry`, `groupWait`, `placeOnEdge` and `edgeAt` are called directly. Geometry is mutated, then restored, only in the C1 rejection test.

**Still unenforced assumptions:** a straight `local` move between two off-roadway anchors is assumed not to cross a crossing roadway (no generated case found; T-O1's x/z check would catch one). The C2 refusal in `startTrip` is unreachable from current callers (a guard). The full test suite (audit C6) and the full T-K6/T-E4 (C7, 8D.3c) remain outstanding.
