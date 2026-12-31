# Phase 8 plan: the economy, and who arrives late

**State:** approved by the owner on 2026-12-29, after the reviews by ChatGPT: first the economy (points 1 to 7 of §10), then step 3, planned and actual arrival (point 8).
**Being built** since the owner's go of 2026-12-31. Phases 7 and 7.5 are accepted, and the plan was checked against both: nothing in it had to change. Their accepted deviations do not count here.

**In short**

- **The city already has an economy core:** accounts, wages, prices and purchases, since Phase 1. But the money does not go round. Shops pile it up, and retired people run out of it.
- **Phase 8 closes the circle** with a few fixed rules on payday, adds tickets for buses and trains, and shows the money of a family, a business and the city.
- **Stock and lorries are not part of it.** ChatGPT recommends to build them after 3.0, and this plan now follows that (§10, point 3). The design is kept in §12.
- **The city learns who arrives late.** For every journey it knows when somebody should arrive and when they do, whatever the reason is. Nothing reacts to it yet, but every later part can use it (§5.7).
- **Four steps, no new package, no new dependency.** Nothing here needs Phase 7.5.

| Asked by the governance | Where |
| --- | --- |
| 1 Objectives and outcomes | §1 |
| 2 Architecture and components | §2 |
| 3 Scope and exclusions | §3 |
| 4 Data and interfaces, saves | §4 |
| 5 Dependencies | §6 |
| 6 Speed and other limits | §7 |
| 7 Risks | §8 |
| 8 Acceptance and tests | §9 |
| 9 The steps | §11 |

## 1. Where we are, and what you get

### 1.1 What the economy does today

| | Today |
| --- | --- |
| Accounts | One for each household and each facility, and one for the world outside the city. Whole cents, and all balances together are always 0 |
| Payments | Every payment moves money from one account to another and is written down. None is ever removed |
| Wages | Every Friday at 12:00. What a business cannot pay comes from outside |
| Prices | Fixed: groceries, a meal, a drink, swimming. Parks are free |
| Decisions | People with less free money eat out less. Whoever cannot pay does not buy |
| Rides, driving, homes | Free |
| Shops | Never run out of anything |

### 1.2 What is wrong with it

Measured on `331645b` with seed 1, in the three large cities (10,000 people) and one town (1,000).

| Finding | Number |
| --- | --- |
| **Shops, cafés and pools only collect money** | They take in 1.2 to 1.3 million a week, and pay 0.23 million in wages. The rest stays in their accounts for ever |
| **Retired people have no income** | They live from their savings. In the town, half of the retired couples and singles have less than 35 left after 26 weeks |
| **So people go hungry** | In the same town, 1,234 times in 26 weeks, somebody had an empty stomach at 21:00 (one person on one evening counts as one) |
| **The list of payments grows without end** | 68,000 to 81,000 rows a week. A save grows by about 2 MB each week, from 6.8 MB after the first one. After 90 days that is about 30 MB |
| **Payday is one long event** | 77 to 119 ms in the container. For each business it looks at all jobs of the city |

**And the city does not know who is late.** When people set off, they choose a way by its time, and then this time is forgotten. A bus knows how late it is, but its passengers do not. The architecture planned for this (`plannedArrival` in `MOBILITY_SYSTEM.md`), and it was never needed until now.

Phase 3 reported the retired people and proposed to cure it here. Phase 9 needs an answer to the growing saves, because it runs 90 days.

### 1.3 What each step gives you

| Step | What you see |
| --- | --- |
| 1 The money goes round | Nobody runs out of money for food any more. Families pay rent, retired people get a pension, businesses have costs. The flat map and the 3D city look the same |
| 2 Tickets, and the money on the page | Rides cost something. A click on a person shows what the family earned and spent last week, a click on a shop shows what it earned, and the city has its own account |
| 3 Planned and actual arrival | A click on a person on the way shows when they should arrive, and how late they are. Nobody behaves differently yet |
| 4 The whole | The measurements and the report of the phase |

## 2. Architecture

No new engine, package or dependency. `economy` still imports no other domain (ADR-029).

| Component | What is new |
| --- | --- |
| `economy` | The rules of payday (§5.1), the companies, the city account, and a summary of the last week for each account |
| `mobility` | Says when somebody boards for the first time on a journey (§5.2). Keeps the planned and the actual arrival of each journey (§5.7) |
| `citizens` | Pays the ticket for the household, because only `citizens` knows who belongs to which one |
| `sim-host`, `apps/web` | The summary and the arrival in the answers to the page, and their texts |
| `facilities`, `world`, `worldgen`, `cityevents`, `presentation` | **None** |

**Four principles**

1. **Everything regular happens in one event, on payday.** No daily bills, no monthly calendar. So a rule costs nothing for the rest of the week.
2. **Money never blocks a life.** Nobody is left at a stop, loses their home or goes without school because of money. §5.6 says for each bill what happens when the money is missing.
3. **The numbers are data.** Wages, pensions, rents, costs and the ticket are in the `core` pack.
4. **Journey times belong to the journey, not to the economy.** `mobility` measures them for everybody, and knows nothing of who uses them.

## 3. Scope

**Essential for 3.0:** all four steps.

**After 3.0.** Some of these are in the roadmap or in `ARCHITECTURE.md` §6.7 today, so leaving them out is the owner's decision (§10, point 5):

