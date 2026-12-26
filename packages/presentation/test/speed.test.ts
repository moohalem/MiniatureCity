import { describe, expect, it } from 'vitest';
import { crowdAt, standInsAt, summary, type Recording } from '../src/recording.js';
import { Sharpness } from '../src/sharpness.js';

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

  it('knows what the screen can show, and that a long pause is not a late picture', () => {
    expect([1, 1.6, 3].map((screen) => new Sharpness(screen).value)).toEqual([1, 1.6, 2]);
    expect(draw(new Sharpness(1), 5, 60)).toBe(1);
    const sharpness = new Sharpness(2);
    for (let i = 0; i < 100; i++) sharpness.picture(1000);
    expect(sharpness.value).toBe(2);
  });
});

describe('a recording', () => {
  const recording: Recording = {
    length: 10_000,
    moves: [
      { kind: 'car', line: [0, 0, 1000, 0, 100, 3000, 0, 100, 5000] },
      { kind: 'person', line: [5, 5, 0, 15, 5, 10_000] },
    ],
  };

  it('has everybody where they were, only while they were on the way, and again from the beginning', () => {
    const at = (time: number): unknown[] => standInsAt(recording, time).map(({ kind, x, y }) => [kind, x, y]);
    expect(at(0)).toEqual([['person', 5, 5]]);
    expect(at(2000)).toEqual([['car', 0, 50], ['person', 7, 5]]);
    expect(at(4000)).toEqual([['car', 0, 100], ['person', 9, 5]]);
    expect(at(6000)).toEqual([['person', 11, 5]]);
    expect(at(12_000)).toEqual(at(2000));
    expect(standInsAt(recording, 2000)[0]!.angle).toBeCloseTo(Math.PI / 2);
  });

  it('makes a crowd in one place, and nobody in it jumps', () => {
    const crowd = (time: number) => crowdAt(recording, time, { x: 50, y: 60 }, 200, 20);
    for (let time = 0; time < 25_000; time += 100) {
      const [before, after] = [crowd(time), crowd(time + 100)];
      expect(before).toHaveLength(200);
      for (const [i, { x, y }] of before.entries()) {
        expect(Math.hypot(x - 50, y - 60)).toBeLessThan(27);
        expect(Math.hypot(after[i]!.x - x, after[i]!.y - y)).toBeLessThan(0.11);
      }
    }
  });

  it('has a summary', () => {
    expect(summary(Array.from({ length: 200 }, (_, i) => 200 - i))).toEqual({ half: 100, p95: 190, p99: 198, slowest: 200 });
    expect(summary([])).toEqual({ half: 0, p95: 0, p99: 0, slowest: 0 });
  });
});
