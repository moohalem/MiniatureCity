/**
 * The view shows what the simulation says (PHASE_6_PLAN.md §9, criteria 3 and 6, with the distances of PHASE_7_PLAN.md §9, criterion 3a): for a whole day of a town of each character, at random
 * moments. The page's part between the two is left out, because it changes nothing. `LIFE_SIZE=city` does the same with large cities, which takes minutes.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { besides, doorsOf, footprintOf, layoutCity, LENGTH, Motion, STAIRS, touch, type Mover, type State } from '@cityscape/presentation';
import { createSimulation, loadCity, simTime, type CityMap, type CityMoves, type CityNow } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { buildingsOf } from '../src/buildings.js';

const read = (pack: string): string => readFileSync(fileURLToPath(new URL(`../../../packs/${pack}/pack.json`, import.meta.url)), 'utf8');
const [core, cities] = [read('core'), read('cities')];
const [SECOND, HOUR] = [1000, 3_600_000];
/** Coming, going and standing at a crossing: how many metres a car takes in a line. */
const PLACE = 7.5;
/** Whoever walks makes room for others, so they are up to 1.25 m to the side and 1.1 m before or behind their place, and companions 0.62 m beside them. */
const ROOM = Math.hypot(1.25, 1.1) + 0.05 + 0.62;
/** A view that begins in the rush hour needs some minutes until it knows every line of cars. In a town, it knows them at once. In ms. */
const WATCHES = process.env['LIFE_SIZE'] === undefined ? 0 : 180_000;
const SIZE = process.env['LIFE_SIZE'] ?? 'town';

function open(character: string) {
  const { config, modules, simulation, queries } = loadCity(core, 1, { packText: cities, character, size: SIZE });
  const sim = createSimulation(config, modules(), { ...simulation, audit: 'off' });
  return { sim, map: queries['city.map']!(sim, {}) as unknown as CityMap, now: () => queries['city.now']!(sim, {}) as unknown as CityNow, moves: (since: number) => queries['city.moves']!(sim, { since }) as unknown as CityMoves };
}

/** Numbers from 0 to 1. */
function dice(seed: number): () => number {
  let n = seed;
  return () => ((n = (n * 48_271) % 2_147_483_647) / 2_147_483_647);
}

