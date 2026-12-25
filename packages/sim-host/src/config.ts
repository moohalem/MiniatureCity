/**
 * `SimConfig` validation, canonical text and identity (ARCHITECTURE.md §11, SIMULATION_DESIGN.md §6).
 * The type itself is in `contracts`, because the domain contract mentions it.
 *
 * Same config + same snapshot or seed + same command log ⇒ the same run. It is written into every
 * snapshot header (and the log-file header, PR H); changing any field changes the identity.
 *
 * Host options that cannot change results (pacing, slice budgets, the ownership audit, the
 * far-queue bucket width, telemetry) are deliberately *not* part of it.
 */
import { SIM_CONFIG_FORMAT, type PackPin, type SimConfig } from '@cityscape/contracts';
import { canonicalJson, err, KernelError, ok, xxhash32, utf8Encode, type DataPackRef, type JsonValue, type Result } from '@cityscape/kernel';
import { PACK_ID_PATTERN, PACK_VERSION_PATTERN } from '@cityscape/data';

export { SIM_CONFIG_FORMAT, type PackPin, type SimConfig };

/** Every config has these. `city` is optional. */
const KEYS = ['dataPacks', 'domains', 'features', 'fidelity', 'format', 'seed', 'sizePreset', 'startDayOfWeek'];
const NAME = /^[a-z][A-Za-z0-9_]*$/;

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p: unknown = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

function exactJson(v: unknown, path: string, depth: number): string | undefined {
  if (depth > 32) return `${path}: nested deeper than 32`;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? undefined : `${path}: number has no exact JSON form`;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const e = exactJson(v[i], `${path}[${i}]`, depth + 1);
      if (e !== undefined) return e;
    }
    return undefined;
  }
  if (isPlain(v)) {
    for (const k of Object.keys(v)) {
      if (k === '__proto__') return `${path}: key "__proto__" is not allowed`;
      const e = exactJson(v[k], `${path}.${k}`, depth + 1);
      if (e !== undefined) return e;
    }
    return undefined;
  }
  return `${path}: not a JSON value`;
}

/**
 * Validates a config (e.g. read from a file or a snapshot header) and returns a deep-frozen copy.
 * Errors are messages with the JSON path of the first problem.
 */
export function validateSimConfig(value: unknown): Result<SimConfig, string> {
  if (!isPlain(value)) return err('$: config must be a plain object');
  const keys = Object.keys(value).filter((k) => k !== 'city').sort();
  if (keys.join(',') !== KEYS.join(',')) return err(`$: config must have exactly the fields ${KEYS.join(', ')} (got ${keys.join(', ')})`);
  const bad = exactJson(value, '$', 0);
  if (bad !== undefined) return err(bad);
  const v = value as Record<string, JsonValue>;
  if (v['format'] !== SIM_CONFIG_FORMAT) return err(`$.format: must be ${SIM_CONFIG_FORMAT}`);
  const seed = v['seed'];
  if (!(typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 0xffff_ffff)) return err('$.seed: must be a u32');
  if (typeof v['sizePreset'] !== 'string' || !NAME.test(v['sizePreset'])) return err('$.sizePreset: must be a name');
  if ('city' in v) {
    const city = v['city'];
    if (!isPlain(city) || Object.keys(city).sort().join(',') !== 'character,generator') return err('$.city: must be { character, generator }');
    if (typeof city['character'] !== 'string' || !PACK_ID_PATTERN.test(city['character'])) return err('$.city.character: must be a name');
    const generator = city['generator'];
    if (!(typeof generator === 'number' && Number.isSafeInteger(generator) && generator >= 1)) return err('$.city.generator: must be a whole number from 1');
  }
  if (v['fidelity'] !== 'canonical' && v['fidelity'] !== 'attention') return err("$.fidelity: must be 'canonical' or 'attention'");
  const dow = v['startDayOfWeek'];
  if (!(typeof dow === 'number' && Number.isInteger(dow) && dow >= 0 && dow <= 6)) return err('$.startDayOfWeek: must be an integer 0..6');
  const packs = v['dataPacks'];
  if (!Array.isArray(packs)) return err('$.dataPacks: must be an array');
  let prev = '';
  for (let i = 0; i < packs.length; i++) {
    const p = packs[i];
    const at = `$.dataPacks[${i}]`;
    if (!isPlain(p) || Object.keys(p).sort().join(',') !== 'hash,id,version') return err(`${at}: must be { id, version, hash }`);
    if (typeof p['id'] !== 'string' || !PACK_ID_PATTERN.test(p['id'])) return err(`${at}.id: invalid pack id`);
    if (typeof p['version'] !== 'string' || !PACK_VERSION_PATTERN.test(p['version'])) return err(`${at}.version: invalid version`);
    const h = p['hash'];
    if (!(typeof h === 'number' && Number.isInteger(h) && h >= 0 && h <= 0xffff_ffff)) return err(`${at}.hash: must be a u32`);
    if (i > 0 && !(prev < p['id'])) return err(`${at}.id: packs must be sorted by id with unique ids`);
    prev = p['id'];
  }
  const features = v['features'];
  if (!isPlain(features)) return err('$.features: must be an object');
  for (const k of Object.keys(features)) {
    if (!NAME.test(k)) return err(`$.features.${k}: invalid flag name`);
    if (typeof features[k] !== 'boolean') return err(`$.features.${k}: must be a boolean`);
  }
  const domains = v['domains'];
  if (!isPlain(domains)) return err('$.domains: must be an object');
  for (const k of Object.keys(domains)) if (!NAME.test(k)) return err(`$.domains.${k}: invalid domain name`);
  return ok(deepFreeze(structuredCopy(value)) as SimConfig);
}

function structuredCopy(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(structuredCopy);
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = structuredCopy((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

/** Canonical JSON text of a config (sorted keys): what snapshot headers hold. */
export function simConfigText(config: SimConfig): string {
  return canonicalJson(config as unknown as JsonValue);
}

/** The run identity: xxHash32 of the canonical config text, a u32. */
export function simConfigIdentity(config: SimConfig): number {
  return xxhash32(utf8Encode(simConfigText(config))) >>> 0;
}

/** `{ id, hash }` of every pinned pack: the snapshot header's `dataPacks`. */
export function packRefs(config: SimConfig): readonly DataPackRef[] {
  return Object.freeze(config.dataPacks.map((p) => Object.freeze({ id: p.id, hash: p.hash })));
}

/** A config with defaults for everything but the seed (tests and the toy domain). */
export function defaultSimConfig(seed: number, domains: SimConfig['domains'] = {}): SimConfig {
  const r = validateSimConfig({ format: SIM_CONFIG_FORMAT, seed, sizePreset: 'toy', fidelity: 'canonical', startDayOfWeek: 0, dataPacks: [], features: {}, domains });
  if (!r.ok) throw new KernelError('range', `defaultSimConfig: ${r.error}`);
  return r.value;
}
