# PR 9 implementation plan: the first living day on foot (M6)

**Status:** in review. No code before the review and the owner's go.

**Spec:** PHASE_1_PLAN M6 and PR table row 9; PHASE_1_ARCHITECTURE §6 and §7; ADR-034; PHASE_1_VALIDATION §5.

**Written against** `v3-development` at `70da42f` and the approved PR 8 plan. It is checked against the PR 8 code
before it is merged.

## 1. Goal

The citizens leave home. They walk to work and school, eat at home, at their desk or at the café, buy groceries when
the household runs low, and come home to sleep. For meals and groceries they choose the place themselves.

## 2. The data

`packs/core` becomes version `0.6.0`:

```jsonc
"activities": {
  "sleep": { "hunger": -15 },
  "relax": { "hunger": -32 },
  "eat":   { "hunger": 500, "minutes": 30 },   // was 400
  "work":  { "hunger": -36 },
  "study": { "hunger": -36 },
  "shop":  { "hunger": -36, "minutes": 30 },
  "walk":  { "hunger": -36 }
},

// Whole meals. `start` and `low` are per member of the household, `purchase` is what one visit to a shop brings.
"portions": { "start": 5, "low": 3, "purchase": 20 },

// What makes a place less attractive by one point: minutes of walking, or percent of the free budget.
"choice": { "walkMinutes": 10, "budgetPercent": 10 }
```

**Refused by the schema:** a number in `portions` or `choice` that is not whole, or is below 1. Only `start` may be 0.

## 3. The domain

**State.** `household` gains `portions`. `citizen` gains `goal`: what a person who is walking will do on arrival. Where
they walk to is known in `mobility`, and where they are in `facilities`.

### 3.1 What to do next

There is one function, `decide`. It takes the first line that applies:

| | If | Then |
| --- | --- | --- |
| 1 | hungry (at or below `urgent`), and before bedtime | choose where to eat (§3.2). With no candidate, the next lines apply |
| 2 | between `leave` and the end of work or school on the day of `leave` | be there: `work` or `study` |
| 3 | after bedtime | be at home: `sleep` |
| 4 | an adult or retiree, the household has fewer than `low` portions per member, and no other member is shopping or on the way to a shop | choose a shop (§3.2). With no candidate, the next line applies |
| 5 | otherwise | be at home: `relax` |

Whoever is not at that place yet calls `mobility.start` and has the activity `walk`, with the `goal` stored. The result
of `decide` always starts anew, even if the activity stays the same: hunger is stored, and `since` is now.

**When it is called.** PR 8's single wake-up stays, with these reasons. As before, the earliest counts, and at the same
time the upper one wins. While somebody walks, only `plan` is pending.

| Reason | When | What happens |
| --- | --- | --- |
| `plan` | the next 03:00 | makes the plan; the activity goes on |
| `activityEnd` | eating or shopping: after `minutes`; working or studying: at the end of work or school | `decide` |
| `getUp` | as in PR 8 | breakfast: line 1 as if hungry, then the other lines |
| `leave` | while relaxing, if it is later than `since` | `decide` |
| `bedtime` | while relaxing | `decide` |
| `hungry` | while relaxing, working or studying: when hunger reaches `urgent`. If it was there already at `since`, 30 minutes after `since` | `decide` |

The 30 minutes matter only when there is nothing to eat: the person carries on and tries again later, and time always
passes in between. The constant is in the code.

Everybody eats after getting up, so that nobody becomes hungry just before leaving and comes late.

### 3.2 Choosing a place

**Candidates**, in this order:

- For a meal, **the own food**, if the household has a portion left. It is eaten at the base: the workplace or school
  between `leave` and the end, and home otherwise. Food from home is simply there at work; nobody carries it.
- **Every place from `facilities.placesFor`** that is open, has room for a visitor, and is not where the person is
  inside already. The household must be able to pay: a meal from `discretionaryBudget`, groceries from the whole
  `balance`, because food for home comes before the reserve.

**Score.** Every candidate starts at 0 and loses points:

```
score = − (walk to the place + walk from there to the base, in minutes) / walkMinutes
        − (price of a meal in percent of the discretionary budget) / budgetPercent     // only for a meal out
```

The chance of a place is proportional to `dmath.exp(score)`. One random number picks from the candidates in their
order. It is keyed by citizen and `dailyCounter(day, 16 + half hour of the day)`, so slots 0 to 15 stay free for the
plan. Two choices of one person within the same half hour share the number, which is harmless.

### 3.3 Arriving

On `journeyArrived`, the person calls `mobility.enter` with the goal. At home, they always enter with `relax`, and at a
base that is their work or school with `work` or `study`, also to eat there. Then:

