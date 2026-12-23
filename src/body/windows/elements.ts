/**
 * What UI Automation tells about an element, and the same in the words that a
 * model gets. Pure, so that it can be tested without Windows.
 */

import type { PixelBox } from '../../core/masks.ts';
import type { Element } from '../../core/types.ts';
import { toBox, type PixelRect } from './places.ts';

export const ROLES: Readonly<Record<number, string>> = {
  50000: 'button', 50001: 'calendar', 50002: 'check box', 50003: 'combo box', 50004: 'edit', 50005: 'link',
  50006: 'image', 50007: 'list item', 50008: 'list', 50009: 'menu', 50010: 'menu bar', 50011: 'menu item',
  50012: 'progress bar', 50013: 'radio button', 50014: 'scroll bar', 50015: 'slider', 50016: 'spinner',
  50017: 'status bar', 50018: 'tabs', 50019: 'tab', 50020: 'text', 50021: 'tool bar', 50022: 'tooltip',
  50023: 'tree', 50024: 'tree item', 50025: 'custom', 50026: 'group', 50027: 'thumb', 50028: 'grid',
  50029: 'row', 50030: 'document', 50031: 'split button', 50032: 'window', 50033: 'pane', 50034: 'header',
  50035: 'column header', 50036: 'table', 50037: 'title bar', 50038: 'separator',
};

export const BUTTON = 50000;
export const SCROLL_BAR = 50014;
export const TEXT = 50020;
/** The rows of the file manager and of the dialogs for files, and what stands in their columns: date, kind and size. */
export const FILE = 'UIItem';
export const DETAIL = 'UIProperty';

/** Kinds a person would click or type into. The rest is scenery. */
export const USEFUL: ReadonlySet<number> = new Set([
  50000, 50002, 50003, 50004, 50005, 50007, 50011, 50013, 50015, 50016, 50019, 50024, 50029, 50030, 50031, 50035,
]);

/** Kinds that can hold more than they show. */
export const CAN_SCROLL: ReadonlySet<number> = new Set([50008, 50009, 50018, 50023, 50025, 50026, 50028, 50030, 50032, 50033, 50036]);

/** The arrows of a scroll bar and the room between them. They are in every older program, and nobody needs them to scroll. */
export const isPartOfBar = (type: number, { left, top, right, bottom }: PixelBox, bar: PixelBox | null): boolean =>
  type === BUTTON && bar !== null && left >= bar.left && top >= bar.top && right <= bar.right && bottom <= bar.bottom;

export interface RawElement extends PixelBox {
  type: number;
  name: string;
  value: string;
  enabled: boolean;
  focused: boolean;
  focusable: boolean;
  secret: boolean;
  offscreen: boolean;
  pid: number;
  className: string;
  /** Up to 400 characters right in front of the caret, for the focused element only. */
  beforeCaret?: string;
  /** For a file: what stands in its other columns. */
  details?: string[];

  // How it stands. Null where the program has nothing to say about it.

  /** 0 off, 1 on, 2 something in between. */
  toggled: number | null;
  selected: number | null;
  /** 0 closed, 1 open, 2 partly open, 3 without anything to open. */
  unfolded: number | null;
  /** Where a slider stands. */
  position: number | null;
  /** How far down it is scrolled, from 0 to 100. Null when there is nothing to scroll. */
  scrolled: number | null;
}

/** That these are closed goes without saying. */
const CLOSED_AS_A_RULE = new Set(['combo box', 'menu item', 'split button']);
const MEASURES = new Set(['slider', 'spinner', 'progress bar', 'scroll bar']);

export function toElement(raw: RawElement, id: number, display: PixelRect): Element {
  const role = ROLES[raw.type] ?? 'custom';
  const value = withoutMarks(raw.details?.join(', ') ?? valueOf(raw, role)).slice(0, 2000);
  const open = raw.unfolded === null || raw.unfolded > 2 ? null : raw.unfolded > 0;
  return {
    id,
    role,
    name: withoutMarks(raw.name).trim().slice(0, 500),
    box: toBox(raw, display),
    ...(value === '' ? {} : { value }),
    ...(raw.beforeCaret === undefined ? {} : { beforeCaret: raw.beforeCaret }),
    ...(raw.selected === null ? {} : { selected: raw.selected !== 0 }),
    ...(open === null || (!open && CLOSED_AS_A_RULE.has(role)) ? {} : { open }),
    ...(raw.scrolled === null ? {} : { more: raw.scrolled <= 0.5 ? 'down' : raw.scrolled >= 99.5 ? 'up' : 'both' }),
    enabled: raw.enabled,
    focused: raw.focused,
    secret: raw.secret,
  };
}

/** Windows puts signs that nobody sees around dates and names of folders, for languages that are written from right to left. */
const withoutMarks = (text: string): string => text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

function valueOf({ secret, toggled, value, position }: RawElement, role: string): string {
  if (secret) return '';
  if (toggled !== null) return ['off', 'on', 'partly on'][toggled] ?? '';
  if (value === '' && position !== null && MEASURES.has(role)) return String(Math.round(position * 100) / 100);
  return value;
}
