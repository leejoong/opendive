import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BUTTON, isPartOfBar, ROLES, toElement, type RawElement } from '../src/body/windows/elements.ts';
import { choose, toBox } from '../src/body/windows/places.ts';

const DISPLAY = { left: 1920, top: 0, width: 1000, height: 500 };
const typeOf = (role: string): number => Number(Object.keys(ROLES).find((type) => ROLES[Number(type)] === role));

const raw = (role: string, more: Partial<RawElement> = {}): RawElement => ({
  type: typeOf(role), name: 'It', value: '', left: 2020, top: 100, right: 2120, bottom: 150, enabled: true, focused: false, focusable: true, secret: false,
  offscreen: false, pid: 1, className: '', toggled: null, selected: null, unfolded: null, position: null, scrolled: null, ...more,
});

describe('what Windows tells about an element, in our words', () => {
  test('its place is a part of the display, also on the second one', () => {
    assert.deepEqual(toElement(raw('button'), 7, DISPLAY), {
      id: 7, role: 'button', name: 'It', box: { x: 0.1, y: 0.2, w: 0.1, h: 0.1 }, enabled: true, focused: false, secret: false,
    });
    assert.deepEqual(toBox({ left: 0, top: 0, right: 1920, bottom: 1080 }, { left: 0, top: 0, width: 1920, height: 1080 }), { x: 0, y: 0, w: 1, h: 1 });
  });

  test('how it stands', () => {
    const cases: Array<[role: string, more: Partial<RawElement>, expected: object]> = [
      ['check box', { toggled: 1 }, { value: 'on' }],
      ['check box', { toggled: 0 }, { value: 'off' }],
      ['check box', { toggled: 2 }, { value: 'partly on' }],
      ['button', { toggled: 1, value: 'x' }, { value: 'on' }],
      ['slider', { position: 54.999999 }, { value: '55' }],
      ['slider', { position: 0 }, { value: '0' }],
      ['slider', { position: 3, value: '3 of 10' }, { value: '3 of 10' }],
      ['edit', { position: 3 }, {}],
      ['tab', { selected: 1 }, { selected: true }],
      ['list item', { selected: 0 }, { selected: false }],
      ['tree item', { unfolded: 0 }, { open: false }],
      ['tree item', { unfolded: 1 }, { open: true }],
      ['tree item', { unfolded: 2 }, { open: true }],
      ['tree item', { unfolded: 3 }, {}],
      ['combo box', { unfolded: 0, value: 'Seoul' }, { value: 'Seoul' }],
      ['combo box', { unfolded: 1 }, { open: true }],
      ['menu item', { unfolded: 0 }, {}],
      ['list', { scrolled: 0 }, { more: 'down' }],
      ['list', { scrolled: 40 }, { more: 'both' }],
      ['list', { scrolled: 100 }, { more: 'up' }],
      ['list', {}, {}],
    ];
    for (const [role, more, expected] of cases) {
      const { value, selected, open, more: goesOn } = toElement(raw(role, more), 1, DISPLAY);
      const told = Object.fromEntries(Object.entries({ value, selected, open, more: goesOn }).filter(([, it]) => it !== undefined));
      assert.deepEqual(told, expected, `${role} ${JSON.stringify(more)}`);
    }
  });

  test('a file is told with what stands beside its name, and without the marks nobody sees', () => {
    const file = toElement(raw('list item', { name: '\u200eclean', value: 'clean', details: ['\u200e2026\u200e-12-23 \u200f\u200e오후 10:23', 'Windows 배치 파일', '1KB'] }), 1, DISPLAY);
    assert.deepEqual([file.name, file.value], ['clean', '2026-12-23 오후 10:23, Windows 배치 파일, 1KB']);
  });

  test('the arrows of a scroll bar are no buttons that anybody needs', () => {
    const bar = { left: 100, top: 0, right: 120, bottom: 500 };
    const arrow = { left: 100, top: 0, right: 120, bottom: 20 };
    assert.equal(isPartOfBar(BUTTON, arrow, bar), true);
    assert.equal(isPartOfBar(BUTTON, arrow, null), false);
    assert.equal(isPartOfBar(BUTTON, { ...arrow, left: 90 }, bar), false, 'it stands beside the bar');
    assert.equal(isPartOfBar(typeOf('list item'), arrow, bar), false);
  });

  test('of a password nothing is told but that it is one', () => {
    const { value, secret } = toElement(raw('edit', { secret: true, value: 'hunter2', position: 2, toggled: 1 }), 1, DISPLAY);
    assert.deepEqual([value, secret], [undefined, true]);
  });
});

describe('a list that is too long', () => {
  const row = (top: number) => ({ left: 0, top, right: 100, bottom: top + 10 });
  const rows = Array.from({ length: 10 }, (_, i) => row(i * 10));

  test('keeps both ends, because dialogs come last and the window itself comes first', () => {
    assert.deepEqual(choose(rows, 5, null), [0, 1, 2, 8, 9]);
    assert.deepEqual(choose(rows, 10, null), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test('or what is closest to a spot, in its old order', () => {
    assert.deepEqual(choose(rows, 3, { x: 50, y: 62 }), [5, 6, 7]);
    // What lies around the spot is at no distance at all, however large it is.
    assert.deepEqual(choose([row(0), row(20), { left: -500, top: -500, right: 500, bottom: 500 }], 1, { x: 50, y: 33 }), [2]);
  });
});
