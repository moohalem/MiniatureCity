import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DetMap, HandleSet, IntQueue, makeHandle, type Handle } from '../src/index.js';

type MapOp = { op: 'set'; k: number; v: number } | { op: 'del'; k: number };
const mapOps = fc.array(
  fc.oneof(
    fc.record({ op: fc.constant('set' as const), k: fc.integer({ min: 0, max: 20 }), v: fc.integer() }),
    fc.record({ op: fc.constant('del' as const), k: fc.integer({ min: 0, max: 20 }) }),
  ),
  { maxLength: 200 },
);

describe('collections (property, SIMULATION §7.2)', () => {
  it('DetMap order equals a reference model: insertion order, set keeps position, delete forgets it', () => {
    fc.assert(
      fc.property(mapOps, (ops: MapOp[]) => {
        const m = new DetMap<number, number>();
        const model: [number, number][] = [];
        for (const o of ops) {
          const at = model.findIndex(([k]) => k === o.k);
          if (o.op === 'set') {
            m.set(o.k, o.v);
            if (at >= 0) model[at] = [o.k, o.v];
            else model.push([o.k, o.v]);
          } else {
            m.delete(o.k);
            if (at >= 0) model.splice(at, 1);
          }
        }
        expect([...m]).toEqual(model);
      }),
    );
  });

  it('DetMap iteration is a pure function of the operation sequence', () => {
    fc.assert(
      fc.property(mapOps, (ops: MapOp[]) => {
        const run = () => {
          const m = new DetMap<number, number>();
          for (const o of ops) if (o.op === 'set') m.set(o.k, o.v); else m.delete(o.k);
          return [...m];
        };
        expect(run()).toEqual(run());
      }),
    );
  });

  it('HandleSet iteration depends only on membership, not on insertion/deletion history', () => {
    const slots = fc.uniqueArray(fc.integer({ min: 0, max: 5000 }), { maxLength: 80 });
    fc.assert(
      fc.property(slots, fc.array(fc.integer({ min: 0, max: 5000 }), { maxLength: 80 }), fc.integer(), (members, noise, seed) => {
        const gen = (i: number) => (i * 7 + 3) & 0xff;
        const h = (i: number) => makeHandle<'x'>(i, gen(i));
        // history A: add members in the given order
        const a = new HandleSet<'x'>();
        for (const i of members) a.add(h(i));
        // history B: add noise, then members in a shuffled order, then remove the noise
        const b = new HandleSet<'x'>(4);
        const noiseOnly = noise.filter((i) => !members.includes(i));
        for (const i of noiseOnly) b.add(h(i));
        const shuffled = [...members].sort((x, y) => ((x * 2654435761 + seed) >>> 0) - ((y * 2654435761 + seed) >>> 0) || x - y);
        for (const i of shuffled) b.add(h(i));
        for (const i of noiseOnly) b.delete(h(i));
        const expected: Handle<'x'>[] = [...members].sort((x, y) => x - y).map(h);
        expect(a.toArray()).toEqual(expected);
        expect(b.toArray()).toEqual(expected);
        expect([a.size, b.size]).toEqual([members.length, members.length]);
      }),
    );
  });

  it('IntQueue behaves like an array FIFO', () => {
    const ops = fc.array(fc.oneof(fc.integer({ min: -1e12, max: 1e12 }), fc.constant('shift' as const)), { maxLength: 300 });
    fc.assert(
      fc.property(ops, (seq) => {
        const q = new IntQueue(2);
        const model: number[] = [];
        for (const o of seq) {
          if (o === 'shift') {
            if (model.length > 0) expect(q.shift()).toBe(model.shift());
          } else {
            q.push(o);
            model.push(o);
          }
          expect(q.size).toBe(model.length);
        }
        expect(q.toArray()).toEqual(model);
      }),
    );
  });
});
