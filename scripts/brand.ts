/**
 * Gives a copy of Electron's program file our icon, name and version, as
 * Explorer and the task manager show them. Windows itself can write these.
 */

import { readFileSync } from 'node:fs';
import koffi from 'koffi';

const RT_ICON = 3;
const RT_GROUP_ICON = 14;
const RT_VERSION = 16;
/** Electron keeps its one icon and its version under number 1, in English. The same place replaces them. */
const FIRST = 1;
const ENGLISH = 1033;
const UNICODE = 1200;

export interface Brand {
  icon: string;
  name: string;
  /** Three numbers with dots between them. */
  version: string;
  copyright: string;
}

export function brand(program: string, { icon, name, version, copyright }: Brand): void {
  const kernel32 = koffi.load('kernel32.dll');
  const begin = kernel32.func('void *__stdcall BeginUpdateResourceW(str16 file, int deleteAll)');
  const update = kernel32.func('int __stdcall UpdateResourceW(void *update, uintptr_t type, uintptr_t name, uint16_t language, const uint8_t *data, uint32_t size)');
  const end = kernel32.func('int __stdcall EndUpdateResourceW(void *update, int discard)');

  const { group, images } = iconParts(readFileSync(icon));
  const parts: Array<[type: number, name: number, data: Buffer]> = [
    ...images.map((image, i): [number, number, Buffer] => [RT_ICON, FIRST + i, image]),
    [RT_GROUP_ICON, FIRST, group],
    [RT_VERSION, FIRST, versionRecord(version, {
      FileDescription: name, ProductName: name, InternalName: name, OriginalFilename: `${name}.exe`,
      FileVersion: version, ProductVersion: version, LegalCopyright: copyright,
    })],
  ];
  const handle: unknown = begin(program, 0);
  if (!handle) throw new Error(`Windows does not let us change ${program}.`);
  const written = parts.every(([type, number, data]) => update(handle, type, number, ENGLISH, data, data.length));
  if (!end(handle, written ? 0 : 1) || !written) throw new Error(`The icon and the version of ${program} could not be written.`);
}

/** An .ico file is a list with one entry per size, and the images behind it. In a program the entries name the images by number instead of by place. */
function iconParts(file: Buffer): { group: Buffer; images: Buffer[] } {
  const count = file.readUInt16LE(4);
  const group = Buffer.alloc(6 + count * 14);
  file.copy(group, 0, 0, 6);
  const images = Array.from({ length: count }, (_, i) => {
    const entry = 6 + i * 16;
    file.copy(group, 6 + i * 14, entry, entry + 12);
    group.writeUInt16LE(FIRST + i, 6 + i * 14 + 12);
    const at = file.readUInt32LE(entry + 12);
    return file.subarray(at, at + file.readUInt32LE(entry + 8));
  });
  return { group, images };
}

function versionRecord(version: string, texts: Record<string, string>): Buffer {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => Number.parseInt(part, 10));
  const fixed = Buffer.alloc(52);
  const high = (major << 16 | minor) >>> 0;
  const low = patch << 16 >>> 0;
  // Signature, layout, the version of the file and of the product, which flags count, none set, Windows, a program.
  [0xfeef04bd, 0x10000, high, low, high, low, 0x3f, 0, 0x40004, 1].forEach((number, i) => fixed.writeUInt32LE(number, i * 4));
  const table = `${ENGLISH.toString(16).padStart(4, '0')}${UNICODE.toString(16).padStart(4, '0')}`;
  const language = Buffer.alloc(4);
  language.writeUInt16LE(ENGLISH, 0);
  language.writeUInt16LE(UNICODE, 2);
  return block('VS_VERSION_INFO', fixed, [
    block('StringFileInfo', '', [block(table, '', Object.entries(texts).map(([name, value]) => block(name, value)))]),
    block('VarFileInfo', '', [block('Translation', language)]),
  ]);
}

/** Total length, length of the value, text or not, name, value, more blocks. Each of the last three begins at a multiple of four. */
function block(name: string, value: string | Buffer, inner: Buffer[] = []): Buffer {
  const isText = typeof value === 'string';
  const data = isText ? Buffer.from(value === '' ? '' : `${value}\0`, 'utf16le') : value;
  let whole = Buffer.concat([Buffer.alloc(6), Buffer.from(`${name}\0`, 'utf16le')]);
  for (const part of [data, ...inner]) whole = Buffer.concat([whole, Buffer.alloc(-whole.length & 3), part]);
  whole.writeUInt16LE(whole.length, 0);
  // Counted in letters when it is text.
  whole.writeUInt16LE(isText ? data.length / 2 : data.length, 2);
  whole.writeUInt16LE(isText ? 1 : 0, 4);
  return whole;
}
