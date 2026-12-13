import { describe, expect, it } from 'vitest';
import { DetMap, HandleSet, IntQueue, KernelError, makeHandle } from '../src/index.js';

describe('DetMap', () => {
  it('iterates in insertion order; set keeps position; delete + set appends', () => {
    const m = new DetMap<string, number>();
    m.set('b', 1).set('a', 2).set('c', 3);
    m.set('b', 10);
    expect([...m.keys()]).toEqual(['b', 'a', 'c']);
    m.delete('b');
    m.set('b', 11);
    expect([...m]).toEqual([['a', 2], ['c', 3], ['b', 11]]);
    expect([...m.values()]).toEqual([2, 3, 11]);
    expect([...m.entries()].length).toBe(3);
    const seen: string[] = [];
    m.forEach((v, k) => seen.push(`${k}=${v}`));
    expect(seen).toEqual(['a=2', 'c=3', 'b=11']);
    expect([m.size, m.has('a'), m.get('zz'), m.delete('zz')]).toEqual([3, true, undefined, false]);
    m.clear();
    expect(m.size).toBe(0);
  });
});

describe('HandleSet', () => {
  it('iterates in ascending slot index regardless of insertion order', () => {
    const s = new HandleSet<'v'>(8);
    for (const i of [70, 3, 200, 31, 32, 0]) s.add(makeHandle(i, 1));
    expect(s.toArray().map((h) => h & 0xffffff)).toEqual([0, 3, 31, 32, 70, 200]);
    expect([...s].length).toBe(6);
    expect(s.capacity).toBeGreaterThanOrEqual(201);
  });

  it('tracks generations: stale handles are not members', () => {
    const s = new HandleSet<'v'>();
    const a1 = makeHandle<'v'>(5, 1);
    const a2 = makeHandle<'v'>(5, 2);
    expect(s.add(a1)).toBe(true);
    expect(s.add(a1)).toBe(false);
    expect(s.has(a2)).toBe(false);
    expect(s.delete(a2)).toBe(false);
    expect(s.add(a2)).toBe(true); // replaces the stale generation in the same slot
    expect([s.size, s.has(a1), s.has(a2)]).toEqual([1, false, true]);
    expect(s.has(makeHandle(10_000, 0))).toBe(false);
    expect(s.delete(a2)).toBe(true);
    expect(s.size).toBe(0);
    s.add(a1);
    s.clear();
    expect([s.size, s.toArray()]).toEqual([0, []]);
  });
});

describe('IntQueue', () => {
  it('is FIFO, grows, and keeps safe integers exact', () => {
    const q = new IntQueue(4);
    const big = Number.MAX_SAFE_INTEGER;
    for (const v of [1, 2, 3, 4, 5, big, -7, 0xffff_ffff]) q.push(v);
    expect(q.capacity).toBeGreaterThanOrEqual(8);
    expect([q.size, q.peek(), q.at(5), q.at(99), q.at(-1)]).toEqual([8, 1, big, undefined, undefined]);
    expect(q.shift()).toBe(1);
    expect(q.toArray()).toEqual([2, 3, 4, 5, big, -7, 0xffff_ffff]);
    expect([...q]).toEqual(q.toArray());
    q.clear();
    expect([q.size, q.peek()]).toEqual([0, undefined]);
    expect(() => q.shift()).toThrow(KernelError);
    expect(() => q.push(0.5)).toThrow(KernelError);
  });

  it('wraps around the ring before growing', () => {
    const q = new IntQueue(4);
    const model: number[] = [];
    for (let round = 0; round < 10; round++) {
      q.push(round);
      q.push(round + 100);
      model.push(round, round + 100);
      expect(q.shift()).toBe(model.shift());
    }
    expect(q.toArray()).toEqual(model);
    expect(q.capacity).toBe(16);
  });
});
