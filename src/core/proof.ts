/**
 * What the computer showed after a step.
 *
 * Two witnesses are heard. The program itself, through what it tells screen
 * readers: which window is in front, where the focus is, which words stand
 * before the caret. And the picture: which parts of the screen look different.
 * The first can prove that the right thing happened. The second only shows that
 * something did.
 */

import type { Clock } from './clock.ts';
import type { Body, Deed, Element, Fingerprint, Proof, Scene, Spot } from './types.ts';

// ───────────────────────────── pictures ─────────────────────────────

/** Brightness steps (of 255) a cell may drift without anything having happened. */
const NOISE = 6;

/** Marks every cell that looks different. */
export function compare(a: Fingerprint, b: Fingerprint): Uint8Array {
  const cells = new Uint8Array(b.luma.length);
  // Another size means another resolution or display: nothing is where it was.
  if (a.cols !== b.cols || a.rows !== b.rows) return cells.fill(1);
  for (let i = 0; i < cells.length; i++) if (Math.abs(a.luma[i]! - b.luma[i]!) > NOISE) cells[i] = 1;
  return cells;
}

export function countCells(cells: Uint8Array): number {
  let count = 0;
  for (const cell of cells) count += cell;
  return count;
}

/** Leaves out the places that move by themselves: a video, a clock, a blinking caret. */
export function without(cells: Uint8Array, restless: Uint8Array | null): Uint8Array {
  if (!restless || restless.length !== cells.length) return cells;
  return cells.map((cell, i) => (restless[i] ? 0 : cell));
}

/** Did the picture change close to this spot? */
export function changedNear(cells: Uint8Array, print: Fingerprint, at: Spot, reach = 2): boolean {
  const col = Math.min(print.cols - 1, Math.floor(at.x * print.cols));
  const row = Math.min(print.rows - 1, Math.floor(at.y * print.rows));
  let changed = 0;
  for (let y = Math.max(0, row - reach); y <= Math.min(print.rows - 1, row + reach); y++) {
    for (let x = Math.max(0, col - reach); x <= Math.min(print.cols - 1, col + reach); x++) changed += cells[y * print.cols + x]!;
  }
  // A single cell is a caret or the edge of a shadow, not another button.
  return changed >= 2;
}

function changedOutside(cells: Uint8Array, print: Fingerprint, box: { x: number; y: number; w: number; h: number }): boolean {
  const left = Math.floor(box.x * print.cols) - 1;
  const right = Math.ceil((box.x + box.w) * print.cols) + 1;
  const top = Math.floor(box.y * print.rows) - 1;
  const bottom = Math.ceil((box.y + box.h) * print.rows) + 1;
  return cells.some((cell, i) => {
    if (!cell) return false;
    const x = i % print.cols;
    const y = Math.floor(i / print.cols);
    return x < left || x >= right || y < top || y >= bottom;
  });
}

// ───────────────────────────── words ─────────────────────────────

/** Programs store line breaks and spaces in their own ways. For comparing, they are all one space. */
export function plain(text: string): string {
  return text.replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim();
}

/** Only letters and digits, in lower case: editors turn "quotes" and -- into their own signs. */
const letters = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Names of the same thing: 'Save' and 'Save…', 'search' and 'Search mail'. */
export function sameName(a: string, b: string): boolean {
  const bare = (text: string): string => plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const [x, y] = [bare(a), bare(b)];
  if (x === '' || y === '') return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // 'a' is part of nearly every name, 'save' is not.
  return [...short].length >= 2 && ` ${long} `.includes(` ${short} `);
}

/** Does the field hold what was typed? Null when the program does not let us read it. */
export function holds(field: Element | null, typed: string): boolean | null {
  if (!field || field.secret) return null;
  if (field.beforeCaret === undefined && field.value === undefined) return null;
  // Signs alone ('...', '+') have no letters to compare, so they are compared as they are.
  const reduce = letters(typed) === '' ? plain : letters;
  const wanted = reduce(typed);
  if (wanted === '') return null;
  if (field.beforeCaret !== undefined) {
    const there = reduce(field.beforeCaret);
    // Only the last few hundred letters before the caret are read, so of a long text we see the end.
    if (there.endsWith(wanted) || (there.length >= 40 && wanted.endsWith(there))) return true;
  }
  return field.value !== undefined && reduce(field.value).includes(wanted);
}

