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
declare const ownerBrand: unique symbol;

export interface OwnerToken<D extends string> {
  readonly domain: D;
  /** Type-only brand: an object literal `{ domain }` is not an `OwnerToken`. */
  readonly [ownerBrand]: D;
}

/** Thrown by the ownership audit when a handler changed a store its domain does not own. */
export class OwnershipViolation extends Error {
  /** Domain whose handler was running. */
  readonly dispatcher: string;
  /** Domain that owns the changed store. */
  readonly owner: string;
  readonly store: string;
  /** Column (or `$meta`/`$gen`/`$live`/`$free` structural column) whose contents changed. */
  readonly column: string;
  constructor(dispatcher: string, owner: string, store: string, column: string) {
    super(`ownership violation: '${dispatcher}' changed ${owner}.${store}.${column}`);
    this.name = 'OwnershipViolation';
    this.dispatcher = dispatcher;
    this.owner = owner;
    this.store = store;
    this.column = column;
  }
}

/** Internal: mint a token. Only `StoreRegistry` calls this; it is not exported from the package. */
export function mintOwnerToken<D extends string>(domain: D): OwnerToken<D> {
  return Object.freeze({ domain }) as unknown as OwnerToken<D>;
}
