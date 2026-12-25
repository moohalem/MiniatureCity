/** Travelling by bus in the real host, on the real district (Phase 1 PR 10). The script plays the passengers. */
import type { FacilitiesPorts } from '@cityscape/facilities';
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clock, createCity, editedCore, errorCode, loadCore, placeIn, restoreCity, staff, type CorePack } from './city-support.js';

const SLOW = 60_000;
const core = loadCore();
const FACILITIES = core.sections.district.facilities;
/** The home is at the last stop, the office at the fifth, the school at the second and grocery A at the third. */
const [home, office, school, grocery] = ['south-apartments-1', 'west-office', 'school', 'grocery-a'].map((id) => placeIn(core, id)) as [number, number, number, number];
const NOON = clock(0, 12);
const SECOND = 1000;
const withCapacity = (capacity: number): CorePack => editedCore(({ bus }) => (bus['capacity'] = capacity));

describe('a ride', () => {
  it('goes by the timetable: walk, wait, ride, walk', () => {
    const arrivals: number[] = [];
    let options: ReturnType<MobilityPorts['read']['options']> | undefined;
    const { sim, stores, mobility } = createCity(core, (f, _, m) => ({
      steps: [
        [0, () => f.request.requestEntry(0, home, 'sleep')],
        [NOON, () => ((options = m.read.options(0, office)), m.request.start(0, office, 'bus'))],
      ],
      onArrived: () => arrivals.push(sim.now),
    }));
    const at = (seconds: number) => {
      sim.advanceTo(simTime(NOON + seconds * SECOND));
      const { x, y } = mobility.read.positionOf(0)!;
      return [stores.table('journey').col('leg' as never).get(0), Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
    };
    const [WALK, ARRIVED, WAIT, RIDE] = [1, 2, 3, 4];
    // 340 m to the first stop take 252 s, and the bus leaves there at 12:10. It drives 400 m in 58 s and stops for 20 s.
    expect([at(0), at(251)[0], at(252)]).toEqual([[WALK, 200, 60], WALK, [WAIT, 0, 200]]);
    expect([at(599), at(600), at(620), at(649), at(678), at(690)]).toEqual([[WAIT, 0, 200], [RIDE, 0, 200], [RIDE, 0, 200], [RIDE, 200, 200], [RIDE, 400, 200], [RIDE, 400, 200]]);
    // Four stops later they get off at the entrance itself. That walk takes a second too.
    expect([at(911)[0], at(912), at(913)]).toEqual([RIDE, [WALK, 1600, 200], [ARRIVED, 1600, 200]]);
    expect(options).toEqual({ walk: 1141 * SECOND, bus: 913 * SECOND });
    expect(arrivals).toEqual([NOON + 913 * SECOND]);
  });

  // The bus of 12:00 is at the third stop at 12:02:36, and at the fourth at 12:03:54. The walks there take 1 s and
  // 260 s, so the traveller sets off after or before the bus leaves the stop before.
  it.each([
    ['a short', grocery, 'shop', 155],
    ['a long', placeIn(core, 'north-house'), 'sleep', 234 - 260],
  ])('is on the next bus for somebody who comes to the stop in the same moment as one, after %s walk', (_name, from, activity, seconds) => {
    const start = NOON + seconds * SECOND;
    const arrivals: number[] = [];
    let time = 0;
    const { sim, facilities } = createCity(core, (f, _, m) => ({
      steps: [
        [NOON - 10 * MINUTE, () => (staff(f, grocery), f.request.requestEntry(0, from, activity))],
        [start, () => ((time = m.read.options(0, office).bus!), m.request.start(0, office, 'bus'))],
      ],
      onArrived: () => arrivals.push(sim.now),
    }));
    sim.advanceTo(simTime(start));
    expect(facilities.read.placeOf(0)).toBeUndefined();
    sim.advanceTo(simTime(NOON + 30 * MINUTE));
    // The bus of 12:10 is at the fifth stop, outside the office, at 12:15:12.
    expect(arrivals).toEqual([NOON + 913 * SECOND]);
    expect(arrivals).toEqual([start + time]);
  });

  it('cannot start after the last bus, on the way, or to where the traveller is', () => {
    const codes: string[] = [];
    const { sim, facilities } = createCity(core, (f, _, m) => ({
      steps: [
        [0, () => f.request.requestEntry(0, home, 'sleep')],
        [NOON, () => codes.push(errorCode(() => m.read.options(0, home)), errorCode(() => m.read.options(1, home)), errorCode(() => m.read.options(0, 99)))],
        [clock(0, 23), () => {
          expect(m.read.options(0, office)).toEqual({ walk: 1141 * SECOND });
          codes.push(errorCode(() => m.request.start(0, office, 'bus')));
          expect(f.read.placeOf(0)).toBe(home);
        }],
        [clock(1, 12), () => m.request.start(0, office, 'bus')],
        [clock(1, 12, 11), () => codes.push(errorCode(() => m.request.start(0, home, 'walk')), errorCode(() => m.read.options(0, home)))],
      ],
    }));
    sim.advanceTo(simTime(clock(1, 12, 11)));
    expect(codes).toEqual(['state', 'state', 'range', 'state', 'state', 'state']);
    expect(facilities.read.placeOf(0)).toBeUndefined();
  }, SLOW);
});

describe('a full bus', () => {
  it('has room again for those who wait where somebody gets off', () => {
    const arrivals: [number, number][] = [];
    const { sim } = createCity(withCapacity(1), (f, _, m) => ({
      steps: [
        [NOON, () => (staff(f, school, grocery), f.request.requestEntry(0, school, 'study'), f.request.requestEntry(1, grocery, 'shop'))],
        [NOON + 5 * MINUTE, () => [grocery, office].forEach((to, who) => m.request.start(who, to, 'bus'))],
      ],
      onDenied: () => expect.unreachable('there is room'),
      onArrived: (who) => arrivals.push([who, (sim.now - NOON) / SECOND]),
    }));
    sim.advanceTo(simTime(NOON + 20 * MINUTE));
    expect(arrivals).toEqual([[0, 600 + 156 + 1], [1, 913]]);
  });

  it('takes people in the order in which they came, and tells the others', () => {
    const denied: [number, number][] = [];
    const arrivals: [number, number][] = [];
    const { sim } = createCity(withCapacity(2), (f, _, m) => ({
      steps: [
        [NOON, () => (staff(f, school), [0, 1, 2, 3].forEach((who) => f.request.requestEntry(who, school, 'study')))],
        // 3 comes first, then 1, then 0 and 2 together. The bus is there at 12:11:18.
        [NOON + 3 * MINUTE, () => m.request.start(3, office, 'bus')],
        [NOON + 4 * MINUTE, () => m.request.start(1, office, 'bus')],
        [NOON + 5 * MINUTE, () => [2, 0].forEach((who) => m.request.start(who, office, 'bus'))],
      ],
      onDenied: (who, to) => {
        denied.push([sim.now - NOON, who]);
        expect(to).toBe(office);
        if (who === 2) m.request.start(who, to, 'walk');
      },
      onArrived: (who) => arrivals.push([who, (sim.now - NOON) / SECOND]),
    }));
    sim.advanceTo(simTime(NOON + 40 * MINUTE));
    const bus = 11 * 60 + 18;
    expect(denied).toEqual([[bus * SECOND, 0], [bus * SECOND, 2]]);
    // Three stops of 78 s and 1 s on foot; 1200 m on foot take 889 s; the next bus comes 10 minutes later.
    expect(arrivals.sort(([a], [b]) => a - b)).toEqual([[0, bus + 600 + 235], [1, bus + 235], [2, bus + 889], [3, bus + 235]]);
  });

  it('leaves nobody waiting after the last one who answers', () => {
    const denied: number[] = [];
    const arrivals: number[] = [];
    const evening = clock(0, 21, 25);
    const { sim } = createCity(withCapacity(1), (f, _, m) => ({
      steps: [
        [0, () => [0, 1].forEach((who) => f.request.requestEntry(who, home, 'sleep'))],
        [evening, () => [0, 1].forEach((who) => m.request.start(who, office, 'bus'))],
      ],
      onDenied: (who, to) => {
        denied.push(who);
        expect(m.read.options(who, to).bus).toBeUndefined();
        m.request.start(who, to, 'walk');
      },
      onArrived: (who) => arrivals.push(who),
    }));
    sim.advanceTo(simTime(clock(0, 22)));
    expect([denied, arrivals]).toEqual([[1], [0, 1]]);
  }, SLOW);
});

describe('many travellers', () => {
  const place = fc.nat({ max: FACILITIES.length - 1 });
  /** Each traveller sets off at some minute, and goes to one place after the other. */
  const trips = fc.array(fc.tuple(fc.integer({ min: 5 * 60, max: 22 * 60 }), fc.array(place, { minLength: 1, maxLength: 6 })), { minLength: 1, maxLength: 16 });
  const numRuns = Math.max(20, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000));

  /** They take the bus whenever one still comes. Checks that everybody gets to all their places. */
  function travel(plans: [number, number[]][], capacity: number, onDenied: (m: MobilityPorts, who: number, to: number) => void, onArrived: (who: number, now: number, expected: number) => void): void {
    const left = plans.map(([, places]) => places.filter((p, i) => p !== (i === 0 ? home : places[i - 1])));
    const expected = plans.map(() => 0);
    const { sim } = createCity(
      withCapacity(capacity),
      (f, _, m) => {
        const next = (who: number): void => {
          const to = left[who]!.shift();
          if (to === undefined) return;
          const { walk, bus } = m.read.options(who, to);
          expected[who] = sim.now + (bus ?? walk);
          m.request.start(who, to, bus === undefined ? 'walk' : 'bus');
        };
        return {
          steps: [[0, () => plans.forEach((_, who) => f.request.requestEntry(who, home, 'sleep'))], ...plans.map(([minute], who): [number, () => void] => [minute * MINUTE + who * 77, () => next(who)])],
          onDenied: (who, to) => onDenied(m, who, to),
          onArrived: (who) => {
            onArrived(who, sim.now, expected[who]!);
            next(who);
          },
        };
      },
      { audit: 'off' },
    );
    // The run checks the invariants every minute.
    sim.advanceTo(simTime(clock(1, 3)));
    expect(left.flat()).toEqual([]);
  }

  it('arrive exactly when `options` said, with room on the bus', () => {
    fc.assert(
      fc.property(trips, (plans) => {
        travel(plans, 100, () => expect.unreachable('the bus is never full'), (_, now, expected) => expect(now).toBe(expected));
      }),
      { numRuns, endOnFailure: true },
    );
  }, SLOW);

  it('all arrive, however small the bus is and whatever those left behind do', () => {
    let denied = 0;
    fc.assert(
      fc.property(trips, fc.integer({ min: 1, max: 3 }), (plans, capacity) => {
        travel(
          plans,
          capacity,
          (m, who, to) => {
            denied += 1;
            // Some walk on, some look for the best ride again, and the others stay while a bus still comes.
            const { bus } = m.read.options(who, to);
            if (bus === undefined || who % 3 === 0) m.request.start(who, to, 'walk');
            else if (who % 3 === 1) m.request.start(who, to, 'bus');
          },
          () => undefined,
        );
      }),
      // Four people at the same stop for one place.
      { numRuns, endOnFailure: true, examples: [[[[600, [office]], [600, [office]], [600, [office]], [600, [office]]], 1]] },
    );
    expect(denied).toBeGreaterThan(0);
  }, SLOW);
});

