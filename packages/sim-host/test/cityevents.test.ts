/** City events in the real host (Phase 7 step 6): the dice, the switch, and a bus that breaks down (EVENT_SYSTEM.md §7, scenario 6). */
import type { CityEventsPorts } from '@cityscape/cityevents';
import { DAY, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, loadCity, restoreSimulation, type CityNow, type Simulation } from '../src/index.js';
import { mobilityOf, timeTo, upTo } from './cars-support.js';
import { clock, CORE_TEXT, createTown, grid, restoreTown } from './city-support.js';
import { cells, CITIES_TEXT, citizensOf, SLOW } from './town-support.js';

const [NONE, WAIT, RIDE] = [0, 3, 4];
const eventsOf = (sim: Simulation) => sim.readPorts<CityEventsPorts['read']>('cityevents').list();
const breakdown = (stop: number, line = 0) => ({ k: 'startEvent', type: 'bus-breakdown', line, stop });
const setup = grid('town');
const busesOf = (sim: Simulation) => mobilityOf(sim).vehicles();

describe('a bus that breaks down', () => {
  const STOP = 1;
  /** Six people wait at the first stop, and one at the stop after the breakdown. All want to go to the last home of the street. */
  const world = createTown(() => [], {}, setup).sim.world!;
  const at = (trip: number, stop: number): number => clock(0, 12) + trip * 10 * MINUTE + timeTo(world, 0, stop);
  const nodeOf = (stop: number): number => world.stopNode(0, stop);
  const homes = upTo(world.facilityCount).filter((f) => world.capacity(f, 'resident') > 8);
  const far = (f: number, stop: number): number => Math.hypot(world.nodeX(world.entrance(f, 0)) - world.nodeX(nodeOf(stop)), world.nodeY(world.entrance(f, 0)) - world.nodeY(nodeOf(stop)));
  const nearest = (stop: number): number => homes.reduce((best, f) => (far(f, stop) < far(best, stop) ? f : best));
  const [from, goal] = [nearest(0), nearest(2)];
  const people = [0, 1, 2, 3, 4, 5];
  const play: Parameters<typeof createTown>[0] = (f, _, m) => ({
    steps: [
      [at(0, 0) - 9 * MINUTE, () => people.forEach((p) => f.request.requestEntry(p, from, 'sleep'))],
      [at(0, 0) - 8 * MINUTE, () => people.forEach((p) => m.request.start(p, goal, 'ride'))],
    ],
    onArrived: (p) => void m.request.enter(p, 'sleep'),
    onDenied: (p, place) => m.request.start(p, place, 'walk'),
  });

  it('stands at its stop for 20 minutes, all get off and find another way, and the next trips are on time', async () => {
    const city = createTown(play, {}, setup);
    const { sim } = city;
    sim.advanceTo(simTime(at(0, 0) + MINUTE));
    const trip = busesOf(sim)[0]!;
    expect(trip.riders).toEqual(people);
    expect(trip.broken).toBeUndefined();
    sim.submit(breakdown(STOP));
    sim.advanceTo(simTime(sim.now + 1));
    expect(eventsOf(sim).length).toBe(1);
    while (eventsOf(sim)[0]!.comes === undefined || eventsOf(sim)[0]!.comes! > sim.now) sim.advanceTo(simTime(sim.now + 1000));
    const { comes, ends } = eventsOf(sim)[0]!;
    expect(comes! - at(0, STOP)).toBeLessThan(MINUTE);
    expect(ends).toBe(comes! + 20 * MINUTE);
    const isTrip = ({ start }: { start: number }): boolean => start === trip.start;
    expect(busesOf(sim).find(isTrip)).toMatchObject({ riders: [], broken: true });
    // The answer for the view says so, too.
    expect(mobilityOf(sim).moves(0).states.filter(({ kind, broken }) => kind === 'bus' && broken).length).toBe(1);
    for (const p of people) expect(cells(sim, 'journey', 'leg').get(p)).not.toBe(RIDE);

    // Saved while it stands there, the run ends in the same state.
    const saved = await sim.save();
    const place = busesOf(sim).find(isTrip)!;
    sim.advanceTo(simTime(ends - 1));
    expect(busesOf(sim).find(isTrip)).toMatchObject({ x: place.x, y: place.y, riders: [] });
    sim.advanceTo(simTime(ends));
    expect(busesOf(sim).some(isTrip)).toBe(false);
    for (const { late, broken } of busesOf(sim)) expect([late < MINUTE, broken]).toEqual([true, undefined]);
    for (const p of people) expect(city.facilities.read.placeOf(p)).toBe(goal);
    // It stays in the list of the day, and is forgotten the day after.
    sim.advanceTo(simTime(clock(0, 23, 59)));
    const rest = await restoreTown(saved, play, setup);
    rest.sim.advanceTo(sim.now);
    expect(rest.sim.stateHash()).toEqual(sim.stateHash());
    sim.advanceTo(simTime(clock(2, 0)));
    sim.submit(breakdown(STOP));
    sim.advanceTo(simTime(sim.now + 1));
    expect(eventsOf(sim).length).toBe(1);
  }, SLOW);

  it('can be the last one of the day: whoever waits at its stops walks', () => {
    const last = clock(0, 21, 30);
    const { sim, facilities } = createTown((f, _, m) => ({
      steps: [
        [last - 9 * MINUTE, () => people.forEach((p) => f.request.requestEntry(p, p < 3 ? from : nearest(STOP), 'sleep'))],
        [last - 8 * MINUTE, () => people.slice(0, 3).forEach((p) => m.request.start(p, goal, 'ride'))],
        // The one before it has left.
        [last - 7 * MINUTE + timeTo(world, 0, STOP), () => people.slice(3).forEach((p) => m.request.start(p, goal, 'ride'))],
      ],
      onArrived: (p) => void m.request.enter(p, 'sleep'),
      onDenied: (p, place) => m.request.start(p, place, 'walk'),
    }), {}, setup);
    sim.advanceTo(simTime(last + MINUTE));
    const waiting = people.filter((p) => cells(sim, 'journey', 'leg').get(p) === WAIT);
    sim.submit(breakdown(STOP));
    sim.advanceTo(simTime(last + 60 * MINUTE));
    expect(eventsOf(sim)[0]!.comes).toBeDefined();
    expect(waiting).toEqual([3, 4, 5]);
    for (const p of people) expect(facilities.read.placeOf(p)).toBe(goal);
  }, SLOW);

  it('two at one stop are two buses, and a bus that comes too late for the event is not part of it', () => {
    const { sim } = createTown(() => [], {}, setup);
    sim.advanceTo(simTime(clock(0, 12)));
    for (let i = 0; i < 2; i++) sim.submit(breakdown(STOP));
    // No bus comes after the evening.
    sim.advanceTo(simTime(clock(0, 13)));
    const [a, b] = eventsOf(sim);
    expect(b!.comes! - a!.comes!).toBeGreaterThan(8 * MINUTE);
    sim.advanceTo(simTime(clock(0, 23, 30)));
    sim.submit(breakdown(STOP));
    sim.advanceTo(simTime(clock(1, 0, 40)));
    expect(eventsOf(sim).at(-1)).toMatchObject({ begins: clock(0, 23, 30) + 1, ends: clock(1, 0, 30) + 1 });
    expect(eventsOf(sim).at(-1)!.comes).toBeUndefined();
  }, SLOW);

  it('a bad command does nothing', () => {
    const { sim } = createTown(() => [], {}, setup);
    const stops = world.stopCount(0);
    for (const bad of [breakdown(0), breakdown(stops - 1), breakdown(stops), breakdown(1, 7), { ...breakdown(1), type: 'rain of frogs' }, { k: 'startEvent' }]) sim.submit(bad);
    sim.advanceTo(simTime(MINUTE));
    expect(eventsOf(sim)).toEqual([]);
  });
});

