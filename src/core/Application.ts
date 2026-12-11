/**
 * Composition root: owns every system, runs the frame loop, and implements
 * the UI's action interface. Systems never reach into each other directly —
 * the application passes data between them.
 */
import * as THREE from 'three';
import type { AppConfig, QualityName } from './Config';
import { FixedStepClock, FrameStats } from './Clock';
import { Renderer } from '../renderer/Renderer';
import { Materials } from '../renderer/Materials';
import { Lighting } from '../renderer/Lighting';
import type { DynamicLightUpdate } from '../renderer/DynamicLightPool';
import type { PlanarReflectionHooks, PlanarReflectionRenderParams, PlanarReflectionStats } from '../renderer/PlanarReflection';
import { PlanarReflection } from '../renderer/PlanarReflection';
import { PostProcessing } from '../renderer/PostProcessing';
import type { PostOpticsStats } from '../renderer/PostProcessing';
import {
  cloneOpticsState,
  computeExposure,
  computeTargetFocusDistance,
  createResolvedGrade,
  resolveGradeInto,
  sanitizeOpticsState,
  stepSmoothFocus,
} from '../renderer/CameraOptics';
import type { CameraOpticsState } from '../renderer/CameraOptics';
import { CityView, SelectionHighlight } from '../renderer/SceneManager';
import { TrafficView } from '../renderer/TrafficView';
import { PedestrianView } from '../renderer/PedestrianView';
import { PedestrianSystem } from '../simulation/pedestrians/PedestrianSystem';
import type { WeatherMode } from '../simulation/Weather';
import { WEATHER_LABEL } from '../simulation/Weather';
import { WeatherView } from '../renderer/WeatherView';
import { PerfRecorder } from './Clock';
import { TrafficSystem } from '../simulation/traffic/TrafficSystem';
import { VEHICLE_LABEL } from '../simulation/traffic/Vehicle';
import { AdaptiveResolution, QUALITY_PRESETS, togglesFor } from '../renderer/QualitySettings';
import type { GraphicsToggles, QualityPreset } from '../renderer/QualitySettings';
import { Atmosphere } from '../environment/Atmosphere';
import type { Backdrop } from '../environment/Atmosphere';
import type { WeatheredLighting } from '../environment/DayNight';
import { CameraController } from '../camera/CameraController';
import type { PresetName } from '../camera/CameraPresets';
import { Simulation } from '../simulation/Simulation';
import { generateCity, LOT_Y } from '../world/CityGenerator';
import type { Building, City } from '../world/City';
import { CATEGORY_LABEL } from '../world/City';
import { Controls } from '../ui/Controls';
import type { UiActions } from '../ui/Controls';
import { HUD } from '../ui/HUD';
import { Inspector } from '../ui/Inspector';
import { ZoningOverlay } from '../ui/Overlays';
import { EventSystem, EVENT_LABEL } from '../simulation/events/CityEvents';
import type { CityEvent } from '../simulation/events/CityEvents';
import { EventView } from '../renderer/EventView';
import type { EventLine } from '../ui/Controls';
import { streetLampActivation } from '../renderer/vehicles/VehicleLights';
import {
  ARCHETYPE_LABEL,
  BuildingRegistry,
  CitizenRegistry,
  CityLifeSystem,
  DestinationIndex,
  deriveBuildingProfiles,
  deriveParkVenueProfiles,
} from '../simulation/citylife';
import { PedNetwork } from '../simulation/pedestrians/PedNetwork';

export class Application implements UiActions {
  readonly config: AppConfig;
  readonly scene = new THREE.Scene();
  readonly renderer: Renderer;
  readonly materials = new Materials();
  readonly lighting = new Lighting();
  readonly planarReflection = new PlanarReflection();
  readonly atmosphere = new Atmosphere();
  readonly post: PostProcessing;
  readonly cameraCtl: CameraController;
  readonly sim: Simulation;
  readonly clock: FixedStepClock;
  readonly frameStats = new FrameStats(90);
  readonly adaptive: AdaptiveResolution;
  readonly optics: CameraOpticsState;

  city!: City;
  private view: CityView | null = null;
  traffic!: TrafficSystem;
  private trafficView: TrafficView | null = null;
  pedestrians!: PedestrianSystem;
  private pedView: PedestrianView | null = null;
  private population = 1;
  /** 0 clear … 1 raining, eased so the light changes gradually. */
  private weatherView: WeatherView | null = null;
  /** Long-window timings for benchmarks: frame, cpu, tick and per-system tick costs. */
  readonly perf = new PerfRecorder(1800);
  private trafficDensity = 1;
  private incidents = true;
  private readonly highlight = new SelectionHighlight();
  private readonly zoning: ZoningOverlay;
  private readonly hud: HUD;
  private readonly controls: Controls;
  private readonly inspector: Inspector;
  private readonly overlayMsg: HTMLElement;

  private speed = 1;
  private preset: QualityPreset;
  private toggles: GraphicsToggles;
  private lightState: WeatheredLighting;
  private smoothedFocus = 120;
  private smoothedAutoExposure = 1;
  private readonly gradeScratch = createResolvedGrade();
  private selected: Building | null = null;
  private raf = 0;
  private last = 0;
  private elapsed = 0;
  private uiTimer = 0;
  private genMs = 0;
  private trafficMs = 0;
  private pedMs = 0;
  private eventsMs = 0;
  private cityEvents!: EventSystem;
  private eventView: EventView | null = null;
  private envMs = 0;
  private running = false;

