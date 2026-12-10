import { SimTime } from '../simulation/SimTime';
import { h } from './dom';

/** Top-right clock card and frame-rate badge. */
export class HUD {
  private readonly time = h('span', { class: 'hud-time' });
  private readonly day = h('span', { class: 'hud-day' });
  private readonly speed = h('span', { class: 'hud-speed' });
  private readonly fps = h('span', { class: 'hud-fps' });
  readonly root: HTMLElement;
  private last = '';

  constructor(parent: HTMLElement) {
    this.root = h('div', { class: 'hud', 'aria-live': 'off' }, h('div', { class: 'hud-main' }, this.time, h('div', { class: 'hud-sub' }, this.day, this.speed)), this.fps);
    parent.appendChild(this.root);
  }

  update(t: SimTime, hour: number, speed: number, fps: number): void {
    const key = `${t.format(hour)}|${t.dayName}|${speed}`;
    if (key !== this.last) {
      this.last = key;
      this.time.textContent = t.format(hour);
      this.day.textContent = `${t.dayName} · ${SimTime.periodName(hour)}`;
      this.speed.textContent = speed === 0 ? 'Paused' : `${speed}×`;
      this.speed.classList.toggle('paused', speed === 0);
    }
    this.fps.textContent = `${Math.round(fps)} fps`;
  }
}