/** The dice alone, for so many days: the city without its people. `more` are further types. */
function days(count: number, { core = CORE_TEXT, character = 'garden-suburb', seed = 1, isOn = true } = {}): Map<string, { type: string; line: number; stop: number; comes?: number; ends: number }> {
  const { config, modules, simulation } = loadCity(core, seed, { packText: CITIES_TEXT, character, size: 'city' }, isOn);
  const sim = createSimulation(config, modules().filter(({ name }) => ['cityevents', 'facilities', 'mobility'].includes(name)), { ...simulation, audit: 'off' });
  const all: ReturnType<typeof days> = new Map();
  for (let hour = 4; hour <= 24 * count; hour += 6) {
    sim.advanceTo(simTime(hour * 60 * MINUTE));
    for (const { type, at, begins, comes, ends } of eventsOf(sim)) all.set(`${type} ${begins}`, { type, ...at, ...(comes === undefined ? {} : { comes }), ends });
  }
  return all;
}

describe('the dice', () => {
  const core = JSON.parse(CORE_TEXT) as { sections: { events: { id: string; number: number; chance: number }[] } };

  it.each(['grid-city', 'old-town', 'garden-suburb'])('in 30 days of a %s, as many buses break down as the data says, by day, and each event ends in time', (character) => {
    const all = [...days(30, { character })];
    // 60 of 100 days: with 30 days, three standard deviations are 8.
    expect(Math.abs(all.length - 18)).toBeLessThanOrEqual(8);
    for (const [key, { comes, ends }] of all) {
      const begins = Number(key.split(' ')[1]);
      const time = begins % DAY;
      expect(time >= clock(0, 7) && time < clock(0, 20)).toBe(true);
      expect(comes).toBeGreaterThanOrEqual(begins);
      expect(ends - begins).toBeLessThanOrEqual(60 * MINUTE);
    }
    expect(new Set(all.map(([, { line, stop }]) => `${line} ${stop}`)).size).toBeGreaterThan(all.length / 2);
  }, SLOW);

  it('a new type is only data, and changes nothing about when the others happen', () => {
    const more = structuredClone(core);
    more.sections.events.push({ ...more.sections.events[0]!, id: 'flat-tyre', number: 2, chance: 100 });
    const [few, many] = [days(6), days(6, { core: JSON.stringify(more) })];
    const planned = (all: typeof few): string[] => [...all].filter(([key]) => key.startsWith('bus-breakdown')).map(([key, { line, stop }]) => `${key} ${line} ${stop}`);
    expect(planned(many)).toEqual(planned(few));
    expect(planned(few).length).toBeGreaterThan(0);
    const tyres = [...many].filter(([key]) => key.startsWith('flat-tyre'));
    expect(tyres.length).toBe(6);
    expect(tyres.every(([, { comes }]) => comes !== undefined)).toBe(true);
  }, SLOW);

  it('another seed gives other events, and without the switch there are none', () => {
    expect([...days(6, { seed: 2 }).keys()]).not.toEqual([...days(6).keys()]);
    expect(days(6, { isOn: false }).size).toBe(0);
  }, SLOW);
});