  constructor(
    private readonly container: HTMLElement,
    config: AppConfig,
  ) {
    this.config = config;
    this.preset = QUALITY_PRESETS[config.render.quality];
    this.toggles = togglesFor(this.preset);
    this.renderer = new Renderer(container, {
      onContextLost: () => this.onContextLost(),
      onContextRestored: () => this.onContextRestored(),
    });
    this.renderer.webgl.info.autoReset = false;
    this.cameraCtl = new CameraController(this.renderer.canvas, config.render.fov);
    this.cameraCtl.onClick = (x, y) => this.pick(x, y);
    this.post = new PostProcessing(this.renderer.webgl, this.scene, this.cameraCtl.camera);
    this.optics = cloneOpticsState();
    this.optics.tiltShiftEnabled = this.toggles.tiltShift;
    this.optics.tiltBlur = config.render.tiltShift;
    sanitizeOpticsState(this.optics);
    this.smoothedFocus = this.optics.focusDistance;
    this.post.tiltAmount = this.optics.tiltBlur;
    this.sim = new Simulation(config.sim);
    this.clock = new FixedStepClock(config.sim.hz, config.sim.maxStepsPerFrame);
    this.adaptive = new AdaptiveResolution(this.preset.minRenderScale);
    this.adaptive.enabled = config.render.adaptiveResolution;
    this.lightState = this.lighting.evaluate(this.sim.time.hour, this.sim.environment.state);

    this.scene.add(this.atmosphere.sky, this.atmosphere.floor, this.lighting.group, this.highlight.object);
    this.lighting.margin = 40;
    this.scene.fog = this.atmosphere.fog;

    const ui = document.createElement('div');
    ui.className = 'ui';
    container.appendChild(ui);
    this.zoning = new ZoningOverlay(ui);
    this.scene.add(this.zoning.object);
    this.hud = new HUD(ui);
    this.inspector = new Inspector(ui);
    this.inspector.onClose = () => this.select(null);
    this.inspector.onFocus = (b) => this.flyTo(b);
    this.controls = new Controls(
      ui,
      {
        seed: config.city.seed,
        size: config.city.blocksX,
        parkRatio: config.city.parkRatio,
        heightScale: config.city.heightScale,
        hour: this.sim.time.hour,
        speed: this.speed,
        quality: config.render.quality,
        toggles: this.toggles,
        optics: this.optics,
        tiltShift: config.render.tiltShift,
        haze: this.atmosphere.haze,
        adaptive: config.render.adaptiveResolution,
        autoRotate: false,
        zoning: false,
        trafficDensity: this.trafficDensity,
        incidents: this.incidents,
        population: this.population,
        weather: this.sim.environment.mode,
        dayLength: 1440 / this.sim.time.timeScale,
        backdrop: this.atmosphere.backdrop,
        holiday: this.sim.holiday !== null,
      },
      this,
    );
    this.overlayMsg = document.createElement('div');
    this.overlayMsg.className = 'overlay-msg hidden';
    ui.appendChild(this.overlayMsg);

    new ResizeObserver(() => this.onResize()).observe(container);
    this.onResize();
    this.applyQuality();
    this.buildCity();
    this.cameraCtl.preset('isometric', true);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // ------------------------------------------------------------------ frame

  private frame(now: number): void {
    const realDt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    if (this.renderer.contextLost) return;
    const t0 = performance.now();
    this.elapsed += realDt;

    const steps = this.clock.advance(realDt, this.speed);
    const ts = performance.now();
    for (let i = 0; i < steps; i++) {
      const a = performance.now();
      this.sim.step();
      this.perf.push('tick', performance.now() - a);
    }
    if (steps > 0) {
      const ped = this.sim.pedestrianMs / steps;
      const trf = this.sim.trafficMs / steps;
      this.trafficMs = this.trafficMs * 0.9 + trf * 0.1;
      this.pedMs = this.pedMs * 0.9 + ped * 0.1;
      this.envMs = this.envMs * 0.9 + (this.sim.environmentMs / steps) * 0.1;
      this.eventsMs = this.eventsMs * 0.9 + (this.sim.eventsMs / steps) * 0.1;
      this.perf.push('tickEvents', this.sim.eventsMs / steps);
      this.sim.eventsMs = 0;
      this.perf.push('tickPedestrians', ped);
      this.perf.push('tickTraffic', trf);
      this.perf.push('tickEnvironment', this.sim.environmentMs / steps);
      this.sim.pedestrianMs = 0;
      this.sim.trafficMs = 0;
      this.sim.environmentMs = 0;
    }
    void ts;
    const alpha = this.speed > 0 ? this.clock.alpha : 1;
    const hour = this.sim.renderHour(this.speed > 0 ? this.clock.alpha : 0);
    const simTimeSec = (this.sim.tick + (this.speed > 0 ? this.clock.alpha : 0)) * this.sim.stepDt;
    const env = this.sim.environment.state;
    const tEval0 = performance.now();
    this.lightState = this.lighting.evaluate(hour, env);
    const evalMs = performance.now() - tEval0;
    const st = this.lightState;
    const lampLevel = streetLampActivation(st.night, st.lights);
    this.trafficView?.update(alpha, st.lights, realDt, simTimeSec);
    this.pedView?.update(alpha);
    this.eventView?.update(st.lights);
    this.atmosphere.haze = this.userHaze;
    this.atmosphere.cloud = env.cloud;
    this.atmosphere.visibility = env.visibility;

    this.cameraCtl.update(realDt);
    const cam = this.cameraCtl.camera;
    // daytime gloom switches lights on, but they read far weaker against daylight than at night
    this.materials.update(st.night + (st.lights - st.night) * 0.45, st.windowsLit, this.elapsed, simTimeSec, lampLevel);
    const rippleEnergy = this.planarReflection.stepRipples(env.rain, env.puddles, env.wetness, realDt);
    this.materials.setWeather(env.wetness, env.puddles, env.rain, this.preset.ripples, rippleEnergy);
    this.weatherView?.update(
      {
        rain: env.rain,
        wind: env.wind,
        wetness: env.wetness,
        lights: st.lights,
        daylight: env.daylight * (1 - st.night),
        fogDensity: st.fogDensity,
        simTimeSec,
      },
      cam,
      this.cameraCtl.target,
      this.cameraCtl.distance,
      this.elapsed,
      alpha,
    );
    const tApply0 = performance.now();
    this.lighting.apply(st);
    this.atmosphere.update(st, cam.position, this.cameraCtl.distance, this.elapsed);
    this.atmosphere.updateEnvironment(this.renderer.webgl, this.scene, st);
    const fog = this.atmosphere.fog;
    const dlBudget = this.preset.dynamicLights;
    this.materials.setLightingContext(fog.near, fog.far, st.fogDensity, dlBudget.windowQuality, dlBudget.streetPoolScale);
    this.view?.setLampPoolsVisible(lampLevel > 0.005);
    this.dynLightReq.camera = cam;
    this.dynLightReq.target = this.cameraCtl.target;
    this.dynLightReq.traffic = this.traffic;
    this.dynLightReq.alpha = alpha;
    this.dynLightReq.simTimeSec = simTimeSec;
    this.dynLightReq.night = st.night;
    this.dynLightReq.lights = st.lights;
    this.dynLightReq.visibility = st.visibility;
    this.dynLightReq.fogDensity = st.fogDensity;
    this.dynLightReq.rain = env.rain;
    this.lighting.updateDynamicLights(this.dynLightReq);
    const targetFocus = computeTargetFocusDistance(this.cameraCtl.distance, this.optics.autoFocus, this.optics.focusDistance);
    this.smoothedFocus = stepSmoothFocus(this.smoothedFocus, targetFocus, realDt);
    resolveGradeInto(this.optics, this.preset.cameraOptics, st.warmth, st.night, this.gradeScratch);
    const exp = computeExposure(
      st.exposure,
      this.optics.exposureEV,
      this.gradeScratch.presetEV,
      st.night,
      env.rain,
      this.optics.autoExposure,
      this.smoothedAutoExposure,
      realDt,
    );
    this.smoothedAutoExposure = exp.autoMul;
    this.renderer.webgl.toneMappingExposure = exp.exposure;
    this.post.setFrameParams(st.bloom, st.night, this.optics, this.gradeScratch, this.smoothedFocus);
    this.perf.push('lighting', evalMs + (performance.now() - tApply0));

    this.renderer.webgl.info.reset();
    this.renderer.webgl.getDrawingBufferSize(this.drawSizeScratch);
    this.reflReq.renderer = this.renderer.webgl;
    this.reflReq.scene = this.scene;
    this.reflReq.camera = cam;
    this.reflReq.drawingWidth = this.drawSizeScratch.x;
    this.reflReq.drawingHeight = this.drawSizeScratch.y;
    this.reflReq.wetness = env.wetness;
    this.reflReq.puddles = env.puddles;
    this.reflReq.rain = env.rain;
    this.reflReq.dt = 0; // already stepped above for shader uniforms
    this.planarReflection.render(this.reflReq);
    this.perf.push('reflection', this.planarReflection.stats.lastMs);
    this.post.render(realDt);
    this.perf.push('post', this.post.stats.lastPostMs);
    const cpu = performance.now() - t0;
    this.frameStats.push(realDt * 1000, cpu);
    this.perf.push('frame', realDt * 1000);
    this.perf.push('cpu', cpu);

    if (this.adaptive.update(this.frameStats.avgFrameMs, this.frameStats.count)) {
      this.renderer.setRenderScale(this.adaptive.scale);
      this.syncPostSize();
      this.frameStats.clear();
    }

    this.uiTimer -= realDt;
    if (this.uiTimer <= 0) {
      this.uiTimer = 0.25;
      this.hud.update(this.sim.time, hour, this.speed, this.frameStats.fps);
      this.controls.syncHour(hour);
      this.controls.setStats(this.statsRows());
      this.controls.setTrafficLog(this.traffic.log);
      this.controls.setCityLife(this.dayLine(), this.sim.holiday !== null, this.eventLines());
      if (this.selected) {
        const insp = this.sim.buildingRegistry?.inspectBuilding(this.selected.id, this.sim.clock) ?? null;
        this.inspector.show(this.selected, this.city, insp);
      }
    }
  }

  private dayLine(): string {
    const t = this.sim.time;
    const hol = this.sim.holiday;
    const kind = this.sim.dayKind;
    return `${t.dayName}${hol ? ` · ${hol}` : ''} — ${kind === 'weekday' ? 'weekday timetable' : kind === 'holiday' ? 'holiday (weekend timetable)' : 'weekend timetable'}`;
  }

  private eventLines(): EventLine[] {
    const now = this.sim.absHour;
    const day = Math.floor(now / 24);
    const fmt = (abs: number) => {
      const d = Math.floor(abs / 24);
      const hm = this.sim.time.format(((abs % 24) + 24) % 24);
      return d === day ? hm : d === day + 1 ? `tmrw ${hm}` : hm;
    };
    const detail = (e: CityEvent) => {
      const bits: string[] = [];
      if (e.place) bits.push(e.place);
      if (e.public && (e.phase === 'active' || e.phase === 'setup')) bits.push(`${e.attendees} there`);
      if (e.note) bits.push(e.note);
      return bits.join(' · ');
    };
    return this.cityEvents
      .upcoming(now)
      .slice(-7)
      .map((e) => ({
        name: e.kind === 'incident' ? e.name : `${EVENT_LABEL[e.kind] === e.name ? e.name : e.name}`,
        when: e.kind === 'incident' ? fmt(e.setupAt) : `${fmt(e.startAt)}–${this.sim.time.format(((e.endAt % 24) + 24) % 24)}`,
        phase: e.kind === 'incident' ? ({ scheduled: 'called', setup: 'responding', active: 'on scene', teardown: 'clearing', ended: 'over', cancelled: 'off' } as const)[e.phase] : e.phase,
        detail: detail(e),
      }));
  }

  private statsRows(): [string, string][] {
    const info = this.renderer.webgl.info;
    const s = this.city.stats;
    const t = this.traffic.stats;
    const p = this.pedestrians.stats;
    const env = this.sim.environment.state;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const moving = (Object.keys(t.byKind) as (keyof typeof t.byKind)[]).filter((k) => t.byKind[k] > 0).map((k) => `${VEHICLE_LABEL[k]} ${t.byKind[k]}`).join(' · ') || '—';
    const cats = Object.entries(s.buildingsByCategory)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .map(([k, v]) => `${CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL]} ${v}`);
    const cl = this.sim.cityLife ? this.sim.cityLife.stats() : null;
    const archSummary = cl
      ? (Object.entries(cl.byArchetype) as [keyof typeof ARCHETYPE_LABEL, number][])
          .filter(([, n]) => n > 0)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([k, n]) => `${ARCHETYPE_LABEL[k]} ${n}`)
          .join(' · ')
      : '—';
    return [
      ['Frame', `${this.frameStats.fps.toFixed(0)} fps · ${this.frameStats.avgFrameMs.toFixed(1)} ms`],
      ['CPU / frame', `${this.frameStats.avgCpuMs.toFixed(2)} ms`],
      ['Render scale', `${Math.round(this.adaptive.scale * 100)}% @ ${this.renderer.pixelRatio.toFixed(2)}×`],
      ['Draw calls', `${info.render.calls}`],
      ['Triangles', `${(info.render.triangles / 1000).toFixed(0)}k`],
      ['Sim ticks', `${this.sim.tick.toLocaleString()}`],
      ['Traffic step', `${this.trafficMs.toFixed(2)} ms / tick`],
      ['Pedestrian step', `${this.pedMs.toFixed(2)} ms / tick`],
      ['Pedestrians', `${p.outdoors.toLocaleString()} outdoors · ${p.target} target · ${p.population.toLocaleString()} residents`],
      ...(cl
        ? ([
            ['Citizens', `${cl.totalCitizens.toLocaleString()} total · ${cl.indoor} indoors · ${cl.outdoor} outdoors · ${cl.inVehicle} transit`],
            ['Routines', `${cl.routinesCompleted.toLocaleString()} done · ${cl.parkVisitsCompleted.toLocaleString()} park visits · ${cl.socialOutingsCompleted.toLocaleString()} social`],
            ['Archetypes', archSummary],
          ] as [string, string][])
        : []),
      ['On foot', `${p.byState.walking} walking · ${p.byState.waiting} waiting · ${p.byState.crossing} crossing`],
      ['Activities', `${p.byState.shopping} shopping · ${p.byState.resting} resting · ${p.byState.socializing} socializing · ${p.inParks} in parks`],
      ['Groups', `${p.groups} (${p.inGroups} people)`],
      ['Pedestrian trips', `${p.tripsCompleted.toLocaleString()} done · ${p.crossingsStarted.toLocaleString()} crossings · ${p.avgCrossingWait.toFixed(0)} s avg wait · ${p.rescues} rescues`],
      ['Environment step', `${this.envMs.toFixed(3)} ms / tick`],
      ['Events step', `${this.eventsMs.toFixed(3)} ms / tick`],
      ['Day', this.dayLine()],
      ['Events', `${this.cityEvents.active} running · ${p.attending} visitors · ${p.crew} crew`],
      ['Buses', `${p.atStops} at stops · ${p.riding} riding · ${p.boardings} boarded · ${p.alightings} got off`],
      ['Parking', `${t.awaitingDriver} cars waiting for drivers · ${p.drivers} drivers on foot`],
      ['Deliveries', `${t.deliveriesActive} unloading · ${p.couriers} couriers · ${t.deliveriesDone} done`],
      ['Weather', `${WEATHER_LABEL[env.weather]}${this.sim.environment.mode === 'auto' ? ' (auto)' : ''} · cloud ${pct(env.cloud)} · rain ${pct(env.rain)} · fog ${pct(env.fog)}`],
      ['Lighting', `${this.lightState.phase} · sun ${this.lightState.sunElevationDeg.toFixed(1)}° · shadow ${this.lighting.shadowConfig.mapSize}px · dyn ${this.lighting.dynamicStats.activeTotal}/${this.lighting.dynamicStats.maxTotal}`],
      ['Surfaces', `wet ${pct(env.wetness)} · puddles ${pct(env.puddles)} · refl ${this.planarReflection.stats.active ? `${this.planarReflection.stats.width}×${this.planarReflection.stats.height}` : this.planarReflection.stats.fallbackOnly ? 'fallback' : 'dry'}`],
      ['Optics', `${this.post.stats.dofActive ? `DoF ${Math.round(this.smoothedFocus)}m` : 'DoF off'} · ${this.post.stats.tiltActive ? 'tilt-shift' : 'tilt off'} · ${this.optics.gradePreset} · ${this.renderer.webgl.toneMappingExposure.toFixed(2)}×`],
      ['Driving', `speed ×${this.traffic.conditions.speed.toFixed(2)} · headway ×${this.traffic.conditions.headway.toFixed(2)}`],
      ['Vehicles', `${t.driving} moving · ${t.parked} parked · ${t.dwelling} stopped`],
      ['Demand', `${t.target} target · ${(t.avgSpeed * 3.6).toFixed(0)} km/h avg · ${t.waiting} queued`],
      ['On the road', moving],
      ['Trips', `${t.tripsCompleted.toLocaleString()} done · ${(t.avgTripSeconds).toFixed(0)} s avg`],
      ['Signals', `${t.signals} · ${t.reservations} reservations · ${t.rescues} rescues`],
      ['Buildings', `${this.city.buildings.length}`],
      ['Residents', s.population.toLocaleString()],
      ['Jobs', s.jobs.toLocaleString()],
      ['Trees', s.trees.toLocaleString()],
      ['Generated in', `${this.genMs.toFixed(0)} ms`],
      ['Mix', cats.slice(0, 6).join(' · ')],
    ];
  }

