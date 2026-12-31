/** `motion` in a small world with fixed answers (PHASE_6_PLAN.md §9): one long street with a crossing in its middle, and a bus among cars. */
import { describe, expect, it } from 'vitest';
import { BODY } from '../src/apart.js';
import { LENGTH, Motion, touch, type Mover } from '../src/motion.js';
import { Roads } from '../src/roads.js';
import type { CityPlan, State } from '../src/types.js';

const [west, middle, east, north] = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 400, y: 0 }, { x: 200, y: 200 }];
/** All zebra crossings are 6 m from the middle of the crossing. */
const plan: Pick<CityPlan, 'streets' | 'lines' | 'crossings'> = {
  streets: [{ path: [west, middle], main: false }, { path: [middle, east], main: false }, { path: [middle, north], main: false }],
  lines: [{ kind: 'bus', path: [west, middle, east, middle, west], stops: [{ x: 100, y: 0 }, { x: 300, y: 0 }] }],
  crossings: [{ streets: [{ zebra: [{ x: 194, y: 3.5 }, { x: 194, y: -3.5 }] }, { zebra: [{ x: 206, y: 3.5 }, { x: 206, y: -3.5 }] }, { zebra: [{ x: 196.5, y: 6 }, { x: 203.5, y: 6 }] }] }],
};
/** 10 m a second. */
const SPEED = 0.01;
/** Where cars stop before the crossing, and where the bus stops. */
const [LINE, STOP] = [192, 100];
type Id = Pick<State, 'kind' | 'id'>;
const car = (id: number): Id => ({ kind: 'car', id });
const bus: Id = { kind: 'bus', id: 7 };
const moves = (who: Id, ...line: number[]): State => ({ ...who, from: line[2]!, does: 'moves', line }) as State;
/** Along the street from `from` to `to`, from this time on, and then it waits. */
const drives = (who: Id, from: number, to: number, time: number): State => moves(who, from, 0, time, to, 0, time + Math.abs(to - from) / SPEED);
/** Cars that come over the crossing in the west, 1.5 s one after the other. The simulation sends all of them to the crossing, and the view puts them in a line. */
const line = (count: number, first = 0): State[] => Array.from({ length: count }, (_, i) => drives(car(first + i), 0, LINE, 1500 * i));
const person = (id: number): Id => ({ kind: 'person', id });
const waits = (id: number, x: number, time = 0): State => ({ ...person(id), from: time, does: 'waits', x, y: -5, at: { line: 0, stop: 0 } }) as State;

/** Moves the picture on in steps, and looks each time that nobody jumps, goes back or drives into somebody else. */
function run(motion: Motion, to: number, see: (time: number) => void = () => undefined): void {
  const before = new Map<Mover, { x: number; y: number; hidden: boolean }>();
  for (let time = motion.time; time <= to; time += 50) {
    motion.moveTo(time);
    const all = [...motion.all()];
    expect(new Set(all.map(({ kind, id }) => `${kind} ${id}`)).size).toBe(all.length);
    const cars = all.filter(({ kind, hidden }) => (kind === 'car' || kind === 'bus') && hidden === undefined);
    for (const a of cars) for (const b of cars) if (a !== b && touch(a, b)) throw new Error(`${a.kind} ${a.id} and ${b.kind} ${b.id} touch at ${time}: ${a.x}, ${a.y} and ${b.x}, ${b.y}`);
    for (const mover of cars) {
      const last = before.get(mover);
      if (last !== undefined && !last.hidden) {
        const [dx, dy] = [mover.x - last.x, mover.y - last.y];
        expect(Math.hypot(dx, dy), `${mover.kind} ${mover.id} at ${time}`).toBeLessThan(1.1);
        // Never backwards.
        expect(dx * Math.cos(mover.angle) + dy * Math.sin(mover.angle)).toBeGreaterThan(-0.02);
      }
    }
    for (const mover of all) before.set(mover, { x: mover.x, y: mover.y, hidden: mover.hidden !== undefined });
    see(time);
  }
}

const start = (...states: State[]): Motion => {
  const motion = new Motion(plan);
  motion.hear({ now: 0, complete: true, states }, 0);
  return motion;
};
const tell = (motion: Motion, now: number, ...states: State[]): void => motion.hear({ now, complete: false, states }, now);

describe('Roads', () => {
  it('knows each street in both directions, and where a car stands clear of the crossing', () => {
    const roads = new Roads(plan);
    expect(roads.all).toHaveLength(6);
    const there = roads.find(west, { x: 50, y: 0 })!;
    const back = roads.find(middle, { x: 50, y: 0 })!;
    expect([there.far, back.far, there.road.length, back.road.mouth]).toEqual([50, 150, 200, 7.5]);
    expect(roads.find(west, { x: 50, y: 20 })).toBeUndefined();
  });
});

