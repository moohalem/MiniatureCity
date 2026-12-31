/** Lets a city live for some minutes, draws no picture but computes everything in it as the page does, and writes down what touches or is far from its place. */
import { readFileSync } from 'node:fs';
import { doorsOf, layoutCity, LENGTH, Motion, touch, type Mover, type Point } from '@cityscape/presentation';
import { createSimulation, loadCity, simTime, type CityMap, type CityNow } from '@cityscape/sim-host';
import type { Finding, Measure } from './judge.js';
import type { Scene } from './scenes.js';

const [SECOND, MINUTE, HOUR] = [1000, 60_000, 3_600_000];
/** Metres that a car takes in a line, and a little for rounding. */
const PLACE = 7.6;
/** The limits of criterion 3a, with a little for rounding. In metres. */
const [FAR, SIDE, BEHIND] = [121, 1.55, 3.05];
/** In metres for each ms. */
const WALK = 0.00135;
/** Where an alarm is, one after the other. */
const [ALARMS, EVERY] = [['office', 'grocery', 'cafe', 'general-store'], 3 * MINUTE];
/** From the root of the repository, where pnpm starts everything. */
const read = (pack: string): string => readFileSync(`packs/${pack}/pack.json`, 'utf8');

/** What `Motion` knows about somebody who walks, and does not show in its types. */
interface OnFoot extends Mover {
  readonly walker: { readonly off: Point; readonly heading: number; readonly late: number };
}

/** Everything near a point, up to one square away. */
class Squares<T extends Point> {
  readonly #cells = new Map<string, T[]>();
  readonly #size: number;
  constructor(size: number, things: Iterable<T>) {
    this.#size = size;
    for (const thing of things) {
      const key = this.#key(thing, 0, 0);
      const cell = this.#cells.get(key);
      if (cell === undefined) this.#cells.set(key, [thing]);
      else cell.push(thing);
    }
  }
  #key({ x, y }: Point, i: number, j: number): string {
    return `${Math.floor(x / this.#size) + i} ${Math.floor(y / this.#size) + j}`;
  }
  near(p: Point): T[] {
    return [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => this.#cells.get(this.#key(p, i, j)) ?? []));
  }
}

/** Is somebody on a zebra crossing, and not at its ends? */
export function zebrasOf({ crossings }: { readonly crossings: readonly { readonly streets: readonly { readonly zebra: readonly [Point, Point] }[] }[] }): (p: Point) => boolean {
  const zebras = crossings.flatMap(({ streets }) => streets.map(({ zebra: [a, b] }) => ({ a, b, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })));
  const squares = new Squares(20, zebras);
  return (p) =>
    squares.near(p).some(({ a, b }) => {
      const long = Math.hypot(b.x - a.x, b.y - a.y);
      const [dx, dy] = [(b.x - a.x) / long, (b.y - a.y) / long];
      const along = (p.x - a.x) * dx + (p.y - a.y) * dy;
      return along > 1.5 && along < long - 1.5 && Math.abs((p.y - a.y) * dx - (p.x - a.x) * dy) < 2;
    });
}

/** Every vehicle with everybody whom it touches. */
export function pairsOf(all: readonly Mover[]): (readonly [vehicle: Mover, person: Mover])[] {
  const people = new Squares(9, all.filter(({ kind }) => kind === 'person'));
  return all.filter(({ kind }) => kind !== 'person').flatMap((vehicle) => people.near(vehicle).filter((person) => touch(vehicle, person)).map((person) => [vehicle, person] as const));
}

