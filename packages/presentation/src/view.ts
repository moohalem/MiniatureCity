/** The city in 3D on a canvas. It draws only when something has changed. */
import { OrthographicCamera, PerspectiveCamera, WebGLRenderer, type Camera, type Scene, type WebGLRenderTarget } from 'three';
import { between, drag, eyeOf, groundAt, keepInside, rayThrough, turn, wholeCity, zoom, type CameraState, type Vector } from './camera.js';
import { Corners } from './corners.js';
import { contains, type Point } from './geometry.js';
import { boxFor, lightAt, type Light, type LightBox } from './light.js';
import { LAMP_PIXELS, Materials, SHADOW_PIXELS } from './materials.js';
import { houseAt } from './pick.js';
import type { StandIn } from './recording.js';
import { CityScene, LAYER } from './scene.js';
import { aim, near, sightOf, wideSight } from './sight.js';
import { Sharpness } from './sharpness.js';
import type { Layout, Use } from './types.js';

/** The light changes in steps of this many hours, which is a quarter of a minute. */
const LIGHT_STEP = 1 / 240;
/** And not more often than this, in ms, because the shadows are drawn again each time. */
const LIGHT_PAUSE = 100;
/** In a box that is wider than this, the shadow of a car is only a few points long, so it need not move. In metres from its middle. */
const STILL = 600;
const DOWN: Vector = { x: 0, y: 0, up: 1 };
/** The camera has done two thirds of its way after this time, in ms. */
const EASE = 90;
/** A pointer that moves by fewer pixels than this has clicked. */
const CLICK = 5;

/** What Safari sends for two fingers on the trackpad, in place of the wheel. */
interface GestureEvent extends UIEvent {
  readonly scale: number;
  readonly rotation: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** How a picture was made. */
export interface Picture {
  /** The time of the picture, and how long the page worked for it, in ms. */
  readonly at: number;
  readonly work: number;
  readonly sharpness: number;
  /** For the picture, the shadows and the lamp light together. */
  readonly calls: number;
  readonly triangles: number;
}

/** Ground, houses and trees are the picture with nothing else in it. `corners` is the picture once more, with the darker corners of a trial (corners.ts). */
export const PARTS = ['shadows', 'lamps', 'ground', 'houses', 'trees', 'picture', 'corners'] as const;
export type Part = (typeof PARTS)[number];

export class CityView {
  /** Hears about every picture. For the speed check. */
  onPicture: ((picture: Picture) => void) | undefined;
  readonly #canvas: HTMLCanvasElement;
  readonly #layout: Layout;
  readonly #onPick: (facility: number | undefined, freeLot?: Use) => void;
  readonly #renderer: WebGLRenderer;
  readonly #camera = new PerspectiveCamera();
  readonly #materials = new Materials();
  readonly #city: CityScene;
  readonly #size: number;
  #hour = 12;
  #light: Light = lightAt(12);
  #lightAt = -Infinity;
  /** What the pictures of the shadows and of the lamp light show, and for which camera the things in sight were chosen. */
  #shadow: { readonly box: LightBox; readonly light: Light } | undefined;
  #lamps: LightBox | undefined;
  #chosen: { readonly at: CameraState; readonly aspect: number } | undefined;
  /** Something moves, so its shadows do too. */
  #moving = false;
  #corners: Corners | undefined;
  readonly #sharpness = new Sharpness(devicePixelRatio);
  #at: CameraState;
  /** Where the camera goes. */
  #goal: CameraState;
  #marked: number | undefined;
  /** When the last picture was drawn, while the camera moves. */
  #last: number | undefined;
  #waiting = false;

  /** Throws if the browser has no WebGL. `onPick` hears which building was clicked, or that none was. */
  constructor(canvas: HTMLCanvasElement, layout: Layout, onPick: (facility: number | undefined, freeLot?: Use) => void) {
    this.#canvas = canvas;
    this.#layout = layout;
    this.#onPick = onPick;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.#renderer.autoClear = false;
    this.#renderer.info.autoReset = false;
    this.#size = Math.max(layout.east - layout.west, layout.north - layout.south);
    this.#materials.paint(this.#renderer);
    this.#city = new CityScene(layout, this.#materials);
    this.#city.picture.add(this.#materials.sky);
    this.#camera.layers.enableAll();
    this.#at = this.#goal = wholeCity(layout, this.#aspect);
    new ResizeObserver(() => this.#redraw()).observe(canvas);
    canvas.addEventListener('webglcontextrestored', () => {
      this.#materials.paint(this.#renderer);
      this.#shadow = this.#lamps = undefined;
      this.#redraw();
    });
    this.#listen();
  }

  get #aspect(): number {
    return this.#canvas.clientWidth / this.#canvas.clientHeight || 1;
  }