describe('cars', () => {
  it('stand behind each other in a line, and drive on over the crossing', () => {
    const motion = start(...line(3));
    run(motion, 26_000);
    const at = [0, 1, 2].map((id) => motion.get('car', id)!);
    at.forEach((c, i) => {
      expect(c.x + LENGTH.car / 2, `car ${i}`).toBeCloseTo(LINE - 7.5 * i, 0);
      // On the right side of the street.
      expect(c.y).toBeCloseTo(-2, 1);
      expect(c.moves).toBe(false);
    });
    // The first one turns left, and the second one goes straight on.
    tell(motion, 26_000, moves(car(0), 200, 0, 26_000, 200, 100, 36_000), moves(car(1), 200, 0, 28_000, 300, 0, 38_000));
    run(motion, 42_000);
    expect(at[0]!.x).toBeCloseTo(202, 1);
    expect(at[0]!.angle).toBeCloseTo(Math.PI / 2);
    expect(at[1]!.x + LENGTH.car / 2).toBeCloseTo(300, 0);
    expect(at[2]!.x + LENGTH.car / 2).toBeCloseTo(LINE, 0);
  });

  it('are held back while their street is full, and come in as soon as there is room', () => {
    const motion = start(...line(30));
    run(motion, 70_000);
    // The last ones have no place.
    expect([24, 27, 28, 29].map((id) => motion.get('car', id)!.hidden)).toEqual([undefined, 'behind a full street', 'behind a full street', 'behind a full street']);
    expect(motion.get('car', 0)!.hidden).toBeUndefined();
    // Five of them drive on, and the others move up.
    tell(motion, 70_000, ...[0, 1, 2, 3, 4].map((id) => moves(car(id), 200, 0, 70_000 + 2000 * id, 390, 0, 89_000 + 2000 * id)));
    run(motion, 95_000);
    expect([27, 28, 29].map((id) => motion.get('car', id)!.hidden)).toEqual([undefined, undefined, undefined]);
  });

  it('keep their order behind a crossing, also when the simulation sends the one behind on first', () => {
    const motion = start(...line(2), ...[0, 1].map((id) => moves(car(id), 200, 0, 21_500 + 2000 * id, 390, 0, 40_500 + 2000 * id)), moves(car(1), 400, 0, 60_000, 210, 0, 79_000), moves(car(0), 400, 0, 65_000, 210, 0, 84_000));
    run(motion, 58_000);
    const [first, second] = [motion.get('car', 0)!, motion.get('car', 1)!];
    expect(first.x + LENGTH.car / 2).toBeCloseTo(390, 0);
    expect(first.x - second.x).toBeCloseTo(7.5, 0);
  });

  it('do not drive onto a crossing while the street behind it is full', () => {
    // Two cars fill the short street, and the next two are held back out of sight. The last one comes when nothing moves there any more.
    const short: Pick<CityPlan, 'streets' | 'lines' | 'crossings'> = { ...plan, streets: [plan.streets[0]!, { path: [middle, { x: 225, y: 0 }], main: false }, plan.streets[2]!] };
    const motion = new Motion(short);
    const over = (id: number): State => moves(car(id), 200, 0, 21_500 + 2000 * id, 224, 0, 23_900 + 2000 * id);
    motion.hear({ now: 0, complete: true, states: [...line(5), ...[0, 1, 2, 3, 4].map(over)] }, 0);
    run(motion, 30_000);
    expect(motion.get('car', 1)!.x + LENGTH.car / 2).toBeCloseTo(216.5, 0);
    const last = motion.get('car', 4)!;
    expect(last.hidden).toBeUndefined();
    expect(last.x + LENGTH.car / 2).toBeCloseTo(LINE, 0);
  });

  it('do not drive straight across the city when a whole drive is over between two pictures', () => {
    const motion = start(drives(car(1), 0, LINE, 0), moves(car(1), 200, 0, 20_010, 390, 0, 20_020), moves(car(1), 400, 0, 20_030, 210, 0, 39_030));
    for (let time = 0; time <= 30_000; time += 50) {
      motion.moveTo(time);
      const { x, hidden } = motion.get('car', 1)!;
      if (hidden === undefined) expect(x < 195 || x > 290, `x ${x} at ${time}`).toBe(true);
    }
  });

  it('come from a building beside the street, and vanish at another one', () => {
    // 1.5 s for getting in, and 1.5 s for parking.
    const motion = start(moves(car(1), 40, 0, 0, 40, 0, 1500, 150, 0, 12_500, 150, 0, 14_000));
    const seen: (string | undefined)[] = [];
    run(motion, 14_000, () => {
      const { hidden } = motion.get('car', 1)!;
      if (seen.at(-1) !== hidden || seen.length === 0) seen.push(hidden);
    });
    expect(seen).toEqual(['at a building', undefined, 'at a building']);
    tell(motion, 14_100, { ...car(1), from: 14_050, does: 'ends', facility: 0 } as State);
    motion.moveTo(14_100);
    expect([...motion.all()]).toEqual([]);
  });

  it('go past a line of cars to a building beside it', () => {
    const motion = start(...line(4), moves(car(9), 100, 0, 0, 100, 0, 22_000, 185, 0, 30_500, 185, 0, 32_000));
    const reasons = new Set<unknown>();
    run(motion, 30_400, () => reasons.add(motion.get('car', 9)!.hidden));
    expect(reasons).toEqual(new Set(['at a building', undefined, 'past a line']));
  });
});

