/**
 * Pure deterministic derivation of functional profiles for every building in a
 * generated City. Reads only existing Building fields (category, name, district,
 * floors, footprint, occupants, parts/FacadeStyle) without consuming RNG or
 * perturbing CityGenerator fingerprints.
 *
 * Pure simulation module: zero Three.js imports.
 */
import type { Building, BuildingCategory, City } from '../../world/City';
import { FacadeStyle, rectD, rectW } from '../../world/City';
import type {
  ActivityMask,
  BuildingCapacity,
  BuildingProfile,
  BuildingRole,
  CommercialSubtype,
  OperatingSchedule,
  OperatingWindow,
} from './types';
import { ActivityBit } from './types';

// ------------------------------------------------------------------ schedule helpers

const ALWAYS_OPEN: OperatingWindow = Object.freeze({ openH: 0, closeH: 24, alwaysOpen: true });
const CLOSED: OperatingWindow = Object.freeze({ openH: 0, closeH: 0, closed: true });
const win = (openH: number, closeH: number): OperatingWindow => Object.freeze({ openH, closeH });

export const SCHED_24_7: OperatingSchedule = Object.freeze({
  weekday: ALWAYS_OPEN,
  weekend: ALWAYS_OPEN,
  holiday: ALWAYS_OPEN,
});

const SCHED_OFFICE: OperatingSchedule = Object.freeze({
  weekday: win(7.0, 19.5),
  weekend: win(9.0, 15.0),
  holiday: CLOSED,
});

const SCHED_HIGHRISE: OperatingSchedule = Object.freeze({
  weekday: win(7.0, 20.0),
  weekend: win(9.0, 16.0),
  holiday: CLOSED,
});

const SCHED_INDUSTRIAL: OperatingSchedule = Object.freeze({
  weekday: win(6.0, 22.0),
  weekend: win(8.0, 16.0),
  holiday: CLOSED,
});

const SCHED_SCHOOL_INTERIOR: OperatingSchedule = Object.freeze({
  weekday: win(7.5, 16.5),
  weekend: CLOSED,
  holiday: CLOSED,
});

const SCHED_CIVIC_HALL: OperatingSchedule = Object.freeze({
  weekday: win(8.5, 17.5),
  weekend: CLOSED,
  holiday: CLOSED,
});

const SCHED_BAKERY: OperatingSchedule = Object.freeze({
  weekday: win(6.5, 18.5),
  weekend: win(7.5, 19.0),
  holiday: win(7.5, 18.0),
});

const SCHED_CAFE: OperatingSchedule = Object.freeze({
  weekday: win(7.0, 20.0),
  weekend: win(8.0, 21.0),
  holiday: win(8.0, 20.0),
});

const SCHED_GELATO: OperatingSchedule = Object.freeze({
  weekday: win(11.0, 22.5),
  weekend: win(11.0, 23.0),
  holiday: win(11.0, 23.0),
});

/** Late-night restaurant: wraps past midnight on weekends/holidays (tests overnight windows). */
const SCHED_RESTAURANT_LATE: OperatingSchedule = Object.freeze({
  weekday: win(11.0, 23.0),
  weekend: win(11.0, 0.5),
  holiday: win(11.0, 0.5),
});

const SCHED_DELI: OperatingSchedule = Object.freeze({
  weekday: win(8.0, 21.0),
  weekend: win(9.0, 21.5),
  holiday: win(9.0, 20.0),
});

const SCHED_GROCERY: OperatingSchedule = Object.freeze({
  weekday: win(7.5, 21.0),
  weekend: win(8.0, 20.0),
  holiday: win(9.0, 19.0),
});

const SCHED_PHARMACY: OperatingSchedule = Object.freeze({
  weekday: win(8.0, 22.0),
  weekend: win(9.0, 21.0),
  holiday: win(9.0, 20.0),
});

const SCHED_RETAIL: OperatingSchedule = Object.freeze({
  weekday: win(9.0, 20.0),
  weekend: win(10.0, 19.0),
  holiday: win(10.0, 18.0),
});

const SCHED_LAUNDERETTE: OperatingSchedule = Object.freeze({
  weekday: win(7.0, 22.0),
  weekend: win(7.5, 22.0),
  holiday: win(8.0, 21.0),
});

const SCHED_OPTICIANS: OperatingSchedule = Object.freeze({
  weekday: win(9.0, 18.5),
  weekend: win(10.0, 17.0),
  holiday: CLOSED,
});

