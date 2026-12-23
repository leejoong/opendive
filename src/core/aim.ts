/**
 * From "the button I mean" to a spot on the display. Models miscount list
 * numbers and miss small buttons by a few pixels, but they also write the name
 * of what they mean. When the number or the spot does not fit the name, and
 * exactly one thing on the screen carries that name, the name wins.
 */

import { sameName } from './proof.ts';
import type { Element, Scene, Spot, Target } from './types.ts';

export interface Aim {
  at: Spot;
  /** What the list says is there. */
  element: Element | null;
  label: string;
  /** The place comes from the list and not from the picture. */
  fromList: boolean;
}

/** How far a spot may be off, as a part of the display, for a name to pull it in. */
const PULL = 0.12;

export function aim(target: Target, label: string, scene: Scene): Aim | { problem: string } {
  if (target.by === 'element') {
    const element = scene.elements.find(({ id }) => id === target.id);
    if (!element) return { problem: `there is no element #${target.id} in the list` };
    const meant = label !== '' && element.name !== '' && !sameName(label, element.name) ? onlyOneCalled(label, scene) : null;
    return onElement(meant ?? element, label);
  }

  const hit = smallestAround(target.spot, scene);
  if (label !== '' && !(hit && sameName(label, hit.name))) {
    const meant = onlyOneCalled(label, scene);
    if (meant && distance(target.spot, meant) <= PULL) return onElement(meant, label);
  }
  return { at: target.spot, element: hit, label, fromList: false };
}

function onElement(element: Element, label: string): Aim {
  return { at: middle(element), element, label: label || element.name, fromList: true };
}

/** The middle of the part that is on the display. */
function middle({ box }: Element): Spot {
  const clamp = (value: number): number => Math.min(0.9999, Math.max(0, value));
  return { x: (clamp(box.x) + clamp(box.x + box.w)) / 2, y: (clamp(box.y) + clamp(box.y + box.h)) / 2 };
}

function onlyOneCalled(label: string, scene: Scene): Element | null {
  const exact = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const wanted = exact(label);
  if (wanted === '') return null;
  const found = scene.elements.filter((element) => element.enabled && exact(element.name) === wanted);
  return found.length === 1 ? found[0]! : null;
}

function smallestAround(at: Spot, scene: Scene): Element | null {
  let best: Element | null = null;
  for (const element of scene.elements) {
    const { x, y, w, h } = element.box;
    if (at.x < x || at.x > x + w || at.y < y || at.y > y + h) continue;
    if (!best || w * h < best.box.w * best.box.h) best = element;
  }
  return best;
}

function distance(at: Spot, { box }: Element): number {
  const dx = Math.max(box.x - at.x, 0, at.x - (box.x + box.w));
  const dy = Math.max(box.y - at.y, 0, at.y - (box.y + box.h));
  return Math.hypot(dx, dy);
}