describe('a bus', () => {
  /** From the crossing in the west to its stop, where it stands from 10 s to 30 s. */
  const arrival = moves(bus, 0, 0, 0, STOP, 0, 10_000, STOP, 0, 30_000);
  /** On to the crossing, where it waits. */
  const departure = drives(bus, STOP, LINE, 30_000);

  it('drives into its bay while cars wait at the crossing, and then takes its place in their line', () => {
    const motion = start(arrival, ...line(3).map((s) => ({ ...s, line: (s as State & { does: 'moves' }).line.map((n, i) => (i % 3 === 2 ? n + 2000 : n)), from: s.from + 2000 }) as State), waits(1, STOP), waits(2, STOP));
    run(motion, 12_000);
    const it = motion.get('bus', bus.id)!;
    expect(it.x).toBeCloseTo(STOP, 0);
    // Beside the lane, on the edge of the road.
    expect(it.y).toBeCloseTo(-3.1, 1);
    // One gets on, and for the other one it is full.
    tell(motion, 20_000, { ...person(1), from: 15_000, does: 'comes along', with: bus } as State, departure);
    // One more car passes it.
    tell(motion, 20_000, drives(car(3), 0, LINE, 20_000));
    run(motion, 29_900);
    expect([motion.get('person', 1)!.inside, motion.get('person', 2)!.inside]).toEqual([it, undefined]);
    expect(motion.get('person', 1)!.x).toBe(it.x);
    run(motion, 60_000);
    expect(it.x + LENGTH.bus / 2).toBeCloseTo(LINE - 4 * 7.5, 0);
    // The cars go, and the bus passes the crossing after them.
    tell(motion, 60_000, ...[0, 1, 2, 3].map((id) => moves(car(id), 200, 0, 60_000 + 2000 * id, 390, 0, 79_000 + 2000 * id)), moves(bus, 200, 0, 68_000, 300, 0, 78_000, 300, 0, 98_000));
    run(motion, 86_000);
    expect(it.x).toBeCloseTo(300, 0);
    expect(it.y).toBeCloseTo(-3.1, 1);
  });

  it('ends at its last stop, and everybody gets off, while cars stand beside it', () => {
    const motion = start(arrival, ...line(14, 20).map((s) => ({ ...s, from: s.from + 3000, line: (s as State & { does: 'moves' }).line.map((n, i) => (i % 3 === 2 ? n + 3000 : n)) }) as State), { ...person(1), from: 0, does: 'comes along', with: bus } as State);
    run(motion, 39_000);
    expect(motion.get('bus', bus.id)!.hidden).toBeUndefined();
    tell(motion, 41_000, { ...bus, from: 40_000, does: 'ends' } as State, moves(person(1), STOP, -5, 40_000, STOP + 14, -5, 50_000));
    run(motion, 41_000);
    expect(motion.get('bus', bus.id)).toBeUndefined();
    const walker = motion.get('person', 1)!;
    expect(walker.inside).toBeUndefined();
    expect(Math.hypot(walker.x - STOP - 1.4, walker.y + 5)).toBeLessThan(1.5);
    expect(touch(walker, { kind: 'bus', x: STOP, y: -3.1, angle: 0 })).toBe(false);
  });

  it('leaves those at the stop who came too late for the last one, and they walk home', () => {
    const motion = start(arrival, ...[1, 2, 3, 4, 5, 6, 7, 8].map((id) => waits(id, STOP, 8000 + 10 * id)));
    run(motion, 9000);
    const people = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => motion.get('person', id)!);
    // Nobody stands in somebody else, and all are near to the stop.
    for (const a of people) for (const b of people) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.5);
    for (const { x, y } of people) expect(Math.hypot(x - STOP, y + 5)).toBeLessThan(10);
    tell(motion, 32_000, drives(bus, STOP, LINE, 30_000), ...people.map(({ id }) => moves(person(id), STOP, -5, 31_000, 0, -5, 131_000)));
    run(motion, 40_000);
    for (const mover of people) {
      expect([mover.inside, mover.moves, mover.pace > 0.99]).toEqual([undefined, true, true]);
      expect(Math.hypot(mover.x - 91, mover.y + 5)).toBeLessThan(5);
    }
    // They have walked back to their line, and not jumped, and nobody is in somebody else.
    run(motion, 55_000);
    for (const { x, y } of people) expect(Math.hypot(x - 76, y + 5)).toBeLessThan(1.7);
    for (const a of people) for (const b of people) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BODY);
  });

  it('turns round on the crossing at the end of its line, and not over those who wait at the stop beside it', () => {
    const people = Array.from({ length: 6 }, (_, i): State => ({ ...person(i), from: 0, does: 'waits', x: 183, y: 5, at: { line: 0, stop: 0 } }) as State);
    const motion = start(...people, moves(bus, 0, 0, 0, LINE, 0, 19_200), moves(bus, 200, 0, 25_000, 183, 0, 26_700, 183, 0, 60_000));
    let touched = 0;
    for (let time = 0; time <= 50_000; time += 50) {
      motion.moveTo(time);
      const turns = motion.get('bus', 7)!;
      for (const one of motion.all()) if (one.kind === 'person' && touch(turns, one)) touched += 50;
    }
    expect(touched).toBeLessThan(500);
    expect(Math.cos(motion.get('bus', 7)!.angle)).toBeCloseTo(-1, 2);
  });

  it('stands behind another one that is in the bay already', () => {
    const second: Id = { kind: 'bus', id: 8 };
    const motion = start(arrival, moves(second, 0, 0, 6000, STOP, 0, 16_000, STOP, 0, 36_000));
    run(motion, 25_000);
    const [a, b] = [motion.get('bus', 7)!, motion.get('bus', 8)!];
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(LENGTH.bus);
  });

  it('stands behind one of another line that comes just before it, whichever has the smaller number', () => {
    const before = (id: number, time: number): State => drives({ kind: 'bus', id }, 0, LINE, time);
    const after = (id: number, time: number): State => moves({ kind: 'bus', id }, 200, 0, time, 300, 0, time + 10_000, 300, 0, time + 40_000);
    for (const [first, second] of [[7, 8], [8, 7]] as const) {
      const motion = start(before(first, 0), before(second, 3000));
      run(motion, 22_000);
      tell(motion, 22_000, after(first, 22_000));
      run(motion, 25_000);
      tell(motion, 25_000, after(second, 25_000));
      run(motion, 45_000);
      expect(motion.get('bus', first)!.x).toBeCloseTo(300, 0);
      expect(motion.get('bus', first)!.x - motion.get('bus', second)!.x).toBeGreaterThan(LENGTH.bus);
    }
  });

  it('stands further on when it has broken down, and the next one stops behind it and drives past it', () => {
    const second: Id = { kind: 'bus', id: 8 };
    const motion = start({ ...moves(bus, 0, 0, 0, STOP, 0, 10_000, STOP, 0, 200_000), broken: true } as State, moves(second, 0, 0, 20_000, STOP, 0, 30_000, STOP, 0, 50_000));
    run(motion, 49_000);
    const [broken, next] = [motion.get('bus', 7)!, motion.get('bus', 8)!];
    expect(broken.x - STOP).toBeCloseTo(26, 0);
    expect(next.x).toBeCloseTo(STOP, 0);
    // `run` throws when they touch.
    tell(motion, 50_000, drives(second, STOP, LINE, 50_000));
    run(motion, 75_000);
    expect(next.x).toBeGreaterThan(broken.x + LENGTH.bus);
    expect(broken.x - STOP).toBeCloseTo(26, 0);
  });

  describe('at a stop right behind a crossing', () => {
    /** The simulation lets it stand 10 m behind the middle of the crossing. */
    const NEAR = 210;
    const over = (id: number, time: number, until: number): State => moves({ kind: 'bus', id }, 200, 0, time, NEAR, 0, time + 2600, NEAR, 0, until);
    const comes = (id: number, time: number): State => drives({ kind: 'bus', id }, 0, LINE, time);
    const isOnZebra = ({ x }: Mover): boolean => Math.abs(x - 194) < LENGTH.bus / 2 || Math.abs(x - 206) < LENGTH.bus / 2;

    it('one has broken down, a second one stops behind it, and a third one waits before the crossing, and nobody stands on a zebra crossing', () => {
      const motion = start(...[1, 2, 3].map((id) => comes(id, 25_000 * (id - 1))));
      const still = new Map<number, number>();
      const last = new Map<number, number>();
      const see = (): void => {
        for (const id of [1, 2, 3]) {
          const it = motion.get('bus', id);
          if (it === undefined || it.hidden !== undefined) continue;
          if (isOnZebra(it) && it.x === last.get(id)) still.set(id, (still.get(id) ?? 0) + 1);
          last.set(id, it.x);
        }
      };
      run(motion, 22_000, see);
      tell(motion, 22_000, { ...over(1, 22_000, 400_000), broken: true } as State);
      run(motion, 47_000, see);
      tell(motion, 47_000, over(2, 47_000, 110_000));
      run(motion, 72_000, see);
      tell(motion, 72_000, over(3, 72_000, 130_000));
      run(motion, 100_000, see);
      const [first, second, third] = [1, 2, 3].map((id) => motion.get('bus', id)!) as [Mover, Mover, Mover];
      // All of the second one is behind the zebra crossing.
      expect(second.x - LENGTH.bus / 2).toBeGreaterThan(207);
      expect(first.x - second.x).toBeGreaterThan(LENGTH.bus + 1);
      expect(third.x + LENGTH.bus / 2).toBeLessThan(194);
      // The second one drives on, and the third one takes its place.
      tell(motion, 110_000, moves({ kind: 'bus', id: 2 }, NEAR, 0, 110_000, 392, 0, 128_000));
      run(motion, 128_000, see);
      expect(third.x).toBeCloseTo(213.5, 0);
      expect([...still]).toEqual([]);
    });

    // The street goes straight on, or bends a little at a door 11 m behind the crossing.
    it('all at once: a broken bus, two more, cars, people who cross on both sides of the crossing, and people who get on (criterion 14 of Phase 8)', () => {
      /** Over the zebra crossing at `x` when it is green, and then along the pavement, as far as the stop or on. */
      const crosses = (id: number, x: number, green: number, to: number): State => moves(person(id), x - 14, 5, green - 20_000, x, 5, green - 9_000, x, 5, green, x, -5, green + 7400, to, -5, green + 7400 + Math.abs(to - x) / 0.00135);
      const waiting = Array.from({ length: 12 }, (_, i): State => waits(100 + i, NEAR, 10 * i));
      const early = Array.from({ length: 8 }, (_, i) => [crosses(i, 194, 30_000, 150), crosses(20 + i, 206, 30_000, 260)]).flat();
      const late = Array.from({ length: 8 }, (_, i) => [crosses(40 + i, 194, 80_000, 150), crosses(60 + i, 206, 80_000, 260)]).flat();
      const motion = start(...[1, 2, 3].map((id) => comes(id, 25_000 * (id - 1))), drives(car(9), 0, LINE, 60_000), ...waiting, ...early, ...late);
      const last = new Map<string, number>();
      let crossing = 0;
      const see = (time: number): void => {
        const all = [...motion.all()].filter(({ hidden, inside }) => hidden === undefined && inside === undefined);
        const people = all.filter(({ kind }) => kind === 'person');
        crossing += people.filter(({ x, y }) => Math.abs(y) < 3 && (Math.abs(x - 194) < 2 || Math.abs(x - 206) < 2)).length;
        // `run` looks at the vehicles among each other.
        for (const vehicle of all.filter(({ kind }) => kind !== 'person')) {
          for (const one of people) if (touch(vehicle, one)) throw new Error(`${vehicle.kind} ${vehicle.id} touches person ${one.id} at ${time}`);
          const half = LENGTH[vehicle.kind as 'bus' | 'car'] / 2;
          if (vehicle.x === last.get(vehicle.kind + vehicle.id) && [194, 206].some((zebra) => Math.abs(vehicle.x - zebra) < half)) throw new Error(`${vehicle.kind} ${vehicle.id} stands on a zebra crossing at ${time}`);
          last.set(vehicle.kind + vehicle.id, vehicle.x);
        }
      };
      const aboard = (bus: number): number => waiting.filter(({ id }) => motion.get('person', id)!.inside === motion.get('bus', bus)).length;
      const getOn = (bus: number, ids: number[], time: number): State[] => ids.map((id) => ({ ...person(id), from: time, does: 'comes along', with: { kind: 'bus', id: bus } }) as State);
      run(motion, 22_000, see);
      tell(motion, 22_000, { ...over(1, 22_000, 400_000), broken: true } as State);
      run(motion, 47_000, see);
      tell(motion, 47_000, over(2, 47_000, 110_000));
      run(motion, 72_000, see);
      // There is room for seven of them.
      tell(motion, 72_000, over(3, 72_000, 130_000), ...getOn(2, [100, 101, 102, 103, 104, 105, 106], 72_000));
      run(motion, 109_950, see);
      expect([motion.get('bus', 2)!.x - LENGTH.bus / 2 > 207, motion.get('bus', 3)!.x + LENGTH.bus / 2 < 194]).toEqual([true, true]);
      expect(aboard(2)).toBe(7);
      tell(motion, 110_000, moves({ kind: 'bus', id: 2 }, NEAR, 0, 110_000, 392, 0, 128_000));
      run(motion, 128_000, see);
      tell(motion, 128_000, ...getOn(3, [107, 108, 109, 110, 111], 128_000), moves({ kind: 'bus', id: 3 }, NEAR, 0, 130_000, 392, 0, 148_000), moves(car(9), 200, 0, 132_000, 390, 0, 151_000));
      run(motion, 145_000, see);
      expect(aboard(3)).toBe(5);
      expect(motion.get('bus', 3)!.x).toBeGreaterThan(motion.get('bus', 1)!.x + LENGTH.bus);
      expect(crossing).toBeGreaterThan(1000);
    });

    it.each([0, 1, 2, 3, 4, 5, -5])('where several lines stop, two stand one behind the other, and a third one waits before the crossing, with a bend of %i degrees', (degrees) => {
      const door = { x: 211, y: 0 };
      const at = (far: number): { x: number; y: number } => ({ x: door.x + far * Math.cos((degrees * Math.PI) / 180), y: door.y + far * Math.sin((degrees * Math.PI) / 180) });
      const motion = new Motion({ ...plan, streets: [plan.streets[0]!, { path: [middle, door, at(189)], main: false }, plan.streets[2]!] });
      // 21 m behind the zebra crossing.
      const stop = at(16);
      const opens = (id: number, time: number, until: number): State => moves({ kind: 'bus', id }, 200, 0, time, door.x, door.y, time + 1600, stop.x, stop.y, time + 4000, stop.x, stop.y, until);
      motion.hear({ now: 0, complete: true, states: [1, 2, 3].map((id) => comes(id, 5000 * (id - 1))) }, 0);
      const rear = ({ x }: Mover): number => x - LENGTH.bus / 2;
      run(motion, 24_000);
      tell(motion, 24_000, opens(1, 24_000, 90_000));
      run(motion, 28_000);
      tell(motion, 28_000, opens(2, 28_000, 90_000));
      run(motion, 32_000);
      tell(motion, 32_000, opens(3, 32_000, 100_000));
      run(motion, 60_000);
      const buses = [1, 2, 3].map((id) => motion.get('bus', id)!) as [Mover, Mover, Mover];
      expect(Math.hypot(buses[0].x - stop.x, buses[0].y - stop.y)).toBeCloseTo(3.1, 1);
      expect(Math.hypot(buses[0].x - buses[1].x, buses[0].y - buses[1].y)).toBeCloseTo(LENGTH.bus + 1, 0);
      expect(rear(buses[1])).toBeGreaterThan(207.15);
      expect(buses[2].x + LENGTH.bus / 2).toBeLessThan(194);
      // It comes when there is room.
      const end = at(180);
      for (const id of [1, 2]) tell(motion, 90_000, moves({ kind: 'bus', id }, stop.x, stop.y, 90_000, end.x, end.y, 107_000));
      run(motion, 107_000);
      expect(rear(buses[2])).toBeGreaterThan(207.15);
    });

    it('one that is late does not stop on the crossing when its doors open in the simulation', () => {
      // Two cars before it hold it up.
      const motion = start(...line(2, 1), comes(1, 4000));
      run(motion, 26_000);
      tell(motion, 26_000, ...[1, 2].map((id) => moves(car(id), 200, 0, 24_000 + 2000 * id, 392, 0, 44_000 + 2000 * id)), over(1, 30_000, 52_600));
      const xs: number[] = [];
      run(motion, 32_600, () => xs.push(motion.get('bus', 1)!.x));
      // The doors open.
      expect(isOnZebra(motion.get('bus', 1)!)).toBe(true);
      tell(motion, 32_600, moves({ kind: 'bus', id: 1 }, 200, 0, 32_600, NEAR, 0, 32_600, NEAR, 0, 52_600));
      let stood = 0;
      run(motion, 50_000, (time) => {
        const it = motion.get('bus', 1)!;
        if (time > 32_600 && it.x === xs.at(-1) && isOnZebra(it)) stood++;
        xs.push(it.x);
      });
      expect(motion.get('bus', 1)!.x).toBeCloseTo(213.5, 0);
      expect(stood).toBe(0);
    });
  });
});

