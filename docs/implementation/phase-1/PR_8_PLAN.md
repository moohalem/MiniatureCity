# PR 8 implementation plan: a daily plan and hunger (M6)

**Status:** approved. The plan was merged in #37, and the owner gave the go for the code on 2026-12-24.

**Spec:** PHASE_1_PLAN M6 and PR table row 8; PHASE_1_ARCHITECTURE §6 and §8; ADR-034 (D5).

**Written against** `v3-development` at `b664c2b`, with PR 7 merged.

## 1. Goal

The citizens start to live, but still at home. They get up, eat when they are hungry, relax and go to bed. Each
night at 03:00 they plan the day that has just begun, including when to leave for work or school, and on a workday
they get up in time for that. They do not leave yet: going out and choosing come in PR 9.

## 2. The data

Three new sections in `packs/core` (version `0.5.0`), owned by `citizens`:

```jsonc
// Percent, where 100 is satisfied. `start` is the level at midnight, when a run begins.
"needs": { "hunger": { "start": 50, "urgent": 30 } },

// How fast hunger changes, in billionths per millisecond, and how long the activity takes if that is fixed.
"activities": {
  "sleep": { "hunger": -15 },
  "relax": { "hunger": -32 },                  // hungry about 6 hours after a meal
  "eat":   { "hunger": 400, "minutes": 30 }
},

"dayTemplates": {
  "getUp":   { "adult": "07:30", "student": "07:30", "retiree": "07:00" },   // on a day without work or school
  "bedtime": { "adult": "22:30", "student": "22:00", "retiree": "22:00" },
  "work": { "school": ["07:45", "15:45"], "office": ["08:30", "17:00"], "grocery": ["07:30", "15:30"],
            "general-store": ["09:30", "17:30"], "cafe": ["07:30", "15:30"] },   // by facility type
  "study": ["08:15", "15:15"],
  "morning": 60,   // minutes from getting up to leaving
  "early": 15,     // arrives 0 to this many minutes before the start
  "spread": 30     // getUp and bedtime are 0 to this many minutes later
}
```

- **Hunger is the only need so far.** Energy and leisure follow in PR 9, with the choices that read them.
- **Work and school are from Monday to Friday,** one shift per workplace. No approved document defines these hours
  yet. Shops stay open in the evening and at the weekend without staff, because staffed opening is deferred (D7).
- **Refused by the schema:** a missing entry, a rate that is not a whole number, a percentage that is not a whole
  number from 0 to 100, a window that does not end after it starts, and `minutes` below 1: a meal without duration
  would repeat forever within one instant.
- **Refused at the start of a run:** a citizen whose workplace has no working hours.

## 3. The domain

**State.** `citizen` gains these columns, and there is no new table:

| Column | Meaning |
| --- | --- |
| `activity`, `since` | what they are doing, and since when |
| `hunger` | the level at `since` |
| `getUp`, `leave`, `bedtime` | the plan for the day; `leave` is 0 without work or school |
| `wake` | the handle of the pending wake-up |

**Hunger** is a whole number from 0 to 10⁹. Nothing updates it over time. It is calculated when somebody asks, and
stored again only when the activity changes:

```
level(t) = level(since) + rate × (t − since), kept between 0 and 10⁹
```

This stays exact, however much time has passed. The function first calculates when the level reaches 0 or 10⁹. From
then on, the answer is that bound, and it multiplies only before that. The time at which hunger becomes urgent is
the distance divided by the rate, rounded up to a whole millisecond.

**The plan** for a day is made at 03:00 of that day:

- **On a workday:** `leave` = start of work or school − `mobility.walkTime(home, place)` − a random 0 to `early`,
  and `getUp` = `leave` − `morning`.
- **On another day,** and for retirees every day: `getUp` from the template plus a random 0 to `spread`.
- **`bedtime`** from the template plus a random 0 to `spread`.

The place of work comes from `economy.positionOf`, the school from the citizen's own row. A random 0 to `n` minutes is
`floor(rand × (60n + 1))` seconds, so both ends can occur. It is keyed by citizen and `dailyCounter(day, slot)`, with
slot 0 for `early`, 1 for `getUp` and 2 for `bedtime`.

**One wake-up.** Each citizen has exactly one pending event. After every change, it is set to the earliest of
these, and at the same time the upper one wins:

