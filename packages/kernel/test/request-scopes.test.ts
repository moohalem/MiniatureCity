/** Request scopes, the re-entrancy guard and the read-only context (Phase 1 PR 1, ADR-032). */
import { describe, expect, it } from 'vitest';
import { defineSchema, KernelError, OwnershipAudit, OwnershipViolation, ReadOnlyViolation, ReentrantRequest, StoreRegistry, type AuditMode } from '../src/index.js';

const row = <const N extends string>(name: N) => defineSchema({ name, version: 1, columns: { v: 'u32' } } as const);
const MODES: readonly AuditMode[] = ['always', 'off'];

/** Domains a, b, c (each with one single-row table; b also owns an arena), and `idle`. */
function fixture(mode: AuditMode = 'always') {
  const reg = new StoreRegistry();
  const mk = <const N extends string>(domain: string, store: N, order: number) => {
    const token = reg.registerDomain(domain, order);
    return { token, table: reg.createTable(token, row(store)) };
  };
  const a = mk('a', 'rowA', 0).table;
  const bd = mk('b', 'rowB', 1);
  const b = bd.table;
  const arena = reg.createArena(bd.token, 'arenaB', 'u32');
  const c = mk('c', 'rowC', 2).table;
  const idle = mk('idle', 'rowIdle', 3).table;
  const h = { a: a.alloc(), b: b.alloc(), c: c.alloc(), idle: idle.alloc() };
  arena.push([1, 2, 3]);
  reg.seal();
  const set = (t: { col(n: 'v'): { [i: number]: number } }, x: number): void => {
    t.col('v')[0] = x;
  };
  return { reg, a, b, c, idle, arena, h, set, audit: new OwnershipAudit(reg, mode) };
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a throw');
}

const owner = (e: unknown): unknown[] => {
  expect(e).toBeInstanceOf(OwnershipViolation);
  const v = e as OwnershipViolation;
  return [v.dispatcher, v.owner, v.store, v.column, v.scope];
};

