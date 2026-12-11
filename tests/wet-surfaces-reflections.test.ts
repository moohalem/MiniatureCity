import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../src/renderer/QualitySettings';
import {
  computeReflectionSize,
  evaluatePuddleField,
  puddleSeedOffset,
  stepRippleEnergy,
  wetAsphaltResponse,
} from '../src/renderer/WetSurface';
import type { RoadGridSpec } from '../src/renderer/WetSurface';
import { PlanarReflection, mirrorCameraAcrossPlane } from '../src/renderer/PlanarReflection';
import type { PlanarReflectionHooks } from '../src/renderer/PlanarReflection';
import { streetLampBeamGeometry, streetLampPoolGeometry } from '../src/renderer/Models';
import {
  REFLECTION_WHEEL_SEGMENTS,
  STYLE_RIM,
  WHEEL_SEGMENTS,
  reflectionWheelGeometry,
  wheelGeometry,
} from '../src/renderer/vehicles/WheelGeometry';
import { VehicleWheels } from '../src/renderer/vehicles/VehicleWheels';
import { wheelLayout } from '../src/renderer/vehicles/WheelLayout';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { MECH_VARIANTS, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import { VEHICLE_KINDS } from '../src/simulation/traffic/Vehicle';
import { CURB_H } from '../src/world/CityGenerator';
import { Environment } from '../src/simulation/Environment';

const GRID: RoadGridSpec = {
  originX: -232,
  originZ: -232,
  pitch: 58,
  halfWidth: 5,
};

describe('Phase 7C: deterministic puddle generation & placement constraints', () => {
  it('generates identical puddle layouts for the same seed and distinct layouts for different seeds', () => {
    const s1 = puddleSeedOffset('miniature');
    const s1Again = puddleSeedOffset('miniature');
    const s2 = puddleSeedOffset('harbor-rain');
    expect(s1).toBe(s1Again);
    expect(s1).not.toBe(s2);

    let diffs = 0;
    for (let i = 0; i < 60; i++) {
      const x = GRID.originX + 4.1; // along a curb gutter on road x = originX
      const z = GRID.originZ + i * 2.3;
      const a = evaluatePuddleField(x, z, GRID, 0.95, s1, 2);
      const b = evaluatePuddleField(x, z, GRID, 0.95, s1Again, 2);
      const c = evaluatePuddleField(x, z, GRID, 0.95, s2, 2);
      expect(a).toEqual(b);
      if (Math.abs(a.mask - c.mask) > 0.05) diffs++;
    }
    expect(diffs).toBeGreaterThan(10);
  });

  it('strictly constrains puddles to road surfaces and favors curb gutters organically', () => {
    const seed = puddleSeedOffset('miniature');
    // Off-road block interiors (sidewalks, building footprints, parks) must NEVER have puddles
    for (let bx = 0; bx < 4; bx++) {
      for (let bz = 0; bz < 4; bz++) {
        for (const ox of [10, 22, 29, 44]) {
          for (const oz of [10, 25, 41]) {
            const x = GRID.originX + bx * GRID.pitch + ox;
            const z = GRID.originZ + bz * GRID.pitch + oz;
            const s = evaluatePuddleField(x, z, GRID, 1.0, seed, 2);
            expect(s.onRoad).toBe(false);
            expect(s.mask).toBe(0);
            expect(s.depth).toBe(0);
            expect(s.rim).toBe(0);
          }
        }
      }
    }

    // On-road: gutters gather noticeably more standing water than road centerlines,
    // and puddle masks vary spatially (not uniform across the whole street)
    let gutterSum = 0;
    let centerSum = 0;
    let positiveCount = 0;
    let dryRoadCount = 0;
    const samples = 240;
    for (let i = 0; i < samples; i++) {
      const z = GRID.originZ + 8 + i * 1.1;
      const g = evaluatePuddleField(GRID.originX + 4.0, z, GRID, 0.8, seed, 2);
      const c = evaluatePuddleField(GRID.originX + 0.2, z, GRID, 0.8, seed, 2);
      expect(g.onRoad).toBe(true);
      expect(c.onRoad).toBe(true);
      gutterSum += g.mask;
      centerSum += c.mask;
      if (g.mask > 0.2) positiveCount++;
      if (g.mask < 0.05) dryRoadCount++;
      // Depth must never exceed mask
      expect(g.depth).toBeLessThanOrEqual(g.mask + 1e-6);
    }
    expect(gutterSum).toBeGreaterThan(centerSum * 1.3);
    expect(positiveCount).toBeGreaterThan(20);
    expect(dryRoadCount).toBeGreaterThan(20);

    // Zero puddle level yields zero puddles everywhere
    const dry = evaluatePuddleField(GRID.originX + 4.0, GRID.originZ + 20, GRID, 0, seed, 2);
    expect(dry.mask).toBe(0);
    expect(dry.depth).toBe(0);
  });
});

describe('Phase 7C: wet asphalt transitions, drying, and rain ripples', () => {
  it('darkens asphalt and reduces roughness continuously without metallic look or popping', () => {
    let prev = wetAsphaltResponse(0, 0, 0, 0.5, 0.5);
    expect(prev.albedoScale).toBeCloseTo(1, 3);
    expect(prev.roughness).toBeGreaterThan(0.8);
    expect(prev.metalness).toBe(0);

    for (let i = 1; i <= 50; i++) {
      const w = i / 50;
      const cur = wetAsphaltResponse(w, 0, 0, 0.5, 0.5);
      expect(cur.metalness).toBe(0);
      expect(cur.albedoScale).toBeLessThanOrEqual(prev.albedoScale + 1e-6);
      expect(cur.roughness).toBeLessThanOrEqual(prev.roughness + 1e-6);
      // No abrupt threshold jumps across 2% wetness increments
      expect(Math.abs(cur.albedoScale - prev.albedoScale)).toBeLessThan(0.06);
      expect(Math.abs(cur.roughness - prev.roughness)).toBeLessThan(0.08);
      prev = cur;
    }

    // Saturated wet asphalt vs deep puddle: puddle is smoother and darker, still dielectric
    const sat = wetAsphaltResponse(1, 0, 0, 0.5, 0.5);
    const puddle = wetAsphaltResponse(1, 1, 0.9, 0.5, 0.5);
    expect(sat.roughness).toBeGreaterThan(0.14);
    expect(sat.roughness).toBeLessThan(0.35);
    expect(puddle.roughness).toBeLessThan(0.05);
    expect(puddle.albedoScale).toBeLessThan(sat.albedoScale);
    expect(puddle.metalness).toBe(0);
  });

  it('dries wetness and puddles smoothly after rainfall stops', () => {
    const env = new Environment('dry-test', 12, 'heavy-rain');
    expect(env.state.wetness).toBeGreaterThan(0.95);
    expect(env.state.puddles).toBeGreaterThan(0.95);
    env.mode = 'clear';
    let prevWet = env.state.wetness;
    let absH = 12;
    for (let m = 0; m < 180; m++) {
      absH += 1 / 60;
      env.step(60, absH);
      expect(env.state.wetness).toBeLessThanOrEqual(prevWet + 1e-4);
      prevWet = env.state.wetness;
    }
    expect(env.state.rain).toBe(0);
    expect(env.state.wetness).toBeLessThan(0.2);
    // Puddles shrink smoothly and linger slightly longer than the thin surface film
    expect(env.state.puddles).toBeLessThan(0.95);
    expect(env.state.puddles).toBeGreaterThan(env.state.wetness);
  });

  it('scales ripple energy with rain intensity and decays smoothly when rain stops', () => {
    let e = 0;
    // Light rain vs heavy rain steady-state energy
    for (let i = 0; i < 60; i++) e = stepRippleEnergy(e, 0.3, 0.8, 0.9, 1 / 30);
    const lightEnergy = e;
    for (let i = 0; i < 90; i++) e = stepRippleEnergy(e, 1.0, 1.0, 1.0, 1 / 30);
    const heavyEnergy = e;
    expect(lightEnergy).toBeGreaterThan(0.15);
    expect(heavyEnergy).toBeGreaterThan(lightEnergy * 2);
    expect(heavyEnergy).toBeLessThanOrEqual(1);

    // Rain stops: decays gradually instead of snapping to 0 immediately
    const afterOneFrame = stepRippleEnergy(heavyEnergy, 0, 0.9, 0.9, 1 / 60);
    expect(afterOneFrame).toBeGreaterThan(heavyEnergy * 0.95);
    expect(afterOneFrame).toBeLessThan(heavyEnergy);

    let settled = afterOneFrame;
    for (let i = 0; i < 300; i++) settled = stepRippleEnergy(settled, 0, 0.9, 0.9, 1 / 30);
    expect(settled).toBeLessThan(0.05);

    // Completely dry surface produces zero ripple energy even if rain value is non-zero
    expect(stepRippleEnergy(0, 1.0, 0, 0, 0.1)).toBe(0);
  });
});

describe('Phase 7C: quality preset budgets, reflection lifecycle & fallback', () => {
  it('enforces bounded quality budgets and Low fallback behavior', () => {
    const low = QUALITY_PRESETS.low.wetReflection;
    const med = QUALITY_PRESETS.medium.wetReflection;
    const high = QUALITY_PRESETS.high.wetReflection;
    const ultra = QUALITY_PRESETS.ultra.wetReflection;

    // Low uses environment + directional glint fallback (0 planar render targets)
    expect(low.planarEnabled).toBe(false);
    expect(computeReflectionSize(1920, 1080, low)).toEqual({ width: 0, height: 0 });
    expect(low.glintFallbackScale).toBe(1);

    // Medium, High, Ultra scale planar resolution, taps, and ripple fidelity monotonically
    expect(med.planarEnabled).toBe(true);
    expect(high.planarEnabled).toBe(true);
    expect(ultra.planarEnabled).toBe(true);

    const sMed = computeReflectionSize(3200, 2000, med);
    const sHigh = computeReflectionSize(3200, 2000, high);
    const sUltra = computeReflectionSize(3200, 2000, ultra);

    expect(sMed.width).toBeLessThanOrEqual(med.maxWidth);
    expect(sHigh.width).toBeLessThanOrEqual(high.maxWidth);
    expect(sUltra.width).toBeLessThanOrEqual(ultra.maxWidth);
    expect(sMed.width).toBeLessThan(sHigh.width);
    expect(sHigh.width).toBeLessThan(sUltra.width);

    expect(med.filterTaps).toBeLessThan(high.filterTaps);
    expect(high.filterTaps).toBeLessThan(ultra.filterTaps);
    expect(low.rippleQuality).toBeLessThan(med.rippleQuality);
    expect(med.rippleQuality).toBeLessThan(high.rippleQuality);
    expect(high.rippleQuality).toBeLessThan(ultra.rippleQuality);
    expect(high.includeTrees).toBe(true);
    expect(ultra.includeDetails).toBe(true);
  });

  it('mirrors perspective cameras across y = 0 with right-handed basis (no winding flip)', () => {
    const src = new THREE.PerspectiveCamera(45, 16 / 10, 0.5, 2000);
    const dst = new THREE.PerspectiveCamera();

    const poses: [THREE.Vector3, THREE.Vector3][] = [
      [new THREE.Vector3(40, 25, 60), new THREE.Vector3(0, 0, 0)], // isometric
      [new THREE.Vector3(0, 3.2, 22), new THREE.Vector3(0, 1.5, -10)], // street level
      [new THREE.Vector3(10, 180, 12), new THREE.Vector3(10, 0, 11.5)], // near top-down
    ];

    for (const [pos, target] of poses) {
      src.position.copy(pos);
      src.lookAt(target);
      src.updateMatrixWorld();
      mirrorCameraAcrossPlane(src, dst, 0);

      expect(dst.position.x).toBeCloseTo(pos.x, 5);
      expect(dst.position.y).toBeCloseTo(-pos.y, 5);
      expect(dst.position.z).toBeCloseTo(pos.z, 5);
      // Determinant of upper-left 3×3 rotation matrix MUST be +1 (strictly right-handed)
      const det = dst.matrixWorld.determinant();
      expect(det).toBeCloseTo(1, 5);
      for (const v of dst.matrixWorld.elements) expect(Number.isFinite(v)).toBe(true);
      for (const v of dst.matrixWorldInverse.elements) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('skips reflection passes when dry or on Low and manages lifecycle without leaks', () => {
    const pr = new PlanarReflection();
    const cam = new THREE.PerspectiveCamera(45, 1.6, 0.5, 1000);
    cam.position.set(0, 12, 30);
    cam.lookAt(0, 0, 0);

    let boundStrength = -1;
    let beginCalls = 0;
    const hooks: PlanarReflectionHooks = {
      beginReflection: () => { beginCalls++; },
      endReflection: () => {},
      beginSkyReflection: () => {},
      endSkyReflection: () => {},
      bindReflection: (_tex, _mat, _tx, _ty, str) => { boundStrength = str; },
    };

    // High quality but dry → skips reflection pass completely (0 render targets allocated)
    pr.setBudget(QUALITY_PRESETS.high.wetReflection);
    pr.render({
      renderer: null as unknown as THREE.WebGLRenderer,
      scene: new THREE.Scene(),
      camera: cam,
      drawingWidth: 1600,
      drawingHeight: 1000,
      wetness: 0,
      puddles: 0,
      rain: 0,
      dt: 1 / 60,
      hooks,
    });
    expect(pr.stats.active).toBe(false);
    expect(pr.stats.targets).toBe(0);
    expect(boundStrength).toBe(0);
    expect(beginCalls).toBe(0);

    // Low quality even in heavy rain → fallback mode, 0 planar render targets
    pr.setBudget(QUALITY_PRESETS.low.wetReflection);
    pr.render({
      renderer: null as unknown as THREE.WebGLRenderer,
      scene: new THREE.Scene(),
      camera: cam,
      drawingWidth: 1600,
      drawingHeight: 1000,
      wetness: 1,
      puddles: 1,
      rain: 1,
      dt: 1 / 60,
      hooks,
    });
    expect(pr.stats.active).toBe(false);
    expect(pr.stats.fallbackOnly).toBe(true);
    expect(pr.stats.targets).toBe(0);
    expect(boundStrength).toBe(0);
    expect(beginCalls).toBe(0);
    expect(pr.texture).toBe(pr.fallbackTexture);

    // Clean GPU reset & dispose
    pr.resetGpu();
    expect(pr.stats.targets).toBe(0);
    pr.dispose();
    expect(pr.stats.active).toBe(false);
  });

  it('reuses the exact same render target, texture, and projection matrix across frames without per-frame object creation', () => {
    const pr = new PlanarReflection();
    pr.setBudget(QUALITY_PRESETS.high.wetReflection);
    const cam = new THREE.PerspectiveCamera(45, 1.6, 0.5, 1000);
    cam.position.set(10, 14, 30);
    cam.lookAt(0, 0, 0);
    const scene = new THREE.Scene();

    let currentTarget: THREE.WebGLRenderTarget | null = null;
    const seenTargets = new Set<THREE.WebGLRenderTarget>();
    const seenTextures = new Set<THREE.Texture>();
    const seenMatrices = new Set<THREE.Matrix4>();
    const mockRenderer = {
      shadowMap: { autoUpdate: true, needsUpdate: false },
      xr: { enabled: false },
      getRenderTarget: () => currentTarget,
      setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
        currentTarget = rt;
        if (rt) seenTargets.add(rt);
      },
      clear: () => {},
      render: () => {},
    } as unknown as THREE.WebGLRenderer;

    const hooks: PlanarReflectionHooks = {
      beginReflection: () => {},
      endReflection: () => {},
      beginSkyReflection: () => {},
      endSkyReflection: () => {},
      bindReflection: (tex, mat, _tx, _ty, str) => {
        if (str > 0) {
          seenTextures.add(tex);
          seenMatrices.add(mat);
        }
      },
    };

    for (let i = 0; i < 60; i++) {
      cam.position.x = 10 + i * 0.1;
      pr.render({
        renderer: mockRenderer,
        scene,
        camera: cam,
        drawingWidth: 1600,
        drawingHeight: 1000,
        wetness: 0.9,
        puddles: 0.8,
        rain: 0.7,
        dt: 1 / 60,
        hooks,
      });
    }

    expect(pr.stats.active).toBe(true);
    expect(pr.stats.targets).toBe(1);
    expect(seenTargets.size).toBe(1);
    expect(seenTextures.size).toBe(1);
    expect(seenMatrices.size).toBe(1);
    pr.dispose();
  });

  it('never produces NaN or Infinity for extreme or invalid inputs', () => {
    const badNums = [NaN, Infinity, -Infinity, -100, 0, 100];
    for (const v of badNums) {
      const w = wetAsphaltResponse(v, v, v, v, v);
      expect(Number.isFinite(w.albedoScale)).toBe(true);
      expect(Number.isFinite(w.roughness)).toBe(true);
      expect(Number.isFinite(w.metalness)).toBe(true);
      expect(Number.isFinite(w.wetGloss)).toBe(true);
      expect(Number.isFinite(w.f0)).toBe(true);

      const e = stepRippleEnergy(v, v, v, v, v);
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeGreaterThanOrEqual(0);
      expect(e).toBeLessThanOrEqual(1);

      const p = evaluatePuddleField(10, 20, GRID, v, 0, 2);
      expect(Number.isFinite(p.mask)).toBe(true);
      expect(Number.isFinite(p.depth)).toBe(true);
      expect(Number.isFinite(p.rim)).toBe(true);
    }
    const sz = computeReflectionSize(NaN, -50, QUALITY_PRESETS.high.wetReflection);
    expect(Number.isFinite(sz.width) && Number.isFinite(sz.height)).toBe(true);
    expect(sz.width).toBeGreaterThanOrEqual(64);
    expect(sz.height).toBeGreaterThanOrEqual(64);
  });
});

describe('Vehicle ground contact & conformed street-lamp geometry', () => {
  it('places every vehicle class tyre bottom at y = 0 with positive wheel radius', () => {
    for (const kind of VEHICLE_KINDS) {
      for (let v = 0; v < MECH_VARIANTS[kind]; v++) {
        const m = mechanicsFor(kind, v);
        const slots = wheelLayout(m);
        expect(slots.length).toBeGreaterThanOrEqual(4);
        for (const s of slots) {
          expect(s.y).toBeCloseTo(s.radius, 6);
          expect(s.y - s.radius).toBeCloseTo(0, 6);
        }
      }
    }
  });

  it('conforms street-lamp ground pools to road (y = 0.016 m) and sidewalk without floating over tyres or clipping walls', () => {
    const geo = streetLampPoolGeometry(CURB_H);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const back = geo.getAttribute('aBackFade') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThanOrEqual(8);

    let roadVerts = 0;
    let walkVerts = 0;
    let minX = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      minX = Math.min(minX, x);
      if (x > 0.55) {
        // Road sheet must hug asphalt (never float at curb height 0.18 m!)
        expect(y).toBeCloseTo(0.016, 4);
        expect(y).toBeLessThan(0.03);
        roadVerts++;
      } else {
        // Sidewalk sheet hugs sidewalk and fades to 0 before building walls
        expect(y).toBeCloseTo(CURB_H + 0.012, 4);
        if (x < -2.2) expect(back.getX(i)).toBe(0);
        walkVerts++;
      }
    }
    expect(roadVerts).toBeGreaterThanOrEqual(4);
    expect(walkVerts).toBeGreaterThanOrEqual(4);
    // Building front walls sit at x <= -2.45 m in lamp-local space (3.0 m sidewalk - 0.55 m lamp inset)
    expect(minX).toBeGreaterThan(-2.45);
    geo.dispose();
  });

  it('anchors street-lamp atmospheric scattering cones from luminaire to road clear of building facades', () => {
    const geo = streetLampBeamGeometry(CURB_H);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    for (let i = 0; i < pos.count; i++) {
      minY = Math.min(minY, pos.getY(i));
      maxY = Math.max(maxY, pos.getY(i));
      minX = Math.min(minX, pos.getX(i));
    }
    expect(minY).toBeCloseTo(0.016, 4);
    expect(maxY).toBeCloseTo(CURB_H + 4.58, 4);
    // Must stay clear of building walls (x <= -2.45 m)
    expect(minX).toBeGreaterThan(-2.45);
    geo.dispose();
  });
});

describe('Phase 7C: reflection wheel LOD geometry & zero-copy swap', () => {
  it('cuts reflected wheel triangle count by >80% while preserving exact outer radius 1.0 and attributes', () => {
    const styles = ['alloy', 'steel', 'heavy'] as const;
    const tiers = [
      ['medium', WHEEL_SEGMENTS.medium, REFLECTION_WHEEL_SEGMENTS.medium],
      ['high', WHEEL_SEGMENTS.high, REFLECTION_WHEEL_SEGMENTS.high],
      ['ultra', WHEEL_SEGMENTS.ultra, REFLECTION_WHEEL_SEGMENTS.ultra],
    ] as const;

    expect(QUALITY_PRESETS.low.wetReflection.wheelSegments).toBe(0);
    expect(QUALITY_PRESETS.medium.wetReflection.wheelSegments).toBe(8);
    expect(QUALITY_PRESETS.high.wetReflection.wheelSegments).toBe(10);
    expect(QUALITY_PRESETS.ultra.wetReflection.wheelSegments).toBe(12);

    for (const style of styles) {
      for (const [_tier, fullSegs, reflSegs] of tiers) {
        const full = wheelGeometry(style, STYLE_RIM[style], fullSegs);
        const refl = reflectionWheelGeometry(style, STYLE_RIM[style], reflSegs);
        const fullTris = full.getIndex()!.count / 3;
        const reflTris = refl.getIndex()!.count / 3;

        expect(reflTris).toBe(6 * reflSegs);
        expect(reflTris).toBeLessThan(fullTris * 0.2);

        const pos = refl.getAttribute('position') as THREE.BufferAttribute;
        const nrm = refl.getAttribute('normal') as THREE.BufferAttribute;
        let maxR = 0;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
          expect(Number.isFinite(nrm.getX(i)) && Number.isFinite(nrm.getY(i)) && Number.isFinite(nrm.getZ(i))).toBe(true);
          maxR = Math.max(maxR, Math.hypot(x, y));
        }
        expect(maxR).toBeCloseTo(1.0, 5);
        for (const attr of ['position', 'normal', 'color', 'aMat', 'aBlur', 'aRim']) {
          expect(refl.getAttribute(attr)).toBeDefined();
        }
        full.dispose();
        refl.dispose();
      }
    }
  });

  it('shares instanceMatrix zero-copy between primary and reflection wheels and swaps cleanly', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 4;
    const city = generateCity(cfg.city);
    const traffic = new TrafficSystem(city, { incidents: false });
    const wheels = new VehicleWheels(traffic, WHEEL_SEGMENTS.high, 1 / 30, REFLECTION_WHEEL_SEGMENTS.high);

    expect(wheels.meshes.length).toBe(wheels.reflectionMeshes.length);
    for (let i = 0; i < wheels.meshes.length; i++) {
      const prim = wheels.meshes[i]!;
      const refl = wheels.reflectionMeshes[i]!;
      expect(refl.instanceMatrix).toBe(prim.instanceMatrix);
      expect(refl.material).toBe(prim.material);
      expect(prim.visible).toBe(true);
      expect(refl.visible).toBe(false);
      expect(refl.geometry.getIndex()!.count).toBeLessThan(prim.geometry.getIndex()!.count * 0.2);
    }

    wheels.setReflectionPass(true);
    for (let i = 0; i < wheels.meshes.length; i++) {
      expect(wheels.meshes[i]!.visible).toBe(false);
      expect(wheels.reflectionMeshes[i]!.visible).toBe(true);
    }

    wheels.setReflectionPass(false);
    for (let i = 0; i < wheels.meshes.length; i++) {
      expect(wheels.meshes[i]!.visible).toBe(true);
      expect(wheels.reflectionMeshes[i]!.visible).toBe(false);
    }

    const oldPrimCount = wheels.meshes[0]!.geometry.getIndex()!.count;
    wheels.setReflectionSegments(REFLECTION_WHEEL_SEGMENTS.medium);
    expect(wheels.meshes[0]!.geometry.getIndex()!.count).toBe(oldPrimCount);
    expect(wheels.reflectionMeshes[0]!.geometry.getIndex()!.count / 3).toBe(6 * REFLECTION_WHEEL_SEGMENTS.medium);

    wheels.dispose();
  });
});
