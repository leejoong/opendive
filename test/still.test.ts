import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Aim } from '../src/core/aim.ts';
import { findAgain, standing, stirAround, type Stir } from '../src/core/still.ts';
import type { Element, Fingerprint } from '../src/core/types.ts';
import { element } from './support/fakes.ts';

const COLS = 40;
const ROWS = 20;
const print: Fingerprint = { cols: COLS, rows: ROWS, luma: new Uint8Array(COLS * ROWS) };
const cells = (...at: Array<[number, number]>): Uint8Array => {
  const all = new Uint8Array(COLS * ROWS);
  for (const [col, row] of at) all[row * COLS + col] = 1;
  return all;
};

const calm: Stir = { near: false, beside: false, anywhere: false };
const moved: Stir = { near: false, beside: true, anywhere: true };
const here: Stir = { near: true, beside: true, anywhere: true };

const ROW = 0.1;
/** A list with a button in every row, as in a mail program. */
function rows(names: string[], { role = 'list item', button = 'Delete', only = names }: { role?: string; button?: string; only?: string[] } = {}): Element[] {
  return names.flatMap((name, i) => [
    element(0, role, name, 0.3, 0.2 + i * ROW), ...(only.includes(name) ? [element(0, 'button', button, 0.8, 0.2 + i * ROW)] : []),
  ]).map((one, i) => ({ ...one, id: i + 1 }));
}
function aimAt(list: Element[], name: string, nth = 0, label = name): Aim {
  const one = list.filter((other) => other.name === name)[nth]!;
  return { at: { x: one.box.x + one.box.w / 2, y: one.box.y + one.box.h / 2 }, element: one, label, fromList: true };
}
const under = (list: Element[], { at }: Aim): Element | null => findAgain({ at, element: null, label: '', fromList: true }, list);
const judge = (then: Element[], now: Element[], aim: Aim, stir = moved): string => standing(aim, under(now, aim), then, now, stir);

describe('a list that moves', () => {
  const mails = ['Draft', 'Contract', 'Invoice', 'Party'];

  test('by exactly one row leaves another button of the same name in the same place', () => {
    const then = rows(mails);
    for (const nth of [0, 1, 2]) {
      assert.equal(judge(then, rows(mails.slice(1)), aimAt(then, 'Delete', nth)), 'other', 'one above has gone');
      assert.equal(judge(then, rows(['New', ...mails]), aimAt(then, 'Delete', nth)), 'other', 'one has come on top');
    }
  });

  test('is noticed also when the brain saw a single button, or only the row under the pointer has one', () => {
    const one = rows(['Draft']);
    assert.equal(judge(one, rows(['New', 'Draft']), aimAt(one, 'Delete')), 'other');
    const then = rows(mails, { only: ['Draft'] });
    assert.notEqual(judge(then, rows(['New', ...mails], { only: ['New'] }), aimAt(then, 'Delete')), 'same');
  });

  test('below the row that was meant changes nothing for it', () => {
    const then = rows(mails);
    assert.equal(judge(then, rows(['Draft', 'Contract', 'Party']), aimAt(then, 'Delete', 0)), 'same');
    assert.equal(judge(then, rows([...mails, 'New']), aimAt(then, 'Delete', 3)), 'same');
  });

  test('without names to tell its rows apart is told by the picture beside the button', () => {
    const then = [0.2, 0.3, 0.4].map((y, i) => element(i + 1, 'button', 'Delete', 0.8, y));
    assert.equal(judge(then, then.slice(0, 2), aimAt(then, 'Delete', 1)), 'other');
    assert.equal(judge(then, then, aimAt(then, 'Delete', 1), { ...calm, anywhere: true }), 'same', 'something else on the screen has changed');
  });

  test('takes nothing away from the buttons of a tool bar next to it', () => {
    const bar = [element(1, 'button', 'New mail', 0.1, 0.05), element(2, 'button', 'Refresh', 0.3, 0.05)];
    const then = [...bar, ...rows(mails)];
    assert.equal(judge(then, [...bar, ...rows(['New', ...mails])], aimAt(then, 'Refresh'), { ...calm, anywhere: true }), 'same');
  });
});

