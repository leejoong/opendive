import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { aim, type Aim } from '../src/core/aim.ts';
import { addedTo, changedNear, compare, countCells, goneFrom, holds, joinedInField, joinedOnScreen, numberAfterKey, prove, sameName } from '../src/core/proof.ts';
import type { Box, Deed, Element, Fingerprint, Proof, Scene } from '../src/core/types.ts';
import { FakeBody, FakeClock, element, type Thing } from './support/fakes.ts';

const print = (luma: number[]): Fingerprint => ({ cols: 4, rows: luma.length / 4, luma: Uint8Array.from(luma) });

describe('pictures', () => {
  const grey = print(Array.from({ length: 16 }, () => 100));

  test('a little noise is no change', () => {
    assert.equal(countCells(compare(grey, print(Array.from({ length: 16 }, (_, i) => 100 + (i % 2 ? 5 : -5))))), 0);
  });

  test('a change is found where it is', () => {
    const now = print(Array.from({ length: 16 }, (_, i) => (i === 0 || i === 1 ? 180 : 100)));
    const cells = compare(grey, now);
    assert.equal(countCells(cells), 2);
    assert.equal(changedNear(cells, now, { x: 0.1, y: 0.1 }, 1), true);
    assert.equal(changedNear(cells, now, { x: 0.9, y: 0.9 }, 1), false);
  });

  test('another resolution changes everything', () => {
    assert.equal(countCells(compare(grey, print(Array.from({ length: 8 }, () => 100)))), 8);
  });
});

describe('names', () => {
  const same: Array<[string, string, boolean]> = [
    ['Save', 'Save', true], ['save', 'Save…', true], ['Search', 'Search mail', true], ['저장', '저장(S)', true],
    ['Save', 'Saved items', false], ['a', 'a b c', false], ['', '', false], ['Delete', 'Archive', false],
  ];
  for (const [a, b, expected] of same) test(`${JSON.stringify(a)} and ${JSON.stringify(b)}`, () => {
    assert.equal(sameName(a, b), expected);
    assert.equal(sameName(b, a), expected);
  });
});

describe('does the field hold the text?', () => {
  const field = (more: Partial<Element>): Element => element(1, 'edit', 'Text', 0.5, 0.5, more);

  test('right before the caret', () => assert.equal(holds(field({ beforeCaret: 'Dear Kim,\rthank you' }), 'Dear Kim,\nthank you'), true));
  test('somewhere in its value', () => assert.equal(holds(field({ value: 'a@b.c; me@x.y' }), 'me@x.y'), true));
  test('with signs the editor made prettier', () => assert.equal(holds(field({ beforeCaret: 'He said “no” — twice' }), 'he said "no" -- twice'), true));
  test('Hangul', () => assert.equal(holds(field({ beforeCaret: '안녕하세요 반갑습니다' }), '반갑습니다'), true));
  test('not when letters are missing', () => assert.equal(holds(field({ beforeCaret: 'Helo', value: 'Helo' }), 'Hello'), false));
  test('not when it is empty', () => assert.equal(holds(field({ beforeCaret: '' }), 'Hello'), false));
  test('of a long text the end is enough, when no more than that is read', () => {
    const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    assert.equal(holds(field({ beforeCaret: long.slice(-400) }), long), true);
    for (const left of [7, 60, 300]) assert.equal(holds(field({ beforeCaret: long.slice(-left) }), long), false, `the beginning got lost, only ${left} letters are there`);
  });
  test('unknown when the program is silent or it is a password', () => {
    assert.equal(holds(field({}), 'Hello'), null);
    assert.equal(holds(field({ secret: true, value: 'Hello' }), 'Hello'), null);
    assert.equal(holds(null, 'Hello'), null);
  });
  test('signs alone are compared as they are', () => {
    assert.equal(holds(field({ value: '...' }), '...'), true);
    assert.equal(holds(field({ value: '..' }), '...'), false);
  });
});

test('a number that is typed behind a digit is another number', () => {
  for (const [before, typed, now, left] of [
    ['1', '37', '137', '1'], ['Display is 37', '48', 'Display is 3748', '37'], ['in 3', '7 days', 'in 37 days', '3'], ['1,234', '567', '1,234,567', '1,234'], ['7', '1,000', '71000', '7'],
    ['', '37', '37', ''], ['1 ', '37', '1 37', ''], ['2026-12-', '24', '2026-12-24', ''], ['3.', '5', '3.5', ''], ['', '1000', '1,000', ''], ['Hel', 'lo', 'Hello', ''], ['1', '37', '37', ''],
    ['1', '.5', '1.5', ''], ['Total 1', '48', 'Total 1,148', ''],
    // Pages to print, and the beginnings of phone numbers.
    ['1-5', ',8', '1-5,8', ''], ['010', '12345678', '01012345678', ''], ['+82', '1012345678', '+821012345678', ''], ['010', '01012345678', '01001012345678', '010'], ['0', '5', '05', '0'], ['1+82', '3', '1+823', '82'],
  ] as const) {
    const detail = joinedOnScreen(typed, ['Clear', before], ['Clear all', now])?.detail;
    assert.equal(detail, left ? `it was joined to the "${left}" that stood there, and the screen shows "${now}" now` : undefined, `${typed} behind ${before}`);
  }
});

