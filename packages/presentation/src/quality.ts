/** The four levels of quality (PHASE_6_PLAN.md §5.5). Nothing else in the program asks which level is on: it asks what is in this table. */

export interface Quality {
  /** At most and at least so many pixels are drawn for each point of the page. The screen can show 2 on the Mac. */
  readonly sharpness: readonly [most: number, least: number];
  /** Pixels in each direction of the picture of the shadows. */
  readonly shadows: number;
  /** Trees and small things keep their details up to so many times the distances of High. */
  readonly far: number;
  /** The mirror in wet streets, as a part of the size of the picture. 0: wet streets only shine. */
  readonly mirror: number;
  readonly glow: boolean;
  /** How strong the blur at the upper and the lower edge is, from 0 to 1. */
  readonly blur: number;
  /** Darker corners, and darker ground under trees. */
  readonly corners: boolean;
}

export const QUALITY = {
  low: { sharpness: [1, 1], shadows: 1024, far: 0.5, mirror: 0, glow: false, blur: 0, corners: false },
  medium: { sharpness: [1.5, 1.25], shadows: 2048, far: 0.75, mirror: 0, glow: true, blur: 0, corners: false },
  // A sharpness of 2 would need more than the 500 MB of §7.1.
  high: { sharpness: [1.75, 1.25], shadows: 4096, far: 1, mirror: 0.5, glow: true, blur: 0.6, corners: false },
  ultra: { sharpness: [Infinity, Infinity], shadows: 4096, far: 2, mirror: 1, glow: true, blur: 0.6, corners: true },
} as const satisfies Record<string, Quality>;
export type Level = keyof typeof QUALITY;
