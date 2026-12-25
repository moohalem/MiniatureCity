# Cityscape 3.0 Phase 1 planning: the living district

**Status:** The scope is decided: the owner accepted the scope reduction (D1–D12) on 2026-12-24.
Implementation proceeds PR by PR, each after its plan is reviewed. PR 0 to PR 14 are merged.
The evidence is in [PHASE_1_REPORT.md](../PHASE_1_REPORT.md), and the audit after the merge in
[PHASE_1_POST_MERGE_AUDIT.md](../PHASE_1_POST_MERGE_AUDIT.md).
**Baseline:** `v3-development` with Phase 0 and PR 0 merged.

| Deliverable | Document |
| --- | --- |
| A Architecture proposal | [PHASE_1_ARCHITECTURE.md](PHASE_1_ARCHITECTURE.md) |
| B Architecture decision records (ADR-030…037) | [PHASE_1_DECISIONS.md](PHASE_1_DECISIONS.md) |
| C Implementation plan (milestones M0–M9) and D PR breakdown (PR 0–14) | [PHASE_1_PLAN.md](PHASE_1_PLAN.md) |
| E Testing and validation strategy, with the end-to-end district scenario | [PHASE_1_VALIDATION.md](PHASE_1_VALIDATION.md) |
| F Risk register | [PHASE_1_RISKS.md](PHASE_1_RISKS.md) |
| G Completion definition and final recommendation | [PHASE_1_COMPLETION.md](PHASE_1_COMPLETION.md) |
| Current implementation status (updated by PR) | [PHASE_1_STATUS.md](PHASE_1_STATUS.md) |
| ADR review and scope reduction (decided 2026-12-24) | [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) |
| PR 1 implementation plan (approved) | [PR_1_PLAN.md](PR_1_PLAN.md) |
| PR 2 implementation plan (approved) | [PR_2_PLAN.md](PR_2_PLAN.md) |
| PR 3 implementation plan (approved) | [PR_3_PLAN.md](PR_3_PLAN.md) |
| PR 4 implementation plan (approved) | [PR_4_PLAN.md](PR_4_PLAN.md) |
| PR 5 implementation plan (approved) | [PR_5_PLAN.md](PR_5_PLAN.md) |
| PR 6 implementation plan (approved) | [PR_6_PLAN.md](PR_6_PLAN.md) |
| PR 7 implementation plan (approved) | [PR_7_PLAN.md](PR_7_PLAN.md) |
| PR 8 implementation plan (approved) | [PR_8_PLAN.md](PR_8_PLAN.md) |
| PR 9 implementation plan (approved) | [PR_9_PLAN.md](PR_9_PLAN.md) |
| PR 10 implementation plan (approved) | [PR_10_PLAN.md](PR_10_PLAN.md) |
| PR 11 implementation plan (approved) | [PR_11_PLAN.md](PR_11_PLAN.md) |
| PR 12 implementation plan (approved) | [PR_12_PLAN.md](PR_12_PLAN.md) |
| PR 13 implementation plan (approved) | [PR_13_PLAN.md](PR_13_PLAN.md) |
| PR 14 implementation plan (approved) | [PR_14_PLAN.md](PR_14_PLAN.md) |

## In one paragraph

Phase 1 builds a **living district**: about 100 autonomous citizens in one small authored district
with homes, a school, offices, shops, a café, pedestrian paths and one timetabled bus route.

- **Citizens** plan sleep and obligations, and decide meals, shopping and free time as they come
  up. They walk or take the bus through real mobility journeys.
- **Facilities** admit them with capacities and opening hours.
- **Money** moves through a double-entry economy core: wages in, purchases out.

Everything is deterministic, can be saved mid-journey, runs headless and in the browser worker,
and is visible on a 2D debug map with an inspector.

**Deliberately excluded:**

- procedural generation and 1k/10k scale;
- holidays;
- persistent uids;
- learned-policy seams;
- cars and micro simulation;
- bus delays and transfers;
- social commitments;
- events and weather;
- Three.js visuals.

## Things to know first

- **This re-sequences the roadmap** (ADR-030). World generation moves to Phase 2.
- **Ports and request scopes** (ADR-032, Accepted) are PR 1. Read ports and queries are read-only:
  they cannot call request ports, and the kernel write path refuses writes while they run.
- **14 implementation PRs** (PR 1–14), after the scope reduction. PR 0 is merged.
- **The biggest technical risk** is plausible emergent behaviour under determinism (R1), not raw
  performance.