describe('a single thing', () => {
  test('is the same when it stands among the same names, whatever else has changed', () => {
    const then = [element(1, 'edit', 'To', 0.3, 0.2), element(2, 'edit', 'Message', 0.3, 0.5), element(3, 'button', 'Send', 0.8, 0.5)];
    const now = then.map((one) => (one.name === 'Message' ? { ...one, value: 'Hello' } : one));
    assert.equal(judge(then, now, aimAt(then, 'Send'), here), 'same');
  });

  test('is unsure when nothing around it has a name, and the picture beside it is another', () => {
    const then = [element(1, 'button', 'Buy now', 0.8, 0.5)];
    assert.equal(judge(then, then, aimAt(then, 'Buy now')), 'unsure');
    assert.equal(judge(then, then, aimAt(then, 'Buy now'), calm), 'same');
  });

  test('is gone when something else is in its place', () => {
    const then = [element(1, 'button', 'Undo', 0.2, 0.1), element(2, 'button', 'Reply', 0.4, 0.1), element(3, 'button', 'Reply all', 0.6, 0.1)];
    const now = [element(1, 'button', 'Reply', 0.2, 0.1), element(2, 'button', 'Reply all', 0.4, 0.1), element(3, 'button', 'Forward', 0.6, 0.1)];
    assert.equal(judge(then, now, aimAt(then, 'Reply'), here), 'other', 'Reply all begins like it');
  });

  test('is covered when a window has come up in front of it, although the list may still tell it', () => {
    const then = [element(1, 'button', 'Save', 0.5, 0.5), element(2, 'edit', 'Name', 0.2, 0.5)];
    assert.equal(standing(aimAt(then, 'Save'), element(0, 'button', 'Delete all', 0.5, 0.5), then, then, here), 'other');
    assert.equal(standing(aimAt(then, 'Save'), element(0, 'pane', '', 0.5, 0.5), then, then, here), 'changed');
  });

  test('keeps its place when only a number in its name goes on', () => {
    const then = [element(1, 'list item', 'Team chat, 17 unread', 0.3, 0.3)];
    const now = [element(1, 'list item', 'Team chat, 18 unread', 0.3, 0.3)];
    assert.equal(standing({ ...aimAt(then, 'Team chat, 17 unread'), label: 'Team chat' }, now[0]!, then, now, here), 'same');
  });
});

test('what the list did not know is judged by its name', () => {
  const place: Aim = { at: { x: 0.5, y: 0.5 }, element: null, label: 'Save as', fromList: false };
  const item = element(1, 'menu item', 'Save as…', 0.5, 0.5);
  assert.equal(standing(place, item, [], [item], here), 'same', 'the brain foresaw what the menu would hold');
  assert.equal(standing(place, element(1, 'menu item', 'Close', 0.5, 0.5), [], [], here), 'other');
  assert.equal(standing(place, null, [], [], here), 'changed');
  assert.equal(standing(place, null, [], [], calm), 'same');
  assert.equal(standing(place, null, [], [], moved), 'unsure');
});

describe('what has changed in the picture', () => {
  const at = { x: 0.5, y: 0.5 };

  test('a caret or a clock is nothing', () => {
    assert.deepEqual(stirAround(cells([20, 11]), print, at, []), calm);
    assert.deepEqual(stirAround(cells([2, 0], [38, 19]), print, at, []), calm);
    assert.deepEqual(stirAround(cells([2, 10]), print, at, []), { ...calm, anywhere: true }, 'or the digit by which one row differs from the next');
  });

  test('beside it means anywhere at its height', () => {
    assert.deepEqual(stirAround(cells([2, 10], [3, 10]), print, at, []), { near: false, beside: true, anywhere: true });
    assert.deepEqual(stirAround(cells([2, 14], [3, 14]), print, at, []), calm);
    assert.deepEqual(stirAround(cells([20, 11], [21, 11]), print, at, []), { near: true, beside: false, anywhere: false });
  });

  test('what we have typed ourselves is no news', () => {
    const typed = cells([4, 10], [5, 10], [6, 10]);
    assert.equal(stirAround(typed, print, at, [{ x: 0.1, y: 0.45, w: 0.1, h: 0.1 }]).beside, false);
    assert.equal(stirAround(typed, print, at, [{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }]).beside, true);
  });

  test('much of it makes the list worth reading again', () => {
    assert.equal(stirAround(cells([1, 1], [2, 1], [3, 1], [4, 1]), print, at, []).anywhere, true);
  });
});
