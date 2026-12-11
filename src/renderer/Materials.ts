/**
 * Material system. One customised MeshStandardMaterial renders every static
 * city surface (its per-vertex attributes select roughness, windows and glow);
 * small dedicated materials cover instanced vegetation and street furniture.
 */
import * as THREE from 'three';
import cityVert from '../assets/shaders/city.vert.glsl?raw';
import cityFrag from '../assets/shaders/city.frag.glsl?raw';
import cityFacade from '../assets/shaders/cityFacade.glsl?raw';
import cityWet from '../assets/shaders/cityWet.glsl?raw';
import groundFrag from '../assets/shaders/ground.frag.glsl?raw';
import groundWet from '../assets/shaders/groundWet.glsl?raw';
import cityRefl from '../assets/shaders/cityRefl.glsl?raw';
import lightPoolVert from '../assets/shaders/lightPool.vert.glsl?raw';
import lightPoolFrag from '../assets/shaders/lightPool.frag.glsl?raw';
import lampBeamVert from '../assets/shaders/lampBeam.vert.glsl?raw';
import lampBeamFrag from '../assets/shaders/lampBeam.frag.glsl?raw';
import { puddleSeedOffset } from './WetSurface';

export interface SharedUniforms {
  uNight: { value: number };
  uLit: { value: number };
  uTime: { value: number };
  /** Deterministic simulation clock time in seconds (for emergency flashes & indicators). */
  uSimTime: { value: number };
  /** Progressive street-lamp activation 0..1. */
  uLampLevel: { value: number };
  uLampScale: { value: number };
  uWet: { value: number };
  uPuddle: { value: number };
  uRain: { value: number };
  uRipples: { value: number };
  uPuddleSeed: { value: number };
  uPuddleQuality: { value: number };
  uRippleQuality: { value: number };
  uRippleEnergy: { value: number };
  uWinQuality: { value: number };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uFogDensity: { value: number };
  uRoadGrid: { value: THREE.Vector4 };
  uPlanarRefl: { value: THREE.Texture };
  uReflMatrix: { value: THREE.Matrix4 };
  uReflTexelSize: { value: THREE.Vector2 };
  uReflStrength: { value: number };
  uReflTaps: { value: number };
}

function inject(src: string, anchor: string, code: string, after = true): string {
  if (!src.includes(anchor)) throw new Error(`Materials: shader anchor not found: ${anchor}`);
  return src.replace(anchor, after ? `${anchor}\n${code}` : `${code}\n${anchor}`);
}

export class Materials {
  private readonly defaultReflTex: THREE.DataTexture;
  readonly uniforms: SharedUniforms;
  readonly city: THREE.MeshStandardMaterial;
  readonly ground: THREE.MeshStandardMaterial;
  readonly foliage: THREE.MeshStandardMaterial;
  readonly trunk: THREE.MeshStandardMaterial;
  readonly streetMetal: THREE.MeshStandardMaterial;
  readonly lampHead: THREE.MeshStandardMaterial;
  readonly wood: THREE.MeshStandardMaterial;
  readonly paintRed: THREE.MeshStandardMaterial;
  readonly bin: THREE.MeshStandardMaterial;
  readonly lightPool: THREE.ShaderMaterial;
  readonly lampBeam: THREE.ShaderMaterial;

