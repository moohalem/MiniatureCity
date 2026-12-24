# Phase 1 testing and validation strategy (Deliverable E)

**Status:** Accepted scope (owner decisions D1–D12, 2026-12-24).

This extends the Phase 0 test architecture rather than adding tools:

- Vitest projects `unit` and `property`, and fast-check;
- Playwright;
- `cityscape verify`, `tools/determinism-diff`, `tools/chrome-determinism`, `tools/bench`.

No new test dependency is needed.

**Tests are proportional.**

- Property tests are written only for real invariants.
- Scenarios are TypeScript tests (D10). There is no JSON scenario runner.
- Fake ports are used only where a domain is tested before its real dependency exists.

---

## 1. Test levels

| Level | What it covers | Where | Tier |
| --- | --- | --- | --- |
| Unit | Functions that carry rules: needs math, agenda, choice of a place, Dijkstra, timetable expansion, admission, postings, opening hours | `packages/<domain>/test/*.test.ts` | every PR |
| Property | The invariants of §3 | `packages/<domain>/test/*.property.test.ts` | every PR (short); nightly at `FC_NUM_RUNS=100000` |
| Integration and scenario | Real domains composed through `createCityModules` with the audit `'always'`, except in runs too long for it; scenario tests read state through queries and views, never internals | `packages/sim-host/test/` | every PR (short); nightly (7 days) |
| Determinism | §4 | `cityscape verify`, `tools/chrome-determinism`, Playwright | PR (district, 1 day); nightly (district, 7 days) |
| Snapshot | Round trips, golden schema manifest per store, restore refusals | per domain, plus `packages/sim-host/test/` | every PR |
| Performance | `g1s` suite (district) | `tools/bench` | smoke per PR; reference on the M1 Pro in PR 14 |
| Browser | Debug map smoke, inspector, renderer restart | `apps/web/e2e/` | every PR (smoke) |

Coverage stays at ≥ 90% lines per new package (Phase 0 rule).

---

## 2. Unit tests (examples)

| Domain | Unit tests |
| --- | --- |
| host (PR 1) | Request scopes nest; re-entrancy; the read-only context refuses request ports and the owner write entry points in every audit mode; `init` writes only its own stores; `portsOf` only reaches `requires` |
| world | CSR builder; each validation rule with a failing world; hash stability and sensitivity; `createWorld` copies; no public member returns a backing array |
| worldgen | Template errors with JSON paths; the same template gives the same arrays |
| facilities | Opening hours by day kind, including overnight and closed days; admission per role; refusal reasons; `setFacilityOpen` |
| economy | Posting arithmetic in integer cents; payroll amounts; insufficient-funds refusal |
| citizens | Fixed-point needs (rebasing, clamping, exact threshold time); the agenda (ordered, non-overlapping, obligations present); the choice of a place (candidates left out, scores, softmax with `dmath.exp`); synthesis (homes, seats, positions) |
| mobility | Dijkstra on small hand-made graphs; `ceilSeconds`; leg states; timetable expansion; FIFO boarding and alighting; the bus option function |

---

## 3. Property tests

| Property | Generator | Checked |
| --- | --- | --- |
| P1 Conservation (CS-4) | random start/arrive/refuse sequences over random facilities | Σ citizens = Σ occupants + Σ travellers after every step |
| P2 Capacity | random admit/leave sequences | occupancy ≤ capacity per role, never negative |
| P3 Ledger conservation (A7-1) | random postings, including refusals | the sum of all balances is constant; per-account totals equal the postings |
| P4 Bus riders | random boarding demand and capacities | riders conserved across stops; boarded ≤ capacity; FIFO respected |
| P5 Needs | random rates and thresholds | the computed crossing time is the first millisecond at or past the threshold |
| P6 Wake-up discipline | random event sequences in the citizens tests | every citizen has exactly one pending wake-up; for a travelling citizen it is the 03:00 plan |
| P7 Snapshot | save at random instants of random runs | restore + continue = an uninterrupted run (minute hashes) |

---

## 4. Determinism tests

| Test | Workload | Tier | Pass condition |
| --- | --- | --- | --- |
| D1 Same process twice | district, 1 game day | PR | identical minute hashes |
| D2 Two processes | district, 1 game day | PR | identical minute hashes (`verify --determinism`) |
| D3 Save/load mid-run | district, saved at 08:10:23.456 (riders aboard) and at random instants | PR | minute hashes after load equal an uninterrupted run |
| D4 Command-log replay | district with `setFacilityOpen` | PR | replay equals the live run |
| D5 Paced vs headless | district at 5×, 600× and headless | PR | identical hashes |
| D6 Side channels | follow on/off, frames on/off, renderer restarted | PR | identical hashes |
| D9 Node vs Chromium | district, 1 game day in a worker | nightly (PR: 2 game hours) | identical minute hashes |
| D10 Long run | district, 7 game days | nightly | identical across 2 processes; save/load at day 3 12:00 |
| D11 Cross-CPU | x86-64 CI vs macOS arm64 CI (existing nightly matrix) | nightly | identical world hash and day-1 final hash |
| D12 World golden | district world hash | PR | equals the committed golden in Node and Chromium |
| D13 World integrity | every scenario and determinism run | PR | `computeHash()` at the end equals `worldHash`; the worker's world hash is unchanged after the geometry copy |

