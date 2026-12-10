import type { Building, City } from '../world/City';
import { CATEGORY_LABEL } from '../world/City';
import { h } from './dom';

const DISTRICT_LABEL: Record<string, string> = {
  downtown: 'Downtown',
  commercial: 'Commercial',
  residential: 'Residential',
  industrial: 'Industrial',
};

/** Card describing the selected building. */
export class Inspector {
  readonly root: HTMLElement;
  private readonly body = h('div', { class: 'insp-body' });
  onClose: (() => void) | null = null;
  onFocus: ((b: Building) => void) | null = null;
  private current: Building | null = null;

  constructor(parent: HTMLElement) {
    const close = h('button', { type: 'button', class: 'icon', title: 'Close', 'aria-label': 'Close inspector' }, '×');
    close.addEventListener('click', () => this.onClose?.());
    this.root = h('div', { class: 'inspector hidden', role: 'dialog', 'aria-label': 'Building inspector' }, close, this.body);
    parent.appendChild(this.root);
  }

  show(b: Building | null, city: City): void {
    this.current = b;
    if (!b) {
      this.root.classList.add('hidden');
      return;
    }
    const residential = b.category === 'detached' || b.category === 'terraced' || b.category === 'apartment';
    const w = b.footprint.x1 - b.footprint.x0;
    const d = b.footprint.z1 - b.footprint.z0;
    const block = city.blocks[b.blockId];
    const rows: [string, string][] = [
      ['Type', CATEGORY_LABEL[b.category]],
      ['District', DISTRICT_LABEL[b.district] ?? b.district],
      ['Address', b.address],
      ['Floors', String(b.floors)],
      ['Height', `${b.height.toFixed(1)} m`],
      ['Footprint', `${w.toFixed(0)} × ${d.toFixed(0)} m`],
      [residential ? 'Residents' : 'Workers', b.occupants.toLocaleString()],
      ['Block', block ? `${String.fromCharCode(65 + block.i)}${block.j + 1}` : '—'],
    ];
    const focus = h('button', { type: 'button', class: 'primary' }, 'Fly to');
    focus.addEventListener('click', () => this.current && this.onFocus?.(this.current));
    this.body.replaceChildren(
      h('div', { class: 'insp-kicker', text: CATEGORY_LABEL[b.category] }),
      h('h2', { text: b.name }),
      h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
      h('div', { class: 'btns' }, focus),
    );
    this.root.classList.remove('hidden');
  }
}
