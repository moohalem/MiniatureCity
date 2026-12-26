/** Buses and trains in the real host, in generated cities (Phase 5 step 2). The script plays the passengers and the drivers. The bus of the district is in `bus.test.ts`. */
import { readFileSync } from 'node:fs';
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { clock, createTown, grid, restoreTown, type City } from './city-support.js';

const SLOW = 120_000;
const SECOND = 1000;
const NOON = clock(0, 12);
const [WALK, ARRIVED, WAIT, RIDE] = [1, 2, 3, 4];
type Play = Parameters<typeof createTown>[0];
type Facilities = Parameters<Play>[0];

const cell = ({ stores }: City, table: string, column: string, row: number): number => stores.table(table).col(column as never).get(row);
const legOf = (city: City, who: number): number => cell(city, 'journey', 'leg', who);

/** How long the walk between two nodes takes, in ms: a plain search. */
function walk(world: WorldView, from: number, to: number): number {
  const metres = Array.from({ length: world.nodeCount }, () => Infinity);
  metres[from] = 0;
  const changed = [from];
  for (const node of changed) {
    world.forEachNeighbour(node, (other, length) => {
      if (metres[node]! + length >= metres[other]!) return;
      metres[other] = metres[node]! + length;
      changed.push(other);
    });
  }
  return Math.max(1, Math.ceil(metres[to]! / 1.35)) * SECOND;
}

/** The run ends in the same state if it is saved and loaded at each of these times. */
async function survives(play: Play, times: readonly number[], until: number, setup = grid('town')): Promise<void> {
  const whole = createTown(play, {}, setup);
  const saved: Uint8Array[] = [];
  for (const time of times) {
    whole.sim.advanceTo(simTime(time));
    saved.push(await whole.sim.save());
  }
  whole.sim.advanceTo(simTime(until));
  for (const [i, time] of times.entries()) {
    const rest = await restoreTown(saved[i]!, play, setup);
    rest.sim.advanceTo(simTime(until));
    expect(rest.sim.stateHash(), `saved at ${time}`).toEqual(whole.sim.stateHash());
  }
}

