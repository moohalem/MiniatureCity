/**
 * The message bus (ARCHITECTURE.md §7.1, PHASE_0_PLAN.md §4.5).
 *
 * Message kinds form a closed registry: `register(kind, owner)` while the bus is open; each kind
 * has exactly one owning domain, which is the message's `source`. Subscriptions are also made
 * while open; `seal()` closes both. A kernel `MessageBus` is generic over a payload map
 * `M = { kindName: payloadType }`; `contracts` (PR F) supplies the project's map.
 *
 * Creation, queuing and delivery are separate steps:
 * - `send(kind, payload)` validates the payload (a plain object whose own enumerable values are
 *   finite numbers: numbers and handles only, no object graphs), copies and freezes it, stamps
 *   `time = clock.now` and `seq` (a global counter), and queues it. Nothing is delivered yet.
 * - `flush(t)` delivers queued messages in `seq` order; each message goes to its kind's
 *   subscribers in subscription order. Messages sent by handlers during a flush are delivered in
 *   the same flush, after the ones already queued, up to a causal depth of 8 (`MAX_MESSAGE_DEPTH`);
 *   deeper chains throw `KernelError('overflow')` to catch loops.
 *
 * Routing is by kind only (publish/subscribe): there is no destination address, so there is no
 * invalid destination at delivery. Unknown kinds are rejected when sending or subscribing
 * (`KernelError('range')`). Payload handles may be stale by the time a subscriber runs; the bus does
 * not interpret them, and subscribers must check them against the owner's read-only view
 * (`view.isLive(h)`) before use.
 *
 * Errors in handlers propagate out of `flush` unchanged; the failing message counts as delivered and
 * later messages stay queued. That is a programming error and the host halts the run.
 */
import { DetMap } from '../collections/det-map.js';
import { KernelError, requireRange } from '../errors.js';
import { utf16leBytes } from '../hash/encode.js';
import { xxhash32 } from '../hash/xxhash32.js';
import type { ClockView, SimTime } from '../time.js';
import { NAME_PATTERN } from '../store/column.js';

export const MAX_MESSAGE_DEPTH = 8;

/** Payloads carry plain numbers and handles only. */
export type MessagePayload = Readonly<Record<string, number>>;
export type PayloadMap = Readonly<Record<string, MessagePayload>>;

export interface Message<M extends PayloadMap, K extends keyof M & string = keyof M & string> {
  readonly kind: K;
  readonly time: SimTime;
  readonly seq: number;
  readonly source: string;
  readonly payload: Readonly<M[K]>;
}

/** Message counters between instants (snapshot form). */
export interface MessageBusState {
  /** Next message sequence number. */
  readonly seq: number;
  /** Messages delivered so far. */
  readonly delivered: number;
}

interface Queued {
  readonly msg: Message<PayloadMap>;
  readonly depth: number;
}

interface KindEntry {
  readonly owner: string;
  readonly handlers: ((m: Message<PayloadMap>) => void)[];
  readonly subscribers: string[];
}

export class MessageBus<M extends PayloadMap> {
  readonly #clock: ClockView;
  readonly #kinds = new DetMap<string, KindEntry>();
  #queue: Queued[] = [];
  #head = 0;
  #seq = 0;
  #sealed = false;
  #flushing = false;
  #depth = 0;
  #delivered = 0;

  constructor(clock: ClockView) {
    this.#clock = clock;
  }

  get sealed(): boolean {
    return this.#sealed;
  }
  /** Messages queued but not yet delivered. Zero between instants. */
  get pending(): number {
    return this.#queue.length - this.#head;
  }
  /** Next message sequence number. */
  get seq(): number {
    return this.#seq;
  }
  /** Messages delivered so far (to all their subscribers). */
  get delivered(): number {
    return this.#delivered;
  }

