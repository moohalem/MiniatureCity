# PR 8 implementation plan: needs and a daily plan (M6)

**Status:** in review. No code before the review and the owner's go.

**Spec:** PHASE_1_PLAN M6 and PR table row 8; PHASE_1_ARCHITECTURE §6 and §8; ADR-034 (D5).

**Written against** `46403c1` and the approved PR 7 plan. It is checked against the PR 7 code before it is merged.

## 1. Goal

The citizens start to live, but still at home. They get up, eat when they are hungry, relax and go to bed. Every
night around 03:00 each of them plans the day that has just begun, including when to leave for work or school.
On a workday they get up in time for that. They do not leave yet: going out and choosing come in PR 9.

## 2. The data

Three new sections in `packs/core` (version `0.5.0`), owned by `citizens`.

**`needs`.** Three needs from 0 to 100%, where 100% is satisfied. `start` is the level at midnight, when a run
begins and everybody is asleep. When hunger falls to `urgent`, a citizen eats. The other two needs get such a level
in PR 9.

```jsonc
"needs": { "energy": { "start": 35 }, "hunger": { "start": 50, "urgent": 30 }, "leisure": { "start": 80 } }
```

**`activities`.** How fast each need changes, in billionths per millisecond, and how long the activity takes if
that is fixed. `work`, `study` and `shop` follow in PR 9, when somebody does them.

| Activity | `energy` | `hunger` | `leisure` | `minutes` | In words |
| --- | --- | --- | --- | --- | --- |
| `sleep` | 30 | −15 | 0 | | from 0 to 100% energy in about 9 hours |
| `relax` | −14 | −32 | 30 | | hungry about 6 hours after a meal |
| `eat` | −14 | 400 | 10 | 30 | |

**`dayTemplates`.** This is also where working hours are defined, which no approved document does so far:

```jsonc
"dayTemplates": {
  "getUp":   { "adult": "07:30", "student": "07:30", "retiree": "07:00" },   // on a day without work or school
  "bedtime": { "adult": "22:30", "student": "22:00", "retiree": "22:00" },
  "work": { "school": ["07:45", "15:45"], "office": ["08:30", "17:00"], "grocery": ["07:30", "15:30"],
            "general-store": ["09:30", "17:30"], "cafe": ["07:30", "15:30"] },   // by facility type
  "study": ["08:15", "15:15"],
  "morning": 60,       // minutes from getting up to leaving
  "early": [5, 15],    // arrives this many minutes before the start
  "spread": 30         // getUp, bedtime and planning are 0 to this many minutes later
}
```

- **Work and school are from Monday to Friday,** one shift per workplace. Shops stay open in the evening and at
  the weekend without staff, because staffed opening is deferred (D7).
- **Every start is at least 15 minutes after opening,** so nobody who comes early stands at a closed door.
- **Refused by the schema:** a missing need or activity, a rate that is not a whole number from −10⁹ to 10⁹, a
  percentage that is not a whole number from 0 to 100, a window that does not end after it starts, a bedtime before `getUp`, `early` in
  the wrong order, and a meal too small to bring hunger from 0 to above `urgent`.
- **Refused at the start of a run:** a citizen whose workplace has no working hours.

## 3. The domain

**State.** `citizen` gains the current `activity`, the three needs, `since` (when they were last calculated) and
`wake` (the handle of the pending wake-up). A new table `agenda` has one row per citizen with the times of the
day's plan: `getUp`, `leave`, `dutyStart`, `dutyEnd` and `bedtime`. Without work or school that day, `leave`,
`dutyStart` and `dutyEnd` are 0. Its column `nextDay` is the next day that gets a plan, so no day can be skipped.
Rows are never freed.

**The first day** follows the same rule as every other. `init` puts everybody to sleep at the `start` levels, sets
`nextDay` to 0 and schedules the first `plan`. That event, on day 0 at 03:00 plus its random delay, plans day 0 and
sets `nextDay` to 1. `init` makes no plan itself.

**Needs** are whole numbers from 0 to 10⁹. Nothing updates them over time. A level is calculated when somebody
asks:

```
level(t) = level(since) + rate × (t − since), kept between 0 and 10⁹
```

The three levels are stored again only when the activity changes. The time at which a level reaches a limit is the
distance divided by the rate, rounded up to a whole millisecond.

All of this stays exact, however much time has passed. `level(t)` first calculates when the level reaches 0 or 10⁹.
From then on, the answer is that bound. It multiplies only before that, when the result is still between the two.

**The plan for day `d`** is made on day `d` at 03:00 plus a random delay:

- **On a workday:** `leave` = start of work or school − `early` − `mobility.walkTime(home, place)`, and
  `getUp` = `leave` − `morning`.
- **On another day,** and for retirees every day: `getUp` from the template plus a random delay.
- **`bedtime`** from the template plus a random delay.

The place of work comes from `economy.positionOf`, the school from the citizen's own row.

