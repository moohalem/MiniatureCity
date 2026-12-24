/**
 * Kernel error types (ARCHITECTURE.md §11). Domains never throw for expected outcomes (they return
 * a `Result`); these errors signal programming mistakes or violated invariants.
 */
export type KernelErrorCode =
  | 'range' // a value is outside its documented domain (e.g. non-integer SimTime)
  | 'state' // an operation is not valid in the current state (e.g. time moving backwards)
  | 'stale-handle' // a handle's generation does not match the slot's
  | 'overflow'; // a counter or capacity limit was exceeded

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  /** `options.cause` keeps the original error when a check replaces it (store/audit.ts). */
  constructor(code: KernelErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KernelError';
    this.code = code;
  }
}

/** Thrown by invariant checks in debug and test builds (ARCHITECTURE.md §11). */
export class InvariantError extends Error {
  readonly invariant: string;
  constructor(invariant: string, message: string) {
    super(`${invariant}: ${message}`);
    this.name = 'InvariantError';
    this.invariant = invariant;
  }
}

/** Throws a `KernelError` with code `range` unless `condition` holds. */
export function requireRange(condition: boolean, message: string): asserts condition {
  if (!condition) throw new KernelError('range', message);
}