it('continues after a save and load exactly like an uninterrupted run, with people waiting and aboard', async () => {
  const PEOPLE = Array.from({ length: 12 }, (_, i) => i);
  const next = (m: MobilityPorts, who: number, at: number): void => m.request.start(who, (at + 5 + who) % FACILITIES.length, 'bus');
  // What they do depends only on the state of the city, so that a loaded run continues in the same way.
  const play = (f: FacilitiesPorts, _: unknown, m: MobilityPorts) => ({
    steps: [[0, () => PEOPLE.forEach((who) => f.request.requestEntry(who, home, 'sleep'))], ...PEOPLE.map((who) => [clock(0, 7, who), () => next(m, who, home)])] as [number, () => void][],
    onArrived: (who: number, at: number) => next(m, who, at),
  });
  const pack = withCapacity(3);
  const until = simTime(clock(0, 9));
  const whole = createCity(pack, play);
  whole.sim.advanceTo(until);
  const first = createCity(pack, play);
  const legs = (): number[] => PEOPLE.map((who) => first.stores.table('journey').col('leg' as never).get(who));
  let t = clock(0, 7, 30) + 1234;
  do first.sim.advanceTo(simTime((t += MINUTE)));
  while (![1, 3, 4].every((leg) => legs().includes(leg)));
  const rest = await restoreCity(await first.sim.save(), pack, play);
  expect(PEOPLE.map(rest.mobility.read.positionOf)).toEqual(PEOPLE.map(first.mobility.read.positionOf));
  rest.sim.advanceTo(until);
  expect(rest.minutes.length).toBeGreaterThan(30);
  expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
}, SLOW);

it('does not start with a last trip that ends after midnight', () => {
  expect(() => createCity(editedCore(({ bus }) => (bus['weekend'] = ['08:00', '23:50'])))).toThrow('before midnight');
});