| Left out | Why |
| --- | --- |
| **Stock, a warehouse and lorries** | The largest part, and the city works without it. It belongs to Phase 10+ of the roadmap, as its first piece of work on the economy (§12). Until then shops never run out of anything, as today |
| What lateness does to people: less pay, a bad mood, a missed appointment, a record at work or school | The owner wants the foundation first. §5.7 says where each of them can be added |
| Prices that change with demand (U6) | You would not see it, and it makes every balance harder to predict |
| Factories, production, trade between businesses | The city has no factory. Goods come from outside |
| Unemployment, looking for another job, wages by skill | Everybody has a job today. A change of jobs touches plans, school runs and traffic |
| Businesses that open, close or change their hours for lack of money | Fewer shops mean longer ways for everybody. It belongs to the growth of cities, after 3.0 |
| Loans, interest, taxes, moving house | Nothing in 3.0 shows the difference |
| Who owns a car depends on income | The incomes of families are nearly the same. The number of cars was set carefully in Phase 7 |
| Fuel for each kilometre | A fixed amount a week for a car, because the price does not change who drives |

**Out, by the owner's rules of 2026-12-29:**

- **Traffic mitigation:** other routes around a blocked street, and help for vehicles that are stuck. It is a capability of its own, and its scope is looked at separately. The roadmap names it under "Not placed yet". Step 3 only measures, so it can show later how much such a thing helps.
- Building and maintaining bus stops costs nothing here. No other part waits for it.
- Bus stations are not in 3.0.
- Nothing of Phase 7.5 is needed or built.
- Phase 7 stays as it is: concerts and car parks are free, and its events need no code for lateness.

## 4. Data and interfaces

