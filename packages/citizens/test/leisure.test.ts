import { DAY, HOUR, MINUTE } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { isFree, leisureSchema, outingStart } from '../src/leisure.js';

const good = { activities: ['stroll'], chance: { weekday: 15, weekend: 40 }, starts: { weekday: ['17:30', '19:30'], weekend: ['10:00', '10:00'] }, family: 60, event: { weekday: 12, weekend: 6 }, friend: 70, minutes: 90 };

describe('leisureSchema', () => {
  it('accepts the numbers of the plan', () => expect(leisureSchema.parse(good)).toEqual(good));

  it.each([
    ['no activity', { activities: [] }],
    ['a chance above 100', { chance: { weekday: 15, weekend: 101 } }],
    ['a chance for an event above 100', { event: { weekday: 101, weekend: 6 } }],
    ['a start that is not on a half hour', { starts: { ...good.starts, weekend: ['10:00', '10:45'] } }],
    ['a last start before the first', { starts: { ...good.starts, weekend: ['10:00', '09:30'] } }],
    ['an outing of less than half an hour', { minutes: 29 }],
  ])('refuses %s', (_, change) => expect(leisureSchema.safeParse({ ...good, ...change }).success).toBe(false));
});

it('starts an outing on each half hour of the window, both ends included', () => {
  const leisure = leisureSchema.parse(good);
  const starts = [0, 0.199, 0.2, 0.5, 0.999999].map((random) => (outingStart(leisure, 2, 'weekday', random) - 2 * DAY) / HOUR);
  expect(starts).toEqual([17.5, 17.5, 18, 18.5, 19.5]);
  expect(outingStart(leisure, 5, 'weekend', 0.999999)).toBe(5 * DAY + 10 * HOUR);
});

it('is free with an hour between work and the outing, before and after', () => {
  const [start, end] = [17 * HOUR, 18.5 * HOUR];
  expect(isFree(start, end, 8 * HOUR, 16 * HOUR)).toBe(true);
  expect(isFree(start, end, 8 * HOUR, 16 * HOUR + MINUTE)).toBe(false);
  expect(isFree(start, end, 19.5 * HOUR, 22 * HOUR)).toBe(true);
  expect(isFree(start, end, 19.5 * HOUR - MINUTE, 22 * HOUR)).toBe(false);
});
