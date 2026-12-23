/**
 * Reads what programs tell screen readers: names, kinds and places of buttons
 * and fields, how switches and lists stand, and the text in front of the caret.
 * This is UI Automation, a COM
 * interface, called here through its function tables.
 *
 * All wanted properties are fetched in one go with a cache request. Asking for
 * them one by one costs a trip to the other program each time.
 *
 * Everything here blocks, so it only runs on the reader thread (reader.ts).
 */

import koffi, { type TypeObject } from 'koffi';
import type { PixelBox } from '../../core/masks.ts';
import { CAN_SCROLL, DETAIL, FILE, isPartOfBar, SCROLL_BAR, TEXT, USEFUL, type RawElement } from './elements.ts';
import { POINT } from './native.ts';
import { choose, type Pixel } from './places.ts';

const ole32 = koffi.load('ole32.dll');
const oleaut32 = koffi.load('oleaut32.dll');

const CoInitializeEx = ole32.func('CoInitializeEx', 'int32', ['void *', 'uint32']);
const CoCreateInstance = ole32.func('CoCreateInstance', 'int32', ['void *', 'void *', 'uint32', 'void *', 'void *']);
const SysStringLen = oleaut32.func('SysStringLen', 'uint32', ['void *']);
const SysFreeString = oleaut32.func('SysFreeString', 'void', ['void *']);
const VariantClear = oleaut32.func('VariantClear', 'int32', ['void *']);

const VARIANT = koffi.struct('OD_VARIANT', {
  vt: 'uint16', r1: 'uint16', r2: 'uint16', r3: 'uint16', a: 'int64', b: 'int64',
});

type Pointer = bigint;

/** Shapes of the methods used below. The first argument is always the object itself. */
const shape = {
  bare: koffi.proto('OD_bare', 'int32', ['void *']),
  out: koffi.proto('OD_out', 'int32', ['void *', 'void *']),
  int: koffi.proto('OD_int', 'int32', ['void *', 'int32']),
  intOut: koffi.proto('OD_int_out', 'int32', ['void *', 'int32', 'void *']),
  intIntOut: koffi.proto('OD_int_int_out', 'int32', ['void *', 'int32', 'int32', 'void *']),
  pointerOut: koffi.proto('OD_pointer_out', 'int32', ['void *', 'void *', 'void *']),
  pointerPointerOut: koffi.proto('OD_pointer_pointer_out', 'int32', ['void *', 'void *', 'void *', 'void *']),
  handleCacheOut: koffi.proto('OD_handle_cache_out', 'int32', ['void *', 'intptr', 'void *', 'void *']),
  pointCacheOut: koffi.proto('OD_point_cache_out', 'int32', ['void *', POINT, 'void *', 'void *']),
  find: koffi.proto('OD_find', 'int32', ['void *', 'int32', 'void *', 'void *', 'void *']),
  propertyCondition: koffi.proto('OD_property_condition', 'int32', ['void *', 'int32', VARIANT, 'void *']),
  pattern: koffi.proto('OD_pattern', 'int32', ['void *', 'int32', 'void *', 'void *']),
  moveEnd: koffi.proto('OD_move_end', 'int32', ['void *', 'int32', 'int32', 'int32', 'void *']),
};

function method(object: Pointer, slot: number): Pointer {
  const table = koffi.decode(object, 'void *') as Pointer;
  return koffi.decode(table, slot * 8, 'void *') as Pointer;
}

function invoke(object: Pointer, slot: number, type: TypeObject, ...args: unknown[]): number {
  // A missing argument would make Windows write to a random place in memory.
  if (args.length + 1 !== type.proto!.arguments.length) throw new Error(`wrong number of arguments for slot ${slot}`);
  return koffi.call(method(object, slot), type, object, ...args) as number;
}

const ok = (hresult: number): boolean => hresult >= 0;

function guid(text: string): Buffer {
  const hex = text.replace(/-/g, '');
  const bytes = Buffer.from(hex, 'hex');
  return Buffer.concat([bytes.subarray(0, 4).reverse(), bytes.subarray(4, 6).reverse(), bytes.subarray(6, 8).reverse(), bytes.subarray(8)]);
}

const TIMEOUT = 0x80131505 | 0;

