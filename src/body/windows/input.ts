/**
 * Builds the byte records that Windows' SendInput takes. Pure functions: the
 * bytes can be checked in a test without moving anybody's mouse.
 *
 * INPUT is 40 bytes on 64-bit Windows, x64 and arm64 alike:
 *   0 type · 8 the MOUSEINPUT or KEYBDINPUT record
 */

import type { Button } from '../../core/types.ts';
import type { PixelRect } from './places.ts';

/**
 * Written into every event we send. The guard reads it back and so knows our
 * own input from the person's. The value itself means nothing.
 */
export const STAMP = 0x4f_44_49_56;

export const INPUT_SIZE = 40;

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;

const MOUSEEVENTF_MOVE = 0x0001;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;

const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;

/** Where these two keys are on every keyboard. Some programs, remote desktops for instance, read the place and not the key. */
const SCAN = { enter: 0x1c, tab: 0x0f };

export const WHEEL_NOTCH = 120;

const BUTTON_FLAGS: Record<Button, { down: number; up: number }> = {
  left: { down: 0x0002, up: 0x0004 },
  right: { down: 0x0008, up: 0x0010 },
  middle: { down: 0x0020, up: 0x0040 },
};

function mouse(dx: number, dy: number, data: number, flags: number): Buffer {
  const record = Buffer.alloc(INPUT_SIZE);
  record.writeUInt32LE(INPUT_MOUSE, 0);
  record.writeInt32LE(dx, 8);
  record.writeInt32LE(dy, 12);
  record.writeInt32LE(data, 16);
  record.writeUInt32LE(flags, 20);
  record.writeBigUInt64LE(BigInt(STAMP), 32);
  return record;
}

/** An event that does nothing. Windows still counts it as input from us. */
export function nothing(): Buffer {
  return mouse(0, 0, 0, 0);
}

function keyboard(vk: number, scan: number, flags: number): Buffer {
  const record = Buffer.alloc(INPUT_SIZE);
  record.writeUInt32LE(INPUT_KEYBOARD, 0);
  record.writeUInt16LE(vk, 8);
  record.writeUInt16LE(scan, 10);
  record.writeUInt32LE(flags, 12);
  record.writeBigUInt64LE(BigInt(STAMP), 24);
  return record;
}

/**
 * Windows spreads 0..65535 over the desktop and rounds down when it maps back,
 * so the value is rounded up here to land on exactly the pixel that was asked.
 */
export function toAbsolute(pixel: number, start: number, size: number): number {
  return Math.ceil(((pixel - start) * 65536) / size);
}

export function moveTo(x: number, y: number, desktop: PixelRect): Buffer {
  return mouse(
    toAbsolute(x, desktop.left, desktop.width),
    toAbsolute(y, desktop.top, desktop.height),
    0,
    MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
  );
}

export function button(which: Button, down: boolean): Buffer {
  return mouse(0, 0, 0, down ? BUTTON_FLAGS[which].down : BUTTON_FLAGS[which].up);
}

/** Positive notches scroll up, or right when horizontal. */
export function wheel(notches: number, horizontal: boolean): Buffer {
  return mouse(0, 0, Math.round(notches * WHEEL_NOTCH), horizontal ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL);
}

export function key(vk: number, down: boolean, scan = 0): Buffer {
  const flags = (EXTENDED.has(vk) ? KEYEVENTF_EXTENDEDKEY : 0) | (down ? 0 : KEYEVENTF_KEYUP);
  return keyboard(vk, scan, flags);
}

/** One UTF-16 unit, sent as a character and not as a key of some layout. */
export function unicode(unit: number, down: boolean): Buffer {
  return keyboard(0, unit, KEYEVENTF_UNICODE | (down ? 0 : KEYEVENTF_KEYUP));
}

/**
 * Text as a list of key strokes. Hangul, emoji and anything else go through as
 * characters, so the keyboard layout and the input method do not matter. A line
 * break and a tab have to be real keys: many programs ignore them as characters.
 */
export function strokes(text: string): Buffer[] {
  const out: Buffer[] = [];
  const clean = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < clean.length; i++) {
    const unit = clean.charCodeAt(i);
    if (unit === 0x0a) out.push(Buffer.concat([key(VK.enter!, true, SCAN.enter), key(VK.enter!, false, SCAN.enter)]));
    else if (unit === 0x09) out.push(Buffer.concat([key(VK.tab!, true, SCAN.tab), key(VK.tab!, false, SCAN.tab)]));
    else if (unit < 0x20 || unit === 0x7f) continue;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < clean.length) {
      // Both halves of an emoji go in one batch, or it arrives broken.
      const low = clean.charCodeAt(++i);
      out.push(Buffer.concat([unicode(unit, true), unicode(low, true), unicode(unit, false), unicode(low, false)]));
    } else out.push(Buffer.concat([unicode(unit, true), unicode(unit, false)]));
  }
  return out;
}

const names: Record<string, number> = {
  backspace: 0x08, tab: 0x09, enter: 0x0d, shift: 0x10, ctrl: 0x11, alt: 0x12, pause: 0x13,
  capslock: 0x14, hangul: 0x15, hanja: 0x19, esc: 0x1b, space: 0x20, pageup: 0x21, pagedown: 0x22,
  end: 0x23, home: 0x24, left: 0x25, up: 0x26, right: 0x27, down: 0x28, printscreen: 0x2c,
  insert: 0x2d, delete: 0x2e, win: 0x5b, menu: 0x5d, numlock: 0x90, scrolllock: 0x91,
  ';': 0xba, '=': 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe, '/': 0xbf, '`': 0xc0,
  '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde,
};
for (let i = 0; i < 26; i++) names[String.fromCharCode(97 + i)] = 0x41 + i;
for (let i = 0; i < 10; i++) names[String(i)] = 0x30 + i;
for (let i = 1; i <= 24; i++) names[`f${i}`] = 0x6f + i;

/** Virtual key codes by the names OpenDive uses everywhere. */
export const VK: Readonly<Record<string, number>> = names;

/** Keys of the grey block next to the letters carry this flag, or old programs read the number pad. */
const EXTENDED = new Set<number>(
  ['pageup', 'pagedown', 'end', 'home', 'left', 'up', 'right', 'down', 'printscreen', 'insert', 'delete', 'win', 'menu', 'numlock']
    .map((name) => names[name]!),
);
