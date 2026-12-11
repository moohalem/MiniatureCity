/** A whole city wired as Application wires it, and the cross-system invariants the audit checks. */
import { cloneConfig } from '../../src/core/Config';
import { Simulation } from '../../src/simulation/Simulation';
import { generateCity } from '../../src/world/CityGenerator';
import { TrafficSystem, WORKS } from '../../src/simulation/traffic/TrafficSystem';
import { PedestrianSystem } from '../../src/simulation/pedestrians/PedestrianSystem';
import { EventSystem } from '../../src/simulation/events/CityEvents';
import type { WeatherMode } from '../../src/simulation/Weather';
import {
  BuildingRegistry,
  CitizenRegistry,
  CityLifeSystem,
  DestinationIndex,
  deriveBuildingProfiles,
  deriveParkVenueProfiles,
} from '../../src/simulation/citylife';
import { PedNetwork } from '../../src/simulation/pedestrians/PedNetwork';

export interface WorldOptions {
  /**
   * Explicit compatibility switch separating the frozen v0.5.2 legacy contract (`false`)
   * from future Phase 8B+ City Life behavioral orchestration (`true`).
   */
  cityLife?: boolean;
}

export function world(
  seed: string,
  n: number,
  pop = 1,
  startHour = 6,
  dow = 4,
  weather: WeatherMode = 'auto',
  incidents = true,
  dynamics = true,
  opts: WorldOptions = {},
) {
  const cityLife = opts.cityLife ?? false;
  const cfg = cloneConfig();
  cfg.city.blocksX = cfg.city.blocksZ = n;
  cfg.city.seed = seed;
  const city = generateCity(cfg.city);
  const sim = new Simulation({ ...cfg.sim, startHour, startDayOfWeek: dow });
  sim.reseedEnvironment(city.seed);
  sim.setWeatherMode(weather);
  const tr = new TrafficSystem(city, { incidents, dynamics });
  const ev = new EventSystem(city);
  ev.traffic = tr;
  tr.onDispatch = (v, b, k) => ev.addIncident(v.id, b, k, sim.absHour);
  sim.traffic = tr;
  sim.cityEvents = ev;
  const attach = (p: number) => {
    if (cityLife) {
      const net = new PedNetwork(city, tr.net);
      const profiles = deriveBuildingProfiles(city);
      const venues = deriveParkVenueProfiles(city, net, tr.net);
      const registry = new BuildingRegistry(city, profiles, venues);
      const destinations = new DestinationIndex(city, registry, venues, net, tr.net);
      const citizens = new CitizenRegistry(city, registry, destinations, net, p, sim.absHour);
      const ps = new PedestrianSystem(city, tr, {
        population: p,
        net,
        citizens: citizens.toPedestrianInitSpecs(),
      });
      tr.crosswalks = ps;
      tr.life = ps;
      ps.events = ev;
      ev.standable = (x, z, r) => ps.net.standableDry(x, z, r);
      sim.pedestrians = ps;
      const cl = new CityLifeSystem(city, registry, destinations, citizens);
      cl.attachPedestrians(ps, sim.clock);
      sim.setCityLifeFoundation(registry, destinations, venues, cl);
      return ps;
    }
    const ps = new PedestrianSystem(city, tr, { population: p, connectPublicVenues: false });
    tr.crosswalks = ps;
    tr.life = ps;
    ps.events = ev;
    ev.standable = (x, z, r) => ps.net.standableDry(x, z, r);
    sim.pedestrians = ps;
    sim.clearCityLifeFoundation();
    return ps;
  };
  const ps = attach(pop);
  sim.planEvents();
  return { city, sim, tr, ev, ps, attach, cityLife };
}

type W = ReturnType<typeof world>;