// ───────────────────────────── watching ─────────────────────────────

export interface Watching {
  body: Pick<Body, 'glance' | 'front'>;
  clock: Clock;
  signal: AbortSignal;
  /** The moment before the step. */
  before: { print: Fingerprint; scene: Scene };
  restless: Uint8Array | null;
}

const LOOK_EVERY_MS = 30;
/** Pages answer late. Waiting costs time only when nothing happens at all. */
const REACTION_MS = 1500;
const OPENING_MS = 8000;
const TYPED_MS = 900;
const STILL_MS = 90;
const SETTLE_MS = 700;

interface Seen {
  /** Cells that look different from before. */
  cells: Uint8Array;
  print: Fingerprint;
  scene: Scene;
}

const inFront = (scene: Scene): string => (scene.title ? `"${plain(scene.title).slice(0, 120)}" (${scene.app})` : scene.app || 'nothing');

const nameOf = (element: Element): string => (element.name ? `${element.role} "${plain(element.name).slice(0, 80)}"` : element.role);

const EDITABLE = new Set(['edit', 'combo box', 'document', 'spinner']);

const contains = (element: Element, at: Spot): boolean =>
  at.x >= element.box.x && at.x <= element.box.x + element.box.w && at.y >= element.box.y && at.y <= element.box.y + element.box.h;

/** What the program itself says is different now, in words. Null when it says nothing new. */
function sceneNews(before: Scene, now: Scene): string | null {
  if (now.app !== before.app || now.title !== before.title) return `now in front: ${inFront(now)}`;
  const [a, b] = [before.focus, now.focus];
  if (!b) return null;
  if (!a || a.role !== b.role || a.name !== b.name || Math.abs(a.box.x - b.box.x) > 0.002 || Math.abs(a.box.y - b.box.y) > 0.002) {
    return `the keyboard focus is now on: ${nameOf(b)}`;
  }
  if (!b.secret && (a.value !== b.value || a.beforeCaret !== b.beforeCaret)) return `the ${nameOf(b)} changed`;
  return null;
}

/** Waits until something is different, then until the picture holds still. Null when nothing ever was. */
async function reaction(watching: Watching, limitMs: number): Promise<Seen | null> {
  const { body, clock, signal, before, restless } = watching;
  const start = clock.now();
  for (;;) {
    const [print, scene] = await Promise.all([body.glance(), body.front()]);
    const cells = without(compare(before.print, print), restless);
    if (countCells(cells) >= 2 || sceneNews(before.scene, scene)) return settle(watching, print);
    if (clock.now() - start >= limitMs) return null;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }
}

async function settle({ body, clock, signal, before, restless }: Watching, first: Fingerprint): Promise<Seen> {
  const start = clock.now();
  let last = first;
  let stillSince = start;
  while (clock.now() - stillSince < STILL_MS && clock.now() - start < SETTLE_MS) {
    await clock.sleep(LOOK_EVERY_MS, signal);
    const print = await body.glance();
    if (countCells(without(compare(last, print), restless)) >= 2) stillSince = clock.now();
    last = print;
  }
  return { cells: without(compare(before.print, last), restless), print: last, scene: await body.front() };
}

/** Keys that do their work without showing anything. */
const QUIET_KEYS = new Set(['ctrl+c', 'ctrl+insert', 'ctrl+s', 'ctrl', 'shift', 'alt', 'printscreen', 'win+printscreen']);

export const isQuiet = (deed: Deed): boolean => deed.do === 'press' && QUIET_KEYS.has(deed.keys.join('+'));

/** Judges a deed that was carried out, by what can be seen now. */
export async function prove(deed: Deed, target: Element | null, watching: Watching): Promise<Proof> {
  switch (deed.do) {
    case 'move': return { level: 'shown', detail: 'the pointer is there' };
    case 'type': return proveTyping(deed.text, watching);
    case 'open': return proveOpening(deed.what, watching);
    case 'click': return (await proveFocus(deed.at, target, watching)) ?? proveReaction(deed, target, watching);
    default: return proveReaction(deed, target, watching);
  }
}

