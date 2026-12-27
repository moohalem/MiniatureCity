/** Smooth before sharp (PHASE_6_PLAN.md §10, point 7): how many pixels are drawn for each point of the page. */
import type { Quality } from './quality.js';

const LEVELS = [2, 1.75, 1.5, 1.25] as const;
/** So many pictures are looked at together. At most 5% of them may come later than after 20 ms, as in §7.1. */
const [PICTURES, LATE, ALLOWED] = [60, 20, 3];
/** After a longer pause, the page was not drawing. */
const PAUSE = 250;
/** After so many good rounds, which is about 10 seconds, it tries to be sharper. Each time that this fails, it waits twice as long. */
const [TRY, LONGEST] = [10, 160];

export class Sharpness {
  readonly #levels: readonly number[];
  #level = 0;
  #pictures = 0;
  #late = 0;
  #good = 0;
  #wait = TRY;
  /** Rounds since it last became sharper by itself. */
  #tried = Infinity;

  /** `screen` is how many pixels the screen has for each point. It stays between `most` and `least` if the screen has so many. */
  constructor(screen: number, [most, least]: Quality['sharpness'] = [LEVELS[0], LEVELS.at(-1)!]) {
    const first = Math.min(most, screen);
    this.#levels = [first, ...LEVELS.filter((l) => l < first && l >= least)];
  }

  get value(): number {
    return this.#levels[this.#level]!;
  }

  /** Hears how long after the last picture this one came, in ms. */
  picture(gap: number): void {
    if (gap > PAUSE) return;
    if (gap > LATE) this.#late++;
    if (++this.#pictures < PICTURES) return;
    const smooth = this.#late <= ALLOWED;
    this.#pictures = this.#late = 0;
    this.#tried++;
    this.#good = smooth ? this.#good + 1 : 0;
    if (!smooth && this.#level < this.#levels.length - 1) {
      this.#level++;
      if (this.#tried <= 3) this.#wait = Math.min(LONGEST, this.#wait * 2);
    } else if (this.#good >= this.#wait && this.#level > 0) {
      this.#level--;
      this.#good = this.#tried = 0;
    }
  }
}