describe.each(['grid-city', 'old-town', 'garden-suburb'])('a day in a town: %s', (character) => {
  it('has everybody and everything once, where the simulation says, and the simulation does not notice', { timeout: 1_800_000 }, () => {
    const { sim, map, now, moves } = open(character);
    const { houses, parking, stations } = layoutCity(map, character);
    const stairs = stations.flatMap((station) => station.stairs);
    const motion = new Motion(map, doorsOf(houses), parking, stations);
    const alone = open(character).sim;
    const next = dice(7);
    const seen = { person: 0, car: 0, bus: 0, held: 0, far: 0, heldUp: 0, furthest: 0, touching: 0, away: 0, inBus: 0, inSpaces: 0, drivesIn: 0, onStairs: 0, onPlatforms: 0, inStairs: 0 };
    let [raining, roofs] = [false, 0];
    for (let begin = 5 * HOUR; begin < 24 * HOUR; begin += 10 * 60 * SECOND + Math.floor(next() * 10 * 60 * SECOND)) {
      for (const run of [sim, alone]) run.advanceTo(simTime(begin));
      // Every now and then, the rain starts or stops while the view looks.
      if (next() < 0.3) for (const run of ((raining = !raining), [sim, alone])) run.submit({ k: 'setRain', raining });
      // The last quarter of a minute as at 1×.
      for (const end = begin + WATCHES + 15 * SECOND; sim.now < end; ) {
        sim.advanceTo(simTime(sim.now + (sim.now < begin + WATCHES ? 500 : 100)));
        motion.hear(moves(motion.heard) as Parameters<Motion['hear']>[0], 0);
        if (sim.now % 500 < 100) motion.park(buildingsOf(map, now()).parked);
        const before = sim.now < begin + WATCHES + 1000 ? [] : [...motion.all()].filter(({ kind, isAtTrain, inside }) => kind === 'person' && isAtTrain && inside === undefined).map((mover) => ({ mover, x: mover.x, y: mover.y, up: mover.up }));
        motion.moveTo(sim.now);
        // To the platform and back, nobody jumps, also not at the foot of the stairs.
        for (const { mover, x, y, up } of before) if (mover.inside === undefined && motion.get('person', mover.id) === mover) expect(Math.hypot(mover.x - x, mover.y - y, mover.up - up), `person ${mover.id} at ${sim.now}`).toBeLessThan(0.6);
      }
      check();
    }
    alone.advanceTo(sim.now);
    expect(sim.stateHash()).toEqual(alone.stateHash());
    expect(Math.min(seen.person, seen.car, seen.bus)).toBeGreaterThan(20);
    // The README of `presentation` says why some cars are elsewhere, above all in the rush hour of a large city.
    if (SIZE !== 'town') {
      console.log(character, seen, roofs);
      // Only a large city has a train.
      expect(Math.min(seen.onStairs, seen.onPlatforms)).toBeGreaterThan(20);
      expect(seen.inStairs / seen.person).toBeLessThan(0.001);
    }
    expect(roofs).toBeGreaterThan(0);
    expect(seen.far / (seen.car + seen.bus)).toBeLessThan(SIZE === 'town' ? 0.01 : 0.05);
    expect(seen.heldUp / (seen.car + seen.bus)).toBeLessThan(0.05);
    expect(seen.furthest).toBeLessThan(121);
    expect(seen.away / seen.person).toBeLessThan(0.02);
    // A bus that has waited long enough comes slowly to its stop, and people make room only then.
    expect(seen.inBus / seen.bus).toBeLessThan(0.003);
    expect(seen.touching / (seen.car + seen.bus)).toBeLessThan(0.005);

    function check(): void {
      const { travellers, cars, vehicles, facilities } = now();
      motion.park(buildingsOf(map, now()).parked);
      const all = new Map([...motion.all()].map((mover) => [`${mover.kind} ${mover.id}`, mover]));
      const get = (kind: string, id: number): Mover => {
        const mover = all.get(`${kind} ${id}`);
        expect(mover, `${kind} ${id} at ${sim.now}`).toBeDefined();
        return mover!;
      };
      const buses = [...all.values()].filter(({ kind, hidden }) => kind === 'bus' && hidden === undefined);
      for (const mover of all.values()) if (mover.kind === 'person' && mover.inside === undefined && doesWait(mover)) seen.inBus += buses.filter((bus) => !bus.moves && touch(mover, bus)).length;
      const cars3d = [...all.values()].filter(({ kind, hidden }) => (kind === 'car' || kind === 'bus') && hidden === undefined);
      cars3d.forEach((a, i) => (seen.touching += cars3d.slice(i + 1).filter((b) => touch(a, b)).length));
      expect(all.size).toBe(travellers.length + cars.length + vehicles.length);
      // Whose car stands in which space: the right one, or it still drives there.
      facilities.forEach(({ parked = [] }, f) => {
        for (const { space, citizen, comes } of parked) {
          if (comes === true) continue;
          const place = parking[f]![space]!;
          const stands = motion.parked.get(citizen);
          if (stands === undefined) expect(motion.get('car', citizen), `car ${citizen} at ${sim.now}`).toBeDefined();
          else expect([stands.x, stands.y]).toEqual([place.x, place.y]);
          seen.inSpaces++;
        }
      });
      for (const { people, x, y } of cars) {
        const mover = get('car', people[0]!);
        for (const id of people) expect(get('person', id).inside).toBe(mover);
        seen.car++;
        if (mover.isInCarPark) seen.drivesIn++;
        else if (mover.hidden === undefined) count(mover, offOf(mover, x, y), PLACE + 0.1);
        else if (mover.hidden !== 'at a building') seen.held++;
      }
      for (const { line, start, x, y, riders } of vehicles) {
        const { kind } = map.lines[line]!;
        const mover = get(kind, start * map.lines.length + line);
        for (const id of riders) expect(get('person', id).inside).toBe(mover);
        seen.bus++;
        if (kind === 'bus') count(mover, offOf(mover, x, y), LENGTH.bus);
        else expect(Math.hypot(mover.x - x, mover.y - y), `train ${line} at ${sim.now}`).toBeLessThan(LENGTH.train);
      }
      for (const { citizen, x, y } of travellers) {
        const mover = get('person', citizen);
        if (mover.inside !== undefined) continue;
        seen.person++;
        if (mover.isAtTrain) {
          seen[mover.up === 10 ? 'onPlatforms' : 'onStairs']++;
          expect(Math.hypot(mover.x - x, mover.y - y), `person ${citizen} at ${sim.now}`).toBeLessThan(75);
          continue;
        }
        expect(mover.up).toBe(0);
        if (stairs.some((stair) => besides(footprintOf(stair), mover) === 0)) seen.inStairs++;
        // Under a roof, or on the way there.
        const { aside } = mover;
        expect(Math.hypot(aside.x, aside.y)).toBeLessThan(10.3);
        if (aside.x !== 0) {
          roofs++;
          const isIn = ({ x: a, y: b, angle, width, depth, floors }: (typeof houses)[number]): boolean => {
            const [dx, dy, c, s] = [mover.x - a, mover.y - b, Math.cos(angle), Math.sin(angle)];
            return floors > 0 && Math.abs(dx * c + dy * s) < width / 2 && Math.abs(dy * c - dx * s) < depth / 2;
          };
          if (!mover.moves) expect(houses.some(isIn), `person ${citizen} in a wall at ${sim.now}`).toBe(false);
        }
        const off = Math.hypot(mover.x - aside.x - x, mover.y - aside.y - y);
        // Whoever comes from the rows at a stop, or lets a car pass, walks back to their place. That is a moment.
        expect(off, `person ${citizen} at ${sim.now}`).toBeLessThan(11);
        if (!doesWait(mover)) seen.away += Number(off > ROOM);
      }
    }

    /** Those that waited for people count apart. */
    function count({ isHeldUp }: Mover, off: number, most: number): void {
      if (off <= most) return;
      seen[isHeldUp ? 'heldUp' : 'far']++;
      if (isHeldUp) seen.furthest = Math.max(seen.furthest, off);
    }

    /** Along the street, from where the simulation has the front of a car, or the middle of a bus that stands at its stop. */
    function offOf({ kind, x, y, angle }: Mover, atX: number, atY: number): number {
      const along = Math.abs((atX - x) * Math.cos(angle) + (atY - y) * Math.sin(angle));
      return Math.min(Math.abs(along - LENGTH[kind] / 2), kind === 'bus' ? along : Infinity);
    }

    function doesWait({ state }: Mover): boolean {
      const other: State | undefined = state.does === 'comes along' ? motion.get(state.with.kind, state.with.id)?.state : state;
      return other?.does === 'waits';
    }
  });
});

it('the stairs of a station take as long in the picture as in the data pack', () => {
  const minutes = [...cities.matchAll(/"stairs": (\d+)/g)].map(([, seconds]) => Number(seconds) * SECOND);
  expect(new Set(minutes)).toEqual(new Set([STAIRS]));
});