test('what a key of a calculator has left on the display is known by the key, or by the display', () => {
  assert.equal(numberAfterKey('7', [], []), '7');
  assert.equal(numberAfterKey('Seven', ['Display is 0'], ['Display is 7']), '7');
  assert.equal(numberAfterKey('Seven', ['Display is 123'], ['Display is 1,237']), '1,237');
  assert.equal(numberAfterKey('0', ['7'], ['70']), '70');
  for (const button of ['0', 'Clear']) assert.equal(numberAfterKey(button, ['Display is 7'], ['Display is 0']), '');
  // A result has more digits than one key can bring, and stands below its calculation. A price is no single digit.
  assert.equal(numberAfterKey('Equals', ['Display is 48', '37 × 48'], ['Display is 1,776']), '');
  assert.equal(numberAfterKey('Equals', ['Display is 3', 'Expression is 5 +'], ['Display is 8', 'Expression is 5 + 3=']), '');
  assert.equal(numberAfterKey('Add to cart', ['Total 0'], ['Total 4.5', 'Lamps']), '');
});

test('and so is one that is typed in front of a digit', () => {
  const field = (value: string, beforeCaret?: string): Element => element(1, 'edit', 'Quantity', 0.5, 0.5, { value, ...(beforeCaret === undefined ? {} : { beforeCaret }) });
  for (const [before, typed, now, left] of [
    [field('1', '1'), '3', field('13', '13'), '1'], [field('1', ''), '3', field('31', '3'), '1'], [field('100,000', ''), '3', field('3,100,000', '3,'), '100,000'],
    [field('1'), '3', field('13'), '1'],
    // What was chosen is replaced, and what a search completes was not there before.
    [field('1', ''), '3', field('3', '3'), ''], [field('', ''), '20', field('2026 calendar', '20'), ''], [field(' days', ''), '3', field('3 days', '3'), ''],
    // Words may stand next to a number.
    [field('3', '3'), 'rd', field('3rd', '3rd'), ''], [field('12', ''), 'Room', field('Room12', 'Room'), ''],
    [field('1', '1'), '3', { ...field('13', '13'), secret: true }, ''],
  ] as const) {
    const detail = joinedInField(typed, before, now)?.detail;
    assert.equal(detail, left ? `it was joined to the "${left}" that stood there, and the edit "Quantity" holds "${now.value}" now` : undefined, `${typed} into ${before.value}`);
  }
  assert.equal(joinedInField('3', null, field('3')), null);
  // A line above a line that begins with a number, and the next field, which holds one.
  assert.equal(joinedInField('2026-12-24\n', field('2026-12-23 Dentist', ''), field('2026-12-24\n2026-12-23 Dentist', '2026-12-24\n')), null);
  assert.equal(joinedInField('5\n', field('0', ''), { ...field('0', ''), name: 'Price' }), null);
});

test('words that stand beside what they should have replaced are no success', () => {
  const field = (value: string): Element => element(1, 'edit', 'Delivery note', 0.5, 0.5, { value });
  const added = (typed: string, before: string, now: string): string | undefined => addedTo(typed, field(before), field(now))?.detail;
  const said = 'it was added to the "At the door" that stood there, because ctrl+a has selected nothing';
  assert.equal(added('Call me.', 'At the door', 'At the doorCall me.'), said);
  assert.equal(added('Call me.', 'At the door', 'Call me.At the door'), said);
  for (const [typed, before, now] of [['Kim Lee', 'Kim', 'Kim Lee'], ['Call me.', '', 'Call me.'], ['Call me.', 'At the door', 'Call me.'], ['Kim', 'Kim', 'Kim'], ['Call me.', '...', 'Call me.']] as const) {
    assert.equal(added(typed, before, now), undefined, `${typed} into ${before}`);
  }
  assert.equal(addedTo('a', { ...field('b'), secret: true }, { ...field('ba'), secret: true }), null);
});

test('what is gone from a list is named, and nothing is when it may be another list', () => {
  const list = (names: string, role = 'list item'): Element[] => names.split('|').filter((name) => name !== '').map((name, i) => element(i + 1, role, name, 0.5, 0.1 * i));
  const before = [...list('Old invoice|Budget|Trip plan|Sailing boat|Budget 2'), ...list('Old invoice|Documents', 'tree item')];
  const folders = list('Old invoice|Documents', 'tree item');
  for (const [taken, now, said] of [
    ['Old invoice', 'Budget|Trip plan|Sailing boat', '"Old invoice" is gone from the list'],
    ['Old invoice|Budget', 'Trip plan', '"Old invoice", "Budget" are gone from the list'],
    ['Old invoice|Budget|Trip plan|Sailing boat', 'Budget 2', '"Old invoice", "Budget", "Trip plan" and 1 more are gone from the list'],
    ['Old invoice|Budget|Trip plan|Sailing boat|Budget 2', '', '"Old invoice", "Budget", "Trip plan" and 2 more are gone from the list'],
    // It is still there, or one of the two is.
    ['Old invoice', 'Old invoice|Budget|Trip plan', null], ['Old invoice|Budget', 'Budget|Trip plan', null],
    // Another folder, or a list that is only just filling up.
    ['Old invoice', 'Holiday|Beach', null], ['Old invoice', '', null], ['', 'Budget', null],
  ] as const) {
    assert.equal(goneFrom(before, list(taken), [...list(now), ...folders]), said, `${taken} -> ${now}`);
  }
  assert.equal(goneFrom(list('Plan'), list('Plan'), []), '"Plan" is gone from the list', 'the only one');
  assert.equal(goneFrom(before, [{ ...before[0]!, name: ' ' }], list('Budget')), null, 'one without a name');
});

