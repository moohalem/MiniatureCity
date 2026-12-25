import { describe, expect, it } from 'vitest';
import {
  DAY, HOUR, KernelError, MINUTE, SimClock, TICK, addDuration, duration, elapsed, isGridInstant,
  nextGrid, simTime,
} from '../src/index.js';

describe('SimTime and Duration (SIMULATION §2.1, ADR-007)', () => {
  it('accepts non-negative safe integers only', () => {
    expect(simTime(0)).toBe(0);
    expect(simTime(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    for (const bad of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Infinity]) {
      expect(() => simTime(bad)).toThrow(KernelError);
      expect(() => duration(bad)).toThrow(KernelError);
    }
  });

  it('constants are integer milliseconds', () => {
    expect([TICK, MINUTE, HOUR, DAY]).toEqual([100, 60_000, 3_600_000, 86_400_000]);
  });

  it('addDuration guards the safe-integer range; elapsed refuses negative spans', () => {
    expect(addDuration(simTime(5), duration(7))).toBe(12);
    expect(() => addDuration(simTime(Number.MAX_SAFE_INTEGER), duration(1))).toThrow(KernelError);
    expect(elapsed(simTime(3), simTime(10))).toBe(7);
    expect(() => elapsed(simTime(10), simTime(3))).toThrow(KernelError);
  });

  it('nextGrid is the smallest k·TICK strictly after now', () => {
    expect(nextGrid(simTime(0))).toBe(100);
    expect(nextGrid(simTime(99))).toBe(100);
    expect(nextGrid(simTime(100))).toBe(200);
    expect(nextGrid(simTime(101))).toBe(200);
    expect(isGridInstant(simTime(300))).toBe(true);
    expect(isGridInstant(simTime(301))).toBe(false);
  });

});

describe('SimClock', () => {
  it('advances monotonically and exposes the calendar', () => {
    const c = new SimClock(simTime(0), 4);
    c.advanceTo(simTime(DAY + HOUR));
    expect([c.now, c.day, c.timeOfDay, c.dayOfWeek, c.dayKind, c.startDayOfWeek]).toEqual([DAY + HOUR, 1, HOUR, 5, 'weekend', 4]);
    c.advanceTo(simTime(DAY + HOUR)); // same instant is allowed
    expect(() => c.advanceTo(simTime(DAY))).toThrow(/backwards/);
  });

  it('knows what kind of day every day is, with the holidays of each year', () => {
    const c = new SimClock(simTime(0), 0, [3, 94]);
    const days = (test: (day: number) => boolean) => Array.from({ length: 10 }, (_, day) => day).filter(test);
    expect(days((day) => c.dayKindOf(day) === 'weekend')).toEqual([3, 5, 6]);
    expect(days((day) => c.isHoliday(day))).toEqual([3]);
    // The same Thursday after a year of 52 weeks, and the Sunday before the run.
    expect([c.isHoliday(364 + 3), c.isHoliday(365 + 3), c.dayKindOf(-1), c.dayKindOf(364 * 2 + 94)]).toEqual([true, false, 'weekend', 'weekend']);
    c.advanceTo(simTime(3 * DAY + HOUR));
    expect([c.dayOfWeek, c.dayKind]).toEqual([3, 'weekend']);
    expect(new SimClock(simTime(0), 6).dayKindOf(1)).toBe('weekday');
  });

  it('counts micro steps and restores from a snapshot', () => {
    const c = new SimClock();
    c.countMicroStep();
    c.countMicroStep();
    expect(c.microSteps).toBe(2);
    c.restore(simTime(500), 7);
    expect([c.now, c.microSteps]).toEqual([500, 7]);
    expect(() => c.restore(simTime(1), -1)).toThrow(KernelError);
  });
});
