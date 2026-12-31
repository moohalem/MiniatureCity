/** Random households, jobs, purchases and paydays, against a plain model of the rules (P3). */
import { MINUTE, simTime } from '@cityscape/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALONE, clock, createCity, editedCore, placeIn } from './city-support.js';

/** Every business has room for at most 2 staff, so that places fill up. */
const pack = editedCore(({ facilityTypes }) => {
  for (const t of facilityTypes) {
    const capacity = t['capacity'] as Record<string, number>;
    capacity['staff'] = Math.min(capacity['staff']!, 2);
  }
});
const { prices, wages, reserve, costs, till, companyReserve, weeksToKeep } = pack.sections.economy;
/** What is free is not bought, and a school sells nothing. */
const PAID = Object.keys(prices).filter((activity) => prices[activity]! > 0);
const FACILITIES = pack.sections.district.facilities;
const BUSINESSES = ['school', 'grocery-a', 'cafe'].map((id) => placeIn(pack, id));
const CITIZENS = 8;

type Op = { k: 'open'; savings: number } | { k: 'hire'; citizen: number; household: number; at: number } | { k: 'buy'; household: number; at: number; activity: string };
const household = fc.nat({ max: 3 });
const at = fc.constantFrom(...BUSINESSES);
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 1, arbitrary: fc.record({ k: fc.constant('open' as const), savings: fc.nat({ max: 20_000 }) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('hire' as const), citizen: fc.nat({ max: CITIZENS - 1 }), household, at }) },
  { weight: 5, arbitrary: fc.record({ k: fc.constant('buy' as const), household, at: fc.constantFrom(...BUSINESSES.slice(1)), activity: fc.constantFrom(...PAID) }) },
);

/** The rules again, on plain arrays. */
class Model {
  external = 0;
  readonly business = FACILITIES.map(() => 0);
  readonly sales = FACILITIES.map(() => 0);
  /** Grocery, general store, café and pool, in the order of the pack. */
  readonly companies = pack.sections.facilityTypes.map(({ id }) => id).filter((id) => id in costs).map((type) => ({ type, balance: 0 }));
  readonly households: number[] = [];
  readonly jobs: ({ at: number; household: number } | undefined)[] = Array.from({ length: CITIZENS }, () => undefined);

  hire(citizen: number, household: number, at: number): string {
    if (this.jobs.filter((j) => j?.at === at).length === 2) return 'noVacancy';
    this.jobs[citizen] = { at, household };
    return 'hired';
  }
  buy(household: number, at: number, activity: string): string {
    const price = prices[activity]!;
    if (this.households[household]! < price) return 'insufficientFunds';
    this.households[household]! -= price;
    this.business[at]! += price;
    this.sales[at]! += price;
    return 'paid';
  }
  payday(): void {
    const income = this.households.map(() => 0);
    for (const j of this.jobs) if (j) income[j.household]! += wages[FACILITIES[j.at]!.type]!;
    for (const company of this.companies) {
      // All shops of a company end with the same till. What is over or missing is the company's, up to its reserve.
      for (const [f, { type }] of FACILITIES.entries()) {
        if (type !== company.type) continue;
        const staff = this.jobs.filter((j) => j?.at === f).length;
        company.balance += this.business[f]! - Math.floor((this.sales[f]! * costs[type]!) / 100) - staff * wages[type]! - till;
        this.business[f] = till;
        this.sales[f] = 0;
      }
      company.balance = Math.min(companyReserve, Math.max(0, company.balance));
    }
    // Nobody here has a rent or a car, but whoever has no job spends everything outside.
    income.forEach((cents, h) => (this.households[h] = Math.min(this.households[h]! + cents, weeksToKeep * cents)));
    this.external = -[...this.business, ...this.companies.map(({ balance }) => balance), ...this.households].reduce((a, b) => a + b, 0);
  }
}

describe('the ledger', () => {
  it('stays correct for any sequence of households, jobs, purchases and paydays', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 600 }), op), { minLength: 20, maxLength: 60 }), (timed) => {
        const model = new Model();
        let minute = 0;
        const ops = timed.map(([gap, o]) => ({ time: (minute += gap) * MINUTE, op: o }));
        const { sim, economy, balances } = createCity(pack, (_, e) =>
          ops.map(({ time, op }) => [
            time,
            () => {
              if (op.k === 'open') {
                e.request.openHousehold(model.households.length, op.savings, ALONE);
                model.external -= op.savings;
                model.households.push(op.savings);
                return;
              }
              if (op.household >= model.households.length) return;
              if (op.k === 'hire') {
                if (model.jobs[op.citizen] !== undefined) return;
                const answer = e.request.hire(op.citizen, op.household, op.at);
                expect(answer).toBe(model.hire(op.citizen, op.household, op.at));
                seen.add(answer);
              } else {
                const answer = e.request.purchase(op.household, op.at, op.activity);
                expect(answer).toBe(model.buy(op.household, op.at, op.activity));
                seen.add(answer);
              }
            },
          ]),
          // Every minute, and with the ownership audit, weeks are too slow for CI. The invariants are also checked
          // below after each step, and the shorter tests of the economy keep the audit on.
          { audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } },
        );
        let payday = clock(4, 12);
        for (const { time } of ops) {
          sim.advanceTo(simTime(time - 1));
          // The economy runs before the script when both act at the same instant.
          for (; payday <= time; payday += clock(7, 0)) model.payday();
          sim.advanceTo(simTime(time));
          expect(balances()).toEqual([model.external, ...model.business, 0, ...model.companies.map(({ balance }) => balance), ...model.households]);
          expect(balances().reduce((a, b) => a + b, 0)).toBe(0);
          expect(model.households.map((_, h) => economy.read.discretionaryBudget(h))).toEqual(model.households.map((b) => Math.max(0, b - reserve)));
          expect(sim.checkInvariants()).toEqual([]);
        }
      }),
      {
        // Three people want two places, and a household without money goes shopping, so every answer is always seen.
        examples: [[[
          [1, { k: 'open', savings: 500 }],
          ...[0, 1, 2].map((citizen): [number, Op] => [1, { k: 'hire', citizen, household: 0, at: BUSINESSES[0]! }]),
          ...['relax', 'shop'].map((activity): [number, Op] => [1, { k: 'buy', household: 0, at: BUSINESSES[1]!, activity }]),
        ]]],
        // Shrinking a failure replays whole weeks and takes many minutes. Remove this line to shrink one.
        endOnFailure: true,
        numRuns: Math.max(20, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)),
      },
    );
    expect([...seen].sort()).toEqual(['hired', 'insufficientFunds', 'noVacancy', 'paid']);
  }, 120_000);
});