/** Runs a method that hands back an object, and returns null when it does not. A program that has hung is not the same as one that has nothing. */
function fetchObject(call: (out: Buffer) => number, isQuestion = false): Pointer | null {
  const out = Buffer.alloc(8);
  const result = call(out);
  if (isQuestion && result === TIMEOUT) throw new Error('the program did not answer');
  if (!ok(result)) return null;
  const pointer = out.readBigUInt64LE(0);
  return pointer === 0n ? null : pointer;
}

function release(object: Pointer | null): void {
  if (object) invoke(object, 2, shape.bare);
}

function fetchText(object: Pointer, slot: number): string {
  const out = Buffer.alloc(8);
  if (!ok(invoke(object, slot, shape.out, out))) return '';
  return takeBstr(out.readBigUInt64LE(0));
}

function takeBstr(pointer: Pointer): string {
  if (pointer === 0n) return '';
  const length = SysStringLen(pointer) as number;
  const text = length === 0 ? '' : (koffi.decode.string16(pointer, length) as string);
  SysFreeString(pointer);
  return text;
}

const scratch = Buffer.alloc(16);

function fetchInt(object: Pointer, slot: number): number {
  scratch.fill(0);
  return ok(invoke(object, slot, shape.out, scratch)) ? scratch.readInt32LE(0) : 0;
}

/** Slots in the function tables, from UIAutomationClient.h of the Windows 11 SDK. */
const AUTOMATION = {
  elementFromHandle: 10, elementFromPoint: 11, focusedElement: 12, controlViewWalker: 14, controlViewCondition: 18,
  createCacheRequest: 20, createPropertyCondition: 23, createAndCondition: 25,
  // IUIAutomation2
  putAutoSetFocus: 59, putConnectionTimeout: 61, putTransactionTimeout: 63,
};
const ELEMENT = {
  findAll: 8, cachedPropertyValueEx: 13, patternAs: 14,
  controlType: 53, name: 55, focused: 58, focusable: 59, enabled: 60, automationId: 61, className: 62,
  password: 67, offscreen: 70, rectangle: 75, processId: 52,
};
const PROPERTY = {
  rectangle: 30001, processId: 30002, controlType: 30003, name: 30005, focused: 30008, focusable: 30009,
  enabled: 30010, automationId: 30011, className: 30012, password: 30019, offscreen: 30022, value: 30045,
  position: 30047, scrolled: 30055, scrolls: 30058, unfolded: 30070, selected: 30079, toggled: 30086,
};
const PATTERN = { value: 10002, text: 10014 };
const TREE_CHILDREN = 2;
const TREE_DESCENDANTS = 4;
const EDIT = 50004;
const VT_I4 = 3;
const VT_R8 = 5;
const VT_BSTR = 8;
const VT_BOOL = 11;

function placeOf(element: Pointer): PixelBox {
  scratch.fill(0);
  invoke(element, ELEMENT.rectangle, shape.out, scratch);
  const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => scratch.readInt32LE(at)) as [number, number, number, number];
  return { left, top, right, bottom };
}

export class Automation {
  private readonly uia: Pointer;
  private readonly cache: Pointer;
  private readonly onScreen: Pointer;
  private readonly walker: Pointer | null;

  constructor() {
    const COINIT_MULTITHREADED = 0;
    CoInitializeEx(null, COINIT_MULTITHREADED);
    const CUIAutomation8 = guid('e22ad333-b25f-460c-83d0-0581107395c9');
    const IUIAutomation2 = guid('34723aff-0c9d-49d0-9896-7ab52df8cd8a');
    const CLSCTX_INPROC_SERVER = 1;
    const uia = fetchObject((out) => CoCreateInstance(CUIAutomation8, null, CLSCTX_INPROC_SERVER, IUIAutomation2, out) as number);
    if (!uia) throw new Error('UI Automation is not available');
    this.uia = uia;

    // Reading must never move the focus, and a frozen program must not freeze us.
    invoke(uia, AUTOMATION.putAutoSetFocus, shape.int, 0);
    invoke(uia, AUTOMATION.putConnectionTimeout, shape.int, 500);
    invoke(uia, AUTOMATION.putTransactionTimeout, shape.int, 3000);

    const cache = fetchObject((out) => invoke(uia, AUTOMATION.createCacheRequest, shape.out, out));
    if (!cache) throw new Error('UI Automation did not give a cache request');
    this.cache = cache;
    for (const id of Object.values(PROPERTY)) invoke(cache, 3, shape.int, id);

    const control = fetchObject((out) => invoke(uia, AUTOMATION.controlViewCondition, shape.out, out));
    const visible = fetchObject((out) => invoke(uia, AUTOMATION.createPropertyCondition, shape.propertyCondition,
      PROPERTY.offscreen, { vt: VT_BOOL, r1: 0, r2: 0, r3: 0, a: 0, b: 0 }, out));
    const both = control && visible
      ? fetchObject((out) => invoke(uia, AUTOMATION.createAndCondition, shape.pointerPointerOut, control, visible, out))
      : null;
    if (!both) throw new Error('UI Automation did not give a condition');
    this.onScreen = both;
    this.walker = fetchObject((out) => invoke(uia, AUTOMATION.controlViewWalker, shape.out, out));
  }