  // ------------------------------------------------------------------ city

  private buildCity(): void {
    const t0 = performance.now();
    const city = generateCity(this.config.city);
    const view = new CityView(city, this.materials);
    this.view?.dispose();
    this.view = view;
    this.city = city;
    const traffic = new TrafficSystem(city, { density: this.trafficDensity, incidents: this.incidents });
    this.sim.reseedEnvironment(city.seed);
    traffic.warmUp(25, this.sim.time.hour, this.sim.dayKind !== 'weekday');
    const events = new EventSystem(city);
    events.traffic = traffic;
    traffic.onDispatch = (v, b, k) => events.addIncident(v.id, b, k, this.sim.absHour);
    this.cityEvents = events;
    this.sim.cityEvents = events;
    this.eventView?.dispose();
    this.eventView = new EventView(events);
    this.eventView.setShadowCasting(this.toggles.shadows);
    this.scene.add(this.eventView.group);
    this.trafficView?.dispose();
    this.traffic = traffic;
    this.sim.traffic = traffic;
    this.trafficView = new TrafficView(traffic, this.materials, this.config.render.quality, this.sim.stepDt);
    const roads = city.roads;
    this.materials.setRoadGrid(roads.originX, roads.originZ, roads.pitch, roads.roadWidth / 2);
    this.materials.setPuddleSeed(city.seed);
    this.weatherView?.dispose();
    this.weatherView = new WeatherView(city, traffic);
    this.weatherView.configure(this.preset.rainDrops, this.preset.wetReflection.glintFallbackScale);
    this.scene.add(this.weatherView.group);
    this.trafficView.setShadowCasting(this.toggles.shadows);
    this.scene.add(this.trafficView.group);
    this.buildPedestrians();
    this.scene.add(view.group);
    const maxH = Math.max(30, ...city.buildings.map((b) => b.height));
    this.lighting.setCityBounds(city.baseBounds, maxH + 5);
    this.lighting.setStreetLamps(city.props.filter((p) => p.kind === 'lamp'), city.curbHeight);
    const bb = city.baseBounds;
    this.atmosphere.setPlinth(bb.x0 - 1.6, bb.z0 - 1.6, bb.x1 + 1.6, bb.z1 + 1.6);
    this.cameraCtl.setBounds(city.bounds);
    this.zoning.build(city);
    view.setShadowCasting(this.toggles.shadows, this.toggles.shadows && this.preset.treeShadows);
    this.select(null);
    this.genMs = performance.now() - t0;
    console.info(`[city] seed "${city.seed}": ${city.buildings.length} buildings, ${city.trees.length} trees, ${view.stats.staticVertices.toLocaleString()} static vertices, ${view.stats.staticMeshes} batches, ${view.stats.instancedMeshes} instanced meshes, ${traffic.vehicles.length} vehicles, ${traffic.signalList.length} signals — ${this.genMs.toFixed(0)} ms`);
  }

