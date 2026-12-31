/** The rules of payday on plain lists: random towns, rich and poor (PHASE_8_PLAN.md §5.1 and §5.6). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EconomyData } from '../src/index.js';
import { billsOf, incomeOf, payday, share, type Books, type PostingReason, type Town } from '../src/payday.js';

const cents = (max: number): fc.Arbitrary<number> => fc.nat({ max });
const percent = fc.nat({ max: 100 });
const data: fc.Arbitrary<EconomyData> = fc.record({
  reserve: cents(5000), prices: fc.constant({}), wages: fc.constant({}), costs: fc.constant({}), cityPays: fc.constant([]),
  pension: cents(20_000), childBenefit: cents(5000), line: cents(100_000), fare: cents(500), car: cents(5000), till: cents(50_000), companyReserve: cents(200_000), weeksToKeep: fc.integer({ min: 1, max: 8 }),
});

const OUTSIDE = 0;
const CITY = 1;
const COMPANIES = [2, 3];
const town = fc.record({
  lines: fc.nat({ max: 3 }),
  /** Who pays: 0 the outside, 1 the city, 2 and 3 a company. Each job belongs to one of the households. */
  places: fc.array(fc.record({ payer: fc.nat({ max: 3 }), costs: percent, before: cents(50_000), sales: cents(300_000), jobs: fc.array(fc.tuple(fc.nat(), fc.integer({ min: 1, max: 30_000 })), { maxLength: 5 }) }), { maxLength: 8 }),
  homes: fc.array(fc.record({ balance: cents(300_000), retired: fc.nat({ max: 2 }), children: fc.nat({ max: 3 }), rent: percent, car: fc.boolean() }), { minLength: 1, maxLength: 8 }),
  reserves: fc.tuple(cents(200_000), cents(200_000), cents(50_000)),
});

describe('payday', () => {
  it('loses no cent, leaves nobody below 0, and pays everybody who must be paid', () => {
    let [helped, forgiven, funded] = [0, 0, 0];
    fc.assert(
      fc.property(data, town, (rules, { lines, places, homes, reserves }) => {
        const firstPlace = 4;
        const firstHome = firstPlace + places.length;
        const people: Town['homes'] = homes.map((home, h) => ({
          ...home, account: firstHome + h, people: 1,
          wages: places.flatMap(({ jobs }) => jobs).filter(([who]) => who % homes.length === h).reduce((all, [, wage]) => all + wage, 0),
        }));
        const workplaces = places.map(({ payer, costs, jobs }, f) => ({ account: firstPlace + f, payer, costs: payer > CITY ? costs : 0, staff: jobs.map(([who, wage]) => ({ household: firstHome + (who % homes.length), wage })) }));
        const balances = [0, reserves[2], reserves[0], reserves[1], ...places.map(({ payer, before, sales }) => (payer > CITY ? before + sales : 0)), ...homes.map(({ balance }) => balance)];
        balances[OUTSIDE] = -balances.reduce((a, b) => a + b, 0);
        const start = [...balances];
        const unpaid = balances.map(() => 0);
        const paid: { from: number; to: number; amount: number; reason: PostingReason }[] = [];
        const books: Books = {
          balance: (account) => balances[account]!,
          pay: (from, to, amount, reason) => {
            if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`${reason}: ${amount}`);
            balances[from]! -= amount;
            balances[to]! += amount;
            if (from !== OUTSIDE && balances[from]! < 0) throw new Error(`${reason} takes account ${from} below 0`);
            paid.push({ from, to, amount, reason });
          },
          forgive: (account, amount) => void (unpaid[account]! += amount),
        };
        payday({ outside: OUTSIDE, city: CITY, companies: COMPANIES, lines, workplaces, homes: people }, rules, (account) => places[account - firstPlace]!.sales, books);
        const of = (reason: PostingReason, account: number): number => paid.filter((p) => p.reason === reason && (p.from === account || p.to === account)).reduce((all, p) => all + p.amount, 0);

        expect(balances.reduce((a, b) => a + b, 0)).toBe(0);
        // Wages, pensions and child benefit always come in full.
        for (const home of people) expect(of('wage', home.account) + of('pension', home.account) + of('childBenefit', home.account)).toBe(incomeOf(home, rules));
        for (const home of people) {
          const [rent, car] = [of('rent', home.account), of('car', home.account)];
          expect(rent + car + unpaid[home.account]!).toBe(billsOf(home, rules));
          // Whoever owes something has nothing left.
          if (unpaid[home.account]! > 0) expect(balances[home.account]).toBe(0);
          expect(balances[home.account]).toBeLessThanOrEqual(rules.weeksToKeep * incomeOf(home, rules));
          expect(balances[home.account]).toBe(start[home.account]! + incomeOf(home, rules) - rent - car - of('holiday', home.account));
          forgiven += unpaid[home.account]!;
        }
        for (const { account, payer, costs } of workplaces) {
          expect(balances[account]).toBe(payer > CITY ? rules.till : 0);
          expect(of('costs', account)).toBe(payer > CITY ? share(places[account - firstPlace]!.sales, costs) : 0);
          // Help from the company, never from outside, and never both help and a surplus.
          if (payer > CITY) expect(of('funding', account)).toBe(0);
          expect(of('support', account) * of('surplus', account)).toBe(0);
          helped += of('support', account);
        }
        for (const company of COMPANIES) {
          expect(balances[company]).toBeLessThanOrEqual(rules.companyReserve);
          // The outside gives only what the company does not have.
          if (of('funding', company) > 0) expect(balances[company]).toBe(0);
          funded += of('funding', company);
        }
        if (of('grant', CITY) > 0) expect(balances[CITY]).toBe(0);
      }),
    );
    expect(Math.min(helped, forgiven, funded)).toBeGreaterThan(0);
  });
});

it('a share is rounded down once, also of the largest amount', () => {
  expect([share(199, 50), share(101, 35), share(99, 100), share(0, 70)]).toEqual([99, 35, 99, 0]);
  expect(share(Number.MAX_SAFE_INTEGER, 100)).toBe(Number.MAX_SAFE_INTEGER);
  expect(share(Number.MAX_SAFE_INTEGER, 35)).toBe(Number((BigInt(Number.MAX_SAFE_INTEGER) * 35n) / 100n));
});
