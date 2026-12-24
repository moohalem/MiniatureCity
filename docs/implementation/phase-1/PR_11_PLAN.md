# PR 11 implementation plan: citizens take the bus (M7)

**Status:** in review. No code before the review and the owner's go.

**Spec:** PHASE_1_PLAN M7 and PR table row 11; PHASE_1_ARCHITECTURE §6 and §7; PHASE_1_VALIDATION §5.

**Written against** `v3-development` at `9fc345a` and the approved PR 10 plan. It is checked against the PR 10 code
before it is merged.

## 1. Goal

Citizens take the bus when it gets them there sooner than walking. If a bus is full, they decide again. With this, the
whole working day of the district runs end to end, which completes M7.

## 2. The rule

Citizens set off in one place in the code. There, one comparison is added:

```
{ walk, bus } = mobility.options(citizen, place)
by = 'bus' if there is a ride and bus < walk, otherwise 'walk'
mobility.start(citizen, place, by)
```

**`boardingDenied`:** the citizen does the same again, from the stop. So they wait for the next bus if that is still
faster than walking from there, and walk otherwise. After the last bus of the day, there is no ride, so they walk.
What they set out to do stays the same, and their other event, the plan at 03:00, is not touched.

That is all: there are no new data, columns, ports, messages, commands or random numbers. The activity is `walk`
during the whole journey, also while they wait and ride.

**Nobody is late because of this rule:** `leave` is still planned with the walking time, and a ride is only taken if it
is faster. Only a full bus can make somebody late.

**A rough trial** of the way to work and school and back, for all 90 people with a job or a school seat, on the real
map with the timetable of PR 10:

| Capacity | By bus to work or school | By bus home | Left behind | Fullest bus |
| --- | --- | --- | --- | --- |
| 20 | 19 to 22 | 26 | nobody | 16 |
| 8 | 20 to 23 | 26 | 9 or 10, most of whom then walk | 8 |

With 20 places, a ride saves 3 to 4 minutes on average, and nobody is late.

## 3. Tests

1. **District day** (`packages/sim-host/test`, seeds 1 to 3, Monday 00:00 to Tuesday 03:00): the test of PR 9 now runs
   with the bus, and E5 and E6 of PHASE_1_VALIDATION §5.1 join it.
   - E5: somebody rides to work or school, and somebody walks a way that takes about as long on foot.
   - E6: nobody is aboard after the last stop, and no bus has more than 20 riders. The invariants of `mobility` check
     this every minute.
   - E12: nobody moves faster than the bus, and only riders move faster than a walk.
2. **The faster way:** for every journey of that day, a ride is taken exactly if `options` gave a faster one.
3. **Bus capacity 8,** as in PHASE_1_VALIDATION §5.2: somebody is left behind, sets off again in the same instant, and
   everybody still arrives.
4. **The last bus:** with a capacity of 1 and a last departure in the afternoon, those left behind by it walk.
5. **District week:** the checks of PR 9 stay. `sim.pendingEvents` counts one event for everybody on foot. People who
   wait or ride have none.
6. **Determinism (E13):** two runs of the day give the same minute hashes. Saved at 08:17:23.456 and at a moment when
   somebody rides, the run continues with the same hashes.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 4. Corrections to the approved docs

Made in the same PR as this plan. The first row changes how citizens choose, so it needs the owner's word before the
merge.

| Was | Now | Why |
| --- | --- | --- |
| Walking or the bus is chosen with a score and chance | The faster way is taken | It needs no weight and no random number. Different homes and departures already mix riders and walkers |
| After `boardingDenied`, a choice between waiting and walking | The same comparison again | One rule for both |
| District walk day with the bus disabled | Replaced by the district day | There is no switch for the bus, and one full day per seed is enough |

## 5. Known limits

- **The day plan and the choice of a place** still count with walking. People who ride arrive a little earlier than
  planned.
- **Among people left behind by the same bus,** the order starts anew with the next one, because each of them sets off
  again. Whoever comes to the stop later still waits behind them.
- **A bus that saves one second is taken.** Nobody prefers walking or riding.

## 6. Not included

Fares, preferences and habits; planning to leave later because of the bus; showing any of it on screen (PR 12 and
PR 13); the test in two processes and in the browser (PR 14).
