# Phase 1 risk register (Deliverable F)

> **Scope review pending (2026-12-24).** [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) proposes
> reducing the Phase 1 scope, and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) has been revised to match. Where
> this document differs, the review's proposals apply once the owner decides (review §7). This
> document will be updated after those decisions; until then it describes the original proposal.

**Status:** Proposed. Scales: likelihood and severity each Low / Medium / High; rank = severity
first, then likelihood. Risks from `ARCHITECTURE.md` §12 that Phase 1 does not touch (R1 routing at
50k, R2 micro/meso transitions, R5 junction geometry, R7 worker bandwidth, R10 Safari) are not
repeated.

| # | Risk | Kind | Severity | Likelihood | Signal | Mitigation | Owner of response |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | **Implausible or degenerate emergent behaviour**: everyone leaves at the same second, all shoppers pick the same shop, refusal cascades at capacity, oscillating re-decisions, citizens stuck in `Deciding` | Technical / product | High | High | Plausibility checker failures; KPI spikes in scenarios; traces showing loops | Staggered planning; softmax variety per decision type; capacity-aware crowding consideration; patience limits and a per-citizen re-decision cap per hour (falls back to "go home"); plausibility checker and traces built with the behaviour (PR 11), not after; tuning only in data packs | citizens PRs 10–13 |
| R2 | **Request-scope semantics wrong or leaky** (re-entrancy, a request mutating the caller, ordering surprises inside the hand-over) | Architectural | High | Medium | Audit violations in integration tests; conservation failures around arrivals and refusals | ADR-032 with a re-entrancy ban; three-domain fixture in PR 1 before any real domain; P1 conservation property tests on every hand-over path | PR 1, PR 9 |
| R3 | **Roadmap re-sequencing rejected or partially accepted** after work starts | Scope | High | Low | Owner review of ADR-030 | Decide ADR-030 before PR 1; the PRs stay valid inside the old phases if rejected (only regrouped) | Owner |
| R4 | **World model shaped by the authored district** (grid assumptions, small-graph shortcuts) and later unusable by procedural generation | Architectural | High | Medium | Code that assumes orthogonal streets, fixed block sizes or tiny graphs | Types follow `WORLD_GENERATION.md` §3 in shape; template contains a non-orthogonal street, degree-3 junction and an off-road path; review checklist item "no grid assumption" | PR 2, PR 3 |
| R5 | **Scope creep** (cars, crews, fares, social commitments, Three.js visuals) | Scope | Medium | High | PRs growing beyond their table row; "just a little" additions | Excluded list in PHASE_1_ARCHITECTURE §3.2; each PR's completion criteria are the scope; deviations need an owner decision | All |
| R6 | **Determinism break in new domain code** (iteration over JS `Map`, float rounding into ms, NaN in f64, unstable sorts) | Technical | High | Medium | D1–D13 failures; determinism-diff points to a column | Lint bans (existing); `ceilSeconds` rule; fixed-point needs; total-order candidate lists; PR 0 NaN canonicalization; determinism tests in every domain PR | All |
| R7 | **Performance estimates wrong at 10k** (decision cost, A* without cache hits, allocation in hot paths) | Performance | Medium | Medium | `g1s-day-10k` > 30 s; GC counts high | Measure early: an informational 10k run from PR 11 on; scratch buffers; cache; fewer candidates (k 12 → 8) and precomputed facility considerations (PERF §11 fallbacks) | PR 11, PR 17 |
| R8 | **Snapshot or schema churn** as domains evolve during the phase, breaking saves and goldens often | Technical | Medium | High | Frequent golden updates | No migrations promised inside Phase 1 (saves are not stable across Phase 1 PRs); golden schema manifests make every change explicit; migrations start at the first release tag | All |
| R9 | **Ownership audit too slow** for 1k–10k tests with nested scopes | Technical | Medium | Medium | Integration tests time out | `'always'` on 100-citizen tests, `sampleEvery` on large ones (deterministic sampling already exists) | PR 1, PR 16 |
| R10 | **Hidden coupling through ports** (citizens reaching into mobility internals via wide ports, facilities deciding for citizens) | Architectural | Medium | Medium | Ports growing per PR; logic in the wrong domain | Port review rule: queries return facts, requests change the owner's state only; choices stay in citizens; ports listed in each PR description | All |
| R11 | **CI time grows** with scenarios and determinism tiers | Operational | Low | High | PR CI > current + 5 min | Tiering: PR runs 100 citizens and 2 game hours in Chrome; long runs nightly | PR 16 |
| R12 | **Workflow edits blocked from cloud sessions** (Phase 0 R3) | Operational | Low | Medium | Push refused for `.github/workflows/*` | Push workflow changes from the server clone, same PR | PR 16 |
| R13 | **Bus timetable and dwell produce unstable delays** (bunching that grows without bound) | Technical | Medium | Low | Delay grows monotonically over the day | Layover at terminals absorbs delay; holding at timing points (departure not before schedule); assertion in `district-day.json` E6 | PR 12 |
| R14 | **Money drift** (businesses or households diverging) | Technical | Medium | Medium | Balances outside bands in `district-week.json` | External revenue and wage tables in data; weekly-band assertions; distress handling deferred but measured | PR 7, PR 13 |
| R15 | **Debug map grows into a product UI** | Scope | Low | Medium | Styling or features beyond the list in ADR-036 | Fixed feature list; Three.js work belongs to the presentation phase | PR 15 |
| R16 | **Open owner decisions linger** (ADR-001…029 Proposed, O3 `-0`, O5/O6 operational items) | Process | Medium | Medium | PRs blocked on decisions | Decision list in PHASE_1_COMPLETION §8, asked once, before PR 1 | Owner |

## Top three

1. **R1 behaviour plausibility.** The architecture can be right and the city still look wrong.
   This is the biggest technical risk of Phase 1 (PHASE_1_COMPLETION §9).
2. **R2 request scopes.** The one new host mechanism every interaction relies on.
3. **R4 district-shaped world model.** The most expensive mistake to undo later.
