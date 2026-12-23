import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { aim, type Aim } from '../src/core/aim.ts';
import { changedNear, compare, countCells, holds, prove, sameName } from '../src/core/proof.ts';
import type { Deed, Element, Fingerprint, Proof, Scene } from '../src/core/types.ts';
import { FakeBody, FakeClock, element } from './support/fakes.ts';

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
  test('of a long text the end is enough', () => {
    const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    assert.equal(holds(field({ beforeCaret: long.slice(-400) }), long), true);
    assert.equal(holds(field({ beforeCaret: 'word199' }), long), false, 'a few letters are no proof of a long text');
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

describe('what a step showed', () => {
  let clock: FakeClock;
  let body: FakeBody;
  beforeEach(() => { clock = new FakeClock(); body = new FakeBody(clock); body.armed = true; });

  async function after(deed: Deed, happens: () => void, target: Element | null = null): Promise<Proof & { ms: number }> {
    const before = { print: await body.glance(), scene: await body.front() };
    const start = clock.now();
    happens();
    const proof = await prove(deed, target, { body, clock, signal: new AbortController().signal, before, restless: null });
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
    assert.deepEqual([button.level, button.detail], ['nothing', 'nothing on the screen changed; the window "Calculator" (notes.exe) is in front already']);
    assert.equal((await after(click, () => {}, element(1, 'text', 'Total', 0.5, 0.5))).level, 'nothing');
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
  });

  test('where the text cannot be read, the picture decides and says so', async () => {
    body.things = [{ role: 'custom', name: 'Canvas', x: 0.5, y: 0.5 }];
    body.focus = body.things[0]!;
    assert.match((await after({ do: 'type', text: 'Hi' }, () => body.paint(0.5, 0.5))).detail, /look whether it is there/);
    assert.equal((await after({ do: 'type', text: 'Hi' }, () => {})).level, 'nothing');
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
