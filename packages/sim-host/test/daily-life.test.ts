/** The citizens' days in the real host: planning, getting up, eating and going to bed (Phase 1 PR 8 and PR 9). */
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { clock, createDistrict, editedCore, loadCore, restoreDistrict, type City } from './city-support.js';
import { activityOf, cell, dutyOf, follow, goalOf, homeOf, legOf, msOfDay, PEOPLE, stageOf, type Step } from './people-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const core = loadCore();
/** Without the ownership audit, which is too slow for 100 people in CI. A restored run and one Monday of `living-day.test.ts` keep it on. */
const FAST = { audit: 'off' } as const;
const { dayTemplates, facilityTypes } = core.sections;

describe('the core pack', () => {
  it('has working and school hours within the opening hours, for everybody who comes early too', () => {
    const check = (type: string, [starts, ends]: readonly [string, string]): void => {
      const { hours } = facilityTypes.find((t) => t.id === type)!;
      if (hours === 'always') return;
      expect(msOfDay(starts) - dayTemplates.early * MINUTE).toBeGreaterThanOrEqual(msOfDay(hours.weekday![0]));
      expect(msOfDay(ends)).toBeLessThanOrEqual(msOfDay(hours.weekday![1]));
    };
    const staffed = facilityTypes.filter((t) => t.capacity.staff > 0).map((t) => t.id);
    expect(Object.keys(dayTemplates.work).sort()).toEqual(staffed.sort());
    for (const type of staffed) check(type, dayTemplates.work[type]!);
    check('school', dayTemplates.study);
  });
});