  private buildPedestrians(): void {
    // Phase 8B + 8C: single PedNetwork -> BuildingProfiles, ParkVenueProfiles, BuildingRegistry,
    // DestinationIndex, CitizenRegistry (1:1), PedestrianSystem, CityLifeSystem
    const net = new PedNetwork(this.city, this.traffic.net);
    const profiles = deriveBuildingProfiles(this.city);
    const venues = deriveParkVenueProfiles(this.city, net, this.traffic.net);
    const registry = new BuildingRegistry(this.city, profiles, venues);
    const destinations = new DestinationIndex(this.city, registry, venues, net, this.traffic.net);
    const citizens = new CitizenRegistry(this.city, registry, destinations, net, this.population, this.sim.absHour);
    const peds = new PedestrianSystem(this.city, this.traffic, {
      population: this.population,
      net,
      citizens: citizens.toPedestrianInitSpecs(),
    });
    this.traffic.crosswalks = peds;
    this.traffic.life = peds;
    peds.events = this.cityEvents;
    this.cityEvents.standable = (x, z, r) => peds.net.standableDry(x, z, r);
    // events already under way when the city opens are set up straight away
    this.sim.planEvents();
    this.cityEvents.step(this.sim.absHour, this.sim.environment.state);
    const cityLife = new CityLifeSystem(this.city, registry, destinations, citizens);
    cityLife.attachPedestrians(peds, this.sim.clock);
    this.sim.setCityLifeFoundation(registry, destinations, venues, cityLife);
    // Warm up citizen routines & movement so the city opens alive
    const warmTicks = 20 * 30;
    const env = this.sim.environment.state;
    const weekend = this.sim.dayKind !== 'weekday';
    for (let i = 0; i < warmTicks; i++) {
      cityLife.step(this.sim.clock, env);
      peds.step(this.sim.stepDt, this.sim.time.hour, weekend, env.rain, this.sim.clock);
    }
    for (const p of peds.peds) {
      p.px = p.x;
      p.pz = p.z;
      p.py = p.y;
      p.phx = p.hx;
      p.phz = p.hz;
      p.pphase = p.phase;
    }
    this.pedView?.dispose();
    this.pedestrians = peds;
    this.sim.pedestrians = peds;
    this.pedView = new PedestrianView(peds, this.materials);
    this.pedView.setShadowCasting(this.toggles.shadows);
    this.scene.add(this.pedView.group);
  }