describe('request scopes', () => {
  it('allows a two-deep request in which every owner writes its own stores', () => {
    const f = fixture();
    const r = f.audit.run('a', () => {
      f.set(f.a, 1);
      const inner = f.audit.request('b', () => {
        f.set(f.b, 2);
        const deepest = f.audit.request('c', () => {
          f.set(f.c, 3);
          return 'c';
        });
        f.set(f.b, 4);
        return `b${deepest}`;
      });
      f.set(f.a, 5);
      return `a${inner}`;
    });
    expect(r).toBe('abc');
    expect([f.audit.calls, f.audit.audited]).toEqual([1, 1]);
  });

  it('names the inner owner, store, column and scope path for an illegal write inside a request', () => {
    const f = fixture();
    const e = thrown(() => f.audit.run('a', () => f.audit.request('b', () => f.audit.request('c', () => f.set(f.idle, 1)))));
    expect(owner(e)).toEqual(['c', 'idle', 'rowIdle', 'v', ['a', 'b', 'c']]);
    expect((e as Error).message).toBe("ownership violation: 'c' changed idle.rowIdle.v (in request a > b > c)");
  });

  it("reports a request that writes its requester's stores", () => {
    const f = fixture();
    expect(owner(thrown(() => f.audit.run('a', () => f.audit.request('b', () => f.set(f.a, 1)))))).toEqual(['b', 'a', 'rowA', 'v', ['a', 'b']]);
  });

  it('still catches writes to domains that were not entered, before and after a request', () => {
    for (const before of [true, false]) {
      const f = fixture();
      const e = thrown(() =>
        f.audit.run('a', () => {
          if (before) f.set(f.c, 1);
          f.audit.request('b', () => f.set(f.b, 1));
          if (!before) f.set(f.c, 1);
        }),
      );
      expect(owner(e)).toEqual(['a', 'c', 'rowC', 'v', ['a']]);
      expect((e as Error).message).toBe("ownership violation: 'a' changed c.rowC.v");
    }
  });

  it('entered domains do not carry over to the next call or to a sibling request', () => {
    const f = fixture();
    f.audit.run('a', () => f.audit.request('b', () => f.set(f.b, 1)));
    expect(owner(thrown(() => f.audit.run('a', () => f.set(f.b, 2))))[1]).toBe('b');
    const e = thrown(() =>
      f.audit.run('a', () => {
        f.audit.request('b', () => f.set(f.b, 3));
        f.audit.request('c', () => f.set(f.b, 4));
      }),
    );
    expect(owner(e)).toEqual(['c', 'b', 'rowB', 'v', ['a', 'c']]);
  });

  it('misses a foreign write to a domain that the same call also enters (accepted limitation, ADR-032)', () => {
    const f = fixture();
    f.audit.run('a', () => {
      f.set(f.b, 1);
      f.audit.request('b', () => f.set(f.b, 2));
    });
    expect(f.b.col('v')[0]).toBe(2);
  });

  it("a requester that handles a request's failure keeps the owner's partial writes legal", () => {
    const f = fixture();
    const r = f.audit.run('a', () => {
      try {
        f.audit.request('b', () => {
          f.set(f.b, 1);
          throw new RangeError('refused');
        });
      } catch {
        return 'handled';
      }
      return 'unreachable';
    });
    expect(r).toBe('handled');
  });

  it('checks a request that throws: the violation wins and keeps the error as cause', () => {
    const f = fixture();
    const boom = new RangeError('boom');
    const illegal = thrown(() =>
      f.audit.run('a', () =>
        f.audit.request('b', () => {
          f.set(f.c, 1);
          throw boom;
        }),
      ),
    );
    expect(owner(illegal)).toEqual(['b', 'c', 'rowC', 'v', ['a', 'b']]);
    expect((illegal as Error).cause).toBe(boom);
    const legal = thrown(() =>
      f.audit.run('a', () =>
        f.audit.request('b', () => {
          f.set(f.b, 1);
          throw boom;
        }),
      ),
    );
    expect(legal).toBe(boom);
  });

  it.each(['directly', 'after a clean request', 'from a read'])('checks a later frame that rethrows a violation caught earlier in the call (%s)', (how) => {
    const f = fixture();
    const kept = f.c.col('v');
    let first: unknown;
    const e = thrown(() =>
      f.audit.run('a', () => {
        f.audit.request('c', () => f.set(f.c, 1)); // from here on the outer frame skips c
        first = thrown(() => f.audit.request('b', () => f.set(f.idle, 1)));
        if (how === 'after a clean request') f.audit.request('b', () => f.set(f.b, 1));
        const breach = (): never => {
          kept[0] = 9;
          throw first as Error;
        };
        if (how === 'from a read') f.audit.readOnly(breach);
        else f.audit.request('b', breach);
      }),
    );
    expect(owner(first)).toEqual(['b', 'idle', 'rowIdle', 'v', ['a', 'b']]);
    if (how === 'from a read') expect(e).toMatchObject({ name: 'ReadOnlyViolation', target: 'c.rowC.v' });
    else expect(owner(e)).toEqual(['b', 'c', 'rowC', 'v', ['a', 'b']]);
    expect((e as Error).cause).toBe(first);
  });

  it('checks an enclosing request that rethrows a violation after a nested request returned normally', () => {
    const f = fixture();
    let first: unknown;
    const e = thrown(() =>
      f.audit.run('a', () =>
        f.audit.request('b', () => {
          f.audit.request('c', () => {
            first = thrown(() => f.audit.request('idle', () => f.set(f.c, 1)));
          });
          f.set(f.a, 2);
          throw first as Error;
        }),
      ),
    );
    expect(owner(first)).toEqual(['idle', 'c', 'rowC', 'v', ['a', 'b', 'c', 'idle']]);
    expect(owner(e)).toEqual(['b', 'a', 'rowA', 'v', ['a', 'b']]);
    expect((e as Error).cause).toBe(first);
  });

  it('a caught violation still fails the call, also when it hid a second write from its frame', () => {
    const f = fixture();
    let first: unknown;
    const e = thrown(() =>
      f.audit.run('a', () => {
        f.audit.request('c', () => f.set(f.c, 1)); // from here on the outer frame skips c
        try {
          f.audit.request('b', () => {
            first = thrown(() => f.audit.request('idle', () => f.set(f.c, 2)));
            f.set(f.c, 3);
            throw first as Error;
          });
        } catch {
          return 'handled';
        }
        return 'unreachable';
      }),
    );
    expect(owner(first)).toEqual(['idle', 'c', 'rowC', 'v', ['a', 'b', 'idle']]);
    expect(e).toBe(first);
    expect(f.audit.run('a', () => 'clean')).toBe('clean'); // the next call starts afresh
  });

  it('a caught read-only violation fails the call; a write that was refused and handled does not', () => {
    const f = fixture();
    const kept = f.b.col('v');
    const swallow = (fn: () => unknown) => () => {
      try {
        fn();
      } catch {
        return 'handled';
      }
      return 'no error';
    };
    expect(thrown(() => f.audit.run('b', swallow(() => f.audit.readOnly(() => (kept[0] = 9)))))).toBeInstanceOf(ReadOnlyViolation);
    expect(f.audit.run('b', swallow(() => f.audit.readOnly(() => f.b.alloc())))).toBe('handled');
  });

  it('refuses a request outside run', () => {
    const f = fixture();
    expect(thrown(() => f.audit.request('b', () => 1))).toMatchObject({ name: 'KernelError', code: 'state' });
  });
});

