import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INPUT_SIZE, STAMP, VK, button, key, moveTo, strokes, toAbsolute, wheel } from '../src/body/windows/input.ts';

const stampOf = (record: Buffer): bigint => record.readBigUInt64LE(record.readUInt32LE(0) === 0 ? 32 : 24);

test('every record has the size Windows expects and carries our stamp', () => {
  const desktop = { left: 0, top: 0, width: 1920, height: 1080 };
  for (const record of [moveTo(5, 5, desktop), button('left', true), wheel(-1, false), key(VK.enter!, true), ...strokes('a')]) {
    assert.equal(record.length % INPUT_SIZE, 0);
    for (let at = 0; at < record.length; at += INPUT_SIZE) {
      assert.equal(stampOf(record.subarray(at, at + INPUT_SIZE)), BigInt(STAMP));
    }
  }
});

test('Windows maps the number back to exactly the pixel that was asked', () => {
  for (const [start, size] of [[0, 1920], [0, 1366], [-1920, 5760], [-1080, 3000], [0, 7680]] as const) {
    for (let pixel = start; pixel < start + size; pixel++) {
      const back = start + Math.floor((toAbsolute(pixel, start, size) * size) / 65536);
      assert.equal(back, pixel, `${pixel} on ${size}`);
    }
  }
});

test('text becomes characters, line breaks and tabs become keys', () => {
  const kinds = strokes('가\r\n\t🙂\u0007').map((record) => {
    const flags = record.readUInt32LE(12);
    return flags & 4 ? `char ${record.readUInt16LE(10).toString(16)} x${record.length / INPUT_SIZE}` : `key ${record.readUInt16LE(8).toString(16)}`;
  });
  assert.deepEqual(kinds, ['char ac00 x2', 'key d', 'key 9', 'char d83d x4']);
});

test('an emoji stays whole: both halves go down before either comes up', () => {
  const [record] = strokes('🙂');
  const parts = [0, 1, 2, 3].map((i) => {
    const one = record!.subarray(i * INPUT_SIZE, (i + 1) * INPUT_SIZE);
    return [one.readUInt16LE(10), (one.readUInt32LE(12) & 2) !== 0];
  });
  assert.deepEqual(parts, [[0xd83d, false], [0xde42, false], [0xd83d, true], [0xde42, true]]);
});

test('arrow keys carry the flag that keeps them off the number pad', () => {
  assert.equal(key(VK.left!, true).readUInt32LE(12) & 1, 1);
  assert.equal(key(VK.a!, true).readUInt32LE(12) & 1, 0);
});
