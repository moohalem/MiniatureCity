# Cityscape 3.0 Phase 1 planning: the living district

**Status:** Proposed, for review. Planning only: no source code, no implementation, no Phase 0
architecture or report changes. Implementation starts after the owner approves these documents
and ADR-030…037.
**Baseline:** `v3-development` at `e5be25c` (Phase 0 and its post-merge audit merged).

| Deliverable | Document |
| --- | --- |
| A Architecture proposal | [PHASE_1_ARCHITECTURE.md](PHASE_1_ARCHITECTURE.md) |
| B Architecture decision records (ADR-030…037) | [PHASE_1_DECISIONS.md](PHASE_1_DECISIONS.md) |
| C Implementation plan (milestones M0–M10) and D PR breakdown (PR 0–17) | [PHASE_1_PLAN.md](PHASE_1_PLAN.md) |
| E Testing and validation strategy, with the end-to-end district scenario | [PHASE_1_VALIDATION.md](PHASE_1_VALIDATION.md) |
| F Risk register | [PHASE_1_RISKS.md](PHASE_1_RISKS.md) |
| G Completion definition and final recommendation | [PHASE_1_COMPLETION.md](PHASE_1_COMPLETION.md) |
| Current implementation status (updated by PR) | [PHASE_1_STATUS.md](PHASE_1_STATUS.md) |
| ADR review and scope reduction (2026-12-24, proposed) | [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) |

## In one paragraph

Phase 1 should build a **living district**: about 100 autonomous citizens in a small authored
district with homes, a school, offices, shops, a café, pedestrian paths and one timetabled bus
route. Citizens plan their day from obligations and needs, choose where to go and whether to walk
or take the bus, travel through real mobility journeys, are admitted by facilities with
capacities and opening hours, earn and spend money through a double-entry economy core, and go
home. Everything is deterministic, saveable mid-journey, runs headless and in the browser worker,
and is visible on a 2D debug map with an inspector. The same code runs 1,000 and 10,000 citizens
for scale measurement. It deliberately excludes procedural generation, cars, micro simulation,
rail, social commitments, events, weather and Three.js visuals.

## Things the owner should know first

- **This re-sequences the approved roadmap** (ADR-030): the roadmap's Phase 1 is world generation
  alone. The proposal moves generation to Phase 2 and pulls a thin slice of citizens, facilities,
  economy and mobility forward.
- **Phase 0 leaves one real gap for domain interaction**: the ownership audit treats a legitimate
  synchronous request into another domain as a violation (gap G2). ADR-032 fixes it with request
  scopes; it is PR 1.
- **Spec conflicts found**: `worldgen` may not import `data` in the dependency rules although the
  world generation spec says it does (ADR-031); the domain contract in ARCHITECTURE §6 differs from
  the implemented one (ADR-032). Both are listed in PHASE_1_ARCHITECTURE §15 with all other
  conflicts.
- **Recommended**: 17 implementation PRs plus the small kernel NaN-hardening PR 0 that the owner
  already chose in principle. First PR 0, then PR 1.
- **Biggest technical risk**: plausible emergent behaviour under determinism (R1), not raw
  performance.
