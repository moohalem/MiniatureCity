# PR 5 implementation plan: accounts, wages and prices (M3)

**Status:** approved. The plan was merged in #31, and the owner gave the go for the code on 2026-12-24.

**Spec:** PHASE_1_PLAN M3 and PR table row 5; PHASE_1_ARCHITECTURE §5.2 and §7.3; ADR-037 (D9).

## 1. Goal

Money that moves only through a ledger. Households get wages every week and pay for shopping and meals, and
no cent appears or disappears. No citizens exist yet, so the scripted test domain from PR 4 plays them.

## 2. The data

A new section `economy` in `packs/core` (version `0.3.0`). Amounts are whole cents:

```jsonc
"economy": {
  "reserve": 10000,                                        // per household, see §3
  "prices": { "shop": 6000, "eat": 1400, "relax": 500 },   // per visit, by activity
  "wages": { "school": 18000, "office": 20000, "grocery": 14000, "general-store": 14000, "cafe": 13000 }
}                                                          // per week, by facility type
```

- **Prices** are the same wherever the activity is offered. Eating at home is not a purchase.
- **Wages are net.** Phase 1 has no tax, rent or bills, so a wage is what a household has left for shopping
  and going out. With real gross wages, households would only grow richer and a budget would never limit
  anybody.
- **These are first values**, from a rough estimate of 80.00 spent per citizen and week. PR 9 tunes them once
  citizens really spend.
- **Refused by the schema:** a price or wage that is not a safe integer above 0, and a reserve that is not a
  safe integer of at least 0. Beyond `Number.MAX_SAFE_INTEGER`, adding cents would silently round.
- **Refused at the start of a run:** a facility with staff places whose type has no wage.

The world numbers its facility types by their position in `facilityTypes`. To find the wage, the economy
reads the ids from that section, and nothing else. It does not import `facilities`.

## 3. The domain: `packages/economy`

**State.** Three tables whose rows are never freed:

| Table | One row per | Columns |
| --- | --- | --- |
| `account` | account | `balance` in cents |
| `posting` | movement of money | `time`, `from`, `to`, `amount`, `reason` (`savings`, `funding`, `wage`, `purchase`) |
| `position` | staff place, by facility | `facility`, `wage`, the citizen who holds it or none, their household |

**Accounts** are numbered without a lookup table: 0 is the external account, then one per facility in world
order, then one per household. Accounts of homes stay unused at 0. A **business** is a facility with staff
places; in this district, every facility that is not a home.

**Postings.** One function moves money: it adds the posting and changes both balances. Every account starts
at 0, so all balances always add up to exactly 0. The external account goes below 0, and that is how much money
the city has received.

**Exact cents.** That function first checks that the amount is a safe integer above 0 and that both new
balances are safe integers. Only then does it write anything, so a refused posting leaves the ledger as it was.
Payday checks each business's total wages the same way before its first posting. A failed check is a `KernelError`
and stops the run, like every broken rule in a handler. The columns for money are `f64`, which holds every safe
integer exactly.

**Ports** (`src/ports.ts`):

```ts
export type EconomyPorts = {
  read: {
    price(activity: string): number;
    balance(household: number): number;
    /** What the household can spend freely: its balance above the reserve, never below 0. */
    discretionaryBudget(household: number): number;
    /** The citizen's job, if they have one. */
    positionOf(citizen: number): { readonly facility: number; readonly wage: number } | undefined;
  };
  request: {
    /** Opens the account of the next household (0, 1, 2, …). Savings: a safe integer, at least 0. */
    openHousehold(household: number, savings: number): void;
    hire(citizen: number, household: number, facility: number): 'hired' | 'noVacancy';
    purchase(household: number, facility: number, activity: string): 'paid' | 'insufficientFunds';
  };
};
```

- **`purchase`** may use the whole balance, the reserve included. The reserve only limits
  `discretionaryBudget`, so a household short of money gives up the café before its groceries. Citizens make
  that choice (PR 9).
