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
import lightPoolVert from '../assets/shaders/lightPool.vert.glsl?raw';
import lightPoolFrag from '../assets/shaders/lightPool.frag.glsl?raw';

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
  uWinQuality: { value: number };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uFogDensity: { value: number };
  uRoadGrid: { value: THREE.Vector4 };
}

function inject(src: string, anchor: string, code: string, after = true): string {
  if (!src.includes(anchor)) throw new Error(`Materials: shader anchor not found: ${anchor}`);
  return src.replace(anchor, after ? `${anchor}\n${code}` : `${code}\n${anchor}`);
}

export class Materials {
  readonly uniforms: SharedUniforms = {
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
    uWinQuality: { value: 2 },
    uFogNear: { value: 400 },
    uFogFar: { value: 2000 },
    uFogDensity: { value: 0 },
    uRoadGrid: { value: new THREE.Vector4(0, 0, 58, 5) },
  };
  readonly city: THREE.MeshStandardMaterial;
  readonly foliage: THREE.MeshStandardMaterial;
  readonly trunk: THREE.MeshStandardMaterial;
  readonly streetMetal: THREE.MeshStandardMaterial;
  readonly lampHead: THREE.MeshStandardMaterial;
  readonly wood: THREE.MeshStandardMaterial;
  readonly paintRed: THREE.MeshStandardMaterial;
  readonly bin: THREE.MeshStandardMaterial;
  readonly lightPool: THREE.ShaderMaterial;

  constructor() {
    const u = this.uniforms;
    this.city = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.8 });
    this.city.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = u.uNight;
      shader.uniforms.uLit = u.uLit;
      shader.uniforms.uTime = u.uTime;
      shader.uniforms.uWet = u.uWet;
      shader.uniforms.uPuddle = u.uPuddle;
      shader.uniforms.uRain = u.uRain;
      shader.uniforms.uRipples = u.uRipples;
      shader.uniforms.uWinQuality = u.uWinQuality;
      shader.uniforms.uFogDensity = u.uFogDensity;
      shader.uniforms.uRoadGrid = u.uRoadGrid;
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
        '#include <normal_fragment_maps>',
        `if (vMat.x < 0.07 && vMat.y < 0.01 && vCityNormal.y > 0.9) {
           vec2 q = vCityPos.xz;
           float t = uTime;
           vec2 g = vec2(sin(q.x * 1.7 + t * 1.3) + sin(q.x * 0.9 - q.y * 1.3 + t * 0.9) * 0.7,
                         sin(q.y * 1.9 - t * 1.1) + sin(q.y * 0.8 + q.x * 1.1 + t * 0.7) * 0.7);
           normal = normalize((viewMatrix * vec4(-g.x * 0.045, 1.0, -g.y * 0.045, 0.0)).xyz);
         }
         if (cityPuddle > 0.01 && uRipples > 0.5 && uRain > 0.02) {
           // rain ripples: expanding rings from drops landing at random spots in a grid of cells
           vec2 q = vCityPos.xz * 2.2;
           vec2 gr = vec2(0.0);
           for (int k = 0; k < 2; k++) {
             vec2 qq = q + float(k) * vec2(0.37, 0.61);
             vec2 cell = floor(qq);
             float h = cityHash(cell + float(k) * 7.0);
             float t = fract(uTime * (0.6 + 0.6 * h) + h * 3.7);
             vec2 c = cell + 0.25 + 0.5 * vec2(h, cityHash(cell.yx + 3.0));
             vec2 dv = qq - c;
             float r = length(dv);
             float ring = sin((r - t * 0.55) * 40.0) * smoothstep(0.0, 0.08, t * 0.55 - r + 0.08) * (1.0 - t) * step(r, t * 0.55);
             gr += (r > 1e-4 ? dv / r : vec2(0.0)) * ring * step(h, uRain * 1.2);
           }
           normal = normalize(normal + (viewMatrix * vec4(gr.x * 0.12, 0.0, gr.y * 0.12, 0.0)).xyz * cityPuddle);
         }`,
      );
      fs = inject(fs, '#include <roughnessmap_fragment>', 'roughnessFactor = mix(vMat.x, 0.08, cityWin); roughnessFactor = mix(roughnessFactor, 0.2, cityWetGloss); roughnessFactor = mix(roughnessFactor, 0.035, cityPuddle);');
      fs = inject(fs, '#include <metalnessmap_fragment>', 'metalnessFactor = mix(vMat.y, 0.5, cityWin) * (1.0 - cityPuddle);');
      fs = inject(
        fs,
        '#include <emissivemap_fragment>',
        'totalEmissiveRadiance += cityEmit * uNight * 0.9 + diffuseColor.rgb * cityGlow * (0.3 + uNight * 1.3);',
      );
      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };
    this.city.customProgramCacheKey = () => 'city-v3';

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
      },
      vertexShader: lightPoolVert,
      fragmentShader: lightPoolFrag,
      transparent: true,
      depthWrite: false,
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
  setWeather(wetness: number, puddles: number, rain: number, ripples: boolean): void {
    const u = this.uniforms;
    u.uWet.value = wetness;
    u.uPuddle.value = puddles;
    u.uRain.value = rain;
    u.uRipples.value = ripples ? 1 : 0;
  }

  /** Road grid for puddle placement: origin of the first junction, grid pitch, half road width. */
  setRoadGrid(originX: number, originZ: number, pitch: number, halfWidth: number): void {
    this.uniforms.uRoadGrid.value.set(originX, originZ, pitch, halfWidth);
  }

  dispose(): void {
    for (const m of [this.city, this.foliage, this.trunk, this.streetMetal, this.lampHead, this.wood, this.paintRed, this.bin, this.lightPool]) m.dispose();
  }
}
