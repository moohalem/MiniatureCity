# Phase 8D.3a: Crossing Safety Substrate

**Status:** Complete. CityLife mode only; `{cityLife:false}` legacy behavior is byte-identical.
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
   - **T-O4** covers F-CLEAR, `groupWait` and a static scan; turnaround and dissolve do not exist yet.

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

## 5. Verification (targeted; the full suite was not run in this subphase)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx vitest run tests/phase8d3a-crossing-safety.test.ts` | 17/17 passed (T-K1–T-K7 + T-K3b + T-K5 per-tick, T-O1–T-O4, occ unit, MAX_UNIT, F6, legacy inertness) |
| T-O1 detail | 20 seeds × 2 game-hours, 4×4, pop 0.6: 3,456,000 crossing·tick checks, 0 violations; max 15 physical occupants on one crossing; 1,823 holds; 187 holds refused on the roadway; 46 natural unit-state adoptions |
| `npx vitest run tests/vehicle-dynamics.test.ts -t "golden contract\|separation"` | 7 passed / 5 skipped, identical to baseline `6ad2b03`: v0.5.2 legacy golden hashes unchanged; no `three` import under `src/simulation` or `src/world` |
| `npx vitest run --no-file-parallelism tests/phase8d2-behavior-lod-lifecycle.test.ts tests/citylife.test.ts tests/phase8c-citizens-routines.test.ts tests/phase8d1-dense-spatial-index.test.ts tests/phase8-foundation.test.ts` | 48 passed, 1 todo (pre-existing) |

Note: run in parallel with T-O1 and the golden suite, three timing-sensitive CityLife tests (two
timeouts, one per-tick cost budget) failed under CPU contention. All of them pass when run
sequentially. The baseline LOD test alone takes ~53 s against its 60 s timeout.