| What | Change | Step |
| --- | --- | --- |
| `core` pack, `economy` | New: pension, child benefit, weekly cost of a car, running costs of each type of business in percent of its sales, the money in the till of a business and the reserve of a company, weekly cost of a line, and after how many weeks of income money is spent outside. The reserve becomes an amount for each person. Wages go up, because rent is paid from them | 1 |
| `core` pack, `households` | Each kind gets its rent in percent of its income. Retired people start with smaller savings, because they get a pension | 1 |
| Table `account` | One more column: the balance at the last payday. Five more accounts: the city and the four companies | 1 |
| Table `posting` | Keeps only the payments since the last payday. Its rows are used again | 1 |
| Table `week` (new) | One row for each account, one column for each kind of payment: the sums of the last full week. One more column counts unpaid bills, which are not payments. It replaces `LedgerDay` of `ARCHITECTURE.md` §6.7 | 1 |
| `economy`, `openHousehold` | Also gets the kind of the household, how many retired people and children it has, and whether it has a car | 1 |
| `economy`, new ports | `payFare(household)` and `lastWeek(...)` | 1, 2 |
| `mobility`, table `journey` | One more column: does this person have a ticket for this journey? It is cleared when they set off from a place, and **not when they set off again from a stop,** for example because a bus was full | 2 |
| `mobility`, message `boarded` | `{traveller, line}`, once for each person and journey | 2 |
| `city.citizen` | The last week of the household | 2 |
| New question `city.money` | The last week of one business, or of the city | 2 |
| `mobility`, table `journey` | Three more columns: `began`, `planned` and `arrived`. They stay until the next journey of this person begins. The column `end` of today is not enough, because the fire alarm of Phase 7 (#109) also sets it when somebody only comes out of a building | 3 |
| `mobility`, message `journeyArrived` | Also says when the journey began and when it should have ended. It also has the actual arrival, which is the time of the message | 3 |
| `mobility`, new port `journeyTimes(traveller)` | `{began, plannedArrival, actualArrival?}` of the journey they are on, or else of the last one | 3 |
| `city.citizen` | The same three times | 3 |

**Same result in every run.** All amounts are whole cents. Percentages are rounded once, down. Payday goes through households, businesses and companies in the order of their numbers. No rule here uses chance.

**Saves.** Each of the steps 1 to 3 changes what is saved, so older saves no longer load. The version of the `core` pack goes up each time, and the program then names the reason, as today: which pack has changed, and from which version to which. Criterion 13 tests this in each of the three steps.
There is no conversion of old saves, and the page still has no button for saving, so no city of yours gets lost. Because of the summary, a save stops growing after the first weeks.

## 5. The rules

### 5.1 Payday (step 1)

Every Friday at 12:00, in this order:

1. **Each business looks at what it sold** since the last payday. The payments are summed up at the end, after point 6: those of the week and those of this payday go into `week`, and their rows become free. *(Changed while step 1 was built. Before, the summing up came first, and the costs in a row did not belong to the sales in it.)*
2. **The city pays** pensions and child benefit.
3. **Businesses pay** their running costs (goods, energy and rent for the shop, as one percentage of the sales) and then the wages. Offices sell to customers outside the city, so the outside pays their wages, as today. The city pays those of the school.
4. **Companies.** All groceries are one company, and so are the general stores, the cafés and the pools. A shop that earned too little gets the missing money from its company, before it pays its wages. What a shop has too much goes to its company, and what the company has too much goes to its owners outside. §5.6 has the details.
5. **Households pay** their rent, and the cost of their car. The rent is a share of the income, so a family with little money pays little.
6. **Money that nobody needs:** whoever has more than six weeks of income spends the rest outside the city, for example for a holiday.

The city gets the tickets of step 2, and pays the school, the pensions, the child benefit and a fixed weekly cost for each line. A grant from outside covers what is missing.

**Why companies?** In the trial, the median shop earned well. But from the second week on, 9 to 25% of the shops, cafés and pools sold too little to pay their costs and wages, mostly the same ones each week. Without help they could not pay their six to twenty workers, and closing them would send people on longer ways.
The idea is not new: by `ARCHITECTURE.md` §6.7, one business may have several facilities.

**Two repairs of older flaws came with step 1.** *(Added while step 1 was built. The owner decided on 2026-12-31 not to accept the known misses of older criteria again.)*

- **Families with a small child buy groceries when fewer than 4 meals for each person are left,** and not only below 3 like everybody else (`lowWithChild` in the `core` pack). A small child only eats what the family has, and one parent often has to stay with them, so nobody may be free to shop on the last evening. Before, one child in each of four cities had one meal on a Wednesday, and in the small district with seeds 1 to 12, 27 of 160 households got their groceries after 20:00. Now no child has fewer than two meals, and it is 1 of 124.
- **83 instead of 80 of 100 households in a garden suburb have a car,** chosen by the owner. The criterion asks that at least 1% of the buses are late from 17:00 to 18:00, and garden suburbs 2 and 5 had 0.3 to 0.7%. Now they have 1.3 to 2.8%. With 85, one city had a parking space for only 94.997% of its cars, where 95% is asked.

### 5.2 Tickets (step 2)

1. **The moment is the one that exists:** `stopAt` in `mobility`, where people get on while there is room. Nothing about waiting, order, seats or refusal changes. **There is no second way to board.**
2. **One ticket for a journey.** Whoever changes lines, finds the next bus full, or gets off a bus that breaks down, does not pay again.
3. **1.50 for each person,** and free for children under 11. Older children pay, from the money of their family.
4. **Nobody is refused.** If the household has less than the price, the person rides without paying, and the page counts it.
5. **The price does not change who takes the bus.** People still decide by time. *Trial: with tickets, the number of rides in the second week differs by at most 0.5% from today.*

**The buses got a slightly tighter timetable with step 2,** for 26 km/h instead of 25 in the `cities` pack. *(Added while step 2 was built. Chosen by the owner on 2026-12-31.)* With tickets, a few households have less money for cafés, so a few people go other ways,
and garden suburb 2 had only 0.98% late buses at 17:00 in the rain (3 of 306 stops), where at least 1% is asked. Now the lowest of the garden suburbs with seeds 1 to 6 is 2.0%. A car more for 100 households would only have moved the miss to garden suburb 8.

How it goes: `mobility` sends `boarded`, `citizens` finds the household, and `economy` books the money. `ARCHITECTURE.md` §6.7 lets `mobility` pay directly, but `mobility` does not know households, and does not need to.

### 5.3 Stock and lorries

Not in this phase. The design is in §12.

### 5.4 What the page shows (step 2)

- **A person:** what the household has, and its last week: wages or pension, rent, car, food, cafés, tickets.
- **A shop, café or pool:** sales, wages, costs and what was left last week, and whether its company helped.
- **The city:** tickets, school, pensions, child benefit, lines, and the grant from outside.

All of it as text, as today. No charts, and no money above the buildings.

### 5.5 The trial

Throwaway code on `331645b`, outside of the repository. It had the rules of §5.1 and a ticket for each boarding, with these numbers:

| | Today | Trial |
| --- | --- | --- |
| Wage for a week, by type of business | 130 to 200 | 190 to 270 |
| Pension, child benefit | none | 180, and 30 for each child |
| Rent, in percent of the income | none | Families 20, retired people 25, all others 35 |
| Car, ticket | free | 25 a week, 1.50 |
| Running costs, in percent of the sales | none | Café 70, pool 40, grocery 35, general store 25 |
| Reserve | 250 for each household | 50 for each person, and the bills of a week |

| Result | |
| --- | --- |
| **Hunger,** six towns (two seeds of each character), 26 weeks | **Nobody** had an empty stomach at 21:00 on any evening. No household was without food and without money for it |
| **Balances,** the same towns | Between about 140 and 3,330 after 26 weeks. The upper end comes from rule 6 of §5.1 |
| **Large cities,** seed 1 of each, five weeks | Nobody hungry and all bills paid in the four weeks that were looked at (1, 2, 4 and 5) |
| **Payments** | 93,000 to 96,000 a week, about 30% more than today |
| **Payday** | 4 ms in the container with the jobs of each business looked up directly, instead of 77 to 119 ms |
| **Half of all wages and pensions,** one town, after eight weeks | Cafés sell about 90% less, groceries about 8% more. Some people go hungry then, so this is a test and not a city that anybody should get |

**The Reviewer repeated the trial** with other cities (three large ones with seed 3, a large garden suburb with seed 4 for 13 weeks, three towns with seed 5 for 26 weeks), and with one ticket for a journey. Nobody was hungry, and all bills were paid. About 14% of all boardings are a second one on the same journey, so tickets bring that much less than in the first trial.
Adding up and freeing the payments of a week took 7 to 15 ms in the container.

**Not tried:** the companies (the outside helped instead, and what each company would have was added up), the summary of the week in the real tables, saving and loading, most criteria of the earlier phases with these rules, rain, and Safari.

**Counted again for the review of ChatGPT,** now with an exact definition: a shop needs help in a week if its sales are smaller than its costs and wages. Eight large cities (garden suburb with seeds 1 to 6, grid city and old town with seed 3), weeks 2 to 4, of 150 shops, cafés and pools:

| | Need help in a week |
| --- | --- |
| All | 13 to 38, so 9 to 25% |
| Groceries | 4 to 17 of 40 |
| General stores | 7 to 22 of 50 |
| Cafés, pools | At most 1 of 50, and none of 10 |
| **Companies** | **None.** The smallest surplus of a company in a week was about 12,000 (the pools) |

The first week is different: it begins without customers of an earlier week, and in it three of the four companies needed money from outside in some of the cities.
**An earlier version of this plan said "at most 23%".** That count left out shops that lived from their savings of the week before. With this plan they have none, because the money goes to the company.

### 5.6 Accounts of the companies, and bills that cannot be paid

**A company is the `Business` of `ARCHITECTURE.md` §6.7,** with several facilities. There is no new kind of thing: a company is one more account, and the type of a shop says to which company it belongs. Offices and the school have no company.

| Question | Answer |
| --- | --- |
| Where do the sales go? | To the account of the shop, as today. It pays its own costs and wages |
| What does a shop keep? | After each payday the same small amount, its till. Everything above it goes to the company |
| Where is the reserve? | In the account of the company, up to a fixed amount. What is above it goes to the owners outside |
| In which order? | First the shops with enough money pay and hand over the rest. Then the company fills up the others, and they pay. The owners come last |
| How is it written down? | As ordinary payments, each with its own reason: *surplus* (shop to company), *support* (company to shop), *profit* (company to outside) and *funding* (outside to company). They add up in `week` like all others, for the shop and for the company |
| When does a shop count as "needs help"? | When it gets *support* in that week |
| When is a company solvent? | When it gets no *funding* in that week |

**Bills that cannot be paid.** There is no debt, and nothing is paid later.

| Bill | If the money is missing |
| --- | --- |
| Rent, and the cost of a car | The household pays what it has. The rest is forgiven |
| Ticket | The household pays nothing, and the ride is free |
| Food, a café, swimming | Not bought, as today. Criterion 3 makes sure that nobody goes hungry for it |
| Running costs of a business | Cannot happen, because they are a share of the sales of that week |
| Wages of a shop, café or pool | Always paid in full: by the shop, then its company, then the outside |
| A company without enough money | The outside gives the missing amount (*funding*), and the week counts as not solvent |
| Pensions, child benefit, school, lines | Always paid in full. The outside gives the city what is missing |

**So the sum stays 0.** Only money that really moves is a payment. A forgiven amount is no payment and changes no balance: it is only added to the column of unpaid bills in `week`. Money from outside is a payment from account 0, which has a balance like all others.

### 5.7 Planned and actual arrival (step 3)

**The rule is one sentence: when somebody sets off, the city writes down when they should arrive, and when they arrive, everybody who is interested hears both times.**

1. **The planned arrival** (`plannedArrival`) is the time that people already use when they choose between walking, the bus and the car: by the timetable, with an average wait at the lights, and with parking. It is not calculated in a new way.
2. **It is set once,** when they leave a place, and never changes on this journey, whatever happens on the way. Whoever finds the bus full, changes lines, or has to get off a broken bus sets off again from a stop, and **keeps the first planned time.** Otherwise the delay would disappear just when it happens. The ticket of §5.2 needs the same rule.
3. **The actual arrival** (`actualArrival`) is the moment when they stand at the door. It is empty until then. Whoever comes along with somebody, like a child with a parent, has the same times.
4. **Coming out of a building is no journey.** After a fire alarm people stand in front of the door, and that changes none of the three times. If they then go somewhere else, a new journey begins.
5. **Whoever is still on the way can be late already:** the planned time has passed, and they have not arrived. So people who are stuck are seen as well.
6. **The reason does not matter.** Only the journey is measured. A bus breakdown, a closed street or an accident needs no code here, and neither does an event that nobody has thought of yet.
7. **Nothing reacts to it in this phase.** The same people go to the same places at the same times as before (criterion 15).

8. **A journey that is given up has no actual arrival,** and nobody hears that it arrived. Today nobody gives one up: whoever has set off arrives at the door, even if the place is closed by then, and that counts as arrived. But from a stop, `mobility` would let somebody go to another place. Then the old journey is given up, and a new one begins with its own planned time. A later part that lets people turn back follows the same rule.

**Planned is not expected.** `MOBILITY_SYSTEM.md` names two times, and they stay two:

| | What it says | Changes on the way? | In this phase |
| --- | --- | --- | --- |
| `plannedArrival` | When they thought they would arrive, at the moment of setting off | Never | Yes |
| `expectedArrival` | When they will probably arrive, as things are now | Yes, with every delay and every new way | **Not built,** because nobody uses it yet. It may never overwrite `plannedArrival` |
| `actualArrival` | When they did arrive | Set once, at the door | Yes |

**How others use it**

| Who | How |
| --- | --- |
| `citizens`, and everything above it | Hears the message or asks the port. It knows the family, the job and the appointment, so it can tell what the delay means |
| `economy` | Through `citizens`, as for a ticket. For example, `citizens` could one day report that somebody missed an hour of work. `economy` still imports no other domain (ADR-029) |
| Transport and its events | `mobility` has the times itself. `cityevents` stays without any import, and needs none, because of rule 6 |
| The page | A person: *"Should arrive at 08:05, 12 minutes late"*. Below 10 minutes, it says nothing about being late. This limit is a number in the page, because no rule of the simulation uses it |
| The tests | Count the delays of a day, with and without an event (criterion 17) |

**Why no package for consequences?** Today there is one fact, the delay, and nobody who uses it. The message is already the general part: whoever wants a consequence listens to it. A package makes sense when several consequences exist that have something in common.

**What it does not say**

- **Not why somebody is late.** To see what an event did, the same city runs once with it and once without.
- **Not whether somebody is late for work.** People leave with some time to spare, so 10 minutes on the way can still be in time. `citizens` knows the shift, and can compare the two when a consequence needs it.
- **Not that an earlier delay is the cause.** A late journey and a late day are two different things, and this phase measures only the first. Each journey gets a new planned time. Whoever sets off late, because the journey before took too long, counts as in time on the next one. In the Reviewer's runs, this was so for 0 to 22 of 260 to 350 later arrivals. A consequence has to know this.

**The trial.** Throwaway code on `9b905bc` (Phase 7 with step 6), three large cities with seed 1, two days each. Then the same cities with bus breakdowns at up to 15 stops at 07:42 on the second day.

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Journeys in two days | 81,903 | 82,883 | 79,253 |
| More than 10 minutes late, on normal days | 280 | 35 | 111 |
| The same with the breakdowns | 636 | 232 | 376 |
| Journeys that took over 10 minutes longer because of the breakdowns | 360 | 183 | 283 |
| **Of these, seen as more than 10 minutes late** | **350 (97%)** | **181 (99%)** | **268 (95%)** |

- **Walks** end 1 to 2 minutes early on average, and never more than 2 minutes late in dry weather. **With a bus, a train or a car,** 95% arrive at most 4 to 8 minutes late. That is why "late" begins at 10 minutes: with 5 minutes, about 2% of all journeys in the grid city would be late on a normal day.
- **Repeated by the Reviewer** with seeds 3 and 4 of all three cities: 97 to 100% are seen, and at most 0.18% of all journeys are late on normal days.
- **The few that are not seen** had time to spare: they usually arrive earlier than planned.
- **Cost:** under 0.001 ms for each journey in the container.
- **Not tried:** saving and loading, the fire alarm and the concert of Phase 7, the closed street and the car accident (no such event exists), Safari. A run with rain had nobody on foot more than 5 minutes late.

The scripts and the results are outside of the repository, with those of §5.5.

## 6. Dependencies

| Phase | What matters |
| --- | --- |
| 1 The economy core | Stays, with its accounts and its rule that all balances together are 0 |
| 3 Citizens and facilities | Its known flaw, retired people without money, ends here. Staff, shifts and opening hours do not change |
| 4 Cars | Driving costs a fixed amount a week. Who drives does not change |
| 5 Public transport | The moment of boarding, for the ticket |
| **7 Order in the streets, and events** | **Phase 8 is built after Phase 7 is accepted.** A ticket and the planned arrival stay the same after the bus breakdown of step 6. Phase 7 gets no code for lateness. A fire alarm in a shop means fewer sales, and nothing more. No code of Phase 7 is needed |
| **7.5 Bus stops** | **None, in both directions.** Tickets are paid in the bus, not at the stop, and no code of Phase 8 asks what a stop looks like or where it is. The two phases can be built in any order. If they are built at the same time, both change numbers of the tests, so their pull requests are merged one after the other. **Whichever phase is finished last runs criterion 14 with the final places of the stops** |
| 9 Scale | The summary of the week makes the run of 90 days possible |
| After 3.0 | Prices, jobs, taxes and the growth of cities can use the accounts and the last week |

## 7. Limits

**All limits of Phases 3 to 7 stay, and there is no new exception.** The completed Phase 7 is what we compare with.

| | Limit | What is known |
| --- | --- | --- |
| Wake-up of a person | 95% at most 0.04 ms | 0.026 to 0.030 ms today. Tickets are not part of it. The budget needs one more value. Writing down the planned arrival takes under 0.001 ms |
| One day, 10,000 people | 10 s | 1.69 to 1.87 s today. In the trial, two weeks took about as long with the rules as without |
| Memory after a week | 250 MB | 85 to 122 MB today |
| **Payday (new)** | At most 20 ms on the M1 Pro | **Not yet shown.** In the container, 2 to 9 ms for the rules and 7 to 15 ms for the summary, so up to 24 ms together. Step 1 measures the whole event (below) |
| **Save after 90 days (new)** | At most 10% larger than after two weeks | Without the summary, about three and a half times as large |
| Save, load | 1 s, 2 s | |
| Picture in Safari, level High | The limits of Phase 7, and at most 1 ms slower than the completed Phase 7 | This phase draws no new kind of thing. The garden suburb has 83 instead of 80 cars for 100 households (§5.1), so step 4 measures it again |

**The measurement of payday.** One time for the whole event, from its start to its end: summing up, freeing the rows, the city, businesses, companies and households. In each of the three cities with 10,000 people, on the paydays of weeks 2 to 5, on the M1 Pro, and the slowest one counts. Step 1 is not merged above 20 ms. Step 2 measures it again, because tickets add payments.
If it is too slow, the payments are summed up every night instead of once a week, so that payday has only one day to add up. The limit stays.

The picture has no time to spare (report of the first half of Phase 7, #105). Phase 8 adds nothing to it.

## 8. Risks

| Risk | What we do |
| --- | --- |
| **The rules change the daily life a little,** and so the traffic. Some criteria have little room, above all the late buses at 17:00 | Step 1 first runs the week with six seeds of each large city. A criterion that fails goes to the owner, and its number does not change silently. **The city to watch is the garden suburb with seed 5.** The owner accepted it with 0.6% late buses, and in a trial with the new rules it had 0.3%. The test of the week leaves it out, so step 1 reports its number, and a lower one than 0.6% goes to the owner. In all other cities of that trial (garden suburb and grid city, seeds 1 to 6), the limit held. Rainy weeks were not tried, and garden suburb 2 already misses the limit there with 0.98% (#105) |
| **Some families run out of money in a city that nobody tried** | Criterion 3 counts it in many towns, over 26 weeks. The numbers are data, and rent follows the income |
| The program is wrong and money appears or disappears | The sum of all accounts is checked every hour in the tests, and each balance against the last payday and the payments since then |
| **The planned time is too optimistic or too careful,** so that normal days look late, or real delays are not seen | Criteria 16 and 17 measure both. The 10 minutes are one number |
| **Lateness grows into a system of its own** before anybody uses it | Step 3 adds two columns, two values in a message and one port. A consequence needs a new decision |
| **The scope grows towards a business game** | §3 says what stays out. Stock and lorries are already out |

## 9. Acceptance and tests

"Roadmap" names the criterion of `DEVELOPMENT_ROADMAP.md` that it comes from. **Bold parts change it.** The owner approved them on 2026-12-29 (§10).

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The sum of all accounts is 0 at every full hour of 30 days, and each balance equals that of the last payday plus the payments since then | A8-1 |
| 2 | In 30 days with 10,000 people, in each of the three cities with six seeds, in each week after the first payday: **a) all four companies are solvent, and b) at most 30% of the single shops, cafés and pools need help from their company** (both words as in §5.6). The report gives both numbers, and the share of shops that need help also for each type. *Trial: no company, and at most 25%, 38 of 150* | A8-2. **The 95% stays.** a) reads "business" as the company of §5.6, and with four of them 95% means all four. b) is an additional limit. **The owner approved both** (§10, point 2) |
| 3 | In 26 weeks, in towns of all three characters with six seeds each: nobody is hungry because the household has no money, and at most 1% of the bills stay unpaid. Rule 6 keeps every household below about six weeks of income, so the report says how much money it takes away | A8-2, "distress rate within band", now with numbers |
| 4 | With half of all wages and pensions, visits to cafés fall by at least 30%, and the share of groceries rises | A8-4 |
| 5 | Everybody of 11 or more pays exactly once for a journey with a bus or train, also with a change, a full bus at the start and at the change, and a bus that breaks down. Nobody is left behind for lack of money | new |
| 6 | With a ticket of 0, the rides are the same as before step 2: same people, lines and times | new |
| 9 | The page shows for a person, a business and the city the same sums as the payments of the week | new |
| 10 | The same seed gives the same result in Node and Chromium, and after saving and loading: just before and after a payday, and on a journey with a ticket | SD rules |
| 11 | All criteria and limits of earlier phases hold, with six seeds of each large city | |
| 12 | The limits of §7. For payday, the whole event on the M1 Pro, in both steps 1 and 2 | |
| 13 | In each of the steps 1 to 3: the version goes up, and a save of the version before is refused with a message that names the pack and both versions. A test loads such a save | SD rules |
| 14 | One scene with everything at the same stop and crossing: buses, a bus that has broken down, people who cross and people who get on. Nobody touches a vehicle, no vehicle stands in another one, on a zebra crossing or in the place of the bus, and everybody gets on | new |
| 15 | With step 3, everybody does the same as without it: same journeys, ways and times for a week, in all three cities | new |
| 16 | Every journey has a planned arrival. Every completed journey has an actual arrival, set when the person stands at the door of the place. A journey that is still going on has none yet, and one that is given up has none and sends no message `journeyArrived`. This also holds with a change, a full bus, a broken bus, rain, a car and a companion. A fire alarm or the end of a concert changes none of these times for somebody who only comes out. After setting off again from a stop to the same place, the planned time is the first one. The times of the message, the port and the page are the same, also after saving and loading on the way | new |
| 17 | The same city with and without bus breakdowns, in all three cities with three seeds: at least 90% of the journeys that take over 10 minutes longer are seen as more than 10 minutes late. On normal days, at most 1% of all journeys are. *Trial: 95 to 99%, and at most 0.35%* | new |
| 18 | Somebody whose planned time has passed counts as late before they arrive | new |

