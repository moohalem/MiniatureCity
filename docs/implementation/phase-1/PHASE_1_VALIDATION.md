# Phase 1 testing and validation strategy (Deliverable E)

> **Scope review pending (2026-12-24).** [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) proposes
> reducing the Phase 1 scope, and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) has been revised to match. Where
> this document differs, the review's proposals apply once the owner decides (review §7). This
> document will be updated after those decisions; until then it describes the original proposal.

**Status:** Proposed. Extends the Phase 0 test architecture (Vitest projects `unit` and
`property`, fast-check, Playwright, `cityscape verify`, `tools/determinism-diff`,
`tools/chrome-determinism`, `tools/bench`) rather than adding new tools. No new test dependency is
needed.

---

## 1. Test levels

| Level | What it covers in Phase 1 | Where | Tier |
| --- | --- | --- | --- |
| Unit | Pure functions: needs math, agenda planner, response curves, utility scoring, A*, timetable expansion, dwell, posting rules, opening hours | `packages/<domain>/test/*.test.ts` | every PR |
| Property | Conservation, capacity, ordering, graph and routing optimality, planner well-formedness, ledger balance | `packages/<domain>/test/*.property.test.ts` | every PR (short), nightly at `FC_NUM_RUNS=100000` |
| Domain harness | One domain with fake ports (e.g. citizens with fake mobility/facilities; mobility with a scripted traveller domain) | `packages/<domain>/test/harness/` + testkit fixtures | every PR |
| Integration | Real domains composed through `createCityModules` with the audit `'always'` | `packages/testkit/test/` | every PR |
| Scenario | JSON scenarios run by `cityscape scenario` with assertions | `scenarios/*.json` | PR (short), nightly (long) |
| Determinism | Same process, two processes, save/load, paced vs headless, trace/frames on and off, Node vs Chromium | `cityscape verify`, `tools/chrome-determinism`, Playwright | PR (100 citizens), nightly (1k, 10k) |
| Snapshot | Round trips, golden schema manifest per store, restore refusals | per domain + `packages/testkit/test/save-load.test.ts` style | every PR |
| Performance | `g1s` suite | `tools/bench` | smoke per PR, full nightly, reference on the M1 Pro |
| Browser | Debug map smoke, inspector, renderer restart (RA-4) | `apps/web/e2e/` | every PR (smoke) |

Coverage thresholds stay at ≥ 90% lines per package (Phase 0 rule) for every new package.

---

## 2. Unit tests (examples per domain)

| Domain | Unit tests |
| --- | --- |
| world | CSR builders; R-tree queries vs brute force; capability grid buckets; validation messages for each rule; serialize/deserialize identity |
| worldgen | Template parsing errors with JSON paths; replicator placement and inter-replica links; same template + seed ⇒ same arrays |
| environment | Day kinds across week boundaries and holidays; `declareHoliday` applied at the right instant |
| facilities | Opening templates incl. overnight and closed days; admission results per role; staffed opening; refusal reasons |
| economy | Posting arithmetic in integer cents; payroll rounding; compaction totals; insufficient funds refusal |
| citizens | Fixed-point needs (rebasing, clamping, threshold time = exact ceil); planner steps; response curves; geometric mean veto; softmax sampling with dmath `exp`; HFSM transition table completeness |
| mobility | A* vs Dijkstra; `ceilSeconds`; leg state machine; manifest insert/pop; dwell formula; single-route transit scan |

---

## 3. Property tests

| Property | Generator | Checked |
| --- | --- | --- |
| P1 Conservation (CS-4) | random sequences of start/arrive/refuse/cancel requests over random facilities | `Σ citizens = Σ occupants + Σ travellers` after every step |
| P2 Capacity | random admission/leave sequences | occupancy ≤ capacity per role, never negative |
| P3 Ledger conservation (A7-1) | random postings incl. refusals and compaction | sum of all balances constant; per-account ledger totals equal postings |
| P4 Routing optimality | random node pairs on random valid worlds | A* cost = Dijkstra cost; path is connected; ties broken identically twice |
| P5 Planner well-formedness | random day templates, obligations, travel times | items ordered, non-overlapping, obligations kept unless infeasible (then marked), durations positive |
| P6 Wake-up discipline | random event sequences in the citizens harness | every citizen not travelling has exactly one pending wake-up; travelling citizens have none |
| P7 Bus riders | random boarding demand and capacities | riders conserved across stops; boarded ≤ capacity; manifest sorted; FIFO respected |
| P8 Snapshot | save at random instants of random runs | restore + continue = uninterrupted run (minute hashes) |
| P9 Order independence of keyed draws | permute citizen construction order in a harness | each citizen's decisions on day D unchanged |
| P10 World validity | random small templates | builder output passes `validateWorld` or the builder reports the template error |

