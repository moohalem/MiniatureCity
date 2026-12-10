import * as THREE from 'three';
import type { LightingState } from '../environment/DayNight';
import type { Rect } from '../world/City';
import { fitShadowCamera, installSoftShadows } from './Shadows';
import { SHADOW_ONLY_LAYER } from './layers';

installSoftShadows();

/** Key directional light (sun or moon) plus sky/ground hemisphere fill. */
export class Lighting {
  readonly key: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly group = new THREE.Group();
  private bounds: Rect = { x0: -200, z0: -200, x1: 200, z1: 200 };
  private maxHeight = 120;
  private soft = true;
  /** Penumbra width on the ground, in metres (a soft, slightly overcast-studio sun). */
  softness = 0.9;
  /** Extra ground margin the shadow map must cover (the tabletop around the diorama). */
  margin = 0;

  constructor() {
    this.key = new THREE.DirectionalLight(0xffffff, 3);
    this.key.castShadow = true;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.35;
    // shadow-only casters (low-detail vehicle bodies) live on their own layer
    this.key.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    this.hemi = new THREE.HemisphereLight(0xbcd0ff, 0x6b5a48, 1);
    this.group.add(this.key, this.key.target, this.hemi);
    this.group.name = 'lighting';
  }

  setCityBounds(bounds: Rect, maxHeight: number): void {
    this.bounds = bounds;
    this.maxHeight = maxHeight;
  }

  setShadowQuality(enabled: boolean, mapSize: number, soft: boolean): void {
    this.key.castShadow = enabled;
    if (this.key.shadow.mapSize.x !== mapSize) {
      this.key.shadow.mapSize.set(mapSize, mapSize);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
    this.soft = soft;
  }

  apply(state: LightingState & { shadow?: number }): void {
    this.key.shadow.intensity = state.shadow ?? 1;
    this.key.color.setRGB(...state.keyColor, THREE.SRGBColorSpace);
    this.key.intensity = state.keyIntensity;
    this.hemi.color.setRGB(...state.hemiSky, THREE.SRGBColorSpace);
    this.hemi.groundColor.setRGB(...state.hemiGround, THREE.SRGBColorSpace);
    this.hemi.intensity = state.hemiIntensity;
    const b = this.bounds;
    const m = this.margin;
    fitShadowCamera(this.key, state.keyDir, { x0: b.x0 - m, z0: b.z0 - m, x1: b.x1 + m, z1: b.z1 + m }, this.maxHeight, m > 0 ? -7 : -1);
    // keep the penumbra a constant size in the world whatever the map resolution
    const cam = this.key.shadow.camera;
    const metresPerTexel = (cam.right - cam.left) / this.key.shadow.mapSize.x;
    this.key.shadow.radius = this.soft ? Math.min(14, Math.max(1.5, this.softness / metresPerTexel)) : 1;
  }
}
