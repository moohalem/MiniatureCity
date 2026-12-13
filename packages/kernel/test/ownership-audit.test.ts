import { describe, expect, it } from 'vitest';
import {
  defineSchema,
  KernelError,
  OwnershipAudit,
  OwnershipViolation,
  StoreRegistry,
  type Arena,
  type Table,
} from '../src/index.js';

/** Fixture: two domains; `rogue` gets hold of `alpha`'s owner Table (which it must never have). */
const AGENT = defineSchema({ name: 'agent', version: 1, columns: { energy: 'f64', pings: 'u32' } } as const);
const NOTE = defineSchema({ name: 'note', version: 1, columns: { n: 'u32' } } as const);

function fixture() {
  const reg = new StoreRegistry();
  const alpha = reg.registerDomain('alpha', 0);
  const rogue = reg.registerDomain('rogue', 1);
  const agents: Table<typeof AGENT, 'alpha'> = reg.createTable(alpha, AGENT);
  const paths: Arena<'u32', 'alpha'> = reg.createArena(alpha, 'paths', 'u32');
  const notes = reg.createTable(rogue, NOTE);
  const h = agents.alloc();
  paths.push([1, 2, 3]);
  reg.seal();
  return { reg, agents, paths, notes, h };
}

function violation(fn: () => unknown): OwnershipViolation | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof OwnershipViolation) return e;
    throw e;
  }
  return undefined;
}

describe('OwnershipAudit', () => {
  it('throws OwnershipViolation on a foreign write to a column, naming store and column', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'always');
    const v = violation(() =>
      audit.run('rogue', () => {
        f.agents.col('pings')[f.agents.index(f.h)] = 1;
      }),
    );
    expect(v).toBeInstanceOf(OwnershipViolation);
    expect([v?.dispatcher, v?.owner, v?.store, v?.column]).toEqual(['rogue', 'alpha', 'agent', 'pings']);
    expect(v?.message).toBe("ownership violation: 'rogue' changed alpha.agent.pings");
  });

  it('detects foreign structural changes (alloc/free) and arena writes', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'always');
    expect(violation(() => audit.run('rogue', () => f.agents.alloc()))?.store).toBe('agent');
    const g = fixture();
    const audit2 = new OwnershipAudit(g.reg, 'always');
    expect(violation(() => audit2.run('rogue', () => g.paths.set(0, 1, 9)))?.store).toBe('paths');
  });

  it('allows the owner to write its own stores and anyone to read', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'always');
    const r = audit.run('alpha', () => {
      f.agents.col('energy')[f.agents.index(f.h)] = 2.5;
      f.paths.push([4]);
      return 'ok';
    });
    expect(r).toBe('ok');
    const read = audit.run('rogue', () => {
      const n = f.notes.alloc(); // rogue writes its own store
      f.notes.col('n')[f.notes.index(n)] = 1;
      return f.reg.table<typeof AGENT>('agent').col('energy').get(0);
    });
    expect(read).toBe(2.5);
    expect([audit.calls, audit.audited]).toEqual([2, 2]);
  });

  it('treats an unknown dispatcher (e.g. the kernel) as foreign to every store', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'always');
    expect(violation(() => audit.run('kernel', () => f.notes.alloc()))?.owner).toBe('rogue');
  });

  it('samples deterministically: calls 1, N+1, 2N+1, ... are audited', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, { sampleEvery: 3 });
    const caught: boolean[] = [];
    for (let k = 0; k < 7; k++) {
      caught.push(
        violation(() =>
          audit.run('rogue', () => {
            f.agents.col('pings')[0] = k + 100;
          }),
        ) !== undefined,
      );
    }
    expect(caught).toEqual([true, false, false, true, false, false, true]);
    expect([audit.calls, audit.audited]).toEqual([7, 3]);
  });

  it("'off' never audits and returns the handler's result", () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'off');
    expect(audit.run('rogue', () => (f.agents.col('pings')[0] = 5))).toBe(5);
    expect([audit.calls, audit.audited]).toEqual([1, 0]);
  });

  it('lets a handler exception propagate unchanged', () => {
    const f = fixture();
    const audit = new OwnershipAudit(f.reg, 'always');
    expect(() =>
      audit.run('rogue', () => {
        throw new RangeError('boom');
      }),
    ).toThrow(RangeError);
  });

  it('validates the mode and needs a sealed registry', () => {
    const f = fixture();
    for (const n of [0, -1, 1.5, Number.NaN]) {
      expect(() => new OwnershipAudit(f.reg, { sampleEvery: n })).toThrow(KernelError);
    }
    const open = new StoreRegistry();
    open.registerDomain('alpha', 0);
    expect(() => new OwnershipAudit(open, 'always').run('alpha', () => 1)).toThrow(KernelError);
  });
});