describe('10,000 people', () => {
  it('are in a full bus that breaks down at 17:20: all of them find another way, and the switch changes nothing until something happens', async () => {
    const run = (isOn: boolean): Simulation => {
      const { config, modules, simulation } = loadCity(CORE_TEXT, 1, { packText: CITIES_TEXT, character: 'garden-suburb', size: 'city' }, isOn);
      return createSimulation(config, modules(), { ...simulation, audit: 'off', invariants: { everyMinutes: 10, onViolation: 'throw' } });
    };
    const [on, off] = [run(true), run(false)];
    const people = (sim: Simulation): unknown => upTo(citizensOf(sim).count()).map((c) => [citizensOf(sim).describe(c), mobilityOf(sim).positionOf(c)]);
    on.advanceTo(simTime(clock(0, 7)));
    off.advanceTo(simTime(clock(0, 7)));
    expect(people(on)).toEqual(people(off));

    off.advanceTo(simTime(clock(0, 17, 15)));
    // The fullest bus that comes to a stop on its way, where it can break down.
    const full = [...mobilityOf(off).vehicles()].filter(({ line }) => off.world!.lineKind(line) === 'bus').sort((a, b) => b.riders.length - a.riders.length)[0]!;
    for (const stop of upTo(off.world!.stopCount(full.line))) if (full.start + timeTo(off.world!, full.line, stop) + full.late > off.now + 2 * MINUTE) off.submit(breakdown(stop, full.line));
    const now = (): CityNow => setup.queries['city.now'](off, {}) as CityNow;
    let broken: number[] = [];
    for (let before = full.riders; broken.length === 0; ) {
      off.advanceTo(simTime(off.now + 5000));
      const trip = mobilityOf(off).vehicles().find(({ line, start }) => line === full.line && start === full.start)!;
      if (trip.broken && trip.riders.length === 0) broken = [...before];
      before = trip.riders;
    }
    expect(broken.length).toBeGreaterThan(15);
    // The page hears of an event when the bus is there, and what will come stays a surprise.
    const seen = now();
    const buses = seen.vehicles.filter(({ broken }) => broken);
    expect(eventsOf(off).length).toBeGreaterThan(seen.events.length);
    expect(seen.events.length).toBe(buses.length);
    for (const { type, x, y, from, until } of seen.events) expect([type, until - from, buses.some((bus) => Math.hypot(x - bus.x, y - bus.y) < 30)]).toEqual(['bus-breakdown', 20 * MINUTE, true]);
    const { config, modules, simulation } = loadCity(CORE_TEXT, 1, { packText: CITIES_TEXT, character: 'garden-suburb', size: 'city' });
    const rest = unwrap(await restoreSimulation(await off.save(), config, modules(), { ...simulation, audit: 'off' }));
    for (const sim of [off, rest]) sim.advanceTo(simTime(clock(0, 19)));
    expect(rest.stateHash()).toEqual(off.stateHash());
    // Nobody of them is still on that way.
    const legs = cells(off, 'journey', 'leg');
    const since = cells(off, 'citizen', 'since');
    for (const c of broken) expect(legs.get(c) === NONE || since.get(c) > clock(0, 17, 30)).toBe(true);
  }, 2 * SLOW);
});