Criteria 7 and 8 were about deliveries and are in §12 now. The other numbers stay, so that older comments still fit. Criterion 14 has to hold with the final places of the stops before Phase 9 begins. So if Phase 7.5 is finished after Phase 8, it runs it again. The phase that brings the lorries adds them to this scene.

**Tests:** the rules of payday are pure functions with property tests: random households and businesses, no cent lost, never below 0. Small scenes for tickets: a change, a full bus, a family with a small child, no money. The long runs of criteria 2 and 3 run at night, as the week does.

### 9.1 Four objectives beside the criteria: early validation

Approved by the owner on 2026-12-31. They only test and measure, **and they are not criteria of Phase 8:** the 16 criteria above and their limits stay as they are, and none of these four can replace a missed one.

| # | Objective | Done when |
| --- | --- | --- |
| T1 | **An early run of 90 days** in each of the three large cities with 10,000 people, with random events and all invariants checked every hour | No invariant is broken. Saving on day 45, loading and going on gives the same state hash and the same numbers on day 90 as the run without a break. A second run gives the same hash. A failure names the city, the time and the broken rule, and for two runs that differ, the first minute where they do. The numbers of scenario 7 are reported against its limits |
| T2 | **Counting contacts every night,** with the scripts, cities, times and rules of the final count of this phase | The goals of Phase 7 stay (its criteria 3 and 3a), and the fire engines and the end of a concert (criterion 12) are counted too. A contact over the goal fails, also when it is old and known. An exception needs the owner's decision, with a name, a number and a phase, and is listed every time. The list starts empty. More contacts than in the last count, or a new kind, fail too. The last count is never a goal |
| T3 | **A nightly run that can be trusted** | Each red run of the last 15 has a cause and a repair, or a named open point. A job that never started counts as "not run", not as passed, and is repeated. The statistical test is explained without a wider limit. A stored speed baseline finds a slowdown built in on purpose, with the limit of 10% as today, and a new baseline needs a stated reason. No test gets smaller or is left out |
| T4 | **15,000 people on the M1 Pro,** as one more size in the benchmark only, measured like 10,000 | Time for a day, slowest hour, memory after a week, saving, loading and creating are reported for all three cities, beside the targets for 10,000 people. Nothing is made faster without the owner's decision |

