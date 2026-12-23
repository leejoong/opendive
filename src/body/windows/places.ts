/** Places on the desktop in physical pixels. Pure functions, so that they can be tested without one. */

import type { PixelBox } from '../../core/masks.ts';
import type { Box } from '../../core/types.ts';

export interface Pixel {
  x: number;
  y: number;
}

/** A rectangle of the whole desktop. */
export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** To the 0 to 1 measure of one display. */
export const toBox = ({ left, top, right, bottom }: PixelBox, display: PixelRect): Box => ({
  x: (left - display.left) / display.width,
  y: (top - display.top) / display.height,
  w: (right - left) / display.width,
  h: (bottom - top) / display.height,
});

/**
 * Which elements to keep of a list that is too long for a model. Gives their
 * numbers, in the order they came in.
 *
 * With a spot, these are the ones closest to it. Without one, the middle goes.
 * What a program lists last often lies on top, as the dialogs of web pages do,
 * and what it lists first is what the window is about.
 */
export function choose(places: readonly PixelBox[], limit: number, near: Pixel | null): number[] {
  const all = [...places.keys()];
  if (all.length <= limit) return all;
  if (!near) return [...all.slice(0, Math.ceil(limit / 2)), ...all.slice(all.length - Math.floor(limit / 2))];
  const far = places.map((place) => distance(place, near));
  return all.sort((a, b) => far[a]! - far[b]!).slice(0, limit).sort((a, b) => a - b);
}

const distance = ({ left, top, right, bottom }: PixelBox, { x, y }: Pixel): number =>
  Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