const SCHED_MIXED_SHOPFRONT: OperatingSchedule = Object.freeze({
  weekday: win(8.5, 20.5),
  weekend: win(9.5, 19.5),
  holiday: win(10.0, 18.0),
});

const SCHED_UNKNOWN_FALLBACK: OperatingSchedule = Object.freeze({
  weekday: win(9.0, 17.0),
  weekend: CLOSED,
  holiday: CLOSED,
});

// ------------------------------------------------------------------ commercial subtype map

interface CommercialSpec {
  readonly subtype: CommercialSubtype;
  readonly schedule: OperatingSchedule;
  readonly activities: ActivityMask;
  readonly attraction: number;
  readonly acceptsDeliveries: boolean;
}

const COMMERCIAL_BY_NAME: Readonly<Record<string, CommercialSpec>> = {
  'Corner Bakery': {
    subtype: 'bakery',
    schedule: SCHED_BAKERY,
    activities: ActivityBit.EAT | ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.25,
    acceptsDeliveries: true,
  },
  'Bean There Café': {
    subtype: 'cafe',
    schedule: SCHED_CAFE,
    activities: ActivityBit.EAT | ActivityBit.SOCIALIZE | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.35,
    acceptsDeliveries: true,
  },
  'Gelato Lab': {
    subtype: 'cafe',
    schedule: SCHED_GELATO,
    activities: ActivityBit.EAT | ActivityBit.SOCIALIZE | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.2,
    acceptsDeliveries: true,
  },
  'Noodle Bar': {
    subtype: 'restaurant',
    schedule: SCHED_RESTAURANT_LATE,
    activities: ActivityBit.EAT | ActivityBit.SOCIALIZE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.4,
    acceptsDeliveries: true,
  },
  'Deli & Co.': {
    subtype: 'restaurant',
    schedule: SCHED_DELI,
    activities: ActivityBit.EAT | ActivityBit.SHOP | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.2,
    acceptsDeliveries: true,
  },
  'Fresh Market': {
    subtype: 'grocery',
    schedule: SCHED_GROCERY,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.45,
    acceptsDeliveries: true,
  },
  Pharmacy: {
    subtype: 'pharmacy',
    schedule: SCHED_PHARMACY,
    activities: ActivityBit.SHOP | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.05,
    acceptsDeliveries: true,
  },
  'Bloom Florist': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.0,
    acceptsDeliveries: true,
  },
  'Page & Quill Books': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.1,
    acceptsDeliveries: true,
  },
  'Hardware Co.': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 0.95,
    acceptsDeliveries: true,
  },
  'Tailor & Thread': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 0.9,
    acceptsDeliveries: true,
  },
  'Bike Works': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.0,
    acceptsDeliveries: true,
  },
  'Vinyl Records': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.05,
    acceptsDeliveries: true,
  },
  'Toy Box': {
    subtype: 'retail',
    schedule: SCHED_RETAIL,
    activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST,
    attraction: 1.05,
    acceptsDeliveries: true,
  },
  Opticians: {
    subtype: 'service',
    schedule: SCHED_OPTICIANS,
    activities: ActivityBit.SHOP | ActivityBit.VISIT | ActivityBit.WORK,
    attraction: 0.85,
    acceptsDeliveries: false,
  },
  Launderette: {
    subtype: 'service',
    schedule: SCHED_LAUNDERETTE,
    activities: ActivityBit.SHOP | ActivityBit.VISIT | ActivityBit.WORK,
    attraction: 0.9,
    acceptsDeliveries: false,
  },
};

export const KNOWN_COMMERCIAL_NAMES: readonly string[] = Object.freeze(Object.keys(COMMERCIAL_BY_NAME));

const UNKNOWN_COMMERCIAL_SPEC: CommercialSpec = Object.freeze({
  subtype: 'unknown',
  schedule: SCHED_UNKNOWN_FALLBACK,
  activities: ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK,
  attraction: 0.75,
  acceptsDeliveries: false,
});

// ------------------------------------------------------------------ derivation

