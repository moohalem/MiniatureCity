# @cityscape/citizens

L2 domain for people (PHASE_1_ARCHITECTURE.md §5.2, §6). When a run starts, every household gets a home and its
savings, every student a school seat and every adult a job. Some households have a car. Then they live: they plan the day at 03:00, go to work
and school, eat when they are hungry, buy groceries, go out in their free time, relax at home and sleep.

| File | Contents |
| --- | --- |
| `households.ts` | The schema of the `households` section of `packs/core`: kinds of household, and how many of each |
| `day.ts` | The schemas of `needs`, `activities` and `dayTemplates`, and the plan of a day |
| `leisure.ts` | The schema of the `leisure` section, when an outing starts, and who is free for it |
| `hunger.ts` | The level of a need at some time, and when it reaches a limit |
| `choice.ts` | The schemas of `portions` and `choice`, and the choice of a place for a meal or groceries |
| `ports.ts` | What others may ask: how many citizens there are, and how one of them is doing |
| `people.ts` | The tables, the data, and what can be asked about somebody: their family, work, friends, outing, and how long a way takes them |
| `settle.ts` | The creation of the people: homes, cars, schools and jobs |
| `plan.ts` | What everybody plans at 03:00 |
| `citizens.ts` | The domain, and what people decide during the day: `decide`, `arrive` and `setWake` |

Things to know:

- **Order matters.** Families with small children choose first, because the rule for the jobs of parents leaves them fewer. Otherwise, households
  choose in the order of the data, so earlier ones get nearer schools and jobs.
- **`config.domains.citizens.householdLists`** says how many times the household list is used, one after the other. Without it,
  once. 0 means that nobody lives in the city. **`cars`** beside it says how many of 100 households have a car; without it, none has.
- **Every shift gets somebody first.** As long as a business has a shift without anybody, only such businesses count, because
  a place without staff does not open.
- **People work on the days of their shift.** Weekend shifts are also for holidays. A late shift does not change when they get up.
- **Homes take turns:** each household moves into the next home, in world order, that has room for all of it.
- **Where people work:** anywhere in a generated city, and in the district at the nearest place with a vacancy.
- **Nearest,** for school and work, is a straight line between the first entrances. Ties go to the lower facility index.
- **Little is random when the people are created:** only who has a car, and where people of a generated city look for work. Their daily plans depend on the seed too.
- **One wake-up each.** After every change, a citizen's only event is set to the first thing that happens next.
- **Hunger is calculated, not updated.** The table holds its level at `since`, when the current activity began.
- **`decide` is the only place** that says what comes next. It either starts an activity that lasts, or a journey.
- **At most one outing a day,** planned at 03:00 with the plan of the day. The row of `outing` counts only while `out` is not 0.
  Somebody who cannot set off in time, is not let in or cannot pay stays without one that day.
- **Shared outings:** whoever plans one is the `host`, and all who come have a row in `outing` with the same host. Somebody who has a
  plan already makes none. Friends (`friendsOf`) are neighbours in a circle of one workplace, school or square of 400 m, and are not saved.
- **A family goes out as a whole:** `partyAt` says who is here for the same outing. The first of them who decides takes all along,
  and `arriveTogether` lets everybody in, or all go home. They do not wait in the queue. Small children need a parent among them.
- **A new activity for free time is only data:** `activities`, `leisure`, and a facility type that offers it, with its price.
  The numbers of the activities follow their order in the pack.
- **People choose among the 12 nearest places** of where they belong now, on foot; for groceries, among the 12 nearest that are open. They go out to eat or shop only if they are
  back before they have to leave again, and they eat before they leave for a park or a pool.
- **If a place is full,** they wait in front of it for 15 minutes at most (`queue`), and then choose again without it.
- **Small children** (`child`) never leave a building without a parent, and are never at home without one. The parent whose work
  starts latest takes them to school (`take`), and the one whose work ends earliest leaves work to fetch them (`fetch`). Until
  then they stay in the school, also if it closes. `escort` has these rules, `decideChild` what a child does alone, and `isNeeded`
  says when a parent cannot go out.
- **Jobs of parents:** they do not both work on days off, and one starts after the children are at school.
- **A car** belongs to the first grown-up of the household, and nobody else drives it. Drivers look for work in the whole city, in a random order of
  the businesses, and everybody else near home.
- **They drive** if it saves at least five minutes compared with walking (`mustSave` in the section `traffic`), and always to go home if the car stands
  elsewhere. So every car is at home at night. The plans of 03:00 count with the time by car on empty streets, and a jam can make people late.
- **A jam never leaves a small child alone:** at the time for work, a parent whose children have nobody else at home stays, and looks again five
  minutes later (`waitForParent`). `leave` has to move. Otherwise two parents who both have to go would wait for each other.
- **After a fire alarm,** all leave within two minutes, each family together. Workers wait at the door, look again every five minutes and go back in. Visitors go on
  with their day.
- **A concert in a park** is one more place for an outing. Of those who plan an outing, `leisure.event` of 100 choose it, if it is at most 30 minutes away: alone, with family or
  with friends, by the same rules as any other outing. They come over the 20 minutes before it begins, and a group leaves together.
- **Everybody else takes a bus or a train** if `options` offers a ride. If it is full, they compare again from the stop.
  The activity is `walk` during the whole journey, also while they wait, ride and drive.
- **The base** is work or school during its hours, the walk there included, and home otherwise. People eat their own
  food there. Everywhere else they are visitors and pay on entry.
- **If somebody does not fit,** the run does not start, and the error names the household.
- **Stored elsewhere:** jobs and money in `economy`, and who is inside a building in `facilities`.

The tests with the real host are in `packages/sim-host/test`, in `citizens.test.ts`, `daily-life.test.ts`,
`living-day.test.ts`, `free-time.test.ts`, `children.test.ts`, `outings.test.ts`, `drivers.test.ts` and `week.test.ts`, because a domain may not import `sim-host`.