/** A click into a field has worked when the field has the focus, also when hardly a pixel changed. */
async function proveFocus(at: Spot, target: Element | null, { body, clock, signal }: Watching): Promise<Proof | null> {
  if (!target || !EDITABLE.has(target.role)) return null;
  const start = clock.now();
  while (clock.now() - start < 300) {
    const { focus } = await body.front();
    if (focus && EDITABLE.has(focus.role) && contains(focus, at)) return { level: 'shown', detail: `the ${nameOf(focus)} has the keyboard focus` };
    await clock.sleep(LOOK_EVERY_MS, signal);
  }
  return null;
}

async function proveReaction(deed: Deed, target: Element | null, watching: Watching): Promise<Proof> {
  const seen = await reaction(watching, isQuiet(deed) ? 200 : REACTION_MS);
  if (!seen) {
    if (isQuiet(deed)) return { level: 'nothing', detail: 'nothing to see, which is usual for this key' };
    if (deed.do === 'scroll') return { level: 'nothing', detail: 'nothing moved; this may be the end of it, or the wrong place to scroll' };
    return { level: 'nothing', detail: 'nothing on the screen changed' };
  }
  const news = sceneNews(watching.before.scene, seen.scene);
  if (news) return { level: 'reacted', detail: news };
  if (deed.do === 'click' && target && !changedOutside(seen.cells, seen.print, target.box)) {
    return { level: 'reacted', detail: 'only the thing itself looks different, which may be no more than a highlight' };
  }
  return { level: 'reacted', detail: 'the screen changed' };
}

async function proveTyping(text: string, watching: Watching): Promise<Proof> {
  const { body, clock, signal, before, restless } = watching;
  const start = clock.now();
  const limit = TYPED_MS + Math.min(3000, text.length);
  let field: Element | null = null;
  let arrived: boolean | null = null;
  for (;;) {
    field = (await body.front()).focus;
    arrived = holds(field, text);
    if (arrived) return { level: 'shown', detail: 'the field holds the text' };
    const waited = clock.now() - start;
    if (waited >= limit || (arrived === null && waited >= 150)) break;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }

  if (arrived === null) {
    // This program does not let its text be read, so only the picture can speak.
    for (;;) {
      if (countCells(without(compare(before.print, await body.glance()), restless)) >= 1) {
        return { level: 'reacted', detail: 'the screen changed, but this program does not let its text be read; check it in the picture' };
      }
      if (clock.now() - start >= limit) break;
      await clock.sleep(LOOK_EVERY_MS, signal);
    }
    return { level: 'nothing', detail: 'nothing on the screen changed; probably no text field has the focus' };
  }

  const there = plain(field!.beforeCaret || field!.value || '');
  const what = there === '' ? 'the field is empty' : `the field holds "${there.slice(-120)}"`;
  const same = before.scene.focus?.beforeCaret === field!.beforeCaret && before.scene.focus?.value === field!.value;
  // Enter at the end of a message empties its field, and that is what it should do.
  if (text.endsWith('\n') && !same) return { level: 'reacted', detail: `after the Enter, ${what}` };
  return same
    ? { level: 'nothing', detail: `the text did not arrive; ${what}` }
    : { level: 'failed', detail: `the text did not arrive as written; ${what}` };
}

async function proveOpening(what: string, watching: Watching): Promise<Proof> {
  const { body, clock, signal, before } = watching;
  const start = clock.now();
  const wanted = plain(what).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, '');
  const isIt = (scene: Scene): boolean => {
    const app = scene.app.replace(/\.exe$/, '');
    return sameName(wanted, scene.title) || sameName(wanted, app) || app === wanted.replace(/\s+/g, '');
  };
  for (;;) {
    const scene = await body.front();
    if (scene.app !== before.scene.app || scene.title !== before.scene.title) {
      const now = (await settle(watching, await body.glance())).scene;
      return isIt(now)
        ? { level: 'shown', detail: `in front: ${inFront(now)}` }
        : { level: 'reacted', detail: `now in front: ${inFront(now)}; it may still be loading` };
    }
    const waited = clock.now() - start;
    if (waited >= 1200 && isIt(scene)) return { level: 'shown', detail: `in front already: ${inFront(scene)}` };
    if (waited >= OPENING_MS) return { level: 'nothing', detail: `no new window has come to the front yet; still in front: ${inFront(scene)}` };
    await clock.sleep(60, signal);
  }
}