The test numbers follow the original list. D7 (throttled worker) is already covered by Phase 0. D8
(walk-time cache) no longer applies.

On a mismatch, `tools/determinism-diff` bisects by game time and store column. PR 14 adds the
district workload.

---

## 5. Scenario tests (TypeScript, `packages/sim-host/test`)

### 5.1 E2E: "a working weekday in the district"

**Setup.**

- The district (~100 citizens), seed 1, also run with seeds 2 and 3.
- Start Monday 00:00 and run to Tuesday 03:00.
- Bus capacity 20.

**How it checks.** Every assertion reads queries, views and messages, never internals.

| # | Time | Assertion |
| --- | --- | --- |
| E1 | Mon 05:00 | Every citizen is at home and asleep. |
| E2 | 05:00–09:00 | ≥ 90% of employed citizens start a journey from home to their workplace. No citizen starts a journey before its planning time. |
| E3 | shift start + 15 min | ≥ 95% of employed citizens are at their workplace (citizen locations). |
| E4 | 08:45 | Every enrolled student is at school. School occupancy ≤ capacity at every minute. |
| E5 | 06:30–09:30 | ≥ 1 citizen takes walk+bus+walk, and ≥ 1 walks a trip of similar length. |
| E6 | whole day | Every bus trip completes its route. Riders are empty at the last stop. Boarded ≤ capacity at every stop. |
| E7 | 11:30–14:00 | ≥ 60% of working citizens eat within the lunch window. |
| E8 | 16:00–20:00 | Every household whose supplies are below the shopping threshold at 16:00 completes a grocery purchase by 20:00, or has a recorded refusal and alternative. |
| E9 | whole day | Ledger conservation holds at every daily check. Every purchase has a matching posting. |
| E10 | Tue 01:00 | Every citizen is home. Every non-residential facility is closed and empty. |
| E11 | every minute | Conservation (CS-4): zero violations. No presence at a closed facility (staff closing up excepted). |
| E12 | whole day | Plausibility per citizen: sleeps 6–10 h; ≥ 2 meals; commute ≤ 60 min each way; location continuous across every hand-over; the household balance equals the sum of its postings. |
| E13 | — | D2 and D3 pass on this run. |

### 5.2 Further scenario tests

| Test | Purpose | Key assertions |
| --- | --- | --- |
| District walk day (PR 9) | E2E before the bus; from PR 11 it is the day of §5.1 | E1–E4, E7, E9–E12; from PR 11 also E5 and E6 |
| District week (nightly) | 7 days, including the weekend | E8 on every day; no work or school on Sat/Sun; wages paid weekly; balances within bands |
| Bus capacity | Bus capacity 8 | ≥ 1 `boardingDenied`; the affected citizens re-decide in the same instant |
| Shop closed | `setFacilityOpen{grocery A, false}` at 15:00 | Shoppers refused at A go to another shop or go home; nobody is inside A after 15:00 |
| Budget coupling | Halve starting savings and wages | Café visits fall by ≥ 30% against the baseline seed; grocery purchases do not fall |
| Facilities week, economy week (PR 4, PR 5) | Milestone checks | Hours per type on 7 days; weekly payroll; daily ledger balance |

---

## 6. Snapshot and restore tests

- **Per store:** a round trip of a populated store, and the schema version and column list in a
  golden schema manifest.
- **Whole simulation:** saves at random instants (P7), including during a bus boarding pass and
  during a same-time cascade (arrival → refusal → re-decision).
- **Restore refusals:**
  - a different pack hash;
  - a different world (tampered template);
  - a truncated or corrupted chunk (existing kernel fuzz).

---

## 7. Performance benchmarks

**Suite and method.** The `g1s` suite in `tools/bench` (PHASE_1_PLAN §5) uses the same method as
G0:

- Node 24 with `--expose-gc`, and GC before each sample;
- 3 warm-up runs and 10 samples;
- deterministic facts (state hash, event and decision counts) identical on every sample.

**Reported:**

- wall time per game day;
- events and decisions per second;
- decision p50/p95;
- heap;
- snapshot size and save/load time.

**Reference.** The owner runs the M1 Pro reference in PR 14.

**Open future validation question: a scaling checkpoint (D2).** Phase 1 measures only the
100-citizen district; 1k/10k replication, scenarios and gates moved to the world-generation phase.
Scalability awareness stays an explicit question: which smallest useful synthetic scaling
checkpoint to run beyond the district. It is decided once the first complete simulation exists
(after PR 11), without building a generator or a new benchmark framework now. It is not a Phase 1
gate.

---

## 8. Headless versus browser equivalence

- **State equivalence.** D9 (Node vs Chromium worker) compares every minute hash.
- **Host equivalence.** Paced `WorkerHost` vs headless `NodeHost` (D5).
- **Presentation isolation.** Frames, follow and renderer on/off or restart (D6).
- **Browser responsiveness.** At 600× on the district, achieved speed ≥ 95% of requested
  (mandatory). Main-thread long tasks are reported.
