/**
 * From "the button I mean" to a spot on the display. Models miscount list
 * numbers and miss small buttons by a few pixels, but they also write the name
 * of what they mean. When the number or the spot leads to something else, and
 * exactly one thing on the screen carries that name, the name wins: "Reply" is
 * not "Reply all".
 */

import { isExactly, plain, sameName } from './proof.ts';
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
  if (target.by === 'name') return byName(target.name, scene);
  if (target.by === 'element') {
    const element = scene.elements.find(({ id }) => id === target.id);
    if (!element) return { problem: `there is no element #${target.id} in the list` };
    const meant = element.name === '' || isExactly(label, element.name) ? null : onlyOneCalled(label, scene);
    return onElement(meant ?? element, label);
  }

  const hit = smallestAround(target.spot, scene);
  const meant = hit && isExactly(label, hit.name) ? null : onlyOneCalled(label, scene);
  if (meant && distance(target.spot, meant) <= PULL) return onElement(meant, label);
  return { at: target.spot, element: hit, label, fromList: false };
}

/** These hold other things and do nothing themselves. */
const WHOLES = new Set(['list', 'tree', 'table', 'grid', 'tabs', 'tool bar', 'menu bar']);

/** What a click on a whole list would hit: whatever just happens to be in its middle. */
export function hitInside({ at, element, fromList }: Aim, scene: Scene): Element | null {
  const hit = fromList && element && WHOLES.has(element.role) ? smallestAround(at, scene) : null;
  return hit !== element ? hit : null;
}

/** A name alone will do when it leaves no doubt. */
function byName(name: string, scene: Scene): Aim | { problem: string } {
  const called = scene.elements.filter((element) => isExactly(name, element.name));
  // Words that can only be read may stand beside the button they belong to.
  const [only, another] = [called.filter(({ role, enabled }) => enabled && role !== 'text'), called].find((found) => found.length > 0) ?? [];
  if (only && !another) return onElement(only, name);
  const [near, ...more] = only ? [only] : scene.elements.filter((element) => sameName(name, element.name));
  const such = near && more.length === 0 ? `, like #${near.id} ${JSON.stringify(plain(near.name).slice(0, 80))}` : '';
  return { problem: only ? `more than one thing is called so. Give the number of the one you mean${such}` : `nothing in the list is called exactly so. Give the number of what you mean${such}` };
}

function onElement(element: Element, label: string): Aim {
  return { at: middle(element), element, label: label || element.name, fromList: true };
}

/** The middle of the part that is on the display. */
function middle({ box }: Element): Spot {
  const clamp = (value: number): number => Math.min(0.9999, Math.max(0, value));
  return { x: (clamp(box.x) + clamp(box.x + box.w)) / 2, y: (clamp(box.y) + clamp(box.y + box.h)) / 2 };
}

/** Words that can only be read may stand beside the button they belong to. */
function onlyOneCalled(label: string, scene: Scene): Element | null {
  const found = scene.elements.filter(({ enabled, role, name }) => enabled && role !== 'text' && isExactly(label, name));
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
