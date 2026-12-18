/**
 * Synthetic 50k-row stores (PHASE_0_PLAN T6.2): a domain with no events whose tables hold every
 * column type and an arena, filled deterministically from the seed. For performance and snapshot
 * tests (and as a foreign store for ownership-audit tests). Test-only.
 */
import { defineSchema, rand, streamId, type Table, type Arena } from '@cityscape/kernel';
import type { DomainModule } from '@cityscape/sim-host';

export const SYNTHETIC_ROW = defineSchema({
  name: 'synRow',
  version: 1,
  columns: { a8: 'u8', a16: 'u16', a32: 'u32', s32: 'i32', f: 'f64', ref: 'handle' },
} as const);

const S_FILL = streamId(0x5e_ed);

export interface SyntheticOptions {
  readonly rows?: number;
  readonly name?: string;
  readonly order?: number;
}

export interface SyntheticDomain extends DomainModule {
  readonly rows: number;
  /** Available after `register`; tests may write through it to provoke ownership violations. */
  readonly table: Table<typeof SYNTHETIC_ROW, string>;
  readonly arena: Arena<'u32', string>;
}

export function createSyntheticDomain(opts: SyntheticOptions = {}): SyntheticDomain {
  const rows = opts.rows ?? 50_000;
  let table!: Table<typeof SYNTHETIC_ROW, string>;
  let arena!: Arena<'u32', string>;
  let seed = 0;
  return {
    name: opts.name ?? 'synthetic',
    order: opts.order ?? 900,
    rows,
    get table() {
      return table;
    },
    get arena() {
      return arena;
    },
    register(ctx) {
      seed = ctx.config.seed;
      table = ctx.createTable(SYNTHETIC_ROW, { initialCapacity: rows });
      arena = ctx.createArena('synBlocks', 'u32', { initialCapacity: rows });
    },
    init() {
      for (let r = 0; r < rows; r++) {
        const h = table.alloc();
        const i = table.index(h);
        const v = (c: number): number => rand(seed, S_FILL, r, c);
        table.col('a8')[i] = Math.floor(v(0) * 256);
        table.col('a16')[i] = Math.floor(v(1) * 65_536);
        table.col('a32')[i] = Math.floor(v(2) * 4_294_967_296);
        table.col('s32')[i] = Math.floor(v(3) * 4_294_967_296) - 2_147_483_648;
        table.col('f')[i] = v(4) * 1e6 - 5e5;
        table.col('ref')[i] = h;
      }
      // Free every 7th row so the free list and generations are non-trivial.
      for (let r = 0; r < rows; r += 7) table.free(table.col('ref')[r] as never);
      for (let b = 0; b < Math.floor(rows / 10); b++) {
        const len = 1 + Math.floor(rand(seed, S_FILL, b, 9) * 8);
        const block: number[] = [];
        for (let k = 0; k < len; k++) block.push(Math.floor(rand(seed, S_FILL, b, 10 + k) * 1e9));
        arena.push(block);
      }
    },
    checkInvariants: () => [...table.checkInvariants(), ...arena.checkInvariants()],
  };
}