  // ------------------------------------------------------------------ picking

  private userHaze = this.atmosphere.haze;
  private readonly raycaster = new THREE.Raycaster();
  private readonly box = new THREE.Box3();
  private readonly hit = new THREE.Vector3();
  private readonly drawSizeScratch = new THREE.Vector2();
  private savedWeatherVisible = true;
  private savedPedVisible = true;
  private savedEventVisible = true;
  private savedZoningVisible = false;
  private savedHighlightVisible = false;
  private readonly reflHooks: PlanarReflectionHooks = {
    beginReflection: (includeTrees, includeDetails) => {
      this.view?.setReflectionPass(true, includeTrees, includeDetails);
      this.trafficView?.setReflectionPass(true, includeDetails);
      if (this.weatherView) {
        this.savedWeatherVisible = this.weatherView.group.visible;
        this.weatherView.group.visible = false;
      }
      if (this.pedView) {
        this.savedPedVisible = this.pedView.group.visible;
        if (!includeDetails) this.pedView.group.visible = false;
      }
      if (this.eventView) {
        this.savedEventVisible = this.eventView.group.visible;
        if (!includeDetails) this.eventView.group.visible = false;
      }
      this.savedZoningVisible = this.zoning.object.visible;
      this.zoning.object.visible = false;
      this.savedHighlightVisible = this.highlight.object.visible;
      this.highlight.object.visible = false;
    },
    endReflection: () => {
      this.view?.setReflectionPass(false, true, true);
      this.trafficView?.setReflectionPass(false, true);
      if (this.weatherView) this.weatherView.group.visible = this.savedWeatherVisible;
      if (this.pedView) this.pedView.group.visible = this.savedPedVisible;
      if (this.eventView) this.eventView.group.visible = this.savedEventVisible;
      this.zoning.object.visible = this.savedZoningVisible;
      this.highlight.object.visible = this.savedHighlightVisible;
    },
    beginSkyReflection: (mirrorPos) => this.atmosphere.beginReflection(mirrorPos),
    endSkyReflection: () => this.atmosphere.endReflection(),
    bindReflection: (tex, mat, tx, ty, str, taps) => this.materials.setPlanarReflection(tex, mat, tx, ty, str, taps),
  };
  private readonly reflReq: PlanarReflectionRenderParams = {
    renderer: null as unknown as THREE.WebGLRenderer,
    scene: this.scene,
    camera: new THREE.PerspectiveCamera(),
    drawingWidth: 1,
    drawingHeight: 1,
    wetness: 0,
    puddles: 0,
    rain: 0,
    dt: 0,
    hooks: this.reflHooks,
  };
  private readonly dynLightReq: DynamicLightUpdate = {
    camera: new THREE.PerspectiveCamera(),
    target: new THREE.Vector3(),
    traffic: null,
    alpha: 0,
    simTimeSec: 0,
    night: 0,
    lights: 0,
    visibility: 1,
    fogDensity: 0,
    rain: 0,
  };

