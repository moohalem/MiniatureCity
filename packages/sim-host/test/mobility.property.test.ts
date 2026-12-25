/** Random journeys, entries and closings, against a plain model of where everybody is (P2). */
import { MINUTE, simTime } from '@cityscape/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCity, errorCode, loadCore, placeIn, walkTimes } from './city-support.js';

const pack = loadCore();
const { nodes, facilities: buildings } = pack.sections.district;
const PLACES = ['north-apartments-1', 'cafe', 'school', 'general-store', 'west-office'].map((id) => placeIn(pack, id));
const HOME = PLACES[0]!;
const TRAVELLERS = 6;
const times = walkTimes(pack);
const door = buildings.map(({ entrances }) => nodes.find((n) => n.id === entrances[0])!);

type Op = { k: 'start'; who: number; to: number; along: number[] } | { k: 'enter'; who: number; activity: string } | { k: 'set'; place: number; open: boolean };
const who = fc.nat({ max: TRAVELLERS - 1 });
const place = fc.constantFrom(...PLACES);
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ k: fc.constant('start' as const), who, to: place, along: fc.oneof(fc.constant<number[]>([]), fc.array(who, { maxLength: 2 })) }) },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('enter' as const), who, activity: fc.constantFrom('sleep', 'eat', 'study', 'work', 'shop') }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('set' as const), place, open: fc.boolean() }) },
);

/** Inside `place`, or on the way to it: walking until `arrival`, then at its door. */
type Where = { place: number; arrival?: number };

describe('everybody is where the rules say', () => {
  it('for any sequence of journeys, entries and closings', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 40 }), op), { minLength: 20, maxLength: 80 }), (timed) => {
        const model: Where[] = Array.from({ length: TRAVELLERS }, () => ({ place: HOME }));
        // From 09:00, when every place is open.
        let minute = 9 * 60;
        const ops = timed.map(([gap, o]) => ({ time: (minute += gap) * MINUTE, op: o }));
        const { sim, facilities, mobility } = createCity(pack, (f, _, m) => {
          const start = (who: number, to: number, along: number[] = []): void => {
            const { place } = model[who]!;
            const party = [who, ...along];
            const ready = party.every((t) => model[t]!.place === place && (model[t]!.arrival === undefined || model[t]!.arrival! <= sim.now));
            const allowed = to !== place && ready && new Set(party).size === party.length;
            expect(errorCode(() => m.request.start(who, to, 'walk', along))).toBe(allowed ? 'no error' : 'state');
            if (!allowed) return;
            for (const t of party) model[t] = { place: to, arrival: sim.now + times[place]![to]! };
            if (along.length > 0) seen.add('together');
          };
          return {
            steps: [
              [0, () => model.forEach((_, who) => f.request.requestEntry(who, HOME, 'sleep'))],
              ...ops.map(({ time, op: o }): [number, () => void] => [
                time,
                () => {
                  if (o.k === 'start') start(o.who, o.to, o.along);
                  if (o.k !== 'enter') return;
                  const { place, arrival } = model[o.who]!;
                  let answer = 'state';
                  const code = errorCode(() => (answer = m.request.enter(o.who, o.activity)));
                  expect(code).toBe(arrival !== undefined && arrival <= sim.now ? 'no error' : 'state');
                  if (answer === 'admitted') model[o.who] = { place };
                  seen.add(answer);
                },
              ]),
            ],
            onClosed: (who, place) => {
              expect(model[who]).toEqual({ place });
              start(who, HOME);
            },
            onArrived: (who, place) => expect(model[who]).toEqual({ place, arrival: sim.now }),
          };
        });
        for (const { time, op: o } of ops) {
          sim.advanceTo(simTime(time - 1));
          if (o.k === 'set') sim.submit({ k: 'setFacilityOpen', facility: o.place, open: o.open });
          sim.advanceTo(simTime(time));
          model.forEach(({ place, arrival }, who) => {
            expect(facilities.read.placeOf(who)).toBe(arrival === undefined ? place : undefined);
            const at = mobility.read.positionOf(who);
            expect(at === undefined).toBe(arrival === undefined);
            if (arrival !== undefined && arrival <= time) expect(Math.hypot(at!.x - door[place]!.x, at!.y - door[place]!.y)).toBeLessThan(1e-6);
          });
          expect(sim.checkInvariants()).toEqual([]);
        }
      }),
      {
        // A visit to the café, closed on the first try and with nothing to study there: every answer but 'full' is always seen.
        examples: [
          [
            [
              [1, { k: 'set', place: PLACES[1]!, open: false }],
              [1, { k: 'start', who: 0, to: PLACES[1]!, along: [1, 2] }],
              [1, { k: 'enter', who: 0, activity: 'eat' }],
              [9, { k: 'enter', who: 0, activity: 'eat' }],
              [1, { k: 'enter', who: 0, activity: 'study' }],
              [1, { k: 'set', place: PLACES[1]!, open: true }],
              [1, { k: 'enter', who: 0, activity: 'eat' }],
            ],
          ],
        ],
        endOnFailure: true,
        numRuns: Math.max(20, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)),
      },
    );
    expect([...seen]).toEqual(expect.arrayContaining(['admitted', 'closed', 'notEligible', 'state', 'together']));
  }, 60_000);
});
