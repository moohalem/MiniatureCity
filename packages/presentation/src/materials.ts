/** The textures and materials of the city. All of them are made when the page starts, and nothing is loaded. */
import { AddEquation, BufferGeometry, Camera, CustomBlending, DataTexture, DepthTexture, DoubleSide, Float32BufferAttribute, FloatType, GLSL3, LessEqualCompare, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, RedFormat, RepeatWrapping, Scene, SrcAlphaFactor, UnsignedIntType, Vector3, WebGLArrayRenderTarget, WebGLRenderTarget, ZeroFactor, type IUniform, type ShaderMaterialParameters, type WebGLRenderer } from 'three';
import type { CameraState } from './camera.js';
import type { Colour, Light } from './light.js';
import { QUALITY } from './quality.js';
import { CITY_FRAGMENT, CITY_VERTEX, DROPS, FULL_VERTEX, HOUSES, HOUSES_ACROSS, LAMP_FRAGMENT, LAMP_VERTEX, LAYERS, LAYER_SIZE, RAIN_FRAGMENT, RAIN_VERTEX, SHADOW_FRAGMENT, SHADOW_VERTEX, SKY_FRAGMENT, TEXTURE_FRAGMENT } from './shaders.js';

/** Pixels in each direction of the picture of all lamp light. */
export const LAMP_PIXELS = 2048;

/** Smooth edges for leaves and paint. The picture itself must stay opaque there, or the page shines through it. */
const SOFT = { alphaToCoverage: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor } as const;

/** Drawn over the whole picture. */
export function fullMesh(material: RawShaderMaterial, corners = 3): Mesh {
  // The shader does not use the corners, but Three.js counts them.
  const mesh = new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(new Float32Array(3 * corners), 3)), material);
  mesh.frustumCulled = false;
  return mesh;
}

export class Materials {
  readonly #textures = new WebGLArrayRenderTarget(LAYER_SIZE, LAYER_SIZE, LAYERS, { minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, anisotropy: 8, depthBuffer: false });
  readonly shadowTarget = new WebGLRenderTarget(QUALITY.high.shadows, QUALITY.high.shadows, { format: RedFormat, depthTexture: new DepthTexture(QUALITY.high.shadows, QUALITY.high.shadows, UnsignedIntType) });
  readonly lampTarget = new WebGLRenderTarget(LAMP_PIXELS, LAMP_PIXELS, { depthBuffer: false });
  /** The city upside down, as a street in the rain shows it. Its smaller copies are for stones that are wet and rough. */
  readonly mirrorTarget = new WebGLRenderTarget(1, 1, { minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });
  /** For each building, the part of its windows that shine, from 0 to 1. */
  readonly windows = new DataTexture(new Float32Array(HOUSES), HOUSES_ACROSS, HOUSES / HOUSES_ACROSS, RedFormat, FloatType);
  readonly #uniforms = {
    uSun: { value: new Vector3() },
    uSunCol: { value: new Vector3() },
    uAbove: { value: new Vector3() },
    uBelow: { value: new Vector3() },
    uFog: { value: new Vector3() },
    uSunAt: { value: new Vector3() },
    uSunShine: { value: new Vector3() },
    uZenith: { value: new Vector3() },
    uStars: { value: 0 },
    uLamps: { value: 0 },
    uWindows: { value: this.windows },
    uFogDensity: { value: 0 },
    uShadow: { value: this.shadowTarget.depthTexture },
    uShadowMatrix: { value: new Matrix4() },
    uShadowPixel: { value: 0 },
    uLampLight: { value: this.lampTarget.texture },
    uLampMatrix: { value: new Matrix4() },
    uTextures: { value: this.#textures.texture },
    uWet: { value: 0 },
    uRain: { value: 0 },
    uFall: { value: 0 },
    uDrop: { value: 0 },
    uBox: { value: 1 },
    uCorner: { value: new Vector3() },
    uMirror: { value: this.mirrorTarget.texture },
    uMirrorMatrix: { value: new Matrix4() },
    uMirrored: { value: 0 },
    // Version 1's lamps light a circle of 22 m.
    uReach: { value: 23 },
    uColour: { value: new Vector3(0.31, 0.22, 0.12) },
  } satisfies Record<string, IUniform>;

