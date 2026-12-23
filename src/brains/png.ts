/** Writes a small picture as a PNG file, so that the test pictures and the icons need no library. */

import { crc32, deflateSync } from 'node:zlib';

/** Takes four bytes per pixel: red, green, blue, opacity. */
export function png(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const stride = width * 4;
  const rows = new Uint8Array((stride + 1) * height);
  // Each row begins with a byte that says how it was filtered. Zero means not at all.
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, 6], 8); // 8 bits per channel, with opacity
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', size),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(name: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  const ends = Buffer.alloc(8);
  ends.writeUInt32BE(data.length, 0);
  ends.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
}
