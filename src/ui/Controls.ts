/** Left-hand control panel. Talks to the application only through `UiActions`. */
import type { QualityName } from '../core/Config';
import { CITY_LIMITS } from '../core/Config';
import type { PresetName } from '../camera/CameraPresets';
import { PRESET_LABELS } from '../camera/CameraPresets';
import { QUALITY_PRESETS } from '../renderer/QualitySettings';
import type { GraphicsToggles } from '../renderer/QualitySettings';
import { buttonRow, checkbox, h, section, slider } from './dom';
import type { Backdrop } from '../environment/Atmosphere';
import type { WeatherMode } from '../simulation/Weather';
import { WEATHER_KINDS, WEATHER_LABEL } from '../simulation/Weather';

export interface UiState {
  seed: string;
  size: number;
  parkRatio: number;
  heightScale: number;
  hour: number;
  speed: number;
  quality: QualityName;
  toggles: GraphicsToggles;
  tiltShift: number;
  haze: number;
  adaptive: boolean;
  autoRotate: boolean;
  zoning: boolean;
  trafficDensity: number;
  incidents: boolean;
  population: number;
  weather: WeatherMode;
  /** Real minutes per game day at 1×. */
  dayLength: number;
  backdrop: Backdrop;
  holiday: boolean;
}

export interface UiActions {
  regenerate(seed: string, size: number, parkRatio: number, heightScale: number): void;
  setHour(hour: number): void;
  setSpeed(speed: number): void;
  setQuality(q: QualityName): GraphicsToggles;
  setToggle(name: keyof GraphicsToggles, on: boolean): void;
  setTiltShift(v: number): void;
  setHaze(v: number): void;
  setAdaptive(on: boolean): void;
  cameraPreset(name: PresetName): void;
  rotateView(dir: 1 | -1): void;
  setAutoRotate(on: boolean): void;
  setZoningOverlay(on: boolean): void;
  setBackdrop(b: Backdrop): void;
  setTrafficDensity(v: number): void;
  setIncidents(on: boolean): void;
  setPopulation(v: number): void;
  setWeather(w: WeatherMode): void;
  setDayLength(minutes: number): void;
  dispatchEmergency(kind?: 'police' | 'ambulance' | 'fire'): string | null;
  startEvent(kind: 'market' | 'concert' | 'festival' | 'roadworks'): string | null;
  setHolidayToday(on: boolean): void;
}

/** One line of the events list. */
export interface EventLine {
  name: string;
  when: string;
  phase: string;
  detail: string;
}