- **`hire`** takes the first free position of the facility. When it returns `noVacancy`, the caller tries its
  next choice.
- **Caller mistakes throw** `KernelError`, as in `facilities`: an unknown household or facility, a household
  opened out of order or with invalid savings, an activity without a price, a purchase at a home, or hiring somebody who already has a
  job.
- **Who may enter** is not checked here. Facilities have already admitted the customer.

**Payday** is every Friday at 12:00, one recurring event for the whole city. For each business, in world order:

1. If its balance does not cover its wages, the external account pays in exactly the difference (`funding`).
2. Each filled position gets its full weekly wage, one posting each (`wage`).

This one rule also funds the school and the offices, which sell nothing. A shop pays from its sales first, and
a `funding` posting shows when they were not enough. Vacant positions cost nothing. Attendance does not count
in Phase 1, so the first Friday pays a full week as well.

**Invariants.** The balances equal the sum of the postings, and no household or business is below 0.

**The host.** `createCityModules()` returns `[facilities, economy]`, and `corePackSchema` gains the `economy`
section. The domain has no commands, no messages and no randomness.

## 4. Tests

1. **Schema** (`packages/economy/test`): each refusal of §2.
2. **Ports** (`packages/sim-host/test`, real host, full audit): each result and each caller mistake; paying
   with exactly the last cent, and with one cent less; the budget just above, at and below the reserve; hiring
   until a business is full.
3. **Payday:** exact amounts for a school (all funded), a shop with enough sales (no funding) and a shop with
   too few (the difference); two earners in one household; a vacant position; a run that starts on another day
   of the week.
4. **Property test:** random households, hires, purchases and paydays against a simple model. After every step
   the results and balances match, and all balances add up to 0.
5. **Exact cents,** at and just above `Number.MAX_SAFE_INTEGER`: prices, wages and the reserve in the schema;
   savings; a posting that would push either balance past the limit; total wages past it. Each refusal leaves
   accounts and postings unchanged.
6. **The real district for 7 days** with scripted households and purchases: one payday, on Friday, and
   invariants checked every minute.
7. **Save, load and continue** across a payday gives the same minute hashes as an uninterrupted run.
8. **The core pack is complete:** every activity for visitors has a price. The `bakery` test of PR 4 adds a
   wage, and still needs no code change.

Plus the usual full checks. The golden district hash must stay `59587ac4`, because the world contains no money.

## 5. Corrections to the approved docs

Made in the same PR as this plan. ADR-037 itself is not changed.

| Was | Now | Why |
| --- | --- | --- |
| No port for starting savings | `openHousehold(household, savings)` | Citizens create households in PR 6, but only the economy may write accounts |
| `hire(citizen, facility)` | `hire(citizen, household, facility)` | Wages go to the household, and the economy may not import citizens |
| `purchase(payer, business, activity, t)` returns a receipt | No `t`; returns `paid` or `insufficientFunds` | The domain has the clock, and nothing reads a receipt: the posting is the record |
| Offices and the school are funded; nothing said about a shop that cannot pay | One rule for all businesses (§3) | No flag per type, no debt, and payday cannot fail |
| Message `WagesPaid` | Not added | Nobody would react to it. Citizens read the budget when they decide, so it is always current |
| Pack sections `prices` and `wages` | One section `economy` | One section per owner, and the reserve needs a place too |

## 6. Known limits

- **Shops collect money.** They buy no stock in Phase 1, so what they earn beyond wages stays with them. The
  ledger still balances.
- **A household without an earner lives on its savings.** PR 6 must give each household template a worker or
  enough savings.

## 7. Not included

Working hours, which PR 8 needs for the agenda and its plan must define; leaving a job; attendance; rent, tax,
fares, stock and changing prices; ledger summaries; showing money on screen (PR 12 and PR 13).