it('one journey with everything: on foot, by bus, by train and on foot, right to the millisecond, also after a save', async () => {
  const loaded = grid('city');
  // The checks of every minute and every call are for the smaller tests: here they would take a minute.
  const setup = { ...loaded, simulation: { ...loaded.simulation, audit: 'off' as const, invariants: { everyMinutes: 30, onViolation: 'throw' as const } } };
  const { world } = createTown(() => [], {}, setup).sim as { world: WorldView };
  const { transport } = (JSON.parse(readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8')) as { sections: { transport: { bus: { speed: number; dwell: number }; train: { speed: number; dwell: number } }[] } }).sections;
  const [numbers] = transport;
  /** From the start of a trip to a stop, by the timetable. */
  const offset = (line: number, stop: number): number => {
    const { speed, dwell } = numbers![world.lineKind(line)];
    let seconds = 0;
    for (let s = 1; s <= stop; s++) seconds += dwell + Math.ceil(((world.stopDistance(line, s) - world.stopDistance(line, s - 1)) * 3.6) / speed);
    return seconds * SECOND;
  };
  /** The first time after `time` at which a trip is at the stop. Trips start every ten minutes. */
  const next = (time: number, line: number, stop: number): number => {
    let at = NOON - 60 * MINUTE + offset(line, stop);
    while (at <= time) at += 10 * MINUTE;
    return at;
  };

  // From a house in the east by the bus of the main street, on its way back, to the station in the centre, and by train to the north.
  const [BUS, TRAIN] = [0, 3];
  const [from, to] = [1276, 695];
  const [start, end] = [world.entrance(from, 0), world.entrance(to, 0)];
  const [on, off, station, north] = [world.stopNode(BUS, 6), world.stopNode(BUS, 7), world.stopNode(TRAIN, 3), world.stopNode(TRAIN, 4)];

  const atStop = NOON + walk(world, start, on);
  const leaves = next(atStop, BUS, 6);
  const getsOff = leaves + offset(BUS, 7) - offset(BUS, 6);
  const atStation = getsOff + walk(world, off, station);
  const trainLeaves = next(atStation, TRAIN, 3);
  const inNorth = trainLeaves + offset(TRAIN, 4) - offset(TRAIN, 3);
  const arrives = inNorth + walk(world, north, end);

  let ride = 0;
  const play: Play = (f, _, m) => ({
    steps: [[NOON - 1, () => f.request.requestEntry(0, from, 'sleep')], [NOON, () => ((ride = m.read.options(0, to).ride!), m.request.start(0, to, 'ride'))]],
  });
  const city = createTown(play, {}, setup);
  const { sim, mobility } = city;
  const parts: [begins: number, leg: number, vehicle?: number][] = [[NOON, WALK], [atStop, WAIT], [leaves, RIDE, BUS], [getsOff, WALK], [atStation, WAIT], [trainLeaves, RIDE, TRAIN], [inNorth, WALK], [arrives, ARRIVED]];
  for (const [i, [begins, leg, line]] of parts.entries()) {
    sim.advanceTo(simTime(begins - 1));
    if (i > 0) expect([i, legOf(city, 0)]).toEqual([i, parts[i - 1]![1]]);
    sim.advanceTo(simTime(begins));
    expect([i, legOf(city, 0)]).toEqual([i, leg]);
    const aboard = mobility.read.vehicles().filter((v) => v.riders.includes(0));
    expect(aboard.map((v) => [v.line, v.late])).toEqual(line === undefined ? [] : [[line, 0]]);
    if (line !== undefined) expect(mobility.read.positionOf(0)).toEqual({ x: aboard[0]!.x, y: aboard[0]!.y });
  }
  expect(NOON + ride).toBe(arrives);
  // On the bus, at the station, and on the train.
  await survives(play, [2, 4, 5].map((i) => parts[i]![0] + SECOND), arrives, setup);
}, SLOW);

/**
 * The town with seed 1 has one bus. It goes along the main street from the crossing 32 to 39 and back, with stops at 32, 35 and 39 only. A house, 58, is on this
 * street between 32 and 33, and another, 56, between 38 and 39.
 */
describe('the bus of a town', () => {
  const [HOUSE, FAR] = [58, 56];
  const setup = grid('town');
  const { world } = createTown(() => [], {}, setup).sim as { world: WorldView };
  /** On the main street, with 50 km/h, from one node to another in the same street. */
  const drive = (...nodes: number[]): number =>
    Math.ceil((nodes.slice(1).reduce((sum, node, i) => sum + Math.hypot(world.nodeX(node) - world.nodeX(nodes[i]!), world.nodeY(node) - world.nodeY(nodes[i]!)), 0) * 3600) / 50);
  /** The time at the second stop by the timetable, after the start of the trip. */
  const second = (20 + Math.ceil((world.stopDistance(0, 1) * 3.6) / 25)) * SECOND;
  /** Without cars, the bus is there after this time. */
  const early = 20 * SECOND + drive(32, 33) + drive(33, 34) + drive(34, 35);
  /** Somebody at a home whose door is near the second stop, and the walk from there. */
  const near = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => world.capacity(f, 'resident') > 0 && walk(world, world.entrance(f, 0), 35) < 3 * MINUTE)[0]!;
  const toStop = walk(world, world.entrance(near, 0), 35);
  const enter = (f: Facilities, place: number, ...people: number[]): void => people.forEach((who) => f.request.requestEntry(who, place, 'sleep'));
  const bus = (city: City): ReturnType<MobilityPorts['read']['vehicles']>[number] => city.mobility.read.vehicles()[0]!;

  it('is the one of this description', () => {
    expect([world.lineCount, ...[0, 1, 2].map((s) => world.stopNode(0, s))]).toEqual([1, 32, 35, 39]);
    expect([HOUSE, FAR].map((f) => Math.round(world.nodeX(world.entrance(f, 0))))).toEqual([51, 676]);
    expect(early).toBeLessThan(second);
  });

  // The last trip of the day starts at 21:30.
  it.each([['at noon', NOON], ['on the last trip of the day', clock(0, 21, 30)]])('waits at a stop if it is early, and takes who comes until its time, %s', async (_name, trip) => {
    // One comes while it stands there, one just before its doors open, and one in this moment, which is too late.
    const [first, last] = [trip + early + SECOND, trip + second];
    const play: Play = (f, _, m) => ({
      steps: [
        [trip - 30 * MINUTE, () => enter(f, near, 0, 1, 2)],
        [first - toStop, () => m.request.start(0, FAR, 'ride')],
        [last - toStop - 1, () => m.request.start(1, FAR, 'ride')],
        [last - toStop, () => (expect(m.read.options(2, FAR).ride).toBeUndefined(), m.request.start(2, FAR, 'walk'))],
      ],
    });
    const city = createTown(play, {}, setup);
    city.sim.advanceTo(simTime(trip + early - 1));
    expect(bus(city).x).toBeLessThan(world.nodeX(35));
    city.sim.advanceTo(simTime(last - 1));
    expect([bus(city).x, bus(city).riders, legOf(city, 0)]).toEqual([world.nodeX(35), [], WAIT]);
    city.sim.advanceTo(simTime(last));
    expect([bus(city).start, bus(city).late, bus(city).riders, legOf(city, 2)]).toEqual([trip, 0, [0, 1], WALK]);
    city.sim.advanceTo(simTime(last + 20 * SECOND - 1));
    expect(bus(city).x).toBe(world.nodeX(35));
    city.sim.advanceTo(simTime(last + 21 * SECOND));
    expect(bus(city).x).toBeGreaterThan(world.nodeX(35));
    await survives(play, [first + 1, last + SECOND], trip + 30 * MINUTE, setup);
  }, SLOW);

  it('stands behind 100 cars, serves its stop late, and takes somebody who comes after its time', async () => {
    // Everybody leaves at noon. The first car is at the crossing 33 at once, and each one after it 3 seconds later.
    const gate = world.entrance(HOUSE, 0);
    const street = Array.from({ length: 5 }, (_, i) => world.streetNode(Array.from({ length: world.streetCount }, (_, s) => s).find((s) => world.streetNode(s, 0) === 32 && world.isMainStreet(s))!, i));
    const firstCar = NOON + drive(...street.slice(street.indexOf(gate)));
    const passes = firstCar + 100 * 3 * SECOND;
    const opens = passes + drive(33, 34) + drive(34, 35);
    const comes = NOON + second + MINUTE;
    const homes = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => world.capacity(f, 'resident') > 5 && f !== HOUSE && f !== near);
    const play: Play = (f, _, m) => ({
      steps: [
        [NOON - 40 * MINUTE, () => {
          for (let who = 0; who < 100; who++) {
            enter(f, who < 16 ? HOUSE : homes[Math.floor(who / 16)]!, who);
            m.request.giveCar(who, HOUSE);
            if (who >= 16) m.request.start(who, HOUSE, 'walk');
          }
          enter(f, near, 100);
        }],
        [NOON - MINUTE, () => {
          for (let who = 0; who < 100; who++) m.request.start(who, FAR, 'drive');
        }],
        [comes - toStop, () => m.request.start(100, FAR, 'ride')],
      ],
    });
    const city = createTown(play, {}, setup);
    const { sim, mobility } = city;
    sim.advanceTo(simTime(NOON + 2 * MINUTE));
    // At the end of the line, which is longer than the street. Its cars are at least 7.5 m from each other until then.
    expect(mobility.read.cars().filter((car) => car.waits).length).toBeGreaterThan(50);
    expect(bus(city).x).toBeLessThan(5);
    sim.advanceTo(simTime(passes - 1));
    expect([bus(city).x, mobility.read.cars().filter((car) => car.waits && car.x < world.nodeX(33)).length]).toEqual([world.nodeX(33), 0]);
    sim.advanceTo(simTime(opens - 1));
    expect(legOf(city, 100)).toBe(WAIT);
    sim.advanceTo(simTime(opens));
    expect([bus(city).late, bus(city).start, bus(city).riders]).toEqual([opens - NOON - second, NOON, [100]]);
    await survives(play, [NOON + 2 * MINUTE, passes + 1, opens + SECOND], NOON + 30 * MINUTE, setup);
  }, SLOW);
});
