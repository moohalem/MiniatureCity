# Phase 8 plan: the economy

**State:** proposed on 2026-12-29. ChatGPT has reviewed it once, and its points are worked in. It waits for the owner's approval. **Nothing is built.** Building needs three things: Phase 7 is accepted, the owner has approved this plan, and the plan is checked once more against the finished Phase 7.
**§10 lists what the owner decides.**

**In short**

- **The city already has an economy core:** accounts, wages, prices and purchases, since Phase 1. But the money does not go round. Shops pile it up, and retired people run out of it.
- **Phase 8 closes the circle** with a few fixed rules on payday, adds tickets for buses and trains, and shows the money of a family, a business and the city.
- **Shops get stock, and lorries bring it.** This is the part you see in the streets, and also the largest one. It is a step of its own that can be left out.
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

Phase 3 reported the retired people and proposed to cure it here. Phase 9 needs an answer to the growing saves, because it runs 90 days.

### 1.3 What each step gives you

| Step | What you see |
| --- | --- |
| 1 The money goes round | Nobody runs out of money for food any more. Families pay rent, retired people get a pension, businesses have costs. The flat map and the 3D city look the same |
| 2 Tickets, and the money on the page | Rides cost something. A click on a person shows what the family earned and spent last week, a click on a shop shows what it earned, and the city has its own account |
| 3 Stock and lorries (may be left out) | Lorries leave a warehouse in the morning and stop at shops and cafés. A click on a shop shows how much it has left |
| 4 The whole | The measurements and the report of the phase |

## 2. Architecture

No new engine, package or dependency. `economy` still imports no other domain (ADR-029).

| Component | What is new |
| --- | --- |
| `economy` | The rules of payday (§5.1), the companies, the city account, a summary of the last week for each account, and later the stock |
| `mobility` | Says when somebody boards for the first time on a journey (§5.2). Later: the lorries (§5.3) |
| `citizens` | Pays the ticket for the household, because only `citizens` knows who belongs to which one. Later: leaves out shops without stock |
| `sim-host`, `apps/web` | The summary in the answers to the page, and its texts |
| `worldgen` | Step 3 only: one empty lot becomes the warehouse |
| `facilities`, `world`, `cityevents` | **None** |
| `presentation` | Step 3 only: the lorry and the warehouse |

**Three principles**

1. **Everything regular happens in one event, on payday.** No daily bills, no monthly calendar. So a rule costs nothing for the rest of the week.
2. **Money never blocks a life.** Nobody is left at a stop, loses their home or goes without school because of money. §5.6 says for each bill what happens when the money is missing.
3. **The numbers are data.** Wages, pensions, rents, costs and the ticket are in the `core` pack.

## 3. Scope

**Essential for 3.0:** steps 1, 2 and 4.

**In 3.0 in a small form, as a step that can go:** step 3. "Stock and restocking via freight deliveries" is in the scope of 3.0 (`PROJECT_OVERVIEW.md` §3.1), and it is the only part of the economy that is visible in the streets. But the city works without it (§10, point 3).

**After 3.0.** Some of these are in the roadmap or in `ARCHITECTURE.md` §6.7 today, so leaving them out is the owner's decision (§10, point 5):

| Left out | Why |
| --- | --- |
| Prices that change with demand (U6) | You would not see it, and it makes every balance harder to predict |
| Factories, production, trade between businesses | The city has no factory. Goods come from outside |
| Unemployment, looking for another job, wages by skill | Everybody has a job today. A change of jobs touches plans, school runs and traffic |
| Businesses that open, close or change their hours for lack of money | Fewer shops mean longer ways for everybody. It belongs to the growth of cities, after 3.0 |
| Loans, interest, taxes, moving house | Nothing in 3.0 shows the difference |
| Who owns a car depends on income | The incomes of families are nearly the same. The number of cars was set carefully in Phase 7 |
| Fuel for each kilometre | A fixed amount a week for a car, because the price does not change who drives |

**Out, by the owner's rules of 2026-12-29:**

- Building and maintaining bus stops costs nothing here. No other part waits for it.
- Bus stations are not in 3.0.
- Nothing of Phase 7.5 is needed or built.
- Phase 7 stays as it is: concerts and car parks are free.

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
| `economy`, table `stock` | For each shop and café, how many visits its goods are enough for | 3 |
| `economy`, ports for the stock | `hasStock(facility)`, `orders()` and `deliver(facility)`. `mobility` may use ports of `economy` already today (§5.1 of `ARCHITECTURE.md`) | 3 |
| `mobility`, lorries | The way of each lorry, saved like that of a bus | 3 |
| Generated cities | One lot that is empty today becomes the warehouse, chosen last, so all other buildings stay where they are | 3 |