describe('a fire engine', () => {
  const engine: Id = { kind: 'rescue', id: 3 };
  /** It comes over the crossing in the west and stands at a building beside the street from 15 s to 40 s. */
  const arrival = moves(engine, 0, 0, 5000, 100, 0, 15_000, 100, 0, 40_000);

  it('drives between the cars that wait on both sides, touches none of them, and stands beside the road', () => {
    const waiting = Array.from({ length: 6 }, (_, i) => drives(car(20 + i), 400, 208, 1500 * i));
    const motion = start(...line(6), ...waiting, moves(engine, 0, 0, 20_000, 200, 0, 40_000));
    tell(motion, 0, moves(engine, 200, 0, 40_000, 350, 0, 55_000, 350, 0, 90_000));
    let nearest = Infinity;
    run(motion, 60_000, (time) => {
      const it = motion.get('rescue', 3)!;
      if (time < 21_000 || it.hidden !== undefined) return;
      for (const other of motion.all()) {
        if (other === it || other.hidden !== undefined) continue;
        expect(touch(it, other), `${other.id} at ${time}`).toBe(false);
        nearest = Math.min(nearest, Math.hypot(other.x - it.x, other.y - it.y));
      }
    });
    // It did not stay behind them.
    expect(motion.get('rescue', 3)!.x).toBeGreaterThan(300);
    expect(nearest).toBeLessThan(4);
  });

  it('stands beside the road at a building, and those who wait there have their back to the wall', () => {
    const motion = start(arrival);
    run(motion, 20_000);
    const { x, y, moves: isMoving } = motion.get('rescue', 3)!;
    expect([Math.round(x + LENGTH.rescue / 2), isMoving]).toEqual([100, false]);
    expect(y).toBeCloseTo(-(3.5 - 0.6), 1);
  });

  it('waits behind a bus that stands in its bay', () => {
    const motion = start(moves(bus, 0, 0, 0, 98, 0, 9800, 98, 0, 30_000), arrival);
    run(motion, 29_000, () => {
      if (motion.time > 5200) expect(touch(motion.get('rescue', 3)!, motion.get('bus', 7)!)).toBe(false);
    });
  });

  it('is the only one that is shown at its building after two alarms, until it has driven off', () => {
    const second: Id = { kind: 'rescue', id: 4 };
    const motion = start(arrival, moves(second, 0, 0, 12_000, 100, 0, 22_000, 100, 0, 60_000));
    const shown: number[] = [];
    run(motion, 49_000, (time) => {
      if (time >= 40_000 && time < 40_100) tell(motion, 40_000, moves(engine, 100, 0, 40_000, 200, 0, 50_000));
      const [a, b] = [motion.get('rescue', 3)!, motion.get('rescue', 4)!];
      if (time < 15_000 || a.hidden !== undefined) return;
      if (b.hidden === undefined) {
        shown.push(time);
        expect(touch(a, b), `at ${time}`).toBe(false);
      }
    });
    expect(shown[0]).toBeGreaterThan(40_000);
    expect(shown.length).toBeGreaterThan(50);
  });

  it('does not drive through somebody who stands on the road', () => {
    const motion = start(arrival, moves(person(1), 60, 0, 0, 60, 0.1, 14_000));
    run(motion, 13_000, () => {
      if (motion.time > 5200) expect(touch(motion.get('rescue', 3)!, motion.get('person', 1)!)).toBe(false);
    });
    expect(motion.get('rescue', 3)!.x).toBeLessThan(60);
  });
});