  /**
   * Everything clickable in a window that is on the screen, in the order the
   * program lists it. With texts, also what can only be read. With a spot, only
   * what is far away from it can be missing.
   */
  elements(window: number, limit: number, withTexts: boolean, near: Pixel | null): { list: RawElement[]; complete: boolean } {
    const root = fetchObject((out) => invoke(this.uia, AUTOMATION.elementFromHandle, shape.handleCacheOut, window, this.cache, out));
    if (!root) return { list: [], complete: false };
    try {
      const found = fetchObject((out) => invoke(root, ELEMENT.findAll, shape.find, TREE_DESCENDANTS, this.onScreen, this.cache, out));
      if (!found) return { list: [], complete: false };
      try {
        const useful: Array<{ element: Pointer; details: string[] } & PixelBox> = [];
        let bar: PixelBox | null = null;
        for (let i = 0, count = fetchInt(found, 3); i < count; i++) {
          const element = fetchObject((out) => invoke(found, 4, shape.intOut, i, out));
          if (!element) continue;
          const type = fetchInt(element, ELEMENT.controlType);
          if (type === EDIT && this.isDetail(element)) {
            // One line for a file, not five. Its columns come right behind it.
            useful.at(-1)?.details.push(this.valueOf(element));
            release(element);
            continue;
          }
          const place = placeOf(element);
          if (type === SCROLL_BAR) bar = place;
          // Of what holds other things, only the lists that go on count: the model has to know that there is more.
          const counts = (USEFUL.has(type) && !isPartOfBar(type, place, bar)) || (withTexts && type === TEXT) || (CAN_SCROLL.has(type) && this.property(element, PROPERTY.scrolls) === 1);
          if (counts) useful.push({ element, details: [], ...place });
          else release(element);
        }
        try {
          return {
            list: choose(useful, limit, near).map((i) => this.describe(useful[i]!.element, useful[i]!.details)),
            complete: near !== null || useful.length <= limit,
          };
        } finally {
          for (const { element } of useful) release(element);
        }
      } finally {
        release(found);
      }
    } finally {
      release(root);
    }
  }

  focused(): RawElement | null {
    const element = fetchObject((out) => invoke(this.uia, AUTOMATION.focusedElement, shape.pointerOut, this.cache, out), true);
    if (!element) return null;
    try {
      const raw = this.describe(element, this.detailsOf(element));
      if (!raw.secret) {
        const text = this.beforeCaret(element);
        if (text !== null) raw.beforeCaret = text;
      }
      return raw;
    } finally {
      release(element);
    }
  }

  /**
   * The element under a pixel. Programs often answer with the innermost piece,
   * the words inside a button or the column with the name of a file, so this
   * climbs to the nearest thing one can press.
   */
  under(x: number, y: number): RawElement | null {
    let element = fetchObject((out) => invoke(this.uia, AUTOMATION.elementFromPoint, shape.pointCacheOut, { x, y }, this.cache, out), true);
    if (!element) return null;
    const first = this.describe(element);
    let best = first;
    const isPiece = ({ type, className }: RawElement): boolean => !USEFUL.has(type) || className === DETAIL;
    for (let climbs = 0; climbs < 4 && isPiece(best) && this.walker; climbs++) {
      const child: Pointer = element!;
      const parent = fetchObject((out) => invoke(this.walker!, 9, shape.pointerPointerOut, child, this.cache, out));
      release(child);
      element = parent;
      if (!element) break;
      best = this.describe(element, this.detailsOf(element));
    }
    release(element);
    return isPiece(best) ? first : best;
  }

