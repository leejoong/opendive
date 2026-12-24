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
import { opening } from './open.ts';
import type { Body, Box, Deed, Element, Fingerprint, Proof, Scene, Spot } from './types.ts';
import { fieldOf } from './words.ts';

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

/** Only what changed outside of these places. */
function outside(cells: Uint8Array, print: Fingerprint, places: ReadonlyArray<Box>): Uint8Array {
  const areas = places.map(({ x, y, w, h }) => ({
    left: Math.floor(x * print.cols) - 1, right: Math.ceil((x + w) * print.cols) + 1,
    top: Math.floor(y * print.rows) - 1, bottom: Math.ceil((y + h) * print.rows) + 1,
  }));
  return cells.map((cell, i) => {
    const [x, y] = [i % print.cols, Math.floor(i / print.cols)];
    return areas.some(({ left, right, top, bottom }) => x >= left && x < right && y >= top && y < bottom) ? 0 : cell;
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

/** So much is read in front of the caret: 400 letters, of which a program may count some in another way. */
const READ_AT_MOST = 380;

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
      // Of a long text only the end is read. When less than that is there, the beginning got lost.
      if (there.endsWith(wanted) || (field.beforeCaret.length >= READ_AT_MOST && wanted.endsWith(there))) return true;
    }
    return field.value !== undefined && reduce(field.value).includes(wanted);
  };
  return isIn(signs) || (isIn(letters) && 'almost');
}

/** A title without what moves in it by itself: the time, a percentage, the little wheel that turns. */
export const calm = (title: string): string =>
  title.replace(/(?<!\d)\d{1,2}(?::\d{2}){1,2}(?!\d)|\d+(?:[.,]\d+)?\s?%|[\u2800-\u28ff\u25d0-\u25d3\u25f4-\u25f7]/g, '').trim();

// ───────────────────────────── numbers ─────────────────────────────
//
// A number that is typed right behind another one becomes a third: "1" and then
// "37" is 137. It has arrived letter by letter, and still nobody wanted that.

const joined = (left: string, now: string): Proof => ({ level: 'failed', detail: `it was joined to the "${left}" that stood there, and ${now} now` });

