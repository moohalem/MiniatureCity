/**
 * Ownership audit and request scopes (SIMULATION_DESIGN.md §5 rule 1, plan §9 D7, ADR-032).
 *
 * Typed-array writes cannot be intercepted cheaply, so the host wraps each event dispatch and
 * message delivery in `audit.run(domain, handler)`. On an audited call it hashes every segment of
 * every store the dispatching domain does not own, runs the handler, hashes them again, and throws
 * `OwnershipViolation` naming the first changed store and column.
 *
 * Request scopes: a request port runs in `request(owner, fn)`, a nested frame in which `owner` may
 * write its own stores and nothing else. When the frame closes, `owner` (and every domain it entered
 * in turn) counts as entered for the enclosing frames, which skip those domains' stores. A domain
 * already on the active chain cannot be entered again (`ReentrantRequest`); that rule holds in every
 * mode, `'off'` included.
 *
 * Read-only frames: read ports and queries run in `readOnly(fn)`. The stores' write entry points
 * refuse for its duration in every mode, and an audited frame also hashes every store, whoever owns
 * it, and throws `ReadOnlyViolation` on a change.
 *
 * Request and read-only frames are checked whether `fn` returns or throws: a detected change wins
 * and carries the callback's error as `cause`; otherwise that error propagates unchanged. A
 * violation already raised by an inner frame passes through outer frames untouched, so the report
 * names the scope that made the change. Domain code cannot swallow a detected change: if a handler
 * catches the violation and returns normally, `run` throws the first one it raised.
 *
 * Sampling is deterministic and decided once per `run`: with `{ sampleEvery: N }` the 1st, (N+1)th,
 * (2N+1)th ... calls are audited, nested frames included; `'always'` audits every call (the
 * determinism tests); `'off'` is the release mode and only keeps the chain and the read-only depth.
 * Limitations: a write is missed if it happens in an unsampled call, if the original bytes are
 * restored before the frame closes, on a 2^-32 hash collision, if it hits the stores of a domain
 * after that domain was entered in the same call, or if a handler passed to `run` throws (its
 * exception propagates unchanged and unaudited).
 */
import { KernelError, requireRange } from '../errors.js';
import { hashStoreSegments } from '../hash/state-hash.js';
import { OwnershipViolation, ReadOnlyViolation, ReentrantRequest } from './ownership.js';
import type { StoreRegistry } from './registry.js';

export type AuditMode = 'off' | 'always' | { readonly sampleEvery: number };

/** One active scope. Frames are pooled by depth. */
interface Frame {
  owner: string;
  /** Domains entered by requests made in this frame (audited calls only). */
  readonly entered: string[];
  readonly before: number[][];
}

interface Change {
  readonly owner: string;
  readonly store: string;
  readonly column: string;
}

export class OwnershipAudit {
  readonly #registry: StoreRegistry;
  readonly #every: number;
  #calls = 0;
  #audited = 0;
  readonly #frames: Frame[] = [];
  #depth = 0;
  /** Whether the current outermost call is audited. */
  #sampled = false;
  readonly #readBefore: number[][][] = [];
  #readDepth = 0;
  readonly #after: number[] = [];
  /**
   * The violation now unwinding from the frame check that raised it, so enclosing frames pass it on.
   * Cleared as soon as it is known to have been caught (a frame opens, returns, or throws something
   * else), so rethrowing the same error later does not skip a check.
   */
  #raised: Error | undefined;
  /** The first violation a nested frame raised in the current `run`: it fails the call even if caught. */
  #breach: Error | undefined;

  constructor(registry: StoreRegistry, mode: AuditMode) {
    this.#registry = registry;
    if (mode === 'off') this.#every = 0;
    else if (mode === 'always') this.#every = 1;
    else {
      requireRange(Number.isSafeInteger(mode.sampleEvery) && mode.sampleEvery >= 1, `sampleEvery must be a positive integer: ${mode.sampleEvery}`);
      this.#every = mode.sampleEvery;
    }
  }

  /** Calls made through `run`. */
  get calls(): number {
    return this.#calls;
  }
  /** Calls that were audited. */
  get audited(): number {
    return this.#audited;
  }

  /** Runs `fn` on behalf of `dispatcher`, auditing the call when it is sampled. */
  run<R>(dispatcher: string, fn: () => R): R {
    const sampled = this.#every !== 0 && this.#calls % this.#every === 0;
    this.#calls += 1;
    const outer = this.#sampled;
    const outerBreach = this.#breach;
    this.#breach = undefined;
    const frame = this.#push(dispatcher);
    this.#sampled = sampled;
    try {
      if (!sampled) return fn();
      this.#audited += 1;
      this.#capture(frame.before, dispatcher);
      const result = fn();
      this.#throwBreach();
      this.#checkOwned(frame);
      return result;
    } finally {
      this.#depth -= 1;
      this.#sampled = outer;
      this.#breach = outerBreach;
    }
  }