describe('a week', () => {
  let done: Step[][] = [];
  /** `[day, household]` for those with too little food at 16:00. */
  const short: [number, number][] = [];
  const city = createDistrict(core, FAST);

  it('has everybody asleep at 05:00 on Monday, and always with exactly one wake-up', () => {
    const events = city.sim.pendingEvents;
    /** Trips on their way: one starts every 10 minutes and takes 10:53. Each has one event, besides the one for the next trip. */
    const busesAt = (minute: number): number => {
      const [first, last] = (minute < 5 * 24 * 60 ? core.sections.bus.weekday : core.sections.bus.weekend).map((t) => msOfDay(t) / MINUTE) as [number, number];
      const now = minute % (24 * 60);
      return Array.from({ length: (last - first) / 10 + 1 }, (_, trip) => first + trip * 10).filter((start) => start <= now && now < start + 10 + 53 / 60).length;
    };
    const members = Array.from({ length: 40 }, (_, h) => PEOPLE.filter((c) => cell(city, c, 'household') === h).length);
    done = follow(city, 7 * 24 * 60, (minute) => {
      if (minute === 5 * 60) expect(PEOPLE.filter((c) => activityOf(city, c) !== 'sleep' || city.facilities.read.placeOf(c) !== homeOf(city, c))).toEqual([]);
      if (minute % (24 * 60) === 16 * 60) {
        members.forEach((n, h) => {
          if (city.stores.table('household').col('portions' as never).get(h) < core.sections.portions.low * n) short.push([Math.floor(minute / (24 * 60)), h]);
        });
      }
      // At most one member of a household gets groceries.
      const shoppers = PEOPLE.filter((c) => activityOf(city, c) === 'shop' || (activityOf(city, c) === 'walk' && goalOf(city, c) === 'shop')).map((c) => cell(city, c, 'household'));
      if (new Set(shoppers).size < shoppers.length) throw new Error(`two members of a household shop at minute ${minute}`);
      // The run checks the invariants every minute, so each stored wake-up is pending. Walks and buses have events too, but nobody who waits or rides.
      const walking = PEOPLE.filter((c) => legOf(city, c) === 1).length;
      const expected = events + walking + busesAt(minute);
      if (city.sim.pendingEvents !== expected) expect([minute, city.sim.pendingEvents]).toEqual([minute, expected]);
    });
  }, SLOW);

  it('has work and school only from Monday to Friday', () => {
    const days = done.flatMap((life) => life.filter(({ activity }) => activity === 'work' || activity === 'study').map(({ since }) => Math.floor(since / DAY)));
    expect([...new Set(days)].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('brings groceries by 20:00 to every household that is short of food at 16:00 (E8)', () => {
    const firstHousehold = 1 + core.sections.district.facilities.length;
    const bought = city.postings().filter(({ reason, amount }) => reason === 'purchase' && amount === core.sections.economy.prices['shop']);
    expect(short.length).toBeGreaterThan(5);
    expect(short.filter(([day, h]) => !bought.some(({ time, from }) => from === firstHousehold + h && time >= clock(day, 16) && time < clock(day, 20)))).toEqual([]);
  });

  it('leaves every household with a job between half and twice its savings', () => {
    const firstHousehold = 1 + core.sections.district.facilities.length;
    const households = new Set(PEOPLE.filter((c) => city.economy.read.positionOf(c) !== undefined).map((c) => cell(city, c, 'household')));
    expect(households.size).toBeGreaterThan(20);
    const savings = new Map(city.postings().flatMap(({ reason, to, amount }) => (reason === 'savings' ? [[to, amount] as const] : [])));
    const ratios = [...households].map((h) => city.balances()[firstHousehold + h]! / savings.get(firstHousehold + h)!);
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(0.5);
    expect(Math.max(...ratios)).toBeLessThanOrEqual(2);
  });

  it('has at least two meals a day, and nights of 6 to 10 hours', () => {
    for (const life of done) {
      const meals = Array.from({ length: 7 }, (_, day) => life.filter(({ since, activity }) => activity === 'eat' && Math.floor(since / DAY) === day).length);
      expect(Math.min(...meals)).toBeGreaterThanOrEqual(2);
      // Neither the first night, which starts at midnight, nor the one that is still running.
      const nights = life.flatMap(({ since, activity }, i) => (activity === 'sleep' && i > 0 && i + 1 < life.length ? [(life[i + 1]!.since - since) / HOUR] : []));
      expect(nights).toHaveLength(6);
      expect(Math.min(...nights)).toBeGreaterThanOrEqual(6);
      expect(Math.max(...nights)).toBeLessThanOrEqual(10);
    }
  });

  it('starts in time for work and school from Monday to Friday, and by the template on other days', () => {
    for (const c of PEOPLE) {
      const duty = dutyOf(core, city, c);
      const life = done[c]!;
      const mornings = life.filter((_, i) => life[i - 1]?.activity === 'sleep').map(({ since }) => since);
      expect(mornings).toHaveLength(7);
      mornings.forEach((up, day) => {
        const [latest, range] =
          duty && day < 5
            ? [duty.starts - duty.walk - dayTemplates.morning * MINUTE, dayTemplates.early]
            : [msOfDay(dayTemplates.getUp[stageOf(city, c)]) + dayTemplates.spread * MINUTE, dayTemplates.spread];
        expect(up - day * DAY).toBeLessThanOrEqual(latest);
        expect(up - day * DAY).toBeGreaterThanOrEqual(latest - range * MINUTE);
      });
    }
  });
});

describe('the plan of the day', () => {
  /** When everybody leaves on day 0, planned at 03:00; 0 for nobody. */
  const leaving = (city: City): number[] => (city.sim.advanceTo(simTime(clock(0, 3))), PEOPLE.map((c) => cell(city, c, 'leave')));

  it('has work and school only on a weekday, also when the run starts on another day', () => {
    const friday = createDistrict(core, FAST, 4);
    expect(leaving(friday).map((t) => t > 0)).toEqual(PEOPLE.map((c) => stageOf(friday, c) !== 'retiree'));
    expect(leaving(createDistrict(core, FAST, 5))).toEqual(PEOPLE.map(() => 0));
  });

  it('differs with the seed, but the people do not', () => {
    const [a, b, other] = [createDistrict(core, FAST), createDistrict(core, FAST), createDistrict(core, FAST, 0, 2)];
    const who = (city: City): number[][] => PEOPLE.map((c) => ['household', 'stage', 'school', 'hunger'].map((column) => cell(city, c, column)));
    expect(who(other)).toEqual(who(a));
    const [first, second] = [leaving(a), leaving(other)];
    leaving(b);
    expect(first).not.toEqual(second);
    expect(b.minutes).toEqual(a.minutes);
    expect(a.minutes).not.toEqual(other.minutes);
  });
});

it('does not start when somebody works where no working hours are defined', () => {
  const pack = editedCore(({ dayTemplates: { work } }) => delete work['cafe']);
  expect(() => createDistrict(pack)).toThrow('has no working hours');
});

it('continues after a save and load in the middle of a meal exactly like an uninterrupted run', async () => {
  const until = simTime(clock(0, 9));
  const whole = createDistrict(core, FAST);
  whole.sim.advanceTo(until);
  const first = createDistrict(core, FAST);
  first.sim.advanceTo(simTime(clock(0, 7, 15) + 1234));
  expect(PEOPLE.filter((c) => activityOf(first, c) === 'eat').length).toBeGreaterThan(10);
  const rest = await restoreDistrict(await first.sim.save(), core);
  rest.sim.advanceTo(until);
  expect(rest.minutes).toHaveLength(105);
  expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
}, SLOW);