const SPEEDS = [0, 1, 2, 4, 8] as const;
const fmtHour = (v: number) => {
  const m = Math.floor(v * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export class Controls {
  readonly root: HTMLElement;
  private readonly stats: HTMLElement;
  private readonly eventList: HTMLElement;
  private readonly dayLabel: HTMLElement;
  private readonly holidayInput: HTMLInputElement;
  private lastEvents = '';
  private weatherSelect: HTMLSelectElement | null = null;
  private readonly hourSlider: ReturnType<typeof slider>;
  private readonly speedButtons: HTMLButtonElement[];
  private readonly toggleInputs = new Map<keyof GraphicsToggles, HTMLInputElement>();
  private readonly seedInput: HTMLInputElement;
  private readonly autoRotateInput: HTMLInputElement;
  private hourDragging = false;
  private readonly city = { size: 8, parks: 0.1, height: 1 };
  private readonly citySliders: { size: ReturnType<typeof slider>; parks: ReturnType<typeof slider>; height: ReturnType<typeof slider> };
  private readonly qualitySelect: HTMLSelectElement;
  private readonly trafficLog: HTMLElement;
  private lastLog = '';

  constructor(parent: HTMLElement, state: UiState, a: UiActions) {
    this.seedInput = h('input', { type: 'text', value: state.seed, spellcheck: 'false', 'aria-label': 'City seed', maxlength: 32 });
    const c = this.city;
    Object.assign(c, { size: state.size, parks: state.parkRatio, height: state.heightScale });
    const regen = () => a.regenerate(this.seedInput.value.trim() || 'miniature', c.size, c.parks, c.height);
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') regen();
    });
    const randomSeed = () => {
      const words = ['amber', 'birch', 'cobalt', 'dune', 'ember', 'fjord', 'glade', 'harbor', 'iris', 'jade', 'kestrel', 'lumen', 'moss', 'nova', 'opal', 'pine', 'quill', 'river', 'sable', 'tide'];
      const pick = () => words[Math.floor(Math.random() * words.length)] as string;
      this.seedInput.value = `${pick()}-${pick()}-${Math.floor(Math.random() * 900 + 100)}`;
      regen();
    };

    this.hourSlider = slider({
      label: 'Time of day',
      min: 0,
      max: 23.99,
      step: 0.01,
      value: state.hour,
      format: fmtHour,
      onInput: (v) => {
        this.hourDragging = true;
        a.setHour(v);
      },
      onChange: () => (this.hourDragging = false),
    });
    const speeds = buttonRow(
      SPEEDS.map((s) => ({ label: s === 0 ? '❚❚' : `${s}×`, title: s === 0 ? 'Pause (Space)' : `Simulation speed ${s}×`, onClick: () => this.selectSpeed(s, a) })),
      'btns seg',
    );
    this.speedButtons = speeds.buttons;
    const timePresets = buttonRow([
      { label: 'Morning', onClick: () => this.jumpHour(7.25, a) },
      { label: 'Noon', onClick: () => this.jumpHour(12.5, a) },
      { label: 'Sunset', onClick: () => this.jumpHour(18.55, a) },
      { label: 'Night', onClick: () => this.jumpHour(22.5, a) },
    ]);

    const cityRow = h(
      'div',
      { class: 'seedrow' },
      this.seedInput,
      h('button', { type: 'button', title: 'Random seed', onclick: randomSeed, class: 'icon' }, '🎲'),
      h('button', { type: 'button', title: 'Generate this seed', onclick: regen, class: 'primary' }, 'Build'),
    );
    const sizeS = slider({ label: 'Blocks per side', min: CITY_LIMITS.minBlocks, max: CITY_LIMITS.maxBlocks, step: 1, value: c.size, onInput: (v) => (c.size = v), onChange: regen });
    const parkS = slider({ label: 'Parks', min: 0, max: 0.3, step: 0.01, value: c.parks, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => (c.parks = v), onChange: regen });
    const hS = slider({ label: 'Skyline height', min: 0.5, max: 1.8, step: 0.05, value: c.height, format: (v) => `${v.toFixed(2)}×`, onInput: (v) => (c.height = v), onChange: regen });
    this.citySliders = { size: sizeS, parks: parkS, height: hS };

    const presets = buttonRow((Object.keys(PRESET_LABELS) as PresetName[]).map((p) => ({ label: PRESET_LABELS[p], onClick: () => a.cameraPreset(p) })));
    const rot = buttonRow([
      { label: '⟲ Rotate', title: 'Rotate view (Q)', onClick: () => a.rotateView(1) },
      { label: 'Rotate ⟳', title: 'Rotate view (E)', onClick: () => a.rotateView(-1) },
    ]);
    const auto = checkbox('Slow auto-orbit', state.autoRotate, (v) => a.setAutoRotate(v));
    this.autoRotateInput = auto.input;
    const zoning = checkbox('Zoning overlay', state.zoning, (v) => a.setZoningOverlay(v));

    const quality = h('select', { 'aria-label': 'Graphics quality' });
    this.qualitySelect = quality;
    for (const q of Object.values(QUALITY_PRESETS)) quality.append(h('option', { value: q.name, selected: q.name === state.quality }, q.label));
    quality.addEventListener('change', () => {
      const t = a.setQuality(quality.value as QualityName);
      for (const [k, input] of this.toggleInputs) input.checked = t[k];
    });
    const tog = (k: keyof GraphicsToggles, label: string) => {
      const c = checkbox(label, state.toggles[k], (v) => a.setToggle(k, v));
      this.toggleInputs.set(k, c.input);
      return c.root;
    };
    const backdrop = h('select', { 'aria-label': 'Backdrop' });
    for (const [v, label] of [['studio', 'Studio table'], ['sky', 'Open sky']] as const) backdrop.append(h('option', { value: v, selected: v === state.backdrop }, label));
    backdrop.addEventListener('change', () => a.setBackdrop(backdrop.value as Backdrop));
    const tilt = slider({ label: 'Miniature blur', min: 0, max: 1, step: 0.01, value: state.tiltShift, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => a.setTiltShift(v) });
    const haze = slider({ label: 'Haze', min: 0, max: 1, step: 0.01, value: state.haze, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => a.setHaze(v) });
    const adaptive = checkbox('Adaptive resolution', state.adaptive, (v) => a.setAdaptive(v));

    const density = slider({ label: 'Traffic density', min: 0, max: 2, step: 0.05, value: state.trafficDensity, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => a.setTrafficDensity(v) });
    const incidents = checkbox('Random incidents', state.incidents, (v) => a.setIncidents(v));
    const dispatch = buttonRow([
      { label: '🚑 Ambulance', title: 'Dispatch an ambulance', onClick: () => this.noteDispatch(a.dispatchEmergency('ambulance')) },
      { label: '🚓 Police', title: 'Dispatch a police car', onClick: () => this.noteDispatch(a.dispatchEmergency('police')) },
      { label: '🚒 Fire', title: 'Dispatch a fire engine', onClick: () => this.noteDispatch(a.dispatchEmergency('fire')) },
    ]);
    const population = slider({ label: 'Population', min: 0, max: 3, step: 0.1, value: state.population, format: (v) => `${Math.round(v * 100)}%`, onInput: () => {}, onChange: (v) => a.setPopulation(v) });
    const weather = h('select', { 'aria-label': 'Weather' });
    weather.append(h('option', { value: 'auto', selected: state.weather === 'auto' }, 'Automatic'));
    for (const v of WEATHER_KINDS) weather.append(h('option', { value: v, selected: v === state.weather }, WEATHER_LABEL[v]));
    weather.addEventListener('change', () => a.setWeather(weather.value as WeatherMode));
    this.weatherSelect = weather;
    const dayLen = h('select', { 'aria-label': 'Day length' });
    for (const m of [6, 12, 24, 48, 96]) dayLen.append(h('option', { value: String(m), selected: m === state.dayLength }, `${m} min`));
    dayLen.addEventListener('change', () => a.setDayLength(Number(dayLen.value)));
    this.trafficLog = h('div', { class: 'log' });
    const start = buttonRow([
      { label: '🛍 Market', title: 'Start a pop-up market now', onClick: () => this.noteEvent(a.startEvent('market')) },
      { label: '🎵 Concert', title: 'Start an open-air concert now', onClick: () => this.noteEvent(a.startEvent('concert')) },
      { label: '🎪 Festival', title: 'Start a street festival now', onClick: () => this.noteEvent(a.startEvent('festival')) },
      { label: '🚧 Works', title: 'Close a stretch of curb for roadworks now', onClick: () => this.noteEvent(a.startEvent('roadworks')) },
    ]);
    const holiday = checkbox('Today is a holiday', state.holiday, (v) => a.setHolidayToday(v));
    this.holidayInput = holiday.input;
    this.dayLabel = h('div', { class: 'log' });
    this.eventList = h('div', { class: 'events' });
    this.stats = h('div', { class: 'stats' });
    const body = h(
      'div',
      { class: 'panel-body' },
      section('Time', this.hourSlider.root, speeds.root, timePresets.root),
      section('City', cityRow, sizeS.root, parkS.root, hS.root),
      section('Traffic', density.root, incidents.root, dispatch.root, this.trafficLog),
      section(
        'Environment',
        h('div', { class: 'row' }, h('label', { text: 'Weather' }), weather),
        h('div', { class: 'row' }, h('label', { text: 'Day length (1×)' }), dayLen),
      ),
      section('Pedestrians', population.root),
      section('City life', this.dayLabel, holiday.root, start.root, this.eventList),
      section('View', presets.root, rot.root, h('div', { class: 'grid2' }, auto.root, zoning.root)),
      section(
        'Graphics',
        h('div', { class: 'row' }, h('label', { text: 'Quality' }), quality),
        h('div', { class: 'row' }, h('label', { text: 'Backdrop' }), backdrop),
        h('div', { class: 'grid2' }, tog('shadows', 'Shadows'), tog('bloom', 'Glow (bloom)'), tog('tiltShift', 'Tilt-shift'), tog('ambientOcclusion', 'Ambient occl.')),
        tilt.root,
        haze.root,
        adaptive.root,
      ),
      section('Statistics', this.stats),
      h('p', { class: 'help', text: 'Drag to orbit · right/shift-drag to pan · wheel or pinch to zoom · WASD move · Q/E rotate · click a building to inspect · Space pause · H hide panel' }),
    );
    const toggle = h('button', { type: 'button', class: 'icon', title: 'Hide panel (H)', 'aria-label': 'Toggle panel' }, '−');
    this.root = h('aside', { class: 'panel', id: 'controls' }, h('header', {}, h('b', { text: 'Miniature City 2.0' }), toggle), body);
    toggle.addEventListener('click', () => this.toggleCollapsed());
    parent.appendChild(this.root);
    this.selectSpeed(state.speed, a, false);

    window.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement) return;
      if (e.code === 'KeyH') this.toggleCollapsed();
      else if (e.code === 'Space') {
        e.preventDefault();
        const cur = this.speedButtons.findIndex((b) => b.classList.contains('on'));
        this.selectSpeed(cur === 0 ? 1 : 0, a);
      } else if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') {
        this.selectSpeed(SPEEDS[Number(e.code.slice(5))] ?? 1, a);
      }
    });
  }

  private toggleCollapsed(): void {
    this.root.classList.toggle('collapsed');
  }

  private selectSpeed(s: number, a: UiActions, notify = true): void {
    this.speedButtons.forEach((b, i) => b.classList.toggle('on', SPEEDS[i] === s));
    if (notify) a.setSpeed(s);
  }

  private jumpHour(hour: number, a: UiActions): void {
    a.setHour(hour);
    this.hourSlider.set(hour);
  }

  /** Reflect city parameters changed elsewhere (URL, debug API). */
  syncCity(seed: string, size: number, parks: number, height: number): void {
    this.seedInput.value = seed;
    Object.assign(this.city, { size, parks, height });
    this.citySliders.size.set(size);
    this.citySliders.parks.set(parks);
    this.citySliders.height.set(height);
  }

  /** Reflect graphics settings changed elsewhere. */
  syncGraphics(quality: QualityName, toggles: GraphicsToggles): void {
    this.qualitySelect.value = quality;
    for (const [k, input] of this.toggleInputs) input.checked = toggles[k];
  }

  setAutoRotate(on: boolean): void {
    this.autoRotateInput.checked = on;
  }

  /** Keep the time slider in sync with the running clock (unless the user is dragging it). */
  syncHour(hour: number): void {
    if (!this.hourDragging) this.hourSlider.set(hour);
  }

  private noteDispatch(msg: string | null): void {
    if (!msg) {
      this.trafficLog.replaceChildren(h('div', { text: 'No vehicle of that kind is free right now.' }));
      this.lastLog = '';
    }
  }

  private noteEvent(msg: string | null): void {
    if (!msg) this.dayLabel.textContent = 'There is nowhere free for that right now.';
  }

  /** Today's timetable, holiday flag and the event list. */
  setCityLife(day: string, holiday: boolean, events: readonly EventLine[]): void {
    const key = day + holiday + events.map((e) => e.name + e.when + e.phase + e.detail).join('|');
    if (key === this.lastEvents) return;
    this.lastEvents = key;
    this.dayLabel.textContent = day;
    this.holidayInput.checked = holiday;
    this.eventList.replaceChildren(
      ...(events.length
        ? events.map((e) => h('div', { class: `ev ev-${e.phase}` }, h('span', { class: 'ev-when', text: e.when }), h('span', { class: 'ev-name', text: e.name }), h('span', { class: 'ev-phase', text: e.phase }), e.detail ? h('span', { class: 'ev-detail', text: e.detail }) : null))
        : [h('div', { class: 'ev', text: 'Nothing planned.' })]),
    );
  }

  setTrafficLog(lines: readonly string[]): void {
    const key = lines.join('|');
    if (key === this.lastLog) return;
    this.lastLog = key;
    this.trafficLog.replaceChildren(...lines.slice(0, 3).map((l) => h('div', { text: l })));
  }

  setStats(rows: [string, string][]): void {
    this.stats.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'stat' }, h('span', { text: k }), h('b', { text: v }))));
  }

  syncWeather(mode: WeatherMode): void {
    if (this.weatherSelect) this.weatherSelect.value = mode;
  }
}
