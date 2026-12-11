/**
 * Converts City data into Three.js objects. Static geometry is batched once
 * per city (spatial chunks for frustum culling); repeated objects are instanced.
 * Nothing here is rebuilt per frame.
 */
import * as THREE from 'three';
import type { Building, City, Primitive, TreeKind } from '../world/City';
import { GeometryBuilder } from './GeometryBuilder';
import type { Materials } from './Materials';
import {
  CONIFER_TINTS,
  FOLIAGE_TINTS,
  benchGeometry,
  binGeometry,
  hydrantGeometry,
  lampHeadGeometry,
  lampPostGeometry,
  streetLampBeamGeometry,
  streetLampPoolGeometry,
  treeModels,
  trunkGeometry,
} from './Models';
import { disposeInstances } from './dispose';

export interface CityViewStats {
  staticMeshes: number;
  staticVertices: number;
  instancedMeshes: number;
  instances: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export class CityView {
  readonly group = new THREE.Group();
  readonly stats: CityViewStats = { staticMeshes: 0, staticVertices: 0, instancedMeshes: 0, instances: 0 };
  private readonly casters: THREE.Object3D[] = [];
  private readonly treeCasters: THREE.Object3D[] = [];
  private readonly owned: THREE.BufferGeometry[] = [];
  private readonly ownedOther: { dispose(): void }[] = [];
  private lightPools: THREE.InstancedMesh | null = null;
  private lampBeams: THREE.InstancedMesh | null = null;
  private groundMesh: THREE.Mesh | null = null;
  private plinthMesh: THREE.Mesh | null = null;
  private nameplateMesh: THREE.Mesh | null = null;
  private readonly treeMeshes: THREE.Object3D[] = [];
  private readonly detailPropMeshes: THREE.Object3D[] = [];
  private savedLampPoolsVisible = true;

  constructor(
    readonly city: City,
    private readonly mats: Materials,
  ) {
    this.group.name = 'city';
    this.buildStatic();
    this.buildTrees();
    this.buildProps();
    this.buildNameplate();
  }

  /** Enable/disable shadow casting (trees separately, they are the costliest casters). */
  setShadowCasting(buildings: boolean, trees: boolean): void {
    for (const o of this.casters) o.castShadow = buildings;
    for (const o of this.treeCasters) o.castShadow = trees;
  }

  /** Hide street-lamp ground pools and atmospheric beams during clear daylight to skip empty draws. */
  setLampPoolsVisible(visible: boolean): void {
    this.savedLampPoolsVisible = visible;
    if (this.lightPools) this.lightPools.visible = visible;
    if (this.lampBeams) this.lampBeams.visible = visible;
  }

  /**
   * Toggle visibility of ground-plane / below-plane / tier-culled meshes during
   * the bounded y = 0 planar reflection pass (zero allocations).
   */
  setReflectionPass(active: boolean, includeTrees: boolean, includeDetails: boolean): void {
    if (this.groundMesh) this.groundMesh.visible = !active;
    if (this.plinthMesh) this.plinthMesh.visible = !active;
    if (this.nameplateMesh) this.nameplateMesh.visible = !active;
    if (this.lightPools) this.lightPools.visible = active ? false : this.savedLampPoolsVisible;
    if (this.lampBeams) this.lampBeams.visible = active ? false : this.savedLampPoolsVisible;
    const showTrees = !active || includeTrees;
    for (const t of this.treeMeshes) t.visible = showTrees;
    const showDetails = !active || includeDetails;
    for (const d of this.detailPropMeshes) d.visible = showDetails;
  }

  dispose(): void {
    for (const g of this.owned) g.dispose();
    for (const d of this.ownedOther) d.dispose();
    disposeInstances(this.group);
    this.group.removeFromParent();
  }

  /** Engraved brass plaque on the front of the plinth naming the city. */
  private buildNameplate(): void {
    if (typeof document === 'undefined') return;
    const base = this.city.baseBounds;
    // the plinth is about 6 m deep; the plaque sits within its soil face
    const h = 2.6;
    const w = h * 8;
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = Math.round(1024 * (h / w));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#c9a45a');
    grad.addColorStop(0.45, '#e8cf8c');
    grad.addColorStop(1, '#a8823e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // brushed streaks
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = `rgba(${i % 2 ? '255,240,200' : '90,60,20'},0.05)`;
      ctx.fillRect(0, (i * 37) % H, W, 1);
    }
    ctx.strokeStyle = 'rgba(70,48,15,0.75)';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    const name = this.city.seed.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const engrave = (text: string, y: number, size: number, weight: string) => {
      ctx.font = `${weight} ${size}px Georgia, 'Times New Roman', serif`;
      ctx.fillStyle = 'rgba(255,245,215,0.55)';
      ctx.fillText(text, W / 2 + 1.5, y + 1.5);
      ctx.fillStyle = '#4a3410';
      ctx.fillText(text, W / 2, y);
    };
    engrave(name.toUpperCase(), H * 0.4, Math.min(H * 0.38, 900 / Math.max(6, name.length)), '600');
    engrave(`${this.city.buildings.length} buildings · ${this.city.blocks.length} blocks · a miniature city`, H * 0.76, H * 0.15, 'italic 400');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const brass = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.78, 0.6, 0.3, THREE.SRGBColorSpace), metalness: 0.85, roughness: 0.38 });
    const face = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.75, roughness: 0.42 });
    const geo = new THREE.BoxGeometry(w, h, 0.18);
    this.owned.push(geo);
    this.ownedOther.push(tex, brass, face);
    const plate = new THREE.Mesh(geo, [brass, brass, brass, brass, face, brass]);
    plate.name = 'nameplate';
    plate.position.set((base.x0 + base.x1) / 2, -2.75, base.z1 + 0.09);
    plate.receiveShadow = true;
    this.nameplateMesh = plate;
    this.group.add(plate);
  }

  private addStatic(prims: Primitive[], name: string, cast: boolean, mat: THREE.Material = this.mats.city): THREE.Mesh | null {
    if (prims.length === 0) return null;
    const gb = new GeometryBuilder();
    for (const p of prims) gb.add(p);
    const geo = gb.build();
    this.owned.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    mesh.matrixAutoUpdate = false;
    if (cast) this.casters.push(mesh);
    this.group.add(mesh);
    this.stats.staticMeshes++;
    this.stats.staticVertices += gb.vertexCount;
    return mesh;
  }

  private buildStatic(): void {
    const { city } = this;
    // the plinth casts a shadow onto the studio tabletop; road-level surfaces use the dedicated wet/reflection ground material
    this.plinthMesh = this.addStatic(city.ground.filter((p) => p.y < -1), 'plinth', true, this.mats.city);
    this.groundMesh = this.addStatic(city.ground.filter((p) => p.y >= -1), 'ground', false, this.mats.ground);
    // Buildings and details batched into spatial chunks of 2×2 blocks.
    const pitch = city.roads.pitch;
    const chunk = pitch * 2;
    const chunks = new Map<string, Primitive[]>();
    const put = (p: Primitive) => {
      const key = `${Math.floor((p.cx - city.bounds.x0) / chunk)},${Math.floor((p.cz - city.bounds.z0) / chunk)}`;
      let arr = chunks.get(key);
      if (!arr) chunks.set(key, (arr = []));
      arr.push(p);
    };
    for (const b of city.buildings) {
      // keep each building in one chunk, keyed by its footprint centre
      const cx = (b.footprint.x0 + b.footprint.x1) / 2;
      const cz = (b.footprint.z0 + b.footprint.z1) / 2;
      const key = `${Math.floor((cx - city.bounds.x0) / chunk)},${Math.floor((cz - city.bounds.z0) / chunk)}`;
      let arr = chunks.get(key);
      if (!arr) chunks.set(key, (arr = []));
      arr.push(...b.parts);
    }
    for (const d of city.details) put(d);
    for (const [key, prims] of chunks) this.addStatic(prims, `chunk ${key}`, true);
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, count: number, name: string): THREE.InstancedMesh {
    this.owned.push(geo);
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.count = count;
    m.name = name;
    m.receiveShadow = true;
    m.frustumCulled = true;
    this.group.add(m);
    this.stats.instancedMeshes++;
    this.stats.instances += count;
    return m;
  }

  private buildTrees(): void {
    const models = treeModels();
    const trees = this.city.trees;
    const byKind = new Map<TreeKind, typeof trees>();
    for (const t of trees) {
      let a = byKind.get(t.kind);
      if (!a) byKind.set(t.kind, (a = []));
      a.push(t);
    }
    const withTrunk = trees.filter((t) => models[t.kind].trunkH > 0);
    const trunks = this.instanced(trunkGeometry(), this.mats.trunk, withTrunk.length, 'trunks');
    withTrunk.forEach((t, i) => {
      const md = models[t.kind];
      _p.set(t.x, t.y, t.z);
      _s.set(md.trunkR * t.scale, md.trunkH * t.scale, md.trunkR * t.scale);
      _q.setFromAxisAngle(UP, t.rot);
      trunks.setMatrixAt(i, _m.compose(_p, _q, _s));
    });
    trunks.computeBoundingSphere();
    this.casters.push(trunks);
    this.treeMeshes.push(trunks);
    for (const [kind, list] of byKind) {
      const mesh = this.instanced(models[kind].canopy, this.mats.foliage, list.length, `canopy ${kind}`);
      const tints = kind === 'conifer' ? CONIFER_TINTS : FOLIAGE_TINTS;
      list.forEach((t, i) => {
        _p.set(t.x, t.y, t.z);
        _s.setScalar(t.scale);
        _q.setFromAxisAngle(UP, t.rot);
        mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
        const c = tints[t.tint % tints.length] as readonly [number, number, number];
        mesh.setColorAt(i, _c.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace));
      });
      mesh.computeBoundingSphere();
      this.treeCasters.push(mesh);
      this.treeMeshes.push(mesh);
    }
  }

  private buildProps(): void {
    const props = this.city.props;
    const kinds = {
      lamp: props.filter((p) => p.kind === 'lamp'),
      bench: props.filter((p) => p.kind === 'bench'),
      hydrant: props.filter((p) => p.kind === 'hydrant'),
      bin: props.filter((p) => p.kind === 'bin'),
    };
    const place = (mesh: THREE.InstancedMesh, list: typeof props, cast: boolean) => {
      list.forEach((p, i) => {
        _p.set(p.x, p.y, p.z);
        _q.setFromAxisAngle(UP, p.rot);
        _s.setScalar(1);
        mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
      });
      mesh.computeBoundingSphere();
      if (cast) this.casters.push(mesh);
    };
    place(this.instanced(lampPostGeometry(), this.mats.streetMetal, kinds.lamp.length, 'lamp posts'), kinds.lamp, true);
    place(this.instanced(lampHeadGeometry(), this.mats.lampHead, kinds.lamp.length, 'lamp heads'), kinds.lamp, false);
    const benches = this.instanced(benchGeometry(), this.mats.wood, kinds.bench.length, 'benches');
    place(benches, kinds.bench, true);
    const hydrants = this.instanced(hydrantGeometry(), this.mats.paintRed, kinds.hydrant.length, 'hydrants');
    place(hydrants, kinds.hydrant, false);
    const bins = this.instanced(binGeometry(), this.mats.bin, kinds.bin.length, 'bins');
    place(bins, kinds.bin, false);
    this.detailPropMeshes.push(benches, hydrants, bins);
    // Ground-conformed street-lamp illumination pools (road y = 0.016 m, sidewalk y = curb + 0.012 m)
    const pools = this.instanced(streetLampPoolGeometry(this.city.curbHeight), this.mats.lightPool, kinds.lamp.length, 'light pools');
    this.lightPools = pools;
    pools.receiveShadow = false;
    kinds.lamp.forEach((p, i) => {
      _p.set(p.x, 0, p.z);
      _q.setFromAxisAngle(UP, p.rot);
      _s.setScalar(1);
      pools.setMatrixAt(i, _m.compose(_p, _q, _s));
    });
    pools.computeBoundingSphere();
    pools.renderOrder = 2;

    // Restrained atmospheric scattering cones connecting luminaire heads down to the road pools
    const beams = this.instanced(streetLampBeamGeometry(this.city.curbHeight), this.mats.lampBeam, kinds.lamp.length, 'lamp beams');
    this.lampBeams = beams;
    beams.receiveShadow = false;
    kinds.lamp.forEach((p, i) => {
      _p.set(p.x, 0, p.z);
      _q.setFromAxisAngle(UP, p.rot);
      _s.setScalar(1);
      beams.setMatrixAt(i, _m.compose(_p, _q, _s));
    });
    beams.computeBoundingSphere();
    beams.renderOrder = 4;
  }
}

/** Wireframe box around the selected building. */
export class SelectionHighlight {
  readonly object: THREE.LineSegments;

  constructor() {
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    geo.translate(0, 0.5, 0);
    const mat = new THREE.LineBasicMaterial({ color: 0xffb347, depthTest: false, transparent: true, opacity: 0.95 });
    this.object = new THREE.LineSegments(geo, mat);
    this.object.visible = false;
    this.object.renderOrder = 10;
    this.object.name = 'selection';
  }

  show(b: Building | null, groundY: number): void {
    if (!b) {
      this.object.visible = false;
      return;
    }
    const f = b.footprint;
    this.object.position.set((f.x0 + f.x1) / 2, groundY, (f.z0 + f.z1) / 2);
    this.object.scale.set(f.x1 - f.x0 + 0.4, b.height + 0.4, f.z1 - f.z0 + 0.4);
    this.object.visible = true;
  }
}