**The random numbers** are whole seconds, keyed by citizen and `dailyCounter(d, slot)`, where `d` is the day being
planned. Each is `from + floor(rand × (to − from + 1))`, so both ends can occur:

| Slot | For | From | To |
| --- | --- | --- | --- |
| 0 | planning | 0 | `spread` |
| 1 | `early`, on a workday | first value of `early` | second value |
| 2 | `getUp`, on another day | 0 | `spread` |
| 3 | `bedtime` | 0 | `spread` |

They are what makes two days or two seeds differ. A number that is not needed on a day is not drawn, which changes
none of the others.

**One wake-up.** Each citizen has exactly one pending event. After every change, it is set to the earliest of
these, and at the same time the upper one wins:

| Reason | When | What happens |
| --- | --- | --- |
| `activityEnd` | while eating: after 30 minutes. Nothing else interrupts a meal | relax |
| `plan` | the planning time of `nextDay` | makes the new plan; the activity goes on |
| `getUp` | while asleep, if `getUp` is later than when they fell asleep. An earlier one is from the old plan | relax |
| `bedtime` | while awake | sleep |
| `hungry` | while relaxing: when hunger reaches `urgent` | eat |

A time that has already passed counts as now. Somebody who finishes eating after bedtime therefore goes to bed at
once. The reason is the event's `arg`.

**Requires** `facilities`, `economy` and now `mobility`. There are no new ports, messages or commands.

**Invariants.** Every citizen has a pending wake-up, and every level is between 0 and 10⁹.

A trial calculation outside the repository, with walks of up to 22 minutes, gave 6.4 to 10 hours of sleep and 2 or
3 meals a day. On workdays, about 4 of 5 people were hungry between 11:30 and 14:00. This matters for the lunch
break that PR 9 has to produce.

## 4. Tests

1. **Schema** (`packages/citizens/test`): each refusal of §2.
2. **Needs:** level and time to reach a limit, at the bounds, and with a rate of 0. Property test: for random
   rates and levels, the need is at or below the limit at the calculated millisecond, and not yet one before. With
   rates of ±10⁹ and the longest possible time, the level is exactly 0 or 10⁹.
3. **The plan:** a workday, a weekend, a retiree; Friday to Monday; a run that starts on another day of the week;
   times in order; the smallest and the largest random number for each slot. The first `plan` event plans day 0, and
   every day gets exactly one plan.
4. **The core pack is consistent:** every facility type with staff has working hours, and these and the school
   hours, minus `early`, lie within the opening hours on weekdays.
5. **The real district for 7 days** (`packages/sim-host/test`, real host, full audit):
   - everybody is asleep at 05:00 on Monday, and nobody leaves home;
   - everybody sleeps 6 to 10 hours, both included, and eats at least twice a day. The first night does not
     count for sleep, because it starts at midnight, and neither does the one still running at the end;
   - on a workday, everybody with work or school gets up `morning`, the walk and 5 to 15 minutes before it starts;
   - exactly one wake-up per citizen: every minute, the invariants hold, so each stored wake-up is pending, and
     `sim.pendingEvents` is the same as after the start, so there is no second one. The number of events of the
     other domains does not change while nobody walks.
6. **Seeds:** the same seed gives the same hashes, another seed gives other days but the same people.
7. **Save, load and continue,** during the planning at 03:10 and in the middle of a meal, gives the same minute
   hashes as an uninterrupted run.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. Corrections to the approved docs

Made in the same PR as this plan. ADR-034 gets a clarification for the first two rows. The owner decides on it
in their own words before this PR is merged.

| Was | Now | Why |
| --- | --- | --- |
| Needs from 0 to 10⁶, with rates per second | From 0 to 10⁹, with rates per millisecond | The rates are the same numbers. Closing a shop by command can happen at any millisecond, and the arithmetic stays exact there too |
| Household supplies are a need with a rate, in PR 8 | Portions, counted in whole numbers, in PR 9 | A meal uses one portion, so nothing falls over time. Before anybody can shop, they would only run out |
| Working hours not defined; ARCHITECTURE §6.7 gives them to economy, as `shift(position, day)` | In `dayTemplates`, by facility type | Economy knows who works where, and facilities when a place is open. Only citizens use the hours, as part of their day. Listed as C15 in PHASE_1_ARCHITECTURE §14 |
| Table `agendaItem` | Table `agenda`, one row per citizen | A day has one night and at most one fixed duty |
| Citizens store where they are | They ask `facilities.placeOf` | It is known there already |

## 6. Known limits

- **Meals at home are free and never run out** until PR 9 adds portions and shopping.
- **Leisure stays high,** because nobody works yet.

## 7. Not included

Leaving home, choosing between activities, lunch breaks, shopping and spending (PR 9); the bus in the travel time
(PR 11); night shifts, weekend shifts, part-time work and holidays; showing needs and plans on screen (PR 12 and
PR 13).
