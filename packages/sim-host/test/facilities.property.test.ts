/** Random entries, exits and manual openings and closings, against a plain model of the rules (P2). */
import type { EntryResult } from '@cityscape/facilities';
import { MINUTE, simTime } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole } from '@cityscape/world';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCity, editedCore, openMinutes } from './city-support.js';

/** Every place holds at most 2 people per role, so that places fill up. */
const pack = editedCore(({ facilityTypes }) => {
  for (const t of facilityTypes) {
    const capacity = t['capacity'] as Record<string, number>;
    for (const role of CAPACITY_ROLES) capacity[role] = Math.min(capacity[role]!, 2);
  }
});
const { facilityTypes, district } = pack.sections;
/** One facility of each type. */
const PLACES = facilityTypes.map((t) => district.facilities.findIndex((f) => f.type === t.id));
const TRAVELLERS = 8;

type Op = { k: 'enter'; who: number; place: number; activity: string } | { k: 'leave'; who: number } | { k: 'set'; place: number; open: boolean };
const who = fc.nat({ max: TRAVELLERS - 1 });
const place = fc.nat({ max: PLACES.length - 1 });
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ k: fc.constant('enter' as const), who, place, activity: fc.constantFrom('sleep', 'eat', 'relax', 'study', 'work', 'shop') }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('leave' as const), who }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('set' as const), place, open: fc.boolean() }) },
);

/** The rules again, minute by minute, on plain arrays. */
class Model {
  readonly hours = facilityTypes.map((t) => openMinutes(t.hours));
  readonly open = this.hours.map((h) => h[0]!);
  readonly at: ({ place: number; role: CapacityRole } | undefined)[] = Array.from({ length: TRAVELLERS }, () => undefined);
  minute = 0;

  count(place: number, role: CapacityRole): number {
    return this.at.filter((a) => a?.place === place && a.role === role).length;
  }
  enter(who: number, place: number, activity: string): EntryResult {
    const type = facilityTypes[place]!;
    const role = type.activities[activity];
    if (role === undefined) return 'notEligible';
    if (!this.open[place]) return 'closed';
    if (this.count(place, role) >= type.capacity[role]) return 'full';
    this.at[who] = { place, role };
    return 'admitted';
  }
  /** Moves to `minute`. A command that takes effect then comes before the opening hours. */
  advance(minute: number, command?: Extract<Op, { k: 'set' }>): void {
    while (this.minute < minute) {
      this.evict();
      this.minute += 1;
      if (this.minute === minute && command !== undefined && facilityTypes[command.place]!.hours !== 'always') this.open[command.place] = command.open;
      this.hours.forEach((h, p) => {
        if (h[this.minute] !== h[this.minute - 1]) this.open[p] = h[this.minute]!;
      });
    }
  }
  /** At the end of an instant nobody is left in a closed place. */
  evict(): void {
    this.at.forEach((a, i) => {
      if (a !== undefined && !this.open[a.place]) this.at[i] = undefined;
    });
  }
}

describe('facilities follow their rules', () => {
  it('for any sequence of entries, exits and commands', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 180 }), op), { minLength: 20, maxLength: 80 }), (timed) => {
        const model = new Model();
        let minute = 0;
        const ops = timed.map(([gap, o]) => ({ minute: (minute += gap), op: o }));
        const { sim, facilities } = createCity(pack, (f) =>
          ops.map((o) => [
            o.minute * MINUTE,
            () => {
              if (o.op.k === 'set') return;
              const { who } = o.op;
              const inside = model.at[who] !== undefined;
              if (o.op.k === 'leave' || inside) {
                if (inside) f.request.leave(who);
                model.at[who] = undefined;
              }
              if (o.op.k === 'enter') {
                const answer = f.request.requestEntry(who, PLACES[o.op.place]!, o.op.activity);
                expect(answer).toBe(model.enter(who, o.op.place, o.op.activity));
                seen.add(answer);
              }
            },
          ]),
        );
        for (const o of ops) {
          sim.advanceTo(simTime(o.minute * MINUTE - 1));
          if (o.op.k === 'set') sim.submit({ k: 'setFacilityOpen', facility: PLACES[o.op.place]!, open: o.op.open });
          model.advance(o.minute, o.op.k === 'set' ? o.op : undefined);
          sim.advanceTo(simTime(o.minute * MINUTE));
          model.evict();
          PLACES.forEach((facility, p) => {
            expect(facilities.read.isOpen(facility)).toBe(model.open[p]);
            for (const role of CAPACITY_ROLES) expect(facilities.read.occupancy(facility, role)).toBe(model.count(p, role));
          });
          expect(sim.checkInvariants()).toEqual([]);
        }
      }),
      {
        // Three people enter a place for two, so 'full' is always seen.
        examples: [[[0, 1, 2].map((who): [number, Op] => [1, { k: 'enter', who, place: 0, activity: 'sleep' }])]],
        numRuns: Math.max(20, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)),
      },
    );
    expect([...seen].sort()).toEqual(['admitted', 'closed', 'full', 'notEligible']);
  }, 60_000);
});
