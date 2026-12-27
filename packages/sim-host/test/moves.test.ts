/** `city.moves` (PHASE_6_PLAN.md §4.2 and §9): whoever adds up the answers knows as much as a complete one says. */
import { HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import type { MovingState } from '@cityscape/mobility';
import { expect, it } from 'vitest';
import { cityQueries, restoreSimulation, type CityMoves, type Simulation } from '../src/index.js';
import { mobilityOf, upTo } from './cars-support.js';
import { loadCore, createDistrict } from './city-support.js';
import { citizensOf, facilitiesOf, load, SLOW, start } from './town-support.js';

const core = loadCore();
const ask = (sim: Simulation, since: number): CityMoves => cityQueries(core)['city.moves'](sim, { since }) as CityMoves;

/** Adds up answers as a page does. */
class Page {
  now = 0;
  states = new Map<string, MovingState[]>();

  hear({ now, complete, states }: CityMoves): void {
    if (complete) this.states.clear();
    for (const state of states) {
      const key = `${state.kind} ${state.id}`;
      this.states.set(key, [...(this.states.get(key) ?? []).filter(({ from }) => from < state.from), state]);
    }
    this.now = now;
  }

  /** What everybody and everything does now, and from then on. Since when, and which way it has behind it, does not count. */
  facts(): Map<string, unknown> {
    const facts = new Map<string, unknown>();
    for (const [key, states] of this.states) {
      const at = states.findLastIndex(({ from }) => from <= this.now);
      const [state, next] = [states[at], states[at + 1]];
      if (state?.does === 'ends' && next === undefined) continue;
      facts.set(key, [state && fact(state, this.now), next && fact(next, this.now)]);
    }
    return facts;
  }
}

function fact(state: MovingState, now: number): unknown {
  if (state.does !== 'moves') {
    const { from: _, ...rest } = state;
    return rest;
  }
  const { line, from } = state;
  if (from > now) return { from, line };
  if (now >= line.at(-1)!) return { stands: line.slice(-3, -1) };
  // The rest of the way.
  let i = 0;
  while (line[i + 5]! <= now) i += 3;
  return { along: line.slice(i + 3), place: placeOf(line, now) };
}

function placeOf(line: readonly number[], now: number): { x: number; y: number } {
  let i = 0;
  while (i < line.length - 6 && line[i + 5]! < now) i += 3;
  const [ax, ay, a, bx, by, b] = line.slice(i, i + 6) as [number, number, number, number, number, number];
  const part = b === a ? 1 : Math.max(0, Math.min(1, (now - a) / (b - a)));
  return { x: ax + (bx - ax) * part, y: ay + (by - ay) * part };
}

/** The same facts, up to the last digits of the numbers. */
const same = (a: Page, b: Page): void => {
  const [mine, theirs] = [a.facts(), b.facts()];
  expect([...mine.keys()].sort()).toEqual([...theirs.keys()].sort());
  const round = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
  for (const [key, value] of theirs) if (round(mine.get(key)) !== round(value)) expect([key, mine.get(key)]).toEqual([key, value]);
};

const now = (sim: Simulation): Page => {
  const page = new Page();
  page.hear(ask(sim, 0));
  return page;
};

/** Numbers from 0 to 1. */
function dice(seed: number): () => number {
  let n = seed;
  return () => ((n = (n * 48_271) % 2_147_483_647) / 2_147_483_647);
}

it.each(['grid-city', 'old-town', 'garden-suburb'])('the sum of all answers is a complete answer, all day, with pauses of the page and in the rain: %s', async (character) => {
  const sim = start(undefined, undefined, character);
  const unasked = start(undefined, undefined, character);
  const { positionOf, cars, vehicles } = mobilityOf(sim);
  const everybody = upTo(citizensOf(sim).count());
  const { placeOf: insideOf } = facilitiesOf(sim);
  const [page, next] = [new Page(), dice(7)];
  const does = new Map<string, number>();
  let [complete, asked, umbrellas] = [0, 0, 0];
  /** An hour of rain when most people are on their way, and showers all day. */
  const rain = [7 * HOUR + 50 * MINUTE, 8 * HOUR + 50 * MINUTE, 12 * HOUR + 3 * MINUTE, 12 * HOUR + 10 * MINUTE, 17 * HOUR + 3 * MINUTE, 18 * HOUR + 5 * MINUTE];
  let showers = 0;
  while (sim.now < 24 * HOUR) {
    if (sim.now >= (rain[showers] ?? Infinity)) {
      const command = { k: 'setRain', raining: showers % 2 === 0 };
      showers += 1;
      unasked.advanceTo(sim.now);
      for (const run of [sim, unasked]) run.submit(command);
    }
    // A tenth of a second at 600×, at 1×, and now and then a page that was in the background.
    const kind = next();
    sim.advanceTo(simTime(sim.now + (kind < 0.02 ? Math.round(next() * 20 * MINUTE) : kind < 0.5 ? 100 : MINUTE)));
    const answer = ask(sim, page.now);
    page.hear(answer);
    if (answer.raining) umbrellas += answer.states.filter((state) => state.umbrella).length;
    asked += 1;
    complete += answer.complete ? 1 : 0;
    for (const { kind: what, does: how } of answer.complete ? [] : answer.states) does.set(`${what} ${how}`, (does.get(`${what} ${how}`) ?? 0) + 1);
    same(page, now(sim));

    // Everybody has one state exactly if they are outside, and everything on the road has one too.
    const facts = page.facts();
    const outside = everybody.filter((c) => insideOf(c) === undefined);
    expect([...facts.keys()].sort()).toEqual([...outside.map((c) => `person ${c}`), ...cars().map(({ people: [driver] }) => `car ${driver}`), ...vehicles().map(({ line, start: from }) => `${sim.world!.lineKind(line)} ${from * sim.world!.lineCount + line}`)].sort());
    for (const c of outside) {
      const state = page.states.get(`person ${c}`)!.findLast(({ from }) => from <= page.now)!;
      if (state.does === 'moves') expect(placeOf(state.line, page.now)).toEqual(positionOf(c));
      if (state.does === 'waits') expect({ x: state.x, y: state.y }).toEqual(positionOf(c));
    }
  }
  expect(asked).toBeGreaterThan(1500);
  expect([showers, umbrellas > 50]).toEqual([6, true]);
  expect(complete).toBeGreaterThan(3);
  expect(complete).toBeLessThan(40);
  for (const seen of ['person moves', 'person waits', 'person comes along', 'person ends', 'car moves', 'car ends', 'bus moves', 'bus ends']) expect([seen, (does.get(seen) ?? 0) > 5]).toEqual([seen, true]);

  // Nobody notices that somebody watches.
  unasked.advanceTo(sim.now);
  expect(sim.stateHash()).toEqual(unasked.stateHash());

  // After loading, a complete answer comes first, and it says the same.
  const at8 = start(undefined, undefined, character);
  at8.advanceTo(simTime(8 * HOUR + 3 * MINUTE));
  const before = now(at8);
  const { config, modules, simulation } = load(undefined, undefined, character);
  const loaded = unwrap(await restoreSimulation(await at8.save(), config, modules(), simulation));
  const after = new Page();
  after.now = before.now;
  const first = ask(loaded, after.now);
  expect(first.complete).toBe(true);
  after.hear(first);
  same(after, before);
  for (let i = 0; i < 100; i++) {
    loaded.advanceTo(simTime(loaded.now + 6000));
    after.hear(ask(loaded, after.now));
    same(after, now(loaded));
  }
}, SLOW);

it('says where people walk and wait in the district, which has no pavements', () => {
  const { sim } = createDistrict(core, { audit: 'off' });
  const { positionOf } = mobilityOf(sim);
  const page = new Page();
  let walkers = 0;
  for (let minute = 7 * 60; minute < 9 * 60; minute++) {
    sim.advanceTo(simTime(minute * MINUTE + 500));
    page.hear(ask(sim, page.now));
    same(page, now(sim));
    for (const [key, states] of page.states) {
      const state = states.findLast(({ from }) => from <= page.now)!;
      if (state.does !== 'moves' || state.kind !== 'person') continue;
      const [place, position] = [placeOf(state.line, page.now), positionOf(Number(key.slice(7)))!];
      expect(Math.hypot(place.x - position.x, place.y - position.y)).toBeLessThan(1e-6);
      walkers += 1;
    }
  }
  expect(walkers).toBeGreaterThan(100);
}, SLOW);
