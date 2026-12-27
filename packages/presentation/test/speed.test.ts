import { describe, expect, it } from 'vitest';
import { QUALITY } from '../src/quality.js';
import { Sharpness } from '../src/sharpness.js';
import { crowdAt, summary } from '../src/speed.js';

describe('Sharpness', () => {
  /** `rounds` times 60 pictures, of which `late` come too late. */
  const draw = (sharpness: Sharpness, rounds: number, late = 0): number => {
    for (let i = 0; i < rounds * 60; i++) sharpness.picture(i % 60 < late ? 33 : 17);
    return sharpness.value;
  };

  it('gets softer when more than 5% of the pictures are late, and never softer than 1.25', () => {
    const sharpness = new Sharpness(2);
    expect([draw(sharpness, 1, 3), draw(sharpness, 1, 4), draw(sharpness, 1, 4), draw(sharpness, 9, 60)]).toEqual([2, 1.75, 1.5, 1.25]);
  });

  it('tries to be sharper after ten good rounds, and waits longer when that fails', () => {
    const sharpness = new Sharpness(2);
    draw(sharpness, 1, 60);
    expect([draw(sharpness, 9), draw(sharpness, 1), draw(sharpness, 1, 60)]).toEqual([1.75, 2, 1.75]);
    expect([draw(sharpness, 19), draw(sharpness, 1)]).toEqual([1.75, 2]);
  });

  it('stays inside the range of the level, and does not change in Low and Ultra', () => {
    const range = (level: keyof typeof QUALITY, screen: number) => {
      const sharpness = new Sharpness(screen, QUALITY[level].sharpness);
      return [sharpness.value, draw(sharpness, 9, 60)];
    };
    expect([range('low', 2), range('medium', 2), range('high', 2), range('ultra', 2), range('ultra', 3)]).toEqual([[1, 1], [1.5, 1.25], [1.75, 1.25], [2, 2], [3, 3]]);
    expect([range('high', 1), range('high', 1.5)]).toEqual([[1, 1], [1.5, 1.25]]);
  });

  it('knows what the screen can show, and that a long pause is not a late picture', () => {
    expect([1, 1.6, 3].map((screen) => new Sharpness(screen).value)).toEqual([1, 1.6, 2]);
    expect(draw(new Sharpness(1), 5, 60)).toBe(1);
    const sharpness = new Sharpness(2);
    for (let i = 0; i < 100; i++) sharpness.picture(1000);
    expect(sharpness.value).toBe(2);
  });
});

describe('the speed check', () => {
  it('has a crowd in one place, and everybody in it walks forwards', () => {
    const crowd = (time: number) => crowdAt(time, { x: 50, y: 60 }, 200, 20);
    const [before, after] = [crowd(5000), crowd(5100)];
    expect(before).toHaveLength(200);
    for (const [i, { x, y, angle }] of before.entries()) {
      const [dx, dy] = [after[i]!.x - x, after[i]!.y - y];
      expect(Math.hypot(x - 50, y - 60)).toBeLessThan(23);
      expect(Math.hypot(dx, dy)).toBeCloseTo(0.13, 2);
      expect(Math.cos(Math.atan2(dy, dx) - angle)).toBeGreaterThan(0.99);
    }
  });

  it('has a summary', () => {
    expect(summary(Array.from({ length: 200 }, (_, i) => 200 - i))).toEqual({ half: 100, p95: 190, p99: 198, slowest: 200 });
    expect(summary([])).toEqual({ half: 0, p95: 0, p99: 0, slowest: 0 });
  });
});
