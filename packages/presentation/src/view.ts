/** The city in 3D on a canvas. It draws only when something has changed. */
import { OrthographicCamera, PerspectiveCamera, WebGLRenderer, type Camera, type Scene, type WebGLRenderTarget } from 'three';
import { between, drag, eyeOf, groundAt, keepInside, rayThrough, turn, wholeCity, zoom, type CameraState, type Vector } from './camera.js';
import { audienceIn, bandOn, lightsOf, STAGE, stageIn } from './concert.js';
import { contains, type Point } from './geometry.js';
import { boxFor, inRain, lightAt, type Light, type LightBox } from './light.js';
import { Lens } from './lens.js';
import { LAMP_PIXELS, Materials } from './materials.js';
import { middleUp, sizeOf, type Drawn } from './life.js';
import { LENGTH, Motion, type Mover } from './motion.js';
import { TRACK_HEIGHT } from './track.js';
import { spotsOf } from './bus-stop.js';
import { doorsOf, houseAt, nearestTo } from './pick.js';
import { CityScene, LAYER } from './scene.js';
import { QUALITY, type Level, type Quality } from './quality.js';
import { aim, mirrored, near, sightOf, wideSight } from './sight.js';
import { Sharpness } from './sharpness.js';
import type { CityPlan, Concert, Kind, Layout, Moves, Park, ParkedCar, Place, Use } from './types.js';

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
/** So near to the camera, in metres, people and vehicles make room for each other. Further away, somebody is about four pixels wide. */
const PEOPLE = 150;

/** So long the rain takes to begin and to end, and the ground to dry, in ms. */
const [SHOWER, DRIES] = [2500, 12_000];
/** Between these distances of the camera, the mirror goes away: from further, nobody can see a puddle. In metres. */
const MIRROR = [280, 420] as const;
/** Nearer than this, the camera sees what somebody does. In metres. */
const CLOSE = 45;

/** What was clicked. */
export type Picked = { readonly kind: 'building'; readonly facility: number } | { readonly kind: 'lot'; readonly use: Use } | { readonly kind: 'stop'; readonly stop: number } | { readonly kind: Kind; readonly id: number };
/** Whom or what the camera marks and follows: a building, a bus stop, or somebody or something on the way. `inside` is the building where somebody is who is not on the way. */
export type Target = { readonly kind: 'building'; readonly facility: number } | { readonly kind: 'stop'; readonly stop: number } | { readonly kind: Kind; readonly id: number; readonly inside?: number };

/** Does the target always stay where it is? */
const isFixed = (target: Target): target is Extract<Target, { kind: 'building' | 'stop' }> => target.kind === 'building' || target.kind === 'stop';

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

/** Ground, houses, trees and life are the picture with nothing else in it. The picture is everything, with the mirror and the lens, but without shadows and lamps. */
export const PARTS = ['shadows', 'lamps', 'ground', 'houses', 'trees', 'life', 'mirror', 'picture'] as const;
export type Part = (typeof PARTS)[number];

export class CityView {
  /** Hears about every picture. For the speed check. */
  onPicture: ((picture: Picture) => void) | undefined;
  readonly #canvas: HTMLCanvasElement;
  readonly #layout: Layout;
  /** The parks with light from a stage. */
  #litStages = '';
  /** Where the audience stands in each park that had a concert. */
  readonly #audiences = new Map<Park, readonly Place[]>();
  readonly #onPick: (picked: Picked | undefined) => void;
  readonly #motion: Motion;
  /** Where a click hits each bus stop. The first place is its sign, which gets the mark. */
  readonly #stops: readonly (Vector & { readonly stop: number; readonly radius: number })[];
  readonly #renderer: WebGLRenderer;
  readonly #camera = new PerspectiveCamera();
  readonly #materials = new Materials();
  readonly #city: CityScene;
  readonly #size: number;
  #hour = 12;
  #light: Light = lightAt(12);
  #lightAt = -Infinity;
  /** What the pictures of the shadows and of the lamp light show, and for which camera the things in sight were chosen. */
  #shadow: { readonly box: LightBox; readonly light: Light; readonly isSeen: boolean } | undefined;
  #lamps: LightBox | undefined;
  #chosen: { readonly at: CameraState; readonly aspect: number } | undefined;
  /** Whom this picture and its shadows can show. */
  #outside: readonly Drawn[] = [];
  /** Something moves, so its shadows do too. */
  #moving = false;
  /** More people than there are, for the speed check. */
  #crowd: readonly Drawn[] = [];
  #target: Target | undefined;
  /** Does the camera go along with the target? And where the target was in the last picture, and in which house. */
  #follows = false;
  #before: (Point & { readonly inside: number | undefined }) | undefined;
  readonly #lens = new Lens();
  #quality: Quality = QUALITY.high;
  #sharpness = new Sharpness(devicePixelRatio, this.#quality.sharpness);
  readonly #mirror = new PerspectiveCamera();
  /** Does it rain in the city? And how much in the picture, how wet is the ground, and how long has it rained, in ms. */
  #raining = false;
  #rain = 0;
  #wet = 0;
  #rained = 0;
  #at: CameraState;
  /** Where the camera goes. */
  #goal: CameraState;
  /** When the last picture was drawn, while the camera moves. */
  #last: number | undefined;
  #waiting = false;

