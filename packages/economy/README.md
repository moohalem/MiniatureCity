# @cityscape/economy

L2 domain for money (PHASE_1_ARCHITECTURE.md §5.2, ADR-037): accounts, a double-entry ledger, jobs, weekly
wages and purchases. Prices and wages are data (`economy` in `packs/core`).

```ts
const economy = ctx.portsOf<EconomyPorts>('economy');   // with requires: ['economy']
economy.request.openHousehold(0, 40_000);               // savings, in cents
economy.request.hire(citizen, 0, facility);             // 'hired' | 'noVacancy'
economy.request.purchase(0, facility, 'eat');           // 'paid' | 'insufficientFunds'
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports: all that other domains may import, from `@cityscape/economy/ports` |
| `money.ts` | The schema of the `economy` section (the host uses it to load the pack) |
| `economy.ts` | The domain: accounts, postings, positions, payday |

Things to know:

- **Money is whole cents,** always a safe integer. A posting that would make a balance inexact throws and
  changes nothing.
- **Accounts:** 0 is the external account, `1 + f` belongs to facility `f`, and households follow. All balances
  add up to 0, so the external account is below 0 by the amount of money in the city.
- **A business** is a facility with staff places. Every type with staff needs a wage in the data.
- **Each job has a shift:** job `n` of a place has shift `n` modulo the number of shifts of its type (`dayTemplates.work`).
  The economy knows only this number. The citizens know the hours, and can ask for some shifts only (`hire`).
- **Payday** is Friday at 12:00. A business pays from its own balance, and the external account pays what is
  missing. The school and the offices sell nothing, so it pays all of theirs.
- **Wages are net,** because Phase 1 has no tax, rent or bills.
- **A price of 0** means free: there is nothing to purchase.
- **The reserve** limits only `discretionaryBudget`. A purchase may use the whole balance.
- **This domain does not check** that the customer is in the shop. Facilities have already let them in.

The tests with the real host are in `packages/sim-host/test/economy*.test.ts`, because a domain may not import
`sim-host`.