  register<K extends keyof M & string>(kind: K, owner: string): void {
    this.#requireOpen();
    requireRange(NAME_PATTERN.test(kind), `invalid message kind: '${kind}'`);
    requireRange(NAME_PATTERN.test(owner), `invalid owner domain: '${owner}'`);
    if (this.#kinds.has(kind)) throw new KernelError('state', `message kind '${kind}' is already registered`);
    this.#kinds.set(kind, { owner, handlers: [], subscribers: [] });
  }

  subscribe<K extends keyof M & string>(kind: K, subscriber: string, handler: (m: Message<M, K>) => void): void {
    this.#requireOpen();
    requireRange(NAME_PATTERN.test(subscriber), `invalid subscriber domain: '${subscriber}'`);
    const e = this.#entry(kind);
    e.handlers.push(handler as unknown as (m: Message<PayloadMap>) => void);
    e.subscribers.push(subscriber);
  }

  /** Closes the kind registry and the subscriptions. Idempotent. */
  seal(): void {
    this.#sealed = true;
  }

  /** Subscribers of `kind`, in delivery order. */
  subscribersOf(kind: keyof M & string): readonly string[] {
    return this.#entry(kind).subscribers;
  }

  ownerOf(kind: keyof M & string): string {
    return this.#entry(kind).owner;
  }

  send<K extends keyof M & string>(kind: K, payload: M[K]): void {
    if (!this.#sealed) throw new KernelError('state', 'message bus is not sealed yet');
    const e = this.#entry(kind);
    const depth = this.#flushing ? this.#depth + 1 : 0;
    if (depth > MAX_MESSAGE_DEPTH) {
      throw new KernelError('overflow', `message chain deeper than ${MAX_MESSAGE_DEPTH} at '${kind}' (loop?)`);
    }
    const msg: Message<PayloadMap> = Object.freeze({
      kind,
      time: this.#clock.now,
      seq: this.#seq,
      source: e.owner,
      payload: copyPayload(kind, payload),
    });
    this.#seq += 1;
    this.#queue.push({ msg, depth });
  }

  /** Delivers every queued message (and those they cause); returns how many were delivered. */
  flush(t: SimTime): number {
    if (this.#flushing) throw new KernelError('state', 'flush is not reentrant');
    let n = 0;
    this.#flushing = true;
    try {
      while (this.#head < this.#queue.length) {
        const q = this.#queue[this.#head] as Queued;
        if (q.msg.time > t) throw new KernelError('state', `message stamped ${q.msg.time} flushed at earlier time ${t}`);
        this.#head += 1;
        this.#depth = q.depth;
        n += 1;
        this.#delivered += 1;
        const handlers = (this.#kinds.get(q.msg.kind) as KindEntry).handlers;
        for (const h of handlers) h(q.msg);
      }
    } finally {
      this.#flushing = false;
      this.#depth = 0;
      if (this.#head === this.#queue.length) {
        this.#queue = [];
        this.#head = 0;
      }
    }
    return n;
  }

  /**
   * The bus state between instants (snapshot "msgq", SIMULATION §8.1): the message counters. The
   * queue is always empty between instants, so exporting with messages pending throws
   * `KernelError('state')` instead of writing a snapshot that could not be resumed exactly.
   */
  exportState(): MessageBusState {
    if (this.#flushing || this.pending > 0) throw new KernelError('state', 'messages are pending: snapshots are taken between instants');
    return { seq: this.#seq, delivered: this.#delivered };
  }

  /**
   * Validates `s` and returns a function that installs it (nothing changes before that call).
   * Requires a sealed bus with nothing pending; the kinds and subscriptions are the run's
   * configuration and are not part of a snapshot.
   */
  prepareRestore(s: MessageBusState): () => void {
    if (!this.#sealed || this.#flushing || this.pending > 0) throw new KernelError('state', 'restore needs a sealed, idle bus');
    requireRange(
      Number.isSafeInteger(s.seq) && Number.isSafeInteger(s.delivered) && s.delivered >= 0 && s.delivered <= s.seq,
      `message bus snapshot: invalid counters (seq ${s.seq}, delivered ${s.delivered})`,
    );
    return () => {
      this.#seq = s.seq;
      this.#delivered = s.delivered;
      this.#queue = [];
      this.#head = 0;
    };
  }

  /**
   * Digest of the bus state (a `HashContributor` for the host): `seq`, and for every pending message
   * everything that decides its future delivery: seq, time, causal depth, kind, source and payload
   * (keys sorted, so key insertion order does not matter; `-0` is distinguished from `0`).
   * The encoding is unambiguous: every string (kind, source, key) is length-prefixed, the key count
   * is written, and numbers use their shortest round-trip text, which never contains `;`.
   */
  hash(): number {
    let text = `${this.#seq};${this.pending}`;
    for (let i = this.#head; i < this.#queue.length; i++) {
      const q = this.#queue[i] as Queued;
      const m = q.msg;
      const keys = Object.keys(m.payload).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      text += `\n${m.seq};${m.time};${q.depth};${lp(m.kind)};${lp(m.source)};${keys.length}`;
      for (const k of keys) text += `;${lp(k)};${numberText(m.payload[k] ?? 0)}`;
    }
    return xxhash32(utf16leBytes(text));
  }

  #entry(kind: string): KindEntry {
    const e = this.#kinds.get(kind);
    if (e === undefined) throw new KernelError('range', `unknown message kind '${kind}'`);
    return e;
  }

  #requireOpen(): void {
    if (this.#sealed) throw new KernelError('state', 'message bus is sealed');
  }
}

/** Length-prefixed string: `<UTF-16 length>:<text>`. */
function lp(s: string): string {
  return `${s.length}:${s}`;
}

/** Exact text of a finite double (shortest round-trip form), keeping the sign of zero. */
function numberText(v: number): string {
  return Object.is(v, -0) ? '-0' : String(v);
}

function copyPayload(kind: string, payload: unknown): MessagePayload {
  requireRange(typeof payload === 'object' && payload !== null && !Array.isArray(payload), `payload of '${kind}' must be a plain object`);
  const proto: unknown = Object.getPrototypeOf(payload);
  requireRange(proto === Object.prototype || proto === null, `payload of '${kind}' must be a plain object`);
  const out: Record<string, number> = {};
  for (const k of Object.keys(payload)) {
    const v: unknown = (payload as Record<string, unknown>)[k];
    requireRange(typeof v === 'number' && Number.isFinite(v), `payload field '${kind}.${k}' must be a finite number`);
    out[k] = v;
  }
  return Object.freeze(out);
}
