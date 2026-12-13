/**
 * Structured, levelled, sim-time-stamped logging into a ring buffer (ARCHITECTURE.md §11,
 * SIMULATION_DESIGN.md §9). The host forwards records to the console, a file or the UI; domains
 * never write to the console directly.
 */
import { requireRange } from './errors.js';
import type { SimTime } from './time.js';

export type LogLevel = 'city' | 'domain' | 'trace' | 'debug';
export const LOG_LEVELS: readonly LogLevel[] = ['city', 'domain', 'trace', 'debug'];

export type LogData = Readonly<Record<string, number | string>>;

export interface LogRecord {
  readonly time: SimTime;
  /** Monotonic per log; orders records written at the same time. */
  readonly seq: number;
  readonly level: LogLevel;
  /** Dotted kind, e.g. "journey.disrupted". */
  readonly kind: string;
  /** Handle of the subject entity, or -1. */
  readonly subject: number;
  readonly data: LogData;
}

const EMPTY: LogData = Object.freeze({});

export interface LogOptions {
  readonly capacity: number;
  /** Levels recorded; `debug` is off by default (SIMULATION_DESIGN.md §9). */
  readonly levels?: readonly LogLevel[];
}

/** Fixed-capacity ring buffer; when full, the oldest record is overwritten and counted as dropped. */
export class LogRing {
  readonly capacity: number;
  #buf: (LogRecord | undefined)[];
  #head = 0; // index of the oldest record
  #size = 0;
  #seq = 0;
  #dropped = 0;
  #enabled: Record<LogLevel, boolean>;

  constructor(options: LogOptions) {
    requireRange(Number.isInteger(options.capacity) && options.capacity > 0, `log capacity must be a positive integer`);
    this.capacity = options.capacity;
    this.#buf = new Array<LogRecord | undefined>(options.capacity).fill(undefined);
    const levels = options.levels ?? ['city', 'domain', 'trace'];
    this.#enabled = { city: false, domain: false, trace: false, debug: false };
    for (const l of levels) this.#enabled[l] = true;
  }

  isEnabled(level: LogLevel): boolean {
    return this.#enabled[level];
  }

  /** Appends a record if its level is enabled. Returns the record's seq, or -1 if filtered. */
  write(level: LogLevel, time: SimTime, kind: string, subject = -1, data: LogData = EMPTY): number {
    if (!this.#enabled[level]) return -1;
    const seq = this.#seq++;
    const rec: LogRecord = { time, seq, level, kind, subject, data };
    if (this.#size < this.capacity) {
      this.#buf[(this.#head + this.#size) % this.capacity] = rec;
      this.#size += 1;
    } else {
      this.#buf[this.#head] = rec;
      this.#head = (this.#head + 1) % this.capacity;
      this.#dropped += 1;
    }
    return seq;
  }

  get size(): number {
    return this.#size;
  }
  /** Records overwritten because the buffer was full. */
  get dropped(): number {
    return this.#dropped;
  }
  /** Next sequence number to be assigned. */
  get nextSeq(): number {
    return this.#seq;
  }

  /** Records from oldest to newest, without removing them. */
  toArray(): LogRecord[] {
    const out: LogRecord[] = [];
    for (let i = 0; i < this.#size; i++) {
      const r = this.#buf[(this.#head + i) % this.capacity];
      if (r !== undefined) out.push(r);
    }
    return out;
  }

  /** Returns and removes all records, oldest first. */
  drain(): LogRecord[] {
    const out = this.toArray();
    this.#buf.fill(undefined);
    this.#head = 0;
    this.#size = 0;
    return out;
  }
}
