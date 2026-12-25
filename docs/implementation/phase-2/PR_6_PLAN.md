# PR 6 implementation plan: 10,000 people, the speed limits, and the report

**Status:** accepted (#60), and the code is written. The run on the M1 Pro (§6) met every limit, and the page in Safari needs a second look ([the report](../PHASE_2_REPORT.md) §6).

**Spec:** PHASE_2_PLAN §6 and §7, row 6; step 2.5, A2-5 and A2-6 of DEVELOPMENT_ROADMAP; the owner's rules for the end of a phase.

**Written against** the merged code of PR 5 (#59, `41d4629`). Numbers marked *trial* come from throwaway copies of that code, in the
cloud container, with seed 1.

## 1. Goal

Show that a city of 10,000 people stays within the limits on the M1 Pro, in all three characters, and close Phase 2 with a
report in which every requirement has its evidence. The city itself does not change: every state hash stays the same.

## 2. Where the time goes

*Trial:*

| 10,000 people | Limit | Code of PR 5 | With the three changes of §3 |
| --- | --- | --- | --- |
| Creating the run: the city, and everybody placed | 10 s | 7.6 to 8.9 s | 0.6 to 0.7 s |
| Monday | 30 s | 25 to 28 s | 8 to 9 s |
| Saving / loading on Monday at 08:10 | 1 s / 2 s | 0.04 s / 0.1 s | 0.05 s / 0.2 s |
| Memory after a day / a week, remembered distances included | 250 MB | not run | 45 to 73 MB / 47 to 76 MB |

**Without a change the limits are met, but only just.** The Phase 1 report found that the benchmark often runs the city two
to three times slower than a single run (§4 there). A day of 28 s would then miss its limit.

## 3. Three small changes for speed

Three searches take most of the time, because each looks at everybody or at every job. *Trial: the state after Monday is the same with and
without these changes: `8aa477ce` in the grid city and `59e92a07` in the garden suburb.*

| Search | Share of the time | Change |
| --- | --- | --- |
| `economy`: which job does a citizen have? Is there a free one at this place? | 85 to 89% of creating the run, about a tenth of a day | The jobs of a place stand next to each other, so `hire` looks only at them. A list says which job a citizen has. It is made from the table when it is first needed, also after loading, and is not saved |
| `mobility`: how long is a walk? | 40% of a day | The way itself is worked out only when somebody asks for it. Most questions want only the length |
| `citizens`: is the household short of food? | 15% of a day | The members of a household stand next to each other, so it looks only at them |

No table, port or number changes. Nothing else is made faster: the rest of the day is spread over many small things.

## 4. The page with 10,000 people

*Trial: the garden suburb in Chromium, at 600×, from midnight to 10:00.*

| | Code of PR 5 | With §3 and the change below |
| --- | --- | --- |
| Until the city runs | 6.4 s | 0.6 s |
| Speed reached | 600× | 600× |
| Drawings per second | 7 | 60, and 47 around 08:00 |
| Longest pause of the page | 0.1 s | none over 0.05 s |

**One change:** lots, streets, the bus route and the stops never move, but the page draws them again every time. It draws them once
into a picture in the background, and again only when the size of the map changes. Then it copies that picture and draws the
buildings, people and buses on top. The map looks the same as before.
The comment at the top of `map.ts` says that nothing is kept between drawings, so it changes too.

The numbers in the buildings can still be read at this size. Zooming stays out of scope.

## 5. Checks

1. **All golden hashes stay**, for the district and for the generated towns.
2. **Asking for a job:** after loading a save, everybody has the job they had before. A second `hire` is still refused.
3. **A day with 10,000 people, on every PR.** `cli.test.ts` already runs the built program for one minute in a city of each
   character, side by side. The same test now runs Monday (`--hours 24 --invariants 60`), which checks all invariants every
   game hour, and compares the three state hashes with golden ones. *Trial: grid city `8aa477ce`, old town `fcc8eed4`, garden suburb
   `59e92a07`; 8 to 9 s each.*
4. **The benchmark** gets two benches for each character, in the suite `g0` and the same file as before:

   | Bench | Measures | Limits on the M1 Pro |
   | --- | --- | --- |
   | `a2-town-<character>` | one day with 1,000 people | 3 s |
   | `a2-city-<character>` | with 10,000 people: creating the run, one day, saving and loading at the end of it, and the memory after it | 10 s, 30 s, 1 s, 2 s, 250 MB |

   A bench can say how many samples it takes. These take 1 for warming up and 3 more, so that the run on the M1 Pro stays
   short. The smoke suite in CI runs only the towns.
   Memory is a number with its own unit (MB) in the result, not one of the times, and the gate reads it there. It is read
   after collecting garbage several times, because one collection can leave some behind.
   The names come from A2-5, because PERFORMANCE_STRATEGY §12 already has another gate G2 (see §7).
   The result also says which part of creating the run is the streets and buildings (PHASE_2_PLAN §6).
5. **The map:** the present tests of the page stay as they are. No new one is needed.

### A known limit: a few people are very hungry early in the morning

The review of #59 found 25 and 42 of 10,000 people awake with less than 10% at 08:00 on the first Monday. In a town
there is nobody then, and there are single cases on a Saturday. *I traced it:*

- A night costs about 40 points, and the run starts at 50%. So on the first Monday
  everybody gets up at about 10%.
- Breakfast is at home or in a café. The choice is by chance, and a longer way is less likely. In a city of 2 km some cafés are far
  away, and a few people choose one of them. On the way they lose another 13 points an hour.
- *Trial, one week in each character:* at 08:00 it is 25 to 76 people on Monday, 22 to 53 on Saturday and on Sunday, and at most 7
  on the other days. **Every one of them is eating or on the way to eat**, and nobody stays below 10% for more than 95 minutes.

Nothing else depends on the level, so nothing breaks. A cure would change how people choose or how fast they get hungry.
That is a change of behaviour, and it would change every golden hash. So the check of PR 5 stays for the towns, a city gets
no such check, and the report names this as a known limit, for Phase 3 to decide.

## 6. The run on the M1 Pro

The owner runs `pnpm bench:reference` once, and opens the garden suburb with 10,000 people in **Safari** at 600× for one minute.
The report records that it opens and runs, and the speed it reaches (at least 570×, as in Phase 1). The PR gives the exact
commands. The hashes in the file must equal those of the container.

## 7. The report

`docs/implementation/PHASE_2_REPORT.md`, with the parts that the owner asked for:

- objectives and what became of them; the approved and the built architecture (ADR-038); planned and delivered scope;
- each acceptance criterion (A2-1 to A2-6, WG-4) with its evidence, or "open";
- test results, and the numbers of §6 next to the limits;
- deviations and why; known limits (with the one of §5) and technical debt; deferred work;
- **the owner's rules for all phases, with evidence:** it works offline (the packs are inside the page), in Safari on the M1 Pro, is safe
  for children, and has no new dependency;
- **what it means for later phases:**

  | Phase | Takes from Phase 2 |
  | --- | --- |
  | 3 Citizens and facilities complete | 10,000 people as the test city for a week (A3-1); buildings with a multiple of the capacity of their type; the household list, which is the same for every city; the hungry mornings of §5; **the time of one decision**. A3-1 asks for 0.04 ms (CS-6, p95). The Reviewer measured 0.16 ms in a garden suburb of 10,000, and 0.02 to 0.03 ms in a town. It is no limit of Phase 2 |
  | 4 Mobility core | The planned streets, from which roads and pavements are both made (PHASE_2_PLAN §2.1); the remembered distances, which must be dropped once a street can change; a day of 10,000 in 25 s, with cars |
  | 6a Static 3D city | Lots, outlines, types and the main street. Floors, heights and building styles are not there yet |

The architecture docs get what changed, as in Phase 1: a section "What Phase 2 built" in WORLD_GENERATION, the marks in DEVELOPMENT_ROADMAP, and
the measured numbers in PERFORMANCE_STRATEGY. The table of gates in its §12 still has the phase numbers of an older roadmap. It gets
today's, and a row for Phase 2 with the limits of A2-5 and A2-6. The limits of the other gates stay.

## 8. The order at the end

1. Code and report are ready with the numbers of the container, and reviewed.
2. The owner does §6. The Builder adds the file and the numbers, and the Reviewer checks them. Then the PR is merged.
3. Work on Phase 2 stops. The Builder and the Reviewer prepare the audit of the phase, and the owner and ChatGPT do it. What
   it needs goes into a separate docs PR.
4. Meanwhile the Planner writes the plan of Phase 3, as the owner asked on 2026-12-25. That is planning only: its PR is
   merged, and its code starts, only with the owner's explicit yes.

If a limit is missed on the M1 Pro, the owner decides what to do.