| Situation | What happens |
| --- | --- |
| The goal is a meal out or groceries, and `economy.purchase` returns `paid` | The activity starts. Groceries are in the household's `portions` at once |
| It returns `insufficientFunds`, because somebody else in the household was faster | `decide` |
| The goal is the own food | One portion less, and the meal starts. If none is left: `decide` |
| The goal is `work` or `study` | It starts |
| The goal is `relax` or `sleep` | `decide`, because it may be time for something else by now |
| Refused at a café or shop | `decide`, from the entrance. A place that is closed or full is no candidate |
| Refused at work or school, whatever the goal | `leave` = 0, so the day has no more work or school. Then `decide` |

**`facilityClosed`:** everybody inside calls `decide`, in the order of their index. For those whose workplace or school
it is, `leave` = 0 first. What is paid stays paid.

None of this can repeat forever within one instant: every choice leads to a walk or to an activity that lasts.

**Requires** the same domains as in PR 8. There are no new ports, messages or commands.

**Invariant**, in addition to PR 8: somebody walks exactly when they are inside no facility.

### 3.4 First values

A throwaway trial with the real homes, jobs, map, hours and prices ran 7 days with 3 seeds:

- 3 meals a day, and 7.1 to 10 hours of sleep after the first night;
- 95 to 100% of the workers eat between 11:30 and 14:00, and all but one in 300 are at work 15 minutes after the start;
- every student is at school at 08:45, and everybody is in bed at 01:00;
- about 14 purchases of groceries and 29 meals at the café a day, with at most 15 guests at a time;
- no household runs out of food or money. With half the savings and wages, meals at the café fall by about half, and
  purchases of groceries stay the same.

## 4. Tests

1. **Schema** (`packages/citizens/test`): the refusals of §2.
2. **The choice**, as a function on made-up candidates: a longer walk or a higher price never raises the chance; over
   many random numbers, the shares match the chances; without candidates there is no answer.
3. **District walk day** (`packages/sim-host/test`, seeds 1 to 3, Monday 00:00 to Tuesday 03:00, without the ownership
   audit): E1–E4 and E7–E12 of PHASE_1_VALIDATION §5.1. Every minute, the invariants of all domains hold.
4. **District week:** the 7-day test of PR 8 now runs with people who go out. Its checks of sleep, meals and the
   single wake-up stay, and nobody works or studies at the weekend. `sim.pendingEvents` now also counts one event for
   everybody who is walking.
5. **Closing by command:**
   - the café at lunch, with guests inside and others on the way: all leave at once or are refused, nobody is inside
     afterwards, and they all still eat;
   - grocery A at 15:00, as in PHASE_1_VALIDATION §5.2;
   - an office in the morning: its staff go home and come back the next day.
6. **Budget coupling,** as in PHASE_1_VALIDATION §5.2, over one week with one seed.
7. **Nothing to eat:** without portions and money, people carry on, and the run goes on.
8. **Save, load and continue** while people walk, shop and eat out gives the same minute hashes as an uninterrupted run.
9. **The ownership audit** stays on in a run with few households, from Monday 00:00 until after lunch.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. Corrections to the approved docs

Made in the same PR as this plan. ADR-034 is updated for the needs, the straight lines and the state
machine. The owner accepted these three on 2026-12-24.

| Was | Now | Why |
| --- | --- | --- |
| Needs: energy, hunger and leisure | Hunger only | Bedtime decides when people sleep, so nothing would read energy. With outings for fun, the trial (§3.4) made about 1 in 10 workers late, and weekends were not busier |
| District week: more shopping and café visits at the weekend | Dropped | It was the effect of the leisure need |
| Response curves from data | A straight line per consideration, with its weight in the data | Two weights are enough for both effects that Phase 1 needs: distance and money |
| A state machine with `Performing`, `Deciding`, `OnJourney` and `AwaitingEntry` | `activity`, where `walk` is the journey | Deciding and entering take no time, so nobody is ever stored in those states |
| Groceries are paid when the shopping ends | On entry, as for meals | One rule for both, and a closing shop needs no special case |
| The followed citizen's last decision is recorded in PR 9 | In PR 13 | The inspector that shows it comes there |
| Scenario tests run with the audit always on | Long ones run without it | It is too slow for days of 100 people in CI (PR 7) |

## 6. Known limits

- **Everybody relaxes at home.** People go out only for work, school, meals and groceries.
- **Shops need no staff** to be open (D7).
- **A household without food and money** goes hungry until payday. It has no other effect.

## 7. Not included

Outings for fun, energy and leisure; the bus and the choice between walking and the bus (PR 10 and PR 11); habits,
friends and shared meals; showing any of it on screen (PR 12 and PR 13).