describe('what a step showed', () => {
  let clock: FakeClock;
  let body: FakeBody;
  beforeEach(() => { clock = new FakeClock(); body = new FakeBody(clock); body.armed = true; });

  async function after(deed: Deed, happens: () => void, target: Element | null = null, left: Box | null = null): Promise<Proof & { ms: number }> {
    const before = { print: await body.glance(), scene: await body.front() };
    const start = clock.now();
    happens();
    const proof = await prove(deed, target, { body, clock, signal: new AbortController().signal, before, restless: null, left });
    return { ...proof, ms: clock.now() - start };
  }
  const click: Deed = { do: 'click', at: { x: 0.5, y: 0.5 }, button: 'left', count: 1, mods: [] };

  test('a page that answers after a second has answered', async () => {
    const proof = await after(click, () => { void clock.sleep(1000).then(() => body.paint(0.8, 0.8)); });
    assert.equal(proof.level, 'reacted');
    assert.ok(proof.ms < 1300);
  });

  test('nothing is nothing, and it takes no longer than it must to say so', async () => {
    const proof = await after(click, () => {});
    assert.equal(proof.level, 'nothing');
    assert.ok(proof.ms <= 1600);
  });

  test('a new window has a name', async () => {
    assert.match((await after(click, () => { body.title = 'Save as'; })).detail, /now in front: "Save as"/);
  });

  test('a button that only lights up is not a success story', async () => {
    const button = element(1, 'button', 'Go', 0.5, 0.5, { box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } });
    assert.match((await after(click, () => body.paint(0.5, 0.5), button)).detail, /no more than a highlight/);
  });

  test('a button lights up at once, and what it does may come later', async () => {
    const button = element(1, 'button', 'File', 0.5, 0.5, { box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } });
    const later = async (happens: () => void, target: Element, atOnce: () => void = () => {}, left: Box | null = null): Promise<string> => {
      const { detail, ms } = await after(click, () => { body.paint(0.5, 0.5); atOnce(); void clock.sleep(400).then(happens); }, target, left);
      return `${detail}, ${ms > 400 ? 'late' : 'at once'}`;
    };
    assert.equal(await later(() => body.paint(0.8, 0.8), button), 'the screen changed, late');
    assert.equal(await later(() => { body.title = 'Open'; }, button), 'now in front: "Open" (notes.exe), late');
    // The button that the pointer was on before goes dark, and that is no reaction either.
    assert.equal(await later(() => { body.title = 'Save'; }, button, () => body.paint(0.2, 0.2), { x: 0.15, y: 0.15, w: 0.1, h: 0.1 }), 'now in front: "Save" (notes.exe), late');
    // Nor is a caret that blinks somewhere else.
    assert.equal(await later(() => { body.title = 'Print'; }, button, () => body.paint(0.8, 0.2, 0)), 'now in front: "Print" (notes.exe), late');
    // A button that was pressed has the keyboard focus, and that alone is not what it does.
    body.things = [{ role: 'button', name: 'File', x: 0.5, y: 0.5 }, { role: 'edit', name: 'Coupon', x: 0.8, y: 0.8 }];
    const focusOn = (n: number) => (): void => { body.focus = body.things[n]!; };
    assert.equal(await later(focusOn(1), button, focusOn(0)), 'the keyboard focus is now on: edit "Coupon", late');
    body.focus = null;
    assert.match(await later(() => {}, button, focusOn(0)), /^only the thing itself looks different, .*, late$/);
    body.focus = null;
    // What was clicked before it may look different because of the pointer, or because of the button.
    const row = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
    assert.match(await later(() => body.paint(0.2, 0.2), button, () => {}, row), /^only the thing itself and what was clicked before it look different, .*, late$/);
    // Nobody waits like that for a picture, a map or a game, which only look different where they were clicked.
    assert.match(await later(() => {}, { ...button, role: 'image' }), /highlight, at once$/);
    // Nor for a switch that tells by itself how it stands now.
    body.things = [{ role: 'check box', name: 'Wi-Fi', x: 0.5, y: 0.5, value: 'off' }];
    const [wifi] = (await body.read(0)).elements;
    assert.equal(await later(() => {}, wifi!, () => { body.things[0]!.value = 'on'; }), 'the check box "Wi-Fi" is now "on", at once');
    body.things[0]!.value = 'off';
    assert.equal(await later(() => { body.things[0]!.value = 'on'; }, wifi!), 'the check box "Wi-Fi" is now "on", late');
  });

  test('Tab moves the focus, although hardly a pixel changes', async () => {
    body.things = [{ role: 'edit', name: 'Name', x: 0.5, y: 0.2 }, { role: 'edit', name: 'Mail', x: 0.5, y: 0.4 }];
    body.focus = body.things[0]!;
    const proof = await after({ do: 'press', keys: ['tab'] }, () => { body.focus = body.things[1]!; });
    assert.equal(proof.detail, 'the keyboard focus is now on: edit "Mail"');
  });

  test('the name of a window that is in front already is no button that failed', async () => {
    body.title = 'Calculator';
    const proof = await after(click, () => {}, element(1, 'text', 'Calculator', 0.5, 0.5));
    assert.deepEqual([proof.level, proof.detail, proof.idle], ['shown', 'the window "Calculator" (notes.exe) is in front already', true]);
    // A button of that name could have been meant to do something.
    const button = await after(click, () => {}, element(1, 'button', 'Calculator', 0.5, 0.5));
    assert.deepEqual([button.level, button.detail, button.idle], ['nothing', 'nothing on the screen changed; the window "Calculator" (notes.exe) is in front already', true]);
    assert.equal((await after(click, () => {}, element(1, 'text', 'Total', 0.5, 0.5))).level, 'nothing');
    // Most windows put what is open in front of the name of their program.
    body.title = 'Documents – Files';
    assert.equal((await after(click, () => {}, element(1, 'button', 'Files', 0.5, 0.5))).idle, true);
    assert.equal((await after(click, () => {}, element(1, 'button', 'Documents', 0.5, 0.5))).idle, undefined);
  });

  test('a click into the field that has the focus already is told as that', async () => {
    body.things = [{ role: 'edit', name: 'Name', x: 0.5, y: 0.5 }, { role: 'edit', name: 'Mail', x: 0.5, y: 0.8 }];
    const [name] = (await body.read(0)).elements;
    assert.equal((await after(click, () => { body.focus = body.things[0]!; }, name)).idle, undefined);
    assert.equal((await after(click, () => {}, name)).idle, true);
  });

  test('copying shows nothing, and is not waited for', async () => {
    const proof = await after({ do: 'press', keys: ['ctrl', 'c'] }, () => {});
    assert.match(proof.detail, /usual for this key/);
    assert.ok(proof.ms < 300);
  });

  test('clearing a field that is empty is no failure, and going to its end neither', async () => {
    const press = (...keys: string[]): Promise<Proof> => after({ do: 'press', keys }, () => {});
    const field: Thing = { role: 'edit', name: 'Message', x: 0.5, y: 0.5, value: '', beforeCaret: '' };
    body.things = [field, { role: 'list item', name: 'Trip plan', x: 0.5, y: 0.8 }];
    body.focus = field;
    const empty = 'nothing to see, because the edit "Message" is empty';
    for (const keys of [['ctrl', 'a'], ['delete'], ['backspace'], ['end']]) {
      const { level, detail, idle } = await press(...keys);
      assert.deepEqual([level, detail, idle], ['nothing', empty, true], keys.join('+'));
    }
    field.value = field.beforeCaret = 'Hello';
    for (const keys of [['ctrl', 'a'], ['ctrl', 'end']]) assert.deepEqual(await press(...keys).then(({ detail, idle }) => [detail, idle]), ['nothing to see, because the edit "Message" was like that already', true]);
    assert.equal((await press('delete')).idle, undefined, 'it should have taken something out');
    assert.equal((await press('f2')).idle, undefined);
    // Some programs tell only the words before the caret.
    delete field.value; field.beforeCaret = '';
    assert.match((await press('delete')).detail, /has nothing before its caret$/);
    // Some do not tell what a field holds at all.
    delete field.beforeCaret;
    assert.match((await press('delete')).detail, /was like that already$/);
    body.focus = body.things[1]!;
    assert.equal((await press('ctrl', 'a')).idle, undefined, 'files are something else');
  });

  test('of a document it says no more than it knows', async () => {
    const page: Thing = { role: 'document', name: 'Contract', x: 0.5, y: 0.5, beforeCaret: '' };
    body.things = [page];
    body.focus = page;
    const press = async (...keys: string[]): Promise<string> => {
      const { detail, idle } = await after({ do: 'press', keys }, () => {});
      return `${detail}${idle ? ', and that is fine' : ''}`;
    };
    // An empty one looks the same as one with the caret at its beginning.
    for (const keys of [['ctrl', 'a'], ['delete'], ['ctrl', 'home']]) assert.equal(await press(...keys), 'nothing to see, because the document "Contract" has nothing before its caret, and that is fine', keys.join('+'));
    // A web page is a document too, and this should have led to its end.
    assert.equal(await press('end'), 'nothing on the screen changed');
    delete page.beforeCaret;
    for (const keys of [['end'], ['ctrl', 'home']]) assert.equal(await press(...keys), 'nothing on the screen changed');
    assert.match(await press('ctrl', 'a'), /was like that already, and that is fine$/);
    page.value = 'https://example.com/inbox';
    assert.equal(await press('ctrl', 'end'), 'nothing on the screen changed');
    page.value = page.beforeCaret = 'Between Kim and Park';
    assert.match(await press('ctrl', 'end'), /was like that already, and that is fine$/);
  });

  test('nor is a key that leads to a field which has the focus already, as in a new tab', async () => {
    const [address, search, name]: Thing[] = ['Address and search bar', 'Search Documents', 'Name'].map((of, i) => ({ role: 'edit', name: of, x: 0.5, y: 0.2 + i / 10, value: '', beforeCaret: '' }));
    body.things = [address!, search!, name!];
    const press = async (field: Thing, ...keys: string[]): Promise<Proof> => {
      body.focus = field;
      return after({ do: 'press', keys }, () => {});
    };
    assert.deepEqual(await press(address!, 'ctrl', 'l').then(({ detail, idle }) => [detail, idle]), ['nothing to see, because the edit "Address and search bar" had the keyboard focus already', true]);
    assert.equal((await press(search!, 'ctrl', 'f')).idle, true);
    // The words must not go into some other field.
    for (const [field, key] of [[name!, 'l'], [search!, 'l'], [name!, 'f']] as const) assert.equal((await press(field, 'ctrl', key)).idle, undefined);
  });

  test('unless the file has no name yet: then a dialog comes, and it may take a moment', async () => {
    const save: Deed = { do: 'press', keys: ['ctrl', 's'] };
    const proof = await after(save, () => { void clock.sleep(700).then(() => { body.title = 'Save as'; body.paint(0.5, 0.5, 6); }); });
    assert.match(proof.detail, /now in front: "Save as"/);
    assert.match((await after(save, () => {})).detail, /usual for this key/);
  });

  test('half a text is a failure, not a success', async () => {
    body.things = [{ role: 'edit', name: 'Name', x: 0.5, y: 0.2, value: '', beforeCaret: '' }];
    body.focus = body.things[0]!;
    const proof = await after({ do: 'type', text: 'Hello there' }, () => { body.focus!.beforeCaret = 'Hello'; });
    assert.equal(proof.level, 'failed');
    assert.match(proof.detail, /did not arrive as written; the edit "Name" holds "Hello"/);
  });

  test('a text that stood there before is no proof that it was written now', async () => {
    body.things = [{ role: 'edit', name: 'City', x: 0.5, y: 0.2, value: 'Lisbon', beforeCaret: 'Lisbon' }];
    body.focus = body.things[0]!;
    const proof = await after({ do: 'type', text: 'Lisbon' }, () => {});
    assert.deepEqual([proof.level, proof.detail], ['reacted', 'the edit "City" holds "Lisbon", as it did before']);
    const added = await after({ do: 'type', text: 'Lisbon' }, () => { body.focus!.value = body.focus!.beforeCaret = 'LisbonLisbon'; });
    assert.equal(added.level, 'shown');
  });

  test('it says which field has the words, and what they stand behind', async () => {
    body.things = [{ role: 'edit', name: 'To', x: 0.5, y: 0.2, value: '', beforeCaret: '' }];
    body.focus = body.things[0]!;
    const type = (text: string) => after({ do: 'type', text }, () => { body.focus!.value = body.focus!.beforeCaret = `${body.focus!.value}${text}`; });
    assert.deepEqual(await type('Thursday is fine.').then(({ level, detail }) => [level, detail]), ['shown', 'the edit "To" holds the text']);
    // The name for a copy, written into the note itself.
    body.things = [{ role: 'edit', name: 'Note text', x: 0.5, y: 0.2, value: 'Socks\nCharger\nBook', beforeCaret: 'Socks\nCharger\nBook' }];
    body.focus = body.things[0]!;
    assert.equal((await type('Winter packing')).detail, 'the edit "Note text" holds the text, behind "Socks Charger Book"');
  });

  test('Enter at the end of a message empties the field, as it should', async () => {
    body.things = [{ role: 'edit', name: 'Message', x: 0.5, y: 0.8, beforeCaret: 'Hel', value: 'Hel' }];
    body.focus = body.things[0]!;
    const proof = await after({ do: 'type', text: 'lo\n' }, () => { body.focus!.beforeCaret = ''; body.focus!.value = ''; });
    assert.equal(proof.level, 'reacted');
    // It was empty before too. Whoever hears that nothing arrived sends it once more.
    const sent = await after({ do: 'type', text: 'See you at six.\n' }, () => body.paint(0.5, 0.3));
    assert.deepEqual([sent.level, sent.detail], ['reacted', 'after the Enter, the edit "Message" is empty; look whether the text was taken']);
    assert.ok(sent.ms < 400);
    const lost = await after({ do: 'type', text: 'See you at six.\n' }, () => {});
    assert.deepEqual([lost.level, lost.detail], ['nothing', 'the text did not arrive; the edit "Message" is empty']);
  });

  test('a text with Tab or Enter in it goes through several fields', async () => {
    const form = (...names: string[]) => names.map((name, i) => ({ role: 'edit', name, x: 0.5, y: 0.2 + i / 5, value: '', beforeCaret: '' }));
    const type = async (text: string, names: string[], ...parts: string[]) => {
      body.things = form(...names);
      body.focus = body.things[0]!;
      const { level, detail } = await after({ do: 'type', text }, () => parts.forEach((part, i) => {
        body.focus = body.things[i]!;
        body.focus.value = body.focus.beforeCaret = part;
      }));
      return `${level}: ${detail}`;
    };
    assert.equal(await type('Kim\tkim@example.com', ['Name', 'Mail'], 'Kim', 'kim@example.com'), 'reacted: the edit "Mail" holds "kim@example.com", the end of the text; look where the rest of it went');
    assert.equal(await type('Kim\t', ['Name', 'Mail'], 'Kim', ''), 'reacted: after the Tab, the keyboard focus is on the edit "Mail"');
    assert.equal(await type('12\n', ['A1', 'A2'], '12', ''), 'reacted: after the Enter, the keyboard focus is on the edit "A2"');
    // Its first line was sent, or got lost. Either way there is something to look at.
    assert.match(await type('Hi Mina,\nare you there?', ['Message'], 'are you there?'), /^reacted: the edit "Message" holds "are you there\?", the end of the text; look where/);
    assert.match(await type('Hi Mina, are you there?', ['Message'], 'you there?'), /^failed/);
  });

  test('a heavy editor is waited for as long as the text is growing', async () => {
    body.things = [{ role: 'edit', name: 'Report', x: 0.5, y: 0.5, value: '', beforeCaret: '' }];
    body.focus = body.things[0]!;
    const { focus } = body;
    const write = (text: string): void => { focus!.value = focus!.beforeCaret = text; };
    const text = Array.from({ length: 20 }, (_, i) => `This is sentence number ${i} of the report about the harbour. `).join('');
    const grow = async (until: number): Promise<void> => {
      for (let n = 0; n < until; n += 25) { await clock.sleep(100); write(text.slice(0, n + 25)); }
    };
    const whole = await after({ do: 'type', text }, () => void grow(text.length));
    assert.deepEqual([whole.level, whole.ms > 4000], ['shown', true]);
    const half = await after({ do: 'type', text }, () => void grow(500));
    assert.deepEqual([half.level, half.ms > 2500, half.ms < 3500], ['failed', true, true]);
    // The output of a command goes on for ever.
    void (async () => { for (let n = 0; n < 900; n++) { await clock.sleep(100); write(`line ${n}`); } })();
    assert.ok((await after({ do: 'type', text: 'ping -t localhost\n' }, () => {})).ms < 1500);
  });

  test('a program that is busy with the words is asked again, but not one that never tells anything', async () => {
    body.things = [{ role: 'document', name: 'Text Editor', x: 0.5, y: 0.5, value: '', beforeCaret: '' }];
    body.focus = body.things[0]!;
    const { focus } = body;
    const front = body.front.bind(body);
    let busyUntil = 0;
    body.front = async () => ({ ...await front(), ...(clock.now() < busyUntil && { focus: null, late: true }) });
    const type = (text: string, busyFor: number): ReturnType<typeof after> => after({ do: 'type', text }, () => {
      busyUntil = clock.now() + busyFor;
      focus!.value = focus!.beforeCaret = text;
      body.paint(0.5, 0.5);
    });
    assert.equal((await type('Hello', 600)).level, 'shown');
    const [never, silent] = [await type('Good morning', 60_000), await type('Good night', 60_000)];
    for (const { detail } of [never, silent]) assert.equal(detail, 'the screen changed, but this program has not said yet what stands there; look whether it is there');
    assert.deepEqual([never.ms > 800, never.ms < 1200, silent.ms < 300], [true, true, true], `${never.ms} and ${silent.ms} ms`);
  });

  test('a field that has told its text before is not one that cannot be read', async () => {
    const type = async (text: string, tellsAfter: number): ReturnType<typeof after> => {
      const field = { role: 'document', name: 'Text Editor', x: 0.5, y: 0.5, beforeCaret: '' } as (typeof body.things)[number];
      body.things = [field];
      body.focus = field;
      return after({ do: 'type', text }, () => {
        delete field.beforeCaret;
        body.paint(0.5, 0.5);
        void clock.sleep(tellsAfter).then(() => { field.beforeCaret = text; });
      });
    };
    assert.equal((await type('Hello', 600)).level, 'shown');
    const { level, detail, ms } = await type('Good morning', 60_000);
    assert.deepEqual([level, detail, ms < 1200], ['reacted', 'the screen changed, but this program has not said yet what stands there; look whether it is there', true]);
  });

  test('where the text cannot be read, the picture decides and says so', async () => {
    body.things = [{ role: 'custom', name: 'Canvas', x: 0.5, y: 0.5 }];
    body.focus = body.things[0]!;
    assert.match((await after({ do: 'type', text: 'Hi' }, () => body.paint(0.5, 0.5))).detail, /does not let its text be read; look whether it is there/);
    assert.equal((await after({ do: 'type', text: 'Hi' }, () => {})).level, 'nothing');
  });

  test('letters typed on an entry of a list are no text anywhere, and it says so', async () => {
    const mail = { role: 'list item', name: 'Mina Park, Lunch on Thursday?', x: 0.2, y: 0.3 };
    body.things = [mail, { role: 'edit', name: 'Message', x: 0.6, y: 0.5 }];
    body.focus = mail;
    const type = async (happens: () => void): Promise<string> => (await after({ do: 'type', text: 'Fine.\n' }, happens)).detail;
    const nowhere = 'the keyboard focus was on the list item "Mina Park, Lunch on Thursday?", which is no text field';
    assert.equal(await type(() => body.paint(0.5, 0.5)), `the screen changed, but ${nowhere}; look whether it is there`);
    assert.equal(await type(() => {}), `nothing on the screen changed; ${nowhere}`);
    // A chat may have moved the focus into its field at the first letter.
    assert.match(await type(() => { body.focus = body.things[1]!; body.paint(0.6, 0.5); }), /does not let its text be read/);
    // Many calculators take figures wherever the focus is.
    body.focus = body.things[0] = { role: 'button', name: '7', x: 0.2, y: 0.3 };
    assert.match(await type(() => body.paint(0.5, 0.5)), /does not let its text be read/);
  });

  describe('in a list that a combo box has opened', () => {
    const entry = (name: string, y: number) => ({ role: 'list item', name, x: 0.5, y });
    beforeEach(() => {
      body.things = [{ role: 'combo box', name: 'Time zone', x: 0.5, y: 0.2, value: 'London' }, entry('London', 0.3), entry('Reykjavik', 0.4)];
      body.focus = body.things[1]!;
    });
    /** The list is gone, and the box has the focus and this in it. */
    const take = (value: string): void => {
      body.things = [{ ...body.things[0]!, value }];
      body.focus = body.things[0]!;
      body.paint(0.5, 0.4, 3);
    };
    const press = (key: string): Deed => ({ do: 'press', keys: [key] });

    test('a click on an entry has chosen it when the box says so', async () => {
      const target = element(3, 'list item', 'Reykjavik', 0.5, 0.4);
      const { level, detail } = await after({ ...click, at: { x: 0.5, y: 0.4 } }, () => take('Reykjavik'), target);
      assert.deepEqual([level, detail], ['shown', 'the combo box "Time zone" is now "Reykjavik"']);
    });

    test('and so has Enter on it, while Esc leaves everything as it was', async () => {
      body.focus = body.things[2]!;
      assert.deepEqual((await after(press('enter'), () => take('Reykjavik'))).detail, 'the combo box "Time zone" is now "Reykjavik"');
      body.things.push(entry('London', 0.3), entry('Reykjavik', 0.4));
      body.focus = body.things[2]!;
      const { level, detail } = await after(press('esc'), () => take('London'));
      assert.deepEqual([level, detail], ['reacted', 'the keyboard focus is now on: combo box "Time zone", holding "London"']);
    });

    test('letters lead to the entry that begins with them', async () => {
      const type = async (text: string) => {
        body.focus = body.things[1]!;
        const { level, detail } = await after({ do: 'type', text }, () => { body.focus = body.things[2]!; body.paint(0.5, 0.4); });
        return [level, detail];
      };
      assert.deepEqual(await type('Reykjavik'), ['shown', 'the keyboard focus is now on: list item "Reykjavik"']);
      assert.deepEqual(await type('Rey'), ['reacted', 'the keyboard focus is now on: list item "Reykjavik"']);
      const { level, detail } = await after({ do: 'type', text: 'Reykjavik\n' }, () => take('Reykjavik'));
      assert.deepEqual([level, detail], ['shown', 'the combo box "Time zone" is now "Reykjavik"']);
    });
  });

  test('a program that is busy with the window it opens is waited for, but not for ever', async () => {
    const front = body.front.bind(body);
    for (const [busyFor, detail, longest] of [[1000, 'now in front: "Save As" (notes.exe)', 1300], [60_000, 'the screen changed', 1700]] as const) {
      body.title = 'Notes';
      let opensAt = -Infinity;
      body.front = async () => {
        const isBusy = clock.now() < opensAt;
        if (!isBusy && opensAt > 0) body.title = 'Save As';
        return { ...await front(), ...(isBusy && { late: true }) };
      };
      const proof = await after({ do: 'press', keys: ['ctrl', 's'] }, () => { opensAt = clock.now() + busyFor; body.paint(0.5, 0.5, 8); });
      assert.deepEqual([proof.level, proof.detail], ['reacted', detail]);
      assert.ok(proof.ms <= longest, `it took ${proof.ms} ms`);
    }
    // One that never says it is not busy, and every step would wait for it.
    body.front = async () => ({ ...await front(), late: true });
    const { ms } = await after({ do: 'press', keys: ['f5'] }, () => body.paint(0.5, 0.5, 8));
    assert.ok(ms < 500, `it took ${ms} ms`);
  });

  test('an app that needs three seconds to start is waited for', async () => {
    const proof = await after({ do: 'open', what: 'Calculator' }, () => { void clock.sleep(3000).then(() => { body.app = 'calc.exe'; body.title = 'Calculator'; }); });
    assert.equal(proof.level, 'shown');
  });

  test('an app that was in front already counts', async () => {
    body.title = 'Notes';
    const proof = await after({ do: 'open', what: 'Notes' }, () => {});
    assert.match(proof.detail, /in front already/);
  });

  test('a page about an app is not the app, and a title that goes on is no new window', async () => {
    const excel = (): void => { void clock.sleep(4000).then(() => { body.app = 'excel.exe'; body.title = 'Book1 - Excel'; body.window = 2; }); };
    for (const title of ['Excel tutorial for beginners - YouTube - Google Chrome', '(3) Inbox - Google Chrome', '12% complete']) {
      Object.assign(body, { app: 'chrome.exe', title, window: 1 });
      const proof = await after({ do: 'open', what: 'Excel' }, () => { excel(); body.title = title.replace('3', '4').replace('12', '13'); });
      assert.deepEqual([proof.level, proof.detail], ['shown', 'in front: "Book1 - Excel" (excel.exe)'], title);
    }
    // An address opens in the same window.
    Object.assign(body, { app: 'chrome.exe', title: 'Inbox - Google Chrome', window: 1 });
    assert.equal((await after({ do: 'open', what: 'https://example.com' }, () => { body.title = 'Example Domain - Google Chrome'; })).level, 'reacted');
    assert.deepEqual((await after({ do: 'open', what: 'Chrome' }, () => {})).level, 'shown');
  });

  test('a clock in the title is no news', async () => {
    for (const [title, later] of [['24:59 - Timer', '24:58 - Timer'], ['10% uploaded - Drive', '11% uploaded - Drive'], ['⠋ build', '⠙ build']] as const) {
      body.title = title;
      assert.equal((await after(click, () => { body.title = later; })).level, 'nothing', title);
    }
    body.title = 'Order 1001';
    assert.equal((await after(click, () => { body.title = 'Order 1002'; })).level, 'reacted');
  });
});