**Same result in every run.** All amounts are whole cents. Percentages are rounded once, down. Payday goes through households, businesses and companies in the order of their numbers. No rule here uses chance.

**Saves.** Each of the steps 1 to 3 changes what is saved, so older saves no longer load. The version of the `core` pack goes up each time (step 3 also raises that of the generator), and the program then names the reason, as today: which pack has changed, and from which version to which. Criterion 13 tests this in each of the three steps.
There is no conversion of old saves, and the page still has no button for saving, so no city of yours gets lost. Because of the summary, a save stops growing after the first weeks.

## 5. The rules

### 5.1 Payday (step 1)

Every Friday at 12:00, in this order:

1. **The last week is summed up.** The payments since the last payday go into `week`, and their rows become free.
2. **The city pays** pensions and child benefit.
3. **Businesses pay** their running costs (goods, energy and rent for the shop, as one percentage of the sales) and then the wages. Offices sell to customers outside the city, so the outside pays their wages, as today. The city pays those of the school.
4. **Companies.** All groceries are one company, and so are the general stores, the cafés and the pools. A shop that earned too little gets the missing money from its company, before it pays its wages. What a shop has too much goes to its company, and what the company has too much goes to its owners outside. §5.6 has the details.
5. **Households pay** their rent, and the cost of their car. The rent is a share of the income, so a family with little money pays little.
6. **Money that nobody needs:** whoever has more than six weeks of income spends the rest outside the city, for example for a holiday.

The city gets the tickets of step 2, and pays the school, the pensions, the child benefit and a fixed weekly cost for each line. A grant from outside covers what is missing.

**Why companies?** In the trial, the median shop earned well. But from the second week on, 9 to 25% of the shops, cafés and pools sold too little to pay their costs and wages, mostly the same ones each week. Without help they could not pay their six to twenty workers, and closing them would send people on longer ways.
The idea is not new: by `ARCHITECTURE.md` §6.7, one business may have several facilities.

### 5.2 Tickets (step 2)

1. **The moment is the one that exists:** `stopAt` in `mobility`, where people get on while there is room. Nothing about waiting, order, seats or refusal changes. **There is no second way to board.**
2. **One ticket for a journey.** Whoever changes lines, finds the next bus full, or gets off a bus that breaks down, does not pay again.
3. **1.50 for each person,** and free for children under 11. Older children pay, from the money of their family.
4. **Nobody is refused.** If the household has less than the price, the person rides without paying, and the page counts it.
5. **The price does not change who takes the bus.** People still decide by time. *Trial: with tickets, the number of rides in the second week differs by at most 0.5% from today.*

How it goes: `mobility` sends `boarded`, `citizens` finds the household, and `economy` books the money. `ARCHITECTURE.md` §6.7 lets `mobility` pay directly, but `mobility` does not know households, and does not need to.

### 5.3 Stock and lorries (step 3)

1. **Each shop and café has goods for a number of visits,** twice its busiest day. *The busiest days in the trials had 125 visits in a grocery, 53 in a general store and 298 in a café. That is far more than on 95% of the days (at most 47, 24 and 207), so the maximum counts.*
2. **Every morning at 09:00, after the rush hour, lorries leave the warehouse** and fill up all shops and cafés, also at the weekend. Each lorry has a tour of up to ten stops, always to the nearest one that is left, and stands five minutes at each.
   General stores open at 10:00 at the weekend. That does not matter: goods can be delivered to a closed shop.
   *Counted in six cities with the drive times of today: 14 lorries for 140 shops and cafés. The tours take 89 to 170 minutes, so the lorries are back before 12:00.*
3. **A lorry drives like a car:** the same streets, lights and lines. There are two models: the bus, which already waits at lights and in lines, stops and drives on, and the fire engine of Phase 7 step 7, which drives from a building to a place and back but does not wait. Step 3 begins with a short comparison of the two. If the bus is closer, it needs less of Phase 7. A lorry has no crew among the citizens, as buses have none.
   **It stands at the side of the street near the shop,** clear of bus stops, zebra crossings, stairs and ways into car parks. The place of a bus stop comes from the one function that already calculates it, `stopBeside` in `mobility`. Phase 7.5 keeps it in one function too, and corrects the places there. So lorries follow the stops, and neither phase waits for the other.
