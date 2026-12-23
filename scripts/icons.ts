/** Draws the icons: a line going down, and the knot at its end. Run it after changing the drawing. */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { png } from '../src/brains/png.ts';

type Color = [number, number, number];
const INK: Color = [20, 20, 20];
const PAPER: Color = [255, 255, 255];
/** Points per pixel and direction. Enough for smooth edges. */
const FINE = 8;

/** Places count from 0 to 1, whatever the size. */
interface Drawing {
  line: { width: number; from: number };
  knot: { y: number; radius: number };
  /** Radius of the corners of the tile behind it. Null for no tile. */
  tile: number | null;
}

const APP: Drawing = { line: { width: 0.075, from: 0 }, knot: { y: 0.64, radius: 0.155 }, tile: 0.22 };
const TRAY: Drawing = { line: { width: 0.125, from: 0 }, knot: { y: 0.69, radius: 0.27 }, tile: null };

function draw(size: number, { line, knot, tile }: Drawing, color: Color, behind: Color): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const inFront = (x: number, y: number): boolean =>
    Math.hypot(x - 0.5, y - knot.y) <= knot.radius || (Math.abs(x - 0.5) <= line.width / 2 && y >= line.from && y <= knot.y);
  const onTile = (x: number, y: number): boolean => {
    if (tile === null) return false;
    const [dx, dy] = [Math.max(0, Math.abs(x - 0.5) - 0.5 + tile), Math.max(0, Math.abs(y - 0.5) - 0.5 + tile)];
    return Math.hypot(dx, dy) <= tile;
  };
  for (let i = 0; i < size * size; i++) {
    let front = 0;
    let back = 0;
    for (let j = 0; j < FINE * FINE; j++) {
      const x = ((i % size) + ((j % FINE) + 0.5) / FINE) / size;
      const y = (Math.floor(i / size) + (Math.floor(j / FINE) + 0.5) / FINE) / size;
      const covered = tile === null || onTile(x, y);
      if (covered && inFront(x, y)) front++;
      else if (onTile(x, y)) back++;
    }
    const all = front + back;
    if (all === 0) continue;
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.round((color[c]! * front + behind[c]! * back) / all);
    pixels[i * 4 + 3] = Math.round((255 * all) / (FINE * FINE));
  }
  return png(size, size, pixels);
}

/** Windows' own format: a list of sizes, followed by the pictures. */
function ico(pictures: Array<{ size: number; data: Uint8Array }>): Uint8Array {
  const head = Buffer.alloc(6 + pictures.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let at = head.length;
  for (const [i, { size, data }] of pictures.entries()) {
    const entry = 6 + i * 16;
    head.set([size % 256, size % 256], entry); // 256 is written as 0
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(data.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += data.length;
  }
  return Buffer.concat([head, ...pictures.map(({ data }) => data)]);
}

const folder = path.join(import.meta.dirname, '../src/ui/icons');
mkdirSync(folder, { recursive: true });
const save = (name: string, data: Uint8Array): void => writeFileSync(path.join(folder, name), data);

save('app.png', draw(256, APP, PAPER, INK));
save('app.ico', ico([16, 24, 32, 48, 64, 256].map((size) => ({ size, data: draw(size, size < 32 ? { ...TRAY, tile: 0.2, knot: { y: 0.64, radius: 0.2 } } : APP, PAPER, INK) }))));
for (const [name, color] of [['dark', INK], ['light', PAPER]] as const) {
  for (const [size, mark] of [[16, ''], [24, '@1.5x'], [32, '@2x']] as const) save(`tray-${name}${mark}.png`, draw(size, TRAY, color, color));
}
