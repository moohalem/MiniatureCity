/** Random entries, exits, queues and manual openings and closings, against a plain model of the rules (P2). */
import type { EntryResult } from '@cityscape/facilities';
import { MINUTE, simTime } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole } from '@cityscape/world';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCity, editedCore, errorCode, openMinutes } from './city-support.js';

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

type Op = { k: 'enter'; who: number; place: number; activity: string } | { k: 'leave'; who: number } | { k: 'join'; who: number; place: number } | { k: 'set'; place: number; open: boolean };
const who = fc.nat({ max: TRAVELLERS - 1 });
const CAFE = facilityTypes.findIndex((t) => t.id === 'cafe');
/** Often the same one, so that people wait there. */
const place = fc.oneof(fc.constant(CAFE), fc.nat({ max: PLACES.length - 1 }));
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ k: fc.constant('enter' as const), who, place, activity: fc.constantFrom('sleep', 'eat', 'relax', 'study', 'work', 'shop') }) },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('join' as const), who, place }) },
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
  /** Who waits in front of each place, in order. */
  readonly queues: number[][] = this.hours.map(() => []);
  minute = 0;

  /** Goes away from wherever they are or wait. */
  leave(who: number): void {
    this.at[who] = undefined;
    this.queues.forEach((queue, p) => (this.queues[p] = queue.filter((w) => w !== who)));
  }
  join(who: number, place: number): string {
    const room = facilityTypes[place]!.capacity.visitor;
    if (!this.open[place] || room === 0 || (this.queues[place]!.length === 0 && this.count(place, 'visitor') < room)) return 'state';
    this.queues[place]!.push(who);
    return 'no error';
  }
  /** Whoever is first goes in as soon as there is room. */
  settle(): void {
    this.queues.forEach((queue, place) => {
      while (queue.length > 0 && this.count(place, 'visitor') < facilityTypes[place]!.capacity.visitor) this.at[queue.shift()!] = { place, role: 'visitor' };
    });
  }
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
    if (this.count(place, role) >= type.capacity[role] || (role === 'visitor' && this.queues[place]!.length > 0)) return 'full';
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
      this.queues[place] = [];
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
        const { sim, facilities } = createCity(pack, (f) => ({
          onFree: (who, facility) => {
            // The first of two messages can already have let them in.
            const visit = Object.entries(facilityTypes[PLACES.indexOf(facility)]!.activities).find(([, role]) => role === 'visitor')![0];
            if (f.read.waitsAt(who) === facility) expect(f.request.requestEntry(who, facility, visit)).toBe('admitted');
          },
          steps: ops.map((o) => [
            o.minute * MINUTE,
            () => {
              if (o.op.k === 'set') return;
              const { who } = o.op;
              const inside = model.at[who] !== undefined;
              if (inside) f.request.leave(who);
              if (f.read.waitsAt(who) !== undefined) f.request.leaveQueue(who);
              model.leave(who);
              if (o.op.k === 'join') {
                const answer = errorCode(() => f.request.joinQueue(who, PLACES[o.op.k === 'join' ? o.op.place : 0]!));
                expect(answer).toBe(model.join(who, o.op.place));
                if (answer === 'no error') seen.add('queued');
              }
              if (o.op.k === 'enter') {
                const answer = f.request.requestEntry(who, PLACES[o.op.place]!, o.op.activity);
                expect(answer).toBe(model.enter(who, o.op.place, o.op.activity));
                seen.add(answer);
              }
            },
          ]),
        }));
        for (const o of ops) {
          sim.advanceTo(simTime(o.minute * MINUTE - 1));
          if (o.op.k === 'set') sim.submit({ k: 'setFacilityOpen', facility: PLACES[o.op.place]!, open: o.op.open });
          model.advance(o.minute, o.op.k === 'set' ? o.op : undefined);
          sim.advanceTo(simTime(o.minute * MINUTE));
          model.settle();
          PLACES.forEach((facility, p) => {
            expect(facilities.read.isOpen(facility)).toBe(model.open[p]);
            for (const role of CAPACITY_ROLES) expect(facilities.read.occupancy(facility, role)).toBe(model.count(p, role));
            expect(facilities.read.waiting(facility)).toBe(model.queues[p]!.length);
          });
          model.at.forEach((a, w) => expect(facilities.read.placeOf(w)).toBe(a && PLACES[a.place]));
          expect(sim.checkInvariants()).toEqual([]);
        }
      }),
      {
        examples: [
          // Three people enter a place for two, so 'full' is always seen.
          [[0, 1, 2].map((who): [number, Op] => [1, { k: 'enter', who, place: 0, activity: 'sleep' }])],
          // Two eat, and four wait. One of these gives up, one goes in, and one is overtaken by nobody. Then the café closes.
          [([
            { k: 'set', place: CAFE, open: true },
            ...[0, 1].map((who) => ({ k: 'enter', who, place: CAFE, activity: 'eat' })),
            ...[2, 3, 4, 5].map((who) => ({ k: 'join', who, place: CAFE })),
            { k: 'leave', who: 3 },
            { k: 'enter', who: 0, place: CAFE, activity: 'eat' },
            { k: 'leave', who: 5 },
            { k: 'set', place: CAFE, open: false },
          ] as Op[]).map((o): [number, Op] => [1, o])],
        ],
        numRuns: Math.max(20, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)),
      },
    );
    expect([...seen].sort()).toEqual(['admitted', 'closed', 'full', 'notEligible', 'queued']);
  }, 60_000);
});