4. **A shop without goods** is left out when people choose where to go. Whoever arrives and finds nothing decides again, as in front of a closed shop.
5. **Goods are paid when they arrive.** Then they are no longer part of the percentage of §5.1.

On a normal day, nobody finds an empty shop. You see it only if deliveries fail.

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

**Not tried:** the companies (the outside helped instead, and what each company would have was added up), the summary of the week in the real tables, saving and loading, the stock, the lorries, most criteria of the earlier phases with these rules, rain, and Safari.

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

## 6. Dependencies

| Phase | What matters |
| --- | --- |
| 1 The economy core | Stays, with its accounts and its rule that all balances together are 0 |
| 3 Citizens and facilities | Its known flaw, retired people without money, ends here. Staff, shifts and opening hours do not change |
| 4 Cars | Driving costs a fixed amount a week. Who drives does not change |
| 5 Public transport | The moment of boarding, for the ticket |
| **7 Order in the streets, and events** | **Phase 8 is built after Phase 7 is accepted.** Step 3 may use the service vehicle of Phase 7 step 7. A ticket stays valid after the bus breakdown of step 6. A fire alarm in a shop means fewer sales, and nothing more. Steps 1 and 2 need no code of Phase 7 |
| **7.5 Bus stops** | **None, in both directions.** Tickets are paid in the bus, not at the stop, and no code of Phase 8 asks what a stop looks like. Only the lorries of step 3 ask where it is, through the function that exists today (§5.3). The two phases can be built in any order. If they are built at the same time, both change numbers of the tests, so their pull requests are merged one after the other. **Whichever phase is finished last runs criterion 14 with the final places of the stops** |
| 9 Scale | The summary of the week makes the run of 90 days possible |
| After 3.0 | Prices, jobs, taxes and the growth of cities can use the accounts and the last week |

## 7. Limits

**All limits of Phases 3 to 7 stay, and there is no new exception.** The completed Phase 7 is what we compare with.

| | Limit | What is known |
| --- | --- | --- |
| Wake-up of a person | 95% at most 0.04 ms | 0.026 to 0.030 ms today. Tickets are not part of it. The budget needs one more value |
| One day, 10,000 people | 10 s | 1.69 to 1.87 s today. In the trial, two weeks took about as long with the rules as without |
| Memory after a week | 250 MB | 85 to 122 MB today |
| **Payday (new)** | At most 20 ms on the M1 Pro | **Not yet shown.** In the container, 2 to 9 ms for the rules and 7 to 15 ms for the summary, so up to 24 ms together. Step 1 measures the whole event (below) |
| **Save after 90 days (new)** | At most 10% larger than after two weeks | Without the summary, about three and a half times as large |
| Save, load | 1 s, 2 s | |
| Picture in Safari, level High | The limits of Phase 7, and at most 1 ms slower than the completed Phase 7 | Steps 1 and 2 draw nothing new in the city. Step 3 adds 14 lorries and one building |

**The measurement of payday.** One time for the whole event, from its start to its end: summing up, freeing the rows, the city, businesses, companies and households. In each of the three cities with 10,000 people, on the paydays of weeks 2 to 5, on the M1 Pro, and the slowest one counts. Step 1 is not merged above 20 ms. Step 2 measures it again, because tickets add payments, and so does step 3.
If it is too slow, the payments are summed up every night instead of once a week, so that payday has only one day to add up. The limit stays.

