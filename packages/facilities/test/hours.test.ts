import { DAY, HOUR, MINUTE, simTime, SimClock, type DayOfWeek } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { hoursSchema, isOpenAt, nextChange, type Hours } from '../src/hours.js';

const MONDAY = 0, SATURDAY = 5;
/** `at(5, 8, 30)`: 08:30 on day 5. */
const at = (day: number, hour: number, minute = 0) => simTime(day * DAY + hour * HOUR + minute * MINUTE);

/** The calendar of a run that starts on `start`. */
const from = (start: DayOfWeek, holidays: number[] = []) => {
  const clock = new SimClock(simTime(0), start, holidays);
  return (day: number) => clock.dayKindOf(day);
};

const problems = (hours: unknown): string[] => {
  const r = hoursSchema.safeParse(hours);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

const shop: Hours = { weekday: ['07:00', '21:00'], weekend: ['08:30', '18:00'] };
const office: Hours = { weekday: ['07:00', '19:00'], weekend: null };
const club: Hours = { weekday: ['18:00', '02:00'], weekend: ['20:00', '04:00'] };

describe('hoursSchema', () => {
  it('accepts day, night and closed days, and returns them unchanged', () => {
    for (const hours of ['always', shop, office, club, { weekday: ['08:00', '00:00'], weekend: null }]) expect(hoursSchema.parse(hours)).toEqual(hours);
  });

  it('refuses hours that make no sense', () => {
    expect(problems({ weekday: null, weekend: null })).toEqual([': never opens']);
    expect(problems({ ...shop, weekday: ['07:00', '07:00'] })[0]).toMatch(/^weekday: opens and closes at the same time/);
    expect(problems({ ...shop, weekday: ['07:00', '24:00'] })[0]).toMatch(/^weekday\.1: must be a time/);
    expect(problems({ ...shop, weekday: ['7:00', '21:00'] })[0]).toMatch(/^weekday\.0: must be a time/);
    expect(problems({ weekday: ['07:00', '21:00'] })).toHaveLength(1);
    expect(problems('never')).toHaveLength(1);
  });

  it('refuses a night that reaches the opening of the next day', () => {
    expect(problems({ weekday: ['18:00', '09:00'], weekend: ['08:00', '20:00'] })).toEqual(['weekday.1: must close before the next day opens at 08:00']);
    expect(problems({ weekday: ['08:00', '20:00'], weekend: ['18:00', '08:00'] })).toEqual(['weekend.1: must close before the next day opens at 08:00']);
    expect(problems({ weekday: ['18:00', '07:59'], weekend: ['08:00', '20:00'] })).toEqual([]);
  });
});

describe('opening hours', () => {
  const open = (hours: Hours, t: number, start: DayOfWeek = MONDAY): boolean => isOpenAt(hours, simTime(t), from(start));

  it('are open from the opening time up to, but not including, the closing time', () => {
    expect([open(shop, at(0, 7) - 1), open(shop, at(0, 7)), open(shop, at(0, 21) - 1), open(shop, at(0, 21))]).toEqual([false, true, true, false]);
    expect([open(shop, at(5, 8)), open(shop, at(5, 8, 30)), open(shop, at(6, 18))]).toEqual([false, true, false]);
    expect([open(office, at(4, 12)), open(office, at(5, 12)), open(office, at(7, 12))]).toEqual([true, false, true]);
    expect(open('always', at(3, 3))).toBe(true);
  });

  it('belong to the day they start on when they run past midnight', () => {
    // Friday night ends at 02:00 and Saturday night at 04:00; so does Sunday night, on a Monday.
    expect([open(club, at(5, 1, 59)), open(club, at(5, 2)), open(club, at(6, 3, 59)), open(club, at(7, 3, 59)), open(club, at(7, 4))]).toEqual([true, false, true, true, false]);
    // A run that starts on a Monday at 00:00 starts in Sunday night.
    expect([open(club, at(0, 3)), open(club, at(0, 5))]).toEqual([true, false]);
  });

  it('follow the weekday of day 0', () => {
    expect([open(office, at(0, 12), SATURDAY), open(office, at(2, 12), SATURDAY)]).toEqual([false, true]);
  });

  it('are those of the weekend on a holiday', () => {
    const [open, next] = [(t: number) => isOpenAt(office, simTime(t), from(MONDAY, [3])), nextChange(office, at(2, 19), from(MONDAY, [3]))];
    expect([open(at(2, 12)), open(at(3, 12)), open(at(4, 12)), next]).toEqual([true, false, true, at(4, 7)]);
  });

  it('give the next opening or closing', () => {
    const next = (hours: Hours, t: number, start: DayOfWeek = MONDAY) => nextChange(hours, simTime(t), from(start));
    expect(next('always', 0)).toBeUndefined();
    expect(next(shop, 0)).toBe(at(0, 7));
    expect(next(shop, at(0, 7))).toBe(at(0, 21));
    expect(next(shop, at(4, 21))).toBe(at(5, 8, 30));
    expect(next(office, at(4, 19))).toBe(at(7, 7));
    expect(next(office, 0, SATURDAY)).toBe(at(2, 7));
    expect(next(club, 0)).toBe(at(0, 4));
    expect(next(club, at(4, 18))).toBe(at(5, 2));
    expect(next(club, at(5, 2))).toBe(at(5, 20));
    // Open on weekends only: from Sunday evening, six days ahead.
    expect(next({ weekday: null, weekend: ['10:00', '12:00'] }, at(6, 12))).toBe(at(12, 10));
  });
});
