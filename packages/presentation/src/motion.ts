/**
 * Where everybody and everything is in the picture (PHASE_6_PLAN.md §5.3), from the answers to `city.moves`. The simulation decides who moves when and where.
 * This puts people beside each other, cars into their lanes one behind the other, and makes the moves smooth. Nothing here depends on Three.js.
 */
import { ASIDE_ROOM, Grid, isIn, keepApart, outOfWall, outOf, ROOM, seenFrom, type Vehicle, type Walker } from './apart.js';
import { chance, type Point } from './geometry.js';
import type { Door } from './pick.js';
import { besideRoad, Roads, type Road } from './roads.js';
import { PAVEMENT_WIDTH } from './style.js';
import type { CityPlan, Kind, Moves, State } from './types.js';

/** The picture is this much behind the last answer, on the clock on the wall in ms, so that it knows what comes next. */
export const BEHIND = 200;
/** How long they are, in metres. */
export const LENGTH: Readonly<Record<Kind, number>> = { person: 0.5, car: 4.4, bus: 12, train: 60 };
const SIZE: Readonly<Record<Kind, readonly [number, number]>> = { person: [0.5, 0.5], car: [LENGTH.car, 1.8], bus: [LENGTH.bus, 2.5], train: [LENGTH.train, 2.8] };
/** Where the rear and the front wheels are, in metres from the middle of a car or a bus to the front. The models have theirs at most 0.1 m from here. */
export const AXLES: Readonly<Record<'car' | 'bus', readonly [rear: number, front: number]>> = { car: [-1.38, 1.38], bus: [-3.45, 3.6] };
/** So far front wheels turn, as an angle: the body has no room for more. */
export const MOST_STEER = 0.7;
/** The rear wheels of a bus turn against its front wheels, half as far. So it cuts a corner less, and its rear end stays in its own lane. */
export const REAR_STEER = 0.5;
/** The rear wheels follow the front wheels in pieces of at most so many metres. */
const PIECE = 0.5;
/** Between two cars that stand in a line. With the length of a car, it is the 7.5 m of the simulation. */
const GAP = 3.1;
/** And while they drive off. */
const LEAST_GAP = 1;
/** The middle of the first lane, and from one lane to the next, in metres from the middle of the street. */
const [ASIDE, LANE] = [2, 3];
/** From the edge of the road to the middle of a bus that stands in its bay. */
const BAY = 0.4;
/** On these last metres, a car leaves its lane for a place at a building, or a bus its bay. */
const SHIFT = 12;
/** A car does it on fewer metres, so that it is on the pavement for a shorter time. */
const CAR_SHIFT = 8;
/** So many metres after it has come out of a building, a car is clear of the pavement, and so many before its place, it is still before it. */
const [OUT, IN] = [10.5, 6.5];
/** Up to so many ms in the city from one picture to the next, people and vehicles make room for each other: at 1× and 5×. */
const CLOSE = 400;
/** After so many ms, or when it is so many metres behind, a vehicle no longer waits for people, but goes on at this speed, in metres for each ms, and they make room. */
const [WAITS, FAR_BEHIND, SLOWLY] = [5000, 120, 0.0012];
/** A vehicle that stands on a pavement or on a crossing waits so long. */
const ON_THE_WAY = 2000;
/** After so long without a gap, a car comes out of a building all the same. */
const NO_GAP = 20_000;
/** At a crossing, it waits until people have red again. */
const RED = 45_000;
/** The front of a house belongs to a way that begins or ends at most so far from its door, which is so far before the wall. In metres. */
const [AT_DOOR, BEFORE_WALL] = [8, 0.7];
/** A vehicle stops so far before somebody, and it begins to brake so far before that. */
const [STOPS, BRAKES] = [0.7, 5];
/** How fast a car goes over a pavement, and how fast people walk, in metres for each ms. */
const [OVER_PAVEMENT, WALKS] = [0.006, 0.00135];
/** In ms: how fast cars and people follow what the simulation says. A car is never further behind than `LAG` metres while it drives. */
const [CAR_EASE, LAG, EASE] = [350, 3, 400];
/** At a crossing, a car that the simulation has sent on can still be this far behind the line. */
const MOST_BEHIND = 40;
/** After so many ms in the city from one picture to the next, a car stands at once where it belongs. */
const LEAP = 2000;
/** So long somebody takes to begin to walk, in ms. */
const PACE = 120;
/** Metres for each ms: how fast people move up in a queue, and how fast a car does at least. */
const [MOVE_UP, CREEP] = [0.0025, 0.008];
/** And how fast it may drive while it is far behind. */
const HURRY = 0.014;
/** People keep so far to the right of their line, some a little more than others, and companions walk beside the one whom they come along with, in metres. */
const [RIGHT, MORE, SIDE] = [0.35, 0.25, 0.62];
/** When people begin with something else, they walk there from where they are, up to so many metres. */
const NO_JUMP = 10;
/** Whoever waits at a zebra crossing stands in rows: the first one so far before the middle of the pavement, and the others behind it. Their own half of the crossing is on their right. */
const [FIRST, ROWS, BEHIND_ROW] = [0.8, 6, 0.5];
const COLUMNS = [0.26, 0.78, 1.3] as const;
/** In ms: whoever stands on their line for longer than this is under a roof. It is at most so many metres away, and they go there at this speed, in metres for each ms. */
const [LONG_WAIT, ROOF, HURRIES] = [150_000, 9, 0.0021];
/** Whoever waits stands in three rows, this far apart, with so many metres from one to the next in a row, and at most `QUEUE` people to each side. */
const [ROW, NEXT, QUEUE] = [0.58, 0.62, 15];

/** Why a car is not in the picture: it stands at a building, its street is full, or it is on its way past a line of cars to its building (§5.1.1). */
export type Hidden = 'at a building' | 'behind a full street' | 'past a line';

/** Somebody or something outside of the buildings. */
export interface Mover {
  readonly kind: Kind;
  readonly id: number;
  /** The middle of it. Of somebody who is not in the picture, it is where a camera can wait for them. */
  x: number;
  y: number;
  angle: number;
  /** In which car, bus or train they are. */
  inside: Mover | undefined;
  hidden: Hidden | undefined;
  /** How far it has come in the picture, in metres, and whether it moves now. */
  way: number;
  moves: boolean;
  /** How far the front wheels of a car or a bus are turned to the left, as an angle. */
  steer: number;
  /** From 0 for somebody who stands to 1 for somebody who walks. */
  pace: number;
  /** Has this person an umbrella? */
  umbrella: boolean;
  /** Of somebody who stands under a roof in the rain: how far beside their line that is, in metres. */
  aside: Point;
  /** Is this car or bus behind its place because it has waited for people? */
  isHeldUp: boolean;
  /** What it does now. */
  state: State;
}

/** One piece of a way on a street. */
interface Drive {
  readonly road: Road;
  /** Along the road, in metres: where the front begins, before 0 on the crossing, and where it stops. */
  readonly begin: number;
  readonly end: number;
  readonly fars: readonly number[];
  readonly times: readonly number[];
  readonly leaves: number;
  readonly arrives: number;
  /** In metres for each ms. */
  readonly speed: number;
  /** It ends beside the road, at a building or in a bay, and not in the line at the next crossing. */
  readonly stops: boolean;
  /** Where it comes from over the crossing, and in which direction. */
  readonly over: (Point & { readonly angle: number }) | undefined;
  /** Its curve over that crossing. A bus that drives on from a stop next to the crossing can still have its end there. */
  readonly curve: { readonly begin: number; readonly from: Point & { readonly angle: number } } | undefined;
}

const MIDDLE: Point = { x: 0, y: 0 };
const ALONE: readonly Point[] = [MIDDLE];

/** Somebody on foot, where the last picture had them, and how fast they go, in metres for each ms. */
interface Body extends Point {
  readonly dx: number;
  readonly dy: number;
  /** In how many ms they begin to walk. */
  readonly waits: number;
  /** Do they let a vehicle pass? */
  readonly yields: boolean;
}

