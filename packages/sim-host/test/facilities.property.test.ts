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
const { district } = pack.sections;
/** The types of the district, and one facility of each. */
const facilityTypes = pack.sections.facilityTypes.filter((t) => district.facilities.some((f) => f.type === t.id));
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
  /** For the longest list of actions, and half an hour. */
  readonly hours = facilityTypes.map((t) => openMinutes(t.hours, 11));
  readonly staffed = facilityTypes.map((t) => t.capacity.staff > 0);
  readonly open = this.hours.map((h, p) => h[0]! && !this.staffed[p]);
  /** Closed by command, until its hours begin or end. */
  readonly shut = this.hours.map(() => false);
  readonly at: ({ place: number; role: CapacityRole } | undefined)[] = Array.from({ length: TRAVELLERS }, () => undefined);
  minute = 0;

  count(place: number, role: CapacityRole): number {
    return this.at.filter((a) => a?.place === place && a.role === role).length;
  }
  enter(who: number, place: number, activity: string): EntryResult {
    const type = facilityTypes[place]!;
    const role = type.activities[activity];
    if (role === undefined) return 'notEligible';
    const hours = this.hours[place]!;
    const early = role === 'staff' && !this.shut[place] && (hours[this.minute]! || hours[this.minute + 30]!);
    if (!this.open[place] && !early) return 'closed';
    if (this.count(place, role) >= type.capacity[role]) return 'full';
    this.at[who] = { place, role };
    if (hours[this.minute]! && role === 'staff') this.open[place] = true;
    return 'admitted';
  }
  /** Moves to `minute`. A command that takes effect then comes before the hours. */
  advance(minute: number, command?: Extract<Op, { k: 'set' }>): void {
    while (this.minute < minute) {
      this.minute += 1;
      if (this.minute === minute && command !== undefined && facilityTypes[command.place]!.hours !== 'always') {
        this.change(command.place, command.open);
        this.shut[command.place] = !command.open;
      }
      this.hours.forEach((h, p) => {
        if (h[this.minute] === h[this.minute - 1]) return;
        this.shut[p] = false;
        // Open already by command, or somebody of the staff is waiting inside.
        this.change(p, h[this.minute]! && (this.open[p]! || !this.staffed[p] || this.count(p, 'staff') > 0));
      });
    }
  }
  /** Everybody leaves an open place that closes. */
  change(place: number, open: boolean): void {
    if (this.open[place] && !open) {
      this.at.forEach((a, i) => {
        if (a?.place === place) this.at[i] = undefined;
      });
    }
    this.open[place] = open;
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