  /**
   * Runs a request port of `owner` inside the current call. Throws `ReentrantRequest` when `owner`
   * is already active, and `KernelError('state')` outside `run`: a request always has a requester.
   */
  request<R>(owner: string, fn: () => R): R {
    const parent = this.#frames[this.#depth - 1];
    if (parent === undefined) throw new KernelError('state', `request to '${owner}' outside a dispatch`);
    for (let i = 0; i < this.#depth; i++) {
      if (this.#frames[i]?.owner === owner) throw new ReentrantRequest(this.#path(), owner);
    }
    const sampled = this.#sampled;
    const frame = this.#push(owner);
    try {
      if (!sampled) return fn();
      this.#capture(frame.before, owner);
      return this.#settle(fn, (options) => this.#checkOwned(frame, options));
    } finally {
      this.#depth -= 1;
      if (sampled) {
        for (const d of [owner, ...frame.entered]) if (!parent.entered.includes(d)) parent.entered.push(d);
      }
    }
  }

  /**
   * Runs `fn` in the read-only context. Follows the current call's sampling; outside `run` it is
   * audited only in `'always'` mode.
   */
  readOnly<R>(fn: () => R): R {
    const sampled = this.#depth === 0 ? this.#every === 1 : this.#sampled;
    this.#raised = undefined;
    this.#registry.enterReadOnly();
    this.#readDepth += 1;
    try {
      if (!sampled) return fn();
      const before = (this.#readBefore[this.#readDepth - 1] ??= []);
      this.#capture(before);
      return this.#settle(fn, (options) => {
        const c = this.#firstChange(before);
        if (c !== undefined) throw this.#raise(new ReadOnlyViolation('write', `${c.owner}.${c.store}.${c.column}`, options));
      });
    } finally {
      this.#readDepth -= 1;
      this.#registry.exitReadOnly();
    }
  }

  /** Runs `fn`, then `check` on return and on throw (see the module comment for the precedence). */
  #settle<R>(fn: () => R, check: (options?: ErrorOptions) => void): R {
    let result: R;
    try {
      result = fn();
    } catch (e) {
      if (this.#raised !== undefined && e === this.#raised) throw e;
      this.#raised = undefined;
      check({ cause: e });
      throw e;
    }
    this.#raised = undefined;
    check();
    return result;
  }

  #throwBreach(): void {
    if (this.#breach !== undefined) throw this.#breach;
  }

  #raise(e: Error): Error {
    this.#raised = e;
    this.#breach ??= e;
    return e;
  }

  #push(owner: string): Frame {
    this.#raised = undefined;
    const frame = (this.#frames[this.#depth] ??= { owner, entered: [], before: [] });
    frame.owner = owner;
    frame.entered.length = 0;
    this.#depth += 1;
    return frame;
  }

  /** The active chain, outermost first. */
  #path(): string[] {
    return this.#frames.slice(0, this.#depth).map((f) => f.owner);
  }

  #checkOwned(frame: Frame, options?: ErrorOptions): void {
    const c = this.#firstChange(frame.before, frame);
    if (c !== undefined) throw this.#raise(new OwnershipViolation(frame.owner, c.owner, c.store, c.column, this.#path(), options));
  }

  /** Hashes every store not owned by `skip` into `before`. */
  #capture(before: number[][], skip?: string): void {
    this.#registry.stores().forEach((s, k) => {
      const out = (before[k] ??= []);
      if (s.store.owner === skip) out.length = 0;
      else hashStoreSegments(s.store, out);
    });
  }

  /** The first store segment that differs from `before`, ignoring stores `frame` may change. */
  #firstChange(before: readonly (readonly number[])[], frame?: Frame): Change | undefined {
    for (const [k, { store }] of this.#registry.stores().entries()) {
      if (frame !== undefined && (store.owner === frame.owner || frame.entered.includes(store.owner))) continue;
      hashStoreSegments(store, this.#after);
      for (let seg = 0; seg < this.#after.length; seg++) {
        if (this.#after[seg] !== before[k]?.[seg]) {
          return { owner: store.owner, store: store.name, column: store.segmentNames[seg] ?? `#${seg}` };
        }
      }
    }
    return undefined;
  }
}