describe('re-entrancy', () => {
  // `sampleEvery: 2` audits call 1 and samples call 2 out; the second round below covers it.
  it.each<[string, AuditMode]>([
    ['always', 'always'],
    ['off', 'off'],
    ['sampled', { sampleEvery: 2 }],
  ])('refuses any domain on the chain, the dispatcher included (%s)', (_, mode) => {
    const f = fixture(mode);
    for (let round = 0; round < 2; round++) {
      const self = thrown(() => f.audit.run('a', () => f.audit.request('a', () => 1)));
      expect(self).toBeInstanceOf(ReentrantRequest);
      expect(self).toBeInstanceOf(KernelError);
      expect(self).toMatchObject({ code: 'state', target: 'a', scope: ['a'] });
      f.audit.run('idle', () => 0); // shift the sampling phase between rounds
      const deep = thrown(() => f.audit.run('a', () => f.audit.request('b', () => f.audit.request('c', () => f.audit.request('b', () => 1)))));
      expect(deep).toMatchObject({ name: 'ReentrantRequest', target: 'b', scope: ['a', 'b', 'c'] });
      expect((deep as Error).message).toBe("reentrant request: 'b' is already active (in a > b > c)");
    }
    // The chain unwound: the same domains can be entered again, one after the other.
    expect(f.audit.run('b', () => f.audit.request('a', () => 1) + f.audit.request('a', () => 2))).toBe(3);
  });
});