The picture has no time to spare (report of the first half of Phase 7, #105). Step 3 is measured in Safari in turns with Phase 7 before it merges. If it is too slow, the lorry gets a simpler shape, and the limit stays.

## 8. Risks

| Risk | What we do |
| --- | --- |
| **The rules change the daily life a little,** and so the traffic. Some criteria have little room, above all the late buses at 17:00 | Step 1 first runs the week with six seeds of each large city. A criterion that fails goes to the owner, and its number does not change silently. **The city to watch is the garden suburb with seed 5.** The owner accepted it with 0.6% late buses, and in a trial with the new rules it had 0.3%. The test of the week leaves it out, so step 1 reports its number, and a lower one than 0.6% goes to the owner. In all other cities of that trial (garden suburb and grid city, seeds 1 to 6), the limit held. Rainy weeks were not tried, and garden suburb 2 already misses the limit there with 0.98% (#105) |
| **Some families run out of money in a city that nobody tried** | Criterion 3 counts it in many towns, over 26 weeks. The numbers are data, and rent follows the income |
| A family stands without food because all shops are empty | Shops have goods for two of the busiest days, and people choose among the 12 nearest open ones that have some. Criterion 8 tests a day without any delivery |
| Lorries block streets or touch people | §5.3 says where they stand. The contact counts of Phase 7 are measured again between 09:00 and 12:00. The criteria for noon count too: no late buses, and drives wait at most 10 seconds |
| The program is wrong and money appears or disappears | The sum of all accounts is checked every hour in the tests, and each balance against the last payday and the payments since then |
| **The scope grows towards a business game** | §3 says what stays out. If the phase exceeds its budget, step 3 is the first to go, after asking the owner |

## 9. Acceptance and tests

"Roadmap" names the criterion of `DEVELOPMENT_ROADMAP.md` that it comes from. **Bold parts change it, and need the owner's yes** (§10).

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The sum of all accounts is 0 at every full hour of 30 days, and each balance equals that of the last payday plus the payments since then | A8-1 |
| 2 | In 30 days with 10,000 people, in each of the three cities with six seeds, in each week after the first payday: **a) all four companies are solvent, and b) at most 30% of the single shops, cafés and pools need help from their company** (both words as in §5.6). The report gives both numbers, and the share of shops that need help also for each type. *Trial: no company, and at most 25%, 38 of 150* | A8-2. **The 95% stays.** a) reads "business" as the company of §5.6, and with four of them 95% means all four. b) is an additional limit. **Both need the owner's yes** (§10, point 2) |
| 3 | In 26 weeks, in towns of all three characters with six seeds each: nobody is hungry because the household has no money, and at most 1% of the bills stay unpaid. Rule 6 keeps every household below about six weeks of income, so the report says how much money it takes away | A8-2, "distress rate within band", now with numbers |
| 4 | With half of all wages and pensions, visits to cafés fall by at least 30%, and the share of groceries rises | A8-4 |
| 5 | Everybody of 11 or more pays exactly once for a journey with a bus or train, also with a change, a full bus at the start and at the change, and a bus that breaks down. Nobody is left behind for lack of money | new |
| 6 | With a ticket of 0, the rides are the same as before step 2: same people, lines and times | new |
| 7 | At least 98% of the deliveries of a day arrive **before 13:00,** on days without events | A8-3. **Falls away if step 3 waits** (§10, point 3) |
| 8 | On a day without any delivery, everybody still finds food. After three such days, people see empty shops, and the week goes on without a broken rule | new |
| 9 | The page shows for a person, a business and the city the same sums as the payments of the week | new |
| 10 | The same seed gives the same result in Node and Chromium, and after saving and loading: just before and after a payday, on a journey with a ticket, and in the middle of a tour | SD rules |
| 11 | All criteria and limits of earlier phases hold, with six seeds of each large city | |
| 12 | The limits of §7. For payday, the whole event on the M1 Pro, in each of the steps 1 to 3 | |
| 13 | In each of the steps 1 to 3: the version goes up, and a save of the version before is refused with a message that names the pack and both versions. A test loads such a save | SD rules |
| 14 | One scene with everything at the same stop and crossing: buses, a bus that has broken down, a lorry, people who cross and people who get on. Nobody touches a vehicle, no vehicle stands in another one, on a zebra crossing or in the place of the bus, and everybody gets on | new |

Criteria 7 and 8, the tour in 10 and the lorry in 14 are only for step 3. Criterion 14 has to hold with the final places of the stops before Phase 9 begins. So if Phase 7.5 is finished after Phase 8, it runs it again.

**Tests:** the rules of payday are pure functions with property tests: random households and businesses, no cent lost, never below 0. Small scenes for tickets: a change, a full bus, a family with a small child, no money. The long runs of criteria 2 and 3 run at night, as the week does.

## 10. What the owner decides