class Thing implements Mover {
  readonly kind: Kind;
  readonly id: number;
  x = 0;
  y = 0;
  angle = 0;
  inside: Thing | undefined;
  hidden: Hidden | undefined;
  way = 0;
  moves = false;
  steer = 0;
  pace = 0;
  umbrella = false;
  state!: State;
  /** The present state is the first one. */
  states: State[] = [];
  /** Is it in the picture already? */
  isPlaced = false;
  /** Has nobody seen it yet? */
  isFresh = true;
  /** The next piece of its line. */
  piece = 3;
  /** In which queue they wait. */
  queue: Thing[] | undefined;
  readonly company: Thing[] = [];
  /** Where this person goes under a roof, seen from their line, and where they look then. */
  roof: Door | undefined;
  aside: Point = { x: 0, y: 0 };
  /** How this person keeps apart from others. */
  readonly walker: Walker = { place: { x: 0, y: 0 }, heading: 0, walks: false, starts: Infinity, goal: { x: 0, y: 0 }, aside: ASIDE_ROOM, before: ROOM, behind: ROOM, wall: undefined, family: ALONE, queue: undefined, off: { x: 0, y: 0 }, pushed: { x: 0, y: 0 }, late: 0 };
  /** Where somebody who comes along is, seen from the one whom they come along with. */
  beside: Point | undefined;
  /** Where the bus is from which they just got off. */
  getsOff: Point | undefined;
  /** Where they were when they began with what they do now. */
  comesFrom: Point | undefined;
  /** Their row at a zebra crossing, and who has which row there. */
  row: { readonly key: string; readonly number: number; readonly goal: Point } | undefined;
  /** The piece of their line for which `walker.wall` is known. */
  wallOf: number | undefined;
  /** Was there a roof over them, or on their way back from it? */
  wasUnder = false;
  /** Where a car stands that is at a building. */
  parked: { readonly drive: Drive; readonly at: number } | undefined;
  isHeldUp = false;
  /** How long it has waited for people, in ms. It counts down while it drives. */
  waited = 0;
  patience = WAITS;
  /** Does it wait on a pavement or on a crossing, where it cannot stay? */
  isOver = false;
  drive: Drive | undefined;
  lane: number | undefined;
  /** Of a car or a bus: where its front is on the road. Missing while it is not there. */
  front: number | undefined;
  /** Has it come into its lane from the building or the bay where it stood? */
  isIn = false;
  /** The road from which it came over the last crossing, and where it waited there. */
  left: { readonly drive: Drive; readonly lane: number } | undefined;
  /** How far it makes room for a bus in its bay. */
  squeeze = 0;
  passes = false;
  /** Of a bus at a stop: how many others stand between it and the place of the first one. */
  bay = 0;

  constructor(kind: Kind, id: number) {
    [this.kind, this.id] = [kind, id];
  }
}

/** How far a drive has come. */
function farAt({ fars, times }: Drive, time: number): number {
  let i = 1;
  while (i < times.length - 1 && times[i]! < time) i++;
  const [from, to] = [times[i - 1]!, times[i]!];
  const part = to === from ? 1 : Math.max(0, Math.min(1, (time - from) / (to - from)));
  return fars[i - 1]! + (fars[i]! - fars[i - 1]!) * part;
}

const mix = (a: number, b: number, part: number): number => a + (b - a) * part;
const smooth = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const turned = (from: number, to: number, part: number): number => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * part;

export class Motion {
  readonly #doors: readonly Door[];
  readonly #roads: Roads;
  readonly #things: Readonly<Record<Kind, Map<number, Thing>>> = { person: new Map(), car: new Map(), bus: new Map(), train: new Map() };
  readonly #queues = new Map<string, Thing[]>();
  /** The rows that are taken at each zebra crossing. */
  readonly #rows = new Map<string, Set<number>>();
  #people = new Grid<Body>(4);
  /** The direction of the street at each queue. */
  readonly #directions = new Map<string, number>();
  /** What the camera sees. Nobody makes room outside of it. */
  #near: (Point & { readonly reach: number }) | undefined;
  /** The cars and buses on each road, and those that left it over the crossing and are not away from it yet, the first one first. */
  readonly #traffic: ReadonlyMap<Road, { readonly cars: Thing[]; readonly gone: Thing[] }>;
  /** When the last answers came, on the clock on the wall, and what the time in the city was. */
  #answers: { readonly wall: number; readonly now: number }[] = [];
  #time = 0;
  #isNew = false;

  /** `doors` are the places in front of the houses where people stand under a roof. */
  constructor(plan: Pick<CityPlan, 'streets' | 'lines' | 'crossings'>, doors: readonly Door[] = []) {
    this.#doors = doors;
    this.#roads = new Roads(plan);
    this.#traffic = new Map(this.#roads.all.map((road) => [road, { cars: [], gone: [] }]));
  }

  /** The time in the city that the picture shows, in ms. */
  get time(): number {
    return this.#time;
  }

  /** The `now` of the last answer, or 0. The next question is about what came after it. */
  get heard(): number {
    return this.#answers.at(-1)?.now ?? 0;
  }

  /** Is there something in the answers that the picture does not show yet? */
  get isBehind(): boolean {
    return this.#time < this.heard;
  }

  /** From now on, people and vehicles make room for each other only within `reach` metres of this point. */
  look(near: Point & { readonly reach: number }): void {
    this.#near = near;
  }