  constructor() {
    this.defaultReflTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this.defaultReflTex.colorSpace = THREE.LinearSRGBColorSpace;
    this.defaultReflTex.needsUpdate = true;
    this.uniforms = {
      uNight: { value: 0 },
      uLit: { value: 0 },
      uTime: { value: 0 },
      uSimTime: { value: 0 },
      uLampLevel: { value: 0 },
      uLampScale: { value: 1 },
      uWet: { value: 0 },
      uPuddle: { value: 0 },
      uRain: { value: 0 },
      uRipples: { value: 0 },
      uPuddleSeed: { value: 0 },
      uPuddleQuality: { value: 2 },
      uRippleQuality: { value: 2 },
      uRippleEnergy: { value: 0 },
      uWinQuality: { value: 2 },
      uFogNear: { value: 400 },
      uFogFar: { value: 2000 },
      uFogDensity: { value: 0 },
      uRoadGrid: { value: new THREE.Vector4(0, 0, 58, 5) },
      uPlanarRefl: { value: this.defaultReflTex },
      uReflMatrix: { value: new THREE.Matrix4() },
      uReflTexelSize: { value: new THREE.Vector2(0, 0) },
      uReflStrength: { value: 0 },
      uReflTaps: { value: 1 },
    };
    const u = this.uniforms;
    this.city = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.8 });
    this.city.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = u.uNight;
      shader.uniforms.uLit = u.uLit;
      shader.uniforms.uTime = u.uTime;
      shader.uniforms.uWet = u.uWet;
      shader.uniforms.uWinQuality = u.uWinQuality;
      shader.uniforms.uFogDensity = u.uFogDensity;
      let vs = inject(shader.vertexShader, '#include <common>', cityVert);
      vs = inject(
        vs,
        '#include <begin_vertex>',
        `vMat = aMat; vFacade = aFacade; vFaceUv = aFaceUv; vFace = aFace;
         vCityPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vCityNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
      let fs = inject(shader.fragmentShader, '#include <common>', cityFrag);
      fs = inject(fs, '#include <color_fragment>', `${cityFacade}\n${cityWet}`);
      fs = inject(
        fs,
        '#include <roughnessmap_fragment>',
        `roughnessFactor = mix(vMat.x, 0.08, cityWin);
         roughnessFactor = mix(roughnessFactor, 0.22, cityWetGloss);`,
      );
      fs = inject(fs, '#include <metalnessmap_fragment>', 'metalnessFactor = mix(vMat.y, 0.5, cityWin);');
      fs = inject(
        fs,
        '#include <emissivemap_fragment>',
        'totalEmissiveRadiance += cityEmit * uNight * 0.9 + diffuseColor.rgb * cityGlow * (0.3 + uNight * 1.3);',
      );
      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };
    this.city.customProgramCacheKey = () => 'city-v5';

    // Dedicated ground/road material: carries Phase 7C wet asphalt, organic puddles,
    // rain ripples, and bounded y = 0 planar reflections without inflating building register pressure.
    this.ground = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.8 });
    this.ground.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.uniforms.uWet = u.uWet;
      shader.uniforms.uPuddle = u.uPuddle;
      shader.uniforms.uRain = u.uRain;
      shader.uniforms.uRipples = u.uRipples;
      shader.uniforms.uPuddleSeed = u.uPuddleSeed;
      shader.uniforms.uPuddleQuality = u.uPuddleQuality;
      shader.uniforms.uRippleQuality = u.uRippleQuality;
      shader.uniforms.uRippleEnergy = u.uRippleEnergy;
      shader.uniforms.uFogDensity = u.uFogDensity;
      shader.uniforms.uRoadGrid = u.uRoadGrid;
      shader.uniforms.uPlanarRefl = u.uPlanarRefl;
      shader.uniforms.uReflMatrix = u.uReflMatrix;
      shader.uniforms.uReflTexelSize = u.uReflTexelSize;
      shader.uniforms.uReflStrength = u.uReflStrength;
      shader.uniforms.uReflTaps = u.uReflTaps;
      let vs = inject(
        shader.vertexShader,
        '#include <common>',
        `attribute vec3 aMat;
         varying vec3 vMat;
         varying vec3 vCityPos;
         varying vec3 vCityNormal;`,
      );
      vs = inject(
        vs,
        '#include <begin_vertex>',
        `vMat = aMat;
         vCityPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vCityNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
      let fs = inject(shader.fragmentShader, '#include <common>', groundFrag);
      fs = inject(fs, '#include <color_fragment>', groundWet);
      fs = inject(
        fs,
        '#include <normal_fragment_maps>',
        `if (vMat.x < 0.07 && vMat.y < 0.01 && vCityNormal.y > 0.9) {
           vec2 q = vCityPos.xz;
           float t = uTime;
           vec2 g = vec2(sin(q.x * 1.7 + t * 1.3) + sin(q.x * 0.9 - q.y * 1.3 + t * 0.9) * 0.7,
                         sin(q.y * 1.9 - t * 1.1) + sin(q.y * 0.8 + q.x * 1.1 + t * 0.7) * 0.7);
           normal = normalize((viewMatrix * vec4(-g.x * 0.045, 1.0, -g.y * 0.045, 0.0)).xyz);
         }
         if (dot(cityRippleGrad, cityRippleGrad) > 1e-6) {
           normal = normalize(normal + (viewMatrix * vec4(cityRippleGrad.x * 0.16, 0.0, cityRippleGrad.y * 0.16, 0.0)).xyz);
         }`,
      );
      fs = inject(
        fs,
        '#include <roughnessmap_fragment>',
        `roughnessFactor = mix(vMat.x, cityWetRough, cityWetGloss);
         roughnessFactor = mix(roughnessFactor, 0.025 + (1.0 - cityPuddleDepth) * 0.032, cityPuddle);`,
      );
      fs = inject(
        fs,
        '#include <metalnessmap_fragment>',
        'metalnessFactor = vMat.y * (1.0 - max(cityPuddle, cityRoadRefl));',
      );
      fs = inject(fs, '#include <aomap_fragment>', cityRefl);
      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };
    this.ground.customProgramCacheKey = () => 'ground-v1';

    this.foliage = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, flatShading: true });
    this.foliage.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.vertexShader = inject(shader.vertexShader, '#include <common>', 'uniform float uTime;');
      shader.vertexShader = inject(
        shader.vertexShader,
        '#include <begin_vertex>',
        `#ifdef USE_INSTANCING
           vec3 tp = instanceMatrix[3].xyz;
           float sw = sin(uTime * 1.3 + tp.x * 0.31 + tp.z * 0.23) * 0.05 * max(position.y - 1.0, 0.0);
           transformed.x += sw; transformed.z += sw * 0.6;
         #endif`,
      );
    };
    this.foliage.customProgramCacheKey = () => 'foliage-v1';

    this.trunk = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.36, 0.26, 0.18, THREE.SRGBColorSpace), roughness: 0.95 });
    this.streetMetal = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.22, 0.23, 0.25, THREE.SRGBColorSpace), roughness: 0.5, metalness: 0.6 });
    this.lampHead = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(0.95, 0.92, 0.85, THREE.SRGBColorSpace),
      emissive: new THREE.Color().setRGB(1.0, 0.78, 0.48, THREE.SRGBColorSpace),
      emissiveIntensity: 0,
      roughness: 0.4,
    });
    this.wood = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.55, 0.38, 0.24, THREE.SRGBColorSpace), roughness: 0.8 });
    this.paintRed = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.8, 0.14, 0.1, THREE.SRGBColorSpace), roughness: 0.5 });
    this.bin = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.18, 0.32, 0.24, THREE.SRGBColorSpace), roughness: 0.6 });
    this.lightPool = new THREE.ShaderMaterial({
      uniforms: {
        uLampLevel: u.uLampLevel,
        uLampScale: u.uLampScale,
        uColor: { value: new THREE.Color().setRGB(1.0, 0.74, 0.44, THREE.SRGBColorSpace) },
        uFogNear: u.uFogNear,
        uFogFar: u.uFogFar,
        uFogDensity: u.uFogDensity,
        uRain: u.uRain,
        uWet: u.uWet,
      },
      vertexShader: lightPoolVert,
      fragmentShader: lightPoolFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -1,
    });
    this.lampBeam = new THREE.ShaderMaterial({
      uniforms: {
        uLampLevel: u.uLampLevel,
        uLampScale: u.uLampScale,
        uColor: { value: new THREE.Color().setRGB(1.0, 0.78, 0.48, THREE.SRGBColorSpace) },
        uTime: u.uTime,
        uFogNear: u.uFogNear,
        uFogFar: u.uFogFar,
        uFogDensity: u.uFogDensity,
        uRain: u.uRain,
      },
      vertexShader: lampBeamVert,
      fragmentShader: lampBeamFrag,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
  }

  /** Called every frame from the environment state. */
  update(night: number, litFraction: number, time: number, simTimeSec = time, lampLevel = night): void {
    const u = this.uniforms;
    u.uNight.value = night;
    u.uLit.value = litFraction;
    u.uTime.value = time;
    u.uSimTime.value = simTimeSec;
    u.uLampLevel.value = lampLevel;
    this.lampHead.emissiveIntensity = lampLevel * 2.8;
  }

  /** Atmospheric fog and quality parameters for street lamps & building windows. */
  setLightingContext(fogNear: number, fogFar: number, fogDensity: number, windowQuality: number, lampScale: number): void {
    const u = this.uniforms;
    u.uFogNear.value = fogNear;
    u.uFogFar.value = fogFar;
    u.uFogDensity.value = fogDensity;
    u.uWinQuality.value = windowQuality;
    u.uLampScale.value = lampScale;
  }

  /** Weather inputs for the city surfaces. */
  setWeather(wetness: number, puddles: number, rain: number, ripples: boolean, rippleEnergy = rain): void {
    const u = this.uniforms;
    u.uWet.value = wetness;
    u.uPuddle.value = puddles;
    u.uRain.value = rain;
    u.uRipples.value = ripples ? 1 : 0;
    u.uRippleEnergy.value = rippleEnergy;
  }

  /** Quality tier parameters for organic puddle detail and rain ripples. */
  setWetSurfaceQuality(puddleQuality: number, rippleQuality: number): void {
    this.uniforms.uPuddleQuality.value = puddleQuality;
    this.uniforms.uRippleQuality.value = rippleQuality;
  }

  /** Deterministic city-seed offset for organic puddle placement. */
  setPuddleSeed(seed: string): void {
    this.uniforms.uPuddleSeed.value = puddleSeedOffset(seed);
  }

  /** Bind the planar reflection render target (or 1×1 fallback texture) and transform. */
  setPlanarReflection(
    texture: THREE.Texture,
    matrix: THREE.Matrix4,
    texelX: number,
    texelY: number,
    strength: number,
    filterTaps: number,
  ): void {
    const u = this.uniforms;
    u.uPlanarRefl.value = texture;
    u.uReflMatrix.value.copy(matrix);
    u.uReflTexelSize.value.set(texelX, texelY);
    u.uReflStrength.value = strength;
    u.uReflTaps.value = filterTaps;
  }

  /** Road grid for puddle placement: origin of the first junction, grid pitch, half road width. */
  setRoadGrid(originX: number, originZ: number, pitch: number, halfWidth: number): void {
    this.uniforms.uRoadGrid.value.set(originX, originZ, pitch, halfWidth);
  }

  dispose(): void {
    this.defaultReflTex.dispose();
    for (const m of [this.city, this.ground, this.foliage, this.trunk, this.streetMetal, this.lampHead, this.wood, this.paintRed, this.bin, this.lightPool, this.lampBeam]) m.dispose();
  }
}
