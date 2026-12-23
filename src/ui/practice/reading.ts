/**
 * Reads the desk the way a screen reader does: from the elements of the page,
 * and only what is really on top at its place. Nothing here knows the apps.
 */

import type { Box, Element as Named } from '../../core/types.ts';

/** An element as OpenDive describes it. The number is given later, for one look at a time. */
export type Described = Omit<Named, 'id'>;

const PRESSABLE = 'button, input, textarea, select, option, [role]';
/** These can hold more than they show. */
const HOLDERS = '[role=listbox], [role=tree], ul, article';

/** The kinds of elements in the words that OpenDive uses for Windows programs too. */
const KINDS: Readonly<Record<string, string>> = {
  button: 'button', textbox: 'edit', checkbox: 'check box', switch: 'check box', slider: 'slider',
  combobox: 'combo box', option: 'list item', treeitem: 'tree item', tab: 'tab', menuitem: 'menu item',
};
const ROLE_OF_TAG: Readonly<Record<string, string>> = { BUTTON: 'button', TEXTAREA: 'textbox', SELECT: 'combobox', OPTION: 'option' };
const ROLE_OF_INPUT: Readonly<Record<string, string>> = { range: 'slider', checkbox: 'checkbox' };

const BEFORE_CARET = 400;
const LONGEST_VALUE = 2000;

/** What can be pressed or scrolled, and with texts also what can only be read, in the order of the page. */
export function readElements(layers: readonly HTMLElement[], withTexts: boolean): Described[] {
  return layers.flatMap((layer) => [...layer.querySelectorAll<HTMLElement>(withTexts ? '*' : `${PRESSABLE}, ${HOLDERS}`)]
    .flatMap((element) => [describe(element) ?? (withTexts ? readText(element) : null) ?? [], openList(element) ?? []].flat()));
}

export function readUnder(x: number, y: number): Described | null {
  const element = pressableAround(document.elementFromPoint(x * innerWidth, y * innerHeight));
  return element && describe(element);
}

export function readFocus(): Described | null {
  return document.activeElement && describe(document.activeElement as HTMLElement);
}

/** The nearest thing one can press, from an element upwards. */
function pressableAround(element: Element | null): HTMLElement | null {
  while (element && !kindOf(element)) element = element.parentElement;
  return element as HTMLElement | null;
}

/** Words that stand right in this element, unless the name of what they belong to says them already. */
function readText(element: HTMLElement): Described | null {
  const text = oneLine([...element.childNodes].map((node) => (node instanceof Text ? node.data : '')).join(' '));
  if (text === '') return null;
  const owner = pressableAround(element) ?? (element.closest('label')?.control as HTMLElement | null | undefined);
  if (owner && nameOf(owner).includes(text)) return null;
  const box = visibleBox(element);
  return box && { role: 'text', name: text, box, enabled: true, focused: false, secret: false };
}

/** Null when it is nothing to press, or when nothing of it can be seen. */
function describe(element: HTMLElement): Described | null {
  const kind = kindOf(element);
  const more = kind || !element.matches(HOLDERS) ? null : moreOf(element);
  const role = kind ?? (more && (element.matches('article') ? 'pane' : 'list'));
  const box = role && visibleBox(element);
  if (!box) return null;
  const secret = element.matches('[type=password]');
  const focused = element === document.activeElement;
  const value = secret ? undefined : valueOf(element);
  const caret = focused && !secret ? caretOf(element) : null;
  return {
    role,
    name: more ? (element.getAttribute('aria-label') ?? '') : nameOf(element),
    box,
    ...(value === undefined ? {} : { value: value.slice(0, LONGEST_VALUE) }),
    ...(caret === null || value === undefined ? {} : { beforeCaret: value.slice(Math.max(0, caret - BEFORE_CARET), caret) }),
    ...(element.hasAttribute('aria-selected') ? { selected: element.getAttribute('aria-selected') === 'true' } : {}),
    ...(element instanceof HTMLSelectElement && element.matches(':open') ? { open: true } : {}),
    ...(more ? { more } : {}),
    enabled: !element.matches(':disabled'),
    focused,
    secret,
  };
}

/** The list a combo box has opened, when it goes on out of sight. Its frame is no element of the page, so its rows have to tell. */
function openList(element: HTMLElement): Described | null {
  if (!(element instanceof HTMLSelectElement) || !element.matches(':open')) return null;
  const boxes = [...element.options].filter((option) => !option.hidden).map(visibleBox);
  const seen = boxes.filter((box) => box !== null);
  const [first, last] = [seen[0], seen.at(-1)];
  const [above, below] = [boxes[0] === null, boxes.at(-1) === null];
  if (!first || !last || !(above || below)) return null;
  const box = { ...first, h: last.y + last.h - first.y };
  return { role: 'list', name: nameOf(element), box, more: above && below ? 'both' : below ? 'down' : 'up', enabled: true, focused: false, secret: false };
}

/** Where it goes on out of sight. */
function moreOf(element: HTMLElement): 'up' | 'down' | 'both' | null {
  if (!/auto|scroll/.test(getComputedStyle(element).overflowY)) return null;
  const above = element.scrollTop > 1;
  const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
  return above && below ? 'both' : below ? 'down' : above ? 'up' : null;
}

function kindOf(element: Element): string | null {
  const own = element instanceof HTMLInputElement ? (ROLE_OF_INPUT[element.type] ?? 'textbox') : ROLE_OF_TAG[element.tagName];
  return KINDS[element.getAttribute('role') ?? own ?? ''] ?? null;
}

function nameOf(element: HTMLElement): string {
  return oneLine(element.getAttribute('aria-label') ?? element.textContent);
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function valueOf(element: HTMLElement): string | undefined {
  if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.label ?? '';
  if (element instanceof HTMLInputElement && element.type === 'checkbox') return element.checked ? 'on' : 'off';
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : undefined;
}

function caretOf(element: HTMLElement): number | null {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.selectionEnd : null;
}

const COLUMNS = 5;
const ROWS = 3;

/**
 * The part of an element that is not covered, as parts of the page. A grid of
 * points is tried, because windows, menus and scrolled lists can hide any side.
 * The middle of the result can always be pressed.
 */
function visibleBox(element: Element): Box | null {
  const rect = element.getBoundingClientRect();
  const [left, top] = [Math.max(0, rect.left), Math.max(0, rect.top)];
  const width = (Math.min(innerWidth, rect.right) - left) / COLUMNS;
  const height = (Math.min(innerHeight, rect.bottom) - top) / ROWS;
  if (width <= 0 || height <= 0) return null;

  const onTop = (column: number, row: number): boolean =>
    element.contains(document.elementFromPoint(left + (column + 0.5) * width, top + (row + 0.5) * height));
  const cells: Array<{ column: number; row: number }> = [];
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) if (onTop(column, row)) cells.push({ column, row });
  }
  if (cells.length === 0) return null;

  const columns = cells.map((cell) => cell.column);
  const rows = cells.map((cell) => cell.row);
  let [first, last] = [{ column: Math.min(...columns), row: Math.min(...rows) }, { column: Math.max(...columns), row: Math.max(...rows) }];
  if (!onTop((first.column + last.column) / 2, (first.row + last.row) / 2)) first = last = cells[cells.length >> 1]!;
  return {
    x: (left + first.column * width) / innerWidth,
    y: (top + first.row * height) / innerHeight,
    w: ((last.column - first.column + 1) * width) / innerWidth,
    h: ((last.row - first.row + 1) * height) / innerHeight,
  };
}