  #isNear({ x, y }: Point): boolean {
    const near = this.#near;
    return near === undefined || (near.reach > 0 && Math.hypot(x - near.x, y - near.y) < near.reach);
  }

  /** An answer came at `wall`. */
  hear({ now, complete, states }: Omit<Moves, 'raining'>, wall: number): void {
    if (complete) {
      this.#answers = [];
      this.#time = now;
      this.#isNew = true;
      for (const things of Object.values(this.#things)) things.clear();
      this.#queues.clear();
      this.#rows.clear();
      this.#people = new Grid(4);
      for (const traffic of this.#traffic.values()) traffic.gone.length = 0;
    }
    this.#answers.push({ wall, now });
    for (const state of states) {
      const things = this.#things[state.kind];
      let thing = things.get(state.id);
      if (thing === undefined) things.set(state.id, (thing = new Thing(state.kind, state.id)));
      const all = thing.states;
      // An answer can repeat what is known.
      if (all.some((s) => s.from === state.from && s.does === state.does)) continue;
      while (all.length > 0 && all.at(-1)!.from >= state.from) all.pop();
      all.push(state);
    }
  }

  /** Moves everything to where it is in the picture at `wall`. */
  at(wall: number): void {
    const answers = this.#answers;
    if (answers.length === 0) return;
    while (answers.length > 2 && answers[1]!.wall <= wall - BEHIND) answers.shift();
    const [a, b] = [answers[0]!, answers[1] ?? answers[0]!];
    const part = b.wall === a.wall ? 0 : (wall - BEHIND - a.wall) / (b.wall - a.wall);
    this.moveTo(Math.round(mix(a.now, b.now, Math.max(0, Math.min(1, part)))));
  }

  /** Moves everything to where it is at this time in the city. */
  moveTo(to: number): void {
    const passed = Math.max(0, to - this.#time);
    const time = (this.#time += passed);
    // At a high speed, a car would be too late everywhere if it followed.
    const isNew = this.#isNew || passed > LEAP;
    for (const { cars } of this.#traffic.values()) cars.length = 0;
    for (const kind of ['train', 'bus', 'car', 'person'] as const) {
      for (const thing of this.#things[kind].values()) {
        while (thing.states.length > 1 && thing.states[1]!.from <= time) {
          if (passed <= CLOSE && !isNew && isStillOnItsWay(thing)) {
            if (thing.drive!.end - thing.front! + farAhead(thing, time) < FAR_BEHIND) break;
            // It is too late, so it goes out of the picture, and comes back where it belongs.
            hide(thing, 'behind a full street', thing);
          }
          thing.states.shift();
        }
        const [state] = thing.states;
        if (state !== undefined && state !== thing.state && state.from <= time) this.#begin(thing, state);
        if (thing.state?.does === 'ends' && thing.states.length === 1) this.#things[kind].delete(thing.id);
      }
    }
    for (const kind of ['bus', 'car'] as const) for (const thing of this.#things[kind].values()) if (thing.drive !== undefined && thing.state.does === 'moves') this.#traffic.get(thing.drive.road)!.cars.push(thing);
    const crossings = new Map<string, Thing[]>();
    for (const [road, { cars }] of this.#traffic) {
      for (const car of cars) {
        if (car.front === undefined || car.drive!.over === undefined || car.front > road.mouth + 2 * LENGTH[car.kind]) continue;
        const key = crossingOf(car.drive!);
        const mates = crossings.get(key);
        if (mates === undefined) crossings.set(key, [car]);
        else mates.push(car);
      }
    }
    for (const [road, { gone }] of this.#traffic) {
      if (isNew) gone.length = 0;
      for (let i = gone.length - 1; i >= 0; i--) {
        const { front, drive, left, kind } = gone[i]!;
        if (left?.drive.road !== road || (front !== undefined && front - drive!.begin > LENGTH[kind]) || gone.indexOf(gone[i]!) < i) gone.splice(i, 1);
      }
    }
    for (const [road, { cars, gone }] of this.#traffic) if (cars.length > 0) placeCars(road, cars, gone, { time, passed, isNew, crossings, roads: this.#traffic, people: !isNew && passed <= CLOSE ? this.#people : undefined });
    this.#isNew = false;
    this.#placePeople(time, passed);
    this.#keepApart(passed, isNew || passed > CLOSE);
  }

  /** Everybody and everything that is outside of the buildings now, also in cars, buses and trains, and with those that are hidden. */
  *all(): IterableIterator<Mover> {
    for (const things of Object.values(this.#things)) for (const thing of things.values()) if (isThere(thing)) yield thing;
  }

  get(kind: Kind, id: number): Mover | undefined {
    const thing = this.#things[kind].get(id);
    return thing !== undefined && isThere(thing) ? thing : undefined;
  }

  /** Somebody or something begins with another state. */
  #begin(thing: Thing, state: State): void {
    thing.state = state;
    if (thing.kind === 'person') {
      // They are where they were seen, and not beside another place.
      thing.getsOff = thing.inside?.kind === 'bus' ? { x: thing.x, y: thing.y } : undefined;
      thing.comesFrom = thing.isPlaced && thing.inside === undefined ? { x: thing.x, y: thing.y } : undefined;
      thing.walker.off = thing.walker.pushed = { x: 0, y: 0 };
      thing.beside = thing.wallOf = undefined;
      if (state.does !== 'moves') thing.walker.late = 0;
      this.#leaveRow(thing);
    }
    thing.umbrella = state.umbrella === true;
    thing.roof = undefined;
    // To a queue, they go from where they are.
    if (state.does !== 'moves') thing.aside = { x: 0, y: 0 };
    thing.piece = 3;
    thing.inside = undefined;
    if (thing.queue !== undefined) {
      thing.queue.splice(thing.queue.indexOf(thing), 1);
      thing.queue = undefined;
    }
    if (state.does === 'waits') {
      const key = `${Math.round(state.x * 10)},${Math.round(state.y * 10)}`;
      let queue = this.#queues.get(key);
      if (queue === undefined) this.#queues.set(key, (queue = []));
      let i = queue.length;
      const isBefore = (other: Thing): boolean => state.from < other.state.from || (state.from === other.state.from && thing.id < other.id);
      while (i > 0 && isBefore(queue[i - 1]!)) i--;
      queue.splice(i, 0, thing);
      thing.queue = queue;
    }
    if (state.does === 'moves' && (thing.kind === 'car' || thing.kind === 'bus')) this.#beginDrive(thing, state.line);
  }

  #beginDrive(thing: Thing, line: readonly number[]): void {
    const points = Array.from({ length: line.length / 3 }, (_, i) => ({ x: line[3 * i]!, y: line[3 * i + 1]!, time: line[3 * i + 2]! }));
    const at = points.at(-1)!;
    const before = points.findLast(({ x, y }) => x !== at.x || y !== at.y);
    const place = before && this.#roads.find(before, at);
    const last = thing.drive;
    if (place === undefined) {
      thing.drive = undefined;
      // It leaves one place at a building for another one right there.
      if (thing.kind === 'car') hide(thing, 'at a building', at);
      return;
    }
    const { road, far: end } = place;
    const fars = [end];
    for (let i = points.length - 1; i > 0; i--) fars.unshift(fars[0]! - Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
    const times = points.map(({ time }) => time);
    // A bus drives on from where its front is.
    const begin = thing.kind === 'bus' && fars[0]! > 0.01 && last?.road === road ? Math.max(fars[0]!, thing.front ?? 0) : fars[0]!;
    const [leaves, arrives] = [times[fars.findLastIndex((far) => far === fars[0])]!, times[fars.indexOf(end)]!];
    let over: Drive['over'];
    if (begin < 0.01 && arrives > leaves) {
      const [a, b] = [points[0]!, points.find(({ x, y }) => x !== points[0]!.x || y !== points[0]!.y)!];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      over = last === undefined || last.stops ? { x: a.x + Math.sin(angle) * ASIDE, y: a.y - Math.cos(angle) * ASIDE, angle } : poseOf(thing, last, last.end);
    }
    if (last !== undefined && over !== undefined) {
      this.#traffic.get(last.road)!.gone.push(thing);
      thing.left = { drive: last, lane: thing.lane ?? 0 };
      if (thing.front !== undefined) thing.front = begin - Math.min(MOST_BEHIND, last.end - thing.front);
      thing.lane = undefined;
    }
    if (last?.road !== road) thing.lane = undefined;
    // It comes from a building. A bus drives on from its bay.
    if (over === undefined && thing.kind === 'car') thing.front = undefined;
    thing.isIn = over !== undefined;
    [thing.passes, thing.waited, thing.bay] = [false, 0, last?.end === end ? thing.bay : 0];
    thing.drive = { road, begin, end, fars, times, leaves, arrives, speed: arrives > leaves ? (end - begin) / (arrives - leaves) : 0, stops: times.at(-1)! > arrives, over, curve: over !== undefined ? { begin, from: over } : last?.road === road ? last.curve : undefined };
  }

  #placePeople(time: number, passed: number): void {
    const people = this.#things.person;
    for (const person of people.values()) {
      person.company.length = 0;
      const { off } = person.walker;
      person.x -= off.x;
      person.y -= off.y;
    }
    for (const person of people.values()) {
      if (person.state?.does !== 'comes along') continue;
      const { kind, id } = person.state.with;
      const other = this.#things[kind].get(id);
      if (kind === 'person') other?.company.push(person);
      else if (other !== undefined) {
        person.inside = other;
        [person.x, person.y, person.angle, person.moves, person.isPlaced] = [other.x, other.y, other.angle, false, false];
      }
    }
    for (const kind of ['train', 'person'] as const) {
      for (const thing of this.#things[kind].values()) {
        if (thing.state?.does !== 'moves') continue;
        // From their line, not from the roof.
        thing.x -= thing.aside.x;
        thing.y -= thing.aside.y;
        // Whoever waited for a car is a little later.
        const now = time - thing.walker.late;
        walk(thing, thing.state.line, now, passed);
        if (kind === 'person') {
          this.#goUnderRoof(thing, thing.state.line, now, passed);
          this.#beginWalker(thing, thing.state.line, now);
        }
        // On both sides, and then behind. Under a roof the wall is there, so they stand in front.
        if (thing.company.length === 0) continue;
        const behind = 1 - Math.min(2, Math.hypot(thing.aside.x, thing.aside.y));
        thing.company.forEach((other, i) => {
          const [aside, back] = [[SIDE, 0], [-SIDE, 0], [0, SIDE], [SIDE, SIDE / 2], [-SIDE, SIDE / 2]][i % 5] as [number, number];
          const [c, s] = [Math.cos(thing.angle), Math.sin(thing.angle)];
          // When the family turns or somebody leaves it, they walk to their new place in it.
          const [bx, by] = [s * aside - c * back * behind, -c * aside - s * back * behind];
          const from = other.beside ?? { x: bx, y: by };
          const part = passed > CLOSE ? 1 : Math.min(1, (passed * MOVE_UP) / Math.max(1e-9, Math.hypot(bx - from.x, by - from.y)));
          other.beside = { x: mix(from.x, bx, part), y: mix(from.y, by, part) };
          Object.assign(other, { x: thing.x + other.beside.x, y: thing.y + other.beside.y, angle: thing.angle, moves: thing.moves, way: thing.way, aside: thing.aside, isPlaced: true });
        });
      }
    }
    for (const bus of this.#things.bus.values()) if (bus.drive === undefined && bus.state?.does === 'moves') walk(bus, bus.state.line, time, passed);
    this.#placeQueues(passed);
  }

  /** How somebody who walks can make room, and where they like to be. */
  #beginWalker(who: Thing, line: readonly number[], now: number): void {
    const { walker, company, piece } = who;
    const i = Math.min(piece, line.length - 3);
    const j = Math.max(0, i - 3);
    const [ax, ay, bx, by] = [line[j]!, line[j + 1]!, line[i]!, line[i + 1]!];
    const isUnder = who.roof !== undefined || who.aside.x !== 0 || who.aside.y !== 0;
    // Far away, all that counts is on which side of their line they walk, and that stays the same up to the next corner.
    if (who.wallOf === i && !isUnder && !who.wasUnder && who.row === undefined && !this.#isNear(who)) return;
    who.wasUnder = isUnder;
    const stands = ax === bx && ay === by;
    // At a red light, they look at the other end of the crossing.
    const [cx, cy] = [line[i + 3] ?? bx, line[i + 4] ?? by];
    if (!stands) walker.heading = Math.atan2(by - ay, bx - ax);
    else if (cx !== bx || cy !== by) walker.heading = Math.atan2(cy - by, cx - bx);
    const [c, s] = [Math.cos(walker.heading), Math.sin(walker.heading)];
    if (stands && !isUnder && i + 3 < line.length) {
      if (who.row === undefined) this.#takeRow(who, `${Math.round(ax * 10)},${Math.round(ay * 10)}`);
      who.angle = walker.heading;
    } else if (who.row !== undefined && (isUnder || line[j - 3] !== ax || line[j - 2] !== ay)) this.#leaveRow(who);
    else if (who.row !== undefined) this.#rows.get(who.row.key)?.delete(who.row.number);
    const right = RIGHT + chance(who.id) * MORE;
    const wide = company.length > 0 ? SIDE : 0;
    walker.aside = isUnder ? 0.4 : ASIDE_ROOM - wide;
    walker.goal = isUnder ? { x: 0, y: 0 } : (who.row?.goal ?? { x: s * Math.min(right, walker.aside), y: -c * Math.min(right, walker.aside) });
    // Not into a house at the beginning and the end of their way.
    const { x, y } = who;
    walker.before = isUnder ? 0.2 : who.row !== undefined ? FIRST + 0.1 : i === line.length - 3 ? Math.min(ROOM, Math.hypot(bx - x, by - y)) : ROOM;
    walker.behind = isUnder ? 0.2 : who.row !== undefined ? ROWS * BEHIND_ROW - FIRST : j === 0 ? Math.min(ROOM, Math.hypot(x - ax, y - ay)) : ROOM;
    if (who.row !== undefined) walker.aside = 1.4;
    if (who.wallOf !== i) {
      who.wallOf = i;
      walker.wall = j === 0 ? this.#wallAt(line[0]!, line[1]!) : i === line.length - 3 ? this.#wallAt(bx, by) : undefined;
    }
    walker.queue = who.row?.key;
    walker.walks = who.moves;
    walker.starts = who.moves || who.row === undefined ? Infinity : line[i + 2]! - now;
  }

  /** The front of the house at a door. */
  #wallAt(x: number, y: number): Walker['wall'] {
    let [found, nearest]: [Door | undefined, number] = [undefined, AT_DOOR];
    for (const door of this.#doors) {
      const far = Math.hypot(door.x - x, door.y - y);
      if (far < nearest) [found, nearest] = [door, far];
    }
    if (found === undefined) return undefined;
    const away = found.angle - Math.PI / 2;
    return { x: found.x - Math.cos(away) * BEFORE_WALL, y: found.y - Math.sin(away) * BEFORE_WALL, away };
  }

  /** The first free row at a zebra crossing. Whoever comes with others takes whole rows. */
  #takeRow(who: Thing, key: string): void {
    const isFamily = who.company.length > 0;
    let taken = this.#rows.get(key);
    if (taken === undefined) this.#rows.set(key, (taken = new Set()));
    const width = COLUMNS.length;
    let number = 0;
    while (taken.has(number) || (isFamily && (number % width !== 1 || taken.has(number - 1) || taken.has(number + 1)))) number += 1;
    taken.add(number);
    const row = Math.floor(number / width);
    // Their half of the crossing first, and then the other one. When that is full too, they stand in the gaps between the others.
    const side = Math.floor(row / ROWS) % 2 === 0 ? 1 : -1;
    const gap = row < 2 * ROWS ? 0 : 0.25;
    const [left, ahead] = [-side * (COLUMNS[number % width]! - gap), FIRST - (row % ROWS) * BEHIND_ROW - gap];
    const [c, s] = [Math.cos(who.walker.heading), Math.sin(who.walker.heading)];
    who.row = { key, number, goal: { x: c * ahead - s * left, y: s * ahead + c * left } };
  }

  #leaveRow(who: Thing): void {
    if (who.row !== undefined) this.#rows.get(who.row.key)?.delete(who.row.number);
    who.row = undefined;
  }

  /** People step aside for each other and for vehicles. `isFar`: too much time has passed for that, so everybody is where they like to be. */
  #keepApart(passed: number, isFar: boolean): void {
    const [who, before]: [Thing[], Point[]] = [[], []];
    for (const person of this.#things.person.values()) {
      if (!isThere(person) || person.inside !== undefined || person.state.does === 'comes along' || !person.isPlaced) continue;
      const { walker, comesFrom, getsOff, company, state } = person;
      const add = (one: Thing): void => {
        who.push(one);
        before.push(one.walker.off);
      };
      if (isFar || !this.#isNear(person)) {
        // Nobody sees them make room, so they are where they like to be.
        if (state.does !== 'waits') rest(walker, walker.goal);
        else for (const one of company.length === 0 ? [person] : [person, ...company]) rest(one.walker, MIDDLE);
      } else if (state.does === 'waits') {
        // Before a door there is the wall, and at a stop, a bus can need the room. Whoever comes along stands in the rows, too.
        const room = 'facility' in state.at ? 0.35 : 0.6;
        for (const one of [person, ...company]) {
          Object.assign(one.walker, { place: { x: one.x, y: one.y }, goal: { x: 0, y: 0 }, heading: one.angle, walks: false, starts: Infinity, queue: 'a stop', family: ALONE, aside: room, before: room, behind: room });
          add(one);
        }
      } else {
        walker.place = { x: person.x, y: person.y };
        walker.family = company.length === 0 ? ALONE : [ALONE[0]!, ...company.map((other) => ({ x: other.x - person.x, y: other.y - person.y }))];
        if (comesFrom !== undefined) {
          const off = { x: comesFrom.x - person.x, y: comesFrom.y - person.y };
          walker.off = Math.hypot(off.x, off.y) < NO_JUMP ? off : walker.goal;
        } else if (getsOff !== undefined) {
          // Not all at the same point, but next to each other along the bus, and not in it.
          const angle = Math.atan2(person.y - getsOff.y, person.x - getsOff.x);
          const [along, away] = [(chance(person.id) - 0.5) * 2, chance(person.id + 70_000)];
          walker.off = { x: Math.cos(angle) * away - Math.sin(angle) * along, y: Math.sin(angle) * away + Math.cos(angle) * along };
        } else if (person.isFresh) walker.off = outOfWall(walker, walker.goal);
        add(person);
      }
      [person.comesFrom, person.getsOff, person.isFresh] = [undefined, undefined, false];
    }
    const people = (this.#people = new Grid<Body>(4));
    if (!isFar) {
      const vehicles = new Grid<Vehicle>(8);
      for (const kind of ['car', 'bus'] as const) for (const thing of this.#things[kind].values()) {
        if (thing.isPlaced && thing.hidden === undefined && isThere(thing) && this.#isNear(thing)) {
          const [long, wide] = SIZE[kind];
          // They make room for one that no longer waits before it reaches them.
          const more = thing.waited > thing.patience ? 2 : 0;
          const box = { x: thing.x + (Math.cos(thing.angle) * more) / 2, y: thing.y + (Math.sin(thing.angle) * more) / 2, angle: thing.angle, long: long + more, wide, moves: thing.moves || thing.isOver };
          vehicles.add(box, box);
        }
      }
      const walkers = who.map(({ walker }) => walker);
      const lateBefore = walkers.map(({ late }) => late);
      keepApart(walkers, vehicles, passed);
      walkers.forEach(({ place, off, walks, starts, heading, family, late }, i) => {
        const [person, last] = [who[i]!, before[i]!];
        const step = Math.hypot(off.x - last.x, off.y - last.y);
        // A few steps to the side are steps, too.
        if (!person.moves && step > passed * 0.0003) [person.moves, person.way] = [true, person.way + step];
        const speed = walks || starts < Infinity ? WALKS : 0;
        for (const beside of family) {
          const body = { x: place.x + off.x + beside.x, y: place.y + off.y + beside.y, dx: Math.cos(heading) * speed, dy: Math.sin(heading) * speed, waits: walks ? 0 : starts, yields: late > lateBefore[i]! };
          people.add(body, body);
        }
      });
    }
    const change = 1 - Math.exp(-passed / PACE);
    for (const person of this.#things.person.values()) {
      if (person.inside === undefined && person.state?.does !== 'comes along') {
        const { off } = person.walker;
        person.x += off.x;
        person.y += off.y;
        for (const other of person.company) {
          if (person.state?.does === 'moves') [other.walker.off, other.moves] = [off, person.moves];
          [other.x, other.y] = [other.x + other.walker.off.x, other.y + other.walker.off.y];
        }
      }
      person.pace += (Number(person.moves) - person.pace) * change;
    }
  }

  /** Whoever stands on the pavement for longer than any red light waits for the rain to stop, so they go to the next door. In time, they come back to their line. */
  #goUnderRoof(who: Thing, line: readonly number[], time: number, passed: number): void {
    const [x, y, from, to] = [line[who.piece - 3]!, line[who.piece - 2]!, line[who.piece - 1]!, line[who.piece + 2]!];
    const stands = line[who.piece] === x && line[who.piece + 1] === y && to - from > LONG_WAIT;
    if (stands && who.roof === undefined) {
      const far = ({ x: a, y: b }: Point): number => Math.hypot(a - x, b - y);
      const door = this.#doors.reduce<Door>((a, b) => (far(b) < far(a) ? b : a), { x: Infinity, y: 0, angle: 0 });
      // Under a stop, there is no door.
      // Not all in the same place, but next to each other along the wall.
      const beside = (chance(who.id + 90_000) - 0.5) * 2.4;
      who.roof = far(door) > ROOF ? { x: 0, y: 0, angle: who.angle } : { x: door.x - x + Math.cos(door.angle) * beside, y: door.y - y + Math.sin(door.angle) * beside, angle: door.angle - Math.PI / 2 };
    } else if (!stands) who.roof = undefined;
    const { aside } = who;
    if (who.roof === undefined && aside.x === 0 && aside.y === 0) return;
    const out = Math.hypot(aside.x, aside.y);
    const goal = who.roof !== undefined && to - time > out / HURRIES ? who.roof : { x: 0, y: 0 };
    const [dx, dy] = [goal.x - aside.x, goal.y - aside.y];
    const left = Math.hypot(dx, dy);
    const step = Math.min(left, passed * HURRIES);
    if (left > 0) who.aside = step === left ? goal : { x: aside.x + (dx * step) / left, y: aside.y + (dy * step) / left };
    who.x += who.aside.x;
    who.y += who.aside.y;
    who.way += step;
    if (!stands) return;
    who.moves = step > 0;
    // At the door, they turn their back to the wall.
    const angle = step > 0 ? Math.atan2(dy, dx) : who.roof!.angle;
    who.angle = turned(who.angle, angle, 1 - Math.exp((-2 * passed) / EASE));
  }

  #placeQueues(passed: number): void {
    for (const [key, queue] of this.#queues) {
      if (queue.length === 0) {
        this.#queues.delete(key);
        continue;
      }
      const { x, y, at } = queue[0]!.state as State & { does: 'waits' };
      const angle = this.#directions.get(key) ?? this.#roads.directionAt({ x, y });
      this.#directions.set(key, angle);
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      let place = 0;
      for (const person of queue) {
        for (const who of [person, ...person.company]) {
          const [row, column] = [place % 3, Math.floor(place / 3)];
          place += 1;
          const far = Math.ceil(column / 2);
          // When there is no room left, they stand in the gaps between the others.
          const gap = far <= QUEUE ? 0 : 0.5;
          // From the middle of the pavement away from the street, because a bus in its bay reaches over the kerb. The first ones stand next to the door, or to the street.
          const aside = (('facility' in at ? 2 - row : row) + gap) * ROW;
          const along = (column % 2 === 1 ? 1 : -1) * ((far % (QUEUE + 1)) + gap) * NEXT;
          moveUp(who, x + c * along + s * aside, y + s * along - c * aside, angle - Math.PI / 2 + ('facility' in at ? Math.PI : Math.PI / 2 + chance(who.id) * 2), passed);
        }
      }
    }
  }
}

/** Has it waited for people, so that it must first come to the end of its road before it drives over the next one? */
function isStillOnItsWay({ kind, drive, front, states }: Thing): boolean {
  if ((kind !== 'car' && kind !== 'bus') || drive === undefined || front === undefined || states[1]!.does !== 'moves') return false;
  return drive.end - front > MOST_BEHIND;
}

/** How far the simulation has sent it on the roads after this one, in metres. */
function farAhead({ states }: Thing, time: number): number {
  let far = 0;
  for (const state of states.slice(1)) {
    if (state.from > time || state.does !== 'moves') break;
    const { line } = state;
    for (let i = 3; i < line.length && line[i - 1]! < time; i += 3) far += Math.hypot(line[i]! - line[i - 3]!, line[i + 1]! - line[i - 2]!) * Math.min(1, (time - line[i - 1]!) / Math.max(1, line[i + 2]! - line[i - 1]!));
  }
  return far;
}

/** Stands where they like to be, without making room. */
function rest(walker: Walker, goal: Point): void {
  [walker.off, walker.goal, walker.pushed, walker.late] = [goal, goal, MIDDLE, 0];
}

/** Has it begun? */
const isThere = ({ state }: Thing): boolean => state !== undefined && state.does !== 'ends';

/** Follows a line at the times in it. A train brakes and starts a little softer than the line says. */
function walk(thing: Thing, line: readonly number[], time: number, passed: number): void {
  while (thing.piece < line.length - 3 && line[thing.piece + 2]! <= time) thing.piece += 3;
  // A line can be a single point.
  const i = Math.min(thing.piece, line.length - 3);
  const j = Math.max(0, i - 3);
  const [ax, ay, from, bx, by, to] = [line[j]!, line[j + 1]!, line[j + 2]!, line[i]!, line[i + 1]!, line[i + 2]!];
  const part = to === from ? 1 : Math.max(0, Math.min(1, (time - from) / (to - from)));
  let [x, y] = [mix(ax, bx, part), mix(ay, by, part)];
  const isPerson = thing.kind === 'person';
  if (!isPerson && thing.isPlaced) {
    const ease = 1 - Math.exp(-passed / EASE);
    [x, y] = [mix(thing.x, x, ease), mix(thing.y, y, ease)];
  }
  thing.moves = part < 1 && (ax !== bx || ay !== by);
  if (ax !== bx || ay !== by) {
    const angle = Math.atan2(by - ay, bx - ax);
    thing.angle = isPerson && thing.isPlaced && Math.abs(angle - thing.angle) > 0.001 ? turned(thing.angle, angle, 1 - Math.exp((-2 * passed) / EASE)) : angle;
  }
  if (thing.isPlaced) thing.way += Math.hypot(x - thing.x, y - thing.y);
  [thing.x, thing.y, thing.isPlaced] = [x, y, true];
}

/** Goes to a place in a queue. */
function moveUp(who: Thing, x: number, y: number, angle: number, passed: number): void {
  const far = who.isPlaced ? Math.hypot(x - who.x, y - who.y) : 0;
  const step = Math.min(far, passed * MOVE_UP);
  who.moves = far > 0.01 && step < far;
  const part = far === 0 || step === far ? 1 : step / far;
  if (who.moves) who.angle = turned(who.angle, Math.atan2(y - who.y, x - who.x), Math.min(1, passed / 200));
  else who.angle = who.isPlaced ? turned(who.angle, angle, 1 - Math.exp(-passed / EASE)) : angle;
  who.way += step;
  [who.x, who.y, who.isPlaced] = [mix(who.x, x, part), mix(who.y, y, part), true];
}

/** How far to the right of the middle of the street something is, `far` metres along it. */
function asideOf({ kind, lane = 0, squeeze }: Pick<Thing, 'kind' | 'lane' | 'squeeze'>, { road, begin, end, stops, over }: Drive, far: number): number {
  const own = ASIDE + lane * LANE - squeeze;
  const beside = kind === 'bus' ? road.half - BAY : road.half + PAVEMENT_WIDTH + 1;
  // A bus goes straight from the crossing into its bay.
  if (stops && kind === 'bus') return beside;
  const shift = kind === 'bus' ? SHIFT : Math.min(CAR_SHIFT, Math.max(4, end - begin - LENGTH.car));
  const [start, stop] = [over === undefined ? smooth((far - begin) / shift) : 1, stops ? smooth((end - far) / shift) : 1];
  return mix(beside, own, Math.min(start, stop));
}

/** The place of a point of a car, `far` metres along its road. Over a crossing, it goes in a curve from one lane into the other. */
function poseOf(thing: Thing, drive: Drive, far: number): Point & { readonly angle: number } {
  const { road, curve } = drive;
  const into = Math.max(1, road.mouth);
  if (curve === undefined || far >= into) return besideRoad(road, far, asideOf(thing, drive, far));
  const { begin, from: over } = curve;
  const [dx, dy] = [Math.cos(over.angle), Math.sin(over.angle)];
  if (far <= begin && thing.left !== undefined) {
    const { drive: last, lane } = thing.left;
    const at = last.end + far - begin;
    return besideRoad(last.road, at, asideOf({ kind: thing.kind, lane, squeeze: 0 }, last, at));
  }
  if (far <= begin) return { x: over.x + dx * (far - begin), y: over.y + dy * (far - begin), angle: over.angle };
  const to = besideRoad(road, into, asideOf(thing, drive, into));
  const [ex, ey] = [Math.cos(to.angle), Math.sin(to.angle)];
  const [t, pull] = [(far - begin) / (into - begin), 0.4 * Math.hypot(to.x - over.x, to.y - over.y)];
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: a * over.x + b * (over.x + dx * pull) + c * (to.x - ex * pull) + d * to.x,
    y: a * over.y + b * (over.y + dy * pull) + c * (to.y - ey * pull) + d * to.y,
    angle: turned(over.angle, to.angle, t),
  };
}

/**
 * Where on the way the front wheels are when the front is `far` metres along the road: the middle of the car or bus is halfway between its two ends. The curve
 * over a crossing is longer than the metres that count for it on the road, so something drives faster there. In this way, a long bus does it slowly.
 */
function wheelsAt(thing: Thing, { road, curve }: Drive, ahead: number): (far: number) => number {
  const [length, into] = [LENGTH[thing.kind], Math.max(1, road.mouth)];
  if (curve === undefined || curve.begin >= into) return (far) => far - length / 2 + ahead;
  const { begin, from } = curve;
  const to = besideRoad(road, into, ASIDE + (thing.lane ?? 0) * LANE);
  // A turn to the side is about a ninth longer than the straight line.
  const long = Math.hypot(to.x - from.x, to.y - from.y) * (1 + (1 - Math.cos(to.angle - from.angle)) / 9);
  const wide = into - begin;
  /** In real metres from the beginning of the curve, and back. */
  const real = (far: number): number => (far <= begin ? far - begin : far >= into ? long + far - into : ((far - begin) / wide) * long);
  const counted = (way: number): number => (way <= 0 ? begin + way : way >= long ? into + way - long : begin + (way / long) * wide);
  return (far) => counted((real(far) + real(far - length)) / 2 + ahead);
}

/**
 * Moves a car or a bus until its front is `far` metres along the road. The front wheels follow the way, and the rear wheels only roll after them, as in
 * Version 1. So a long bus turns with its rear wheels further inside, and its rear end swings out. Those of a bus steer, too. `from` is where its front was, on the same road.
 */
function put(thing: Thing, drive: Drive, from: number | undefined, far: number, passed: number): void {
  const kind = thing.kind === 'bus' ? 'bus' : 'car';
  const [back, ahead] = AXLES[kind];
  const base = ahead - back;
  const [at, wasPlaced] = [wheelsAt(thing, drive, ahead), thing.isPlaced];
  let { angle } = thing;
  let front: Point;
  if (!wasPlaced || from === undefined) {
    // Nobody saw how it came here, so its rear wheels are on the way too.
    front = poseOf(thing, drive, at(far));
    const rear = poseOf(thing, drive, at(far) - base);
    [angle, thing.steer] = [Math.atan2(front.y - rear.y, front.x - rear.x), 0];
  } else {
    let [x, y] = [thing.x + Math.cos(angle) * back, thing.y + Math.sin(angle) * back];
    front = { x: thing.x + Math.cos(angle) * ahead, y: thing.y + Math.sin(angle) * ahead };
    const pieces = Math.max(1, Math.ceil((far - from) / PIECE));
    for (let i = 1; i <= pieces; i++) {
      const [now, piece] = [mix(from, far, i / pieces), (far - from) / pieces];
      const wheels = at(now);
      const next = poseOf(thing, drive, wheels);
      const [dx, dy] = [next.x - front.x, next.y - front.y];
      if (kind === 'bus' && drive.stops && piece > 0 && wheels > drive.road.mouth) {
        // It stands straight in its bay, also soon after a turn. So its rear wheels come over to the way, a little on each metre up to the stop.
        const left = drive.end + LENGTH.bus / 2 - thing.bay * (LENGTH.bus + LEAST_GAP) - now;
        const [way, part] = [poseOf(thing, drive, wheels - base), piece / (Math.max(0, left) + piece)];
        [x, y] = [mix(x, way.x, part), mix(y, way.y, part)];
      }
      if (kind === 'bus') {
        // The rear wheels roll to where they look, until they are as far behind the front wheels as before.
        const looks = angle - REAR_STEER * Math.max(-MOST_STEER, Math.min(MOST_STEER, thing.steer));
        const [c, s, px, py] = [Math.cos(looks), Math.sin(looks), next.x - x, next.y - y];
        const along = px * c + py * s;
        const rolls = along - Math.sqrt(Math.max(0, along * along - px * px - py * py + base * base));
        [x, y] = [x + c * rolls, y + s * rolls];
      }
      angle = Math.atan2(next.y - y, next.x - x);
      if (Math.hypot(dx, dy) > 0.01) thing.steer = turned(0, Math.atan2(dy, dx) - angle, 1);
      [x, y, front] = [next.x - Math.cos(angle) * base, next.y - Math.sin(angle) * base, next];
    }
  }
  const [x, y] = [front.x - Math.cos(angle) * ahead, front.y - Math.sin(angle) * ahead];
  const step = wasPlaced ? Math.hypot(x - thing.x, y - thing.y) : 0;
  thing.way += step;
  thing.moves = step > passed * 0.0003;
  [thing.x, thing.y, thing.angle, thing.isPlaced, thing.hidden] = [x, y, angle, true, undefined];
}

function hide(thing: Thing, why: Hidden, { x, y }: Point): void {
  [thing.x, thing.y, thing.isPlaced, thing.hidden, thing.moves, thing.front] = [x, y, false, why, false, undefined];
}

/** What `placeCars` needs to know besides the cars of the road. */
interface Moment {
  readonly time: number;
  /** Since the last picture. */
  readonly passed: number;
  /** After a complete answer or a long time, everything is put to its place at once. */
  readonly isNew: boolean;
  /** The cars and buses on and just behind each crossing, by the place of the crossing. */
  readonly crossings: ReadonlyMap<string, readonly Thing[]>;
  readonly roads: ReadonlyMap<Road, { readonly gone: Thing[] }>;
  /** Everybody on foot, for whom cars and buses wait. Missing when too much time has passed for that. */
  readonly people: Grid<Body> | undefined;
}

/**
 * Places all cars and buses of one road. Each one is where the simulation says, or behind the one before it in its lane. If the lane has no room for it,
 * it is held back.
 */
function placeCars(road: Road, cars: readonly Thing[], gone: Thing[], { time, passed, isNew, crossings, roads, people }: Moment): void {
  const wanted = new Map<Thing, number>();
  for (const car of cars) wanted.set(car, farAt(car.drive!, time));
  /** When it passes the next crossing, if that is known. */
  const passesAt = ({ states }: Thing): number => states[1]?.from ?? Infinity;
  const inOrder = cars.length === 1 ? cars : [...cars].sort((a, b) => wanted.get(b)! - wanted.get(a)! || passesAt(a) - passesAt(b) || a.drive!.arrives - b.drive!.arrives || a.id - b.id);
  /** In each lane, how far the next one may drive. */
  const free: number[] = road.lanes === 1 ? [Infinity] : [Infinity, Infinity];
  /** Those that want to come into a lane from a building or a bay. */
  const entering: { readonly lane: number; readonly begin: number; readonly limit: number }[] = [];
  /** Those that are in the picture, and where they go. */
  const seen: { readonly car: Thing; readonly goal: number }[] = [];

  /** Does a bus in its bay stand beside this piece of the road? Then a car cannot get from its lane to a building there. */
  const isBay = (from: number, to: number): boolean => cars.some(({ kind, drive, front }) => kind === 'bus' && drive!.stops && front !== undefined && front > from && front - LENGTH.bus < to);

  for (const car of inOrder) {
    const drive = car.drive!;
    const { end, leaves, arrives, stops, over } = drive;
    const [isBus, length, want] = [car.kind === 'bus', LENGTH[car.kind], wanted.get(car)!];
    if (stops && isBus) {
      // Its middle is where the simulation says. A second bus stands behind the first one.
      while (cars.some((other) => other !== car && other.kind === 'bus' && other.bay === car.bay && other.drive!.end === end && (other.bay < car.bay || (other.isPlaced && !car.isPlaced) || (other.isPlaced === car.isPlaced && other.id < car.id)))) car.bay += 1;
      const isBefore = !isNew && car.front !== undefined && car.front <= drive.begin + 0.1;
      // Where a second one would stand on the zebra crossing, it waits before the crossing until the first one is gone.
      const isHeld = isBefore && car.bay > 0 && end + length / 2 - car.bay * (length + LEAST_GAP) - length < road.mouth;
      if (isHeld && !cars.some((other) => other !== car && other.kind === 'bus' && other.drive!.end === end && other.bay < car.bay)) car.bay -= 1;
      const place = isHeld && car.bay > 0 ? drive.begin : end + length / 2 - car.bay * (length + LEAST_GAP);
      seen.push({ car, goal: time >= arrives ? place : Math.min(want, place) });
      continue;
    }
    // Whoever waited for people before the pavement still drives in.
    const isInside = people === undefined || car.front === undefined || car.front > end - 0.3;
    if ((over === undefined && time < leaves) || (stops && time >= arrives && isInside)) {
      // A parked car stays where it is.
      if (car.hidden === 'at a building' && car.parked?.drive === drive && car.parked.at === want) continue;
      car.parked = { drive, at: want };
      hide(car, 'at a building', besideRoad(road, want, road.half + PAVEMENT_WIDTH));
      continue;
    }
    car.lane ??= isBus || stops ? road.lanes - 1 : free.indexOf(Math.max(...free));
    const { lane } = car;
    const begin = Math.max(drive.begin, isBus ? (car.front ?? 0) : 0);
    let limit = free[lane]!;
    // Whoever is already beside or past it need not let it in.
    for (const other of entering) if (other.lane === lane && !(car.front !== undefined && car.front > other.limit + GAP - LEAST_GAP)) limit = Math.min(limit, other.limit);
    if (stops && (car.passes || limit < want - LENGTH.car - GAP || (want > end - SHIFT && isBay(end - SHIFT - LENGTH.car, end)))) {
      car.passes = true;
      hide(car, 'past a line', besideRoad(road, want, road.half));
      continue;
    }
    const target = Math.min(want, limit);
    free[lane] = target - length - GAP;
    if (isNew) [car.isIn, car.front] = [true, target];
    if (!car.isIn) {
      // It waits beside the road until there is room for it, also in the lanes that it has to cross.
      // A car needs so much more room that it does not stand on the pavement.
      const more = isBus || people === undefined ? 0 : OUT;
      const isInTheWay = (other: Thing): boolean => other !== car && other.isIn && (other.lane! >= lane || other.drive!.over === undefined) && other.front !== undefined && other.front > begin - length - LEAST_GAP && other.front - LENGTH[other.kind] < begin + LEAST_GAP + more;
      const isFull = limit < begin - 0.01;
      const isStillThere = ({ front, drive, left, kind }: Thing): boolean => {
        const ahead = front === undefined ? Infinity : left!.drive.end + front - drive!.begin - LENGTH[kind] / 2 - begin + length / 2;
        const touches = (length + LENGTH[kind]) / 2 + LEAST_GAP;
        return ahead > -touches && ahead < touches + more;
      };
      const hasNoRoom = !isBus && limit < Math.min(end, begin + OUT) - 0.01;
      const isBlocked = people !== undefined && !isBus && !isClear(people, car, begin, Math.min(end, begin + OUT));
      const comes = !isFull && isBlocked;
      car.waited = comes ? car.waited + passed : isFull ? car.waited : Math.min(car.waited, WAITS);
      if (isFull || hasNoRoom || (isBlocked && car.waited < NO_GAP) || cars.some(isInTheWay) || gone.some(isStillThere) || (!isBus && isBay(begin - length, begin + SHIFT))) {
        if (!isFull) for (let other = lane; other < road.lanes; other++) entering.push({ lane: other, begin, limit: begin - length - GAP });
        if (isBus) put(car, drive, isNew ? undefined : car.front, (car.front ??= begin), passed);
        else hide(car, isFull ? 'behind a full street' : 'at a building', besideRoad(road, begin, road.half + PAVEMENT_WIDTH));
        continue;
      }
      [car.waited, car.isHeldUp] = [0, car.waited > 0];
      [car.isIn, car.front] = [true, isBus ? (car.front ?? begin) : begin];
    }
    if (limit < road.mouth + length && want > road.mouth) {
      hide(car, 'behind a full street', besideRoad(road, 0, ASIDE));
      continue;
    }
    // On the crossing, there is always room.
    seen.push({ car, goal: want <= road.mouth ? want : target });
  }

  /** In each lane, where the last car in the picture ends. */
  const rear = free.map((_, lane) => rearOf(gone, road, lane));
  const bays = cars.flatMap(({ kind, drive, isIn, front }) => (kind === 'bus' && front !== undefined && (drive!.stops || !isIn) ? [front] : []));
  // Whoever comes into the picture now looks for room behind the others.
  seen.sort((a, b) => Number(a.car.front === undefined) - Number(b.car.front === undefined) || (b.car.front ?? b.goal) - (a.car.front ?? a.goal));
  for (const { car, goal } of seen) {
    const drive = car.drive!;
    const { begin, end, speed, over, stops } = drive;
    const [before, length, lane] = [isNew ? undefined : car.front, LENGTH[car.kind], car.lane ?? road.lanes - 1];
    // Whoever comes from a building drives over the lanes on its right.
    const comes = (front = goal): boolean => over === undefined && front < begin + SHIFT + length;
    const isInBay = stops && car.kind === 'bus' && goal > road.mouth;
    if (before === undefined && !isInBay && !isNew && (goal > road.mouth ? rear[lane]! - LEAST_GAP < road.mouth + length : car.hidden === 'behind a full street' && people !== undefined)) {
      hide(car, 'behind a full street', besideRoad(road, 0, ASIDE));
      continue;
    }
    car.front = before === undefined ? goal : chase(before, goal, speed, passed);
    if (over !== undefined && before !== undefined && before < road.mouth + length && people !== undefined) {
      // The metres that count on a crossing are longer than real ones, so whoever is in a hurry there does not get too fast.
      const to = besideRoad(road, Math.max(1, road.mouth), ASIDE + lane * LANE);
      car.front = Math.min(car.front, before + HURRY * passed * Math.min(1, (Math.max(1, road.mouth) - begin) / Math.hypot(to.x - over.x, to.y - over.y)));
    }
    if (!isInBay) {
      car.front = Math.max(before ?? -Infinity, Math.min(car.front, Math.min(...rear.slice(lane, comes(before) ? road.lanes : lane + 1)) - LEAST_GAP));
      // Beside a bus in its bay, there is less room.
      const near = bays.reduce((most, bay) => Math.max(most, Math.min(smooth((car.front! - bay + LENGTH.bus + 10) / 8), smooth((bay + length + 10 - car.front!) / 8))), 0);
      const change = (near * (lane === road.lanes - 1 ? 1.5 : 0.8) - car.squeeze) * (1 - Math.exp(-passed / EASE));
      // It comes back to the middle of its lane only while it drives.
      car.squeeze += Math.max(change, ((before ?? car.front) - car.front) / 3);
    }
    if (over !== undefined && before !== undefined && before <= begin && car.left !== undefined) {
      const { left } = car;
      const last = roads.get(left.drive.road)!.gone;
      car.front = Math.max(before, Math.min(car.front, begin - left.drive.end + rearOf(last.slice(0, last.indexOf(car)), left.drive.road, left.lane) - LEAST_GAP));
      // It lets those go first that are on the crossing already, if their ways cross.
      const isInTheWay = (other: Thing): boolean => other !== car && other.front! > other.drive!.begin && other.front! < other.drive!.road.mouth + LENGTH[other.kind] && !(other.drive!.stops && time >= other.drive!.arrives) && !(other.left?.drive.road === left.drive.road && other.left.lane === left.lane) && doCross(car, other);
      if (car.front > begin && crossings.get(crossingOf(drive))?.some(isInTheWay)) car.front = begin;
    }
    let [isHeld, slowly] = [false, SLOWLY];
    if (people !== undefined && before !== undefined && car.isPlaced) {
      // On a pavement or a zebra crossing, it does not stay for long.
      const isOver = (stops && before > end - IN + 0.1) || (over === undefined && before < begin + OUT) || (before < begin && comesOut(car)) || (begin < road.mouth && before > begin + 0.1 && before < road.mouth + length);
      const isAtGate = begin < road.mouth && Math.abs(before - begin) < 1.5;
      car.patience = isOver ? ON_THE_WAY : isAtGate ? RED : stops && Math.abs(before - end + IN) < 1.5 ? NO_GAP : WAITS;
      const isTired = car.waited > car.patience || (!isOver && !isAtGate && wanted.get(car)! + (passesAt(car) <= time ? farAhead(car, time) : 0) - before > FAR_BEHIND);
      if (isOver && car.kind === 'car') slowly = 2 * SLOWLY;
      const most = before + Math.max(isTired ? slowly : 0, roomBefore(people, car, isOver ? 0.8 : BRAKES) / 300) * passed;
      isHeld = car.front > most;
      if (isHeld) car.front = Math.max(before, most);
      // It waits before a crossing until it can come over all of it, because people have green on all sides at once, and also before the pavement at its building.
      const gates = [...(begin < road.mouth ? [[begin, road.mouth + length]] : []), ...(stops && car.kind === 'car' ? [[end - IN, end]] : [])] as [number, number][];
      for (const [gate, to] of gates) {
        if (before > gate + 0.01 || car.front <= gate) continue;
        if (isTired || isClear(people, car, before, to)) {
          car.waited = 0;
          continue;
        }
        [car.front, isHeld] = [Math.max(before, gate), true];
      }
    }
    const { x, y, angle, way, steer } = car;
    put(car, drive, before, car.front, passed);
    // In the curve, it also waits for a car that it would touch.
    const wouldTouch = (other: Thing): boolean => other !== car && other.isPlaced && other.drive!.leaves <= drive.leaves && touch(car, other);
    if (over !== undefined && before !== undefined && car.front < road.mouth + length && wanted.get(car)! - before < 2 * LAG && crossings.get(crossingOf(drive))?.some(wouldTouch)) Object.assign(car, { x, y, angle, way, steer, front: before, moves: false });
    if (people !== undefined && before !== undefined && car.front > before && wouldHit(people, car, { x, y, angle })) {
      // It stays where it is, or drives slowly while they make room.
      const front = Math.min(car.front, before + (car.waited > car.patience ? slowly * passed : 0));
      Object.assign(car, { x, y, angle, way, steer, front, moves: false });
      if (front > before) put(car, drive, before, front, passed);
      isHeld = true;
    }
    car.isOver = isHeld && car.patience === ON_THE_WAY;
    if (people !== undefined) car.waited = isHeld ? car.waited + passed : Math.max(0, car.waited - 4 * passed);
    if (isHeld || wanted.get(car)! - car.front < length) car.isHeldUp = isHeld;
    if (isInBay) continue;
    for (let other = lane; other < (comes(car.front) ? road.lanes : lane + 1); other++) rear[other] = Math.min(rear[other]!, car.front - length);
  }
}

/** The boxes that a car takes one after the other on these metres of its road. */
function boxesOf(car: Thing, from: number, to: number): Vehicle[] {
  const [long, wide] = SIZE[car.kind];
  const count = Math.max(1, Math.ceil((to - from) / 2));
  const [back, ahead] = AXLES[car.kind === 'bus' ? 'bus' : 'car'];
  const at = wheelsAt(car, car.drive!, ahead);
  return Array.from({ length: count + 1 }, (_, i) => {
    const wheels = at(mix(from, to, i / count));
    const [front, rear] = [poseOf(car, car.drive!, wheels), poseOf(car, car.drive!, wheels - ahead + back)];
    const angle = Math.atan2(front.y - rear.y, front.x - rear.x);
    return { x: front.x - Math.cos(angle) * ahead, y: front.y - Math.sin(angle) * ahead, angle, long, wide, moves: true };
  });
}

/** So many ms lie between two looks at where people will be. In this time, they walk less than the width of a car. */
const LOOKS = 600;

/** Is it still on the pavement in front of a building, although the simulation has it on the next road already? */
const comesOut = ({ left, front, drive }: Thing): boolean => left !== undefined && left.drive.over === undefined && left.drive.end + front! - drive!.begin < left.drive.begin + OUT;

/** Will nobody be in the way of a car on these metres of its road, if they walk on? */
const isClear = (people: Grid<Body>, car: Thing, from: number, to: number): boolean => {
  const boxes = boxesOf(car, from, to);
  return boxes.every((box, i) => {
    // It comes there at the earliest when it is in a hurry, and at the latest when it goes slowly.
    const far = ((to - from) * i) / (boxes.length - 1);
    const [first, later] = [i === 0 ? 0 : 200 + far / HURRY, 900 + far / OVER_PAVEMENT];
    for (const { x, y, dx, dy, waits } of people.near(box, 4 + later * WALKS)) {
      for (let at = first; at < later + LOOKS; at += LOOKS) {
        const walked = Math.max(0, at - waits);
        if (isIn(box, { x: x + dx * walked, y: y + dy * walked }, 0.45)) return false;
      }
    }
    return true;
  });
};

/** How far a vehicle can drive until it is at somebody, in metres. */
function roomBefore(people: Grid<Body>, car: Thing, brakes: number): number {
  if (people.isEmpty) return Infinity;
  const [long, wide] = SIZE[car.kind];
  let room = Infinity;
  const front = { x: car.x + (Math.cos(car.angle) * long) / 2, y: car.y + (Math.sin(car.angle) * long) / 2, angle: car.angle + car.steer / 2, long, wide, moves: true };
  for (const body of people.near(front, brakes + STOPS)) {
    const { along, left } = seenFrom(front, body);
    // Once it is on the pavement or the crossing, it drives on past those who wait for it.
    if (body.yields && brakes < BRAKES) continue;
    if (along > 0 && along < brakes + STOPS && Math.abs(left) < wide / 2 + 0.4) {
      // Whoever stands makes room only for a vehicle that comes quite near.
      room = Math.min(room, Math.max(0, along - (body.dx === 0 && body.dy === 0 ? 0.4 : STOPS)));
    }
  }
  return room;
}

/** Has a vehicle come nearer to somebody who is at it? */
function wouldHit(people: Grid<Body>, car: Thing, last: Point & { readonly angle: number }): boolean {
  if (people.isEmpty) return false;
  const [long, wide] = SIZE[car.kind];
  const now = { x: car.x, y: car.y, angle: car.angle, long, wide, moves: true };
  for (const body of people.near(car, long / 2 + 2)) {
    const out = outOf(now, body);
    if (out < 0.36 && out < outOf({ ...last, long, wide, moves: true }, body) - 0.005) return true;
  }
  return false;
}

/** Where the last of those that left a lane of a road over the crossing ends, while it is still on that road. */
function rearOf(gone: Thing[], road: Road, lane: number): number {
  return gone.reduce((least, { kind, front, drive, left }) => (front !== undefined && left?.drive.road === road && left.lane === lane && front - drive!.begin < LENGTH[kind] ? Math.min(least, left.drive.end + front - drive!.begin - LENGTH[kind]) : least), Infinity);
}

/** Do the ways of two cars over a crossing meet? */
function doCross(a: Thing, b: Thing): boolean {
  const [one, two] = [a, b].map((car) => {
    const { begin, road } = car.drive!;
    return Array.from({ length: 9 }, (_, i) => poseOf(car, car.drive!, mix(begin, road.mouth + LENGTH.car, i / 8)));
  });
  return one!.some((p) => two!.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 2.5));
}

const crossingOf = ({ road: { points } }: Drive): string => `${points[0]!.x},${points[0]!.y}`;

/** Are two cars so near that they touch? */
export function touch(a: Pick<Mover, 'kind' | 'x' | 'y' | 'angle'>, b: Pick<Mover, 'kind' | 'x' | 'y' | 'angle'>): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  if (Math.hypot(dx, dy) > (LENGTH[a.kind] + LENGTH[b.kind]) / 2 + 2) return false;
  const turn = b.angle - a.angle;
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  // Seen along and across each of the two, there is no gap between them.
  return [[a, b], [b, a]].every(([p, q]) => {
    const [c, s, [long, wide], [l, w]] = [Math.cos(p!.angle), Math.sin(p!.angle), SIZE[p!.kind], SIZE[q!.kind]] as const;
    return Math.abs(dx * c + dy * s) < (long + l * cos + w * sin) / 2 && Math.abs(dy * c - dx * s) < (wide + l * sin + w * cos) / 2;
  });
}

/** Follows `goal`, a little later, and never backwards. */
function chase(from: number, goal: number, speed: number, passed: number): number {
  const ease = Math.min(CAR_EASE, speed > 0 ? LAG / speed : Infinity);
  return from + Math.max(0, Math.min((goal - from) * (1 - Math.exp(-passed / ease)), Math.max(CREEP, speed * 1.25, goal - from > 2 * LAG ? HURRY : 0) * passed));
}