  private readonly isDetail = (element: Pointer): boolean => fetchText(element, ELEMENT.className) === DETAIL;
  private readonly valueOf = (element: Pointer): string => String(this.property(element, PROPERTY.value) ?? '');

  /** What the file manager says about a file besides its name. */
  private detailsOf(file: Pointer): string[] {
    if (fetchText(file, ELEMENT.className) !== FILE) return [];
    const found = fetchObject((out) => invoke(file, ELEMENT.findAll, shape.find, TREE_CHILDREN, this.onScreen, this.cache, out));
    if (!found) return [];
    const details: string[] = [];
    for (let i = 0, count = fetchInt(found, 3); i < count; i++) {
      const element = fetchObject((out) => invoke(found, 4, shape.intOut, i, out));
      if (element && this.isDetail(element)) details.push(this.valueOf(element));
      release(element);
    }
    release(found);
    return details;
  }

  private describe(element: Pointer, details: readonly string[] = []): RawElement {
    const secret = fetchInt(element, ELEMENT.password) !== 0;
    const name = fetchText(element, ELEMENT.name);
    const others = details.filter((detail) => detail !== '' && detail !== name);
    return {
      type: fetchInt(element, ELEMENT.controlType),
      name,
      ...placeOf(element),
      value: secret ? '' : this.valueOf(element),
      ...(others.length > 0 ? { details: others } : {}),
      enabled: fetchInt(element, ELEMENT.enabled) !== 0,
      focused: fetchInt(element, ELEMENT.focused) !== 0,
      focusable: fetchInt(element, ELEMENT.focusable) !== 0,
      secret,
      offscreen: fetchInt(element, ELEMENT.offscreen) !== 0,
      pid: fetchInt(element, ELEMENT.processId),
      className: fetchText(element, ELEMENT.className),
      toggled: this.numberOf(element, PROPERTY.toggled),
      selected: this.numberOf(element, PROPERTY.selected),
      unfolded: this.numberOf(element, PROPERTY.unfolded),
      position: this.numberOf(element, PROPERTY.position),
      scrolled: this.property(element, PROPERTY.scrolls) === 1 ? this.numberOf(element, PROPERTY.scrolled) : null,
    };
  }

  private numberOf(element: Pointer, property: number): number | null {
    const value = this.property(element, property);
    return typeof value === 'number' ? value : null;
  }

  /** Null when the element has no such property. Left to itself, Windows would give a default that looks like an answer. */
  private property(element: Pointer, property: number): number | string | null {
    const IGNORE_DEFAULT = 1;
    const variant = Buffer.alloc(24);
    if (!ok(invoke(element, ELEMENT.cachedPropertyValueEx, shape.intIntOut, property, IGNORE_DEFAULT, variant))) return null;
    switch (variant.readUInt16LE(0)) {
      case VT_I4: return variant.readInt32LE(8);
      case VT_R8: return variant.readDoubleLE(8);
      case VT_BOOL: return variant.readInt16LE(8) === 0 ? 0 : 1;
      case VT_BSTR: return takeBstr(variant.readBigUInt64LE(8));
      default: VariantClear(variant); return null;
    }
  }

  /**
   * The words right in front of the caret. After typing, this is the one place
   * where the text has to be, however long the document is.
   */
  private beforeCaret(element: Pointer): string | null {
    const IUIAutomationTextPattern = guid('32eba289-3583-42c9-9c59-3b6d9a1e9b6a');
    const pattern = fetchObject((out) => invoke(element, ELEMENT.patternAs, shape.pattern, PATTERN.text, IUIAutomationTextPattern, out));
    if (!pattern) return null;
    try {
      const ranges = fetchObject((out) => invoke(pattern, 5, shape.out, out));
      if (!ranges) return null;
      try {
        if (fetchInt(ranges, 3) < 1) return null;
        const range = fetchObject((out) => invoke(ranges, 4, shape.intOut, 0, out));
        if (!range) return null;
        try {
          const START = 0;
          const CHARACTER = 0;
          const LENGTH = 400;
          if (!ok(invoke(range, 14, shape.moveEnd, START, CHARACTER, -LENGTH, scratch))) return null;
          const out = Buffer.alloc(8);
          if (!ok(invoke(range, 12, shape.intOut, LENGTH * 2, out))) return null;
          return takeBstr(out.readBigUInt64LE(0));
        } finally {
          release(range);
        }
      } finally {
        release(ranges);
      }
    } finally {
      release(pattern);
    }
  }
}
