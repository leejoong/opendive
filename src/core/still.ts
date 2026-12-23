/**
 * Is what the brain chose still what stands there?
 *
 * Between its look and our step the screen can change, and a name at the right
 * place is no proof. In a list that has moved up by one row, every "Delete"
 * finds another "Delete" in its place, and the button itself looks as before.
 * What gives it away is its company: the name of the row it belongs to stands
 * somewhere else now. Where a program does not tell such names, the picture
 * beside the button has to do.
 */

import type { Aim } from './aim.ts';
import { changedNear, countCells, isExactly, plain, sameName } from './proof.ts';
import type { Box, Element, Fingerprint, Spot } from './types.ts';

/**
 *   same     nothing speaks against it
 *   unsure   something beside it looks different, and nobody can say what. Enough for a step that does no harm
 *   changed  it looks different there, or stands among other things
 *   other    something else has taken its place, and would get what was meant for it
 */
export type Standing = 'same' | 'unsure' | 'changed' | 'other';

/** Where the picture looks different. */
export interface Stir {
  near: boolean;
  /** At the same height, where the rest of a row is. */
  beside: boolean;
  /** Enough for a list to have moved: much of the screen, or a single digit at the same height. */
  anywhere: boolean;
}

/** From this part of the picture on, something may have moved. */
const MUCH = 0.005;
/** So many names on either side of a thing are looked at, and so far away in the list. */
const NEIGHBOURS = 2;
const REACH = 10;
/** Things that move together keep their distance, to about four pixels. */
const SLACK = 0.004;

/** These hold other things. That one is still there says nothing about what is in it. */
const HOLDERS = new Set(['document', 'custom', 'pane', 'group', 'window', 'list', 'table', 'grid', 'tree', 'image', 'tabs', 'tool bar']);
/** Their names change when they stand for something else. The names of buttons also change with what they do. */
const CONTENTS = new Set(['link', 'list item', 'tree item', 'row', 'text']);
/** One of these beside a thing says what the thing belongs to. */
const TELLING = new Set([...CONTENTS, 'edit', 'combo box', 'spinner']);

const isIn = ({ x, y }: Spot, box: Box): boolean => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
const isLike = (a: Element, b: Element): boolean => a.role === b.role && plain(a.name) === plain(b.name);
export const isSolid = (one: Element | null): one is Element => one !== null && !HOLDERS.has(one.role);

/** What changed in the boxes we have clicked or typed into was our own doing. */
export function stirAround(cells: Uint8Array, print: Fingerprint, at: Spot, ours: readonly Box[]): Stir {
  const [col, row] = [1 / print.cols, 1 / print.rows];
  // Up to their edges.
  const known = ours.map(({ x, y, w, h }) => ({ x: x - col, y: y - row, w: w + 2 * col, h: h + 2 * row }));
  const line = Math.min(print.rows - 1, Math.floor(at.y * print.rows));
  let beside = 0;
  for (let i = 0; i < print.cols; i++) {
    if (cells[line * print.cols + i] && !known.some((box) => isIn({ x: (i + 0.5) * col, y: (line + 0.5) * row }, box))) beside++;
  }
  // A single cell may be a caret or the edge of a shadow.
  return { near: changedNear(cells, print, at), beside: beside >= 2, anywhere: beside > 0 || countCells(cells) >= Math.max(2, cells.length * MUCH) };
}

/** Holds the place on the old list against the new one. `there` is what the program says is under the spot. */
export function standing({ at, element: known, label }: Aim, there: Element | null, then: readonly Element[], now: readonly Element[], stir: Stir): Standing {
  const isCalledSo = there !== null && isMeant(label, known, there, now);
  // A window or a menu has come up in front of it. The list may go on telling what is behind.
  const isCovered = stir.near && there !== null && !isCalledSo && !then.some((one) => isLike(one, there));
  if (isSolid(known) && !isCovered) {
    const same = smallest(now.filter((one) => isLike(one, known) && isIn(at, one.box)));
    if (same || (there && isSame(known, there))) {
      const isOneOfMany = [then, now].some((list) => list.filter((one) => isLike(one, known)).length > 1);
      const keeps = same && keepsCompany(then, known, now, same, isOneOfMany);
      if (keeps) return 'same';
      if (keeps === false) return isOneOfMany ? 'other' : 'changed';
      if (isOneOfMany) return stir.near || stir.beside ? 'other' : 'same';
      return stir.beside ? 'unsure' : 'same';
    }
  }
  if (isSolid(there) && isCalledSo) return now.filter((one) => isLike(one, there)).length > 1 ? 'other' : 'same';
  // It looks as before, and there is no list on which it is missing.
  if (!stir.near && !(isSolid(known) && now.length > 0)) return stir.beside ? 'unsure' : 'same';
  return label !== '' && isSolid(there) && there.name !== '' ? 'other' : 'changed';
}