  /** Throws if the browser has no WebGL. `onPick` hears what was clicked, or that nothing was. */
  constructor(canvas: HTMLCanvasElement, plan: CityPlan, layout: Layout, onPick: (picked: Picked | undefined) => void) {
    this.#canvas = canvas;
    this.#layout = layout;
    this.#onPick = onPick;
    this.#stops = layout.busStops.flatMap((it, stop) => spotsOf(it).map((spot) => ({ ...spot, stop })));
    this.#motion = new Motion(plan, doorsOf(layout.houses), layout.parking, layout.stations, layout.busStops);
    this.#renderer = new WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
    this.#renderer.autoClear = false;
    this.#renderer.info.autoReset = false;
    this.#size = Math.max(layout.east - layout.west, layout.north - layout.south);
    this.#materials.paint(this.#renderer);
    this.#city = new CityScene(layout, plan.lines.length, this.#materials);
    this.#city.picture.add(this.#materials.skies[0], this.#materials.rain);
    this.#city.mirror.add(this.#materials.skies[1]);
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

  /** The time in the city of the last answer to `city.moves`, or 0. The next question is about what came after it. */
  get heard(): number {
    return this.#motion.heard;
  }

  /** An answer to `city.moves`. */
  hear(moves: Moves): void {
    const isNew = moves.complete || moves.now !== this.#motion.heard;
    this.#motion.hear(moves, performance.now());
    const isChanged = moves.raining !== this.#raining;
    this.#raining = moves.raining;
    if (isNew || isChanged) this.#redraw();
  }

  /** For each building, the part of its windows that shine, and how many cars stand there. Whose car is in which space of the car parks, who is a small child, from which buildings smoke rises, and in which parks a concert is today, with so many people. */
  city({ windows, cars, parked, children, smoke = [], concerts = [] }: { readonly windows: readonly number[]; readonly cars: readonly number[]; readonly parked: readonly ParkedCar[]; readonly children: Iterable<number>; readonly smoke?: readonly number[]; readonly concerts?: readonly Concert[] }): void {
    const texture = this.#materials.windows;
    const shine = texture.image.data as Float32Array;
    if (windows.some((part, i) => shine[i] !== Math.fround(part))) {
      shine.set(windows.slice(0, shine.length));
      texture.needsUpdate = true;
    }
    this.#motion.park(parked);
    this.#city.life.park(cars, this.#motion.parked);
    this.#city.life.addChildren(children);
    this.#showConcerts(concerts);
    this.#city.life.smoke = this.#layout.houses.filter(({ facility }) => smoke.includes(facility)).flatMap((house) => doorsOf([house]));
    this.#redraw();
  }

  #showConcerts(concerts: readonly Concert[]): void {
    const { life } = this.#city;
    const parks = concerts.flatMap(({ facility, people }) => this.#layout.parks.filter((park) => park.facility === facility).map((park) => ({ park, people })));
    const lights = parks.flatMap(({ park, people }) => (people > 0 ? lightsOf(park) : []));
    const lit = parks.flatMap(({ park, people }) => (people > 0 ? [park.facility] : [])).join();
    if (lit !== this.#litStages) {
      this.#litStages = lit;
      this.#city.lightStages(lights);
      this.#lamps = undefined;
    }
    life.stages = parks.map(({ park }) => stageIn(park));
    life.audience = parks.flatMap(({ park, people }) => {
      let places = this.#audiences.get(park);
      if (places === undefined) this.#audiences.set(park, (places = audienceIn(park, this.#layout.trees)));
      const stands = (place: Place, i: number, up: number): Drawn => ({ kind: 'person', id: park.facility * 1000 + i, ...place, way: 0, steer: 0, pace: 0, umbrella: up === 0, up });
      return [...(people > 0 ? bandOn(park).map((place, i) => stands(place, 900 + i, STAGE.floor)) : []), ...places.slice(0, people).map((place, i) => stands(place, i, 0))];
    });
  }

  /** Marks somebody or something, or nothing. Whoever is on the way is marked where they are. */
  mark(target: Target | undefined): void {
    const [a, b] = [this.#target, target];
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    this.#target = target;
    const isSame = a?.kind === b?.kind && (a as { id?: number } | undefined)?.id === (b as { id?: number } | undefined)?.id;
    if (!isSame || (b !== undefined && isFixed(b))) this.#follows = false;
    this.#redraw();
  }

  /** The camera goes to the marked person or thing, and along with it until somebody moves the camera away. */
  follow(on = true): void {
    this.#follows = on && this.#target !== undefined && !isFixed(this.#target);
    this.#before = undefined;
    if (this.#follows) this.#go({ ...this.#goal, distance: Math.min(this.#goal.distance, CLOSE), pitch: Math.min(this.#goal.pitch, 0.6) });
  }

  get follows(): boolean {
    return this.#follows;
  }

  /** Where the marked person or thing is in the picture. */
  get mover(): Mover | undefined {
    const target = this.#target;
    return target === undefined || isFixed(target) ? undefined : this.#motion.get(target.kind, target.id);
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

  /** One of the four levels of quality. The camera stays where it is. */
  quality(level: Level): void {
    this.#quality = QUALITY[level];
    this.#sharpness = new Sharpness(devicePixelRatio, this.#quality.sharpness);
    this.#materials.shadowTarget.setSize(this.#quality.shadows, this.#quality.shadows);
    this.#shadow = this.#chosen = undefined;
    this.#redraw();
  }

  /** Pixels for each point at the moment. */
  get sharpness(): number {
    return this.#sharpness.value;
  }

  /** Shows the whole city again. */
  home(): void {
    this.#follows = false;
    // The short way around.
    const turns = Math.round(this.#goal.yaw / (2 * Math.PI)) * 2 * Math.PI;
    this.#go({ ...wholeCity(this.#layout, this.#aspect), yaw: turns });
  }

  /** The camera goes to a place, near enough to see what happens there. */
  goTo({ x, y }: Point): void {
    this.#follows = false;
    this.#go({ ...this.#goal, x, y, distance: Math.min(this.#goal.distance, CLOSE), pitch: Math.min(this.#goal.pitch, 0.6) });
  }

  /** In parts of a circle: to the side, and up. */
  turn(yaw: number, pitch = 0): void {
    this.#go(turn(this.#goal, yaw * 2 * Math.PI, pitch * 2 * Math.PI));
  }

  /** `times` below 1 goes nearer. */
  zoom(times: number, towards?: Point): void {
    this.#go(zoom(this.#goal, times, this.#follows ? undefined : towards));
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
      else {
        this.#follows = false;
        this.#go(drag(this.#goal, right, down));
      }
    });
    listen<MouseEvent>('click', (e) => {
      if (moved > CLICK) return;
      const { eye, ray } = this.#ray(e.offsetX, e.offsetY);
      const seen = [...this.#motion.all()].filter(({ hidden, inside }) => hidden === undefined && inside === undefined);
      const near = nearestTo([...seen, ...this.#stops], (thing) => ('stop' in thing ? thing : { up: middleUp(thing.kind) + thing.up, radius: thing.kind === 'train' ? 12 : Math.max(1, LENGTH[thing.kind] / 3) }), eye, ray);
      const [house, at] = [houseAt(this.#layout.houses, eye, ray, near?.far), groundAt(eye, ray)];
      const lot = at && this.#layout.freeLots.find(({ outline }) => contains(outline, at));
      this.#onPick(house !== undefined ? { kind: 'building', facility: house.facility } : near !== undefined ? ('stop' in near.thing ? { kind: 'stop', stop: near.thing.stop } : { kind: near.thing.kind, id: near.thing.id }) : lot && { kind: 'lot', use: lot.use });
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
    const time = this.#motion.time;
    const eye = eyeOf(this.#at);
    this.#motion.look({ x: eye.x, y: eye.y, reach: eye.up < PEOPLE ? PEOPLE : 0 });
    this.#motion.at(start);
    this.#moving = this.#motion.time !== time || this.#crowd.length > 0;
    const isSame = this.#pour(this.#last === undefined ? 16 : now - this.#last);
    this.#goAlong();
    this.#at = between(this.#at, this.#goal, 1 - Math.exp(-(now - (this.#last ?? now - 16)) / EASE));
    this.#renderer.info.reset();
    this.#aim();
    this.#shade();
    this.#paint();
    const arrived = this.#at === this.#goal && isSame;
    this.#last = arrived && !this.#moving ? undefined : now;
    if (!arrived || this.#motion.time !== time || this.#motion.isBehind) this.#redraw();
    const { calls, triangles } = this.#renderer.info.render;
    this.onPicture?.({ at: now, work: performance.now() - start, sharpness: this.#sharpness.value, calls, triangles });
  }

  /** Rain begins and ends slowly, and falls only while time goes on in the city. True if it stays as it is. */
  #pour(passed: number): boolean {
    const goal = Number(this.#raining);
    const towards = (from: number, time: number): number => (goal > from ? Math.min(goal, from + passed / time) : Math.max(goal, from - passed / time));
    this.#rain = towards(this.#rain, SHOWER);
    this.#wet = towards(this.#wet, this.#raining ? SHOWER : DRIES);
    if (this.#moving) this.#rained += passed;
    this.#city.life.rain = this.#rain;
    this.#city.life.time = this.#motion.time;
    return this.#rain === goal && this.#wet === goal;
  }

  /** The mark goes along with whom it marks, and the camera too if it follows. */
  #goAlong(): void {
    const [target, mover] = [this.#target, this.mover];
    if (target?.kind === 'stop') {
      const sign = this.#stops.find(({ stop }) => stop === target.stop);
      return this.#city.mark(sign && { ...sign, up: sign.up + 1.2 });
    }
    if (target === undefined || target.kind === 'building') return this.#city.mark(target?.facility);
    // Whoever sits in a car or bus is where it is. Of somebody in a building, the building is marked.
    const inside = mover === undefined ? target.inside : undefined;
    const at = mover === undefined ? (inside === undefined ? undefined : this.#layout.houses[inside]) : this.#below(mover.inside ?? mover);
    if (mover === undefined) this.#city.mark(inside);
    else {
      const top = mover.inside === undefined && mover.kind === 'person' ? sizeOf(mover.id, this.#city.life.isChild(mover.id)) : 1.6;
      this.#city.mark({ x: mover.x, y: mover.y, up: middleUp((mover.inside ?? mover).kind) + (mover.inside ?? mover).up + top });
    }
    if (!this.#follows || at === undefined) return;
    const before = this.#before;
    // On the way, the camera moves exactly as they do. Into a building or out of it, it goes a little slower.
    const isSameWay = before !== undefined && before.inside === inside;
    const [dx, dy] = isSameWay ? [at.x - before.x, at.y - before.y] : [0, 0];
    this.#before = { x: at.x, y: at.y, inside };
    this.#at = { ...this.#at, x: this.#at.x + dx, y: this.#at.y + dy };
    if (dx !== 0 || dy !== 0 || !isSameWay) this.#goal = { ...this.#goal, x: at.x, y: at.y };
  }

  /** The camera looks at the ground. To have somebody on a platform in the middle of the picture, it looks at the ground behind them. */
  #below({ kind, x, y, up }: Mover): Point {
    const { yaw, pitch } = this.#at;
    const far = (kind === 'train' ? TRACK_HEIGHT : up) / Math.max(0.3, Math.tan(pitch));
    return { x: x - Math.sin(yaw) * far, y: y + Math.cos(yaw) * far };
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
    this.#outside = this.#drawn();
    this.#city.life.pictureOf(this.#outside, sightOf(this.#camera), eyeOf(at), this.#quality.far);
    // The whole city is far away, and must not be hidden in the haze.
    this.#materials.shine(inRain(this.#light, this.#rain), 0.7 / (at.distance + 2000) + this.#rain / (7 * at.distance + 850));
    this.#materials.pour(this.#rain, this.#wet, this.#rained / 1000, at);
    // Where the camera stops, everything is chosen for exactly this place. So the picture does not depend on the way there.
    const stops = at === this.#goal && !this.#moving;
    if (this.#chosen?.aspect === aspect && (stops ? this.#chosen.at === at : near(this.#chosen.at, at))) return;
    this.#chosen = { at, aspect };
    this.#city.pictureFor(wideSight(at, aspect), eyeOf(at), this.#quality.far);
  }

  /** Everybody and everything that can be seen outside of the buildings. */
  #drawn(): readonly Drawn[] {
    const outside: Drawn[] = [];
    for (const mover of this.#motion.all()) if (mover.hidden === undefined && mover.inside === undefined) outside.push(mover);
    return this.#crowd.length === 0 ? outside : outside.concat(this.#crowd);
  }

  #paint(): void {
    this.#reflect();
    this.#lens.paint(this.#renderer, this.#city.picture, this.#camera, this.#quality);
  }

  /** Draws what wet streets show, once more and smaller, from below the street. */
  #reflect(): void {
    const [from, to] = MIRROR;
    const part = this.#wet * Math.max(0, Math.min(1, (to - this.#at.distance) / (to - from)));
    if (this.#quality.mirror === 0 || part === 0) return this.#materials.mirror(this.#mirror, 0);
    mirrored(this.#mirror, this.#at, this.#aspect);
    const target = this.#materials.mirrorTarget;
    const { width, height } = this.#canvas;
    target.setSize(Math.ceil(width * this.#quality.mirror), Math.ceil(height * this.#quality.mirror));
    this.#renderer.setRenderTarget(target);
    this.#renderer.clear();
    this.#renderer.render(this.#city.mirror, this.#mirror);
    this.#materials.mirror(this.#mirror, part);
  }

  /** Draws the shadows and the lamp light again, if the camera needs others or the light has changed. */
  #shade(): void {
    const [light, largest] = [this.#light, this.#size * 0.75 + 100];
    const same = (a: LightBox, b: LightBox | undefined): boolean => b !== undefined && a.half === b.half && a.middle.x === b.middle.x && a.middle.y === b.middle.y && a.middle.up === b.middle.up;
    const seen = inRain(light, this.#rain);
    const isSeen = seen.colour[2] > 0;
    const box = boxFor(this.#at, light.from, this.#quality.shadows, largest);
    if ((this.#moving && box.half < STILL) || this.#shadow?.light !== light || this.#shadow.isSeen !== isSeen || !same(box, this.#shadow.box)) {
      const chosen = this.#shadow?.light === light && same(box, this.#shadow.box);
      this.#shadow = { box, light, isSeen };
      this.#look(box, light.from, 'shadow', chosen);
    }
    if (seen.lamps < 0.01) return;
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
    if (kind === 'shadow') {
      if (!chosen) this.#city.shadowsFor(sightOf(camera), half);
      this.#city.life.shadowsOf(this.#outside, { middle, half }, half >= STILL);
      // The mirror shows the same things, so they are chosen also when nothing has a shadow.
      if (!this.#shadow!.isSeen) return;
    }
    this.#materials.lookThrough(kind, camera, (2 * half) / target.width);
    this.#renderer.setRenderTarget(target);
    this.#renderer.clear();
    this.#renderer.render(scene, camera);
  }

  /** Puts the camera somewhere at once and draws, with more people than there are. For the speed check. */
  look(at: CameraState, crowd: readonly Drawn[] = []): void {
    this.#at = this.#goal = keepInside(at, this.#layout, this.#aspect);
    this.#crowd = crowd;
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
    else if (part === 'mirror') this.#reflect();
    else if (part === 'ground' || part === 'houses' || part === 'trees' || part === 'life') {
      this.#camera.layers.set(LAYER[part]);
      this.#renderer.setRenderTarget(null);
      this.#lens.paint(this.#renderer, this.#city.picture, this.#camera, { ...this.#quality, glow: false, blur: 0, corners: false });
      this.#camera.layers.enableAll();
    } else if (part === 'shadows') this.#look(this.#shadow!.box, this.#light.from, 'shadow', true);
    else this.#look(boxFor(this.#at, DOWN, LAMP_PIXELS, this.#size * 0.75 + 100), DOWN, 'lamps');
    wait();
    return performance.now() - start;
  }

  /** What the view needs on the graphics chip at a sharpness, added up, in MB. */
  memory(sharpness: number): number {
    const { clientWidth, clientHeight } = this.#canvas;
    const pixels = clientWidth * clientHeight * sharpness ** 2;
    // The mirror has colour with smaller copies, and depth.
    const mirror = pixels * this.#quality.mirror ** 2 * (16 / 3 + 4);
    return (Lens.bytes(pixels, this.#quality) + mirror + this.#materials.bytes + this.#city.bytes) / 1e6;
  }

  /** Frees the graphics memory. The canvas cannot be used again. */
  dispose(): void {
    this.#renderer.dispose();
    this.#renderer.forceContextLoss();
  }
}