  readonly city = this.#make(CITY_VERTEX, CITY_FRAGMENT);
  readonly moving = this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { MOVING: 1 } });
  /** For the ground, for what lies on it, and for paint on top of both. Each one is drawn over the one before. */
  readonly ground = [
    this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { GROUND: 1 } }),
    this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { GROUND: 1 }, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { GROUND: 1, PAINT: 1 }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, ...SOFT }),
  ] as const;
  /** Stations: their glass is seen through, and hides nothing. */
  readonly station = this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { GROUND: 1, STATION: 1 } });
  readonly glass = this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { GROUND: 1, STATION: 1, GLASS: 1 }, side: DoubleSide, transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor });
  readonly stationShadow = this.#make(SHADOW_VERTEX, SHADOW_FRAGMENT, { defines: { GROUND: 1 }, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, colorWrite: false });
  readonly tree = this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { TREE: 1 }, side: DoubleSide, ...SOFT });
  /** Far away, leaves are not cut out. Then the graphics chip can skip everything that is hidden, which it cannot do behind holes. */
  readonly farTree = this.#make(CITY_VERTEX, CITY_FRAGMENT, { defines: { TREE: 1, SOLID: 1 }, side: DoubleSide });
  readonly shadow = this.#make(SHADOW_VERTEX, SHADOW_FRAGMENT, { polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, colorWrite: false });
  readonly movingShadow = this.#make(SHADOW_VERTEX, SHADOW_FRAGMENT, { defines: { MOVING: 1 }, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, colorWrite: false });
  readonly treeShadow = this.#make(SHADOW_VERTEX, SHADOW_FRAGMENT, { side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, colorWrite: false });
  readonly lamp = this.#make(LAMP_VERTEX, LAMP_FRAGMENT, { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, depthTest: false, depthWrite: false, side: DoubleSide });
  /** One for the picture, and one for the mirror. */
  readonly skies = [0, 1].map(() => fullMesh(this.#make(FULL_VERTEX, SKY_FRAGMENT, { depthTest: false, depthWrite: false }))) as [Mesh, Mesh];
  readonly rain = fullMesh(this.#make(RAIN_VERTEX, RAIN_FRAGMENT, { transparent: true, depthWrite: false, side: DoubleSide }), DROPS * 6);

  constructor() {
    const depth = this.shadowTarget.depthTexture!;
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    for (const sky of this.skies) sky.renderOrder = -1;
    this.rain.renderOrder = 3;
  }

  #make(vertexShader: string, fragmentShader: string, more: ShaderMaterialParameters = {}): RawShaderMaterial {
    return new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms: this.#uniforms, ...more });
  }

  /** Paints the textures. Again after the browser threw the graphics memory away. */
  paint(renderer: WebGLRenderer): void {
    const uniforms = { uLayer: { value: 0 }, uSize: { value: LAYER_SIZE } };
    const material = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: FULL_VERTEX, fragmentShader: TEXTURE_FRAGMENT, uniforms, depthTest: false, depthWrite: false });
    const [scene, camera] = [new Scene().add(fullMesh(material)), new Camera()];
    for (let layer = 0; layer < LAYERS; layer++) {
      // The smaller copies are made once, after the last layer.
      this.#textures.texture.generateMipmaps = layer === LAYERS - 1;
      uniforms.uLayer.value = layer;
      renderer.setRenderTarget(this.#textures, layer);
      renderer.render(scene, camera);
    }
    renderer.setRenderTarget(null);
    material.dispose();
  }

  /** What the textures, the shadows and the lamp light need on the graphics chip. */
  get bytes(): number {
    // The textures with their smaller copies, depth and an unused colour for the shadows, and four bytes for the lamp light.
    return (LAYER_SIZE ** 2 * LAYERS * 4 * 4) / 3 + this.shadowTarget.width ** 2 * (4 + 1) + LAMP_PIXELS ** 2 * 4;
  }

  /** Rain in a box around the point that the camera looks at, from 0 to 1, and how wet the ground is. `time` is how long it has rained, in seconds. */
  pour(rain: number, wet: number, time: number, { x, y, distance }: CameraState): void {
    const u = this.#uniforms;
    // The box has few sizes, so that the drops do not swarm when the camera goes nearer.
    const box = 2 ** Math.ceil(Math.log2(Math.max(16, distance * 1.6)));
    this.rain.visible = rain > 0;
    u.uRain.value = rain;
    u.uWet.value = wet;
    u.uBox.value = box;
    u.uCorner.value.set(x - box / 2, 0, -y - box / 2);
    u.uDrop.value = (time * 1.4) % 1;
    u.uFall.value = (time * 0.85) % 1;
  }

  /** The camera that draws the mirror, and how much of it is seen: from 0 to 1. */
  mirror(camera: Camera, part: number): void {
    const u = this.#uniforms;
    u.uMirrored.value = part;
    u.uMirrorMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  }

  shine(light: Light, fogDensity: number): void {
    const u = this.#uniforms;
    const set = (to: Vector3, [r, g, b]: Colour): void => void to.set(r, g, b);
    u.uSun.value.set(light.from.x, light.from.up, -light.from.y);
    u.uSunAt.value.set(light.sun.x, light.sun.up, -light.sun.y);
    set(u.uSunCol.value, light.colour);
    set(u.uSunShine.value, light.sunColour);
    set(u.uAbove.value, light.above);
    set(u.uBelow.value, light.below);
    set(u.uFog.value, light.horizon);
    set(u.uZenith.value, light.zenith);
    u.uStars.value = light.stars;
    u.uLamps.value = light.lamps;
    u.uFogDensity.value = fogDensity;
  }

  /** The two cameras that made the pictures of the shadows and of the lamp light. */
  lookThrough(kind: 'shadow' | 'lamps', camera: Camera, pixel: number): void {
    const u = this.#uniforms;
    (kind === 'shadow' ? u.uShadowMatrix : u.uLampMatrix).value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (kind === 'shadow') u.uShadowPixel.value = pixel;
  }
}
