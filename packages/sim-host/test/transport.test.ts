/** Buses and trains in the real host, in generated cities (Phase 5 step 2). The script plays the passengers and the drivers. The bus of the district is in `bus.test.ts`. */
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { timeTo } from './cars-support.js';
import { clock, CORE_TEXT, createTown, grid, restoreTown, type City } from './city-support.js';
import { withoutCarParks } from './town-support.js';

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
  /** The first time after `time` at which a trip is at the stop. Trips start every ten minutes. */
  const next = (time: number, line: number, stop: number): number => {
    let at = NOON - 60 * MINUTE + timeTo(world, line, stop);
    while (at <= time) at += 10 * MINUTE;
    return at;
  };

  // From a house in the east by bus to the station in the centre, and by train to the north.
  const [from, to] = [1276, 695];
  let ride = 0;
  const play: Play = (f, _, m) => ({
    steps: [[NOON - 1, () => f.request.requestEntry(0, from, 'sleep')], [NOON, () => ((ride = m.read.options(0, to).ride!), m.request.start(0, to, 'ride'))]],
  });
  const city = createTown(play, {}, setup);
  const { sim, mobility } = city;
  sim.advanceTo(simTime(NOON));
  /** Every part of the journey, with the moment in which it began, by the clock of the events, and how far the traveller was from their last place. */
  const parts: { leg: number; begins: number; line: number | undefined; board: number }[] = [];
  let at = mobility.read.positionOf(0)!;
  for (let time = NOON; parts.at(-1)?.leg !== ARRIVED; time += SECOND) {
    sim.advanceTo(simTime(time));
    const [leg, line, is] = [legOf(city, 0), mobility.read.lineOf(0), mobility.read.positionOf(0)!];
    // The train drives 60 km/h. From the stop to the seat, it is some metres more.
    expect(Math.hypot(is.x - at.x, is.y - at.y)).toBeLessThan(60 / 3.6 + 15);
    at = is;
    if (leg !== parts.at(-1)?.leg) parts.push({ leg, begins: time, line, board: cell(city, 'journey', 'board', 0) });
    const aboard = mobility.read.vehicles().filter((v) => v.riders.includes(0));
    expect(aboard.map((v) => v.line)).toEqual(leg === RIDE ? [line] : []);
    for (const { x, y } of aboard) expect({ x, y }).toEqual(is);
  }
  expect(parts.map(({ leg, line }) => [leg, line === undefined ? undefined : world.lineKind(line)])).toEqual([[WALK, 'bus'], [WAIT, 'bus'], [RIDE, 'bus'], [WALK, 'train'], [WAIT, 'train'], [RIDE, 'train'], [WALK, undefined], [ARRIVED, undefined]]);
  // They take the first one after they come to the stop. The train is on time, and red lights hold up the bus a little.
  const [busCame, trainCame] = [[1, 2], [4, 5]].map(([waits, rides]) => parts[rides!]!.begins - next(parts[waits!]!.begins - 1, parts[rides!]!.line!, parts[rides!]!.board)) as [number, number];
  expect(trainCame).toBe(0);
  expect(busCame).toBeGreaterThanOrEqual(0);
  expect(busCame).toBeLessThan(3 * MINUTE);
  // They planned with an average wait at each light.
  expect(Math.abs(parts.at(-1)!.begins - NOON - ride)).toBeLessThan(3 * MINUTE);
  // On the bus, at the station, and on the train.
  await survives(play, [2, 4, 5].map((i) => parts[i]!.begins + SECOND), parts.at(-1)!.begins, setup);
}, SLOW);

/**
 * The town with seed 1 has one bus. It goes along the main street from the crossing 32 to 39 and back, with stops at 32, 35 and 39 only. A house, 58, is on this
 * street between 32 and 33, and another, 56, between 38 and 39.
 */
