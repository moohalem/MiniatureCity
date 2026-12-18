/**
 * Frame header (RENDERING_ARCHITECTURE.md §3.1, ARCHITECTURE.md §9). A frame is a set of typed
 * arrays with this header, transferred (not copied) from the worker. Phase 0 defines the header
 * only; the entity sections arrive with the systems that fill them (Phase 3+).
 *
 * Binary layout, little-endian, `FRAME_HEADER_BYTES` = 24:
 *
 * | Offset | Type | Field |
 * | --- | --- | --- |
 * | 0 | u16 | `schema` (= `FRAME_SCHEMA`) |
 * | 2 | u16 | reserved, 0 |
 * | 4 | u32 | `seq` |
 * | 8 | f64 | `now` (integer game ms; f64 holds every `SimTime` exactly) |
 * | 16 | f32 | `speed` (achieved game ms per wall ms; 0 when paused) |
 * | 20 | u32 | `attentionVersion` |
 *
 * `now` is stored as f64 rather than the spec's informal `SimTime` field because a u32 of ms
 * overflows after 49.7 game days. A reader refuses any other `schema`: the frame layout changes
 * only with a new schema number.
 */
import { ok, requireRange, type Result, type SimTime } from '@cityscape/kernel';
import { extraKeys, fail, isPlainObject, isSafeNat, isU16, isU32, type ProtocolError } from './common.js';

/** Current frame schema. */
export const FRAME_SCHEMA = 1;
export const FRAME_HEADER_BYTES = 24;

export type FrameHeader = {
  readonly schema: number;
  readonly seq: number;
  readonly now: SimTime;
  readonly speed: number;
  readonly attentionVersion: number;
};

const FIELDS = ['schema', 'seq', 'now', 'speed', 'attentionVersion'] as const;

/** Validates a header object (e.g. one received through `postMessage`). Returns a frozen copy. */
export function validateFrameHeader(value: unknown): Result<FrameHeader, ProtocolError> {
  if (!isPlainObject(value)) return fail('bad-shape', '$', 'frame header must be a plain object');
  const extra = extraKeys(value, FIELDS);
  if (extra.length > 0) return fail('bad-shape', '$', `unknown field(s): ${extra.join(', ')}`);
  const { schema, seq, now, speed, attentionVersion } = value;
  if (!isU16(schema)) return fail('bad-shape', '$.schema', 'schema must be a u16');
  if (schema !== FRAME_SCHEMA) return fail('unsupported-version', '$.schema', `frame schema ${schema} is not supported (expected ${FRAME_SCHEMA})`);
  if (!isU32(seq)) return fail('bad-value', '$.seq', 'seq must be a u32');
  if (!isSafeNat(now)) return fail('bad-value', '$.now', 'now must be a non-negative safe integer (SimTime)');
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0 || Math.fround(speed) !== speed || Object.is(speed, -0)) {
    return fail('bad-value', '$.speed', 'speed must be a finite, non-negative f32 value');
  }
  if (!isU32(attentionVersion)) return fail('bad-value', '$.attentionVersion', 'attentionVersion must be a u32');
  return ok(Object.freeze({ schema, seq, now: now as SimTime, speed, attentionVersion }));
}

/** Writes `h` at `offset` of `view`. Throws `KernelError('range')` for an invalid header or too small a view. */
export function writeFrameHeader(view: DataView, h: FrameHeader, offset = 0): void {
  const v = validateFrameHeader(h);
  requireRange(v.ok, v.ok ? '' : `invalid frame header at ${v.error.path}: ${v.error.message}`);
  requireRange(Number.isInteger(offset) && offset >= 0 && offset + FRAME_HEADER_BYTES <= view.byteLength, 'frame header does not fit in the view');
  view.setUint16(offset, h.schema, true);
  view.setUint16(offset + 2, 0, true);
  view.setUint32(offset + 4, h.seq, true);
  view.setFloat64(offset + 8, h.now, true);
  view.setFloat32(offset + 16, h.speed, true);
  view.setUint32(offset + 20, h.attentionVersion, true);
}

/** Reads and validates a header at `offset` of `view`. Never throws for bad bytes. */
export function readFrameHeader(view: DataView, offset = 0): Result<FrameHeader, ProtocolError> {
  requireRange(Number.isInteger(offset) && offset >= 0, 'offset must be a non-negative integer');
  if (offset + FRAME_HEADER_BYTES > view.byteLength) return fail('bad-shape', '$', `need ${FRAME_HEADER_BYTES} bytes for a frame header`);
  const schema = view.getUint16(offset, true);
  if (schema !== FRAME_SCHEMA) return fail('unsupported-version', '$.schema', `frame schema ${schema} is not supported (expected ${FRAME_SCHEMA})`);
  if (view.getUint16(offset + 2, true) !== 0) return fail('bad-value', '$', 'reserved header bytes must be 0');
  return validateFrameHeader({
    schema,
    seq: view.getUint32(offset + 4, true),
    now: view.getFloat64(offset + 8, true),
    speed: view.getFloat32(offset + 16, true),
    attentionVersion: view.getUint32(offset + 20, true),
  });
}
