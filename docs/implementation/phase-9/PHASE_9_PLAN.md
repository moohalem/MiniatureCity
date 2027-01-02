# MiniatureCity 3.0 — Phase 9 Plan (Defect Correction & Release Readiness)

> [!IMPORTANT]
> **Planning only — no implementation has begun.**
> This document resumes Claude's Phase 9 planning checklist at **task 3** and covers tasks **3–6**. This is a **docs-only planning PR** for independent ChatGPT review — it modifies no code, tests, or simulation behavior, opens no implementation PRs, and relaxes no numerical targets. **Work stops here until the owner reviews (with independent ChatGPT review) and grants explicit approval to build.**

**Repository:** `moohalem/MiniatureCity` · **Base branch:** `v3-development` @ `9461117` (merge of PR #119) · **Date:** 2027-01-02 *(revised 2027-01-02: recorded owner decision deferring 15,000-person `old-town` benchmark failures; ready for independent ChatGPT review)*

---

## 1. Handover Verification & Repository Discrepancies

Independent inspection of GitHub PRs, commits, and files on `v3-development` confirms all Phase 8 PRs except one:

| PR | Title | Actual State | Merged / Head |
| --- | --- | --- | --- |
| #107 | Plan of Phase 8: the economy | `MERGED` | `2026-12-29` |
| #110 | Plan of Phase 8, revised: planned and actual arrival | `MERGED` | `2026-12-30` |
| #116 | Phase 8 step 1: the money goes round | `MERGED` | `2026-12-31` |
| #117 | Phase 8 step 2: tickets, and the money on the page | `MERGED` | `2026-12-31` |
| #118 | Phase 8 step 3: planned and actual arrival | `MERGED` | `2026-12-31` |
| #119 | Phase 8 step 4: the report, and repairs of the picture | `MERGED` | `2026-12-31` (`9461117`) |
| #120 | Phase 8 plan: four objectives for early validation | `MERGED` | `2026-12-31` |
| #121 | Phase 8: a nightly run that can be trusted, and benches with 15,000 people | `MERGED` | `2026-12-31` |
| **#122** | **Early validation: 90 days once a week, and contacts every night (T1, T2)** | **`OPEN` (unmerged)** | Head `0b46303` (all 3 CI checks green) |

### Discrepancies Found

1. **PR #122 is still open and unmerged.** Both the handover text and [PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L283) state `EARLY_VALIDATION.md` is "complete with #122", yet `v3-development` still carries the pre-T1/T2 version of [EARLY_VALIDATION.md](../phase-8/EARLY_VALIDATION.md#L5-L10) ("Waits until the repairs of step 4 are final"). Reviewing Claude cleared PR #122 conditional on PR #119 merging first (done) and the nightly speed job on `bb7fdc0` passing (plus one tiny doc correction: "11 to 17%", not "11 to 15%").
2. **`PHASE_8_REPORT.md` §13 row 1 omits secondary sample counts.** [PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L315) records only "4 pairs in 12 large cities, 17:00 to 17:30", omitting `old-town` seed 1 (**1 pair**, 17:00–17:10) and `garden-suburb` seed 7 (**4 pairs**, 17:00–17:08) reported in §6 (noted by reviewing Claude on PR #119).
3. **Minor parity gap in PR #122's `tools/contacts/last.json`.** Automated `tools/contacts` reports **120** vs **118** (six windows) and **34** vs **36** (fire engines) relative to `PHASE_8_REPORT.md` §6. Script differences (warm-up, bus stops, parked cars) are hypothesized in PR #122's `EARLY_VALIDATION.md` but not proven by trial.
4. **Phase 8 Safari comparison harness is not on `v3-development`.** [measure.ts](../../../apps/web/src/measure.ts#L223) is still labelled "Phase 7 step 10" and has a diagnostic bug on line 84 (`work: last.work` instead of the spike frame's own work + `moving` time). The side-by-side Phase 7 vs Phase 8 page used in §4.1 of the Phase 8 report is not committed to the repo.
5. **Phase 9 roadmap vs Phase 8 T4 on 15,000 people *(disposition decided 2027-01-02)*.** [DEVELOPMENT_ROADMAP.md](../../architecture/DEVELOPMENT_ROADMAP.md#L387) states A9-1 covers "15,000 people supported and A9-2 with 15,000 people over 90 days". In [2026-12-31-cd113ba.json](../../../bench-results/reference-m1pro/2026-12-31-cd113ba.json) and T4, `m15-city-old-town` exceeds three limits originally set for 10,000 people (wake-up 0.35 ms vs 0.04 ms, day planning 0.37 ms vs 0.05 ms, rain start 122 ms vs 50 ms), while the other two cities pass at 15,000 people and all three pass at 10,000 people. The **suspected** (not yet proven) cause is that `old-town` has more walking distances than fit into the 64 MiB cache in [`route.ts`](../../../packages/mobility/src/route.ts#L27). **Owner decision (2027-01-02, aligned with ChatGPT and Claude):** classified as **deferred investigation**, not an active Phase 9 task and not a 3.0 release blocker unless the owner explicitly makes 15,000-person cities a release requirement (see §4.1 and §7).

> **Note:** Economy (criteria 1–6, 9–10, 13), planned/actual arrival (criteria 15–18), all 36 weekly runs, and all 45 10k M1 Pro simulation limits were accepted by ChatGPT's formal audit and verified in `PHASE_8_REPORT.md` / benchmark JSON. None of those systems need redesign.

---

## 2. Phase 9 Objective, Scope, and Guiding Principle

**Objective:** Fix confirmed defects in MiniatureCity 3.0 so the existing simulation and 3D presentation are **correct, reliable, consistent, and release-ready** — without adding features or expanding architecture.

**Guiding principle:** *Don't over engineer it.* Every task below cites an existing problem and repository evidence proving it exists.

### Explicitly Out of Scope (Do Not Build in Phase 9)
- New gameplay features or simulation systems (stock, lorries, dynamic prices, labour market, consequences of lateness, terrain/rivers/bridges, traffic mitigation/rerouting, bus stations, car bump).
- Older broad roadmap items without defect evidence: UX polish (new speed presets, notifications, city report), governor redesign, route workers, 50k preset, and speculative performance experiments (SoA, SIMD, Rust, WebGPU).
- **Repairing or increasing route-cache capacity for the three 15,000-person `old-town` benchmark misses** — classified as deferred investigation, not an active Phase 9 task (owner decision, 2027-01-02; §4.1, §7).
- Relaxing any original numerical target, weakening tests, or pre-populating `tools/contacts/exceptions.json` with Phase 8 exceptions.

---

## 3. Individual Evaluation of All Eight Phase 8 Exceptions

All eight exceptions were accepted by the owner **for Phase 8 only** ([PHASE_8_REPORT.md §13](../PHASE_8_REPORT.md#L307-L325)). Original targets remain unchanged. Evidence separates **confirmed causes** from **hypotheses**.

---

### Exception 1 — Contacts on zebra crossings

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 3 ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L62)): **0 (none)** person–vehicle contacts on zebra crossings. |
| **2. Actual measured result** | Final code (`3a7242f`), 12 large cities (grid city & garden suburb, seeds 1–6), 17:00–17:30 at 5×: **4 pairs** (2 buses, 2 cars; 3 s total, 0.7–1.0 s each; down from 148 pairs before PR #119). Also: **1 pair** in `old-town` 1 (17:00–17:10, 1.3 s), **0** at 08:00–08:10 (seed 1 of 3 chars), **0** at 1× (`garden-suburb` 6, `grid-city` 5). Held-out cities (Reviewer, 17:00–17:08): **4 pairs** in `garden-suburb` 7 (down from 27). PR #122 `last.json`: **5 pairs** (2 bus, 3 car). |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L215-L229); PR #122 `tools/contacts/src/scenes.ts` (`street`, 83 ms step, `zebrasOf` & `pairsOf`) and `last.json`. |
| **4. Root cause** | **Confirmed (from code + report):** Symmetry/deadlock between nearly equal patience timeouts: pedestrians stop accumulating wait time at [`PATIENCE = 1900`](../../../packages/presentation/src/apart.ts#L18) ms and then resume walking into a standing/creeping vehicle ([`motion.ts`](../../../packages/presentation/src/motion.ts#L687)); vehicles on a crossing wait [`ON_THE_WAY = 2000`](../../../packages/presentation/src/motion.ts#L55) ms ([`motion.ts`](../../../packages/presentation/src/motion.ts#L1632)) and then creep forward at `SLOWLY` (`0.0012` m/ms; `2 * SLOWLY` for cars) ignoring yielding pedestrians ([`roomBefore`](../../../packages/presentation/src/motion.ts#L1789)). **To verify:** whether the 4+1+4 cases also include any vehicle entering a crossing behind slow-moving traffic (`isFull`, [`motion.ts`](../../../packages/presentation/src/motion.ts#L1620), only checks `!other.moves`). |
| **5. Repair in Phase 9?** | **Yes — Priority 1 (P0).** |
| **6. Technical reasoning** | This is the most visible pedestrian-safety defect in a city suitable for children 8+. The rate in held-out `garden-suburb` 7 (4 pairs in 8 minutes) shows users will encounter it. PR #119 already dropped the count by 97% (148 → 4); the remaining cases come from a narrow timeout-symmetry bug in `presentation`, not a systemic flaw. |
| **7. Proposed minimal correction** | Trace the exact 4+1+4 scenes with `pnpm contacts` first. Break the timeout symmetry **only when a vehicle physically occupies a zebra crossing**: prevent a pedestrian from walking *through* an occupying vehicle (pause/hold or route tightly around the bumper only if within pavement bounds) rather than raising global `PATIENCE` (which already broke Exception 6 in earlier trials). Check whether `isFull` ([`motion.ts`](../../../packages/presentation/src/motion.ts#L1620)) should also reject slow-moving vehicles blocking the exit. Pure `presentation` change — zero simulation change. |
| **8. Regression risks & tests** | Holding pedestrians longer risks exceeding **Exception 6** (3 m behind); holding vehicles longer risks exceeding **Exception 3** (120 m behind) or causing junction stalls. Test with `pnpm contacts` (including held-out `garden-suburb` 7), new unit tests in [`motion.test.ts`](../../../packages/presentation/test/motion.test.ts), car-to-car overlap (≤ 0.5%), and verify simulation hashes are unchanged. |
| **9. Safe to leave unresolved for 3.0?** | **No.** Zero contacts on zebra crossings is an explicit, high-visibility invariant; a small targeted fix should be executed before considering any waiver. |

---

### Exception 2 — Contacts near the camera

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 3 ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L62), [PHASE_7_FIRST_HALF_REPORT.md](../PHASE_7_FIRST_HALF_REPORT.md#L117)): at most **1 in 100 (1.0%)** of Phase 6's near-camera contacts remain (~**≤ 30** of 3,014 pairs across 3 cities, seed 1, 08:00–08:10 & 17:00–17:10 at 5×). |
| **2. Actual measured result** | **118 pairs (3.9%)** in [PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L233) (down from 195 / 6.5%); **120 pairs** in PR #122 `last.json`. Breakdown (`last.json`): `car, person moves in a car park` **23**, `car, person comes along in a car park` **17** (**40/120 = 33% in car parks!**), `car, person moves` **35**, `bus, person moves` **29**, `car, person comes along` **11**, `bus, person waits` **4**, `bus, person comes along` **1** (**29/120 = 24% companions!**). |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L233); PR #122 `tools/contacts/last.json` (`six windows`) and `scenes.ts` (`isWindow: true`). |
| **4. Root cause** | **Confirmed (car parks) / Hypothesis (companions & street pairs):** (a) **Car parks (40/120):** [`putInLot`](../../../packages/presentation/src/motion.ts#L1327-L1345) checks only `wouldHit` with `ON_THE_WAY = 2000` ms patience — it has **no `roomBefore` braking/lookahead** and resumes moving straight through people after 2 s. (b) **Companions (29/120, 12 outside car parks):** `walker.family` is checked in [`keepApart`](../../../packages/presentation/src/apart.ts#L179), yet companions receive the leader's `off` verbatim ([`motion.ts`](../../../packages/presentation/src/motion.ts#L974)) and shift via `towards` ([`motion.ts`](../../../packages/presentation/src/motion.ts#L710)), which can lag behind or swing a companion laterally into a passing vehicle — **hypothesis, needs trace verification**. (c) **Remaining street pairs:** patience expiry + narrow pavement/doorway clearances. |
| **5. Repair in Phase 9?** | **Yes — targeted fixes only (Priority 2 / P1); do NOT promise ≤ 1% beforehand.** |
| **6. Technical reasoning** | Car parks alone account for **33%** of all remaining pairs (40/120), and `putInLot` visibly lacks the basic `roomBefore` guard street cars already use. Combined with checking the 12 non-car-park companion pairs and any overlap with Exception 1, targeted minimal fixes address ~50%+ of the defect count without over-engineering street geometry. |
| **7. Proposed minimal correction** | 1. Inspect the 40 car-park and 12 non-car-park companion records from `pnpm contacts`. 2. Add `roomBefore` yielding (or gentle braking before contact) in [`putInLot`](../../../packages/presentation/src/motion.ts#L1327-L1345), verifying cars still clear within `TOO_LATE`. 3. Fix any confirmed companion-offset clipping bug in [`#placePeople`](../../../packages/presentation/src/motion.ts#L704-L712) / [`#keepApart`](../../../packages/presentation/src/motion.ts#L973-L976). 4. Re-measure; do **not** redesign lanes or build full crowd physics. |
| **8. Regression risks & tests** | Over-yielding in car parks can increase cars hitting `TOO_LATE = 10_000` and vanishing/jumping (`PHASE_7_FIRST_HALF_REPORT.md` §5). Test with `pnpm contacts`, car-park unit tests in `motion.test.ts`, and verify no regression in Exception 3 or car-park clearance counts. |
| **9. Safe to leave unresolved for 3.0?** | **Conditionally, after targeted fixes.** Leaving `putInLot` without braking (40 pairs) is avoidable. If after targeted fixes (plus Exception 1) a small residual > 1.0% remains solely from brief mid-block door crossings (< 1–2 s), it can be escalated to the owner as a bounded, documented 3.0 waiver rather than rewriting the city geometry. |

---

### Exception 3 — Vehicles far from their place because of people

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 3a ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L63)): **0 (none)** cars or buses more than **120 m** from their simulation place because of waiting for people. |
| **2. Actual measured result** | 9 runs at 17:00 (seeds 1, 3, 4 × 3 chars) + 3 concerts at 21:00 (seed 1): **7 vehicles** in `garden-suburb` 1, 3, 4 (4 buses, 3 cars, 5–30 s, up to **137 m**); **0** in `grid-city` and `old-town`. Concerts: **2 vehicles** (1 bus **126 m**, 1 car **219 m** for 35 s). Held-out (Reviewer): `garden-suburb` 7 (**4**, up to **193 m**), `garden-suburb` 8 (**2**, up to **156 m**), `grid-city` 7 (**1**, **215 m** for 5 s). PR #122 `last.json`: **9 vehicles** (5 buses, 4 cars). *(Separate from this goal: full-junction stalls > 120 m reach up to 681 m for 4 min — see §4.)* |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L234-L240); PR #122 `tools/contacts/scenes.ts` (`vehicle places`) and `last.json`. |
| **4. Root cause** | **Confirmed (from code):** (a) [`motion.ts`](../../../packages/presentation/src/motion.ts#L458) hides a vehicle past `FAR_BEHIND = 120` m **only at a state boundary** and exempts `comesOutOfPark(thing)`. (b) [`motion.ts`](../../../packages/presentation/src/motion.ts#L1633) triggers `isTired` only strictly above `120` m **and disables it when `isOver` or `isAtGate` is true** — and even once triggered, it only creeps at `SLOWLY = 0.0012` m/ms (~4.3 km/h), so the simulation keeps pulling ahead to 137–219 m. (c) Line 458 uses `drive.end` while line 1633 uses `wanted.get(car)!`, creating a slight threshold mismatch. |
| **5. Repair in Phase 9?** | **Diagnose first; repair only if caused by a localized bug (Priority 3 / P2). Do NOT force teleporting or plowing through crowds.** |
| **6. Technical reasoning** | This metric measures a hidden sim-to-picture offset, not a visual collision. Enforcing a hard 120 m hide/teleport would make visible buses pop out of existence, and accelerating past `FAR_BEHIND` would worsen Exceptions 1, 2, and 5. Only a genuine bug (e.g., `isAtGate` suppressing recovery indefinitely or `drive.end` vs `wanted` mismatch) justifies a code change. |
| **7. Proposed minimal correction** | Print the exact 9 cases (plus `garden-suburb` 7) from `tools/contacts` to check whether they are stuck at `isAtGate`, `comesOutOfPark`, or normal single-lane congestion after `isTired` kicks in. If `isAtGate`/`comesOutOfPark` causes an unintended lockout, fix that narrow guard; otherwise leave visual continuity intact and present the result to the owner. |
| **8. Regression risks & tests** | Aggressive catch-up increases pedestrian contacts (Exceptions 1, 2, 5) and triggers the bus crossing-speed bug ([`wheelsAt`](../../../packages/presentation/src/motion.ts#L1261-L1273)). Verify with `pnpm contacts "vehicle places"` and `pnpm contacts "street"`. |
| **9. Safe to leave unresolved for 3.0?** | **Yes (with explicit owner waiver if trace confirms normal lag).** Brief 126–219 m visual lag (5–35 s) affects zero simulation, economy, or arrival numbers and is visually preferable to teleporting or hitting pedestrians. The separate *non-people* 681 m / 4 min junction stall is noted in §4 for quick inspection. |

---

### Exception 4 — Contacts with fire engines

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 12 ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L74), [PHASE_7_REPORT.md §5C](../PHASE_7_REPORT.md#L119-L123)): **0 (none)** contacts between fire engines and cars, buses, or people (4 engines per city, seed 1). |
| **2. Actual measured result** | 4 engines per city, seed 1, 17:00, 13 min at 5×: `garden-suburb` **9 cars**; `grid-city` **19 cars, 2 buses, 4 people**; `old-town` **1 car, 1 bus** (**36 total** in [PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L235), down from 44). PR #122 `last.json`: **34 total** (`car, the engine drives`: **20**; `car, the engine stands`: **6**; `person, the engine drives`: **5**; `bus, the engine stands`: **3**). *(Phase 7 also noted 1/114 buildings where a parked engine clips 0.75 m into station stairs.)* |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L235); PR #122 `tools/contacts/scenes.ts` (`engines`), `watch.ts`, `last.json`. |
| **4. Root cause** | **Confirmed (two clear code bugs in `motion.ts`):** (a) **Feedback deadlock in [`roomForRescue`](../../../packages/presentation/src/motion.ts#L1677-L1678):** cars only pull aside when `engine.moves` is `true` — so the instant the engine pauses behind a car, `engine.moves` turns `false` and **cars stop making room**. (b) **Timeout override in [`placeRescue`](../../../packages/presentation/src/motion.ts#L1726):** once `isTired` triggers (5 s wait, or 2 s on crossing), `!isTired` turns `false` and the engine **stops checking `isBlocked` for cars** (causing `car, the engine drives: 20` and `person, the engine drives: 5`). (c) **To verify (hypothesis for 9 standing contacts):** whether `sideOf` ([`motion.ts`](../../../packages/presentation/src/motion.ts#L1681-L1695)) shifts the parked engine into the lane or cars on the opposite lane / already past `roomForBays` clip it. |
| **5. Repair in Phase 9?** | **Yes — Priority 1 (P0/P1).** |
| **6. Technical reasoning** | The `engine.moves` feedback deadlock in `roomForRescue` and the `!isTired` override driving through cars are unambiguous, self-contained defects in `motion.ts`, explaining up to 74% (25/34) of the measured fire-engine contacts. Fire alarms are a headline Phase 7 event. |
| **7. Proposed minimal correction** | 1. Change [`roomForRescue`](../../../packages/presentation/src/motion.ts#L1678) to trigger while an engine is actively driving along its route (not merely `engine.moves === true`), so stopped cars keep pulling aside when the engine is waiting behind them. 2. Keep `isBlocked` active for cars while they are still pulling aside (or extend/gate `isTired` cleanly), and inspect the 9 standing-engine contacts (`car/bus, the engine stands`) with `pnpm contacts "engines"` to fix any `roomForBays` / `sideOf` gap. Pure `presentation` change. |
| **8. Regression risks & tests** | Cars pulling aside further must not touch each other (≤ 0.5%, currently 0.04–0.29%) or clip into kerbs/buildings. Add a unit test in [`motion.test.ts`](../../../packages/presentation/test/motion.test.ts) where a stopped engine still makes cars yield, plus run `pnpm contacts "engines"` across all 3 cities. |
| **9. Safe to leave unresolved for 3.0?** | **No** while the confirmed `engine.moves` deadlock remains in the code. Re-evaluate only if tiny narrow-street edge cases remain after fixing those bugs. |

---

### Exception 5 — Contacts at the end of a concert

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 12 ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L74), [PHASE_7_REPORT.md §5D](../PHASE_7_REPORT.md#L125-L129)): **0 (none)** person–vehicle contacts in the 10 minutes after a concert ends (21:00–21:10, 1×, seed 1 of each city). |
| **2. Actual measured result** | Final code (`3a7242f`), 1× (17 ms step): `garden-suburb` **37**, `grid-city` **9**, `old-town` **1** (**47 total**, down from 60; **0 on zebra crossings**). PR #122 `last.json`: **47 total** (`car, person moves`: **35**; `bus, person moves`: **7**; `bus, person waits`: **5**). |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L236); PR #122 `tools/contacts/scenes.ts` (`concert: true`) and `last.json`. |
| **4. Root cause** | **Hypothesis (needs trace inspection):** **79% (37/47)** of contacts happen in a single city (`garden-suburb`), suggesting a localized pinch point (narrow park exit, nearby car park entrance, or overflowing bus stop kerb matching `bus, person waits: 5`). The 212–372 simultaneous egressors exceed `ASIDE_ROOM = 1.25` m and trigger the same `PATIENCE`/`ON_THE_WAY` timeouts seen in Exceptions 1–2. Zero occur on zebra crossings. |
| **5. Repair in Phase 9?** | **Yes — inspect the `garden-suburb` cluster first, then apply localized fix (Priority 2 / P1).** |
| **6. Technical reasoning** | 37 contacts in one park egress in `garden-suburb` vs 1 in `old-town` strongly points to a specific spatial bug or overlap with car-park / queue spacing rather than an unfixable global crowd problem. Investigating costs minutes using `pnpm contacts "concert"`. |
| **7. Proposed minimal correction** | Inspect coordinates/times of the 37 `garden-suburb` pairs via `pnpm contacts "concert"`. First re-measure after Exception 1 and Exception 2 fixes land (car-park and companion fixes may clear part of this automatically). Fix any confirmed single-location pinch point (e.g., bus-stop kerb clearance or park exit door offset — check overlap with the Phase 7 deferred door/wall item in §4). Do **not** build a crowd-routing system or alter concert demand. |
| **8. Regression risks & tests** | Tighter kerb spacing risks pushing crowd overlap above 1% (currently 0.53–0.73% at concert end, [PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L74)) or exceeding Exception 6. Re-run `pnpm contacts "concert"` and person-overlap checks. |
| **9. Safe to leave unresolved for 3.0?** | **No at 37 pairs in `garden-suburb` before inspecting the cluster.** After fixing any localized pinch point and inheriting Exceptions 1–2, reassess whether any minor residual warrants owner waiver. |

---

### Exception 6 — People far from their place

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 7 Criterion 3a ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L64)): people stay at most **1.5 m to the side** and **3.0 m behind** their simulation place. |
| **2. Actual measured result** | 3 cities, seed 1, 17:00–17:10 (100 ms steps, sampled every 500 ms): **9 people** exceed limits briefly — up to **1.9 m to the side** and **9.2 m behind** (Phase 7: up to 2.5 m / 8 m). PR #122 `last.json`: **9** (`to the side`: **6**, `behind`: **3**). Concert: up to 1.9 m side, 3.2 m behind. |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §6](../PHASE_8_REPORT.md#L237); PR #122 `tools/contacts/scenes.ts` (`people places`), `watch.ts:138–152`, and `last.json`. |
| **4. Root cause** | **Confirmed mechanism (specific 9.2 m trace still to verify):** Under normal clamping ([`apart.ts`](../../../packages/presentation/src/apart.ts#L12-L19), [`apart.ts`](../../../packages/presentation/src/apart.ts#L212)), `behind` is mathematically capped at **3.0 m** (`BEHIND - late * WALKS` + `late * WALKS = 3.0 m`) and `aside` at **1.25 m** (**1.4 m** in crossing queues, [`motion.ts`](../../../packages/presentation/src/motion.ts#L841)). Exceeding them to **1.9 m / 9.2 m** happens when `comesFrom` ([`motion.ts`](../../../packages/presentation/src/motion.ts#L87), [`motion.ts`](../../../packages/presentation/src/motion.ts#L924-L926)) keeps the previous visual position up to **`NO_JUMP = 10` m** (matching 9.2 m!) or a corner turn rotates `heading`, and [`apart.ts`](../../../packages/presentation/src/apart.ts#L216) smoothly walks back at `STEP = 1 m/s` instead of snapping. |
| **5. Repair in Phase 9?** | **No (verify the 3 `behind` traces once; leave smooth catch-up intact unless a bug is found) — Priority 4 (verify-only).** |
| **6. Technical reasoning** | 9 momentary instances out of tens of thousands of trips exist precisely to *prevent* visible teleporting at state transitions and corners. Hard-clamping to 1.5 m / 3.0 m would introduce jarring snapping and likely worsen direction changes (criterion 2) or vehicle contacts. |
| **7. Proposed minimal correction** | Inspect the 3 `behind` and 6 `to the side` entries with `pnpm contacts "people places"` to confirm they are transient `comesFrom`/corner smoothing (not a stuck person). Only fix if a `comesFrom` hand-off is genuinely wrong (e.g., jumping across a street/building). Otherwise request an explicit 3.0 waiver from the owner. |
| **8. Regression risks & tests** | Any tightening of `NO_JUMP` or `STEP` risks visible snapping, >2 direction changes/s (criterion 2), and regressions in Exception 1. Re-run `pnpm contacts "people places"` after Exception 1/2/5 changes to confirm no growth. |
| **9. Safe to leave unresolved for 3.0?** | **Yes** (once trace confirms transient smoothing, not a stuck agent). Zero simulation impact and visually superior to snapping. |

---

### Exception 7 — Safari: old town, 1,000 people, rainy night

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 8 plan §7 / criterion 12 ([PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L71)): 95th percentile frame gap **≤ 20 ms**, page work **≤ 8 ms**, **no single frame > 100 ms** (after first 5 s), sharpness **≥ 1.25**, and **≤ 1 ms slower than Phase 7**. |
| **2. Actual measured result** | Final run (`3a7242f`, 2026-12-31 14:16 UTC, 48 min, M1 Pro Safari): p95 **21 ms** (median of 5 paired flights; single flights 20–21 ms) — **Phase 7 is also 21 ms** (0 ms regression). **One single frame at 144 ms** in Phase 8 (none in Phase 7). Container CPU reference (4 flights each, no real GPU display): longest work **34 ms** (Phase 8) vs **31 ms** (Phase 7). |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §4.1](../PHASE_8_REPORT.md#L71-L94), §13 row 7. Note: the comparison harness is not in `v3-development`. |
| **4. Root cause** | **Unconfirmed (hypothesis only).** (a) **21 ms p95:** *Not* a Phase 8 regression (Phase 7 is also 21 ms). At 1,000 people + rain + night + mirror + lamps, [`Sharpness`](../../../packages/presentation/src/sharpness.ts#L4-L6) hits its 1.25 floor and cannot drop further. (b) **144 ms spike:** **Recurring cross-phase anomaly** — Phase 7 had an unexplained 155 ms spike ([PHASE_7_REPORT.md](../PHASE_7_REPORT.md#L157-L158)) and Phase 7.5 had 129 ms and 112 ms spikes ([PHASE_7_5_REPORT.md](../PHASE_7_5_REPORT.md#L94)). Unattributable today because [`measure.ts`](../../../apps/web/src/measure.ts#L84) records `last.work` instead of the spike frame's own `work + moving`, and logs no `sharpness` change, render-target resize ([`lens.ts`](../../../packages/presentation/src/lens.ts#L39-L46), [`view.ts`](../../../packages/presentation/src/view.ts#L483)), GC, or visibility events. |
| **5. Repair in Phase 9?** | **Instrument and re-measure first; optimize ONLY if a concrete cause is proven (Priority 2 / P1).** |
| **6. Technical reasoning** | Optimizing blindly without knowing whether the 144 ms stall is CPU, GPU, render-target reallocation (`sharpness` step-down), GC, or macOS scheduling violates "don't over engineer it". Fixing the diagnostic bug in `measure.ts` is ~20 lines with zero production risk. |
| **7. Proposed minimal correction** | 1. Fix [`measure.ts`](../../../apps/web/src/measure.ts#L84) to log the **actual spike frame's** `p.work`, `moving`, `sharpness` (before/after), `calls`, `triangles`, and whether `#shadow`/`#lamps`/`#mirror` ran or resized; commit the clean run protocol (including full-duration `caffeinate`). 2. Run repeatable M1 Pro Safari captures of both failing scenes (and full 27-scene final check). 3. If a concrete bug/resize/shader stall is proven, apply the smallest targeted fix. Keep 20 ms / 100 ms / 1.25 limits unchanged. |
| **8. Regression risks & tests** | Diagnostic logging has zero render/simulation risk. Any subsequent render optimization must preserve visual parity and pass all 27 M1 Pro Safari scenes + Playwright tests. |
| **9. Safe to leave unresolved for 3.0?** | **No while unattributed.** Once instrumented: if the 144 ms spike turns out to be external OS jitter and page work stays well under budget, the owner can decide deliberately on the 21 ms p95 (already shared with Phase 7) vs a minor visual trim (e.g., mirror distance/quality only with owner sign-off). |

---

### Exception 8 — Safari: whole grid city, rainy night

| Field | Evaluation |
| --- | --- |
| **1. Original acceptance criterion** | Phase 8 plan §7 / criterion 12 ([PHASE_8_REPORT.md](../PHASE_8_REPORT.md#L71)): p95 **≤ 20 ms**, page work **≤ 8 ms**, **no single frame > 100 ms** (after first 5 s), sharpness **≥ 1.25**, **≤ 1 ms slower than Phase 7**. |
| **2. Actual measured result** | Final run (`3a7242f`, 2026-12-31 14:16 UTC, 48 min, M1 Pro Safari): p95 **18 ms** (both Phase 7 and Phase 8, median of 5 paired flights — meets 20 ms and regression limits). **Two single frames over 100 ms:** **1,196 ms** and **106 ms** in Phase 8 (none in Phase 7). |
| **3. Evidence & reproducible conditions** | [PHASE_8_REPORT.md §4.1](../PHASE_8_REPORT.md#L71-L94), §13 row 8. |
| **4. Root cause** | **Unconfirmed (strong external-environment hypothesis).** The owner's `caffeinate` command was set for **40 min** during a **48-min** run. Right between the 1,196 ms flight and the next flight, the baseline fixed overhead sum dropped from **6 ms to 3 ms** in *both* Phase 7 and Phase 8, pointing strongly to macOS power/background scheduling. However, missing per-frame instrumentation means code cannot be ruled out yet, and the 106 ms spike sits in the same 106–155 ms band seen in Phases 7, 7.5, and 8. |
| **5. Repair in Phase 9?** | **No speculative code change; diagnose & re-measure together with Exception 7 (Priority 2 / P1).** |
| **6. Technical reasoning** | Steady-state performance is healthy (18 ms p95, matching Phase 7). Changing simulation or rendering code to chase an unattributed 1.2 s spike during an expiring `caffeinate` window would be guesswork. |
| **7. Proposed minimal correction** | Shared with Exception 7: fix [`measure.ts`](../../../apps/web/src/measure.ts#L84) diagnostics, run with `caffeinate -d -i -m` covering the entire run duration (plus AC power, clean window), and inspect whether either spike reproduces with high `work`/`moving`/resize attribution. Fix code only if a concrete cause reproduces. |
| **8. Regression risks & tests** | Zero risk for diagnostic instrumentation; validate on M1 Pro Safari across all 27 scenes on final Phase 9 code. |
| **9. Safe to leave unresolved for 3.0?** | **No while unattributed** (a 1.2 s freeze cannot be waved blindly). **Yes** if clean instrumented M1 Pro Safari reruns eliminate the 1,196 ms stall and prove app frame work stays well under 100 ms. |

---

## 4. Additional Verified Defects & Deferred Items (Non-Exception)

Each entry strictly answers: *What existing problem does this fix, and what evidence proves it exists?*

| Item | Existing Problem & Repository Evidence | Phase 9 Recommendation |
| --- | --- | --- |
| **PR #122 unmerged + report sync** | PR #122 (T1 90-day soak + T2 nightly `pnpm contacts`) is still `OPEN` despite `PHASE_8_REPORT.md:283` referencing it as complete. `PHASE_8_REPORT.md` §13 row 1 omits `old-town` 1 (1 pair) and `garden-suburb` 7 (4 pairs). `last.json` differs by 2 pairs from §6 (`120`/`118`, `34`/`36`). | **First action (P0, housekeeping)** once owner approves: merge PR #122 (after its 1-line "11 to 17%" edit), add the §13 row 1 note, and keep `exceptions.json` empty. Gives Phase 9 its automated contact gate. |
| **Old-town 15,000-person benchmark misses** *(non-blocking, deferred)* | `m15-city-old-town` exceeds three 10k-level limits on M1 Pro (wake-up 0.35 ms, planning 0.37 ms, rain start 122 ms). Suspected cause (`route.ts` 64 MiB cache) is **not yet proven**. See full evidence & rules in **§4.1**. | **Deferred investigation — NOT an active Phase 9 task** (owner decision, 2027-01-02; §7). Do not repair or raise cache capacity now. |
| **Bus crossing catch-up overspeed** | [`PHASE_8_REPORT.md`](../PHASE_8_REPORT.md#L241): a bus catching up over a crossing can move 1.17 m in 50 ms (~23 m/s vs `HURRY` = 14 m/s) because [`wheelsAt`](../../../packages/presentation/src/motion.ts#L1261-L1273) and [`placeCars`](../../../packages/presentation/src/motion.ts#L1592-L1596) compute crossing arc length differently. | **P2 — tiny fix** if touched alongside `motion.ts` repairs (reuse the same arc-length calculation). |
| **Parked cars keep lights on** | Explicitly deferred to Phase 9 by owner decision of 2026-12-29 ([`PHASE_7_REPORT.md`](../PHASE_7_REPORT.md#L222)). Both moving and parked cars render via [`LOOK.shining`](../../../packages/presentation/src/shaders.ts#L272); [`life.ts`](../../../packages/presentation/src/life.ts#L194) leaves the `pace` attribute unused (`0`) for cars. | **P2 — tiny self-contained fix.** Pass a parked/lit flag through the existing unused `pace` attribute to `shaders.ts` (zero new buffers/draw calls). Confirm owner still wants it in 3.0 (§6). |
| **People go through walls instead of doors** | Explicitly deferred to Phase 9 by owner decision of 2026-12-29 ([`PHASE_7_REPORT.md`](../PHASE_7_REPORT.md#L223), [`PHASE_8_REPORT.md`](../PHASE_8_REPORT.md#L242)). First-half report recorded 0.15–2.5% of people visually intersecting house walls at doors. | **P2 — inspect before editing.** Check overlap with Exception 2/5 door crossings; scope strictly to minimal doorway waypoint alignment in `presentation` (do not regenerate buildings or alter simulation). |
| **Vehicles > 120 m in full junctions (non-people)** | [`PHASE_8_REPORT.md`](../PHASE_8_REPORT.md#L240): in 4 of 9 runs at 17:00, 1–2 vehicles sit in a full junction up to **4 min / 681 m** behind their sim place (598 m / 255 s in `garden-suburb` 8). Outside Exception 3's wording, yet more visibly jarring than 126–137 m people lag. | **P3 — inspect only.** While diagnosing Exception 3, check if a simple deadlock bug exists in `isFull` / `doCross` ([`motion.ts`](../../../packages/presentation/src/motion.ts#L1618-L1621)). Do *not* build traffic mitigation. |
| **50,000-person day +16% slowdown** | [`PHASE_8_REPORT.md`](../PHASE_8_REPORT.md#L163): 715 s vs 617 s in Phase 7 (single run, cause unknown). | **Not in Phase 9.** Informational post-3.0 target (`PERFORMANCE_STRATEGY.md` §10.2). |
| **Payday old-town 5 → 10 ms** | [`PHASE_8_REPORT.md`](../PHASE_8_REPORT.md#L148): still half of the 20 ms limit. | **Not in Phase 9.** No limit missed; record during final M1 Pro run. |

### 4.1 Deferred Investigation: 15,000-person `old-town` benchmark *(Owner decision, 2027-01-02)*

**Status:** Deferred investigation — **not** an active Phase 9 implementation task and **not** a MiniatureCity 3.0 release blocker unless the owner explicitly makes 15,000-person cities a release requirement. Aligned with Claude's assessment of PR #122 and ChatGPT's review.

**Benchmark evidence (M1 Pro, [`2026-12-31-cd113ba.json`](../../../bench-results/reference-m1pro/2026-12-31-cd113ba.json) / T4):**

At 15,000 people, `old-town` exceeds three limits originally established for 10,000 people:

| Measurement | Limit (10k baseline) | Measured (`old-town`, 15k) |
| --- | --- | --- |
| Somebody wakes up (95%) | 0.04 ms | **0.35 ms** |
| Planning a day (95%) | 0.05 ms | **0.37 ms** |
| Rain starts | 50 ms | **122 ms** |

*(Note: `PHASE_8_REPORT.md` §10 records unrounded wake-up/planning values of 0.353 ms and 0.365 ms; the table above preserves the owner-recorded rounded figures from PR #122 / `EARLY_VALIDATION.md` T4.)*

- The other two cities (`grid-city` and `garden-suburb`) **pass** these measurements at 15,000 people.
- All three cities **pass** all applicable limits at 10,000 people.
- Other 15,000-person `old-town` measurements **pass**:
  - **City creation:** **1.2 s** against a **10 s** limit.
  - **Slowest hour:** **2.7 s** against a **6 s** limit.
- **Suspected cause (not yet proven):** `old-town` has more walking distances than fit into the memory allocated to the walking-distance cache ([`MEMORY = 64 * 1024 * 1024` in `route.ts`](../../../packages/mobility/src/route.ts#L27)). This hypothesis has **not** yet been profiled or proven.

**Owner's decision rules:**
1. Do not implement a repair now.
2. Preserve the benchmark results and existing limits. Do not silently relax the targets.
3. Do not increase the route-cache capacity simply to make the benchmark pass.
4. If 15,000-person cities become part of the 3.0 release scope, investigate and profile the walking-distance cache before proposing a repair.
5. Any future repair must demonstrate that it addresses the measured bottleneck without regressing the other cities or the 10,000-person baseline.
6. These failures are **not** a MiniatureCity 3.0 release blocker unless the owner explicitly makes 15,000-person cities a release requirement.

---

## 5. Prioritised Phase 9 Repair Plan

### Dependencies

```mermaid
flowchart TD
  A["Step 0: Merge PR #122 + fix Phase 8 doc notes (housekeeping)"] --> B["Step 1: Trace remaining contact clusters with pnpm contacts"]
  A --> C["Step 4: Fix measure.ts diagnostics + clean Safari run"]
  B --> D["Step 2: Fix zebra crossings (Exc 1) & fire engines (Exc 4)"]
  D --> E["Step 3: Fix car-park yielding / companions (Exc 2) & concert cluster (Exc 5)"]
  E --> F["Step 3b: Verify Exc 3 & 6 + optional small P2 fixes (doors, parked lights, crossing speed)"]
  F --> H["Step 6: Combined 7/7.5/8 test + full A9-1..A9-4 & M1 Pro Safari validation"]
  C --> H
  H --> I["Phase 9 Report, ChatGPT Audit, Owner 3.0 Release Decision"]
```

*(Note: Step 5 — 15k `old-town` route-cache repair — is **deferred / removed from the active Phase 9 path** per owner decision of 2027-01-02; see §4.1 and §7.)*

### Ordered Workstreams

| Step | Scope | Minimal Approach | Acceptance Criteria | Required Tests / Evidence |
| --- | --- | --- | --- | --- |
| **0. Baseline & gate** | PR #122 + Phase 8 §13 row 1 | Merge PR #122 (after its 1-line edit); add `old-town` 1 & `garden-suburb` 7 to `PHASE_8_REPORT.md` §13 row 1; keep `exceptions.json` empty. | `v3-development` runs nightly `pnpm contacts` & weekly 90-day soak. | All 3 PR #122 checks green; `tools/contacts` parity note documented. |
| **1. Contact trace capture** | Exceptions 1–6 (+ non-people junction stalls) | Run `pnpm contacts` locally on current head and export exact scene/time/coordinate clusters for Exc 1 (4+1+4), Exc 2 car parks (40) & companions (12), Exc 3 (9), Exc 4 standing (9), Exc 5 `garden-suburb` (37), Exc 6 `behind` (3). | Every hypothesized cause confirmed or refuted before editing `motion.ts`. | Written cluster summary attached to PR before/with edits. |
| **2. P0 street-safety repairs** | Exc 1 (zebra crossings) & Exc 4 (fire engines) | Break `PATIENCE`/`ON_THE_WAY` symmetry on zebra crossings; fix `isFull` if slow-moving blockers confirmed; fix `roomForRescue` (`engine.moves` deadlock) and `placeRescue` `isBlocked` / `roomForBays` gap. | **Zebra crossings: 0** (including held-out `garden-suburb` 7 & `old-town` 1). **Fire engines: 0** (or documented irreducible narrow-street edge case for owner). No regression in Exc 3/6 or car-car overlap (≤ 0.5%). | Unit tests in `motion.test.ts`; full `pnpm contacts`; unchanged sim hashes. |
| **3. P1 crowd & P2 visual repairs** | Exc 2 (car parks/companions), Exc 5 (concert), Exc 3/6 checks, + approved P2 items (`lights`, `doors`, `wheelsAt`) | Add `roomBefore` check in `putInLot`; fix confirmed companion-offset clipping; fix confirmed `garden-suburb` concert pinch point; fix `wheelsAt` speed mismatch; pass parked flag via unused `pace` attr to `shaders.ts` for parked lights; minimal door-waypoint fix if confirmed safe. | Significant, measured drop in Exc 2 (target ≤ 1% / ~30 pairs; report actual honestly) and Exc 5 (target 0). Exc 3 & 6 not worsened (and any bug fixed). Parked cars have lights off; no new wall clips. | `pnpm contacts`; `motion.test.ts`; visual check day/night; car-park `TOO_LATE` count check; unchanged sim hashes. |
| **4. Safari diagnostics & measurement** | Exc 7 & Exc 8 | Fix [`measure.ts`](../../../apps/web/src/measure.ts#L84) (record spike frame's own `work`, `moving`, `sharpness` transitions, render-target resizes, and shadow/lamp/mirror runs). Run clean M1 Pro Safari protocol with full-duration `caffeinate -d -i -m`, AC power, foreground window. | Reproducible attribution for any > 100 ms frame. Fix code **only** if a concrete app cause reproduces. Target: all 27 scenes meet p95 ≤ 20 ms, page ≤ 8 ms, max ≤ 100 ms, sharpness ≥ 1.25. | Raw Safari report saved in repo; if 21 ms or OS jitter persists, escalate with evidence — do not silently waive. |
| **5. 15k `old-town` benchmark *(DEFERRED — not scheduled)*** | 15k `old-town` walking-distance cache (§4.1) | **No implementation in Phase 9.** Do not raise cache capacity. Only profile/investigate if 15,000-person cities are explicitly added to 3.0 release scope. | Original limits and results preserved unchanged (§4.1). | Deferred per owner decision of 2027-01-02 (§7). |
| **6. Final 3.0 release validation** | A9-1 to A9-4 + combined 7/7.5/8 test | Execute full release gate on **final Phase 9 code** (see §5.1). | All release-readiness criteria met, or any remaining miss explicitly decided by owner. | Committed benchmark JSON, Safari log, CI links, Phase 9 report. |

### 5.1 Final 3.0 Release-Readiness Criteria (Unchanged Original Targets)

- **Combined integration test** ([REVIEW_PROCESS.md §3](../REVIEW_PROCESS.md#L52)): buses, broken buses, crossings, and bus stops together on final code (note: lorries deferred post-3.0).
- **A9-1 ([PERFORMANCE_STRATEGY.md §10.2](../../architecture/PERFORMANCE_STRATEGY.md#L278-L289)):** All 3.0 launch targets met on **M1 Pro, 16 GB, Safari** (10k primary; 60 fps p95 / ≤ 20 ms, page ≤ 8 ms, no frame > 100 ms, sharpness ≥ 1.25, headless day ≤ 30 s, memory ≤ 250 MB, save ≤ 1 s, load ≤ 2 s, payday ≤ 20 ms). *Note on 15k:* Original 10k limits remain preserved alongside the `m15-city-old-town` results, **not** treated as a 3.0 release blocker unless the owner explicitly makes 15,000-person cities a release requirement (§4.1, §7). Note the resulting reconciliation item against the older wording in [DEVELOPMENT_ROADMAP.md](../../architecture/DEVELOPMENT_ROADMAP.md#L387).
- **A9-2 (Scenario 7, [ARCHITECTURE_VALIDATION.md](../../architecture/ARCHITECTURE_VALIDATION.md#L186-L224)):** **15,000 citizens, 90 canonical days** — zero invariant violations, day-45 save/load yields identical day-90 hash, repeat run identical, memory growth ≤ 5% per 30 days after day 7, school attendance ≥ 97%, companies solvent ≥ 95%, on-time ≥ 85%, constant throughput. *(Scope check: confirm with owner how 15k A9-2 interacts with the 2027-01-02 decision if `old-town` 15k is run.)*
- **A9-3:** All executable validation scenarios pass in CI (scenarios 3–6 in ADR-043 form; scenario 4 omitted because car bump was not built).
- **A9-4 (SD-1..SD-7, [SIMULATION_DESIGN.md](../../architecture/SIMULATION_DESIGN.md#L527-L533)):** Determinism across 1×/5×/headless, Node & Chromium parity, save/load mid-run parity, throttled worker parity, idle-agent cost, DES micro-bench, and snapshot limits.
- **All Phase 3–8 criteria:** All 36 weekly runs pass, all unit/property/browser tests pass, offline operation (no new network requests/dependencies), child-suitable (8+, no NSFW, citizens cannot die, injuries always end in recovery).
- **Explicit owner disposition** on any contact/Safari criterion that still misses after Steps 2–4.

---

## 6. Internal Consistency Review & Open Decisions

### Internal Consistency Audit (Task 5)
- [x] **Every proposed task has repository evidence** proving an existing problem (file/line, PR, report, or benchmark JSON cited).
- [x] **No new feature or unapproved scope slipped in** (no stock, lorries, consequences of lateness, governor redesign, route workers, 50k preset, UX polish, SoA/SIMD/Rust/WebGPU).
- [x] **Acceptance criteria are measurable** and preserve **all** original numerical targets unchanged.
- [x] **Confirmed causes are separated from hypotheses** across all eight exceptions **and** the 15,000-person `old-town` benchmark (cache cause explicitly labelled *suspected / not yet proven*).
- [x] **PR #122 discrepancy caught** via direct GitHub verification rather than trusting the handover text.
- [x] **No code, test, or simulation files modified** (this PR is strictly docs-only for independent review).

### Open Questions for Independent ChatGPT Review & Owner Decisions

Before approving active Steps 0–4 and 6 to begin, the owner should confirm:

1. **PR #122:** May PR #122 be merged as Step 0 (once its "11 to 17%" text fix is applied), keeping `tools/contacts/exceptions.json` empty?
2. **~~15,000-person `old-town` limits (A9-1 vs T4)~~ — RESOLVED (2027-01-02):** Classified as **deferred investigation**, not an active Phase 9 task and not a 3.0 release blocker unless the owner explicitly makes 15,000-person cities a release requirement. Existing limits and results are preserved; do not repair or raise cache capacity now. See **§4.1** and **§7**. *(Open reconciliation item: confirm whether `DEVELOPMENT_ROADMAP.md` line 387 and A9-2's 15k wording should be updated in a future docs PR after ChatGPT review.)*
3. **Phase 7 deferred visual items:** Confirm whether **parked cars turning off lights** and **people using doors instead of walls** (both explicitly assigned to Phase 9 on 2026-12-29) stay in Phase 9 as Step 3b.
4. **Exception 3 & non-people junction stalls:** Confirm we should **not** force teleporting/speeding through pedestrians solely to hit 120 m, and should inspect the 681 m junction stalls without building traffic mitigation.
5. **Safari 21 ms floor (Exception 7):** If instrumented clean runs show zero > 100 ms stalls and confirm `old-town, 1,000 people, rainy night` still sits at 21 ms (identical to Phase 7) at sharpness 1.25, should Phase 9 leave rendering untouched and evaluate a minor visual trade-off vs waiver at that time?
6. **Scenario 7 (15k × 90 days) & SD-5/SD-7 (50k benchmarks):** Confirm whether `SD-5` and `SD-7` (which reference 50k in `SIMULATION_DESIGN.md`) are measured at 15k for 3.0 or remain informational at 50k, since 50k is a post-3.0 target in `PERFORMANCE_STRATEGY.md` §10.2.

---

## 7. Decision & Evidence Record

| Date | Topic | Classification | Basis & Aligned Reviewers | Summary of Decision | Sections Updated |
| --- | --- | --- | --- | --- | --- |
| 2026-12-31 | Eight Phase 8 exceptions (6 contact, 2 Safari) | Phase 8 only | Owner after ChatGPT formal audit (`PHASE_8_REPORT.md` §13) | Accepted for Phase 8 only; targets unchanged; individually evaluated in Phase 9 (§3). | §3 |
| **2027-01-02** | **15,000-person `old-town` benchmark misses** (`0.35 ms` / `0.04 ms`, `0.37 ms` / `0.05 ms`, `122 ms` / `50 ms`; creation `1.2 s` / `10 s` & slowest hour `2.7 s` / `6 s` pass) | **Deferred investigation** *(not active Phase 9 task; not a 3.0 release blocker)* | Owner decision, aligned with Claude's PR #122 assessment and ChatGPT review | Do not implement a repair or increase route-cache capacity now. Preserve benchmark results and limits unchanged. Suspected walking-distance cache cause is **not yet proven**. Only profile/investigate if 15k cities enter 3.0 release scope; any future fix must avoid regressing other cities or the 10k baseline. Does **not** authorise Phase 9 implementation. | Header, §1 #5, §2, §4, §4.1, §5 (graph & Step 5), §5.1, §6, §7 |

---

> [!CAUTION]
> **Hard stop.** No implementation work has started and none will start until independent ChatGPT review of this revised plan is complete and the owner gives explicit approval to build Phase 9.