describe('read-only context', () => {
  it.each(MODES)('every owner write entry point refuses, and reads work (audit %s)', (mode) => {
    const f = fixture(mode);
    const attempts: [string, string, () => unknown][] = [
      ['alloc', 'rowB', () => f.b.alloc()],
      ['free', 'rowB', () => f.b.free(f.h.b)],
      ['col', 'rowB', () => f.b.col('v')],
      ['push', 'arenaB', () => f.arena.push([1])],
      ['release', 'arenaB', () => f.arena.release(0, 3)],
      ['set', 'arenaB', () => f.arena.set(0, 0, 9)],
      ['data', 'arenaB', () => f.arena.data],
    ];
    for (const [operation, target, attempt] of attempts) {
      const e = thrown(() => f.audit.run('b', () => f.audit.readOnly(attempt)));
      expect(e).toBeInstanceOf(ReadOnlyViolation);
      expect(e).toMatchObject({ code: 'state', operation, target });
      expect(f.reg.readOnly).toBe(false);
    }
    const read = f.audit.run('b', () => f.audit.readOnly(() => [f.b.view().col('v').get(0), f.b.count, f.arena.get(0, 1), f.reg.readOnly]));
    expect(read).toEqual([0, 1, 2, true]);
    f.set(f.b, 7); // writable again
    expect(f.b.view().col('v').get(0)).toBe(7);
  });

  it('nests, and refuses an unbalanced exit', () => {
    const f = fixture('off');
    f.audit.readOnly(() => {
      f.audit.readOnly(() => 1);
      expect(f.reg.readOnly).toBe(true);
    });
    expect(f.reg.readOnly).toBe(false);
    expect(() => f.reg.exitReadOnly()).toThrow(KernelError);
  });

  it("'always' reports a write through a retained array, the owner's own store included", () => {
    for (const dispatcher of ['b', 'a']) {
      const f = fixture();
      const kept = f.b.col('v');
      const e = thrown(() => f.audit.run(dispatcher, () => f.audit.readOnly(() => (kept[0] = 9))));
      expect(e).toBeInstanceOf(ReadOnlyViolation);
      expect(e).toMatchObject({ operation: 'write', target: 'b.rowB.v' });
      expect((e as Error).cause).toBeUndefined();
    }
  });

  it("'always' also covers a read outside run", () => {
    const f = fixture();
    const kept = f.b.col('v');
    expect(thrown(() => f.audit.readOnly(() => (kept[0] = 9)))).toBeInstanceOf(ReadOnlyViolation);
  });

  it('checks a read that throws: a write wins with the error as cause, else the error is unchanged', () => {
    const f = fixture();
    const kept = f.b.col('v');
    const boom = new RangeError('boom');
    const wrote = thrown(() =>
      f.audit.run('b', () =>
        f.audit.readOnly(() => {
          kept[0] = 9;
          throw boom;
        }),
      ),
    );
    expect(wrote).toBeInstanceOf(ReadOnlyViolation);
    expect((wrote as Error).cause).toBe(boom);
    expect(f.reg.readOnly).toBe(false);
    const clean = thrown(() =>
      f.audit.run('b', () =>
        f.audit.readOnly(() => {
          throw boom;
        }),
      ),
    );
    expect(clean).toBe(boom);
    expect(f.reg.readOnly).toBe(false);
  });

  it('a violation raised by an inner frame is not re-attributed by the frames around it', () => {
    const f = fixture();
    const kept = f.c.col('v');
    const read = thrown(() => f.audit.run('a', () => f.audit.request('b', () => f.audit.readOnly(() => (kept[0] = 9)))));
    expect(read).toBeInstanceOf(ReadOnlyViolation);
    expect(read).toMatchObject({ target: 'c.rowC.v' });
  });

  it("'off' does not see a write through a retained array (accepted limitation, D12)", () => {
    const f = fixture('off');
    const kept = f.b.col('v');
    f.audit.run('b', () => f.audit.readOnly(() => (kept[0] = 9)));
    expect(f.b.view().col('v').get(0)).toBe(9);
  });
});

describe('sampling', () => {
  it('one decision per run covers its nested frames; calls and audited count runs only', () => {
    const f = fixture({ sampleEvery: 2 });
    const kept = f.b.col('v');
    const nested = (x: number) => () => f.audit.request('b', () => f.set(f.c, x));
    const reading = (x: number) => () => f.audit.readOnly(() => (kept[0] = x));
    expect(thrown(() => f.audit.run('a', nested(1)))).toBeInstanceOf(OwnershipViolation);
    f.audit.run('a', nested(2)); // sampled out
    expect(thrown(() => f.audit.run('a', reading(3)))).toBeInstanceOf(ReadOnlyViolation);
    f.audit.run('a', reading(4)); // sampled out
    expect([f.audit.calls, f.audit.audited]).toEqual([4, 2]);
  });
});
