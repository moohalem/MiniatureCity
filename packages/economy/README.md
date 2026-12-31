# @cityscape/economy

L2 domain for money (PHASE_1_ARCHITECTURE.md §5.2, PHASE_8_PLAN.md §5, ADR-037 and ADR-047): accounts, a double-entry ledger, jobs,
purchases, and one payday a week for everything regular. Prices, wages and all other numbers are data (`economy` in `packs/core`).

```ts
const economy = ctx.portsOf<EconomyPorts>('economy');   // with requires: ['economy']
economy.request.openHousehold(0, 40_000, { people: 2, retired: 0, children: 0, rent: 35, car: true }); // savings, in cents
economy.request.hire(citizen, 0, facility);             // 'hired' | 'noVacancy'
economy.request.purchase(0, facility, 'eat');           // 'paid' | 'insufficientFunds'
economy.request.payFare(0);                             // one ticket, to the city
economy.read.lastWeek(0);                               // { wage: 27000, rent: -9450, …, unpaid: 0 }
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports: all that other domains may import, from `@cityscape/economy/ports` |
| `money.ts` | The schema of the `economy` section (the host uses it to load the pack) |
| `payday.ts` | The rules of payday, as one function on accounts and amounts |
| `economy.ts` | The domain: the tables, jobs, purchases, and the summary of the week |

Things to know:

- **Money is whole cents,** always a safe integer. A posting that would make a balance inexact throws and
  changes nothing.
- **Accounts:** 0 is the world outside the city, `1 + f` belongs to facility `f`, then come the city, the companies and the households. All
  balances add up to 0, so account 0 is below 0 by the amount of money in the city.
- **A business** is a facility with staff places. Every type with staff needs a wage in the data.
- **Each job has a shift:** job `n` of a place has shift `n` modulo the number of shifts of its type (`dayTemplates.work`).
  The economy knows only this number. The citizens know the hours, and can ask for some shifts only (`hire`).
- **Payday** is Friday at 12:00, in this order: the city, offices and schools, each company with its shops, the bills of the households.
- **Who pays wages:** all places of a type with `costs` are one company, which helps those that sold too little. The types in `cityPays` are paid by
  the city, and all others by the world outside. The outside also gives a company or the city what they are short.
- **There is no debt.** A household pays what it has. The rest is forgiven, and `unpaid` counts it. A ticket is paid whole or not at all.
- **The ledger holds only the payments since the last payday.** Right after payday, they and those of payday itself become one row for each
  account in the table `week`, above 0 for what it got and below 0 for what it paid. So the costs in a row belong to the sales in it.
  `lastWeek` and `accountOf` give such a row, and the page shows it.
- **What `economy` knows of a household** is what `openHousehold` says once: people, pensions, children, rent and car.
- **A price of 0** means free: there is nothing to purchase.
- **The reserve,** an amount for each person and the bills of a week, limits only `discretionaryBudget`. A purchase may use the whole balance.
- **This domain does not check** that the customer is in the shop. Facilities have already let them in.

The tests with the real host are in `packages/sim-host/test/economy*.test.ts`, because a domain may not import
`sim-host`.
