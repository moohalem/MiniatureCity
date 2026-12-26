/** Queues in front of full places, in a town (Phase 3 step 3, criterion 6). */
import { ACTIVITIES } from '@cityscape/citizens';
import { HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { restoreSimulation, type Simulation } from '../src/index.js';
import { clock } from './city-support.js';
import { cells, facilitiesOf, load, SLOW, start } from './town-support.js';

/** Of the first towns, the one in which most people wait. */
const TOWN = [undefined, undefined, 'old-town', 2] as const;

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const activityOf = (sim: Simulation, c: number): string => ACTIVITIES[cells(sim, 'citizen', 'activity').get(c)] ?? 'something else';
const sinceOf = (sim: Simulation, c: number): number => cells(sim, 'citizen', 'since').get(c);
/** Who waits in front of `place`, from first to last. */
function queueOf(sim: Simulation, place: number): number[] {
  const queue: number[] = [];
  for (let c = cells(sim, 'facilityState', 'first').get(place) - 1; c >= 0; c = cells(sim, 'occupant', 'next').get(c) - 1) queue.push(c);
  return queue;
}
/** The place with the longest queue, once `length` people wait there. */
function untilQueue(sim: Simulation, length: number): number {
  const places = [...facilitiesOf(sim).placesFor('eat'), ...facilitiesOf(sim).placesFor('shop')];
  for (let time: number = sim.now; time < clock(0, 22); time += MINUTE) {
    sim.advanceTo(simTime(time));
    const found = places.find((f) => facilitiesOf(sim).waiting(f) >= length);
    if (found !== undefined) return found;
  }
  throw new Error('nobody waits');
}

it('nobody waits longer than 15 minutes, and nobody is overtaken', () => {
  const sim = start(...TOWN);
  const places = upTo(sim.world!.facilityCount);
  let before = places.map((): { c: number; since: number }[] => []);
  let [admitted, gone] = [0, 0];
  for (let time = clock(0, 7); time <= clock(0, 22); time += MINUTE) {
    sim.advanceTo(simTime(time));
    const now = places.map((f) => queueOf(sim, f).map((c) => ({ c, since: sinceOf(sim, c) })));
    now.forEach((queue, f) => {
      expect(facilitiesOf(sim).waiting(f)).toBe(queue.length);
      for (const { c, since } of queue) {
        expect(activityOf(sim, c)).toBe('queue');
        expect(time - since).toBeLessThan(15 * MINUTE);
      }
      expect(queue.map(({ since }) => since)).toEqual(queue.map(({ since }) => since).sort((a, b) => a - b));
      for (const { c, since } of before[f]!) {
        if (queue.some((q) => q.c === c && q.since === since)) continue;
        if (facilitiesOf(sim).placeOf(c) !== f) gone += 1;
        else {
          admitted += 1;
          expect(queue.filter((q) => q.since < since)).toEqual([]);
        }
      }
    });
    before = now;
  }
  expect(admitted).toBeGreaterThan(10);
  // Most of them get in.
  expect(gone).toBeLessThan(admitted / 2);
}, SLOW);

it('goes on after a save with people in a queue', async () => {
  const sim = start(...TOWN);
  untilQueue(sim, 5);
  const { config, modules, simulation } = load(...TOWN);
  const rest = unwrap(await restoreSimulation(await sim.save(), config, modules(), simulation));
  const later = simTime(sim.now + 3 * HOUR);
  for (const s of [sim, rest]) s.advanceTo(later);
  expect(rest.stateHash()).toEqual(sim.stateHash());
}, SLOW);

it('a place that closes sends its queue away, and everybody finds something else to do', () => {
  const sim = start(...TOWN);
  const place = untilQueue(sim, 5);
  const waiting = queueOf(sim, place);
  sim.submit({ k: 'setFacilityOpen', facility: place, open: false });
  sim.advanceTo(simTime(sim.now + 1));
  expect(facilitiesOf(sim).waiting(place)).toBe(0);
  expect(waiting.map((c) => activityOf(sim, c))).toEqual(waiting.map(() => 'walk'));
  expect(waiting.filter((c) => cells(sim, 'journey', 'facility').get(c) === place)).toEqual([]);
}, SLOW);