/** True when a building has a ground-floor shopfront facade primitive. */
export function hasGroundShopfront(b: Building): boolean {
  for (let i = 0; i < b.parts.length; i++) {
    const p = b.parts[i];
    if (p?.facade?.style === FacadeStyle.Shopfront) return true;
  }
  return false;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function cap(residents: number, workers: number, students: number, visitors: number): BuildingCapacity {
  return Object.freeze({
    residents,
    workers,
    students,
    visitors,
    total: residents + workers + students + visitors,
  });
}

/**
 * Derive a deterministic functional profile for a single building.
 * Supports every BuildingCategory produced by CityGenerator plus an explicit
 * conservative fallback for unknown or unsupported categories/subtypes.
 */
export function deriveBuildingProfile(b: Building): BuildingProfile {
  const footprintArea = Math.max(12, rectW(b.footprint) * rectD(b.footprint));
  const occ = Math.max(1, Math.round(b.occupants));

  switch (b.category as BuildingCategory) {
    case 'detached':
      return {
        buildingId: b.id,
        category: 'detached',
        district: b.district,
        primaryRole: 'residential',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.SLEEP | ActivityBit.REST_HOME | ActivityBit.VISIT,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_24_7,
        commercialSchedule: null,
        capacity: cap(Math.max(2, occ), 0, 0, 4),
        baseAttraction: 0.5,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };

    case 'terraced':
      return {
        buildingId: b.id,
        category: 'terraced',
        district: b.district,
        primaryRole: 'residential',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.SLEEP | ActivityBit.REST_HOME | ActivityBit.VISIT,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_24_7,
        commercialSchedule: null,
        capacity: cap(Math.max(2, occ), 0, 0, 4),
        baseAttraction: 0.5,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };

    case 'apartment': {
      const mixed = hasGroundShopfront(b);
      const resCap = Math.max(6, occ);
      const shopWorkers = mixed ? clampInt(footprintArea / 45, 2, 8) : 0;
      const shopVisitors = mixed ? clampInt(footprintArea / 14, 8, 28) : 4;
      const commercialAct = mixed
        ? ActivityBit.SHOP | ActivityBit.BROWSE | ActivityBit.WORK | ActivityBit.DELIVER_DEST
        : ActivityBit.NONE;
      return {
        buildingId: b.id,
        category: 'apartment',
        district: b.district,
        primaryRole: 'residential',
        secondaryRoles: mixed ? ['commercial'] : [],
        commercialSubtype: mixed ? 'mixed_shopfront' : 'none',
        isMixedUse: mixed,
        interiorRestricted: !mixed,
        destinationEligible: true,
        activityMask: ActivityBit.SLEEP | ActivityBit.REST_HOME | ActivityBit.VISIT | commercialAct,
        commercialActivityMask: commercialAct,
        schedule: SCHED_24_7,
        commercialSchedule: mixed ? SCHED_MIXED_SHOPFRONT : null,
        capacity: cap(resCap, shopWorkers, 0, shopVisitors),
        baseAttraction: mixed ? 1.0 : 0.55,
        acceptsDeliveries: mixed,
        originatesDeliveries: false,
      };
    }

    case 'commercial': {
      const spec = COMMERCIAL_BY_NAME[b.name] ?? UNKNOWN_COMMERCIAL_SPEC;
      const workers = clampInt(Math.max(2, occ * 0.4), 2, 24);
      const visitors = clampInt((footprintArea * Math.min(2, Math.max(1, b.floors))) / 10, 8, 40);
      return {
        buildingId: b.id,
        category: 'commercial',
        district: b.district,
        primaryRole: 'commercial',
        secondaryRoles: [],
        commercialSubtype: spec.subtype,
        isMixedUse: false,
        interiorRestricted: false,
        destinationEligible: true,
        activityMask: spec.activities,
        commercialActivityMask: spec.activities,
        schedule: spec.schedule,
        commercialSchedule: spec.schedule,
        capacity: cap(0, workers, 0, visitors),
        baseAttraction: spec.attraction,
        acceptsDeliveries: spec.acceptsDeliveries,
        originatesDeliveries: false,
      };
    }

    case 'office': {
      const workers = Math.max(12, occ);
      const visitors = clampInt(workers * 0.12, 4, 30);
      return {
        buildingId: b.id,
        category: 'office',
        district: b.district,
        primaryRole: 'office',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: false,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.VISIT | ActivityBit.DELIVER_DEST,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_OFFICE,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, visitors),
        baseAttraction: 0.9,
        acceptsDeliveries: true,
        originatesDeliveries: false,
      };
    }

    case 'highrise': {
      const workers = Math.max(30, occ);
      const visitors = clampInt(workers * 0.1, 8, 60);
      return {
        buildingId: b.id,
        category: 'highrise',
        district: b.district,
        primaryRole: 'office',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: false,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.VISIT | ActivityBit.DELIVER_DEST,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_HIGHRISE,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, visitors),
        baseAttraction: 1.0,
        acceptsDeliveries: true,
        originatesDeliveries: false,
      };
    }

    case 'industrial': {
      const workers = Math.max(10, occ);
      return {
        buildingId: b.id,
        category: 'industrial',
        district: b.district,
        primaryRole: 'industrial',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.DELIVER_ORIGIN,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_INDUSTRIAL,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, 0),
        baseAttraction: 0.4,
        acceptsDeliveries: false,
        originatesDeliveries: true,
      };
    }

    case 'school': {
      // School interiors are restricted (classrooms are NEVER public gathering venues).
      // Outdoor school grounds are represented separately by ParkVenueProfiles.
      const staff = clampInt(occ * 0.12, 8, 60);
      const students = Math.max(40, occ - staff);
      return {
        buildingId: b.id,
        category: 'school',
        district: b.district,
        primaryRole: 'educational',
        secondaryRoles: ['civic'],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.STUDY | ActivityBit.WORK,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_SCHOOL_INTERIOR,
        commercialSchedule: null,
        capacity: cap(0, staff, students, 0),
        baseAttraction: 0.85,
        acceptsDeliveries: true,
        originatesDeliveries: false,
      };
    }

    case 'hospital': {
      const workers = clampInt(occ * 0.65, 40, 400);
      const visitors = clampInt(occ * 0.35, 20, 200);
      return {
        buildingId: b.id,
        category: 'hospital',
        district: b.district,
        primaryRole: 'healthcare',
        secondaryRoles: ['emergency'],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: false,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.VISIT | ActivityBit.DELIVER_DEST,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_24_7,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, visitors),
        baseAttraction: 1.0,
        acceptsDeliveries: true,
        originatesDeliveries: false,
      };
    }

    case 'police': {
      const workers = Math.max(12, occ);
      return {
        buildingId: b.id,
        category: 'police',
        district: b.district,
        primaryRole: 'emergency',
        secondaryRoles: ['civic'],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.VISIT,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_24_7,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, 8),
        baseAttraction: 0.6,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };
    }

    case 'fire': {
      const workers = Math.max(10, occ);
      return {
        buildingId: b.id,
        category: 'fire',
        district: b.district,
        primaryRole: 'emergency',
        secondaryRoles: ['civic'],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: true,
        activityMask: ActivityBit.WORK,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_24_7,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, 0),
        baseAttraction: 0.45,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };
    }

    case 'civic': {
      const workers = Math.max(16, occ);
      const visitors = clampInt(workers * 0.25, 12, 40);
      return {
        buildingId: b.id,
        category: 'civic',
        district: b.district,
        primaryRole: 'civic',
        secondaryRoles: [],
        commercialSubtype: 'none',
        isMixedUse: false,
        interiorRestricted: false,
        destinationEligible: true,
        activityMask: ActivityBit.WORK | ActivityBit.VISIT,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_CIVIC_HALL,
        commercialSchedule: null,
        capacity: cap(0, workers, 0, visitors),
        baseAttraction: 1.1,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };
    }

    default: {
      // Explicit conservative fallback for unknown or unsupported building categories.
      const fallbackRole: BuildingRole = 'unknown';
      return {
        buildingId: b.id,
        category: 'unknown',
        district: b.district,
        primaryRole: fallbackRole,
        secondaryRoles: [],
        commercialSubtype: 'unknown',
        isMixedUse: false,
        interiorRestricted: true,
        destinationEligible: false,
        activityMask: ActivityBit.NONE,
        commercialActivityMask: ActivityBit.NONE,
        schedule: SCHED_UNKNOWN_FALLBACK,
        commercialSchedule: null,
        capacity: cap(0, Math.min(10, occ), 0, 0),
        baseAttraction: 0,
        acceptsDeliveries: false,
        originatesDeliveries: false,
      };
    }
  }
}

/** Derive deterministic functional profiles for every building in `city`, indexed by `building.id`. */
export function deriveBuildingProfiles(city: City): readonly BuildingProfile[] {
  const out: BuildingProfile[] = new Array(city.buildings.length);
  for (let i = 0; i < city.buildings.length; i++) {
    out[i] = deriveBuildingProfile(city.buildings[i] as Building);
  }
  return out;
}