/** Whether the names around it still stand around it. Null when there are none that tell. */
function keepsCompany(then: readonly Element[], known: Element, now: readonly Element[], same: Element, isOneOfMany: boolean): boolean | null {
  const [dx, dy] = [same.box.x - known.box.x, same.box.y - known.box.y];
  const hasComeAlong = (before: Element, after: Element): boolean => (
    Math.abs(after.box.x - before.box.x - dx) <= SLACK && Math.abs(after.box.y - before.box.y - dy) <= SLACK
  );
  const company = neighboursOf(then, known).map((one) => {
    const { x, y, w, h } = one.box;
    const found = now.filter((other) => isLike(one, other));
    const isAlong = found.some((other) => hasComeAlong(one, other));
    const place = { x: x + w / 2 + dx, y: y + h / 2 + dy };
    const isReplaced = CONTENTS.has(one.role) && now.some((other) => other.role === one.role && isIn(place, other.box));
    return {
      isBeside: y < known.box.y + known.box.h && known.box.y < y + h,
      isAlong,
      hasLeft: !isAlong && (found.length > 0 || isReplaced),
      tells: TELLING.has(one.role),
    };
  });
  const beside = company.filter(({ isBeside }) => isBeside);
  // The name of its own row is the best witness.
  if (beside.some(({ isAlong, tells }) => isAlong && tells)) return true;
  if (beside.some(({ hasLeft }) => hasLeft)) return false;
  // A list that moves next to a tool bar takes nothing away from its buttons.
  if (company.some(({ hasLeft }) => hasLeft) && (isOneOfMany || !beside.some(({ isAlong }) => isAlong))) return false;
  return null;
}

/** The names next to a thing, as far as they are there only once. What every row has tells nothing, and a number alone may be a clock. */
function neighboursOf(elements: readonly Element[], thing: Element): Element[] {
  const from = elements.indexOf(thing);
  if (from < 0) return [];
  const tells = (one: Element): boolean => /\p{L}.*\p{L}/su.test(one.name) && elements.filter((other) => isLike(one, other)).length === 1;
  return [elements.slice(Math.max(0, from - REACH), from).reverse(), elements.slice(from + 1, from + 1 + REACH)]
    .flatMap((side) => side.filter(tells).slice(0, NEIGHBOURS));
}

/** Is it what the brain spoke of? "Team chat" is also "Team chat, 18 unread", but where "Reply" was, "Reply all" is something else. */
function isMeant(label: string, known: Element | null, there: Element, now: readonly Element[]): boolean {
  if (isExactly(label, there.name)) return true;
  if (known && isExactly(label, known.name)) return false;
  return sameName(label, there.name) && now.filter(({ name }) => sameName(label, name)).length < 2;
}

/** Is this the element from the list? Without a name, only its kind and its place can tell. */
function isSame(listed: Element, there: Element): boolean {
  if (!isLike(listed, there)) return false;
  return listed.name !== '' || (Math.abs(listed.box.x - there.box.x) < 0.003 && Math.abs(listed.box.y - there.box.y) < 0.003);
}

/** The same thing in another list. */
export function findAgain({ at, element }: Aim, elements: readonly Element[]): Element | null {
  return smallest(elements.filter((one) => isIn(at, one.box) && (element ? isLike(one, element) : isSolid(one))));
}

function smallest(elements: readonly Element[]): Element | null {
  return elements.reduce<Element | null>((best, one) => (best && best.box.w * best.box.h <= one.box.w * one.box.h ? best : one), null);
}
