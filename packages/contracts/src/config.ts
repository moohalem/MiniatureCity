/**
 * `SimConfig`: the deterministic identity of a run (ARCHITECTURE.md §11). Types only: `sim-host`
 * validates, hashes and stores it.
 */
import type { DayOfWeek, JsonValue } from '@cityscape/kernel';

/** The data pack that holds the city: its world, and each domain's own section. */
export const CORE_PACK_ID = 'core';

export const SIM_CONFIG_FORMAT = 1;

/** A data pack the run is pinned to: id, version and pack hash (ADR-025, plan §9.4 G6). */
export type PackPin = { readonly id: string; readonly version: string; readonly hash: number };

export type SimConfig = {
  readonly format: typeof SIM_CONFIG_FORMAT;
  /** u32 run seed (keyed RNG, ADR-008). */
  readonly seed: number;
  /** City size: a size of the `cities` pack. Without `city` it is only a label. */
  readonly sizePreset: string;
  /**
   * The generated city (ADR-038): a character of the `cities` pack, and the version of the generator.
   * Missing in a run of the authored district, and in a run without a world. Domains must not read it.
   */
  readonly city?: { readonly character: string; readonly generator: number };
  /** `canonical` ignores attention (CI, benchmarks); `attention` follows the camera (SIMULATION §6). */
  readonly fidelity: 'canonical' | 'attention';
  /** Day of week of day 0 (0 = Monday). */
  readonly startDayOfWeek: DayOfWeek;
  /** Data packs, sorted by id, ids unique. */
  readonly dataPacks: readonly PackPin[];
  /** Feature flags. */
  readonly features: { readonly [flag: string]: boolean };
  /** Per-domain settings, by domain name (each domain validates its own). */
  readonly domains: { readonly [domain: string]: JsonValue };
};
