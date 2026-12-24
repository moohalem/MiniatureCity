/** The citizens' days in the real host: planning, getting up, eating and going to bed (Phase 1 PR 8). */
import { ACTIVITIES, LIFE_STAGES, type Activity, type LifeStage } from '@cityscape/citizens';
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { clock, createDistrict, editedCore, loadCore, restoreDistrict, walkTimes, type City } from './city-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const core = loadCore();
const { dayTemplates, district, facilityTypes } = core.sections;
const PEOPLE = Array.from({ length: 100 }, (_, i) => i);
const msOfDay = (hhmm: string): number => Number(hhmm.split(':')[0]) * HOUR + Number(hhmm.split(':')[1]) * MINUTE;

const cell = ({ stores }: City, citizen: number, column: string): number => stores.table('citizen').col(column as never).get(citizen);
const activityOf = (city: City, citizen: number): Activity => ACTIVITIES[cell(city, citizen, 'activity')]!;
const stageOf = (city: City, citizen: number): LifeStage => LIFE_STAGES[cell(city, citizen, 'stage')]!;
const homeOf = (city: City, citizen: number): number => city.stores.table('household').col('home' as never).get(cell(city, citizen, 'household'));
/** Work or school: the walk to it, and when it starts. */
function dutyOf(city: City, citizen: number): { walk: number; starts: number } | undefined {
  const work = city.economy.read.positionOf(citizen)?.facility;
  const place = work ?? cell(city, citizen, 'school') - 1;
  if (place < 0) return undefined;
  return { walk: walkTimes(core)[homeOf(city, citizen)]![place]!, starts: msOfDay(work === undefined ? dayTemplates.study[0] : dayTemplates.work[district.facilities[place]!.type]![0]) };
}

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

describe('a week at home', () => {
  /** What each citizen did, in order: `[since, activity]`. */
  const done = PEOPLE.map((): [number, Activity][] => []);
  // Without the ownership audit, which is too slow for days of 100 people. The test of saving and loading keeps it on.
  const city = createDistrict(core, { audit: 'off' });

  it('has everybody asleep at 05:00, always at home, and with exactly one wake-up', () => {
    const events = city.sim.pendingEvents;
    for (let minute = 0; minute <= 7 * 24 * 60; minute++) {
      // The run checks the invariants every minute, so each stored wake-up is pending.
      city.sim.advanceTo(simTime(minute * MINUTE));
      const wrong = PEOPLE.filter((c) => city.facilities.read.placeOf(c) !== homeOf(city, c));
      if (minute === 5 * 60) wrong.push(...PEOPLE.filter((c) => activityOf(city, c) !== 'sleep'));
      if (wrong.length > 0 || city.sim.pendingEvents !== events) expect([minute, wrong, city.sim.pendingEvents]).toEqual([minute, [], events]);
      for (const c of PEOPLE) {
        const [since, activity] = [cell(city, c, 'since'), activityOf(city, c)];
        const last = done[c]!.at(-1);
        if (last?.[0] !== since || last[1] !== activity) done[c]!.push([since, activity]);
      }
    }
  }, SLOW);

  it('has at least two meals a day, and nights of 6 to 10 hours', () => {
    for (const life of done) {
      const meals = Array.from({ length: 7 }, (_, day) => life.filter(([since, activity]) => activity === 'eat' && Math.floor(since / DAY) === day).length);
      expect(Math.min(...meals)).toBeGreaterThanOrEqual(2);
      // Neither the first night, which starts at midnight, nor the one that is still running.
      const nights = life.flatMap(([since, activity], i) => (activity === 'sleep' && i > 0 && i + 1 < life.length ? [(life[i + 1]![0] - since) / HOUR] : []));
      expect(nights).toHaveLength(6);
      expect(Math.min(...nights)).toBeGreaterThanOrEqual(6);
      expect(Math.max(...nights)).toBeLessThanOrEqual(10);
    }
  });

  it('starts in time for work and school from Monday to Friday, and by the template on other days', () => {
    for (const c of PEOPLE) {
      const duty = dutyOf(city, c);
      const life = done[c]!;
      const mornings = life.filter((_, i) => life[i - 1]?.[1] === 'sleep').map(([since]) => since);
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
    const friday = createDistrict(core, {}, 4);
    expect(leaving(friday).map((t) => t > 0)).toEqual(PEOPLE.map((c) => stageOf(friday, c) !== 'retiree'));
    expect(leaving(createDistrict(core, {}, 5))).toEqual(PEOPLE.map(() => 0));
  });

  it('differs with the seed, but the people do not', () => {
    const [a, b, other] = [createDistrict(core), createDistrict(core), createDistrict(core, {}, 0, 2)];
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
  const whole = createDistrict(core);
  whole.sim.advanceTo(until);
  const first = createDistrict(core);
  first.sim.advanceTo(simTime(clock(0, 7, 15) + 1234));
  expect(PEOPLE.filter((c) => activityOf(first, c) === 'eat').length).toBeGreaterThan(10);
  const rest = await restoreDistrict(await first.sim.save(), core);
  rest.sim.advanceTo(until);
  expect(rest.minutes).toHaveLength(105);
  expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
}, SLOW);