  /** Marks a building, or none. */
  mark(facility: number | undefined): void {
    if (facility === this.#marked) return;
    this.#marked = facility;
    this.#city.mark(facility);
    this.#redraw();
  }

  /** The time of day, in hours from 0 to 24. */
  time(hour: number): void {
    const step = Math.floor(hour / LIGHT_STEP) * LIGHT_STEP;
    const now = performance.now();
    if (step === this.#hour || now - this.#lightAt < LIGHT_PAUSE) return;
    this.#lightAt = now;
    this.#hour = step;
    this.#light = lightAt(step);
    this.#redraw();
  }

  /** Shows the whole city again. */
  home(): void {
    // The short way around.
    const turns = Math.round(this.#goal.yaw / (2 * Math.PI)) * 2 * Math.PI;
    this.#go({ ...wholeCity(this.#layout, this.#aspect), yaw: turns });
  }

  /** In parts of a circle: to the side, and up. */
  turn(yaw: number, pitch = 0): void {
    this.#go(turn(this.#goal, yaw * 2 * Math.PI, pitch * 2 * Math.PI));
  }

  /** `times` below 1 goes nearer. */
  zoom(times: number, towards?: Point): void {
    this.#go(zoom(this.#goal, times, towards));
  }

  #go(goal: CameraState): void {
    this.#goal = keepInside(goal, this.#layout, this.#aspect);
    this.#redraw();
  }

  /** From the camera through a point of the canvas, in pixels. */
  #ray(x: number, y: number): { readonly eye: Vector; readonly ray: Vector } {
    const { clientWidth, clientHeight } = this.#canvas;
    return { eye: eyeOf(this.#at), ray: rayThrough(this.#at, this.#aspect, (2 * x) / clientWidth - 1, 1 - (2 * y) / clientHeight) };
  }

  #listen(): void {
    const canvas = this.#canvas;
    /** Where the fingers are. A mouse is one finger. */
    const fingers = new Map<number, Point>();
    let moved = 0;
    const listen = <E extends Event>(name: string, react: (e: E) => void): void => canvas.addEventListener(name, react as (e: Event) => void, { passive: false });
    /** What is under a point of the page, on the ground. */
    const ground = (e: { readonly clientX: number; readonly clientY: number }): Point | undefined => {
      const { left, top } = canvas.getBoundingClientRect();
      const { eye, ray } = this.#ray(e.clientX - left, e.clientY - top);
      return groundAt(eye, ray);
    };

    listen<PointerEvent>('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      if (fingers.size === 0) moved = 0;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    for (const name of ['pointerup', 'pointercancel']) listen<PointerEvent>(name, (e) => void fingers.delete(e.pointerId));
    listen('contextmenu', (e) => e.preventDefault());
    listen<PointerEvent>('pointermove', (e) => {
      const before = fingers.get(e.pointerId);
      if (before === undefined) return;
      const after = { x: e.clientX, y: e.clientY };
      const [right, down] = [after.x - before.x, after.y - before.y].map((d) => d / canvas.clientHeight) as [number, number];
      moved += Math.hypot(after.x - before.x, after.y - before.y);
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      fingers.set(e.pointerId, after);
      if (other !== undefined) {
        // Two fingers move the ground, and their distance and direction zoom and turn.
        const [a, b] = [before, after].map((p) => ({ far: Math.hypot(p.x - other.x, p.y - other.y), way: Math.atan2(p.y - other.y, p.x - other.x) })) as [{ far: number; way: number }, { far: number; way: number }];
        const angle = Math.atan2(Math.sin(b.way - a.way), Math.cos(b.way - a.way));
        this.#go(turn(zoom(drag(this.#goal, right / 2, down / 2), Math.max(1, a.far) / Math.max(1, b.far)), angle));
      } else if (e.shiftKey || e.ctrlKey || (e.buttons & 2) !== 0) this.#go(turn(this.#goal, -right * 3, down * 2));
      else this.#go(drag(this.#goal, right, down));
    });
    listen<MouseEvent>('click', (e) => {
      if (moved > CLICK) return;
      const { eye, ray } = this.#ray(e.offsetX, e.offsetY);
      const [house, at] = [houseAt(this.#layout.houses, eye, ray), groundAt(eye, ray)];
      if (house !== undefined || at === undefined) this.#onPick(house?.facility);
      else this.#onPick(undefined, this.#layout.freeLots.find(({ outline }) => contains(outline, at))?.use);
    });
    // Two fingers on a trackpad: up and down is nearer and further, and to the side turns.
    listen<WheelEvent>('wheel', (e) => {
      e.preventDefault();
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.#go(turn(this.#goal, e.deltaX * lines * 0.003));
      else this.zoom(Math.exp(Math.min(100, Math.max(-100, e.deltaY * lines)) * (e.ctrlKey ? 0.01 : 0.002)), ground(e));
    });
    let last = { scale: 1, rotation: 0 };
    listen<GestureEvent>('gesturestart', (e) => {
      e.preventDefault();
      last = { scale: 1, rotation: 0 };
    });
    listen<GestureEvent>('gesturechange', (e) => {
      e.preventDefault();
      // On a touch screen, the fingers have done it already.
      if (fingers.size > 0) return;
      this.#go(turn(zoom(this.#goal, last.scale / e.scale, ground(e)), ((e.rotation - last.rotation) * Math.PI) / 180));
      last = { scale: e.scale, rotation: e.rotation };
    });
  }

  /** Draws with the next picture of the screen. */
  #redraw(): void {
    if (this.#waiting) return;
    this.#waiting = true;
    requestAnimationFrame((now) => {
      this.#waiting = false;
      this.#draw(now);
    });
  }

  #draw(now: number): void {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    // Hidden. It is drawn when it is shown again, because its size changes then.
    if (width === 0 || height === 0) return;
    const start = performance.now();
    if (this.#last !== undefined) this.#sharpness.picture(now - this.#last);
    this.#fit(this.#sharpness.value);
    this.#at = between(this.#at, this.#goal, 1 - Math.exp(-(now - (this.#last ?? now - 16)) / EASE));
    this.#renderer.info.reset();
    this.#aim();
    this.#shade();
    this.#paint();
    const arrived = this.#at === this.#goal;
    this.#last = arrived && !this.#moving ? undefined : now;
    if (!arrived) this.#redraw();
    const { calls, triangles } = this.#renderer.info.render;
    this.onPicture?.({ at: now, work: performance.now() - start, sharpness: this.#sharpness.value, calls, triangles });
  }

  /** Makes the canvas as large as it is on the page, with so many pixels for each point. */
  #fit(sharpness: number): void {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    if (this.#canvas.width === Math.floor(width * sharpness) && this.#canvas.height === Math.floor(height * sharpness)) return;
    this.#renderer.setPixelRatio(sharpness);
    this.#renderer.setSize(width, height, false);
  }

  /** Points the camera, and chooses what it sees. */
  #aim(): void {
    const [at, aspect] = [this.#at, this.#aspect];
    aim(this.#camera, at, aspect);
    // The whole city is far away, and must not be hidden in the haze.
    this.#materials.shine(this.#light, 0.7 / (at.distance + 2000));
    // Where the camera stops, everything is chosen for exactly this place. So the picture does not depend on the way there.
    const stops = at === this.#goal && !this.#moving;
    if (this.#chosen?.aspect === aspect && (stops ? this.#chosen.at === at : near(this.#chosen.at, at))) return;
    this.#chosen = { at, aspect };
    this.#city.pictureFor(wideSight(at, aspect), eyeOf(at));
  }

  #paint(): void {
    this.#renderer.setRenderTarget(null);
    this.#renderer.clear();
    this.#renderer.render(this.#city.picture, this.#camera);
  }

  /** Draws the shadows and the lamp light again, if the camera needs others or the light has changed. */
  #shade(): void {
    const [light, largest] = [this.#light, this.#size * 0.75 + 100];
    const same = (a: LightBox, b: LightBox | undefined): boolean => b !== undefined && a.half === b.half && a.middle.x === b.middle.x && a.middle.y === b.middle.y && a.middle.up === b.middle.up;
    const box = boxFor(this.#at, light.from, SHADOW_PIXELS, largest);
    if ((this.#moving && box.half < STILL) || this.#shadow?.light !== light || !same(box, this.#shadow.box)) {
      const chosen = this.#shadow?.light === light && same(box, this.#shadow.box);
      this.#shadow = { box, light };
      this.#look(box, light.from, 'shadow', chosen);
    }
    if (light.lamps < 0.01) return;
    const lamps = boxFor(this.#at, DOWN, LAMP_PIXELS, largest);
    if (same(lamps, this.#lamps)) return;
    this.#lamps = lamps;
    this.#look(lamps, DOWN, 'lamps');
  }

  /** Draws the shadows or the lamp light as a light sees them. `chosen`: the things in the box are the same as before. */
  #look({ middle, half }: LightBox, from: Vector, kind: 'shadow' | 'lamps', chosen = false): void {
    const [scene, target]: [Scene, WebGLRenderTarget] = kind === 'shadow' ? [this.#city.shadows, this.#materials.shadowTarget] : [this.#city.lamps, this.#materials.lampTarget];
    // As far back as the whole box is long, and still in front of the highest tower.
    const back = half * 2 + 200;
    const camera: Camera = new OrthographicCamera(-half, half, half, -half, 0, 2 * back);
    if (kind === 'lamps') camera.up.set(0, 0, -1);
    camera.position.set(middle.x + from.x * back, middle.up + from.up * back, -(middle.y + from.y * back));
    camera.lookAt(middle.x, middle.up, -middle.y);
    camera.updateMatrixWorld();
    if (kind === 'shadow' && !chosen) this.#city.shadowsFor(sightOf(camera), half);
    this.#materials.lookThrough(kind, camera, (2 * half) / target.width);
    this.#renderer.setRenderTarget(target);
    this.#renderer.clear();
    this.#renderer.render(scene, camera);
  }

  /** Puts the camera somewhere at once and draws, with boxes in place of people and cars. For the speed check. */
  look(at: CameraState, standIns: readonly StandIn[] = []): void {
    this.#at = this.#goal = keepInside(at, this.#layout, this.#aspect);
    this.#moving = standIns.length > 0;
    this.#city.standIns(standIns, eyeOf(this.#at));
    this.#redraw();
  }

  /** Draws one part of the picture alone, and waits until the graphics chip is done. In ms. For the speed check. */
  measure(part: Part, sharpness: number): number {
    this.#fit(sharpness);
    this.#aim();
    this.#shade();
    const gl = this.#renderer.getContext();
    const wait = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    wait();
    const start = performance.now();
    if (part === 'picture') this.#paint();
    else if (part === 'corners') (this.#corners ??= new Corners()).paint(this.#renderer, this.#city.picture, this.#camera);
    else if (part === 'ground' || part === 'houses' || part === 'trees') {
      this.#camera.layers.set(LAYER[part]);
      this.#paint();
      this.#camera.layers.enableAll();
    } else if (part === 'shadows') this.#look(this.#shadow!.box, this.#light.from, 'shadow', true);
    else this.#look(boxFor(this.#at, DOWN, LAMP_PIXELS, this.#size * 0.75 + 100), DOWN, 'lamps');
    wait();
    return performance.now() - start;
  }

  /** What the view needs on the graphics chip at a sharpness, added up, in MB. */
  memory(sharpness: number): number {
    const { clientWidth, clientHeight } = this.#canvas;
    // Four samples with colour and depth, and two pictures of the page.
    const canvas = clientWidth * clientHeight * sharpness ** 2 * (4 * 8 + 2 * 4);
    return (canvas + this.#materials.bytes + this.#city.bytes) / 1e6;
  }

  /** Frees the graphics memory. The canvas cannot be used again. */
  dispose(): void {
    this.#renderer.dispose();
    this.#renderer.forceContextLoss();
  }
}