- **They prove nothing for the release.** Phase 9 proves A9-1 to A9-4 again, in full and on the final code.
- **They do not hold up the phase.** The repairs, counts and measurements of step 4 come first. What is not ready when the report goes to the internal review goes back to Phase 9 by name, with what is known so far.
- **If one of them finds a fault:** a broken criterion of Phase 8 is repaired in Phase 8. For anything else, the owner decides.
- **Building them needs a separate go by the owner.** They are one pull request with tests and measurements only, and get their own section in the report.

## 10. What the owner decided

**Points 1 to 7** were approved on 2026-12-29 as they stand here. Point 8 was approved later on the same day. The alternatives were not chosen.

1. **The rules of payday** (§5.1): pension, child benefit, rent as a share of the income, a fixed cost for a car, and one percentage for the costs of a business. *Alternative:* only a pension and the summary of the week. It cures the hunger, but shops go on piling up money, and there is little to look at.
2. **Shops of one kind are one company** (§5.1, criterion 2). The roadmap asks for 95% of the *businesses* to be solvent. In the trials, only 75 to 91% of the single shops, cafés and pools needed no help in a week. **So the 95% would fail if every single shop counted as a business. It stays in the roadmap, and this plan reads "business" as the company** (§5.6).
   **You should know:** the four companies earn far more than their weak shops lose, so this part of the criterion will hardly ever fail. That is why criterion 2 also has a limit for single shops: at most 30% may need help. **This limit comes in addition to the 95% and does not replace it. Its number is new.**
   The trial had up to 25%, so 30% leaves a little room. An earlier version of this plan proposed 25%, but an exact count shows that this has no room at all (§5.5).
   *Alternatives:* a lower number for single shops, without companies; or smaller costs for weak shops. The second one is not enough: in a garden suburb (seed 3), 12 of 150 shops could not pay their wages even with no other costs at all.
   The same 95% stands in scenario 7 of `ARCHITECTURE_VALIDATION.md`, which **the release of 3.0 has to pass** (A9-2). So your answer changes that too.
