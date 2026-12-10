/**
 * Orbit camera for the diorama: drag to orbit, right/shift-drag to pan,
 * wheel/pinch to zoom towards the cursor, keyboard to move. All motion is
 * damped towards a goal state, and presets glide smoothly.
 */
import * as THREE from 'three';
import type { Rect } from '../world/City';
import type { OrbitState, PresetName } from './CameraPresets';
import { presetState } from './CameraPresets';

const MIN_PITCH = 0.06;
const MAX_PITCH = 1.53;
const MIN_DIST = 12;

export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  autoRotate = false;
  autoRotateSpeed = 0.06;
  /** Invoked for a click/tap that was not a drag, with normalised device coordinates. */
  onClick: ((ndcX: number, ndcY: number) => void) | null = null;

  private cur: OrbitState;
  private goal: OrbitState;
  private bounds: Rect = { x0: -200, z0: -200, x1: 200, z1: 200 };
  private maxDist = 1500;
  private glide = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragMode: 'orbit' | 'pan' | null = null;
  private downAt = { x: 0, y: 0, t: 0, moved: 0 };
  private readonly keys = new Set<string>();
  private readonly ray = new THREE.Raycaster();
  private readonly targetVec = new THREE.Vector3();
  /** Current (damped) look-at point. */
  get target(): THREE.Vector3 {
    return this.targetVec.set(this.cur.tx, this.cur.ty, this.cur.tz);
  }
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly disposers: (() => void)[] = [];

  constructor(
    private readonly dom: HTMLElement,
    fov: number,
  ) {
    this.camera = new THREE.PerspectiveCamera(fov, 1, 1, 9000);
    this.cur = { tx: 0, ty: 0, tz: 0, distance: 600, yaw: Math.PI / 4, pitch: 0.6 };
    this.goal = { ...this.cur };
    this.bind();
    this.apply();
  }

  get state(): Readonly<OrbitState> {
    return this.cur;
  }

  get distance(): number {
    return this.cur.distance;
  }

  setBounds(bounds: Rect): void {
    this.bounds = bounds;
    this.maxDist = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) * 3.2;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Glide (or jump) to a named preset, keeping the current heading where sensible. */
  preset(name: PresetName, immediate = false): void {
    const yawSnap = Math.round((this.goal.yaw - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2) + Math.PI / 4;
    this.transitionTo(presetState(name, this.bounds, this.camera.fov, yawSnap), immediate);
  }

  transitionTo(s: OrbitState, immediate = false): void {
    this.goal = { ...s };
    // unwrap yaw so the glide takes the short way round
    this.goal.yaw = this.cur.yaw + wrapAngle(this.goal.yaw - this.cur.yaw);
    this.clampGoal();
    if (immediate) {
      this.cur = { ...this.goal };
      this.glide = 0;
    } else this.glide = 1;
    this.apply();
  }

  /** Rotate the view by quarter turns. */
  rotateQuarter(dir: 1 | -1): void {
    this.goal.yaw += (dir * Math.PI) / 2;
    this.glide = 1;
  }

  /** Point the camera at a world position, keeping orientation. */
  focusOn(x: number, y: number, z: number, distance?: number): void {
    this.goal.tx = x;
    this.goal.ty = y;
    this.goal.tz = z;
    if (distance !== undefined) this.goal.distance = distance;
    this.clampGoal();
    this.glide = 1;
  }

  update(dt: number): void {
    const k = this.keys;
    if (k.size) {
      const speed = this.goal.distance * 0.9 * dt;
      let fx = 0;
      let fz = 0;
      if (k.has('KeyW') || k.has('ArrowUp')) fz -= 1;
      if (k.has('KeyS') || k.has('ArrowDown')) fz += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
      if (fx || fz) this.panGoal(fx * speed, fz * speed);
      if (k.has('KeyQ')) this.goal.yaw += dt * 1.2;
      if (k.has('KeyE')) this.goal.yaw -= dt * 1.2;
      if (k.has('KeyR') || k.has('Equal')) this.goal.distance *= Math.exp(-dt * 1.5);
      if (k.has('KeyF') || k.has('Minus')) this.goal.distance *= Math.exp(dt * 1.5);
      this.clampGoal();
    }
    if (this.autoRotate && this.pointers.size === 0) this.goal.yaw += dt * this.autoRotateSpeed;
    const rate = this.glide > 0 ? 3.2 : 12;
    const a = 1 - Math.exp(-dt * rate);
    const c = this.cur;
    const g = this.goal;
    c.tx += (g.tx - c.tx) * a;
    c.ty += (g.ty - c.ty) * a;
    c.tz += (g.tz - c.tz) * a;
    c.distance = Math.exp(Math.log(c.distance) + (Math.log(g.distance) - Math.log(c.distance)) * a);
    c.yaw += (g.yaw - c.yaw) * a;
    c.pitch += (g.pitch - c.pitch) * a;
    if (this.glide > 0 && Math.abs(g.distance - c.distance) / g.distance < 0.01 && Math.abs(g.yaw - c.yaw) < 0.01 && Math.abs(g.pitch - c.pitch) < 0.01) this.glide = 0;
    this.apply();
  }

  private apply(): void {
    const c = this.cur;
    const cp = Math.cos(c.pitch);
    this.camera.position.set(c.tx + c.distance * cp * Math.sin(c.yaw), c.ty + c.distance * Math.sin(c.pitch), c.tz + c.distance * cp * Math.cos(c.yaw));
    this.camera.lookAt(c.tx, c.ty, c.tz);
    this.camera.near = Math.max(0.5, c.distance * 0.02);
    this.camera.far = Math.max(6000, c.distance * 8);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private clampGoal(): void {
    const g = this.goal;
    g.pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, g.pitch));
    g.distance = Math.min(this.maxDist, Math.max(MIN_DIST, g.distance));
    const m = 30;
    g.tx = Math.min(this.bounds.x1 + m, Math.max(this.bounds.x0 - m, g.tx));
    g.tz = Math.min(this.bounds.z1 + m, Math.max(this.bounds.z0 - m, g.tz));
    g.ty = Math.max(0, Math.min(200, g.ty));
  }

  /** Move the goal target in the ground plane, relative to the view heading. */
  private panGoal(right: number, back: number): void {
    const y = this.goal.yaw;
    this.goal.tx += Math.cos(y) * right + Math.sin(y) * back;
    this.goal.tz += -Math.sin(y) * right + Math.cos(y) * back;
    this.clampGoal();
  }

  private groundPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    return this.ray.ray.intersectPlane(this.ground, new THREE.Vector3());
  }

  private zoomAt(factor: number, clientX: number, clientY: number): void {
    const before = this.goal.distance;
    this.goal.distance = Math.min(this.maxDist, Math.max(MIN_DIST, before * factor));
    const p = this.groundPoint(clientX, clientY);
    if (p) {
      const t = 1 - this.goal.distance / before;
      this.goal.tx += (p.x - this.goal.tx) * t;
      this.goal.tz += (p.z - this.goal.tz) * t;
    }
    this.glide = 0;
    this.clampGoal();
  }

  private bind(): void {
    const el = this.dom;
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };
    on(el, 'contextmenu', (e) => e.preventDefault());
    on(el, 'pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.glide = 0;
      if (this.pointers.size === 1) {
        this.dragMode = e.button === 0 && !e.shiftKey ? 'orbit' : 'pan';
        this.downAt = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
      } else if (this.pointers.size === 2) {
        this.downAt.moved = 99;
      }
    });
    on(el, 'pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      this.downAt.moved += Math.abs(dx) + Math.abs(dy);
      if (this.pointers.size === 2) {
        const before = this.pinchSpan();
        p.x = e.clientX;
        p.y = e.clientY;
        const after = this.pinchSpan();
        if (before > 0 && after > 0) this.goal.distance *= before / after;
        // two-finger drag pans (half the delta per finger)
        this.panByPixels(dx / 2, dy / 2);
        this.clampGoal();
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.dragMode === 'orbit') {
        this.goal.yaw -= dx * 0.0055;
        this.goal.pitch += dy * 0.004;
        this.clampGoal();
      } else if (this.dragMode === 'pan') this.panByPixels(dx, dy);
    });
    const up = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        const quick = performance.now() - this.downAt.t < 450;
        if (this.downAt.moved < 6 && quick && this.onClick && e.button === 0) {
          const r = el.getBoundingClientRect();
          this.onClick(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        }
        this.dragMode = null;
      }
    };
    on(el, 'pointerup', up);
    on(el, 'pointercancel', up);
    on(
      el,
      'wheel',
      (e) => {
        e.preventDefault();
        const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.zoomAt(Math.exp(d * 0.0012), e.clientX, e.clientY);
      },
      { passive: false },
    );
    const typing = () => {
      const a = document.activeElement;
      return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
    };
    on(window, 'keydown', (e) => {
      if (typing() || e.metaKey || e.ctrlKey) return;
      this.keys.add(e.code);
    });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => this.keys.clear());
  }

  private panByPixels(dx: number, dy: number): void {
    const h = this.dom.clientHeight || 1;
    const worldPerPx = (2 * this.goal.distance * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const sinP = Math.max(0.35, Math.sin(this.goal.pitch));
    this.panGoal(-dx * worldPerPx, (-dy * worldPerPx) / sinP);
  }

  private pinchSpan(): number {
    const p = [...this.pointers.values()];
    if (p.length < 2) return 0;
    const a = p[0] as { x: number; y: number };
    const b = p[1] as { x: number; y: number };
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  dispose(): void {
    for (const d of this.disposers) d();
  }
}

function wrapAngle(a: number): number {
  return a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
}