export function watch(scene: Scene): Finding[] {
  const { name, look, character, seed, size, minutes, step, concert } = scene;
  const from = Math.round(scene.from * HOUR);
  const core = read('core');
  const { config, modules, simulation, queries } = loadCity(core, seed, { packText: read('cities'), character, size });
  const sim = createSimulation(config, modules(), { ...simulation, audit: 'off' });
  const ask = (query: 'city.map' | 'city.now' | 'city.moves', params = {}): unknown => queries[query](sim, params);
  const now = (): CityNow => ask('city.now') as CityNow;
  const map = ask('city.map') as CityMap;
  const { houses, parking, stations, busStops } = layoutCity(map, character);
  const motion = new Motion(map, doorsOf(houses), parking, stations, busStops);
  const types = (JSON.parse(core) as { sections: { facilityTypes: { id: string }[] } }).sections.facilityTypes;
  const world = sim.world!;
  const buildings = (kinds: readonly string[]): number[] => Array.from({ length: world.facilityCount }, (_, i) => i).filter((i) => kinds.includes(types[world.facilityType(i)]!.id));

  let pictures = 0;
  const go = (ms: number): void => {
    sim.advanceTo(simTime(sim.now + ms));
    motion.hear(ask('city.moves', { since: motion.heard }) as Parameters<Motion['hear']>[0], 0);
    if (pictures++ % Math.max(1, Math.round(500 / ms)) === 0) motion.park(now().facilities.flatMap(({ parked = [] }, facility) => parked.map((car) => ({ facility, ...car }))));
    motion.moveTo(sim.now);
  };
  if (concert) {
    sim.advanceTo(simTime(2 * HOUR));
    sim.submit({ k: 'startEvent', type: 'park-concert', facility: buildings(['park'])[0]! });
  }
  // The picture needs some minutes until it knows every line of cars.
  sim.advanceTo(simTime(from - 3 * MINUTE));
  while (sim.now < from - 30 * SECOND) go(400);
  while (sim.now < from) go(step);

  const clock = (): string => new Date(sim.now).toISOString().slice(11, 21);
  /** Each pair, or each one, once: how long, and what it was at first. */
  const found = new Map<string, { measures: Set<Measure>; kind: string; detail: string; ms: number; most: number }>();
  const note = (key: string, measures: readonly Measure[], kind: string, at: Point, ms: number, most = 0): void => {
    const known = found.get(key) ?? { measures: new Set(), kind, detail: `${key}, ${clock()}, at ${at.x.toFixed(0)} ${at.y.toFixed(0)}`, ms: 0, most: 0 };
    for (const measure of measures) known.measures.add(measure);
    known.ms += ms;
    known.most = Math.max(known.most, most);
    found.set(key, known);
  };
  const outside = (): Mover[] => [...motion.all()].filter(({ kind, hidden, inside, up }) => kind !== 'train' && hidden === undefined && inside === undefined && !(kind === 'person' && up > 2));
  const until = from + minutes * MINUTE;

  if (look === 'street') {
    const onZebra = zebrasOf(map);
    const always: Measure[] = [...(scene.isWindow ? (['six windows'] as const) : []), ...(concert ? (['end of a concert'] as const) : [])];
    while (sim.now < until) {
      go(step);
      for (const [vehicle, person] of pairsOf(outside())) {
        const zebra = onZebra(person);
        const where = zebra ? ' on a zebra crossing' : vehicle.isInCarPark ? ' in a car park' : '';
        note(`${vehicle.kind} ${vehicle.id} and person ${person.id}`, zebra ? [...always, 'zebra crossings'] : always, `${vehicle.kind}, person ${person.state.does}${where}`, person, step);
      }
    }
  } else if (look === 'engines') {
    const places = buildings(ALARMS);
    let [next, alarms] = [from + MINUTE, 0];
    while (sim.now < until) {
      if (sim.now >= next) {
        sim.submit({ k: 'startEvent', type: 'fire-alarm', facility: places[(alarms++ * 37) % places.length]! });
        next += EVERY;
      }
      go(step);
      const all = outside();
      for (const engine of all.filter(({ kind }) => kind === 'rescue')) {
        for (const other of all) {
          if ((other.kind === 'rescue' && other.id <= engine.id) || Math.hypot(other.x - engine.x, other.y - engine.y) > 12 || !touch(engine, other)) continue;
          note(`engine ${engine.id} and ${other.kind} ${other.id}`, ['fire engines'], `${other.kind}, ${engine.moves ? 'the engine drives' : 'the engine stands'}`, other, step);
        }
      }
    }
  } else if (look === 'people places') {
    for (let picture = 1; sim.now < until; picture++) {
      go(step);
      if (picture % Math.round(500 / step) !== 0) continue;
      for (const mover of outside()) {
        if (mover.kind !== 'person' || mover.state.does !== 'moves') continue;
        const { off, heading, late } = (mover as OnFoot).walker;
        if (!mover.moves && late === 0) continue;
        const [c, s] = [Math.cos(heading), Math.sin(heading)];
        const side = Math.abs(off.y * c - off.x * s);
        const behind = late * WALK - off.x * c - off.y * s;
        if (side > SIDE) note(`person ${mover.id} to the side`, ['people off their place'], 'to the side', mover, 500, side);
        if (behind > BEHIND) note(`person ${mover.id} behind`, ['people off their place'], 'behind', mover, 500, behind);
      }
    }
  } else {
    const seen = { all: 0, far: 0, heldUp: 0 };
    const check = (mover: Mover | undefined, { x, y }: Point, most: number): void => {
      seen.all++;
      if (mover === undefined) throw new Error(`${name}: a vehicle of the simulation is not in the picture at ${clock()}`);
      if (mover.hidden !== undefined || mover.isInCarPark || ('broken' in mover.state && mover.state.broken)) return;
      // Along the street, from where the simulation has the front of a car, or the middle of a bus that stands at its stop.
      const along = Math.abs((x - mover.x) * Math.cos(mover.angle) + (y - mover.y) * Math.sin(mover.angle));
      const off = Math.min(Math.abs(along - LENGTH[mover.kind] / 2), mover.kind === 'bus' ? along : Infinity);
      if (off <= most) return;
      seen[mover.isHeldUp ? 'heldUp' : 'far']++;
      if (mover.isHeldUp && off > FAR) note(`${mover.kind} ${mover.id}`, ['far because of people'], mover.kind, mover, 5 * SECOND, off);
    };
    for (let picture = 1; sim.now < until; picture++) {
      go(step);
      if (picture % Math.round((5 * SECOND) / step) !== 0) continue;
      const { cars, vehicles } = now();
      for (const car of cars) check(motion.get('car', car.people[0]!), car, PLACE);
      for (const bus of vehicles) if (map.lines[bus.line]!.kind === 'bus') check(motion.get('bus', bus.start * map.lines.length + bus.line), bus, LENGTH.bus);
    }
    const share = (measure: Measure, some: number): Finding => ({ measure, kind: 'the worst scene', value: (100 * some) / seen.all, scene: name, detail: `${some} of ${seen.all} looks` });
    return [...findings(), share('vehicles off their place, in %', seen.far), share('vehicles off because of people, in %', seen.heldUp)];
  }
  return findings();

  function findings(): Finding[] {
    return [...found.values()].flatMap(({ measures, kind, detail, ms, most }) =>
      [...measures].map((measure) => ({ measure, kind, value: 1, scene: name, detail: `${detail}, ${(ms / SECOND).toFixed(1)} s${most > 0 ? `, at most ${most.toFixed(1)} m` : ''}` })),
    );
  }
}
