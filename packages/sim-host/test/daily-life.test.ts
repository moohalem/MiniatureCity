/** The citizens' days in the real host: planning, getting up, eating and going to bed (Phase 1 PR 8 and PR 9). */
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { clock, createDistrict, editedCore, kindOfDay, loadCore, restoreDistrict, type City } from './city-support.js';
import { activityOf, cell, dutyOf, follow, goalOf, homeOf, legOf, msOfDay, PEOPLE, stageOf, type Step } from './people-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const core = loadCore();
/** Without the ownership audit, which is too slow for 100 people in CI. A restored run and one Monday of `living-day.test.ts` keep it on. */
const FAST = { audit: 'off' } as const;
const { dayTemplates, facilityTypes } = core.sections;

describe('the core pack', () => {
  it('has working and school hours within the opening hours, for everybody who comes early too', () => {
    const check = (type: string, days: 'weekday' | 'weekend', [starts, ends]: readonly [string, string]): void => {
      const { hours } = facilityTypes.find((t) => t.id === type)!;
      if (hours === 'always') return;
      expect(msOfDay(starts) - dayTemplates.early * MINUTE).toBeGreaterThanOrEqual(msOfDay(hours[days]![0]));
      expect(msOfDay(ends)).toBeLessThanOrEqual(msOfDay(hours[days]![1]));
    };
    const staffed = facilityTypes.filter((t) => t.capacity.staff > 0).map((t) => t.id);
    expect(Object.keys(dayTemplates.work).sort()).toEqual(staffed.sort());
    for (const type of staffed) {
      for (const { days, hours } of dayTemplates.work[type]!) check(type, days, hours);
    }
    check('school', 'weekday', dayTemplates.study);
  });
});

