/**
 * The store registry (PHASE_0_PLAN.md §4.2): issues owner tokens, creates tables and arenas, and
 * fixes the order in which stores are hashed, audited and (from PR E) snapshotted.
 *
 * Lifecycle: `open` (domains and stores may be registered) → `sealed` (the set of stores and their
 * order are fixed; hashing and auditing are available). Rows can be allocated in either phase.
 * Registration after `seal()` and hashing before it throw `KernelError('state')`.
 *
 * Order: domains by `(order, name)` (name compared by UTF-16 code units, a total order), then each
 * domain's stores in registration order. Domain names and store names are unique in a registry.
 */
import { DetMap } from '../collections/det-map.js';
import { KernelError, requireRange } from '../errors.js';
import { PooledArena, type Arena, type ArenaOptions, type ArenaType, type ReadonlyArena } from './arena.js';
import { mintOwnerToken, ReadOnlyScope, type OwnerToken } from './ownership.js';
import type { StoreSegments } from './segments.js';
import { SoaTable, type ReadonlyTable, type Table, type TableOptions, type TableSchema } from './table.js';
import { NAME_PATTERN } from './column.js';

export interface RegisteredStore {
  /** Position of the owning domain in registry order. */
  readonly domainId: number;
  /** Position of the store within its domain, in registration order. */
  readonly storeId: number;
  readonly kind: 'table' | 'arena';
  readonly store: StoreSegments;
}

interface DomainEntry {
  readonly name: string;
  readonly order: number;
  readonly token: OwnerToken<string>;
  readonly stores: StoreSegments[];
  readonly kinds: ('table' | 'arena')[];
}

export class StoreRegistry {
  readonly #domains = new DetMap<string, DomainEntry>();
  readonly #storeOwner = new DetMap<string, string>();
  readonly #tableViews = new DetMap<string, ReadonlyTable<TableSchema>>();
  readonly #arenaViews = new DetMap<string, ReadonlyArena>();
  readonly #readOnly = new ReadOnlyScope();
  #sealed = false;
  #ordered: readonly RegisteredStore[] = [];
  #domainOrder: readonly string[] = [];

  get sealed(): boolean {
    return this.#sealed;
  }

  /** True while a read port or query runs: owner write entry points throw `ReadOnlyViolation`. */
  get readOnly(): boolean {
    return this.#readOnly.depth !== 0;
  }

  /** Enters the read-only context (nests). Pair with `exitReadOnly` in a `finally`. */
  enterReadOnly(): void {
    this.#readOnly.depth += 1;
  }

  exitReadOnly(): void {
    if (this.#readOnly.depth === 0) throw new KernelError('state', 'exitReadOnly without enterReadOnly');
    this.#readOnly.depth -= 1;
  }

  /** Registers a domain and returns its owner token. One token per domain, issued once. */
  registerDomain<D extends string>(name: D, order: number): OwnerToken<D> {
    this.#requireOpen();
    requireRange(NAME_PATTERN.test(name), `invalid domain name: '${name}'`);
    requireRange(Number.isSafeInteger(order), `domain order must be a safe integer: ${order}`);
    if (this.#domains.has(name)) throw new KernelError('state', `domain '${name}' is already registered`);
    const token = mintOwnerToken(name);
    this.#domains.set(name, { name, order, token, stores: [], kinds: [] });
    return token;
  }

  createTable<D extends string, const S extends TableSchema>(token: OwnerToken<D>, schema: S, opts?: TableOptions): Table<S, D> {
    const d = this.#entry(token);
    const t = new SoaTable<S, D>(token.domain, schema, opts, this.#readOnly);
    this.#add(d, t, 'table');
    this.#tableViews.set(t.name, t.view() as unknown as ReadonlyTable<TableSchema>);
    return t;
  }

  createArena<D extends string, T extends ArenaType>(token: OwnerToken<D>, name: string, type: T, opts?: ArenaOptions): Arena<T, D> {
    const d = this.#entry(token);
    const a = new PooledArena<T, D>(token.domain, name, type, opts, this.#readOnly);
    this.#add(d, a, 'arena');
    this.#arenaViews.set(name, a.view() as unknown as ReadonlyArena);
    return a;
  }

  /** Read-only view of any table, for other domains' queries. Throws for an unknown name. */
  table<S extends TableSchema = TableSchema>(name: S['name']): ReadonlyTable<S> {
    const v = this.#tableViews.get(name);
    if (v === undefined) throw new KernelError('range', `no table named '${name}'`);
    return v as unknown as ReadonlyTable<S>;
  }

  /** Read-only view of any arena. Throws for an unknown name. */
  arena(name: string): ReadonlyArena {
    const v = this.#arenaViews.get(name);
    if (v === undefined) throw new KernelError('range', `no arena named '${name}'`);
    return v;
  }

  /** Fixes the store set and order. Idempotent. */
  seal(): void {
    if (this.#sealed) return;
    const domains = [...this.#domains.values()].sort((a, b) =>
      a.order !== b.order ? a.order - b.order : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const ordered: RegisteredStore[] = [];
    domains.forEach((d, domainId) =>
      d.stores.forEach((store, storeId) => ordered.push({ domainId, storeId, kind: d.kinds[storeId] ?? 'table', store })),
    );
    this.#domainOrder = Object.freeze(domains.map((d) => d.name));
    this.#ordered = Object.freeze(ordered);
    this.#sealed = true;
  }

  /** Domain names in registry order (sealed only). */
  domains(): readonly string[] {
    this.#requireSealed();
    return this.#domainOrder;
  }

  /** All stores in registry order (sealed only). */
  stores(): readonly RegisteredStore[] {
    this.#requireSealed();
    return this.#ordered;
  }

  #entry(token: OwnerToken<string>): DomainEntry {
    this.#requireOpen();
    const d = this.#domains.get(token.domain);
    if (d === undefined || d.token !== token) {
      throw new KernelError('state', `owner token for '${String(token.domain)}' was not issued by this registry`);
    }
    return d;
  }

  #add(d: DomainEntry, s: StoreSegments, kind: 'table' | 'arena'): void {
    const owner = this.#storeOwner.get(s.name);
    if (owner !== undefined) throw new KernelError('state', `store '${s.name}' is already registered by '${owner}'`);
    this.#storeOwner.set(s.name, d.name);
    d.stores.push(s);
    d.kinds.push(kind);
  }

  #requireOpen(): void {
    if (this.#sealed) throw new KernelError('state', 'store registry is sealed');
  }

  #requireSealed(): void {
    if (!this.#sealed) throw new KernelError('state', 'store registry is not sealed yet');
  }
}
