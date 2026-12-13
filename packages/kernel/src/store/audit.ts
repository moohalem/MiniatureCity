/**
 * Ownership audit (SIMULATION_DESIGN.md §5 rule 1, plan §9 D7, task T2.3).
 *
 * Typed-array writes cannot be intercepted cheaply, so instead of write guards the host wraps each
 * event dispatch and message delivery in `audit.run(domain, handler)`. On an audited call it hashes
 * every segment of every store the dispatching domain does not own, runs the handler, hashes them
 * again, and throws `OwnershipViolation` naming the first changed store and column.
 *
 * Sampling is deterministic: with `{ sampleEvery: N }` the 1st, (N+1)th, (2N+1)th ... calls are
 * audited; `'always'` audits every call (the toy determinism tests); `'off'` is the release mode
 * and costs one branch. Limitations: a write is missed if it happens in an unsampled call, if the
 * handler restores the original bytes before returning, or on a 2^-32 hash collision; a handler
 * that throws is not audited (its exception propagates unchanged).
 */
import { requireRange } from '../errors.js';
import { hashStoreSegments } from '../hash/state-hash.js';
import { OwnershipViolation } from './ownership.js';
import type { StoreRegistry } from './registry.js';

export type AuditMode = 'off' | 'always' | { readonly sampleEvery: number };

export class OwnershipAudit {
  readonly #registry: StoreRegistry;
  readonly #every: number;
  #calls = 0;
  #audited = 0;
  readonly #before: number[][] = [];
  readonly #after: number[] = [];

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
    if (!sampled) return fn();
    this.#audited += 1;
    const stores = this.#registry.stores();
    stores.forEach((s, k) => {
      const out = (this.#before[k] ??= []);
      if (s.store.owner === dispatcher) out.length = 0;
      else hashStoreSegments(s.store, out);
    });
    const result = fn();
    stores.forEach((s, k) => {
      if (s.store.owner === dispatcher) return;
      const before = this.#before[k] ?? [];
      hashStoreSegments(s.store, this.#after);
      for (let seg = 0; seg < this.#after.length; seg++) {
        if (this.#after[seg] !== before[seg]) {
          throw new OwnershipViolation(dispatcher, s.store.owner, s.store.name, s.store.segmentNames[seg] ?? `#${seg}`);
        }
      }
    });
    return result;
  }
}