3. **Stock and lorries wait until after 3.0.** ChatGPT recommends this, to keep the phase small, and the plan follows it. They go to Phase 10+ of the roadmap (§12). This changes:

   | | Then |
   | --- | --- |
   | A8-3, 98% of the deliveries in time | No condition for Phase 8 or for the release of 3.0. It moves to Phase 10+ with the same 98% |
   | Scenario 7, which **the release of 3.0 has to pass** (A9-2) | The half about deliveries goes. The other half, solvent businesses, stays |
   | `PROJECT_OVERVIEW.md` §3.1 | Stock and deliveries move out of the scope of 3.0 |

   *Alternative:* build them in Phase 8 as a step of their own after step 2, as an earlier version of this plan proposed. It is the only part of the economy that is visible in the streets.
4. **The ticket** (§5.2): 1.50 for a journey, free for small children, nobody refused, and no effect on who takes the bus. *Alternative:* people also weigh the price. That changes the numbers of riders that Phase 5 was built for.
5. **What waits until after 3.0** (§3). The roadmap has price adjustments (U6), production, costs for each kilometre and staffing in this phase today.
6. **Older saves no longer load** after the steps 1 and 2 (§4).
7. **Hills, a river or coast, and bridges.** They are in the scope of 3.0, but no phase has them. They do not belong to the economy, and this plan does not include them. *Recommended: after 3.0.* They change streets, buildings, stairs, car parks and the whole picture, which has no time to spare.
   *Alternative:* a phase of their own between Phases 8 and 9. This point can also wait. It holds up nothing in Phase 8.