describe('a crowd in front of a building', () => {
  const outside = (id: number, time: number, y: number): State => ({ ...person(id), from: time, does: 'waits', x: 100, y, at: { facility: 0 } }) as State;

  it.each([-1, -5, -7])('stands along the wall, not on the road, also when the front of the plot is at %i m', (y) => {
    const motion = start(...Array.from({ length: 40 }, (_, i) => outside(i, 100 * i, y)));
    run(motion, 20_000);
    const all = [...motion.all()];
    // The road ends at -3.5, and the wall is at -6.5.
    for (const one of all) expect(one.y < -4.5 && one.y > -6.3).toBe(true);
    for (const a of all) for (const b of all) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.4);
  });

  it('keeps its places when some go in again, and whoever comes takes a free one', () => {
    const motion = start(...Array.from({ length: 12 }, (_, i) => outside(i, 100 * i, -5)));
    run(motion, 10_000);
    const placeOf = (id: number) => ({ x: motion.get('person', id)!.x, y: motion.get('person', id)!.y });
    const [before, free] = [placeOf(11), placeOf(2)];
    tell(motion, 10_000, moves(person(2), 100, -5, 10_000, 100, -7, 12_000));
    run(motion, 13_000);
    expect(placeOf(11)).toEqual(before);
    tell(motion, 13_000, outside(30, 13_000, -5));
    run(motion, 20_000);
    expect(placeOf(30)).toEqual(free);
  });
});