describe('aiming', () => {
  const scene = (elements: Element[]): Scene => ({ app: 'a.exe', title: '', elevated: false, focus: null, elements, complete: true });
  const buttons = scene([element(1, 'button', 'Save', 0.2, 0.5), element(2, 'button', 'Delete', 0.3, 0.5), element(3, 'button', 'Copy', 0.8, 0.5), element(4, 'button', 'Copy', 0.9, 0.9)]);
  const hit = (result: Aim | { problem: string }): string | undefined => ('problem' in result ? result.problem : result.element?.name);
  const spot = (x: number, y: number) => ({ by: 'spot', spot: { x, y } }) as const;

  test('by number', () => assert.equal(hit(aim({ by: 'element', id: 2 }, '', buttons)), 'Delete'));
  test('a number that does not exist', () => assert.match(hit(aim({ by: 'element', id: 9 }, '', buttons))!, /no element #9/));
  test('a wrong number gives way to the right name', () => assert.equal(hit(aim({ by: 'element', id: 2 }, 'Save', buttons)), 'Save'));
  test('not when two things carry the name', () => assert.equal(hit(aim({ by: 'element', id: 2 }, 'Copy', buttons)), 'Delete'));
  test('by name alone, when it leaves no doubt', () => {
    const named = (name: string) => hit(aim({ by: 'name', name }, name, more));
    const more = scene([...buttons.elements, element(5, 'text', 'City', 0.2, 0.1), element(6, 'edit', 'City', 0.4, 0.1), element(7, 'list item', 'Mina Park, Lunch on Thursday?', 0.4, 0.2), element(8, 'text', 'Total', 0.4, 0.3)]);
    assert.equal(named('save'), 'Save');
    assert.equal(named('Total'), 'Total');
    const field = aim({ by: 'name', name: 'City' }, 'City', more);
    assert.equal('problem' in field ? field.problem : field.element?.role, 'edit', 'and not the word beside it');
    assert.match(named('Copy')!, /more than one thing is called so\. .* like #3 "Copy"$/);
    assert.match(named('Mina Park')!, /nothing in the list is called exactly so\. .* like #7 "Mina Park, Lunch on Thursday\?"$/);
    assert.match(named('Print')!, /nothing in the list is called exactly so\. Give the number of what you mean$/);
  });
  test('a near miss is pulled in by the name', () => assert.equal(hit(aim(spot(0.2, 0.55), 'Save', buttons)), 'Save'));
  test('a far miss is not', () => assert.equal(hit(aim(spot(0.2, 0.9), 'Save', buttons)), undefined));
  test('the smallest thing around a spot is what gets hit', () => {
    const nested = scene([element(1, 'pane', 'Page', 0.5, 0.5, { box: { x: 0, y: 0, w: 1, h: 1 } }), element(2, 'link', 'Home', 0.5, 0.5)]);
    assert.equal(hit(aim(spot(0.5, 0.5), '', nested)), 'Home');
  });
  test('the middle is taken from the part that is on the display', () => {
    const wide = scene([element(1, 'button', 'Wide', 0, 0, { box: { x: 0.6, y: 0.1, w: 1, h: 0.1 } })]);
    const result = aim({ by: 'element', id: 1 }, '', wide);
    assert.ok(!('problem' in result) && result.at.x > 0.75 && result.at.x < 0.85);
  });
});
