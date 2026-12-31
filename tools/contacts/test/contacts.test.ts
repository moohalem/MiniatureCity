import { describe, expect, it } from 'vitest';
import { countOf, judge, type Count, type Exception, type Finding } from '../src/judge.js';
import { sceneOf, SCENES } from '../src/scenes.js';
import { watch } from '../src/watch.js';

const pair = (kind: string, measure: Finding['measure'] = 'fire engines'): Finding => ({ measure, kind, value: 1, scene: 'a scene', detail: 'somebody' });
const cars = (n: number): Finding[] => Array.from({ length: n }, () => pair('car'));
const failuresOf = (findings: Finding[], last: Count, exceptions: Exception[] = []): readonly string[] => judge(countOf(findings), last, exceptions).failures;

describe('the verdict', () => {
  it('is good only if every goal is met', () => {
    expect(failuresOf([], {})).toEqual([]);
    expect(failuresOf([], { 'fire engines': { car: 9 } })).toEqual([]);
  });

  it('fails for a contact over the goal, also if it is as old as the last count', () => {
    expect(failuresOf(cars(9), { 'fire engines': { car: 9 } })).toEqual(['fire engines: 9, OVER THE GOAL']);
    expect(failuresOf(cars(8), { 'fire engines': { car: 9 } })).toEqual(['fire engines: 8, OVER THE GOAL']);
  });

  it('fails for more than in the last count and for a new kind, also below the goal', () => {
    const window = (kind: string, n: number) => Array.from({ length: n }, () => pair(kind, 'six windows'));
    expect(failuresOf(window('car', 5), { 'six windows': { car: 5 } })).toEqual([]);
    expect(failuresOf(window('car', 6), { 'six windows': { car: 5 } })).toEqual(['six windows: 6, MORE than in the last count (5)']);
    expect(failuresOf(window('bus', 1), { 'six windows': { car: 5 } })).toEqual(['six windows: 1, NEW: bus']);
  });

  it('takes an exception only for its kind and its number, and always lists it', () => {
    const exception: Exception = { measure: 'fire engines', kind: 'car', number: 9, decision: 'a decision', phase: 'Phase 9' };
    const last = { 'fire engines': { car: 9, bus: 1 } };
    expect(failuresOf(cars(9), last, [exception])).toEqual([]);
    expect(failuresOf([...cars(8), pair('bus')], last, [exception])).toEqual(['fire engines: 9, OVER THE GOAL']);
    expect(failuresOf(cars(10), last, [exception])).toEqual(['fire engines: 10, OVER THE GOAL']);
    expect(judge({}, {}, [exception]).lines.at(-1)).toContain('fire engines, car: at most 9, until Phase 9 (a decision)');
    expect(judge({}, {}, []).lines.at(-1)).toBe('Exceptions accepted by the owner: none.');
  });

  it('compares shares with their limit, by the worst scene', () => {
    const share = (value: number): Finding => ({ ...pair('the worst scene', 'vehicles off their place, in %'), value });
    expect(failuresOf([share(4), share(3)], {})).toEqual([]);
    expect(failuresOf([share(4), share(6)], {})).toEqual(['vehicles off their place, in %: 6, OVER THE GOAL']);
  });
});

it('every scene has a name of its own, and six are the windows of the count before Phase 7', () => {
  expect(new Set(SCENES.map(({ name }) => name)).size).toBe(SCENES.length);
  expect(SCENES.filter(({ isWindow }) => isWindow)).toHaveLength(6);
});

it('watches a town: the same twice, with vehicles near their places', { timeout: 120_000 }, () => {
  const places = sceneOf('vehicle places', 'old-town', 1, 17, 1, 100, { size: 'town' });
  const found = watch(places);
  expect(found.filter(({ measure }) => measure === 'vehicles off their place, in %')[0]!.value).toBeLessThan(5);
  expect(watch(places)).toEqual(found);
  for (const look of ['street', 'engines', 'people places'] as const) expect(watch(sceneOf(look, 'old-town', 1, 17, 2, 100, { size: 'town' }))).toBeInstanceOf(Array);
});
