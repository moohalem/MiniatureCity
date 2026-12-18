/**
 * Bench-only domain modules (G0, PHASE_0_PLAN §7.1).
 *
 * - `createChainDomain(n, gap)`: `n` no-op events at distinct times `gap` ms apart, each scheduling
 *   the next, so the scheduler stays tiny and `advanceTo` measures per-instant loop overhead.
 * - `createWideDomain(rows)`: stores sized like a 50k-citizen city (≈ 25–30 MB raw at 50k rows): one
 *   table of 40 columns (24 f64 + 16 u32) and two arenas (u32 ≈ 60 per row, f64 ≈ 10 per row),
 *   filled from the keyed RNG so every run has the same bytes.
 */
import { eventKinds } from '@cityscape/contracts';
import { defineSchema, rand, simTime, streamId, type Arena, type ColumnType, type ScheduledEvent, type Table, type TableSchema } from '@cityscape/kernel';
import type { DomainModule, DomainScheduler } from '@cityscape/sim-host';

const CHAIN_EVENTS = eventKinds('chain', { step: 1 });

export function createChainDomain(n: number, gap: number): DomainModule & { readonly fired: () => number } {
  if (!(Number.isSafeInteger(n) && n >= 1 && Number.isSafeInteger(gap) && gap >= 1)) throw new RangeError('chain: n and gap must be positive integers');
  let sched!: DomainScheduler;
  let fired = 0;
  return {
    name: 'chain',
    order: 10,
    fired: () => fired,
    register(ctx) {
      sched = ctx.scheduler;
      ctx.events(CHAIN_EVENTS as never, (e: ScheduledEvent) => {
        fired += 1;
        if (e.arg + 1 < n) sched.schedule(simTime(e.time + gap), CHAIN_EVENTS.ids.step, 0, e.arg + 1);
      });
    },
    init() {
      sched.schedule(simTime(gap), CHAIN_EVENTS.ids.step, 0, 0);
    },
    checkInvariants: () => [],
  };
}

const F64_COLUMNS = 24;
const U32_COLUMNS = 16;
const columns: Record<string, ColumnType> = {};
for (let i = 0; i < F64_COLUMNS; i++) columns[`f${i}`] = 'f64';
for (let i = 0; i < U32_COLUMNS; i++) columns[`u${i}`] = 'u32';

export const WIDE_ROW: TableSchema = defineSchema({ name: 'wideRow', version: 1, columns });

const S_WIDE = streamId(0xbe_c0);

/** Raw bytes the wide stores hold for `rows` rows (table columns + arena payloads). */
export const wideRawBytes = (rows: number): number => rows * (F64_COLUMNS * 8 + U32_COLUMNS * 4) + rows * 60 * 4 + rows * 10 * 8;

export function createWideDomain(rows: number): DomainModule {
  if (!(Number.isSafeInteger(rows) && rows >= 1)) throw new RangeError('wide: rows must be a positive integer');
  let table!: Table<TableSchema, string>;
  let links!: Arena<'u32', string>;
  let samples!: Arena<'f64', string>;
  let seed = 0;
  return {
    name: 'wide',
    order: 20,
    register(ctx) {
      seed = ctx.config.seed;
      table = ctx.createTable(WIDE_ROW, { initialCapacity: rows });
      links = ctx.createArena('wideLinks', 'u32', { initialCapacity: rows * 60 });
      samples = ctx.createArena('wideSamples', 'f64', { initialCapacity: rows * 10 });
    },
    init() {
      const cols = Object.keys(columns).map((name) => table.col(name as never) as unknown as Float64Array | Uint32Array);
      for (let r = 0; r < rows; r++) {
        const i = table.index(table.alloc());
        for (let c = 0; c < cols.length; c++) {
          const v = rand(seed, S_WIDE, r, c);
          (cols[c] as Float64Array | Uint32Array)[i] = c < F64_COLUMNS ? v * 1e6 : Math.floor(v * 4_294_967_296);
        }
      }
      const block = new Uint32Array(60);
      const fblock = new Float64Array(10);
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < 60; k++) block[k] = Math.floor(rand(seed, S_WIDE, r, 100 + k) * 4_294_967_296);
        links.push(block);
        for (let k = 0; k < 10; k++) fblock[k] = rand(seed, S_WIDE, r, 200 + k);
        samples.push(fblock);
      }
    },
    checkInvariants: () => [...table.checkInvariants(), ...links.checkInvariants(), ...samples.checkInvariants()],
  };
}