describe('people', () => {
  it('walk with those who come along beside them', () => {
    const motion = start(moves(person(1), 0, 5, 0, 100, 5, 70_000), { ...person(2), from: 0, does: 'comes along', with: person(1) } as State, { ...person(3), from: 0, does: 'comes along', with: person(1) } as State);
    run(motion, 35_000);
    const [a, b, c] = [1, 2, 3].map((id) => motion.get('person', id)!) as [Mover, Mover, Mover];
    expect(Math.abs(a.x - 50)).toBeLessThan(0.31);
    expect([Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(a.x - c.x, a.y - c.y)].map((n) => n.toFixed(2))).toEqual(['0.62', '0.62']);
    expect(a.way).toBeCloseTo(50, 0);
  });

  it('go to the next door when they wait longer than any light is red, and are back on their line in time', () => {
    const [door, MIN] = [{ x: 52, y: 9, angle: 0 }, 60_000];
    const line = [0, 5, 0, 50, 5, 30_000, 50, 5, 30_000 + 5 * MIN, 100, 5, 60_000 + 5 * MIN];
    const under = (time: number, doors = [{ x: 500, y: 9, angle: 0 }, door], ...later: State[]): Mover => {
      const motion = new Motion(plan, doors);
      motion.hear({ now: 0, complete: true, states: [{ ...person(1), from: 0, does: 'moves', line } as State, ...later] }, 0);
      run(motion, time);
      return motion.get('person', 1)!;
    };
    const waits = under(3 * MIN);
    expect(Math.hypot(waits.x - door.x, waits.y - door.y)).toBeLessThan(1.6);
    // Along the wall, and not into it.
    expect(Math.abs(waits.y - door.y)).toBeLessThan(0.31);
    expect([waits.moves, waits.pace < 0.01, Math.hypot(waits.aside.x, waits.aside.y) > 3]).toEqual([false, true, true]);
    // They look at the street.
    expect(Math.sin(waits.angle)).toBeLessThan(-0.5);
    const goes = under(29_000 + 5 * MIN);
    expect(Math.hypot(goes.x - 50, goes.y - 5)).toBeGreaterThan(0.31);
    const isBack = under(30_000 + 5 * MIN);
    expect(isBack.aside).toEqual({ x: 0, y: 0 });
    // No door is near: it is a stop.
    expect(under(3 * MIN, [{ x: 60, y: 9, angle: 0 }]).aside).toEqual({ x: 0, y: 0 });
    // The rain stops, and they catch up with their line while they walk.
    const on = { ...person(1), from: 2 * MIN, does: 'moves', line: [50, 5, 2 * MIN, 100, 5, 2 * MIN + 36_000] } as State;
    expect(Math.hypot(under(2 * MIN + 500, [door], on).aside.y)).toBeGreaterThan(1);
    expect(under(2 * MIN + 4000, [door], on).aside).toEqual({ x: 0, y: 0 });
  });

  it('are where the answers of the last moment said, a little later on the clock on the wall', () => {
    const motion = start(moves(person(1), 0, 5, 0, 100, 5, 100_000));
    motion.at(0);
    expect(motion.time).toBe(0);
    motion.hear({ now: 1000, complete: false, states: [] }, 100);
    expect(motion.isBehind).toBe(true);
    motion.at(250);
    expect([motion.time, motion.heard]).toEqual([500, 1000]);
    motion.at(400);
    expect([motion.time, motion.isBehind]).toEqual([1000, false]);
  });
});

