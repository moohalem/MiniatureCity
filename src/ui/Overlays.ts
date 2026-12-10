/** Map overlays drawn over the city (currently: zoning by district). */
import * as THREE from 'three';
import type { City } from '../world/City';
import { h } from './dom';

export const ZONE_COLORS: Record<string, string> = {
  downtown: '#5b8def',
  commercial: '#f2a541',
  residential: '#5cc98a',
  industrial: '#a77fd6',
  park: '#2e8b57',
  civic: '#e85d75',
};

export class ZoningOverlay {
  readonly object = new THREE.Group();
  readonly legend: HTMLElement;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats = new Map<string, THREE.MeshBasicMaterial>();

  constructor(parent: HTMLElement) {
    this.object.name = 'zoning overlay';
    this.object.visible = false;
    this.legend = h(
      'div',
      { class: 'legend hidden' },
      ...Object.entries(ZONE_COLORS).map(([k, c]) => h('span', {}, h('i', { style: `background:${c}` }), k[0]!.toUpperCase() + k.slice(1))),
    );
    parent.appendChild(this.legend);
  }

  build(city: City): void {
    this.clear();
    for (const b of city.blocks) {
      const key = b.kind === 'park' ? 'park' : b.kind === 'civic-plaza' ? 'civic' : b.district;
      let mat = this.mats.get(key);
      if (!mat) {
        mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(ZONE_COLORS[key]), transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false, fog: false });
        this.mats.set(key, mat);
      }
      const r = b.rect;
      const g = new THREE.PlaneGeometry(r.x1 - r.x0 - 1, r.z1 - r.z0 - 1);
      g.rotateX(-Math.PI / 2);
      this.geos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set((r.x0 + r.x1) / 2, city.curbHeight + 0.25, (r.z0 + r.z1) / 2);
      m.renderOrder = 3;
      this.object.add(m);
    }
  }

  setVisible(v: boolean): void {
    this.object.visible = v;
    this.legend.classList.toggle('hidden', !v);
  }

  private clear(): void {
    for (const g of this.geos) g.dispose();
    this.geos.length = 0;
    this.object.clear();
  }

  dispose(): void {
    this.clear();
    for (const m of this.mats.values()) m.dispose();
  }
}
