# Review process for Phases 7, 7.5 and 8

**State:** as the owner decided on 2026-12-29.

**In short:** Claude builds and checks the steps of a phase. ChatGPT reviews at the level of the phase: the plan before it begins, and the whole phase when it is built. The owner decides.

## 1. Who does what

| Who | Task |
| --- | --- |
| Claude | Builds the steps, reviews them internally, runs the tests, collects the evidence, and merges the steps |
| ChatGPT, before a phase | Reviews the plan independently: scope, architecture, dependencies, risks, targets for speed, acceptance criteria, and the way it will be built |
| ChatGPT, after a phase | Audits the whole phase independently against its approved plan and criteria, with the evidence that Claude collected |
| The owner | Approves plans, decides about exceptions and changed criteria, and accepts a phase |

**ChatGPT does not review single steps.** Both checkpoints of Phase 7 (§2) are reviews at the level of the phase. No step waits for ChatGPT before its merge, and there is no additional approval between steps. Stops that an approved plan already contains stay.
Claude's internal review does not replace the review of the plan or the audit of the phase.

## 2. The phases now

| Phase | Plan | Audit of the completed phase | Building begins |
| --- | --- | --- | --- |
| 7 | Reviewed and approved | **Two checkpoints,** because its plan has two halves: the review of the first half after step 5, with the owner's decision before steps 6 to 10 begin (#105); and one audit of the whole phase, before the owner accepts it | Steps 1 to 5 are built. Steps 6 to 10 after the owner's decision about the first half |
| 7.5 | Review by ChatGPT, then the owner | One audit | After Phase 7 is accepted, and the owner has explicitly authorised Phase 7.5 |
| 8 | Review by ChatGPT, then the owner | One audit | After Phase 7 is accepted, and the owner has approved the plan |

**Planning Phase 8 and preparing Phase 7.5 can go on side by side,** also while Phase 7 is being built. Phase 8 does not need Phase 7.5 to be built.

## 3. What matters between the phases

The plans hold the technical details: [PHASE_7_PLAN.md](phase-7/PHASE_7_PLAN.md) and [PHASE_7_5_PLAN.md](phase-7-5/PHASE_7_5_PLAN.md). These points come on top.

**Phase 7.** Claude checks them in the internal review of the steps, and ChatGPT once in the audit:

- The bus breakdown solves the stopping space for the bus behind it, inside Phase 7.
- The place of a bus stop is still calculated in one place of the code.
- The search for a free place, made for the station stairs, can still be used for other things.
- The numbers of the simulation and all limits for speed hold.
- Nothing makes Phase 7.5 harder without need, and nothing of it is built already.

**Phase 8.** ChatGPT checks them in the review of the plan:

- Tickets use the moment of boarding that exists. There is no second way to board.
- The economy does not depend on how bus stops or shelters look.
- Building and maintaining bus stops is optional at most, and nothing else depends on it.
- Bus stations stay out of 3.0.
- Phase 8 can be built after Phase 7 without Phase 7.5.
- Lorries that keep clear of bus stops use the function that calculates the place of a stop, and no second one.

**Phase 7.5.** ChatGPT audits it against its plan and ADR-046: scope, criteria, the rule for speed, the regression tests, and the clear message for older saves.

**When Phases 7, 7.5 and 8 are built,** and before the release work of Phase 9, one test checks them together: buses, broken buses, lorries (if they are built), crossings and the ways to the stops.
