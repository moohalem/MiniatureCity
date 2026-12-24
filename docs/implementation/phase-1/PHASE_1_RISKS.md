# Phase 1 risk register (Deliverable F)

**Status:** Accepted scope (owner decisions D1–D12, 2026-12-24).

**Scales.** Likelihood and severity are each Low, Medium or High. Risks are ranked by severity
first, then likelihood.

**Not repeated here.** Risks from `ARCHITECTURE.md` §12 that Phase 1 does not touch:

- routing at 50k;
- micro/meso transitions;
- junction geometry;
- worker bandwidth;
- Safari.

| # | Risk | Kind | Severity | Likelihood | Signal | Mitigation | PRs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | **Implausible or degenerate emergent behaviour**: everyone leaves at the same second, all shoppers pick one shop, refusal loops, citizens stuck in `Deciding` | Technical / product | High | High | E2E plausibility assertions fail; inspector shows loops | Departures that vary with the walk and by chance; softmax variety; a crowding consideration; a per-citizen re-decision cap per hour (falls back to "go home"); the last-decision view in the inspector; tuning only in data | 8, 9, 11 |
| R2 | **Request-scope or read-only semantics wrong or leaky** (re-entrancy, a request mutating the caller, a read path that writes) | Architectural | High | Medium | Audit or `ReadOnlyViolation` in integration tests; conservation failures | ADR-032 (re-entrancy guard; read-only context with write-path guards in every mode); three-domain fixture in PR 1; conservation property tests | 1, 7, 9 |
| R3 | **World model shaped by the authored district** (grid assumptions, small-graph shortcuts) | Architectural | High | Medium | Code assuming orthogonal streets or tiny graphs | World content follows `WORLD_GENERATION.md` §3 in shape; template with a non-orthogonal street, a degree-3 junction and an off-road footpath; review item "no grid assumption" | 2, 3 |
| R4 | **Scope creep** back toward the deferred list (bus delays, capability modules, uids, Three.js) | Scope | Medium | High | PRs growing beyond their table row | The deferred list (PHASE_1_ARCHITECTURE §3.2); each PR's completion criteria are its scope; deviations need an owner decision | All |
| R5 | **Determinism break in new domain code** (iteration over JS `Map`, float rounding into ms, unstable sorts) | Technical | High | Medium | Determinism tests fail; determinism-diff points to a column | Existing lint bans; `ceilSeconds`; fixed-point needs; total-order candidates; determinism tests in every domain PR | All |
| R6 | **A long-lived row gets freed**, making a handle-based identifier ambiguous | Technical | Medium | Low | No-free invariant fails | The invariant on the listed tables; ADR-033 revisit before any feature that frees them | 6, 10 |
| R7 | **Simplified agenda too simple** (meals or shopping at odd times) | Product | Medium | Medium | E2E E7/E8 assertions fail | Need thresholds and day-template windows in data; flexible-window planning stays available as a later addition (ADR-034 deferral) | 8, 9 |
| R8 | **Snapshot or schema churn** during the phase | Technical | Medium | High | Frequent golden updates | Saves are not stable across Phase 1 PRs; golden schema manifests make changes explicit; migrations start at the first release tag | All |
| R9 | **Hidden coupling through ports** (wide ports, facilities deciding for citizens) | Architectural | Medium | Medium | Ports growing per PR | Read ports return facts; request ports change only the owner's state; choices stay in citizens; ports listed in each PR description | All |
| R10 | **Money drift** | Technical | Medium | Medium | Balances outside bands in the 7-day test | Wage and price tables in data; band assertions | 5, 11 |
| R11 | **Workflow edits blocked from cloud sessions** (Phase 0 R3) | Operational | Low | Medium | Push refused for `.github/workflows/*` | The owner pushes workflow changes from their clone, in the same PR | 14 |
| R12 | **Debug map grows into a product UI** | Scope | Low | Medium | Features beyond ADR-036's list | Fixed feature list; Three.js belongs to the presentation phase | 13 |

Removed with the scope reduction: the old risks on 10k performance, audit cost at 1k–10k, bus
delay bunching, CI growth from scale tiers, and roadmap re-sequencing (now decided).

## Top three

1. **R1 behaviour plausibility.** The architecture can be right and the city still look wrong.
2. **R2 request scopes and the read-only boundary.** This is the one new host mechanism every
   interaction relies on.
3. **R3 district-shaped world model.** The most expensive mistake to undo later.