8. **Planned and actual arrival** (§5.7, step 3, criteria 15 to 18). The owner has given the direction: in addition to the economy, usable by all systems, without social consequences, without traffic mitigation, and without more work in Phase 7.
   **You should know:** you asked for a general consequences system that starts with tracking. This plan builds only the tracking. The system itself comes with the first real consequence, because until then it would be empty. This was approved:
   - **It is a part of `mobility`,** with a message and a port, and not a package for consequences. *Alternative:* a package of its own now, with one fact to pass on.
   - **"Late" begins at 10 minutes** on the page and in the criteria. Other systems get the exact times and can choose their own limit.
   - **It does not say why somebody is late.** *Alternative:* each event marks the journeys that it touches. Then every new event needs code for it, and a delay that spreads through the traffic is still not found.
   - **A third version of the saves,** as for the steps 1 and 2.

**Already changed together with this plan:** the scope and the criteria in the roadmap, scenario 7 in `ARCHITECTURE_VALIDATION.md`, and points 3 and 7 in `PROJECT_OVERVIEW.md`. A8-3 is now a criterion of Phase 10+, and no condition for the release of 3.0.
**The first pull request of step 1 records the rest:** the ADR below, §5 (rule 2), §6.7 and U6 in `ARCHITECTURE.md`, the labour market in the text of scenario 7, and §10 of `CITIZEN_SYSTEM.md` (monthly rent, taxes, costs for each kilometre). Step 3 adds its rule to `MOBILITY_SYSTEM.md`, and corrects §11.2 of `CITIZEN_SYSTEM.md`, which describes consequences of lateness that come later.
There is no `ECONOMY_SYSTEM.md`. This plan, the ADR and the README of the package take its place, so that nothing is written twice.

