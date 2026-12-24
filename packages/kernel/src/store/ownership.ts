/**
 * Ownership tokens and the ownership error (SIMULATION_DESIGN.md §5 rule 1, ADR-011, plan §9 D7).
 *
 * An `OwnerToken<D>` is issued once per domain by `StoreRegistry.registerDomain` (the host passes it
 * to the domain at `register()`). Creating a table or arena needs the token, and the returned
 * `Table`/`Arena` object is the owner's write capability: the owner keeps it and hands other domains
 * only `view()`. The token's type parameter makes a table's owner part of its type, and the registry
 * checks token identity at run time, so a token cannot be forged by constructing a lookalike object.
 *
 * Compile-time read-only views stop accidental writes. Deliberate or laundered writes (a domain
 * that got hold of another's `Table`) are caught in debug/test builds by `OwnershipAudit`
 * (`audit.ts`), which raises `OwnershipViolation`.
 */
import { KernelError } from '../errors.js';

declare const ownerBrand: unique symbol;

export interface OwnerToken<D extends string> {
  readonly domain: D;
  /** Type-only brand: an object literal `{ domain }` is not an `OwnerToken`. */
  readonly [ownerBrand]: D;
}

/** Thrown by the ownership audit when a handler or request changed a store its domain does not own. */
export class OwnershipViolation extends Error {
  /** Domain whose handler or request was running (the innermost scope). */
  readonly dispatcher: string;
  /** Domain that owns the changed store. */
  readonly owner: string;
  readonly store: string;
  /** Column (or `$meta`/`$gen`/`$live`/`$free` structural column) whose contents changed. */
  readonly column: string;
  /** Request path from the dispatching domain to `dispatcher` (one entry for a plain dispatch). */
  readonly scope: readonly string[];
  constructor(dispatcher: string, owner: string, store: string, column: string, scope: readonly string[] = [dispatcher], options?: ErrorOptions) {
    const path = scope.length > 1 ? ` (in request ${scope.join(' > ')})` : '';
    super(`ownership violation: '${dispatcher}' changed ${owner}.${store}.${column}${path}`, options);
    this.name = 'OwnershipViolation';
    this.dispatcher = dispatcher;
    this.owner = owner;
    this.store = store;
    this.column = column;
    this.scope = Object.freeze([...scope]);
  }
}

/** Thrown when a request targets a domain that is already on the active request chain (ADR-032). */
export class ReentrantRequest extends KernelError {
  /** The active chain, outermost first. */
  readonly scope: readonly string[];
  readonly target: string;
  constructor(scope: readonly string[], target: string) {
    super('state', `reentrant request: '${target}' is already active (in ${scope.join(' > ')})`);
    this.name = 'ReentrantRequest';
    this.scope = Object.freeze([...scope]);
    this.target = target;
  }
}

/** Thrown when code running in a read-only context (a read port or a query) tries to change state. */
export class ReadOnlyViolation extends KernelError {
  /** What was attempted: `alloc`, `col`, `request`, `send`, ... or `write` (found by the audit). */
  readonly operation: string;
  /** The store, port or message kind; `owner.store.column` for `write`. */
  readonly target: string;
  constructor(operation: string, target: string, options?: ErrorOptions) {
    super('state', `read-only violation: ${operation} on '${target}' in a read-only context`, options);
    this.name = 'ReadOnlyViolation';
    this.operation = operation;
    this.target = target;
  }
}

/**
 * Internal: the read-only depth of one registry, shared with its tables and arenas so that their
 * write entry points can refuse while it is above zero (one compare per call, in every audit mode).
 */
export class ReadOnlyScope {
  depth = 0;
  check(operation: string, target: string): void {
    if (this.depth !== 0) throw new ReadOnlyViolation(operation, target);
  }
}

/** Internal: mint a token. Only `StoreRegistry` calls this; it is not exported from the package. */
export function mintOwnerToken<D extends string>(domain: D): OwnerToken<D> {
  return Object.freeze({ domain }) as unknown as OwnerToken<D>;
}