/** The situations of PHASE_7_PLAN.md §9. The street is 7 m wide, and people walk in the middle of its pavements, 5 m from its middle. */
describe('people and vehicles', () => {
  const FAR = 10 * 60_000;
  /** From the pavement on the left over the zebra crossing in the west, which begins at 194 m. They wait from `time` until `green`. */
  const crosses = (id: number, time: number, green: number): State => moves(person(id), 180, 5, time, 194, 5, time + 10_000, 194, 5, green, 194, -5, green + 7400, 150, -5, green + 40_000);
  const inside = (motion: Motion): number => {
    const all = [...motion.all()].filter(({ hidden, inside }) => hidden === undefined && inside === undefined);
    const people = all.filter(({ kind }) => kind === 'person');
    return all.filter(({ kind }) => kind !== 'person').reduce((sum, vehicle) => sum + people.filter((one) => touch(vehicle, one)).length, 0);
  };

  it('a crowd at a zebra crossing stands in rows on the pavement, and nobody is on the road before green', () => {
    const motion = start(...Array.from({ length: 24 }, (_, i) => crosses(i, 200 * i, 30_000)));
    run(motion, 29_000);
    const people = Array.from({ length: 24 }, (_, i) => motion.get('person', i)!);
    for (const a of people) {
      expect(a.y).toBeGreaterThan(3.5);
      expect(Math.abs(a.x - 194)).toBeLessThan(1.6);
      // In full rows, some stand between two places. Then their shoulders touch, and no more.
      for (const b of people) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BODY - 0.1);
    }
    // They cross together, and nobody is more than 3 m from their place.
    run(motion, 33_000);
    for (const { x, y } of people) expect(Math.hypot(x - 194, y - (5 - (3 * 10) / 7.4))).toBeLessThan(3);
  });

  it('a car waits before an occupied zebra crossing, and drives on when it is free', () => {
    const people = Array.from({ length: 6 }, (_, i) => crosses(i, 0, 21_000));
    // The simulation sends the car over it at the same moment.
    const motion = start(...people, drives(car(1), 0, LINE, 0), moves(car(1), 200, 0, 21_500, 390, 0, 40_500));
    let last = 0;
    run(motion, 45_000, (time) => {
      expect(inside(motion), `at ${time}`).toBe(0);
      last = motion.get('car', 1)!.x;
    });
    expect(last).toBeGreaterThan(300);
  });

  it('a bus that still waits before the crossing when it has left its stop behind it in the simulation lets everybody cross first', () => {
    const motion = new Motion({ ...plan, lines: [{ kind: 'bus', path: plan.lines[0]!.path, stops: [{ x: 100, y: 0 }, { x: 222, y: 0 }] }] });
    const people = Array.from({ length: 40 }, (_, i) => crosses(i, 0, 20_000 + 700 * i));
    motion.hear({ now: 0, complete: true, states: [...people, moves(bus, 0, 0, 0, LINE, 0, 19_200), moves(bus, 200, 0, 21_500, 222, 0, 23_700, 222, 0, 34_000), moves(bus, 222, 0, 34_000, 392, 0, 51_000)] }, 0);
    run(motion, 34_000);
    expect(motion.get('bus', 7)!.x + LENGTH.bus / 2).toBeCloseTo(LINE, 0);
    for (let time = 34_000; time <= 75_000; time += 50) {
      motion.moveTo(time);
      expect(inside(motion), `at ${time}`).toBe(0);
    }
    expect(motion.get('bus', 7)!.x).toBeGreaterThan(350);
  });

  it('several cars that wait for people stay behind each other', () => {
    const people = Array.from({ length: 6 }, (_, i) => crosses(i, 0, 21_000));
    const motion = start(...people, ...line(4), ...[0, 1, 2, 3].map((id) => moves(car(id), 200, 0, 21_500 + 2000 * id, 390, 0, 40_500 + 2000 * id)));
    // `run` looks that no two cars touch.
    run(motion, 60_000, (time) => expect(inside(motion), `at ${time}`).toBe(0));
    for (const id of [0, 1, 2, 3]) expect(motion.get('car', id)!.x).toBeGreaterThan(340);
  });

  it('a car comes out of a building, and another one goes in, without touching those who walk past', () => {
    // On the pavement on the right, somebody comes every 6 s from both sides.
    const people = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? moves(person(i), 0, -5, 3000 * i, 180, -5, 3000 * i + 133_000) : moves(person(i), 180, -5, 3000 * i, 0, -5, 3000 * i + 133_000)));
    const motion = start(...people, moves(car(1), 90, 0, 0, 90, 0, 62_000, LINE, 0, 72_000), moves(car(2), 0, 0, 60_000, 95, 0, 69_500, 95, 0, 130_000));
    const seen = new Set<string>();
    run(motion, 129_000, (time) => {
      expect(inside(motion), `at ${time}`).toBe(0);
      for (const id of [1, 2]) seen.add(`${id} ${motion.get('car', id)?.hidden}`);
    });
    expect([...seen].sort()).toEqual(['1 at a building', '1 undefined', '2 at a building', '2 undefined']);
  });

  it('a car that can never find a gap comes out all the same', () => {
    // So many people stand and walk before the door that there is no gap for minutes.
    const people = Array.from({ length: 200 }, (_, i) => moves(person(i), 0, -5, 700 * i, 180, -5, 700 * i + 133_000));
    const motion = start(...people, moves(car(1), 90, 0, 0, 90, 0, 80_000, LINE, 0, 90_000));
    run(motion, 125_000);
    expect(motion.get('car', 1)!.x + LENGTH.car / 2).toBeCloseTo(LINE, 0);
  });

  it('a car that waited for somebody drives to the end of its street before it follows the simulation over the crossing', () => {
    // Somebody stands on the road for some seconds. Meanwhile, the simulation sends the car over the crossing.
    const [there, over] = [140 / SPEED, LINE / SPEED];
    const motion = start(moves(person(1), 140, -1.75, 0, 140, -1.75, there + 4500, 140, -5, there + 7000, 140, -5, 90_000), drives(car(1), 0, LINE, 0), moves(car(1), 200, 0, over, 390, 0, over + 19_000));
    let [last, behind] = [motion.get('car', 1)?.x ?? 0, 0];
    run(motion, 45_000, (time) => {
      const { x } = motion.get('car', 1)!;
      if (time > 1000) expect(x - last, `at ${time}`).toBeLessThan(2);
      if (time < over) behind = LINE - x;
      last = x;
    });
    expect(behind).toBeGreaterThan(40);
    expect(last).toBeGreaterThan(300);
  });

  it('a car that is in the way when people get green lets them wait, at most 3 m behind their place', () => {
    const motion = start(crosses(1, 0, 20_000), drives(car(1), 0, LINE, 0), moves(car(1), 200, 0, 19_000, 390, 0, 38_000));
    run(motion, 45_000, (time) => {
      expect(inside(motion)).toBe(0);
      const { y } = motion.get('person', 1)!;
      if (time > 20_000 && time < 27_000) expect(Math.abs(y - (5 - ((time - 20_000) * 10) / 7400))).toBeLessThan(3);
    });
  });

  it('at 30× nobody makes room, but everybody walks on the right', () => {
    const motion = start(moves(person(1), 0, 5, 0, 100, 5, FAR), moves(person(2), 100, 5, 0, 0, 5, FAR));
    for (let time = 0; time <= 60_000; time += 500) motion.moveTo(time);
    expect(motion.get('person', 1)!.y).toBeLessThan(4.7);
    expect(motion.get('person', 2)!.y).toBeGreaterThan(5.3);
  });

  it('nobody makes room outside of what the camera sees', () => {
    const motion = start(moves(person(1), 0, 5, 0, 100, 5, 74_000), moves(person(2), 0, 5, 0, 100, 5, 74_000));
    motion.look({ x: 1000, y: 1000, reach: 200 });
    run(motion, 5000);
    const [a, b] = [motion.get('person', 1)!, motion.get('person', 2)!];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.3);
    motion.look({ x: 0, y: 0, reach: 200 });
    run(motion, 8000);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(BODY);
  });

  it('far from the camera, people walk in every second picture, but they have a place in all of them', () => {
    const states = [moves(person(1), 0, 5, 0, 100, 5, 74_000), moves(person(2), 0, 5, 300, 20, 5, 15_100, 20, 60, 56_000)];
    const motion = start(...states);
    motion.look({ x: 5000, y: 5000, reach: 200 });
    const last = new Map<number, { x: number; y: number }>();
    const [walks, all] = [new Set<string>(), new Set<string>()];
    run(motion, 40_000, (time) => {
      for (const id of [1, 2]) {
        const mover = motion.get('person', id);
        if (mover === undefined) continue;
        const [{ x, y }, before] = [mover, last.get(id)];
        // Their place, on the right side of their line, and at most one picture late.
        const [px, py] = id === 1 || time < 15_100 ? [((time - (id - 1) * 300) * 20) / 14_800, 5] : [20, 5 + ((time - 15_100) * 55) / 40_900];
        expect(Math.hypot(x - px, y - py), `${id} at ${time}`).toBeLessThan(1.1);
        if (before !== undefined) {
          if (time !== 15_100 && time !== 15_150) expect(Math.hypot(x - before.x, y - before.y)).toBeLessThan(0.15);
          all.add(`${id} ${time}`);
          if (x !== before.x || y !== before.y) walks.add(`${id} ${time}`);
        }
        last.set(id, { x, y });
      }
    });
    expect(walks.size / all.size).toBeCloseTo(0.5, 1);
  });
});