| Reason | When | What happens |
| --- | --- | --- |
| `plan` | the next 03:00 after now | makes the plan; the activity goes on |
| `activityEnd` | while eating: after 30 minutes | relax |
| `getUp` | while asleep, if `getUp` is later than `since`. An earlier one is from the old plan | relax |
| `bedtime` | while relaxing | sleep |
| `hungry` | while relaxing: when hunger reaches `urgent` | eat |

A time that has already passed counts as now, so somebody who finishes eating after bedtime goes to bed at once. The
reason is the event's `arg`.

**The first day** needs no special rule. `init` puts everybody to sleep at the `start` level with an empty plan, and
the first `plan`, on day 0 at 03:00, plans day 0.

**Requires** `facilities`, `economy` and now `mobility`. There are no new ports, messages or commands.

**Invariants.** The stored wake-up of every citizen is pending, and hunger is between 0 and 10⁹.

With the real homes and jobs, the reviewer's trial calculation gave 7 to 10 hours of sleep and 2 or 3 meals a day.
It used the same hours and hunger rates, and an `early` of 5 to 15 minutes.

## 4. Tests

1. **Schema** (`packages/citizens/test`): each refusal of §2.
2. **Hunger:** level and time to reach a limit, at the bounds, and with a rate of 0. Property test: for random
   rates and levels, the level is at or below the limit at the calculated millisecond, and not yet one before. With
   very large rates and times, the level is exactly 0 or 10⁹.
3. **The plan:** a workday, a weekend, a retiree; a run that starts on another day of the week; the smallest and the
   largest random number.
4. **The core pack is consistent:** every facility type with staff has working hours, and these and the school
   hours, minus `early`, lie within the opening hours on weekdays.
5. **The real district for 7 days** (`packages/sim-host/test`, real host). It runs without the ownership audit, which
   is too slow for days of 100 people in CI. Test 7 keeps the audit on:
   - everybody is asleep at 05:00 on Monday, and nobody leaves home;
   - everybody eats at least twice a day and sleeps 6 to 10 hours, both included. The first night does not count,
     because it starts at midnight, and neither does the one still running at the end;
   - on a workday, everybody gets up `morning`, the walk and 0 to `early` minutes before work or school starts;
   - exactly one wake-up per citizen: every minute, the invariants hold, so each stored wake-up is pending, and
     `sim.pendingEvents` is the same as after the start, so there is no second one. The number of events of the
     other domains does not change while nobody walks.
6. **Seeds:** the same seed gives the same hashes, another seed gives other days but the same people.
7. **Save, load and continue** in the middle of a meal on the first morning gives the same minute hashes as an
   uninterrupted run. This runs until 09:00, with the full audit.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. Corrections to the approved docs

Made in the same PR as this plan. ADR-034 gets a clarification for the first two rows, which the
owner accepted on 2026-12-24.

| Was | Now | Why |
| --- | --- | --- |
| Needs from 0 to 10⁶, with rates per second | From 0 to 10⁹, with rates per millisecond | The rates are the same numbers. Closing a shop by command can happen at any millisecond, and the arithmetic stays exact there too |
| Household supplies are a need with a rate, in PR 8 | Portions, counted in whole numbers, in PR 9 | A meal uses one portion, so nothing falls over time. Before anybody can shop, they would only run out |
| Energy and leisure in PR 8 | In PR 9 | Nothing reads them before |
| Planning at 03:00 plus a random delay | At 03:00 | 100 plans at once cost nothing. People still leave at different times, because of the walk and `early` |
| Working hours not defined; ARCHITECTURE §6.7 gives them to economy, as `shift(position, day)` | In `dayTemplates`, by facility type | Economy knows who works where, and facilities when a place is open. Only citizens use the hours, as part of their day. Listed as C15 in PHASE_1_ARCHITECTURE §14 |
| Table `agendaItem` | Three columns in `citizen` | A day has one night and at most one fixed duty |
| Citizens store where they are | They ask `facilities.placeOf` | It is known there already |

## 6. Known limits

- **Meals at home are free and never run out** until PR 9 adds portions and shopping.

## 7. Not included

Leaving home, choosing between activities, energy and leisure, lunch breaks, shopping and spending (PR 9); the bus in
the travel time (PR 11); night shifts, weekend shifts, part-time work and holidays; showing plans on screen (PR 12
and PR 13).
