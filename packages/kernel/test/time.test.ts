import { describe, expect, it } from 'vitest';
import {
  DAY, HOUR, KernelError, MINUTE, SimClock, TICK, addDuration, calendarOf, duration, elapsed, isGridInstant,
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

  it('calendarOf derives day, time of day, day of week and day kind', () => {
    const t = simTime(2 * DAY + 7 * HOUR + 30 * MINUTE);
    expect(calendarOf(t)).toEqual({ day: 2, timeOfDay: 7 * HOUR + 30 * MINUTE, dayOfWeek: 2, dayKind: 'weekday' });
    expect(calendarOf(simTime(5 * DAY)).dayKind).toBe('weekend'); // Saturday
    expect(calendarOf(simTime(0), 6)).toMatchObject({ dayOfWeek: 6, dayKind: 'weekend' });
    expect(calendarOf(simTime(DAY), 6)).toMatchObject({ dayOfWeek: 0, dayKind: 'weekday' });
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
