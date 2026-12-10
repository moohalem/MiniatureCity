import type { Rect } from '../world/City';

/** Orbit camera state: looks at `target` from `distance`, at `yaw` around +y and `pitch` above the horizon. */
export interface OrbitState {
  tx: number;
  ty: number;
  tz: number;
  distance: number;
  /** Radians; 0 = camera south of the target looking north. */
  yaw: number;
  /** Radians above the horizontal. */
  pitch: number;
}

export type PresetName = 'isometric' | 'overview' | 'top' | 'street' | 'skyline';

export const PRESET_LABELS: Record<PresetName, string> = {
  isometric: 'Isometric',
  overview: 'Overview',
  top: 'Top-down',
  street: 'Street',
  skyline: 'Skyline',
};

const ISO_PITCH = Math.atan(1 / Math.SQRT2); // 35.26°, true isometric elevation

export function presetState(name: PresetName, bounds: Rect, fovDeg: number, yaw = Math.PI / 4): OrbitState {
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cz = (bounds.z0 + bounds.z1) / 2;
  const size = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0);
  const fit = (size * 0.62) / Math.tan(((fovDeg / 2) * Math.PI) / 180);
  switch (name) {
    case 'isometric':
      return { tx: cx, ty: 0, tz: cz, distance: fit * 1.05, yaw, pitch: ISO_PITCH };
    case 'overview':
      return { tx: cx, ty: 0, tz: cz, distance: fit * 1.25, yaw, pitch: 0.85 };
    case 'top':
      return { tx: cx, ty: 0, tz: cz, distance: fit * 1.15, yaw: 0, pitch: 1.5 };
    case 'street':
      return { tx: cx + size * 0.08, ty: 2, tz: cz + size * 0.05, distance: 70, yaw: yaw + 0.3, pitch: 0.16 };
    case 'skyline':
      return { tx: cx, ty: 20, tz: cz, distance: fit * 0.75, yaw: yaw + Math.PI / 2, pitch: 0.12 };
  }
}
