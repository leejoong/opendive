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
import { isQuiet, mayAsk } from './keys.ts';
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

/** Only letters and digits, in lower case. */
const letters = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Without spaces, and with the signs that editors put in the place of "quotes", -- and ... turned back. */
const signs = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[\s\u00a0\u200b\ufeff]+/g, '')
  .replace(/[“”„«»]/g, '"').replace(/[‘’‚´`]/g, "'").replace(/…/g, '...').replace(/[-‐‑‒–—−]+/g, '-');

const bare = (text: string): string => plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The same name, apart from dots, capitals and spaces: 'Save' and 'Save…'. */
export const isExactly = (a: string, b: string): boolean => bare(a) !== '' && bare(a) === bare(b);

/** Names that may mean the same thing: also 'search' and 'Search mail'. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [bare(a), bare(b)];
  if (x === '' || y === '') return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // 'a' is part of nearly every name, 'save' is not.
  return [...short].length >= 2 && ` ${long} `.includes(` ${short} `);
}

/**
 * Does the field hold what was typed? 'almost' when only the signs differ: the
 * program may have made 1,250 of 1250, or have lost the point of 12.50. Null
 * when it does not let us read it.
 */
export function holds(field: Element | null, typed: string): boolean | 'almost' | null {
  if (!field || field.secret) return null;
  if (field.beforeCaret === undefined && field.value === undefined) return null;
  if (signs(typed) === '') return null;
  const isIn = (reduce: (text: string) => string): boolean => {
    const wanted = reduce(typed);
    if (wanted === '') return false;
    if (field.beforeCaret !== undefined) {
      const there = reduce(field.beforeCaret);
      // Only the last few hundred letters before the caret are read, so of a long text we see the end.
      if (there.endsWith(wanted) || (there.length >= 40 && wanted.endsWith(there))) return true;
    }
    return field.value !== undefined && reduce(field.value).includes(wanted);
  };
  return isIn(signs) || (isIn(letters) && 'almost');
}

// ───────────────────────────── watching ─────────────────────────────

export interface Watching {
  body: Pick<Body, 'glance' | 'front' | 'under'>;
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

export const nameOf = (element: Element): string => (element.name ? `${element.role} "${plain(element.name).slice(0, 80)}"` : element.role);

const EDITABLE = new Set(['edit', 'combo box', 'document', 'spinner']);
/** To press one of these has to do something. The others may only be clicked for the focus. */
const PRESSABLE = new Set(['button', 'split button', 'link', 'menu item', 'check box']);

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
  if (b.secret) return null;
  return standingNews(a, b) ?? (a.beforeCaret !== b.beforeCaret ? `the ${nameOf(b)} changed` : null);
}

/** How a switch, a slider or an entry stands now, when that is different from before. */
function standingNews(before: Element, now: Element): string | null {
  if (now.value !== before.value) return `the ${nameOf(now)} is now ${now.value ? `"${plain(now.value).slice(0, 120)}"` : 'empty'}`;
  if (now.selected !== before.selected) return `the ${nameOf(now)} is ${now.selected ? 'now' : 'no longer'} selected`;
  if (now.open !== before.open) return `the ${nameOf(now)} is now ${now.open ? 'open' : 'closed'}`;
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
async function proveFocus(at: Spot, target: Element | null, { body, clock, signal, before }: Watching): Promise<Proof | null> {
  if (!target || !EDITABLE.has(target.role)) return null;
  // A whole web page is a document too. That it still has the focus says nothing about a click somewhere in it.
  if (target.role === 'document' && before.scene.focus?.role === 'document') return null;
  const start = clock.now();
  while (clock.now() - start < 300) {
    const { focus } = await body.front();
    if (focus && EDITABLE.has(focus.role) && contains(focus, at)) {
      const { focus: had } = before.scene;
      return { level: 'shown', detail: `the ${nameOf(focus)} has the keyboard focus`, ...(had && EDITABLE.has(had.role) && contains(had, at) ? { idle: true } : {}) };
    }
    await clock.sleep(LOOK_EVERY_MS, signal);
  }
  return null;
}

/** Switches and entries say themselves how they stand, which is more than a picture can prove. */
async function proveStanding(at: Spot, target: Element, { body }: Watching): Promise<Proof | null> {
  const now = await body.under(at);
  if (!now || now.secret || now.role !== target.role || now.name !== target.name) return null;
  const news = standingNews(target, now);
  return news === null ? null : { level: 'shown', detail: news };
}

async function proveReaction(deed: Deed, target: Element | null, watching: Watching): Promise<Proof> {
  const quiet = deed.do === 'press' && isQuiet(deed.keys);
  const seen = await reaction(watching, quiet && !mayAsk(deed.keys) ? 200 : REACTION_MS);
  if (deed.do === 'click' && target) {
    const standing = await proveStanding(deed.at, target, watching);
    if (standing) return standing;
    // Some click the name of a window first, to be sure that the keys go there.
    const isThere = !seen && isExactly(target.name, watching.before.scene.title);
    if (isThere && !PRESSABLE.has(target.role)) return { level: 'shown', detail: `the window ${inFront(watching.before.scene)} is in front already`, idle: true };
    if (isThere) return { level: 'nothing', detail: `nothing on the screen changed; the window ${inFront(watching.before.scene)} is in front already` };
    if (!seen && target.focused && !PRESSABLE.has(target.role)) {
      return { level: 'reacted', detail: `the ${nameOf(target)} had the keyboard focus already, and nothing else changed`, idle: true };
    }
  }
  if (!seen) {
    if (quiet) return { level: 'nothing', detail: 'nothing to see, which is usual for this key' };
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
  const old = before.scene.focus;
  const isAsBefore = (now: Element): boolean => now.beforeCaret === old?.beforeCaret && now.value === old?.value;
  let field: Element | null = null;
  let arrived: ReturnType<typeof holds> = null;
  for (;;) {
    field = (await body.front()).focus;
    arrived = holds(field, text);
    // A field that already held these words has got nothing when it is as it was.
    if (arrived && !isAsBefore(field!)) break;
    const waited = clock.now() - start;
    if (waited >= limit || (arrived === null && waited >= 150)) break;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }

  if (arrived === null) {
    // This program does not let its text be read, so only the picture can speak.
    for (;;) {
      if (countCells(without(compare(before.print, await body.glance()), restless)) >= 1) {
        return { level: 'reacted', detail: 'the screen changed, but this program does not let its text be read; look whether it is there' };
      }
      if (clock.now() - start >= limit) break;
      await clock.sleep(LOOK_EVERY_MS, signal);
    }
    return { level: 'nothing', detail: 'nothing on the screen changed; probably no text field has the focus' };
  }

  // Which field it was matters most: the name of a file can land in its text, and a letter in the line for the address.
  const place = `the ${nameOf(field!)}`;
  const there = plain(field!.beforeCaret || field!.value || '');
  const what = there === '' ? `${place} is empty` : `${place} holds "${there.slice(-120)}"`;
  if (isAsBefore(field!)) {
    // The same number once more. Nothing tells whether it was written anew, but it is there.
    if (signs(field!.value ?? '') === signs(text)) return { level: 'reacted', detail: `${what}, as it did before` };
    return { level: 'nothing', detail: `the text did not arrive; ${what}` };
  }
  // Enter sends a message in one program, and only starts a new line in another.
  if (text.endsWith('\n')) return { level: 'reacted', detail: `after the Enter, ${what}` };
  if (arrived === 'almost') return { level: 'reacted', detail: what };
  if (!arrived) return { level: 'failed', detail: `the text did not arrive as written; ${what}` };
  const words = plain(text);
  const rest = there.endsWith(words) ? there.slice(0, there.length - words.length).trim() : '';
  return { level: 'shown', detail: `${place} holds the text${rest && `, behind "${rest.slice(-40)}"`}` };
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
