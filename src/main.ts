import { WEATHER_KINDS } from './simulation/Weather';
import type { WeatherMode } from './simulation/Weather';
import './ui/styles.css';
import { Application } from './core/Application';
import { cloneConfig } from './core/Config';
import type { QualityName } from './core/Config';
import { parseOpticsUrlParams } from './renderer/CameraOptics';

declare global {
  interface Window {
    /** Debug handle for inspecting the running app from the console. */
    miniatureCity?: Application;
  }
}

function showError(message: string): void {
  let el = document.getElementById('fatal');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fatal';
    document.body.appendChild(el);
  }
  el.textContent = message;
}

window.addEventListener('error', (e) => {
  console.error('[uncaught]', e.error ?? e.message);
  showError(`Something went wrong: ${e.message}`);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[unhandled rejection]', e.reason);
  showError(`Something went wrong: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`);
});

function boot(): void {
  const container = document.getElementById('app');
  if (!container) throw new Error('#app container missing');
  const config = cloneConfig();
  // URL parameters: ?seed=…&size=…&quality=low|medium|high|ultra&hour=…&weather=auto|clear|…|heavy-rain|fog
  const q = new URLSearchParams(location.search);
  const seed = q.get('seed');
  if (seed) config.city.seed = seed.slice(0, 32);
  const size = Number(q.get('size'));
  if (size >= 3 && size <= 14) config.city.blocksX = config.city.blocksZ = Math.round(size);
  const quality = q.get('quality');
  if (quality === 'low' || quality === 'medium' || quality === 'high' || quality === 'ultra') config.render.quality = quality as QualityName;
  else if (window.matchMedia('(pointer: coarse)').matches) config.render.quality = 'medium';
  const hour = Number(q.get('hour'));
  if (q.has('hour') && hour >= 0 && hour < 24) config.sim.startHour = hour;

  const app = new Application(container, config);
  window.miniatureCity = app;
  const weather = q.get('weather');
  if (weather === 'auto' || (WEATHER_KINDS as readonly string[]).includes(weather ?? '')) app.setWeather(weather as WeatherMode, true);
  const opticsPatch = parseOpticsUrlParams(q);
  if (Object.keys(opticsPatch).length > 0) app.setOptics(opticsPatch);
  app.start();
  document.getElementById('boot')?.remove();
}

try {
  boot();
} catch (e) {
  console.error(e);
  document.getElementById('boot')?.remove();
  showError(e instanceof Error ? e.message : String(e));
}