/** Check invariants; returns problem strings. */
export function check(w: W, ps: PedestrianSystem = w.sim.pedestrians as PedestrianSystem): string[] {
  const { tr, ev } = w;
  const out: string[] = [];
  const P = ps as any;
  // ---- traffic
  for (const v of tr.vehicles) {
    if (!Number.isFinite(v.x + v.z + v.s + v.v)) out.push(`veh NaN ${v.id}`);
    if (v.state === 'parked' || v.state === 'dwelling') {
      for (const s of v.slots) if (tr.net.slots[s]?.occupant !== v.id && v.kind !== 'bus') out.push(`veh ${v.id} ${v.state} slot ${s} occupant ${tr.net.slots[s]?.occupant}`);
    }
    if (v.state === 'driving' && v.edge >= 0 && !(tr.occ[v.edge] as number[]).includes(v.id)) out.push(`veh ${v.id} driving not in occ`);
  }
  for (const sl of tr.net.slots) {
    if (sl.occupant >= 0) {
      const v = tr.vehicles[sl.occupant];
      if (!v || (!v.slots.includes(sl.id) && !v.destSlots.includes(sl.id) && !(v.plan?.slots.includes(sl.id)) && !v.homeSlots.includes(sl.id))) out.push(`slot ${sl.id} held by ${sl.occupant} who does not claim it (${v?.state})`);
    }
    if (sl.occupant === WORKS && !tr.works.some((wk) => wk.slots.includes(sl.id))) out.push(`slot ${sl.id} WORKS without works`);
  }
  for (let e = 0; e < tr.occ.length; e++) {
    const list = tr.occ[e] as number[];
    for (let k = 1; k < list.length; k++) {
      const a = tr.vehicles[list[k - 1] as number]!, b = tr.vehicles[list[k] as number]!;
      const gap = a.s - a.spec.length - b.s;
      const side = Math.abs(a.lat - b.lat) * 2.3 >= (a.spec.width + b.spec.width) / 2;
      if (gap < -0.5 && !side) out.push(`overlap edge ${e} ${a.id}/${b.id} gap ${gap.toFixed(2)}`);
    }
  }
  // ---- pedestrians
  let riding = 0;
  const attend = new Map<number, number>();
  for (const p of ps.peds) {
    if (!Number.isFinite(p.x + p.z + p.y + p.v)) out.push(`ped NaN ${p.id} ${p.state}`);
    if (p.state === 'riding') {
      riding++;
      const v = tr.vehicles[p.ride];
      if (!v || v.kind !== 'bus') out.push(`rider ${p.id} on non-bus ${p.ride}`);
    }
    if (p.ride >= 0 && p.state !== 'riding') out.push(`ped ${p.id} ride ${p.ride} but ${p.state}`);
    if (p.event >= 0) attend.set(p.event, (attend.get(p.event) ?? 0) + 1);
    if (p.building >= 0 && p.state !== 'inside' && !(p.agent === 'courier' && p.state === 'working') && !['working', 'shopping'].includes(p.state)) out.push(`ped ${p.id} in building but ${p.state}`);
    if (p.building < 0 && p.state === 'inside') out.push(`ped ${p.id} outdoors but inside-state`);
  }
  const pass = tr.vehicles.filter((v) => v.kind === 'bus').reduce((s, v) => s + v.passengers, 0);
  if (pass !== riding) out.push(`riders ${riding} vs bus passengers ${pass}`);
  for (const e of ev.events) {
    const n = attend.get(e.id) ?? 0;
    if (n !== e.attendees) out.push(`event ${e.id} ${e.kind}/${e.phase} attendees ${e.attendees} vs ${n} peds`);
  }
  // staff pool accounting
  const staff = ps.peds.filter((p) => p.agent !== 'resident');
  const free = P.freeStaff.driver.length + P.freeStaff.courier.length + P.freeStaff.crew.length;
  if (free + P.onDuty.size !== staff.length) out.push(`staff pool ${free}+${P.onDuty.size} != ${staff.length}`);
  for (const id of [...P.freeStaff.driver, ...P.freeStaff.courier, ...P.freeStaff.crew]) {
    const p = ps.peds[id]!;
    if (p.building < 0) out.push(`free staff ${id} outdoors (${p.agent} ${p.state})`);
  }
  // stop queues
  for (const st of P.stops.values()) {
    for (const id of st.queue) { const p = ps.peds[id]!; if (p.state !== 'atStop' && p.state !== 'walking') out.push(`queue member ${id} ${p.state}`); }
    const qs = new Set(st.queue);
    if (qs.size !== st.queue.length) out.push(`dup in queue ${st.slot}`);
  }
  return out;
}

export function summary(issues: string[]): string {
  const counts = new Map<string, number>();
  for (const i of issues) { const k = i.replace(/-?\d+(\.\d+)?/g, '#'); counts.set(k, (counts.get(k) ?? 0) + 1); }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v}× ${k}`).join('\n');
}
