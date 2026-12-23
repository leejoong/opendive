import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Unrest } from '../src/core/unrest.ts';

const CELLS = 100;

/** Watches four times a second. Gives the cells that count as moving by themselves in the end. */
function watch(seconds: number, brightness: (cell: number, ms: number) => number): number[] {
  const print = (ms: number) => ({ cols: 10, rows: 10, luma: Uint8Array.from({ length: CELLS }, (_, cell) => brightness(cell, ms)) });
  const unrest = new Unrest(print(0), 0);
  for (let ms = 250; ms <= seconds * 1000; ms += 250) unrest.see(print(ms), ms);
  return [...unrest.restless()].flatMap((isMarked, cell) => (isMarked ? [cell] : []));
}

const caret = (ms: number): number => (Math.floor(ms / 530) % 2 ? 0 : 200);
const clock = (ms: number): number => 100 + 20 * (Math.floor(ms / 1000) % 5);
const video = (ms: number): number => (ms * 0.37) % 200;
/** Something that comes and goes, each time within a fifth of a second. */
const notice = (from: number, to: number) => (ms: number): number => 100 + 100 * Math.min(1, Math.max(0, (ms - from) / 200)) - 100 * Math.min(1, Math.max(0, (ms - to) / 200));

test('a video, a clock and a caret move by themselves', () => {
  for (const seconds of [3, 5, 12]) assert.deepEqual(watch(seconds, (cell, ms) => [caret, clock, video][cell]?.(ms) ?? 50), [0, 1, 2], `${seconds} s`);
  assert.deepEqual(watch(0.75, (cell, ms) => (cell === 2 ? video(ms) : 50)), [2], 'a video shows itself quickly');
});

test('what changed once and came to rest does not', () => {
  for (const seconds of [1, 2, 3, 5, 12]) {
    assert.deepEqual(watch(seconds, (cell, ms) => (cell < 5 ? notice(-1000, seconds * 700)(ms) : 50)), [], `gone before the end of ${seconds} s`);
  }
  assert.deepEqual(watch(6, (cell, ms) => (cell < 5 ? notice(700, 4700)(ms) : 50)), [], 'came and went');
  assert.deepEqual(watch(0.25, (cell, ms) => (cell < 5 ? ms : 50)), [], 'one look tells nothing');
});

test('a page that is still loading is not taken for a video, and what stopped moving counts again', () => {
  assert.deepEqual(watch(4, (cell, ms) => (cell < 40 ? video(ms) : 50)), []);
  assert.deepEqual(watch(6, (cell, ms) => (cell < 5 ? video(Math.min(ms, 3000)) : 50)), []);
});

test('on another display everything is new', () => {
  const unrest = new Unrest({ cols: 2, rows: 2, luma: new Uint8Array(4) }, 0);
  for (let ms = 250; ms < 3000; ms += 250) unrest.see({ cols: 5, rows: 2, luma: new Uint8Array(10).fill(ms < 1500 ? 0 : 90) }, ms);
  assert.deepEqual([...unrest.restless()], Array(10).fill(0));
});