### Draft of the decision record (the next free number, 047 today)

> **The economy: one payday, companies, and tickets at the moment of boarding**
>
> **Status.** Proposed.
>
> **Context.** Money comes from outside to workers, goes to shops and stays there. Retired people have no income. The list of payments grows without end. The documents describe a much larger economy, with leases, production, dynamic prices and a labour market.
>
> **Decision.** 1. All regular payments happen in one event on Friday at 12:00. Then the payments of the week become one row of sums for each account.
> 2. The city is an account of its own. It gets the tickets, and pays the school, pensions, child benefit and the lines.
> 3. Shops of one type are one company with an account of its own. It helps its weak shops. The outside helps a company, never a single shop. Unpaid bills are forgiven and counted, and there is no debt. 4. Prices are fixed. 5. A ticket is for a whole journey and is paid when people board. Nobody is refused.
> 6. Money never takes somebody's home, ride or school away. 7. Stock and deliveries come after 3.0.
> 8. `mobility` keeps the planned and the actual arrival of each journey, and tells everybody. The planned one never changes, and a journey that is given up has no actual one. It does not know the reason, and nothing reacts to it yet.
>
> **Alternatives.** The economy of `ARCHITECTURE.md` §6.7 in full; bills on different days; every shop on its own; tickets that change who takes the bus.
>
> **Consequences.** `economy` still imports no other domain. Old saves no longer load. Details of single payments are gone after a week. Dynamic prices, production and a labour market can come after 3.0.

## 11. The steps

One pull request each. ChatGPT reviews this plan before anything is built, and audits the finished phase after step 4. The steps between are built, reviewed, tested and merged by Claude, without another approval. The owner approves the plan, decides about exceptions, and accepts the phase.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 The money goes round** | §5.1, the summary of the week, the faster payday, the new numbers in the pack, and the ADR | First the week with six seeds. Then criteria 1 to 4, 10, 11 and 13, the save of 90 days, and **the whole payday in at most 20 ms on the M1 Pro** (§7) |
| **2 Tickets, and the money on the page** | §5.2 and §5.4 | Criteria 5, 6, 9, 10 and 13, and payday again |
| **3 Planned and actual arrival** | §5.7 | Criteria 10, 11, 13 and 15 to 18 |
| **4 The whole** | 90 days in each large city, the measuring runs, the report of the phase | All of §9. Then work stops for the review of the phase |

**The order.** Step 1 comes first, because tickets need families that can pay them. Step 2 changes nothing in the picture of the city. Step 3 needs neither money nor tickets. It comes after step 2 because both need to know where a journey begins, and it could also come first. After each step, the city works.

**Size:** S, instead of the M in the roadmap. Step 1 has the most numbers to get right. Step 3 is the smallest one.

## 12. For later: stock and lorries

**Not part of Phase 8.** It belongs to Phase 10+ of the roadmap, after the release of 3.0, and gets a plan of its own then. This is what we know already, so that nobody has to find it out again.

1. **Each shop and café has goods for a number of visits,** twice its busiest day. *The busiest days in the trials had 125 visits in a grocery, 53 in a general store and 298 in a café. That is far more than on 95% of the days (at most 47, 24 and 207), so the maximum counts.*
2. **Every morning at 09:00, after the rush hour, lorries leave the warehouse** and fill up all shops and cafés, also at the weekend. Each lorry has a tour of up to ten stops, always to the nearest one that is left, and stands five minutes at each.
   General stores open at 10:00 at the weekend. That does not matter: goods can be delivered to a closed shop.
   *Counted in six cities with the drive times of today: 14 lorries for 140 shops and cafés. The tours take 89 to 170 minutes, so the lorries are back before 12:00.*
3. **A lorry drives like a car:** the same streets, lights and lines. There are two models: the bus, which already waits at lights and in lines, stops and drives on, and the fire engine of Phase 7 step 7, which drives from a building to a place and back but does not wait. The work begins with a short comparison of the two. If the bus is closer, it needs less of Phase 7. A lorry has no crew among the citizens, as buses have none.
   **It stands at the side of the street near the shop,** clear of bus stops, zebra crossings, stairs and ways into car parks. The place of a bus stop comes from the one function that already calculates it, `stopBeside` in `mobility`. Phase 7.5 keeps it in one function too, and corrects the places there. So lorries follow the stops, and neither phase waits for the other.
4. **A shop without goods** is left out when people choose where to go. Whoever arrives and finds nothing decides again, as in front of a closed shop.
5. **Goods are paid when they arrive.** Then they are no longer part of the percentage of §5.1.

On a normal day, nobody finds an empty shop. You see it only if deliveries fail.

**Its criteria:** at least 98% of the deliveries of a day arrive before 13:00, on days without events (A8-3). On a day without any delivery, everybody still finds food. The scene of criterion 14 holds with lorries in it, and the contact counts and the criteria for noon of Phase 7 hold too. The picture is measured in Safari in turns with the version before.
**What it touches:** a table for the stock in `economy`, the lorries in `mobility`, one empty lot for the warehouse in the generated cities, and the version of the saves.