---

## 4. Determinism tests

| Test | Workload | Tier | Pass condition |
| --- | --- | --- | --- |
| D1 Same process twice | district, 1 game day | PR | identical minute hashes |
| D2 Two processes | district, 1 game day | PR | identical minute hashes (`verify --determinism`) |
| D3 Save/load mid-run | district, saves at 08:17:23.456 (mid-commute, riders aboard) and at random instants | PR | minute hashes after load equal uninterrupted run |
| D4 Command-log replay | district with `setFacilityOpen` and `declareHoliday` commands | PR | replay equals live run |
| D5 Paced vs headless | district at 5×, 600× and headless (SD-1) | PR | identical hashes |
| D6 Side channels | tracing on/off, frames on/off, renderer restarted (RA-4) | PR | identical hashes |
| D7 Throttled worker (SD-4) | district, 25% slice budget | PR | lower achieved speed, identical hashes |
| D8 Travel-time cache | cache on/off | PR | identical hashes |
| D9 Node vs Chromium | district10 (1k), 1 game day in a worker | nightly (PR: district, 2 game hours) | identical minute hashes |
| D10 Long run | district10, 7 game days; district100 (10k), 1 game day | nightly | identical across 2 processes; save/load at day 3 12:00 |
| D11 Cross-CPU | x86-64 CI vs macOS arm64 CI (existing nightly matrix) | nightly | identical district world hash and day-1 final hash |
| D12 World golden | district, district10, district100 world hashes | PR | equal to committed goldens in Node and Chromium |
| D13 World integrity | every scenario and determinism run; static-world hand-off in the worker | PR | `hashWorld` at the end equals `worldHash`; after posting the world copy the worker's world still answers queries and routes, has no detached buffer, and minute hashes equal a run without the hand-off |

On mismatch, `tools/determinism-diff` bisects by game time and store column (already built in
Phase 0; PR 16 adds the district workload).

---

## 5. Simulation scenario tests

Scenario files are JSON (config, preset, seed, run-until, scripted commands, assertions). The
end-to-end scenario is the heart of Phase 1.

### 5.1 E2E: `district-day.json` — "a working weekday in the district"

Config: preset `district` (~100 citizens), seed 1 (also run with seeds 2 and 3), start Monday
00:00, minibus capacity 20, run to Tuesday 03:00. Assertions (all from queries and the event log,
never from internals):

| # | Time | Assertion |
| --- | --- | --- |
| E1 | Mon 05:00 | Every citizen is `AtFacility(home)` and in `sleep`. |
| E2 | 05:00–09:00 | ≥ 90% of employed citizens start a journey from home to their workplace; no citizen starts a journey before its planning time. |
| E3 | shift start + 15 min | ≥ 95% of employed citizens are admitted at their workplace (attendance records). |
| E4 | 08:45 | Every enrolled student is at school; school occupancy ≤ capacity at every minute. |
| E5 | 06:30–09:30 | ≥ 1 citizen chooses walk+bus+walk and ≥ 1 chooses walking for a trip of similar length (mode choice is real). |
| E6 | whole day | Every bus trip that started completes its pattern; every manifest is empty at pull-in; boarded ≤ capacity at every stop. |
| E7 | 11:30–14:00 | ≥ 60% of working citizens eat (café, canteen or packed lunch at work) within the lunch window. |
| E8 | 16:00–20:00 | Every household whose supplies are below the shopping threshold at 16:00 completes a `shop.grocery` purchase by 20:00 or has a recorded refusal and alternative. |
| E9 | whole day | Ledger conservation holds at every daily check; every purchase has a matching posting. |
| E10 | Tue 01:00 | Every citizen is home; every facility except residences is closed and empty. |
| E11 | every minute | Conservation (CS-4) zero violations; no presence at a closed facility (staff closing up excepted by role). |
| E12 | whole day | Plausibility checker (§6) passes for all citizens. |
| E13 | — | D2 and D3 pass on this scenario (two processes; save/load at 08:17:23.456). |

