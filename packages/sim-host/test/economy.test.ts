/** The `economy` domain in the real host, on the real district (Phase 1 PR 5). */
import type { EconomyPorts } from '@cityscape/economy';
import { simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { accountsOf, ALONE, clock, createCity, editedCore, errorCode, loadCore, placeIn, restoreCity, type City } from './city-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const MAX = Number.MAX_SAFE_INTEGER;
const core = loadCore();
const { facilities } = core.sections.district;
const { prices, wages, reserve, till } = core.sections.economy;
const [cafe, office, school, grocery, shop, home] = ['cafe', 'west-office', 'school', 'grocery-a', 'general-store', 'north-house'].map((id) => placeIn(core, id)) as [number, number, number, number, number, number];
const { business, city: theCity, company, household } = accountsOf(core);
const PAYDAY = clock(4, 12);
const START = clock(0, 9);

/** A city in which `act` runs once, at `START`. */
function after(act: (e: EconomyPorts) => void, pack = core): City {
  const city = createCity(pack, (_, e) => [[START, () => act(e)]]);
  city.sim.advanceTo(simTime(START));
  return city;
}
const sum = (amounts: readonly number[]): number => amounts.reduce((a, b) => a + b, 0);

describe('households and purchases', () => {
  it('start with savings from outside the city, and pay the business', () => {
    const results: string[] = [];
    const { economy, postings, balances } = after((e) => {
      e.request.openHousehold(0, 20_000, ALONE);
      e.request.openHousehold(1, 0, ALONE);
      results.push(e.request.purchase(0, grocery, 'shop'), e.request.purchase(0, cafe, 'eat'));
    });
    expect(results).toEqual(['paid', 'paid']);
    expect([economy.read.price('shop'), economy.read.price('eat')]).toEqual([6000, 1400]);
    expect([economy.read.balance(0), economy.read.balance(1)]).toEqual([12_600, 0]);
    expect(postings()).toEqual([
      { time: START, from: 0, to: household(0), amount: 20_000, reason: 'savings' },
      { time: START, from: household(0), to: business(grocery), amount: 6000, reason: 'purchase' },
      { time: START, from: household(0), to: business(cafe), amount: 1400, reason: 'outing' },
    ]);
    expect(balances()[0]).toBe(-20_000);
    expect(sum(balances())).toBe(0);
  });

  it('may spend the last cent, but not one more', () => {
    const results: string[] = [];
    const { economy, postings } = after((e) => {
      e.request.openHousehold(0, 1400, ALONE);
      e.request.openHousehold(1, 1399, ALONE);
      results.push(e.request.purchase(0, cafe, 'eat'), e.request.purchase(1, cafe, 'eat'));
    });
    expect(results).toEqual(['paid', 'insufficientFunds']);
    expect([economy.read.balance(0), economy.read.balance(1)]).toEqual([0, 1399]);
    expect(postings()).toHaveLength(3);
  });

  it('can spend freely what is above the reserve', () => {
    const { economy } = after((e) => [reserve + 1, reserve, reserve - 1, 0].forEach((savings, h) => e.request.openHousehold(h, savings, ALONE)));
    expect([0, 1, 2, 3].map((h) => economy.read.discretionaryBudget(h))).toEqual([1, 0, 0, 0]);
  });
});

describe('jobs', () => {
  it('fill the staff places of a facility, one citizen each', () => {
    const results: string[] = [];
    const { economy } = after((e) => {
      e.request.openHousehold(0, 0, ALONE);
      // The general store has 3 staff places.
      for (const citizen of [7, 1, 9, 2]) results.push(e.request.hire(citizen, 0, shop));
      results.push(e.request.hire(2, 0, cafe));
    });
    expect(results).toEqual(['hired', 'hired', 'hired', 'noVacancy', 'hired']);
    expect(economy.read.positionOf(9)).toEqual({ facility: shop, wage: wages['general-store'], shift: 2 });
    expect(economy.read.positionOf(2)).toEqual({ facility: cafe, wage: wages['cafe'], shift: 0 });
    expect(economy.read.positionOf(3)).toBeUndefined();
  });

  it('have the shifts of their type in turn', () => {
    // Six of eight jobs, and four shifts.
    const pack = editedCore(({ facilityTypes }) => ((facilityTypes.find((t) => t['id'] === 'grocery')!['capacity'] as Record<string, number>)['staff'] = 8));
    const { economy } = after((e) => {
      e.request.openHousehold(0, 0, ALONE);
      for (let citizen = 0; citizen < 6; citizen++) e.request.hire(citizen, 0, grocery);
    }, pack);
    expect([0, 1, 2, 3, 4, 5].map((citizen) => economy.read.positionOf(citizen)!.shift)).toEqual([0, 1, 2, 3, 0, 1]);
  });

  it('are given only for the shifts that somebody wants', () => {
    const results: string[] = [];
    const { economy } = after((e) => {
      e.request.openHousehold(0, 0, ALONE);
      // The general store has one job for each of its three shifts.
      for (const [citizen, shifts] of [[0, [1, 2]], [1, [1]], [2, [0, 1, 2]], [3, []]] as const) results.push(e.request.hire(citizen, 0, shop, shifts));
    });
    expect(results).toEqual(['hired', 'noVacancy', 'hired', 'noVacancy']);
    expect([0, 2].map((citizen) => economy.read.positionOf(citizen)!.shift)).toEqual([1, 0]);
  });

  it('are the same after a save and load, and nobody can take a second one', async () => {
    const staff = [[7, shop], [1, cafe], [9, shop], [2, school]] as const;
    const later = START + 60_000;
    const codes: string[] = [];
    const play: Parameters<typeof restoreCity>[2] = (_, e) => [
      [START, () => {
        e.request.openHousehold(0, 0, ALONE);
        for (const [citizen, facility] of staff) e.request.hire(citizen, 0, facility);
      }],
      [later, () => {
        for (const [citizen] of staff) codes.push(errorCode(() => e.request.hire(citizen, 0, grocery)));
        codes.push(e.request.hire(3, 0, shop), e.request.hire(4, 0, shop));
      }],
    ];
    const first = createCity(core, play);
    first.sim.advanceTo(simTime(START));
    const { sim, economy } = await restoreCity(await first.sim.save(), core, play);
    expect(staff.map(([citizen]) => economy.read.positionOf(citizen)?.facility)).toEqual(staff.map(([, facility]) => facility));
    sim.advanceTo(simTime(later));
    expect(codes).toEqual(['state', 'state', 'state', 'state', 'hired', 'noVacancy']);
    expect([0, 3, 4].map((citizen) => economy.read.positionOf(citizen)?.facility)).toEqual([undefined, shop, undefined]);
  });
});

describe('a wrong caller', () => {
  it('gets an error, and nothing changes', () => {
    const codes: string[] = [];
    const { postings, balances, economy } = after((e) => {
      e.request.openHousehold(0, 50_000, ALONE);
      e.request.hire(0, 0, cafe);
      const { openHousehold, hire, purchase } = e.request;
      for (const attempt of [
        () => openHousehold(2, 100, ALONE),
        () => openHousehold(0, 100, ALONE),
        () => openHousehold(1, -1, ALONE),
        () => openHousehold(1, 0.5, ALONE),
        () => hire(-1, 0, cafe),
        () => hire(1, 1, cafe),
        () => hire(1, 0, home),
        () => hire(1, 0, 999),
        () => purchase(1, cafe, 'eat'),
        () => purchase(0, home, 'eat'),
        () => purchase(0, cafe, 'sleep'),
        () => purchase(0, cafe, 'toString'),
        () => e.read.balance(-1),
        () => e.read.positionOf(1.5),
      ]) codes.push(errorCode(attempt));
      codes.push(errorCode(() => hire(0, 0, shop)));
    });
    expect(codes).toEqual([...Array<string>(14).fill('range'), 'state']);
    expect(postings()).toHaveLength(1);
    expect(balances()).toHaveLength(household(1));
    expect(economy.read.positionOf(1)).toBeUndefined();
  });
});

describe('payday', () => {
  it('pays the city, then offices and schools, then each company, and then sends the bills', () => {
    const { sim, postings, balances, economy, stores } = createCity(core, (_, e) => [
      [START, () => {
        e.request.openHousehold(0, 0, ALONE);
        e.request.openHousehold(1, 500_000, { people: 4, retired: 1, children: 2, rent: 20, car: true });
        e.request.openHousehold(2, 1000, { ...ALONE, rent: 50, car: true });
        e.request.hire(0, 0, school);
        e.request.hire(1, 0, grocery); // the second earner of household 0
        e.request.hire(2, 1, cafe);
        e.request.purchase(1, grocery, 'shop'); // 60.00, and it needs 21.00 for its costs, 200.00 for a wage and its till
        for (let i = 0; i < 100; i++) e.request.purchase(1, cafe, 'eat'); // 1400.00, and it needs 980.00, 190.00 and its till
      }],
    ]);
    sim.advanceTo(simTime(PAYDAY - 1));
    const before = postings().length;
    sim.advanceTo(simTime(PAYDAY));
    const pay = (from: number, to: number, amount: number, reason: string) => ({ time: PAYDAY, from, to, amount, reason });
    expect(postings().slice(before)).toEqual([
      pay(0, theCity, 25_000 + 18_000 + 6000 + 200_000, 'grant'),
      pay(theCity, household(1), 18_000, 'pension'),
      pay(theCity, household(1), 6000, 'childBenefit'),
      pay(theCity, 0, 200_000, 'line'),
      pay(theCity, business(school), 25_000, 'funding'),
      pay(business(school), household(0), 25_000, 'wage'),
      // The two groceries together lack this much, and their company has nothing yet.
      pay(0, company('grocery'), 16_100 + 2 * till, 'funding'),
      pay(company('grocery'), business(grocery), 16_100 - 1000 + 1000 + till, 'support'),
      pay(business(grocery), 0, 2100, 'costs'),
      pay(business(grocery), household(0), 20_000, 'wage'),
      pay(company('grocery'), business(placeIn(core, 'grocery-b')), till, 'support'),
      pay(0, company('general-store'), till, 'funding'),
      pay(company('general-store'), business(shop), till, 'support'),
      pay(0, company('cafe'), till - 23_000, 'funding'),
      pay(company('cafe'), business(cafe), till - 23_000, 'support'),
      pay(business(cafe), 0, 98_000, 'costs'),
      pay(business(cafe), household(1), 19_000, 'wage'),
      // 20% of 430.00, and the car. Then this household has more than six weeks of income.
      pay(household(1), 0, 8600, 'rent'),
      pay(household(1), 0, 2500, 'car'),
      pay(household(1), 0, 500_000 - 6000 - 140_000 + 43_000 - 11_100 - 6 * 43_000, 'holiday'),
      // Without an income there is no rent. It pays the car with all it has, and the rest is forgiven.
      pay(household(2), 0, 1000, 'car'),
    ]);
    expect([grocery, shop, cafe].map((f) => balances()[business(f)])).toEqual([till, till, till]);
    expect([0, 1, 2].map((h) => economy.read.balance(h))).toEqual([45_000, 6 * 43_000, 0]);
    expect(sum(balances())).toBe(0);
    const cell = (table: string, column: string, row: number): number => stores.table(table).col(column as never).get(row);
    // Now all of it is the last week: what was sold and bought before, and the bills of today for it. A week later, it is what came since then.
    const week = (account: number): Record<string, number> => Object.fromEntries(['savings', 'purchase', 'outing', 'wage', 'costs', 'support', 'car', 'unpaid'].flatMap((column) => (cell('week', column, account) === 0 ? [] : [[column, cell('week', column, account)]])));
    expect([week(household(1)), week(business(cafe)), week(household(2))]).toEqual([
      { savings: 500_000, purchase: -6000, outing: -140_000, wage: 19_000, car: -2500 },
      { outing: 140_000, wage: -19_000, costs: -98_000, support: till - 23_000 },
      { savings: 1000, car: -1000, unpaid: 1500 },
    ]);
    expect([stores.table('posting').count, cell('account', 'unpaid', household(2))]).toEqual([0, 0]);
    sim.advanceTo(simTime(PAYDAY + clock(7, 0)));
    expect([week(business(cafe)), week(household(2))]).toEqual([{ wage: -19_000, support: 19_000 }, { unpaid: 2500 }]);
  }, SLOW);

  it.each([[0, 4], [3, 1], [4, 0], [5, 6]])('is on Friday at noon, every week, when day 0 is weekday %i', (startDayOfWeek, day) => {
    const { sim, postings } = createCity(core, (_, e) => [[0, () => (e.request.openHousehold(0, 0, ALONE), e.request.hire(0, 0, school))]], {}, startDayOfWeek);
    sim.advanceTo(simTime(clock(day + 7, 12)));
    expect(postings().filter((p) => p.reason === 'wage').map((p) => p.time)).toEqual([clock(day, 12), clock(day + 7, 12)]);
  }, SLOW);
});

describe('exact cents', () => {
  it('allows savings up to the largest exact integer, and refuses more without opening an account', () => {
    const codes: string[] = [];
    const { economy, postings, balances } = after((e) => {
      codes.push(errorCode(() => e.request.openHousehold(0, MAX + 1, ALONE)));
      e.request.openHousehold(0, MAX, ALONE);
      // The external account now stands at the limit.
      codes.push(errorCode(() => e.request.openHousehold(1, 1, ALONE)));
      e.request.openHousehold(1, 0, ALONE);
      e.request.purchase(0, cafe, 'eat');
    });
    expect(codes).toEqual(['range', 'overflow']);
    expect([economy.read.balance(0), economy.read.balance(1)]).toEqual([MAX - 1400, 0]);
    expect(balances()[0]).toBe(-MAX);
    expect(balances()).toHaveLength(household(2));
    expect(postings()).toHaveLength(2);
  });

  /** With room for the tills and the line, which the outside pays on the same day. */
  const HIGH = MAX - 10_000_000;
  const hired = (count: number) => {
    const pack = editedCore(({ economy }) => (economy.wages['office'] = HIGH));
    return createCity(pack, (_, e) => [
      [START, () => {
        for (let i = 0; i < count; i++) {
          e.request.openHousehold(i, 0, ALONE);
          e.request.hire(i, i, office);
        }
      }],
    ]);
  };

  it('pays a wage at the limit, and stops when the next one would pass it', () => {
    const { sim, balances } = hired(1);
    sim.advanceTo(simTime(PAYDAY));
    expect(balances()[household(0)]).toBe(HIGH);
    expect(errorCode(() => sim.advanceTo(simTime(PAYDAY + clock(7, 0))))).toBe('overflow');
    expect(balances()[household(0)]).toBe(HIGH);
  }, SLOW);

  it('stops before paying anybody when the wages of a business add up to too much', () => {
    const { sim, postings, balances } = hired(2);
    expect(errorCode(() => sim.advanceTo(simTime(PAYDAY)))).toBe('overflow');
    expect(postings().filter(({ reason }) => reason === 'wage')).toEqual([]);
    expect(balances().slice(household(0))).toEqual([0, 0]);
  }, SLOW);
});

describe('the data', () => {
  it('has a price for every activity that visitors do', () => {
    const activities = core.sections.facilityTypes.flatMap((t) => Object.entries(t.activities).filter(([, role]) => role === 'visitor').map(([a]) => a));
    expect([...new Set(activities)].sort()).toEqual(Object.keys(prices).sort());
  });

  it('must have working hours for every type with staff', () => {
    const pack = editedCore(({ dayTemplates: { work } }) => delete work['cafe']);
    expect(() => createCity(pack)).toThrow("the facility type 'cafe' has staff, but no working hours");
  });

  it('must have a wage for every type with staff', () => {
    const pack = editedCore(({ economy }) => delete economy.wages['office']);
    expect(() => createCity(pack)).toThrow("the facility type 'office' has staff, but no wage");
  });
});

describe('the district', () => {
  const HOUSEHOLDS = 25;
  /** Every staff place is filled at the start. Each day, every household shops, and every third one eats out. */
  const week = (_: unknown, e: EconomyPorts): [number, () => void][] => [
    [0, () => {
      for (let h = 0; h < HOUSEHOLDS; h++) e.request.openHousehold(h, 40_000, ALONE);
      let citizen = 0;
      facilities.forEach(({ type }, f) => {
        const staff = core.sections.facilityTypes.find((t) => t.id === type)!.capacity.staff;
        for (let i = 0; i < staff; i++, citizen++) expect(e.request.hire(citizen, citizen % HOUSEHOLDS, f)).toBe('hired');
      });
    }],
    ...Array.from({ length: 7 }, (_day, day): [number, () => void] => [clock(day, 18), () => {
      for (let h = 0; h < HOUSEHOLDS; h++) {
        e.request.purchase(h, h % 2 === 0 ? grocery : shop, 'shop');
        if (h % 3 === 0) e.request.purchase(h, cafe, 'eat');
      }
    }]),
  ];

  it('pays all wages once in 7 days, and no cent appears or disappears', () => {
    // The invariants are checked every minute.
    const { sim, postings, balances } = createCity(core, week);
    sim.advanceTo(simTime(clock(7, 0)));
    const paid = postings().filter((p) => p.reason === 'wage');
    expect(paid.map((p) => p.time)).toEqual(Array<number>(62).fill(PAYDAY));
    expect(sum(paid.map((p) => p.amount))).toBe(1_541_000);
    expect(sum(balances())).toBe(0);
    expect(Math.min(...balances().slice(1))).toBeGreaterThanOrEqual(0);
  }, SLOW);

  it('continues after a save and load exactly like an uninterrupted run, across payday', async () => {
    const until = simTime(clock(5, 0));
    const whole = createCity(core, week);
    whole.sim.advanceTo(until);
    const first = createCity(core, week);
    first.sim.advanceTo(simTime(clock(3, 20) + 1234));
    const rest = await restoreCity(await first.sim.save(), core, week);
    rest.sim.advanceTo(until);
    expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
    // The restored run does not know what was paid before the save any more.
    expect(rest.postings()).toEqual(whole.postings());
    expect(rest.postings().some((p) => p.reason === 'wage')).toBe(true);
  }, SLOW);
});