/** The number that another one was typed behind. Many programs put the commas into a number by themselves. */
function numberBefore(before: string, typed: string, now: string): string {
  const [old, number, all] = [before, typed, now].map((text) => plain(text).replace(/,/g, '')) as [string, string, string];
  // A comma in front makes another number of it.
  if (!/^\d/.test(plain(typed)) || all !== old + number) return '';
  // 010 and +82 are how a phone number begins, unless it is there from its beginning once more.
  if (/(?:^|[^\d.,])0\d+$|(?:^|[\s(])\+\d{1,3}$/.test(plain(before)) && !number.startsWith('0')) return '';
  return /(?:\d[\d.,]*)?\d$/.exec(plain(before))?.[0] ?? '';
}

/** Nobody searches for a word that has another one at its end. */
function wordsBefore(before: string, typed: string, now: string): string {
  const isOne = /[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(typed);
  return isOne && plain(now) === plain(before) + plain(typed) ? plain(before).slice(-80) : '';
}

/** In a field the caret may stand in front of a number as well, above all where amounts are written on the right. */
export function joinedInField(typed: string, before: Element | null, now: Element | null): Proof | null {
  if (!before || !now || now.secret || !isSameThing(before, now)) return null;
  const [old, there] = [before, now].map((field) => field.beforeCaret ?? field.value ?? '') as [string, string];
  const next = now.value?.startsWith(there) ? now.value.slice(there.length) : '';
  const isInFront = /\d$/.test(typed) && /^\d/.test(next) && before.value?.endsWith(next);
  const left = isInFront ? /^[\d.,]*/.exec(next)![0]
    : numberBefore(old, typed, there) || (fieldOf(now.name) === 'search' ? wordsBefore(old, typed, there) : '');
  return left ? joined(left, `the ${nameOf(now)} holds "${plain(`${there.slice(-60)}${next.slice(0, 60)}`)}"`) : null;
}

/** Not every field knows Ctrl+A. Then the new words stand beside the old ones, and neither is what somebody wanted. */
export function addedTo(typed: string, before: Element | null, now: Element | null): Proof | null {
  if (!before || !now || now.secret || !isSameThing(before, now)) return null;
  const [old, there] = [before, now].map((field) => field.value ?? field.beforeCaret ?? '') as [string, string];
  if (letters(old) === '' || !letters(there).includes(letters(typed)) || letters(there).replace(letters(typed), '') !== letters(old)) return null;
  return { level: 'failed', detail: `it was added to the "${plain(old).slice(0, 80)}" that stood there, because ctrl+a has selected nothing` };
}

/** There, the key that should have taken out everything takes out one letter, and what is typed next stands behind the rest. */
export function leftIn(before: Element | null, now: Element | null): Proof | null {
  if (!before || !now || now.secret || !isSameThing(before, now)) return null;
  const [old, rest] = [before, now].map((field) => field.value ?? field.beforeCaret ?? '') as [string, string];
  if (plain(rest) === '' || [...old].length - [...rest].length !== 1) return null;
  return { level: 'failed', detail: `it has taken out one letter only, because ctrl+a has selected nothing; the ${nameOf(now)} still holds "${plain(rest).slice(0, 80)}"` };
}

/**
 * The number that a key of a calculator has left on the display, or '' when it
 * was another button. Some keys are called "7", others "Seven", and then the
 * display tells it: one digit more than before, or a single one. A zero alone
 * goes away as soon as a digit follows, and so does a result, which stands
 * below "5 + 3 =".
 */
export function numberAfterKey(button: string, before: ReadonlyArray<string>, now: ReadonlyArray<string>): string {
  if (/^[1-9]$/.test(button)) return button;
  if (now.some((name) => /=\s*$/.test(name))) return '';
  const bare = (name: string): string => plain(name).replace(/,/g, '');
  const old = new Set(before.map(bare));
  const display = now.find((name) => /(?:^|[^\d.,])[1-9]$/.test(plain(name)) || (/\d\d$/.test(bare(name)) && old.has(bare(name).slice(0, -1))));
  return display ? /[\d.,]*\d$/.exec(plain(display))![0] : '';
}

/** A program that does not let its text be read may still show it. */
export function joinedOnScreen(typed: string, before: Iterable<string>, now: string[]): Proof | null {
  if (!/^\d/.test(typed)) return null;
  const numbers = [...before].filter((name) => /\d$/.test(name));
  for (const name of now) {
    const left = numbers.map((old) => numberBefore(old, typed, name)).find(Boolean);
    if (left) return joined(left, `the screen shows "${plain(name).slice(0, 120)}"`);
  }
  return null;
}

// ───────────────────────────── searching ─────────────────────────────

/** A list that has changed fills more of the picture than a cross that has appeared beside the field. */
const LIST_CELLS = 8;

/**
 * Many lists follow the words while they are typed into the search field. Enter
 * has nothing left to do then, and whoever hears no more than that believes that
 * nothing was found.
 */
export function searchedBefore(field: Element, began: Fingerprint, now: Fingerprint, restless: Uint8Array | null): Proof | null {
  if (countCells(outside(without(compare(began, now), restless), now, [field.box])) < LIST_CELLS) return null;
  const words = plain(field.value ?? field.beforeCaret ?? '');
  return { level: 'nothing', detail: `nothing more to see; the list had changed when ${words === '' ? 'the words were' : `"${words.slice(0, 80)}" was`} typed`, idle: true };
}

// ───────────────────────────── deleting ─────────────────────────────

/**
 * What a deletion has taken out of a list. That says more than a picture that
 * has changed. Null when it cannot be told: where nothing of the rest is there
 * either, it is another list.
 */
export function goneFrom(before: ReadonlyArray<Element>, taken: ReadonlyArray<Element>, now: ReadonlyArray<Element>): string | null {
  const roles = new Set(taken.map(({ role }) => role));
  const names = (elements: ReadonlyArray<Element>): Set<string> => new Set(elements.filter(({ role }) => roles.has(role)).map(({ name }) => plain(name)));
  const [gone, left] = [names(taken), names(now)];
  const rest = [...names(before)].filter((name) => !gone.has(name));
  if (gone.size === 0 || gone.has('') || [...gone].some((name) => left.has(name)) || (rest.length > 0 && !rest.some((name) => left.has(name)))) return null;
  const first = [...gone].slice(0, 3).map((name) => `"${name.slice(0, 80)}"`).join(', ');
  return `${first}${gone.size > 3 ? ` and ${gone.size - 3} more` : ''} ${gone.size > 1 ? 'are' : 'is'} gone from the list`;
}

// ───────────────────────────── watching ─────────────────────────────

export interface Watching {
  body: Pick<Body, 'glance' | 'front' | 'under'>;
  clock: Clock;
  signal: AbortSignal;
  /** The moment before the step. */
  before: { print: Fingerprint; scene: Scene };
  restless: Uint8Array | null;
  /** What the pointer has just left. It goes dark again, and that is no reaction. */
  left?: Box | null;
}

const LOOK_EVERY_MS = 30;
/** Pages answer late. Waiting costs time only when nothing happens at all. */
const REACTION_MS = 1500;
const OPENING_MS = 8000;
const TYPED_MS = 900;
/** After this long, words that an Enter has sent off will not come back into their field. */
const SENT_MS = 300;
/** A text that is still growing gets more time, but not without an end: some fields fill up by themselves. */
const LONGEST_TYPING_MS = 30_000;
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
/** Letters typed on one of these pick another entry at most. A button is none of them: many calculators listen everywhere. */
const ENTRIES = new Set(['list item', 'tree item', 'menu item', 'link', 'tab']);

/** Whether it looks different while the pointer is on it. A text does not, so what changes there was changed by something. */
export const lightsUp = ({ role }: Element): boolean => PRESSABLE.has(role) || ENTRIES.has(role);

const contains = (element: Element, at: Spot): boolean =>
  at.x >= element.box.x && at.x <= element.box.x + element.box.w && at.y >= element.box.y && at.y <= element.box.y + element.box.h;

/** The same field, also when it has grown while somebody wrote into it. */
const isSameThing = (a: Element, b: Element): boolean => a.role === b.role && a.name === b.name
  && a.box.x < b.box.x + b.box.w && b.box.x < a.box.x + a.box.w && a.box.y < b.box.y + b.box.h && b.box.y < a.box.y + a.box.h;

/** What the program itself says is different now, in words. Null when it says nothing new. A button that was pressed has the focus, and that alone is not new. */
function sceneNews(before: Scene, now: Scene, pressed: Element | null = null): string | null {
  if (now.app !== before.app || calm(now.title) !== calm(before.title)) return `now in front: ${inFront(now)}`;
  const [a, b] = [before.focus, now.focus];
  if (!b || (pressed && isSameThing(b, pressed))) return null;
  if (!a || a.role !== b.role || a.name !== b.name || Math.abs(a.box.x - b.box.x) > 0.002 || Math.abs(a.box.y - b.box.y) > 0.002) {
    return `the keyboard focus is now on: ${nameOf(b)}${b.role === 'combo box' && b.value ? `, holding "${plain(b.value).slice(0, 120)}"` : ''}`;
  }
  if (b.secret) return null;
  return standingNews(a, b) ?? (a.beforeCaret !== b.beforeCaret ? `the ${nameOf(b)} changed` : null);
}

const isNow = (element: Element): string => `the ${nameOf(element)} is now ${element.value ? `"${plain(element.value).slice(0, 120)}"` : 'empty'}`;

/** How a switch, a slider or an entry stands now, when that is different from before. */
function standingNews(before: Element, now: Element): string | null {
  if (now.value !== before.value) return isNow(now);
  if (now.selected !== before.selected) return `the ${nameOf(now)} is ${now.selected ? 'now' : 'no longer'} selected`;
  if (now.open !== before.open) return `the ${nameOf(now)} is now ${now.open ? 'open' : 'closed'}`;
  return null;
}

/** Waits until something is different besides these places, then until the picture holds still. Null when nothing ever was. */
async function reaction(watching: Watching, limitMs: number, besides: ReadonlyArray<Box> = [], pressed: Element | null = null): Promise<Seen | null> {
  const { body, clock, signal, before, restless } = watching;
  const start = clock.now();
  for (;;) {
    const [print, scene] = await Promise.all([body.glance(), body.front()]);
    const cells = outside(without(compare(before.print, print), restless), print, besides);
    if (countCells(cells) >= 2 || sceneNews(before.scene, scene, pressed)) return settle(watching, print);
    if (clock.now() - start >= limitMs) return null;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }
}

/** A program that does not say any more what has the focus has something to do: a window to open, or the words that were just typed. */
const isBusy = (now: Scene, before: Scene): boolean => now.late === true && !before.late;

async function settle({ body, clock, signal, before, restless }: Watching, first: Fingerprint): Promise<Seen> {
  const start = clock.now();
  let last = first;
  let stillSince = start;
  const lookAgain = async (): Promise<void> => {
    await clock.sleep(LOOK_EVERY_MS, signal);
    const print = await body.glance();
    if (countCells(without(compare(last, print), restless)) >= 2) stillSince = clock.now();
    last = print;
  };
  while (clock.now() - stillSince < STILL_MS && clock.now() - start < SETTLE_MS) await lookAgain();
  let scene = await body.front();
  while (isBusy(scene, before.scene) && clock.now() - start < REACTION_MS) {
    await lookAgain();
    scene = await body.front();
  }
  return { cells: without(compare(before.print, last), restless), print: last, scene };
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

/** What was chosen in a list that a combo box had opened. The list is gone, and the box has the focus and the words. */
function choice(entry: Element | null, now: Element | null): Proof | null {
  if (entry?.role !== 'list item' || now?.role !== 'combo box' || !isExactly(entry.name, now.value ?? '')) return null;
  return { level: 'shown', detail: isNow(now) };
}

/** They select what is in a field, or go to its beginning or its end. */
const WITHIN: ReadonlySet<string> = new Set(['ctrl+a', 'home', 'end', 'ctrl+home', 'ctrl+end', 'shift+home', 'shift+end', 'ctrl+shift+home', 'ctrl+shift+end']);
const TO_AN_END: ReadonlySet<string> = new Set(['end', 'ctrl+end', 'shift+end', 'ctrl+shift+end']);
const TAKING_OUT: ReadonlySet<string> = new Set(['delete', 'backspace', 'ctrl+x']);
/** They lead to a field, and in a new tab the address bar has the keyboard focus from the beginning. */
const TO_ADDRESS: ReadonlySet<string> = new Set(['ctrl+l', 'alt+d', 'f6']);
const TO_SEARCH: ReadonlySet<string> = new Set(['ctrl+f', 'ctrl+e', 'f3']);

/**
 * Many clear a field before they write into it, also when it is empty. Then
 * nothing changes, and that is no reason to leave out the words behind it.
 */
function asBefore(keys: readonly string[], field: Element | null): Proof | null {
  if (!field || !EDITABLE.has(field.role)) return null;
  const chord = keys.join('+');
  const held = field.value ?? field.beforeCaret;
  // A web page is a document too, and there these keys should have moved something. Only a text has words before its caret.
  if (field.role === 'document' && !field.beforeCaret && (TO_AN_END.has(chord) || (held === undefined && WITHIN.has(chord) && chord !== 'ctrl+a'))) return null;
  const kind = fieldOf(field.name);
  let state: string;
  if ((kind === 'address bar' && TO_ADDRESS.has(chord)) || (kind === 'search' && TO_SEARCH.has(chord))) state = 'had the keyboard focus already';
  else if (held === '' && (WITHIN.has(chord) || TAKING_OUT.has(chord))) state = field.value === '' ? 'is empty' : 'has nothing before its caret';
  else if (WITHIN.has(chord) || (held === undefined && TAKING_OUT.has(chord))) state = 'was like that already';
  else return null;
  return { level: 'nothing', detail: `nothing to see, because the ${nameOf(field)} ${state}`, idle: true };
}

async function proveReaction(deed: Deed, target: Element | null, watching: Watching): Promise<Proof> {
  const { clock, before } = watching;
  const start = clock.now();
  const quiet = deed.do === 'press' && isQuiet(deed.keys);
  let seen = await reaction(watching, quiet && !mayAsk(deed.keys) ? 200 : REACTION_MS);
  const stands = async (): Promise<Proof | null> => (deed.do === 'click' && target ? proveStanding(deed.at, target, watching) : null);
  let standing = await stands();
  /** What lights up under the pointer, and what no longer does. */
  const lit = deed.do === 'click' && target ? [target.box, ...(watching.left ? [watching.left] : [])] : [];
  const pressed = target && PRESSABLE.has(target.role) ? target : null;
  const isOnlyLit = ({ cells, print, scene }: Seen, others = 0): boolean => (
    lit.length > 0 && countCells(outside(cells, print, lit)) <= others && !sceneNews(before.scene, scene, pressed));
  // A button lights up at once, and what it does may take a moment longer. One more cell is a caret.
  if (seen && !standing && pressed && isOnlyLit(seen, 1)) {
    const later = await reaction(watching, REACTION_MS - (clock.now() - start), lit, pressed);
    [seen, standing] = [later ?? await settle(watching, await watching.body.glance()), await stands()];
  }
  const chosen = seen && choice(deed.do === 'click' ? target : before.scene.focus, seen.scene.focus);
  if (chosen) return chosen;
  if (standing) return standing;
  if (deed.do === 'click' && target) {
    // Some click the name of a window first, to be sure that the keys go there. A button of that name could have been meant to do more.
    // "Documents – Files" is a window of "Files".
    const { title } = before.scene;
    const isThere = !seen && [title, title.split(/ [-–—] /).at(-1)!].some((name) => isExactly(target.name, name));
    const there = `the window ${inFront(before.scene)} is in front already`;
    if (isThere && !PRESSABLE.has(target.role)) return { level: 'shown', detail: there, idle: true };
    if (isThere) return { level: 'nothing', detail: `nothing on the screen changed; ${there}`, idle: true };
    if (!seen && target.focused && !PRESSABLE.has(target.role)) {
      return { level: 'reacted', detail: `the ${nameOf(target)} had the keyboard focus already, and nothing else changed`, idle: true };
    }
  }
  if (!seen) {
    const same = deed.do === 'press' ? asBefore(deed.keys, before.scene.focus) : null;
    if (same) return same;
    if (quiet) return { level: 'nothing', detail: 'nothing to see, which is usual for this key' };
    if (deed.do === 'scroll') return { level: 'nothing', detail: 'nothing moved; this may be the end of it, or the wrong place to scroll' };
    return { level: 'nothing', detail: 'nothing on the screen changed' };
  }
  if (isOnlyLit(seen)) {
    // A row goes dark when the pointer leaves it, and it also looks different with the flag that the button gave it.
    const isAlone = countCells(outside(seen.cells, seen.print, [target!.box])) < 2;
    return { level: 'reacted', detail: isAlone ? 'only the thing itself looks different, which may be no more than a highlight'
      : 'only the thing itself and what was clicked before it look different, which may be no more than a highlight' };
  }
  return { level: 'reacted', detail: sceneNews(before.scene, seen.scene) ?? 'the screen changed' };
}

async function proveTyping(text: string, watching: Watching): Promise<Proof> {
  const { body, clock, signal, before, restless } = watching;
  const start = clock.now();
  const limit = TYPED_MS + Math.min(3000, text.length);
  const longest = TYPED_MS + Math.min(LONGEST_TYPING_MS, 10 * text.length);
  const old = before.scene.focus;
  const isElsewhere = (now: Element): boolean => old !== null && !isSameThing(old, now);
  const isAsBefore = (now: Element): boolean => now.beforeCaret === old?.beforeCaret && now.value === old?.value && !isElsewhere(now);
  const changed = async (): Promise<number> => countCells(without(compare(before.print, await body.glance()), restless));
  /** The same field told its text before. When it leaves that out now, it is still busy with the words. */
  const hasTold = (now: Element | null): boolean => old !== null && now !== null && isSameThing(old, now) && holds(old, text) !== null;
  let field: Element | null = null;
  let isLate = false;
  let arrived: ReturnType<typeof holds> = null;
  let last = '';
  /** When the field looked different from the look before. A heavy editor takes its time with a long text. */
  let grewAt: number | null = null;
  for (;;) {
    const scene = await body.front();
    field = scene.focus;
    isLate = scene.late === true;
    arrived = holds(field, text);
    // A field that already held these words has got nothing when it is as it was.
    if (arrived && !isAsBefore(field!)) break;
    const now = clock.now();
    const there = JSON.stringify([field?.beforeCaret, field?.value]);
    if (there !== last && last !== '') grewAt = now;
    last = there;
    const isOver = grewAt === null ? now - start >= limit : now - grewAt >= TYPED_MS;
    const mayTell = arrived !== null || isBusy(scene, before.scene) || hasTold(field);
    if (isOver || now - start >= longest || (!mayTell && now - start >= 150)) break;
    if (text.endsWith('\n') && field && isAsBefore(field) && now - start >= SENT_MS && await changed() >= 2) break;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }

  if (arrived === null) {
    const isEntry = old !== null && ENTRIES.has(old.role) && (!field || ENTRIES.has(field.role));
    const nowhere = isEntry ? `the keyboard focus was on the ${nameOf(old)}, which is no text field` : '';
    const unread = isLate || hasTold(field) ? 'this program has not said yet what stands there' : 'this program does not let its text be read';
    // Only the picture can speak now.
    for (;;) {
      if (await changed() >= 1) {
        // Letters that are typed into a list lead to the entry that begins with them.
        const entry = isEntry ? (await body.front()).focus : null;
        if (entry && ENTRIES.has(entry.role) && entry.name !== old?.name) {
          return { level: isExactly(entry.name, text) ? 'shown' : 'reacted', detail: `the keyboard focus is now on: ${nameOf(entry)}` };
        }
        return { level: 'reacted', detail: `the screen changed, but ${nowhere || unread}; look whether it is there` };
      }
      if (clock.now() - start >= limit) break;
      await clock.sleep(LOOK_EVERY_MS, signal);
    }
    return { level: 'nothing', detail: `nothing on the screen changed; ${nowhere || 'probably no text field has the focus'}` };
  }

  const chosen = choice(old && { ...old, name: text.trim() }, field);
  if (chosen) return chosen;

  // Which field it was matters most: the name of a file can land in its text, and a letter in the line for the address.
  const place = `the ${nameOf(field!)}`;
  const there = plain(field!.beforeCaret || field!.value || '');
  const what = there === '' ? `${place} is empty` : `${place} holds "${there.slice(-120)}"`;
  if (isAsBefore(field!)) {
    // The same number once more. Nothing tells whether it was written anew, but it is there.
    if (signs(field!.value ?? '') === signs(text)) return { level: 'reacted', detail: `${what}, as it did before` };
    // A chat takes the words at the Enter, and then its field is as empty as it was.
    if (text.endsWith('\n') && await changed() >= 2) return { level: 'reacted', detail: `after the Enter, ${what}; look whether the text was taken` };
    return { level: 'nothing', detail: `the text did not arrive; ${what}` };
  }
  // Enter sends a message in one program, and only starts a new line in another. Tab and Enter lead to the next field of a form.
  if (/[\n\t]$/.test(text) && isElsewhere(field!)) return { level: 'reacted', detail: `after the ${text.endsWith('\n') ? 'Enter' : 'Tab'}, the keyboard focus is on ${place}` };
  if (text.endsWith('\n')) return { level: 'reacted', detail: `after the Enter, ${what}` };
  if (arrived === 'almost') return { level: 'reacted', detail: what };
  if (!arrived) {
    // On the way the text went on into another field, or its first line was sent.
    const isRest = there !== '' && signs(text).endsWith(signs(there)) && (isElsewhere(field!) || signs(text.split(/[\n\t]/).at(-1)!) === signs(there));
    if (isRest) return { level: 'reacted', detail: `${what}, the end of the text; look where the rest of it went` };
    return { level: 'failed', detail: `the text did not arrive as written; ${what}` };
  }
  const words = plain(text);
  const rest = there.endsWith(words) ? there.slice(0, there.length - words.length).trim() : '';
  return { level: 'shown', detail: `${place} holds the text${rest && `, behind "${rest.slice(-40)}"`}` };
}

async function proveOpening(what: string, watching: Watching): Promise<Proof> {
  const { body, clock, signal, before } = watching;
  const start = clock.now();
  const wanted = plain(what).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, '');
  const place = opening(what);
  /** It comes up in a window of its own. An address opens in the browser that may be in front already. */
  const isApp = place.kind === 'app' && place.address === null;
  const isIt = ({ app, title }: Scene): boolean => {
    const program = app.replace(/\.exe$/, '');
    // A page about Excel has that name in its title as well. The name of the program itself stands at the end.
    return sameName(wanted, isApp ? title.split(/\s[-–—|]\s/).at(-1)! : title) || sameName(wanted, program) || program === wanted.replace(/\s+/g, '');
  };
  for (;;) {
    const scene = await body.front();
    const isNew = scene.app !== before.scene.app || scene.window !== before.scene.window || (!isApp && calm(scene.title) !== calm(before.scene.title));
    if (isNew) {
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