### 5.2 Further scenarios

| Scenario | Purpose | Key assertions |
| --- | --- | --- |
| `district-walk-day.json` (M7) | Same as E2E with the bus disabled | E1–E4, E7–E12 |
| `district-week.json` (nightly) | 7 days incl. weekend | No work/school on Sat/Sun; weekend shopping and café visits rise vs weekdays; wages paid Friday; balances stay within bands |
| `bus-capacity.json` | Minibus capacity 8 | ≥ 1 `deniedBoarding` disruption; affected citizens re-decide within the same instant; dwell-induced delay ≥ 1 min at peak |
| `shop-closed.json` | `setFacilityOpen{grocery A, false}` at 15:00 | Shoppers refused at A choose another shop or go home; nobody inside A after 15:00 |
| `late-staff.json` | Delay the cashier's bus (capacity 0 for one trip) | The shop opens late (staffed opening), first customers refused then admitted |
| `budget-coupling.json` | Halve starting savings and wages | Café visits fall by ≥ 30% vs baseline seed, grocery purchases do not fall (A7-4 analogue) |
| `holiday.json` | `declareHoliday` for Wednesday | No work/school on Wednesday; offices stay closed |
| `world-smoke.json`, `facilities-week.json`, `economy-week.json` | Milestone scaffolding | As in PHASE_1_PLAN M2–M4 |

---

## 6. Plausibility checker

Implemented as a pure function over the event log and query results (PR 11), used by scenarios
and by the inspector in debug builds. Per citizen per day: sleeps 6–10 h; ≥ 2 meals; obligations
attended or missed with a recorded cause; commute ≤ 60 min each way in the district; no presence
at a closed facility; location continuous across every hand-over (no teleport); ledger balance
equals the sum of its postings. Thresholds are data, not code.

---

## 7. Snapshot and restore tests

- Per store: round trip of a populated store; schema version and column list in a golden schema
  manifest (fails on unversioned column changes, as Phase 0's golden does for kernel chunks).
- Whole simulation: save at random instants (property P8), including the instants of a bus
  boarding pass, a same-time cascade (arrival → refusal → re-decision) and the daily compaction.
- Restore refusals: different pack hash, different world (tampered template), different preset or
  replicas, truncated or corrupted chunk (existing kernel fuzz covers the container).
- The travel-time cache and traces are not in snapshots; tests assert that a restored run with an
  empty cache produces identical results.

---

## 8. Performance benchmarks

`g1s` suite in `tools/bench` (PHASE_1_PLAN §5), same method as G0: Node 24 with `--expose-gc`, GC
before each sample, 3 warm-up + 10 samples, deterministic facts (state hashes, event counts,
decision counts) identical on every sample and machine. Timings exclude world building and
population synthesis, which are measured separately (`g1s-build-*`). Reported per run: wall time
per game day, events and decisions per second, decision cost p50/p95, peak and final heap, store
bytes per citizen, snapshot size raw and deflated, save and load time. The owner runs the M1 Pro
reference once at the end of PR 17; CI runners use relative gates against their own baselines
(per CPU model, PHASE_0_POST_MERGE_AUDIT §4.2).

---

## 9. Headless versus browser equivalence

- **State equivalence:** D9 (Node vs Chromium worker, district10, 1 game day nightly; district,
  2 game hours per PR) compares every minute hash. The existing Chrome determinism harness gains a
  district workload; world golden hashes are checked in Chromium too (D12).
- **Behavioural equivalence of hosts:** paced `WorkerHost` vs headless `NodeHost` (D5).
- **Presentation isolation:** frames and renderer on/off and restart (D6).
- **Browser responsiveness:** Playwright trace at 600× with district10 for 60 s of wall time:
  achieved speed ≥ 95% of requested; no main-thread long task > 50 ms; frame handling + map draw
  p95 ≤ 8 ms (informational in the container, decisive on the M1 Pro in the report).