  /** Nearest building under a screen point (ray against building bounds from the data model). */
  buildingAt(ndcX: number, ndcY: number): Building | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraCtl.camera);
    const ray = this.raycaster.ray;
    let best: Building | null = null;
    let bestD = Infinity;
    for (const b of this.city.buildings) {
      const f = b.footprint;
      this.box.min.set(f.x0, LOT_Y, f.z0);
      this.box.max.set(f.x1, LOT_Y + b.height, f.z1);
      if (!ray.intersectBox(this.box, this.hit)) continue;
      // refine against the parts so open plazas around towers don't steal clicks
      let partHit = Infinity;
      for (const p of b.parts) {
        if (p.sy < 0.5) continue;
        const c = Math.abs(Math.cos(p.ry));
        const s = Math.abs(Math.sin(p.ry));
        const hx = (c * p.sx + s * p.sz) / 2;
        const hz = (s * p.sx + c * p.sz) / 2;
        this.box.min.set(p.cx - hx, p.y, p.cz - hz);
        this.box.max.set(p.cx + hx, p.y + p.sy, p.cz + hz);
        if (ray.intersectBox(this.box, this.hit)) partHit = Math.min(partHit, this.hit.distanceTo(ray.origin));
      }
      if (partHit < bestD) {
        bestD = partHit;
        best = b;
      }
    }
    return best;
  }

  private pick(ndcX: number, ndcY: number): void {
    this.select(this.buildingAt(ndcX, ndcY));
  }

  select(b: Building | null): void {
    this.selected = b;
    this.highlight.show(b, LOT_Y);
    const insp = b ? (this.sim.buildingRegistry?.inspectBuilding(b.id, this.sim.clock) ?? null) : null;
    this.inspector.show(b, this.city, insp);
  }

  private flyTo(b: Building): void {
    const f = b.footprint;
    this.cameraCtl.focusOn((f.x0 + f.x1) / 2, Math.min(b.height * 0.4, 60), (f.z0 + f.z1) / 2, Math.max(70, b.height * 2.6));
  }

  // ------------------------------------------------------------------ quality & resize

  private applyQuality(): void {
    const p = this.preset;
    this.renderer.setMaxPixelRatio(p.maxPixelRatio);
    this.adaptive.min = p.minRenderScale;
    this.lighting.setQuality(p, this.toggles.shadows);
    this.planarReflection.setBudget(p.wetReflection);
    this.materials.setWetSurfaceQuality(p.wetReflection.puddleQuality, p.wetReflection.rippleQuality);
    this.atmosphere.setQuality(p.atmosphereQuality, p.envRefreshHours);
    this.renderer.webgl.shadowMap.enabled = this.toggles.shadows;
    this.view?.setShadowCasting(this.toggles.shadows, this.toggles.shadows && p.treeShadows);
    this.trafficView?.setQuality(this.config.render.quality);
    this.trafficView?.setShadowCasting(this.toggles.shadows);
    this.weatherView?.configure(p.rainDrops, p.wetReflection.glintFallbackScale);
    this.pedView?.setShadowCasting(this.toggles.shadows);
    this.eventView?.setShadowCasting(this.toggles.shadows);
    const o = this.optics;
    this.post.configure({
      enabled: p.postProcessing || this.toggles.bloom || this.toggles.tiltShift || this.toggles.ambientOcclusion || this.opticsNeedsPost(),
      msaa: p.msaaSamples,
      bloom: this.toggles.bloom,
      tiltShift: this.toggles.tiltShift && o.tiltShiftEnabled,
      dof: o.dofEnabled,
      ao: this.toggles.ambientOcclusion,
      opticsBudget: p.cameraOptics,
    });
    this.syncPostSize();
    this.frameStats.clear();
  }

  private syncPostSize(): void {
    const d = this.renderer.drawingSize;
    this.post.setSize(d.x, d.y);
  }

  private onResize(): void {
    const r = this.container.getBoundingClientRect();
    this.renderer.resize(r.width, r.height);
    this.cameraCtl.setAspect(this.renderer.aspect);
    this.syncPostSize();
  }

  private onContextLost(): void {
    this.overlayMsg.textContent = 'The graphics context was lost. Waiting for the browser to restore it…';
    this.overlayMsg.classList.remove('hidden');
    console.warn('[renderer] WebGL context lost');
  }

  private onContextRestored(): void {
    console.info('[renderer] WebGL context restored');
    this.atmosphere.resetGpu();
    this.planarReflection.resetGpu();
    this.post.rebuild();
    this.syncPostSize();
    this.overlayMsg.classList.add('hidden');
  }

  // ------------------------------------------------------------------ UiActions

  regenerate(seed: string, size: number, parkRatio: number, heightScale: number): void {
    const sizeChanged = size !== this.config.city.blocksX;
    Object.assign(this.config.city, { seed, blocksX: size, blocksZ: size, parkRatio, heightScale });
    this.buildCity();
    this.controls.syncCity(seed, size, parkRatio, heightScale);
    if (sizeChanged) this.cameraCtl.preset('isometric');
  }

  setHour(hour: number): void {
    this.sim.setHour(hour);
    this.clock.reset();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  setQuality(q: QualityName): GraphicsToggles {
    this.config.render.quality = q;
    this.preset = QUALITY_PRESETS[q];
    this.toggles = togglesFor(this.preset);
    this.optics.tiltShiftEnabled = this.toggles.tiltShift;
    this.applyQuality();
    this.controls.syncGraphics(q, this.toggles);
    this.controls.syncOptics(this.optics);
    return this.toggles;
  }

  setToggle(name: keyof GraphicsToggles, on: boolean): void {
    this.toggles = { ...this.toggles, [name]: on };
    if (name === 'tiltShift') this.optics.tiltShiftEnabled = on;
    this.applyQuality();
    this.controls.syncGraphics(this.config.render.quality, this.toggles);
    if (name === 'tiltShift') this.controls.syncOptics(this.optics);
  }

  private opticsNeedsPost(): boolean {
    const o = this.optics;
    return (
      o.dofEnabled ||
      o.tiltShiftEnabled ||
      o.gradePreset !== 'neutral' ||
      Math.abs(o.contrast - 1) > 1e-3 ||
      Math.abs(o.saturation - 1) > 1e-3 ||
      Math.abs(o.temperature) > 1e-3 ||
      Math.abs(o.tint) > 1e-3 ||
      o.chromaticAberration
    );
  }

  setOptics(patch: Partial<CameraOpticsState>): CameraOpticsState {
    const prevDof = this.optics.dofEnabled;
    const prevTilt = this.optics.tiltShiftEnabled;
    const prevNeedsPost = this.opticsNeedsPost();
    Object.assign(this.optics, patch);
    sanitizeOpticsState(this.optics);
    this.toggles = { ...this.toggles, tiltShift: this.optics.tiltShiftEnabled };
    this.config.render.tiltShift = this.optics.tiltBlur;
    this.post.tiltAmount = this.optics.tiltBlur;
    this.post.tiltFocus = this.optics.tiltPosition;
    // Only reconfigure composer when pass topology or Low-tier post activation actually changes
    const structural =
      prevDof !== this.optics.dofEnabled ||
      prevTilt !== this.optics.tiltShiftEnabled ||
      (!this.preset.postProcessing && prevNeedsPost !== this.opticsNeedsPost());
    if (structural) {
      this.applyQuality();
    }
    this.controls.syncGraphics(this.config.render.quality, this.toggles);
    this.controls.syncOptics(this.optics);
    return this.optics;
  }

  setTiltShift(v: number): void {
    this.setOptics({ tiltBlur: v });
  }

  setHaze(v: number): void {
    this.userHaze = v;
  }

  setAdaptive(on: boolean): void {
    this.adaptive.enabled = on;
    this.config.render.adaptiveResolution = on;
    if (!on) {
      this.adaptive.scale = 1;
      this.renderer.setRenderScale(1);
      this.syncPostSize();
    }
  }

  cameraPreset(name: PresetName): void {
    if (name === 'street') {
      // Look along a real street so the camera never ends up inside a building.
      const roads = this.city.roads;
      const seg = roads.segments[Math.floor(Math.random() * roads.segments.length)];
      if (seg) {
        const a = roads.nodes[seg.a]!;
        const b = roads.nodes[seg.b]!;
        const along = seg.axis === 'x';
        const flip = Math.random() < 0.5 ? 0 : Math.PI;
        this.cameraCtl.transitionTo({
          tx: (a.x + b.x) / 2,
          ty: 2,
          tz: (a.z + b.z) / 2,
          distance: 34,
          yaw: (along ? Math.PI / 2 : 0) + flip,
          pitch: 0.17,
        });
        return;
      }
    }
    this.cameraCtl.preset(name);
  }

  rotateView(dir: 1 | -1): void {
    this.cameraCtl.rotateQuarter(dir);
  }

  setAutoRotate(on: boolean): void {
    this.cameraCtl.autoRotate = on;
  }

  setZoningOverlay(on: boolean): void {
    this.zoning.setVisible(on);
  }

  setBackdrop(b: Backdrop): void {
    this.atmosphere.backdrop = b;
    // the shadow map only needs to reach past the plinth when there is a tabletop to fall on
    this.lighting.margin = b === 'studio' ? 40 : 0;
  }

  setTrafficDensity(v: number): void {
    this.trafficDensity = v;
    this.traffic.density = v;
  }

  setIncidents(on: boolean): void {
    this.incidents = on;
    this.traffic.incidents = on;
  }

  setPopulation(v: number): void {
    this.population = v;
    this.buildPedestrians();
  }

  /** Change the weather; `immediate` skips the transition (screenshots, tests). */
  setWeather(w: WeatherMode, immediate = false): void {
    this.sim.setWeatherMode(w);
    if (immediate) this.sim.environment.settle(this.sim.absHour);
    this.controls.syncWeather(w);
  }

  /** Real minutes per game day at 1× speed. */
  setDayLength(minutes: number): void {
    this.sim.time.timeScale = 1440 / Math.max(1, minutes);
  }

  /** Start an event now; returns a description, or null if there is nowhere for it. */
  startEvent(kind: 'market' | 'concert' | 'festival' | 'roadworks'): string | null {
    const ev = this.cityEvents.startNow(kind, this.sim.absHour);
    if (!ev) return null;
    this.cityEvents.step(this.sim.absHour, this.sim.environment.state);
    if (ev.phase === 'cancelled') return null;
    return `${ev.name} at ${ev.place}`;
  }

  /** Declare today a holiday (weekend timetable, festival) or take it back. */
  setHolidayToday(on: boolean): void {
    const t = this.sim.time;
    this.sim.calendar.declare(t.day, on);
    // no longer a holiday: today's festival packs up
    if (!on) this.cityEvents.callOffHoliday(t.day, this.sim.absHour);
    if (on && !this.cityEvents.events.some((e) => e.kind === 'festival' && Math.floor(e.startAt / 24) === t.day && (e.phase === 'scheduled' || e.phase === 'setup' || e.phase === 'active'))) {
      const ev = this.cityEvents.startNow('festival', this.sim.absHour);
      if (ev) {
        ev.name = 'Holiday festival';
        ev.holiday = true;
      }
    }
  }

  /** Event system for the current city (debugging and tests). */
  get events(): EventSystem {
    return this.cityEvents;
  }

  dispatchEmergency(kind?: 'police' | 'ambulance' | 'fire'): string | null {
    const msg = this.traffic.dispatch(kind);
    this.controls.setTrafficLog(this.traffic.log);
    return msg;
  }

  /** Current speed, for debugging/tests. */
  get simSpeed(): number {
    return this.speed;
  }

  /** Current planar reflection resource stats (for benchmarks and inspection). */
  reflectionStats(): Readonly<PlanarReflectionStats> {
    return this.planarReflection.stats;
  }

  /** Current camera optics & post-processing stats (for benchmarks and inspection). */
  opticsStats(): PostOpticsStats & { smoothedFocus: number; exposure: number; gradePreset: string } {
    return {
      ...this.post.stats,
      smoothedFocus: +this.smoothedFocus.toFixed(2),
      exposure: +this.renderer.webgl.toneMappingExposure.toFixed(3),
      gradePreset: this.optics.gradePreset,
    };
  }

  get selection(): Building | null {
    return this.selected;
  }

  /** Cleanly dispose simulation foundation and views (prevents stale references on teardown). */
  dispose(): void {
    this.stop();
    this.select(null);
    if (this.pedestrians) this.pedestrians.buildingObserver = null;
    this.sim.clearCityLifeFoundation();
    this.view?.dispose();
    this.trafficView?.dispose();
    this.pedView?.dispose();
    this.eventView?.dispose();
    this.weatherView?.dispose();
    this.view = null;
    this.trafficView = null;
    this.pedView = null;
    this.eventView = null;
    this.weatherView = null;
  }
}
