/** The city in 3D on a canvas. It draws only when something has changed. */
import { Color, DirectionalLight, Fog, HemisphereLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { between, drag, eyeOf, groundAt, keepInside, rayThrough, turn, VIEW_ANGLE, wholeCity, zoom, type CameraState, type Vector } from './camera.js';
import type { Point } from './geometry.js';
import type { Layout } from './layout.js';
import { houseAt } from './pick.js';
import { CityScene } from './scene.js';

const SKY = '#cfe3f2';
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

export class CityView {
  readonly #canvas: HTMLCanvasElement;
  readonly #layout: Layout;
  readonly #onPick: (facility: number | undefined) => void;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera((VIEW_ANGLE * 180) / Math.PI);
  readonly #city: CityScene;
  readonly #fog = new Fog(SKY);
  #at: CameraState;
  /** Where the camera goes. */
  #goal: CameraState;
  #marked: number | undefined;
  /** When the last picture was drawn, while the camera moves. */
  #last: number | undefined;
  #waiting = false;

  /** Throws if the browser has no WebGL. `onPick` hears which building was clicked, or that none was. */
  constructor(canvas: HTMLCanvasElement, layout: Layout, onPick: (facility: number | undefined) => void) {
    this.#canvas = canvas;
    this.#layout = layout;
    this.#onPick = onPick;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.#city = new CityScene(layout);
    const sun = new DirectionalLight('#fff4e0', 2.4);
    sun.position.set(-0.5, 1, 0.7);
    this.#scene.add(this.#city.group, new HemisphereLight('#dcecff', '#9a9a80', 1.6), sun);
    this.#scene.background = new Color(SKY);
    this.#scene.fog = this.#fog;
    this.#at = this.#goal = wholeCity(layout, this.#aspect);
    new ResizeObserver(() => this.#redraw()).observe(canvas);
    canvas.addEventListener('webglcontextrestored', () => this.#redraw());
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
      this.#onPick(houseAt(this.#layout.houses, eye, ray)?.facility);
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
    const sharpness = Math.min(2, devicePixelRatio);
    if (this.#canvas.width !== Math.floor(width * sharpness) || this.#canvas.height !== Math.floor(height * sharpness)) {
      this.#renderer.setPixelRatio(sharpness);
      this.#renderer.setSize(width, height, false);
    }
    this.#at = between(this.#at, this.#goal, 1 - Math.exp(-(now - (this.#last ?? now - 16)) / EASE));
    const [eye, camera] = [eyeOf(this.#at), this.#camera];
    const size = Math.max(this.#layout.east - this.#layout.west, this.#layout.north - this.#layout.south);
    camera.aspect = width / height;
    camera.near = Math.max(0.5, this.#at.distance * 0.02);
    camera.far = this.#at.distance + 4 * size;
    camera.position.set(eye.x, eye.up, -eye.y);
    camera.lookAt(this.#at.x, 0, -this.#at.y);
    camera.updateProjectionMatrix();
    this.#fog.near = this.#at.distance + size;
    this.#fog.far = camera.far;
    this.#renderer.render(this.#scene, camera);
    const arrived = this.#at === this.#goal;
    this.#last = arrived ? undefined : now;
    if (!arrived) this.#redraw();
  }
}
