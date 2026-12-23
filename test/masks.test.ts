import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { visibleParts, type PixelBox } from '../src/core/masks.ts';

type Window = PixelBox & { hidden: boolean };

const box = (left: number, top: number, right: number, bottom: number): PixelBox => ({ left, top, right, bottom });
const hidden = (...at: Parameters<typeof box>): Window => ({ ...box(...at), hidden: true });
const open = (...at: Parameters<typeof box>): Window => ({ ...box(...at), hidden: false });

const display = box(0, 0, 100, 60);

describe('the parts of hidden windows that can be seen', () => {
  test('nothing hidden, nothing to paint', () => {
    assert.deepEqual(visibleParts([], display), []);
    assert.deepEqual(visibleParts([open(0, 0, 100, 60)], display), []);
  });

  test('a hidden window in front is one box, without anything else in it', () => {
    assert.deepEqual(visibleParts([hidden(10, 10, 50, 40), open(0, 0, 100, 60)], display), [box(10, 10, 50, 40)]);
  });

  test('a window in front of it is not painted over', () => {
    assert.deepEqual(visibleParts([open(20, 20, 30, 30), hidden(10, 10, 50, 40)], display), [
      box(10, 10, 50, 20), box(10, 20, 20, 30), box(30, 20, 50, 30), box(10, 30, 50, 40),
    ]);
    assert.deepEqual(visibleParts([open(0, 0, 60, 60), hidden(10, 10, 50, 40)], display), [], 'it is covered already');
  });

  test('only the display counts, wherever it begins', () => {
    assert.deepEqual(visibleParts([hidden(-20, -20, 10, 10)], display), [box(0, 0, 10, 10)]);
    assert.deepEqual(visibleParts([hidden(100, 0, 140, 60)], display), [], 'it is on the next display');
    assert.deepEqual(visibleParts([hidden(-90, 5, 20, 15)], box(-100, 0, 0, 60)), [box(-90, 5, 0, 15)]);
  });

  test('windows without a size hide nothing and cover nothing', () => {
    assert.deepEqual(visibleParts([open(30, 20, 30, 40), hidden(20, 20, 20, 40), hidden(10, 10, 50, 40)], display), [box(10, 10, 50, 40)]);
  });

  test('in 3000 piles of windows every single pixel is right', () => {
    const area = box(-7, 3, 25, 27);
    const width = area.right - area.left;
    const draw = (picture: Uint8Array, on: PixelBox, colour: (before: number) => number): void => {
      for (let y = Math.max(on.top, area.top); y < Math.min(on.bottom, area.bottom); y++) {
        for (let x = Math.max(on.left, area.left); x < Math.min(on.right, area.right); x++) {
          const at = (y - area.top) * width + x - area.left;
          picture[at] = colour(picture[at]!);
        }
      }
    };
    const random = randomFrom(20261223);
    const upTo = (from: number, to: number): number => from + Math.floor(random() * (to - from + 1));
    let painted = 0;
    for (let round = 0; round < 3000; round++) {
      const windows = Array.from({ length: upTo(1, 9) }, (): Window => {
        const [x, y] = [upTo(area.left - 6, area.right + 2), upTo(area.top - 6, area.bottom + 2)];
        return { ...box(x, y, x + upTo(0, 24), y + upTo(0, 18)), hidden: random() < 0.4 };
      });
      const parts = visibleParts(windows, area);
      const [shows, covers] = [new Uint8Array(width * (area.bottom - area.top)), new Uint8Array(width * (area.bottom - area.top))];
      // One over the other from back to front, the way the computer draws them.
      for (const window of windows.toReversed()) draw(shows, window, () => Number(window.hidden));
      for (const part of parts) draw(covers, part, (times) => times + 1);
      const wrong = covers.findIndex((times, at) => times !== shows[at]);
      if (wrong >= 0) assert.fail(`pixel ${wrong} is painted ${covers[wrong]} times instead of ${shows[wrong]}: ${JSON.stringify({ windows, parts })}`);
      for (const { left, top, right, bottom } of parts) {
        assert.ok(left >= area.left && top >= area.top && right <= area.right && bottom <= area.bottom, 'inside the display');
        assert.ok(left < right && top < bottom, 'not empty');
      }
      painted += covers.reduce((sum, times) => sum + times, 0);
    }
    assert.ok(painted > 100_000, 'the piles did hold hidden windows');
  });
});

/** The same row of numbers in every run, so that a failure can be looked at again. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