describe('a week', () => {
  let done: Step[][] = [];
  /** `[day, household, portions]` for those with too little food at 16:00. */
  const short: [number, number, number][] = [];
  const city = createDistrict(core, FAST);

  it('has everybody asleep at 05:00 on Monday, and always with exactly one wake-up', () => {
    const events = city.sim.pendingEvents;
    /** Trips on their way: one starts every 10 minutes and takes 10:53. Each has one event, besides the one for the next trip. */
    const busesAt = (minute: number): number => {
      const [first, last] = core.sections.bus[kindOfDay(Math.floor(minute / (24 * 60)))].map((t) => msOfDay(t) / MINUTE) as [number, number];
      const now = minute % (24 * 60);
      return Array.from({ length: (last - first) / 10 + 1 }, (_, trip) => first + trip * 10).filter((start) => start <= now && now < start + 10 + 53 / 60).length;
    };
    const members = Array.from({ length: 40 }, (_, h) => PEOPLE.filter((c) => cell(city, c, 'household') === h).length);
    done = follow(city, 7 * 24 * 60, (minute) => {
      if (minute === 5 * 60) expect(PEOPLE.filter((c) => activityOf(city, c) !== 'sleep' || city.facilities.read.placeOf(c) !== homeOf(city, c))).toEqual([]);
      if (minute % (24 * 60) === 16 * 60) {
        members.forEach((n, h) => {
          const portions = city.stores.table('household').col('portions' as never).get(h);
          if (portions < core.sections.portions.low * n) short.push([Math.floor(minute / (24 * 60)), h, portions]);
        });
      }
      // At most one member of a household gets groceries.
      const shoppers = PEOPLE.filter((c) => activityOf(city, c) === 'shop' || (activityOf(city, c) === 'walk' && goalOf(city, c) === 'shop')).map((c) => cell(city, c, 'household'));
      if (new Set(shoppers).size < shoppers.length) throw new Error(`two members of a household shop at minute ${minute}`);
      // The run checks the invariants every minute, so each stored wake-up is pending. Walks and buses have events too, but nobody who waits, rides or comes along.
      const walking = PEOPLE.filter((c) => legOf(city, c) === 1 && city.mobility.read.leaderOf(c) === undefined).length;
      const expected = events + walking + busesAt(minute);
      if (city.sim.pendingEvents !== expected) expect([minute, city.sim.pendingEvents]).toEqual([minute, expected]);
    });
  }, SLOW);

  it('has everybody at work or school on each day of their shift, and on no other day; Thursday is a holiday', () => {
    for (const c of PEOPLE) {
      const days = done[c]!.filter(({ activity }) => activity === 'work' || activity === 'study').map(({ since }) => Math.floor(since / DAY));
      const duty = dutyOf(core, city, c);
      expect([...new Set(days)]).toEqual([0, 1, 2, 3, 4, 5, 6].filter((day) => duty?.days === kindOfDay(day)));
    }
  });

  it('brings groceries by 20:00 to every household that is short of food at 16:00 (E8)', () => {
    const firstHousehold = 1 + core.sections.district.facilities.length;
    const bought = city.postings().filter(({ reason, amount }) => reason === 'purchase' && amount === core.sections.economy.prices['shop']);
    expect(short.length).toBeGreaterThan(3);
    const late = short.filter(([day, h]) => !bought.some(({ time, from }) => from === firstHousehold + h && time >= clock(day, 16) && time < clock(day, 20)));
    // While one parent works, the other stays at home with a small child. They still have a meal for everybody.
    const members = (h: number): number[] => PEOPLE.filter((c) => cell(city, c, 'household') === h);
    expect(late.filter(([, h, portions]) => !members(h).some((c) => stageOf(city, c) === 'child') || portions < members(h).length)).toEqual([]);
    expect(late.length).toBeLessThanOrEqual(2);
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

  it('starts in time for work and school, but never later than on a day off', () => {
    for (const c of PEOPLE) {
      const duty = dutyOf(core, city, c);
      const life = done[c]!;
      const mornings = life.filter((_, i) => life[i - 1]?.activity === 'sleep').map(({ since }) => since);
      expect(mornings).toHaveLength(7);
      mornings.forEach((up, day) => {
        const usual = msOfDay(dayTemplates.getUp[stageOf(city, c)]);
        const forDuty = duty?.days === kindOfDay(day) ? duty.starts - duty.walk - dayTemplates.morning * MINUTE : Infinity;
        // A parent can get up earlier, to take the children to school.
        const child = PEOPLE.find((m) => stageOf(city, c) === 'adult' && stageOf(city, m) === 'child' && cell(city, m, 'household') === cell(city, c, 'household'));
        const school = child !== undefined && kindOfDay(day) === 'weekday' ? dutyOf(core, city, child)! : undefined;
        const forSchool = school === undefined ? Infinity : school.starts - school.walk - dayTemplates.morning * MINUTE;
        expect(up - day * DAY).toBeLessThanOrEqual(Math.min(forDuty, usual + dayTemplates.spread * MINUTE));
        expect(up - day * DAY).toBeGreaterThanOrEqual(Math.min(forDuty - dayTemplates.early * MINUTE, forSchool - dayTemplates.early * MINUTE, usual));
      });
    }
  });
});

describe('the plan of the day', () => {
  /** When everybody leaves on day 0, planned at 03:00; 0 for nobody. */
  const leaving = (city: City): number[] => (city.sim.advanceTo(simTime(clock(0, 3))), PEOPLE.map((c) => cell(city, c, 'leave')));

  it('has work and school on the days of each shift, also when the run starts on another day', () => {
    const friday = createDistrict(core, FAST, 4);
    const saturday = createDistrict(core, FAST, 5);
    expect(leaving(friday).map((t) => t > 0)).toEqual(PEOPLE.map((c) => stageOf(friday, c) !== 'child' && dutyOf(core, friday, c)?.days === 'weekday'));
    expect(leaving(saturday).map((t) => t > 0)).toEqual(PEOPLE.map((c) => dutyOf(core, saturday, c)?.days === 'weekend'));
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

it('whoever comes to work before it opens waits at the door, and works that day', () => {
  // People come up to two hours early, and no place opens that long before the first shift.
  const early = editedCore((sections) => void ((sections.dayTemplates as unknown as { early: number }).early = 120));
  const city = createDistrict(early, FAST);
  const { placeOf } = city.facilities.read;
  // The school is closed too when parents bring their children, and then one of them stays at home.
  const withChild = new Set(PEOPLE.filter((c) => stageOf(city, c) === 'child').map((c) => cell(city, c, 'household')));
  const workers = PEOPLE.filter((c) => !withChild.has(cell(city, c, 'household'))).flatMap((c) => {
    const duty = dutyOf(early, city, c);
    return duty?.days === 'weekday' && stageOf(city, c) === 'adult' ? [{ c, place: duty.place }] : [];
  });
  const [atTheDoor, worked] = [new Set<number>(), new Set<number>()];
  for (let minute = 4 * 60; minute < 24 * 60; minute++) {
    city.sim.advanceTo(simTime(minute * MINUTE));
    for (const { c, place } of workers) {
      if (placeOf(c) === place) worked.add(c);
      else if (city.mobility.read.standsAt(c) === place) atTheDoor.add(c);
    }
  }
  expect(atTheDoor.size).toBeGreaterThan(0);
  expect(workers.filter(({ c }) => !worked.has(c))).toEqual([]);
}, SLOW);