1. **The rules of payday** (§5.1): pension, child benefit, rent as a share of the income, a fixed cost for a car, and one percentage for the costs of a business. *Alternative:* only a pension and the summary of the week. It cures the hunger, but shops go on piling up money, and there is little to look at.
2. **Shops of one kind are one company** (§5.1, criterion 2). The roadmap asks for 95% of the *businesses* to be solvent. In the trials, only 75 to 91% of the single shops, cafés and pools needed no help in a week. **So the 95% would fail if every single shop counted as a business. It stays in the roadmap, and this plan reads "business" as the company** (§5.6).
   **You should know:** the four companies earn far more than their weak shops lose, so this part of the criterion will hardly ever fail. That is why criterion 2 also has a limit for single shops: at most 30% may need help. **This limit comes in addition to the 95% and does not replace it. Its number is new and is your decision.**
   The trial had up to 25%, so 30% leaves a little room. An earlier version of this plan proposed 25%, but an exact count shows that this has no room at all (§5.5).
   *Alternatives:* a lower number for single shops, without companies; or smaller costs for weak shops. The second one is not enough: in a garden suburb (seed 3), 12 of 150 shops could not pay their wages even with no other costs at all.
   The same 95% stands in scenario 7 of `ARCHITECTURE_VALIDATION.md`, which **the release of 3.0 has to pass** (A9-2). So your answer changes that too.
3. **Stock and lorries** (step 3). *Recommended: build it, as the last step before the report, and let it be the first to go if the phase becomes too large.* The scope of 3.0 names it, and it is the visible part.
   *Alternative:* after 3.0. Then the economy is done in three steps, and no lorry drives in 3.0.

   | | You say: build it | You say: after 3.0 |
   | --- | --- | --- |
   | A8-3 in the roadmap | Stays at 98%. "In time" means before 13:00 (criterion 7) | Is no condition for Phase 8 or for the release of 3.0. It is tested, with the same 98%, in the phase after 3.0 that brings the lorries |
   | Criteria 7 and 8 | Count | Fall away |
   | Criterion 14 | Counts | Counts, without the lorry |
   | Scenario 7, which **the release of 3.0 has to pass** (A9-2) | "98% of the goods on time" stays | That half of the line goes. The other half, solvent businesses, stays as you decide in point 2 |
   | `PROJECT_OVERVIEW.md` §3.1 | Stays | Stock and deliveries move out of 3.0 |

   **If you say yes and the phase becomes too large later,** the step is not dropped silently. You are asked again first.
4. **The ticket** (§5.2): 1.50 for a journey, free for small children, nobody refused, and no effect on who takes the bus. *Alternative:* people also weigh the price. That changes the numbers of riders that Phase 5 was built for.
5. **What waits until after 3.0** (§3). The roadmap has price adjustments (U6), production, costs for each kilometre and staffing in this phase today.
6. **Older saves no longer load** after the steps 1, 2 and 3 (§4).
7. **Hills, a river or coast, and bridges.** They are in the scope of 3.0, but no phase has them. They do not belong to the economy, and this plan does not include them. *Recommended: after 3.0.* They change streets, buildings, stairs, car parks and the whole picture, which has no time to spare.
   *Alternative:* a phase of their own between Phases 8 and 9. This point can also wait. It holds up nothing in Phase 8.

**After the approval,** the first pull request of step 1 records it: the ADR below, the scope and criteria in the roadmap, §5 (rule 2), §6.7 and U6 in `ARCHITECTURE.md`, a note at ADR-029 (deliveries by ports instead of messages), scenario 7 in `ARCHITECTURE_VALIDATION.md`, §9 of `MOBILITY_SYSTEM.md` (the lorry driver is no citizen), §10 of `CITIZEN_SYSTEM.md` (monthly rent, taxes, costs for each kilometre), and point 7 in `PROJECT_OVERVIEW.md`. This plan leaves these files alone for now, because #106 changes the same part of the roadmap.
The roadmap also asks for an `ECONOMY_SYSTEM.md`. This plan, the ADR and the README of the package take its place, so that nothing is written twice.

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
> 6. Money never takes somebody's home, ride or school away. 7. Lorries bring goods from one warehouse in the morning, and drive like cars. *(Only with step 3.)*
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
| **3 Stock and lorries. Only if the owner wants it** | §5.3 | Criteria 7, 8, 10, 11, 13 and 14, payday again, the contact counts of Phase 7, the criteria for noon, and a comparison in Safari on the M1 Pro |
| **4 The whole** | 90 days in each large city, the measuring runs, the report of the phase | All of §9. Then work stops for the review of the phase |

**The order.** Step 1 comes first, because tickets need families that can pay them. Step 2 changes nothing in the picture of the city. Step 3 is last, so leaving it out costs nothing. After each step, the city works.

**Size:** M, as the roadmap says, and S without step 3. Step 1 has the most numbers to get right, and step 3 the most code.
