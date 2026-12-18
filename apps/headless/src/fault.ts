/**
 * Debug fault injection (`--inject t:store.column[@row]`): adds 1 to one cell of a table at the
 * owning domain's first event at or after game ms `t`. It exists to create a divergence whose time,
 * domain, store and column are known, so `verify` and `tools/determinism-diff` can be checked
 * against it. The write happens inside the owner's own dispatch, so ownership rules hold; nothing
 * else about the run changes (same config, same hashes until the write).
 */
import type { DomainModule, RegisterContext } from '@cityscape/sim-host';
import { UsageError } from './errors.js';

export interface FaultSpec {
  /** Original text (for `reproduce` arguments). */
  readonly text: string;
  readonly at: number;
  readonly store: string;
  readonly column: string;
  readonly row: number;
}

export interface Fault {
  readonly spec: FaultSpec;
  /** Domain that owns the store (once registered). */
  readonly domain: string | undefined;
  /** Game time of the event the write happened in (undefined: not yet / never). */
  readonly firedAt: number | undefined;
}

const FAULT = /^(\d+):([a-z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)(?:@(\d+))?$/;

export function parseFault(text: string): FaultSpec {
  const m = FAULT.exec(text);
  if (m === null) throw new UsageError(`--inject must look like <game ms>:<store>.<column>[@<row>]: '${text}'`);
  const at = Number(m[1]);
  const row = m[4] === undefined ? 0 : Number(m[4]);
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(row)) throw new UsageError(`--inject numbers out of range: '${text}'`);
  return { text, at, store: m[2] ?? '', column: m[3] ?? '', row };
}

interface MutableCells {
  [i: number]: number;
  readonly length: number;
}
interface TableLike {
  readonly highWater: number;
  readonly schema: { readonly columns: Readonly<Record<string, unknown>> };
  col(name: string): MutableCells;
}

/** Wraps `modules` so the fault fires once; the returned `fault` reports where and when it did. */
export function injectFault(modules: readonly DomainModule[], spec: FaultSpec, opts: { firedAt?: number | undefined } = {}): { modules: DomainModule[]; fault: Fault } {
  // `firedAt`: the fault already fired before a snapshot this run is restored from (do not repeat it).
  const state: { domain: string | undefined; firedAt: number | undefined; table: TableLike | undefined } = { domain: undefined, firedAt: opts.firedAt, table: undefined };
  const wrapped = modules.map((m): DomainModule => ({
    name: m.name,
    order: m.order,
    ...(m.requires === undefined ? {} : { requires: m.requires }),
    register(ctx: RegisterContext): void {
      const own = { owns: false };
      m.register({
        ...ctx,
        createTable: (schema, opts) => {
          const t = ctx.createTable(schema, opts);
          if (schema.name === spec.store) {
            if (!(spec.column in schema.columns)) throw new UsageError(`--inject: table '${spec.store}' has no column '${spec.column}'`);
            state.table = t as unknown as TableLike;
            state.domain = ctx.domain;
            own.owns = true;
          }
          return t;
        },
        events: (set, handler) =>
          ctx.events(set, (e) => {
            if (own.owns && state.firedAt === undefined && e.time >= spec.at && state.table !== undefined) {
              const t = state.table;
              if (spec.row >= t.highWater) throw new UsageError(`--inject: row ${spec.row} is beyond the table's ${t.highWater} rows`);
              const col = t.col(spec.column);
              col[spec.row] = (col[spec.row] ?? 0) + 1;
              state.firedAt = e.time;
            }
            handler(e);
          }),
      });
    },
    init: (c) => m.init(c),
    checkInvariants: (c) => m.checkInvariants(c),
    ...(m.extraChunks === undefined ? {} : { extraChunks: () => m.extraChunks?.() ?? [] }),
  }));
  const fault: Fault = {
    spec,
    get domain() {
      return state.domain;
    },
    get firedAt() {
      return state.firedAt;
    },
  };
  return { modules: wrapped, fault };
}
