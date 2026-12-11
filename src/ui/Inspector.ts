import type { Building, City } from '../world/City';
import { CATEGORY_LABEL } from '../world/City';
import type { BuildingInspection } from '../simulation/citylife/types';
import { h } from './dom';

const DISTRICT_LABEL: Record<string, string> = {
  downtown: 'Downtown',
  commercial: 'Commercial',
  residential: 'Residential',
  industrial: 'Industrial',
};

const ROLE_LABEL: Record<string, string> = {
  residential: 'Residential',
  commercial: 'Commercial',
  office: 'Office',
  industrial: 'Industrial',
  civic: 'Civic',
  educational: 'Educational',
  healthcare: 'Healthcare',
  emergency: 'Emergency',
  recreational: 'Recreational',
  unknown: 'Unknown',
};

const SUBTYPE_LABEL: Record<string, string> = {
  none: '—',
  bakery: 'Bakery',
  cafe: 'Café',
  restaurant: 'Restaurant',
  grocery: 'Grocery',
  pharmacy: 'Pharmacy',
  retail: 'Retail',
  service: 'Service',
  mixed_shopfront: 'Ground-floor shops',
  unknown: 'Unknown',
};

const ARCHETYPE_LABEL: Record<string, string> = {
  central_park: 'Central park',
  community_park: 'Community park',
  neighborhood_park: 'Neighborhood park',
  civic_plaza: 'Civic plaza',
  school_grounds: 'School outdoor grounds',
};

/** Card describing the selected building (strictly read-only view of city & Phase 8B state). */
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

  show(b: Building | null, city: City, inspection: BuildingInspection | null = null): void {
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

    if (inspection) {
      const roles = [
        ROLE_LABEL[inspection.primaryRole] ?? inspection.primaryRole,
        ...inspection.secondaryRoles.map((r) => ROLE_LABEL[r] ?? r),
      ];
      rows.push(['Function', roles.join(' + ')]);
      if (inspection.commercialSubtype !== 'none') {
        rows.push(['Subtype', SUBTYPE_LABEL[inspection.commercialSubtype] ?? inspection.commercialSubtype]);
      }
      const openText = inspection.isMixedUse
        ? `${inspection.isOpen ? 'Res. open' : 'Res. closed'} · Shops ${inspection.isCommercialOpen ? 'open' : 'closed'} (${inspection.commercialScheduleSummary ?? '—'})`
        : `${inspection.isOpen ? 'Open' : 'Closed'} (${inspection.scheduleSummary})`;
      rows.push(['Status', openText]);
      const occ = inspection.occupancy;
      const cap = inspection.capacity;
      rows.push([
        'Occupancy',
        `${occ.total}/${cap.total} (R ${occ.residents} · W ${occ.workers} · S ${occ.students} · V ${occ.visitors})`,
      ]);
      rows.push(['Activity', `${inspection.visitsToday} visits today · ${inspection.pendingArrivals} pending`]);
      rows.push([
        'Destination',
        inspection.destinationEligible
          ? inspection.interiorRestricted
            ? 'Eligible (restricted interior)'
            : 'Public destination'
          : 'Not eligible',
      ]);
      if (inspection.venue) {
        const v = inspection.venue;
        rows.push(['Venue', `${ARCHETYPE_LABEL[v.archetype] ?? v.archetype} (cap ${v.maxGatheringCapacity})`]);
        rows.push(['Venue access', `${v.publicAccessNow ? 'Open' : 'Restricted'} · ${v.accessNote}`]);
        if (v.facilities.length > 0) rows.push(['Facilities', v.facilities.slice(0, 6).join(', ')]);
        if (v.restrictions.length > 0) rows.push(['Restrictions', v.restrictions[0] as string]);
      }
    }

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
