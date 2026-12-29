# Review process for Phases 7, 7.5 and 8

**State:** proposed on 2026-12-29, for the owner's approval. It writes down what the owner asked for on that day. Two points are open, see [What the owner decides](#5-what-the-owner-decides).

**In short:** every remaining implementation pull request of Phase 7, the plan of Phase 8, and all three implementation pull requests of Phase 7.5 get an independent review by ChatGPT, in addition to Claude's own.
Only the owner accepts a plan or a phase.

## 1. Who does what

| Who | Task |
| --- | --- |
| Claude | Builds, reviews its own work internally, collects the evidence, and answers the findings of ChatGPT |
| ChatGPT | Reviews independently: architecture, scope, dependencies between phases, correctness of the simulation, evidence for speed, tests, saves, and documents with their acceptance criteria |
| The owner | Accepts plans and phases, decides about exceptions, and has the last word |

**Claude's internal review never replaces the review by ChatGPT.** A missing review is reported as missing.

## 2. How one review goes

1. Claude opens the pull request. The internal reviewer, who did not write it, checks it. Its findings are corrected and the automatic checks are green.
2. Claude writes a comment for ChatGPT: the commit to review, what changed, the evidence for each point of the list in §3, and what is not tested or not met.
3. ChatGPT reviews that commit on the pull request and names what must change before the merge, and what can wait.
4. Claude corrects each point, or says why not. ChatGPT looks again only at what changed after its review. If Claude and ChatGPT disagree, the owner decides.
5. Claude merges when ChatGPT has no open point that must change. A plan, or the last pull request of a phase, also needs the owner's approval.

## 3. What each review checks

The plans hold the technical details: [PHASE_7_PLAN.md](phase-7/PHASE_7_PLAN.md) and [PHASE_7_5_PLAN.md](phase-7-5/PHASE_7_5_PLAN.md). These lists only add what matters between the phases.

### Phase 7, all remaining implementation pull requests

- [ ] The bus breakdown solves the stopping space for the bus behind it, inside Phase 7.
- [ ] The place of a bus stop is still calculated in one place of the code.
- [ ] The search for a free place, made for the station stairs, can still be used for other things.
- [ ] The numbers of the simulation and all limits for speed hold.
- [ ] Nothing makes Phase 7.5 harder without need.
- [ ] Nothing of Phase 7.5 is built already.

A point that a pull request does not touch is answered with "not touched". The report on the first half (step 5) builds nothing, so this list is for steps 6 to 10.

### Phase 8, the plan

- [ ] Tickets use the moment of boarding that exists. There is no second way to board.
- [ ] The economy does not depend on how bus stops or shelters look.
- [ ] Building and maintaining bus stops costs nothing that another part needs. It is optional at most.
- [ ] Bus stations stay out of 3.0.
- [ ] Phase 8 can be built after Phase 7 without Phase 7.5.

### Phase 7.5, all three implementation pull requests

- [ ] The architecture and the scope are those of the plan and of ADR-046.
- [ ] The acceptance criteria of the step are met, with evidence.
- [ ] The rule for speed holds: all limits, at most 1 ms slower than the completed Phase 7, no new exception.
- [ ] The regression tests pass, and older saves are refused with a clear reason.

## 4. The order

| | Needs first |
| --- | --- |
| Phase 7 is accepted | All its steps, their reviews, and the owner's yes to the phase |
| Phase 7.5 is built | Phase 7 is accepted, and the owner has approved the final plan of Phase 7.5 |
| Phase 8 is built | Phase 7 is accepted, and the owner has approved the plan of Phase 8 |

**Planning Phase 8 and preparing Phase 7.5 can go on side by side,** also while Phase 7 is being built. Neither waits for the other. Phase 8 does not need Phase 7.5 to be built.

## 5. What the owner decides

1. **When ChatGPT reviews the remaining steps of Phase 7.** *Proposed: each implementation pull request waits for ChatGPT's review before it is merged.* A mistake is then found before the next step builds on it. The cost is up to five more waits
   (steps 6 to 10, or four without the car bump). The alternative: steps are merged after the internal review, as until now, and ChatGPT reviews them all together at the end of the phase. That is faster, but a mistake in step 6 would then be under four other steps.
2. **This procedure as a whole.** Nothing waits for this answer today: work on Phase 7 stops after step 5 until the owner has accepted the first half.