describe('the bus of a town', () => {
  const [HOUSE, FAR] = [58, 56];
  const setup = grid('town');
  const { world } = createTown(() => [], {}, setup).sim as { world: WorldView };
  const [FIRST, SECOND_STOP, TURN] = [0, 1, 2].map((s) => world.stopNode(0, s)) as [number, number, number];
  /** With room for one person in a bus, and a hundred cars that leave from one door. */
  const FOR_ONE = withoutCarParks(CORE_TEXT.replace(/("bus": \{[^}]*"capacity": )\d+/, '$11'));
  const x = (node: number): number => world.nodeX(node);
  const facilities = Array.from({ length: world.facilityCount }, (_, f) => f);
  /** Somebody at a home whose door is near the second stop. */
  const near = facilities.filter((f) => world.capacity(f, 'resident') > 0 && walk(world, world.entrance(f, 0), SECOND_STOP) < 3 * MINUTE)[0]!;
  const enter = (f: Facilities, place: number, ...people: number[]): void => people.forEach((who) => f.request.requestEntry(who, place, 'sleep'));
  /** Before `CARS` people drive from HOUSE at `time`. */
  const CARS = 100;
  const homes = facilities.filter((f) => world.capacity(f, 'resident') > 5 && f !== HOUSE && f !== near);
  const jam = (f: Facilities, m: MobilityPorts, time: number, to: number): [number, () => void][] => [
    [time - 40 * MINUTE, () => {
      for (let who = 0; who < CARS; who++) {
        enter(f, who < 16 ? HOUSE : homes[Math.floor(who / 16)]!, who);
        m.request.giveCar(who, HOUSE);
        if (who >= 16) m.request.start(who, HOUSE, 'walk');
      }
    }],
    [time, () => {
      for (let who = 0; who < CARS; who++) m.request.start(who, to, 'drive');
    }],
  ];
  const linesOfCars = (city: City, street: number, crossing: number): number =>
    city.mobility.read.cars().filter((car) => car.waits && Math.abs(car.x - x(crossing)) < Math.abs(x(street) - x(crossing)) && Math.sign(car.x - x(crossing)) === Math.sign(x(street) - x(crossing))).length;

  /**
   * Goes on second by second and looks at each bus and at these people. A bus is there once, drives on without a jump, and turns only at the ends of the line.
   * Everybody is on foot, at a stop, at a door or in the bus, and at one place with it. `look` sees each trip with where it stands and whether it moved.
   */
  const follow = (city: City, until: number, people: readonly number[], look: (time: number, bus: ReturnType<MobilityPorts['read']['vehicles']>[number], moved: boolean) => void = () => undefined): void => {
    const { vehicles, positionOf } = city.mobility.read;
    const last = new Map<number, { x: number; y: number; way: number }>();
    const places = new Map<number, { x: number; y: number }>();
    for (let time: number = city.sim.now; time <= until; time += SECOND) {
      city.sim.advanceTo(simTime(time));
      const buses = vehicles();
      expect(new Set(buses.map(({ start }) => start)).size).toBe(buses.length);
      for (const bus of buses) {
        const before = last.get(bus.start);
        const way = before === undefined ? 0 : bus.x - before.x;
        if (before !== undefined) {
          expect(Math.hypot(way, bus.y - before.y), `the bus of ${bus.start} at ${time}`).toBeLessThan(50 / 3.6 + 5);
          if (way * before.way < -1e-9) expect(Math.min(...[FIRST, TURN].map((node) => Math.abs(bus.x - x(node)))), `the bus of ${bus.start} turns at ${time}`).toBeLessThan(20);
        }
        last.set(bus.start, { x: bus.x, y: bus.y, way: Math.abs(way) > 1e-9 ? way : (before?.way ?? 0) });
        look(time, bus, Math.abs(way) > 1e-9);
      }
      for (const who of people) {
        const [aboard, at] = [buses.filter(({ riders }) => riders.includes(who)), positionOf(who)];
        expect(aboard.length).toBe(at !== undefined && legOf(city, who) === RIDE ? 1 : 0);
        for (const bus of aboard) expect(at).toEqual({ x: bus.x, y: bus.y });
        const before = places.get(who);
        if (before && at) expect(Math.hypot(at.x - before.x, at.y - before.y), `${who} at ${time}`).toBeLessThan(50 / 3.6 + 10);
        if (at) places.set(who, at);
        else places.delete(who);
      }
    }
  };

  it('is the one of this description', () => {
    expect([world.lineCount, FIRST, SECOND_STOP, TURN]).toEqual([1, 32, 35, 39]);
    expect([HOUSE, FAR].map((f) => Math.round(x(world.entrance(f, 0))))).toEqual([51, 676]);
  });

  // The last trip of the day starts at 21:30.
  it.each([['at noon', NOON], ['on the last trip of the day', clock(0, 21, 30)]])('waits in its bay if it is early, and opens its doors at the time of the timetable, %s', async (_name, trip) => {
    // On the way back, it is early at this stop.
    const opens = trip + timeTo(world, 0, 3);
    const play: Play = (f, _, m) => ({
      steps: [
        [trip - 30 * MINUTE, () => enter(f, near, 0, 1)],
        [opens - 7 * MINUTE, () => [0, 1].forEach((who) => m.request.start(who, HOUSE, 'ride'))],
      ],
    });
    const city = createTown(play, {}, setup);
    city.sim.advanceTo(simTime(trip - 31 * MINUTE));
    const stood: number[] = [];
    follow(city, trip + 30 * MINUTE, [0, 1], (time, { start, x: at, riders, late }, moved) => {
      if (start !== trip || moved || Math.abs(at - x(SECOND_STOP)) > 25 || time < trip + timeTo(world, 0, 2)) return;
      stood.push(time);
      expect([time, riders]).toEqual([time, time < opens ? [] : [0, 1]]);
      if (time >= opens) expect(late).toBe(0);
    });
    expect(stood[0]).toBeLessThan(opens - 10 * SECOND);
    expect(stood.at(-1)).toBe(opens + 20 * SECOND);
    expect(stood).toHaveLength((stood.at(-1)! - stood[0]!) / SECOND + 1);
    expect([0, 1].map((who) => city.mobility.read.standsAt(who))).toEqual([HOUSE, HOUSE]);
    await survives(play, [stood[0]! + 1, opens + SECOND], trip + 30 * MINUTE, setup);
  }, SLOW);

  it('takes its place in a line of cars, is late, and is full: who is left waits for the next one', async () => {
    const small = FOR_ONE;
    const [A, B] = [CARS, CARS + 1];
    const play: Play = (f, _, m) => ({
      steps: [
        ...jam(f, m, NOON - MINUTE, FAR),
        [NOON - 30 * MINUTE, () => enter(f, near, A, B)],
        [NOON + timeTo(world, 0, 1) - 8 * MINUTE, () => [A, B].forEach((who) => m.request.start(who, FAR, 'ride'))],
      ],
    });
    const city = createTown(play, {}, small);
    city.sim.advanceTo(simTime(NOON));
    let [longest, waits, late] = [0, 0, 0];
    const riders = new Map<number, number>();
    const times: number[] = [];
    follow(city, NOON + 30 * MINUTE, [A, B], (time, bus, moved) => {
      if (bus.start !== NOON) return void bus.riders.forEach((who) => riders.set(who, bus.start));
      if (bus.x < x(33) && bus.x > x(FIRST) + 30 && !moved) {
        waits += 1;
        longest = Math.max(longest, linesOfCars(city, FIRST, 33));
        times.push(time);
      }
      late = Math.max(late, bus.late);
      bus.riders.forEach((who) => riders.set(who, bus.start));
    });
    expect(waits).toBeGreaterThan(10);
    expect(longest).toBeGreaterThan(10);
    expect(late).toBeGreaterThan(3 * MINUTE);
    expect([...riders]).toEqual([[A, NOON], [B, NOON + 10 * MINUTE]]);
    expect(city.denied.filter(({ traveller }) => traveller >= CARS).map(({ traveller }) => traveller)).toEqual([B]);
    await survives(play, [times[5]!], NOON + 30 * MINUTE, small);
  }, SLOW);

  it('ends its last stop behind the crossing, also while cars wait in line there, and lets everybody get off', async () => {
    // In the west, so that the cars come to the first stop from the same side as the bus, and turn there.
    const door = (f: number): number => world.entrance(f, 0);
    const west = facilities.filter((f) => x(door(f)) < x(FIRST) + 30);
    const target = west.reduce((best, f) => (walk(world, door(f), FIRST) < walk(world, door(best), FIRST) ? f : best));
    const ends = NOON + timeTo(world, 0, world.stopCount(0) - 1);
    const P = CARS;
    const play: Play = (f, _, m) => ({
      steps: [
        ...jam(f, m, ends - 4 * MINUTE, target),
        [NOON - 30 * MINUTE, () => enter(f, FAR, P)],
        [NOON - MINUTE, () => m.request.start(P, target, 'ride')],
      ],
    });
    const city = createTown(play, {}, setup);
    city.sim.advanceTo(simTime(NOON));
    let [waits, seen, aboard] = [0, 0, false];
    let middle = 0;
    follow(city, ends + 15 * MINUTE, [P], (time, bus, moved) => {
      if (bus.start !== NOON) return;
      seen = time;
      aboard ||= bus.riders.includes(P);
      if (time > NOON + timeTo(world, 0, 3) && !moved && bus.x < x(33) && linesOfCars(city, 33, FIRST) > 5) {
        waits += 1;
        middle ||= time;
      }
    });
    expect(aboard).toBe(true);
    expect(waits).toBeGreaterThan(5);
    expect(seen).toBeGreaterThan(ends);
    expect(city.mobility.read.vehicles().map(({ start }) => start)).not.toContain(NOON);
    expect(city.mobility.read.standsAt(P)).toBe(target);
    await survives(play, [middle], ends + 15 * MINUTE, setup);
  }, SLOW);

  it('leaves nobody at a stop after its last trip: who finds it full goes on foot', () => {
    const trip = clock(0, 21, 30);
    const city = createTown((f, _, m) => ({
      steps: [
        [trip - 30 * MINUTE, () => enter(f, near, 0, 1)],
        [trip + timeTo(world, 0, 1) - 8 * MINUTE, () => [0, 1].forEach((who) => m.request.start(who, FAR, 'ride'))],
      ],
      onDenied: (who, to) => (expect(m.read.options(who, to).ride).toBeUndefined(), m.request.start(who, to, 'walk')),
    }), {}, FOR_ONE);
    city.sim.advanceTo(simTime(trip));
    follow(city, trip + 45 * MINUTE, [0, 1]);
    expect(city.denied.map(({ traveller }) => traveller)).toEqual([1]);
    expect([city.mobility.read.vehicles(), city.mobility.read.waiting().flat().filter((n) => n > 0), ...[0, 1].map((who) => city.mobility.read.standsAt(who))]).toEqual([[], [], FAR, FAR]);
  }, SLOW);
});
