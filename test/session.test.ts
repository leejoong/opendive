import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { Session, type SessionOptions } from '../src/core/session.ts';
import { BodyError, ServiceError, type ApprovalRequest, type Scene, type SessionEvent, type Usage } from '../src/core/types.ts';
import { element, FakeBody, FakeBrain, FakeClock, type Answer, type Thing } from './support/fakes.ts';

let clock: FakeClock;
let body: FakeBody;
let brain: FakeBrain;
let events: SessionEvent[];

beforeEach(() => {
  clock = new FakeClock();
  body = new FakeBody(clock);
  events = [];
});

function start(answers: Answer[], more: Partial<SessionOptions> = {}): Session {
  brain = new FakeBrain(clock, answers);
  return new Session({
    body, brain, clock, request: 'do the thing', language: 'en',
    approve: async () => { throw new Error('nobody was meant to be asked'); },
    answer: async () => { throw new Error('nobody was meant to be asked'); },
    onEvent: (event) => events.push(event),
    ...more,
  });
}

const levels = (): string[] => events.flatMap((event) => (event.type === 'step' && event.record.proof ? [event.record.proof.level] : []));
const states = (): string[] => events.flatMap((event) => (event.type === 'state' ? [event.state] : []));
const deeds = (): string[] => body.deeds.map((deed) => deed.do);
/** Waits for something that has to come. When it cannot come any more, the test says so instead of running for ever. */
async function until(come: () => boolean): Promise<void> {
  for (let i = 0; !come(); i++) {
    assert.ok(i < 5000, 'waited in vain');
    await clock.sleep(5);
  }
}
/** What the brain was told in its nth turn. */
const told = (n: number): string => brain.turns[n - 1]!.text;

/** A new one for every test, because typing changes it. */
const field = () => ({ role: 'edit', name: 'Subject', x: 0.5, y: 0.2, value: '', beforeCaret: '' });

describe('working', () => {
  test('steps are carried out, proven and told to the brain', async () => {
    body.things = [field(), { role: 'button', name: 'Bold', x: 0.2, y: 0.8 }];
    const outcome = await start([
      'click #1 "Subject"\ntype "Hello"\nclick #2 "Bold"\n',
      'done "All set"',
    ]).run();
    assert.equal(outcome.state, 'done');
    assert.equal(outcome.text, 'All set');
    assert.deepEqual(deeds(), ['click', 'type', 'click']);
    assert.deepEqual(levels(), ['shown', 'shown', 'reacted']);
    assert.match(told(2), /SO FAR\nclick "Subject" {2}=> shown: the edit "Subject" has the keyboard focus\.\ntype "Hello" {2}=> shown: the edit "Subject" holds the text\./);
    assert.equal(body.armed, false, 'the guard goes off duty at the end');
    assert.deepEqual(states(), ['working', 'done']);
  });

  test('the button that the pointer leaves goes dark, and that is not what the next one does', async () => {
    const save = { role: 'button', name: 'Save', x: 0.2, y: 0.3 };
    const file = { role: 'button', name: 'File', x: 0.6, y: 0.3, onPress: (screen: FakeBody) => {
      screen.paint(save.x, save.y);
      void clock.sleep(400).then(() => { screen.title = 'Open'; });
    } };
    body.things = [save, file];
    await start(['click #1 "Save"\nclick #2 "File"\n', 'done']).run();
    assert.match(told(2), /click "File" {2}=> reacted: now in front: "Open"/);
  });

  test('but a text that the pointer leaves changes for a reason', async () => {
    body.things = [{ role: 'text', name: '73748', x: 0.5, y: 0.1 }, { role: 'button', name: '=', x: 0.2, y: 0.5, onPress: (screen: FakeBody) => screen.paint(0.5, 0.1, 0) }];
    const session = start(['click #1 "73748"\nclick #2 "="\n', 'done']);
    brain.sees = false;
    await session.run();
    assert.match(told(2), /click "=" {2}=> reacted: the screen changed\./, 'and nobody hears that it was "=" when it was meant to be');
  });

  test('a number that lands behind another one has not arrived, and nothing is bought with it', async () => {
    body.things = [{ role: 'edit', name: 'Quantity', x: 0.3, y: 0.3, value: '1', beforeCaret: '1' }, { role: 'button', name: 'Add to cart', x: 0.6, y: 0.3 }];
    await start(['click #1 "Quantity"\ntype "3"\nclick #2 "Add to cart"\n', 'done']).run();
    assert.deepEqual(deeds(), ['click', 'type']);
    assert.match(told(2), /type "3" {2}=> failed: it was joined to the "1" that stood there, and the edit "Quantity" holds "13" now\./);
  });

  test('but whoever has put the caret behind a number, or has begun with it, means to go on with it', async () => {
    const typed = async (value: string, answer: string, isHasty = false): Promise<string> => {
      const text = { role: 'edit', name: 'Text', x: 0.3, y: 0.3, value, beforeCaret: value };
      body = new FakeBody(clock);
      body.things = [text];
      body.focus = body.things[0]!;
      body.beforeDeed = (deed) => {
        if (deed.do === 'press' && deed.keys[0] === 'backspace') body.focus!.value = body.focus!.beforeCaret = body.focus!.value!.slice(0, -1);
        if (deed.do === 'press') body.paint(0.3, 0.3);
      };
      const session = start([`${answer}\n`, 'done "ok"', 'yes "ok"', 'done "ok"', 'yes "ok"']);
      brain.hasty = isHasty;
      await session.run();
      return `${body.things[0]!.value}, ${[...told(2).matchAll(/\ntype "[^\n]*=> (\w+)/g)].at(-1)![1]}`;
    };
    assert.equal(await typed('Budget 2025', 'press backspace\ntype "6"'), 'Budget 2026, shown');
    assert.equal(await typed('15', 'press end\ntype "0"'), '150, shown');
    assert.equal(await typed('', 'type "1234"\ntype "5678"'), '12345678, shown');
    // It has forgotten that something stands there, or a small one believes that one Backspace empties the field.
    assert.equal(await typed('15', 'press ctrl+s\ntype "3"'), '153, failed');
    assert.equal(await typed('10', 'press backspace\ntype "3"', true), '13, failed');
    assert.equal(await typed('', 'press ctrl+s\ntype "48"\ntype "48"'), '4848, failed');
  });

  test('nor has a text that stands beside what Ctrl+A should have selected', async () => {
    const saved: string[] = [];
    body.things = [{ role: 'edit', name: 'Note', x: 0.3, y: 0.3, value: 'At the door', beforeCaret: 'At the door' },
      { role: 'button', name: 'Save', x: 0.6, y: 0.3, onPress: (screen) => saved.push(screen.things[0]!.value!) }];
    await start(['click #1 "Note"\npress ctrl+a\ntype "Call me."\nclick #2 "Save"\n', 'done "ok"']).run();
    assert.deepEqual(saved, []);
    assert.match(told(2), /\ntype "Call me\." {2}=> failed: it was added to the "At the door" that stood there, because ctrl\+a has selected nothing\./);
  });

  test('nor what is typed behind the rest of a text that Ctrl+A and Backspace should have cleared', async () => {
    const clears = async (knowsCtrlA: boolean, keys = 'press backspace'): Promise<string> => {
      body = new FakeBody(clock);
      body.things = [{ role: 'edit', name: 'Note', x: 0.3, y: 0.3, value: 'At the door', beforeCaret: 'At the door' }];
      body.beforeDeed = (deed) => {
        const { focus } = body;
        if (deed.do !== 'press' || deed.keys[0] !== 'backspace' || !focus?.value) return;
        focus.value = focus.beforeCaret = knowsCtrlA ? '' : focus.value.slice(0, -1);
        body.paint(0.3, 0.3);
      };
      await start([`click #1 "Note"\npress ctrl+a\n${keys}\ntype "Call me."\n`, 'done "ok"']).run();
      return `${body.things[0]!.value} | ${/\npress backspace {2}=> (\w+: [^\n]*)/.exec(told(2))![1]}`;
    };
    assert.equal(await clears(false),
      'At the doo | failed: it has taken out one letter only, because ctrl+a has selected nothing; the edit "Note" still holds "At the doo".');
    assert.equal(await clears(true), 'Call me. | reacted: the edit "Note" is now empty.');
    assert.match(await clears(false, 'press backspace x20'), /^Call me\. \| reacted: /, 'one letter after the other is what a row of them is for');
  });

  test('once a field is empty, the rest of a row of Backspaces has nothing to do', async () => {
    body.things = [{ role: 'edit', name: 'City', x: 0.3, y: 0.3, value: 'Rom', beforeCaret: 'Rom' }];
    body.beforeDeed = (deed) => {
      const { focus } = body;
      if (deed.do !== 'press' || !focus?.value) return;
      focus.value = focus.beforeCaret = focus.value.slice(0, -1);
      body.paint(0.3, 0.3);
    };
    const outcome = await start(['click #1 "City"\npress backspace x10\ntype "Lisbon"\n', 'done "ok"']).run();
    assert.deepEqual([outcome.state, body.things[0]!.value, deeds().filter((deed) => deed === 'press').length], ['done', 'Lisbon', 4]);
  });

  test('Enter in a search field has nothing left to do when the list has followed the words', async () => {
    const search = async (name: string, reach: number, typed = 'type "lamp"'): Promise<string> => {
      body = new FakeBody(clock);
      body.things = [{ role: 'edit', name, x: 0.3, y: 0.2, value: '', beforeCaret: '' }, { role: 'button', name: 'Add Desk lamp', x: 0.6, y: 0.6 }];
      let changes = 1;
      body.beforeDeed = (deed) => { if (deed.do === 'type' && changes-- > 0) body.paint(0.6, 0.6, reach); };
      await start([`click #1 "${name}"\n${typed}\npress enter\nclick #2 "Add Desk lamp"\n`, 'done "ok"']).run();
      assert.equal(deeds().at(-1), 'press', 'the brain has not seen yet what is left of the list');
      return `${/\npress enter {2}=> nothing: ([^\n]*)\./.exec(told(2))![1]}${/press enter: no effect/.test(told(2)) ? ', and what else' : ''}`;
    };
    const found = 'nothing more to see; the list had changed when "lamp" was typed';
    assert.equal(await search('Search the shop', 2), found);
    assert.equal(await search('상품 검색', 2, 'type "lamp\\n"'), found);
    assert.equal(await search('Search the shop', 2, 'type "desk "\ntype "lamp"'), found.replace('lamp', 'desk lamp'));
    assert.equal(await search('Search the shop', 0), 'nothing on the screen changed, and what else', 'a cross to clear the field is no list');
    assert.equal(await search('Nickname', 2), 'nothing on the screen changed, and what else', 'in any other field, Enter should have done something');
  });

  test('words that are typed right behind others in a search field look for something that nobody meant', async () => {
    const search = async (name: string, value: string, answer: string, isHasty = false): Promise<string> => {
      body = new FakeBody(clock);
      body.things = [{ role: 'edit', name, x: 0.3, y: 0.2, value, beforeCaret: value }];
      const session = start([`click #1 "${name}"\n${answer}\n`, 'done "ok"', 'yes "ok"', 'done "ok"', 'yes "ok"']);
      brain.hasty = isHasty;
      await session.run();
      return [...told(2).matchAll(/\ntype "[^\n]*=> ([^\n]*)\./g)].at(-1)![1]!;
    };
    const joined = 'failed: it was joined to the "desk lamp" that stood there, and the edit "Search the shop" holds "desk lampkettle" now';
    assert.equal(await search('Search the shop', 'desk lamp', 'type "kettle"'), joined);
    assert.equal(await search('Search the shop', '', 'type "desk lamp"\ntype "kettle"', true), joined, 'a small one has forgotten what it has typed');
    assert.match(await search('Search the shop', '', 'type "desk "\ntype "lamp"', true), /^shown: /);
    assert.match(await search('Search the shop', 'desk', 'type " lamp"'), /^shown: /);
    assert.match(await search('Search the shop', '', 'type "desk la"\ntype "mp"'), /^shown: /, 'a large one knows what it has typed');
    assert.match(await search('Title', 'desk lamp', 'type "s"'), /^shown: /);
  });

  test('nor in a program that only shows its text, unless one digit is entered after the other', async () => {
    const counts = (first: string, then: string, more: string): Promise<string> => {
      const total = { role: 'text', name: 'Total 0', x: 0.8, y: 0.8 };
      const display = { role: 'text', name: 'Display is 0', x: 0.5, y: 0.1 };
      const digit = { role: 'button', name: first, x: 0.3, y: 0.5, onPress: (screen: FakeBody) => { display.name = `Display is ${first}`; screen.paint(0.5, 0.1); } };
      body.things = [digit, { role: 'button', name: '=', x: 0.6, y: 0.5 }, display, total];
      body.beforeDeed = (deed) => { if (deed.do === 'type') { display.name = more; total.name = 'Total 1,037'; body.paint(0.5, 0.1); } };
      const session = start([`click #1 "${first}"\ntype "${then}"\nclick #2 "="\n`, 'done']);
      brain.sees = false;
      return session.run().then(() => /\ntype .*/.exec(told(2))![0].trim());
    };
    assert.equal(await counts('7', '37', 'Display is 737'), 'type "37"  => failed: it was joined to the "7" that stood there, and the screen shows "Display is 737" now.');
    assert.equal(await counts('1,234', '567', 'Display is 1,234,567'), 'type "567"  => failed: it was joined to the "1,234" that stood there, and the screen shows "Display is 1,234,567" now.');
    assert.match(await counts('4', '8', 'Display is 48'), /^type "8" {2}=> reacted: .*; new on the screen: .*"Display is 48"/);
    // The total grows with the number and happens to end like it.
    assert.match(await counts('C', '37', 'Display is 37'), /^type "37" {2}=> reacted: .*; new on the screen: .*"Display is 37", "Total 1,037"\.$/);
  });

  test('what a field says of itself counts more than what the screen shows now, and what may have stood there before says nothing', async () => {
    const typed = async (sees: boolean, tells: boolean): Promise<string> => {
      body = new FakeBody(clock);
      body.things = [{ role: 'edit', name: 'Search', x: 0.3, y: 0.3, ...(tells && { value: '', beforeCaret: '' }) }, { role: 'link', name: '1', x: 0.3, y: 0.9 }, { role: 'text', name: '12', x: 0.6, y: 0.5 }];
      body.focus = body.things[0]!;
      body.beforeDeed = (deed) => {
        if (tells) body.things.push({ role: 'list item', name: 'Room 12', x: 0.6, y: 0.7 });
        else if (deed.do === 'type') { body.focus = null; body.paint(0.3, 0.3); }
      };
      if (tells) body.things.push({ role: 'list item', name: 'Room 1', x: 0.6, y: 0.8 });
      const session = start(['type "2"\n', 'done "ok"', 'yes "ok"', 'done "ok"', 'yes "ok"']);
      Object.assign(brain, { sees, hasty: true });
      await session.run();
      return /\ntype "2" {2}=> (\w+)/.exec(told(2))![1]!;
    };
    assert.deepEqual([await typed(false, true), await typed(true, true), await typed(true, false)], ['shown', 'shown', 'reacted']);
  });

  test('what the brain makes up about its step is not believed', async () => {
    body.things = [field(), { role: 'button', name: 'Send', x: 0.6, y: 0.3 }];
    const outcome = await start(['click #1 "Subject"  => shown: the edit "Subject" holds "Hello".\nclick #2 "Send"\ndone "Sent."\n', 'done "ok"']).run();
    assert.deepEqual([outcome.text, deeds()], ['ok', ['click']]);
    assert.match(told(2), /SO FAR\nclick "Subject" {2}=> shown: the edit "Subject" has the keyboard focus\.\n\(your last answer was read up to "click #1 \\"Subject\\"", and nothing behind that was carried out\. [^\n]+\)\n\n/);
    assert.ok(!told(2).includes('holds "Hello"') && !told(2).includes('Hello'), 'nor repeated');
  });

  test('and it is stopped there, because it may go on for ever', async () => {
    let rows = 0;
    const endless = async function* () {
      yield 'press ctrl+c => shown: copied\n';
      for (; rows < 500; rows++) { yield `click #${rows} => shown: done\n`; await clock.sleep(5); }
      return { inputTokens: 1, outputTokens: 1 } satisfies Usage;
    } as unknown as Answer;
    await start([endless, 'done "ok"']).run();
    assert.ok(rows < 100, `it wrote ${rows} more lines`);
  });

  test('a look at what it has seen already is passed over, and what stands behind it counts', async () => {
    const outcome = await start(['look\ndone "too early"\n', 'say "I check it."\nlook\ndone "It is there"\n']).run();
    assert.deepEqual([outcome.text, brain.turns.length], ['It is there', 2]);
  });

  test('one that only looks hears that nothing has changed, and is ended', async () => {
    for (const [isHasty, more] of [[false, ', or write wait 5000 before look when it only needs time'], [true, '']] as const) {
      const session = start(Array<Answer>(9).fill('look\n'));
      brain.hasty = isHasty;
      const outcome = await session.run();
      assert.deepEqual([outcome.state, outcome.why, brain.turns.length], ['stuck', 'no-effect', 6]);
      assert.ok(!told(2).includes('nothing has changed'));
      assert.ok(told(3).includes(`(look: nothing has changed since you looked. Do what is still missing${more})`));
    }
  });

  test('one that was read only up to a result it made up hears of it', async () => {
    body.things = [{ role: 'button', name: 'File', x: 0.3, y: 0.3 }];
    await start(['wait 1000 => shown: the page\nclick #1 "File"\n', 'click #1 "File" => reacted: a menu\nclick #1 "File"\n', 'done "ok"']).run();
    assert.match(told(2), /\n\(your last answer was read up to "wait 1000", and nothing behind that was carried out\. Answer with steps alone: what comes of them is told to you\)\n/);
    assert.deepEqual(deeds(), ['click']);

    const outcome = await start(Array<Answer>(9).fill('note "27"\nSO FAR\nnote "27"\n')).run();
    assert.deepEqual([outcome.state, outcome.why, brain.turns.length], ['stuck', 'no-effect', 5], 'and it is ended when it does not listen');
    // Whoever has done something sees what came of it, and has to hear the rest only once.
    const click = 'click #1 "File" => reacted: a menu\nclick #1 "File"\n';
    await start([click, click, click, 'done "ok"']).run();
    assert.equal(told(4).split('your last answer').length, 2);
  });

  test('but it may wait for something, or watch it change', async () => {
    const change: Answer = () => { body.paint(0.5, 0.5); return 'look\n'; };
    const outcome = await start([...Array<Answer>(4).fill('wait 1000\nlook\n'), ...Array<Answer>(4).fill(change), 'done "ok"']).run();
    assert.deepEqual([outcome.text, brain.turns.length], ['ok', 9]);
    assert.ok(!told(9).includes('nothing has changed'));
  });

  test('and after each thing it does, it may look once', async () => {
    const copy = 'press ctrl+c\n';
    for (const answers of [[`${copy}look\n`, 'look\ndone "too early"\n'], ['look\n', copy, 'look\ndone "too early"\n']]) {
      const outcome = await start([...answers, 'done "ok"']).run();
      assert.equal(outcome.text, 'ok', JSON.stringify(answers));
    }
  });

  test('the first step does not wait for the end of the answer', async () => {
    body.things = [field()];
    let done = false;
    const outcome = await start([
      async function* () {
        yield 'click #1 "Subject"\n';
        await until(() => body.deeds.length > 0);
        done = true;
        yield 'done "ok"\n';
        return { inputTokens: 1, outputTokens: 1 } satisfies Usage;
      } as unknown as Answer,
    ]).run();
    assert.ok(done);
    assert.equal(outcome.state, 'done');
    assert.ok(outcome.firstDeedMs !== null && outcome.firstDeedMs < 200);
  });

  test('a press without effect is reported as that, and the rest of the answer is dropped', async () => {
    body.things = [{ role: 'button', name: 'Save', x: 0.3, y: 0.3 }, { role: 'button', name: 'Close', x: 0.7, y: 0.3 }];
    body.dead.add('Save');
    await start(['click #1 "Save"\nclick #2 "Close"\ndone "saved"\n', 'stuck "It does not save"']).run();
    assert.deepEqual(deeds(), ['click'], 'nothing is built on a step that did nothing');
    assert.deepEqual(levels(), ['nothing']);
    assert.match(told(2), /click "Save" {2}=> nothing: nothing on the screen changed/);
  });

  test('but not when it was only the name of the window that is in front already', async () => {
    body.title = 'Calculator';
    body.things = [{ role: 'button', name: 'Calculator', x: 0.2, y: 0.9 }, field()];
    body.dead.add('Calculator');
    const outcome = await start(['click #1 "Calculator"\nclick #2 "Subject"\ntype "37*48"\n', 'done "ok"']).run();
    assert.deepEqual([outcome.state, levels(), brain.turns.length], ['done', ['nothing', 'shown', 'shown'], 2]);
    assert.match(told(2), /click "Calculator" {2}=> nothing: .* is in front already\./);
  });

  test('nor when it was to clear a field that is empty anyway, in whatever form a model does that', async () => {
    for (const answer of [
      'click #1 "Subject"\npress ctrl+a\npress backspace\ntype "Hello"\n',
      '{"name": "type_text_at", "args": {"x": 500, "y": 100, "text": "Hello", "press_enter": false, "clear_before_typing": true}}\n',
    ]) {
      events = [];
      body.things = [field()];
      body.focus = null;
      const { state, turns } = await start([answer, 'done "ok"']).run();
      assert.deepEqual([state, turns, body.things[0]!.value], ['done', 2, 'Hello'], answer);
      assert.equal(levels().at(-1), 'shown');
    }
  });

  test('done, written before the result could be seen, needs a second look', async () => {
    body.things = [{ role: 'button', name: 'Refresh', x: 0.3, y: 0.3 }];
    const outcome = await start(['click #1 "Refresh"\ndone "It is new"\n', 'done "New, I can see it"']).run();
    assert.equal(outcome.text, 'New, I can see it');
    assert.match(told(2), /before you could see the result/);
  });

  test('done right after a proven step counts', async () => {
    body.things = [field()];
    const outcome = await start(['click #1\ntype "Hi"\ndone "Written"\n']).run();
    assert.equal(outcome.text, 'Written');
    assert.equal(outcome.turns, 1);
  });

  test('a program that is busy with its first dialog is asked again before the brain is', async () => {
    for (const [busyFor, isAnswered] of [[3500, true], [Infinity, false]] as const) {
      body = new FakeBody(clock);
      body.things = [{ role: 'button', name: 'Cancel', x: 0.7, y: 0.7 }];
      let busyUntil = 0;
      const [front, read] = [body.front.bind(body), body.read.bind(body)];
      const hushed = (scene: Scene): Scene => (clock.now() < busyUntil ? { ...scene, focus: null, elements: [], complete: false, late: true } : scene);
      body.front = async () => hushed(await front());
      body.read = async (...how) => hushed(await read(...how));
      body.beforeDeed = () => { busyUntil = clock.now() + busyFor; body.paint(0.5, 0.5, 8); };
      const from = clock.now();
      // The rules do not know what a key would do in a window that tells nothing, and ask.
      await start(['press ctrl+s\n', 'press f5\n', 'press f6\n', 'stuck "no"'], { approve: async () => true }).run();
      assert.match(told(2), isAnswered ? /button "Cancel"/ : /has not said yet what is in it/);
      if (isAnswered) continue;
      assert.match(told(3), /gives no list/);
      assert.ok(clock.now() - from < 9000, `one that never answers is waited for once, not every time: ${clock.now() - from} ms`);
    }
  });

  test('one step that nobody saw working is enough to look again before believing done', async () => {
    body.things = [{ role: 'button', name: 'New', x: 0.3, y: 0.3 }, field()];
    const outcome = await start(['click #1 "New"\nclick #2 "Subject"\ntype "Hi"\ndone "Written"\n', 'done "I see it"']).run();
    assert.deepEqual(levels(), ['reacted', 'shown', 'shown']);
    assert.equal(outcome.text, 'I see it');
  });

  test('text that a program loses is noticed', async () => {
    body.things = [field()];
    body.deaf = true;
    await start(['click #1\ntype "Hello"\ndone "Written"\n', 'stuck "The field takes no text"']).run();
    assert.deepEqual(levels(), ['shown', 'nothing']);
    assert.match(told(2), /the text did not arrive; the edit "Subject" is empty/);
  });

  test('the brain learns what it really pressed', async () => {
    body.things = [{ role: 'button', name: 'Italic', x: 0.3, y: 0.3 }];
    await start(['click 300,150 "Bold"\nlook\n', 'done "ok"']).run();
    assert.match(told(2), /it was button "Italic"; /);
  });

  test('apps are opened, and a missing one is no disaster', async () => {
    body.windowsToOpen = { Calculator: 'Calculator' };
    await start(['open "Paint"\n', 'open "Calculator"\ndone "It is open"\n']).run();
    assert.deepEqual(levels(), ['failed', 'shown']);
    assert.match(told(2), /open "Paint" {2}=> failed: there is no app called "Paint"/);
  });

  test('a window that runs as administrator is explained, not fought', async () => {
    body.things = [field()];
    body.elevated = true;
    const outcome = await start(['click #1\n', 'stuck "Only you can use this window"']).run();
    assert.equal(outcome.state, 'stuck');
    assert.equal(outcome.steps[0]!.proof!.code, 'elevated');
    assert.match(told(1), /runs as administrator/);
  });
});

test('what the person has allowed is told as done, so that nobody buys it twice', async () => {
  const line = /\nThe person said yes to click "[^"]+", and it is carried out\.\nIs the request fulfilled by now\?/;
  for (const [name, isTold] of [['Buy now', true], ['Delete', false]] as const) {
    body = new FakeBody(clock);
    body.things = [{ role: 'button', name, x: 0.3, y: 0.3 }, { role: 'button', name: 'Next', x: 0.5, y: 0.6 }];
    let asked = 0;
    await start([`click #1 "${name}"\n`, 'click #2 "Next"\n', 'done "ok"'], { approve: async () => { asked++; return true; } }).run();
    assert.deepEqual([asked, line.test(told(2)), line.test(told(3))], [1, isTold, false], name);
  }
  body.things = [{ role: 'button', name: 'Buy now', x: 0.3, y: 0.3 }];
  body.beforeDeed = () => { throw new BodyError('blocked', 'Windows did not let the click through'); };
  await start(['click #1 "Buy now"\n', 'done "ok"'], { approve: async () => true }).run();
  assert.doesNotMatch(told(2), line, 'the yes alone buys nothing');
});

test('nobody is asked about a button that does nothing, unless the brain insists', async () => {
  body.things = [{ role: 'button', name: 'Buy now', x: 0.3, y: 0.3, enabled: false }, { role: 'button', name: 'Next', x: 0.5, y: 0.6, enabled: false }];
  const asked: string[] = [];
  const session = start(['click #1 "Buy now"\n', 'click #1 "Buy now"\n', 'click #2 "Next"\n', 'done "ok"'], { approve: async ({ about }) => { asked.push(about); return false; } });
  await session.run();
  assert.match(told(2), /\(click "Buy now": not carried out, the button "Buy now" is disabled and would do nothing\./);
  assert.deepEqual([asked, deeds()], [['Buy now'], ['click']], 'what needs no yes is simply tried');
});

describe('a brain that calls things done too early', () => {
  const hasty = (answers: Answer[]): Session => {
    const session = start(answers);
    brain.hasty = true;
    return session;
  };

  test('is asked what shows it, and goes on when nothing does', async () => {
    body.things = [{ role: 'list item', name: 'Trip plan', x: 0.3, y: 0.3 }, field()];
    const outcome = await hasty([
      'done "It has its new name"\n', 'no "it is still called Trip plan"',
      'click #2 "Subject"\ntype "Summer trip"\ndone "Now it has"\n', 'Yes: "Summer trip"',
    ]).run();
    assert.deepEqual([outcome.state, outcome.text, outcome.turns], ['done', 'Now it has', 2]);
    assert.match(brain.turns[1]!.system, /^You check the work/);
    assert.match(told(2), /^REQUEST\ndo the thing\n[\s\S]+"Trip plan"[\s\S]+The assistant says: "It has its new name"\nIs the whole request fulfilled\?$/);
    assert.match(told(3), /\(done "It has its new name": a second look says no: "it is still called Trip plan"\. Go on/);
    assert.match(told(4), /edit "Subject" .* value "Summer trip"/, 'the check sees what the last steps did');
    assert.equal(outcome.usage.inputTokens, 4000, 'the checks are paid for too');
  });

  test('is not believed when it says so again and again', async () => {
    const outcome = await hasty(['done "a"', 'no', 'done "b"', 'no "nothing is there"', 'done "c"', 'No, it is not.']).run();
    assert.deepEqual([outcome.state, outcome.why, outcome.text], ['stuck', 'unseen', 'c']);
    assert.match(told(3), /a second look says no: "the screen does not show it"/);
  });

  test('does not get its own words back as the reason for a no', async () => {
    await hasty(['done "The note is saved."', 'no "The note is saved"', 'done "The note is saved."', 'yes "Saved"']).run();
    assert.match(told(3), /\(done "The note is saved\.": a second look says no: "the screen does not show it"\./);
  });

  test('is believed when the check itself comes to nothing', async () => {
    for (const nothing of ['Hard to say.', new ServiceError('request', 'too long')]) {
      assert.equal((await hasty(['done "a"', nothing]).run()).state, 'done');
    }
  });

  test('may say what it left undone after a no', async () => {
    body.things = [{ role: 'button', name: 'Send', x: 0.3, y: 0.3 }];
    const refused = (answers: Answer[]): Session => {
      const session = start(answers, { approve: async () => { session.tell('Hm'); return false; } });
      brain.hasty = true;
      return session;
    };
    const quiet = start(['click #1 "Send" !\n', 'done "It is ready, but not sent"'], { approve: async () => false });
    brain.hasty = true;
    assert.deepEqual([(await quiet.run()).state, brain.turns.length], ['done', 2], 'nobody asks whether everything is fulfilled');
    // New words of the person are a new request, and that can be held against the screen again.
    assert.equal((await refused(['click #1 "Send" !\n', 'done "Sent"', 'no "it is still there"', 'stuck "You said no"']).run()).text, 'You said no');
  });

  test('sees what its step has brought up before it goes on', async () => {
    const menu = { role: 'menu item', name: 'Save as…', x: 0.3, y: 0.5 };
    const file = { role: 'button', name: 'File', x: 0.3, y: 0.3, onPress: (screen: FakeBody) => { screen.things.push(menu); } };
    const note = { role: 'list item', name: 'Packing list', x: 0.7, y: 0.5 };
    const blindly = 'click #1 "File"\nclick #2 "Packing list"\ntype "Winter packing"\n';
    for (const [isHasty, clicks] of [[true, ['File', 'Save as…']], [false, ['File', 'Packing list', 'Save as…']]] as const) {
      body = new FakeBody(clock);
      body.things = [{ ...file }, { ...note }];
      const session = start([blindly, 'click "Save as…"\n', ...Array.from({ length: 4 }, () => 'done "ok"\n')]);
      brain.hasty = isHasty;
      events = [];
      await session.run();
      const pressed = events.flatMap((event) => (event.type === 'step' && event.record.proof && event.record.step.do === 'click' ? [event.record.target] : []));
      assert.deepEqual(pressed, clicks);
      assert.match(told(2), /menu item "Save as…"/);
    }
  });

  test('and hears which of its steps was left for that', async () => {
    const page = { role: 'text', name: 'Harbor at dusk', x: 0.7, y: 0.5 };
    const button = (name: string, x: number, more: object = {}) => ({ role: 'button', name, x, y: 0.3, ...more });
    body.things = [button('Pictures', 0.3, { onPress: (screen: FakeBody) => { screen.things.push(page, button('Upload', 0.8)); } })];
    await hasty(['click #1 "Pictures"\nsay "Now I print it"\npress ctrl+p\npress f5\ndone "Printed"\n', 'press ctrl+p\n', 'done "Printed"', 'yes "it"']).run();
    assert.deepEqual(deeds(), ['click', 'press']);
    assert.match(told(2), /\nclick "Pictures" {2}=> [^\n]+\n\(press ctrl\+p: not done yet\)\n\nSCREEN/);
    // Only once, and only when something was left.
    assert.equal(told(3).match(/not done yet/g)?.length, 1);
  });

  test('unless the next one was written for just that: what was cut out goes into the folder that has opened', async () => {
    const page = { role: 'button', name: 'Upload', x: 0.8, y: 0.3 };
    const opens = (more: (screen: FakeBody) => void = () => {}) => [{ role: 'tree item', name: 'Pictures', x: 0.3, y: 0.3, onPress: (screen: FakeBody) => { screen.things.push(page); more(screen); } }];
    const script = 'click #1 "Pictures"\npress ctrl+v\npress f5\n';
    body.things = opens();
    body.beforeDeed = ({ do: what }) => { if (what === 'press') body.paint(0.5, 0.8); };
    await hasty([script, 'stuck "no"']).run();
    assert.deepEqual(deeds(), ['click', 'press', 'press']);

    // In another window it would land somewhere else, and no other key is meant for whatever comes.
    for (const [key, window] of [['ctrl+v', 2], ['ctrl+p', 1]] as const) {
      body = new FakeBody(clock);
      body.things = opens((screen) => { screen.window = window; });
      await hasty([script.replace('ctrl+v', key), 'stuck "no"']).run();
      assert.deepEqual(deeds(), ['click']);
      assert.ok(told(2).includes(`(press ${key}: not done yet)`), told(2));
    }
  });

  test('and the name goes into the list that has opened, or into the field with its suggestions', async () => {
    const entries = ['London', 'Reykjavik'].map((name, i) => ({ role: 'list item', name, x: 0.7, y: 0.4 + i / 10 }));
    for (const [role, focus, takesIt] of [['combo box', 1, true], ['edit', 0, true], ['edit', 1, false], ['button', 1, false]] as const) {
      body = new FakeBody(clock);
      body.things = [{ role, name: 'Time zone', x: 0.3, y: 0.3, onPress: (screen: FakeBody) => { screen.things.push(...entries); screen.focus = screen.things[focus]!; } }];
      await hasty(['click #1 "Time zone"\ntype "Reykjavik"\n', 'stuck "no"']).run();
      assert.deepEqual(deeds(), takesIt ? ['click', 'type'] : ['click'], role);
    }
  });

  test('what was under the list comes back when it closes, and is no news then', async () => {
    const box: Thing = { role: 'combo box', name: 'Time zone', x: 0.3, y: 0.3, value: 'London' };
    const page = [box, { role: 'button', name: 'Connect', x: 0.7, y: 0.4 }];
    const list = [{ ...box, open: true }, { role: 'list item', name: 'London', x: 0.7, y: 0.4 }, { role: 'list item', name: 'Reykjavik', x: 0.7, y: 0.5 }];
    const opens = { ...box, onPress: (screen: FakeBody) => { screen.things = list; screen.focus = list[1]!; } };
    for (const [isMore, turns] of [[false, 1], [true, 2]] as const) {
      body = new FakeBody(clock);
      body.things = [opens, page[1]!];
      body.beforeDeed = (deed) => {
        if (deed.do === 'type') body.focus = list[2]!;
        if (deed.do !== 'press') return;
        body.things = [{ ...box, value: 'Reykjavik' }, page[1]!, ...(isMore ? [{ role: 'button', name: 'Restart now', x: 0.7, y: 0.8 }] : [])];
        [body.focus] = body.things as [Thing];
        body.paint(0.7, 0.5);
      };
      const script = ['click #1 "Time zone"\ntype "Reykjavik"\npress enter\ndone "It is"\n', ...(isMore ? ['done "It is"'] : []), 'yes "Reykjavik"'];
      const outcome = await hasty(script).run();
      assert.deepEqual([outcome.state, outcome.turns], ['done', turns]);
    }
  });

  test('a list that is open already is not clicked once more', async () => {
    const list = () => {
      body = new FakeBody(clock);
      body.things = [
        { role: 'combo box', name: 'Time zone', x: 0.3, y: 0.3, open: true, value: 'London' }, { role: 'list', name: 'Time zone', x: 0.7, y: 0.5, more: 'both' },
        { role: 'list item', name: 'London', x: 0.7, y: 0.5 },
      ];
      body.focus = body.things[2]!;
    };
    for (const which of ['#1', '#2']) {
      list();
      await hasty([`click ${which} "Time zone"\ntype "Reykjavik"\n`, 'stuck "no"']).run();
      assert.deepEqual(deeds(), ['type'], which);
      assert.match(told(2), /\(click "Time zone": left out, because this list is open already\. Type the name/);
    }
    list();
    const outcome = await hasty(Array.from({ length: 9 }, () => 'click #1 "Time zone"\n')).run();
    assert.deepEqual([outcome.why, outcome.turns, body.deeds.length], ['no-effect', 5, 0], 'and nobody does so for ever');
    // Whoever can see may well want to close it.
    list();
    await start(['click #1 "Time zone"\n', 'done "ok"']).run();
    assert.deepEqual(deeds(), ['click']);
  });

  test('does not press what it has guessed the number of, unless it says so again', async () => {
    const page = (): void => {
      body = new FakeBody(clock);
      body.things = [
        { role: 'menu item', name: 'File', x: 0.1, y: 0.1 }, { role: 'list item', name: 'Books to read', x: 0.3, y: 0.3 },
        { role: 'combo box', name: 'Time zone', x: 0.3, y: 0.5, value: 'London' }, { role: 'button', name: '', x: 0.3, y: 0.7 },
      ];
    };
    page();
    const guess = 'click #1 "File"\nclick #2 "Save As"\ndone "Saved"\n';
    await hasty([guess, 'click #2 "Save As"\n', 'stuck "no"']).run();
    assert.match(told(2), /\(click "Save As": not carried out, because #2 is list item "Books to read" and nothing on the list is called "Save As"\. Give the number/);
    assert.deepEqual(body.deeds.map((deed) => deed.do === 'click' && deed.at.y.toFixed(1)), ['0.1', '0.3']);

    // Some translate what they read. That is not held against them every time.
    page();
    const [file, books, zone] = ['click #1 "파일"\n', 'click #2 "읽을 책"\n', 'click #3 "시간대"\n'];
    await hasty([file, file, books, books, zone, 'stuck "no"']).run();
    assert.deepEqual([deeds().length, brain.turns.length], [3, 6]);

    // One that sees may have words of its own for it, and so may a hasty one, as long as they have something in common.
    page();
    await start(['click #2 "Save As"\n', 'done "ok"']).run();
    assert.deepEqual(deeds(), ['click']);
    for (const line of ['#2 "the books"', '#2 "list item"', '#3 "London"', '#4 "Bin"', '#2 ""', '#2 "→"', '300,150 "Save As"']) {
      page();
      await hasty([`click ${line}\n`, 'stuck "no"']).run();
      assert.deepEqual(deeds(), ['click'], line);
    }
  });

  test('does not write words that stand there already, unless it says so again', async () => {
    const page = (value = ''): void => {
      body = new FakeBody(clock);
      body.things = [{ ...field(), value, beforeCaret: value }];
      body.focus = body.things[0]!;
    };
    page();
    await hasty(['type "48,200"\n', 'type "48,200"\npress ctrl+s\ndone "Saved"\n', 'press ctrl+s\n', 'stuck "no"']).run();
    assert.match(told(3), /\(type "48,200": not carried out, the edit "Subject" holds "48,200" already\. Go on with what is still missing, or write this line again/);
    assert.deepEqual([body.focus?.value, deeds()], ['48,200', ['type', 'press']]);

    page('Your name');
    await hasty(['type "Your name"\n', 'type "Your name"\n', 'stuck "no"']).run();
    assert.equal(body.focus?.value, 'Your nameYour name');

    // The end of a word is not the word, one figure says nothing, and one that sees knows what it does.
    for (const [value, text, isHasty] of [['Mississippi', 'pi', true], ['Room 5', '5', true], ['ha', 'ha', false], ['Dear Mina,', 'Mina', true]] as const) {
      page(value);
      await (isHasty ? hasty : start)([`type "${text}"\n`, 'stuck "no"']).run();
      assert.equal(body.focus?.value, value + text);
    }
  });

  test('Ctrl+S has saved nothing as long as the window that asks for the name is open', async () => {
    const save = async (...names: string[]): Promise<string> => {
      body = new FakeBody(clock);
      body.things = [{ ...field(), value: 'Groceries', beforeCaret: 'Groceries' }, ...names.map((name, i) => ({ role: 'button', name, x: 0.1 + i / 5, y: 0.8 }))];
      body.focus = body.things[0]!;
      const session = start(['press ctrl+s\nlook\n', 'stuck "no"']);
      await session.run();
      return /\npress ctrl\+s +=> ([^\n]*)\./.exec(told(2))![1]!;
    };
    const usual = 'nothing: nothing to see, which is usual for this key';
    assert.equal(await save('Save', 'Cancel'), 'failed: this window is still open, and its "Save" has not been pressed');
    assert.equal(await save('저장(S)', '취소'), 'failed: this window is still open, and its "저장(S)" has not been pressed');
    assert.equal(await save("Don't save", 'Cancel'), usual);
    assert.equal(await save('Save'), usual, 'an editor has such a button all the time');
    assert.equal(await save('Send', 'Cancel'), usual);
  });

  test('does not type a whole number right after a click on a digit, unless it says so again', async () => {
    const after = async (button: string, display: string, text: string, isHasty = true): Promise<string> => {
      body = new FakeBody(clock);
      const shown = { role: 'text', name: 'Display is 0', x: 0.5, y: 0.1 };
      const press = (name: string, now: string, x: number): Thing => ({ role: 'button', name, x, y: 0.5, onPress: (screen: FakeBody) => { shown.name = now; screen.paint(0.5, 0.1); } });
      body.things = [press(button, display, 0.2), press('Clear', 'Display is 0', 0.6), shown];
      const line = `type "${text}"\n`;
      await (isHasty ? hasty : start)([`click #1 "${button}"\n${line}`, line, 'click #2 "Clear"\n', line, 'stuck "no"']).run();
      return deeds().join(' ');
    };
    assert.equal(await after('7', 'Display is 7', '37*48='), 'click type click type', 'the second time it means it, and after another button nothing stands there');
    assert.match(told(2), /\(type "37\*48=": not carried out, the "7" that was just pressed stands there already and would become one number with it\. Clear it first, then write this line again\)/);
    assert.equal(await after('Seven', 'Display is 7', '37'), 'click type click type');
    assert.match(told(2), /the "7" that was just pressed stands there already/);

    // One digit after the other makes a number, words are none, and one that sees knows what it does.
    for (const [button, display, text, isHasty] of [['7', 'Display is 7', '3', true], ['7', 'Display is 7', 'lamps', true], ['Copy', 'Copied', '37', true], ['7', 'Display is 7', '37', false]] as const) {
      assert.equal(await after(button, display, text, isHasty), 'click type type click type', `${button} and ${text}`);
    }
    // Another key may have cleared it.
    body = new FakeBody(clock);
    body.things = [{ role: 'button', name: '7', x: 0.2, y: 0.5, onPress: (screen: FakeBody) => screen.paint(0.5, 0.1) }];
    await hasty(['click #1 "7"\npress esc\n', 'type "37*48="\n', 'stuck "no"']).run();
    assert.deepEqual(deeds(), ['click', 'press', 'type']);
    // A field that says what stands before the caret has the last word.
    body = new FakeBody(clock);
    body.things = [{ role: 'button', name: '7', x: 0.2, y: 0.5, onPress: (screen: FakeBody) => { screen.focus = screen.things[1]!; } }, { ...field(), value: '', beforeCaret: '' }];
    await hasty(['click #1 "7"\ntype "10 o\'clock"\n', 'stuck "no"']).run();
    assert.equal(body.focus?.value, "10 o'clock");
    // So has one that only is a field: what is written there stands behind nothing on the page.
    body = new FakeBody(clock);
    body.things = [{ role: 'button', name: 'By card', x: 0.2, y: 0.5, onPress: (screen: FakeBody) => { screen.focus = screen.things[1]!; } }, { role: 'edit', name: 'Amount', x: 0.5, y: 0.2 }, { role: 'text', name: 'Step 2', x: 0.5, y: 0.1 }];
    await hasty(['click #1 "By card"\ntype "37"\n', 'stuck "no"']).run();
    assert.deepEqual(deeds(), ['click', 'type']);
  });

  test('does not turn off what is on already, unless it says so again', async () => {
    const press = 'click #1 "Wi-Fi"\n';
    const pressed = async (thing: { role: string; value: string }, isHasty: boolean, answers: string[]): Promise<number> => {
      body = new FakeBody(clock);
      body.things = [{ name: 'Wi-Fi', x: 0.3, y: 0.3, ...thing }];
      await (isHasty ? hasty : start)([...answers, 'stuck "no"']).run();
      return deeds().length;
    };
    const isOn = { role: 'check box', value: 'on' };
    assert.equal(await pressed(isOn, true, [`say "I turn it on."\n${press}done "It is on"\n`]), 0);
    assert.match(told(2), /\(click "Wi-Fi": not carried out, the check box "Wi-Fi" is "on" already and this would turn it off\. Go on with/);
    assert.equal(await pressed(isOn, true, [press, press]), 1);
    // One that sees knows what it does, and only a switch is turned by a click.
    assert.equal(await pressed(isOn, false, [press]), 1);
    for (const other of [{ role: 'check box', value: 'off' }, { role: 'edit', value: 'on' }]) assert.equal(await pressed(other, true, [press]), 1);
    assert.equal(await pressed(isOn, true, [press.replace('click', 'right')]), 1);
  });

  test('one click takes an entry of an open list, and a second one would press what was under it', async () => {
    for (const [open, count] of [[true, 1], [undefined, 2]] as const) {
      body = new FakeBody(clock);
      body.things = [{ role: 'combo box', name: 'Time zone', x: 0.3, y: 0.3, ...(open && { open }) }, { role: 'list item', name: 'Reykjavik', x: 0.7, y: 0.5 }];
      await start(['double #2 "Reykjavik"\n', 'done "ok"']).run();
      assert.deepEqual(body.deeds.map((deed) => deed.do === 'click' && deed.count), [count]);
    }
  });

  test('but not of a text, which would now go into the wrong field', async () => {
    const page = { role: 'edit', name: 'Note text', x: 0.7, y: 0.5 };
    body.things = [{ role: 'button', name: 'Notes', x: 0.3, y: 0.3, onPress: (screen: FakeBody) => { screen.things.push(page); } }];
    await hasty(['click #1 "Notes"\ntype "Trip plan"\npress ctrl+s\n', 'stuck "no"']).run();
    assert.deepEqual(deeds(), ['click']);
    assert.doesNotMatch(told(2), /not done yet/);
  });

  test('also when a slow program has not told in time what is there now', async () => {
    const page = [field(), { role: 'button', name: 'Send off', x: 0.3, y: 0.8 }];
    body.things = [{ role: 'button', name: 'New', x: 0.3, y: 0.3, onPress: (screen) => { screen.things.push(...page); isLate = true; } }];
    let isLate = false;
    const read = body.read.bind(body);
    body.read = async (...how) => { const scene = await read(...how); if (!isLate) return scene; isLate = false; return { ...scene, elements: [], complete: false }; };
    await hasty(['click #1 "New"\ntype "Dear Kim"\n', 'click "Subject"\ntype "Hi"\n', 'done "ok"', 'yes "ok"']).run();
    assert.deepEqual(deeds(), ['click', 'click', 'type']);
    assert.match(told(2), /edit "Subject"/);
  });

  test('but goes on when only a word or a value is new', async () => {
    const clicks = (name: string, onPress: (screen: FakeBody) => void) => { body.things.push({ role: 'button', name, x: 0.1 * (body.things.length + 1), y: 0.3, onPress }); };
    clicks('7', (screen) => { screen.things.push({ role: 'text', name: '7', x: 0.5, y: 0.1 }); });
    clicks('On', (screen) => { screen.things[1]!.value = 'on'; });
    body.things.push(field());
    const outcome = await hasty(['click #1 "7"\nclick #2 "On"\nclick #3 "Subject"\ntype "Hi"\n', 'done "ok"', 'yes "ok"']).run();
    assert.deepEqual([outcome.state, deeds()], ['done', ['click', 'click', 'click', 'type']]);
  });

  test('hears the person also during the check', async () => {
    const session = hasty(['done "a"', () => { session.tell('And close it'); return 'yes "it"'; }, 'done "b"', 'yes "it"']);
    const outcome = await session.run();
    assert.equal(outcome.text, 'b');
    assert.match(told(3), /person: "And close it"/);
  });
});

describe('a screen that changes under our hands', () => {
  const row = (name: string, y: number) => [{ role: 'text', name, x: 0.2, y }, { role: 'button', name: 'Send', x: 0.8, y }];

  test('in a list that moves up, the button of the next row is not the one that was meant', async () => {
    body.things = [{ role: 'button', name: 'Archive', x: 0.5, y: 0.9, onPress: (screen) => {
      screen.things = [screen.things[0]!, ...row('Lee', 0.3)];
      for (const x of [0.2, 0.8]) { screen.paint(x, 0.3); screen.paint(x, 0.5); }
    } }, ...row('Kim', 0.3), ...row('Lee', 0.5)];
    const asked: string[] = [];
    await start(['click #1 "Archive"\nclick #3 "Send"\n', 'stuck "Kim is gone"'], {
      approve: async ({ about }) => { asked.push(about); return true; },
    }).run();
    assert.equal(body.deeds.length, 1);
    assert.deepEqual(asked, []);
    assert.match(told(2), /click "Send": not carried out, the screen has changed at that place; now there: button "Send"/);
  });

  test('a yes is for what the person saw, and not for what has moved into its place', async () => {
    const mails = (names: string[]) => names.flatMap((name, i) => [
      { role: 'text', name, x: 0.2, y: 0.2 + i * 0.2 }, { role: 'button', name: 'Delete', x: 0.8, y: 0.2 + i * 0.2, onPress: () => { pressed.push(name); } },
    ]);
    const pressed: string[] = [];
    const show = (names: string[]): void => { body.things = mails(names); };
    for (const [before, after, line] of [
      [['Draft', 'Contract'], ['Contract'], 'click #2 "Delete"\n'], [['Draft'], ['New', 'Draft'], 'click #2 "Delete"\n'],
      [['Draft', 'Contract', 'Party'], ['Contract', 'Party'], 'click #4 "Delete"\n'],
    ] as const) {
      show([...before]);
      const asked: string[] = [];
      await start([line, 'stuck "It has moved"'], {
        approve: async ({ about }) => { asked.push(about); show([...after]); return true; },
      }).run();
      assert.deepEqual([asked, pressed], [['Delete'], []], `${before} became ${after}`);
      assert.match(told(2), /click "Delete": not carried out, the screen has changed at that place; now there: button "Delete" of something else/);
    }
  });

  test('a yes still counts when only something else on the screen goes on', async () => {
    body.things = [
      { role: 'text', name: 'Draft', x: 0.2, y: 0.5 }, { role: 'button', name: 'Delete', x: 0.8, y: 0.5 }, { role: 'text', name: 'Song 1', x: 0.5, y: 0.9 },
    ];
    let asked = 0;
    await start(['click #2 "Delete"\n', 'done "ok"'], {
      approve: async () => { asked++; body.things[2]!.name = 'Song 2'; body.paint(0.5, 0.9, 2); body.paint(0.5, 0.5, 0); body.paint(0.4, 0.5, 0); return true; },
    }).run();
    assert.deepEqual([asked, deeds()], [1, ['click']]);
  });

  test('a yes for one order is none for the next', async () => {
    body.title = 'Order 1001 - Shop';
    body.things = [{ role: 'button', name: 'Delete', x: 0.5, y: 0.5 }];
    const asked: string[] = [];
    await start(['click #1 "Delete"\n', 'stuck "x"'], {
      approve: async ({ title }) => { asked.push(title); body.title = 'Order 1002 - Shop'; return asked.length === 1; },
    }).run();
    assert.deepEqual([asked, deeds()], [['Order 1001 - Shop', 'Order 1002 - Shop'], []]);
    // But a new mail in the count of the title makes no other window of it, and neither does a clock.
    for (const [before, after] of [['(3) Inbox', '(4) Inbox *'], ['24:59 - Timer', '24:56 - Timer'], ['10% uploaded', '12% uploaded']] as const) {
      body.title = before;
      asked.length = body.deeds.length = 0;
      await start(['click #1 "Delete"\n', 'done "x"'], { approve: async ({ title }) => { asked.push(title); body.title = after; return true; } }).run();
      assert.deepEqual([asked, deeds()], [[before], ['click']]);
    }
  });

  test('a price that runs in the title is not asked about for ever, unless something would be deleted', async () => {
    for (const [name, asked] of [['Buy now', 2], ['Delete', 6]] as const) {
      body.deeds.length = 0;
      body.things = [{ role: 'button', name, x: 0.5, y: 0.5 }];
      let price = 141_250_000;
      const tick = (): void => { price -= 47_123; body.title = `▼ ${price.toLocaleString('en')} BTC/KRW - Exchange`; };
      tick();
      let questions = 0;
      await start([`click #1 "${name}"\n`, 'done "x"'], { approve: async () => { tick(); return ++questions < 6; } }).run();
      assert.deepEqual([questions, deeds()], [asked, name === 'Delete' ? [] : ['click']]);
    }
  });

  test('a yes for one field is none for the next', async () => {
    body.things = [{ ...field(), name: 'Card number' }, { ...field(), name: 'Message to the seller', y: 0.6 }];
    body.focus = body.things[0]!;
    const asked: string[] = [];
    await start(['type "4111 1111 1111 1111"\n', 'done "x"'], {
      approve: async () => { asked.push(body.focus!.name); body.focus = body.things[1]!; return asked.length === 1; },
    }).run();
    assert.deepEqual([asked, deeds()], [['Card number', 'Message to the seller'], []]);
  });

  test('something with another name is not pressed, however often it is tried', async () => {
    const show = (name: string): void => { body.things = [{ role: 'link', name, x: 0.5, y: 0.5 }]; };
    const read = body.read.bind(body);
    body.read = (budget, withTexts) => { show('Weather'); return read(budget, withTexts); };
    // While the brain thinks, the ticker goes on to its next headline.
    const again: Answer = () => { show('Sports'); body.paint(0.5, 0.5); return 'click #1 "Weather"\n'; };
    const outcome = await start(Array.from({ length: 9 }, () => again)).run();
    assert.deepEqual(deeds(), []);
    assert.deepEqual([outcome.why, outcome.turns], ['no-effect', 5]);
  });

  test('a press on something that is gone does not happen', async () => {
    body.things = [
      { role: 'button', name: 'Next', x: 0.3, y: 0.3, onPress: (screen) => { screen.things[1] = { role: 'button', name: 'Delete all', x: 0.7, y: 0.7 }; screen.paint(0.7, 0.7); } },
      { role: 'button', name: 'Open', x: 0.7, y: 0.7 },
    ];
    await start(['click #1 "Next"\nclick #2 "Open"\n', 'done "ok"']).run();
    assert.equal(body.deeds.length, 1);
    assert.match(told(2), /click "Open": not carried out, the screen has changed at that place; now there: button "Delete all"/);
  });

  test('a menu item the brain foresaw is pressed', async () => {
    body.things = [
      { role: 'menu item', name: 'File', x: 0.1, y: 0.05, onPress: (screen) => { screen.things.push({ role: 'menu item', name: 'Save as…', x: 0.15, y: 0.4 }); screen.paint(0.15, 0.4, 2); } },
    ];
    await start(['click #1 "File"\nclick 150,200 "Save as"\n', 'done "ok"']).run();
    assert.deepEqual(levels(), ['reacted', 'reacted']);
  });

  test('letters never go to a window that jumped in front', async () => {
    body.things = [field()];
    const outcome = await start([
      'click #1 "Subject"\nwait 100\ntype "my secret plan"\n',
      'stuck "Another window came up"',
    ], { onEvent: (event) => { if (event.type === 'step' && event.record.proof) { body.app = 'chat.exe'; body.title = 'Chat with Kim'; } } }).run();
    assert.equal(outcome.state, 'stuck');
    assert.deepEqual(deeds(), ['click']);
    assert.match(told(2), /another window is in front now: "Chat with Kim" \(chat\.exe\)/);
  });

  test('nor to one that jumps there while a step is still being looked at', async () => {
    const goTo = (app: string, title: string) => () => { void clock.sleep(30).then(() => { body.app = app; body.title = title; body.paint(0.5, 0.5, 8); }); };
    for (const [name, app, title, goesOn] of [
      ['Bold', 'chat.exe', 'Kim', false], ['Open the invoice', 'chrome.exe', 'Invoice 7 - Google Chrome', false],
      ['Calculator', 'calc.exe', 'Calculator', true], ['plan.docx', 'winword.exe', 'plan.docx - Word', true],
    ] as const) {
      body = new FakeBody(clock);
      body.things = [{ role: 'button', name, x: 0.5, y: 0.5, onPress: goTo(app, title) }];
      await start([`click #1 "${name}"\ntype "my secret plan"\n`, 'done "ok"']).run();
      assert.deepEqual(deeds(), goesOn ? ['click', 'type'] : ['click'], name);
    }
    // The Start menu is what this key is for.
    for (const [app, goesOn] of [['searchhost.exe', true], ['chat.exe', false]] as const) {
      body = new FakeBody(clock);
      body.beforeDeed = (deed) => { if (deed.do === 'press') goTo(app, 'Search')(); };
      await start(['press win\ntype "notes"\n', 'done "ok"']).run();
      assert.deepEqual(deeds(), goesOn ? ['press', 'type'] : ['press'], app);
    }
  });

  test('a notice that went away while the brain was thinking hides nothing', async () => {
    let lamps = 0;
    const notice = (): void => { body.paint(0.9, 0.9, 0); body.paint(0.85, 0.9, 0); };
    body.things = [{ role: 'button', name: 'Add', x: 0.3, y: 0.5 }];
    body.dead.add('Add');
    body.beforeDeed = () => { lamps++; notice(); void clock.sleep(2500).then(notice); };
    const add: Answer = () => (async function* () { await clock.sleep(5000); yield 'click #1 "Add"\n'; return { inputTokens: 1, outputTokens: 1 }; })();
    await start([add, add, 'done "Two lamps"']).run();
    assert.deepEqual([lamps, levels()], [2, ['reacted', 'reacted']]);
  });

  test('a second window of the same program gets them only when our step has just opened it', async () => {
    body.things = [{ ...field(), name: 'File name' }];
    const reminder = (): void => { body.window = 2; body.title = 'Reminder'; };
    for (const [waits, reaches] of [['', true], ['wait 5000\n', false]] as const) {
      body.deeds.length = 0;
      body.window = 1;
      const session = start([`click #1 "File name"\n${waits}type "plan.txt"\n`, 'stuck "ok"'], {
        onEvent: (event) => { if (event.type === 'step' && event.record.proof) reminder(); },
      });
      await session.run();
      assert.equal(deeds().includes('type'), reaches, waits);
    }
  });

  test('a title that changes by itself is no other window', async () => {
    body.things = [field()];
    await start(['click #1 "Subject"\nwait 5000\ntype "Hi"\n', 'done "ok"'], {
      onEvent: (event) => { if (event.type === 'step') body.title = `Notes – song ${clock.now()}`; },
    }).run();
    assert.deepEqual(deeds(), ['click', 'type']);
  });

  test('a number sets a slider, and nothing else goes there', async () => {
    let at = 60;
    body.things = [{ role: 'slider', name: 'Volume', x: 0.3, y: 0.3, value: '60', onPress: (screen) => { screen.focus = screen.things[0]!; } }];
    body.beforeDeed = (deed) => {
      if (deed.do === 'press') body.things[0]!.value = String(at += deed.keys[0] === 'right' ? 5 : -5);
    };
    const outcome = await start(['click #1 "Volume"\ntype "quiet"\n', 'type "30"\ndone "It is at 30"']).run();
    assert.deepEqual([outcome.state, at], ['done', 30]);
    assert.deepEqual(deeds(), ['click', ...Array<string>(6).fill('press')]);
    assert.match(told(2), /\(type "quiet": not carried out, the keyboard focus is on the slider "Volume", which takes nothing but a number, as in type "30"\)/);
    assert.deepEqual(outcome.steps.at(-1)!.proof, { level: 'shown', detail: 'the slider "Volume" is now at "30"' });
  });

  test('a click that misses its button proves nothing, although the page takes the focus', async () => {
    const page = { role: 'document', name: 'Shop', x: 0.7, y: 0.5, box: { x: 0, y: 0.1, w: 1, h: 0.9 }, onPress: (screen: FakeBody) => { screen.focus = screen.things.at(-1)!; } };
    body.things = [field(), page];
    body.focus = body.things[0]!;
    const meantIt: Answer = () => { body.focus = body.things[0]!; return 'click 700,250 "Shop"\ndone "The page has the keyboard"'; };
    const outcome = await start(['click 700,250 "Add to basket"\ndone "It is in the basket"', meantIt]).run();
    assert.deepEqual([outcome.text, levels()], ['The page has the keyboard', ['reacted', 'shown']]);
  });

  test('letters do not press buttons', async () => {
    body.things = [{ role: 'button', name: 'Delete', x: 0.3, y: 0.3 }];
    body.focus = body.things[0]!;
    await start(['type "Dear Kim"\n', 'stuck "no field"']).run();
    assert.deepEqual(deeds(), []);
    assert.match(told(2), /focus is on the button "Delete"/);
  });

  test('a place that never rests is pressed after three looks', async () => {
    body.things = [{ role: 'custom', name: '', x: 0.5, y: 0.5 }];
    const again: Answer = () => { body.paint(0.5, 0.5); return 'click 500,250 "the ball"\n'; };
    const moving = start([again, again, again, 'done "hit"']);
    const outcome = await moving.run();
    assert.equal(outcome.state, 'done');
    assert.deepEqual(deeds(), ['click']);
  });
});

describe('asking the person', () => {
  const send = { role: 'button', name: 'Send', x: 0.3, y: 0.3 };

  test('a yes is needed first, and their hands are free while they decide', async () => {
    body.things = [send];
    const asked: ApprovalRequest[] = [];
    let armedMeanwhile = true;
    const outcome = await start(['click #1 "Send" !\n', 'done "Sent"'], {
      approve: async (request) => {
        asked.push(request);
        armedMeanwhile = body.armed;
        assert.equal(body.deeds.length, 0);
        await clock.sleep(60_000);
        return true;
      },
    }).run();
    assert.equal(outcome.state, 'done');
    assert.equal(asked.length, 1);
    assert.equal(asked[0]!.about, 'Send');
    assert.equal(armedMeanwhile, false);
    assert.deepEqual(deeds(), ['click']);
    assert.deepEqual(states(), ['working', 'approval', 'working', 'done']);
  });

  test('what was sent or paid once is not asked about as if it were the first time', async () => {
    for (const [name, before] of [['Buy now', [0, 1, 1, 2]], ['Send', [0, 1, 1, 2]], ['Delete', [0, 0, 0, 0]]] as const) {
      body.things = [{ role: 'button', name, x: 0.5, y: 0.5 }];
      body.deeds.length = 0;
      const asked: number[] = [];
      const line = `click #1 "${name}"\n`;
      // The second one is not carried out: Windows throws it away. That is no second time.
      body.beforeDeed = () => { body.elevated = asked.length === 2; };
      const session = start([line, line, line, line, 'done "ok"'], { approve: async (request) => { asked.push(request.before); return true; } });
      await session.run();
      body.beforeDeed = null;
      assert.deepEqual([asked, body.deeds.length], [before, 3], name);
    }
  });

  test('nobody is asked about a message that has no words yet, unless the brain insists', async () => {
    const send = { role: 'button', name: 'Send', x: 0.5, y: 0.8 };
    let asked = 0;
    const approve = async (): Promise<boolean> => { asked++; return true; };
    body.things = [{ ...field(), name: 'Message' }, send];
    body.focus = body.things[0]!;
    await start(['click #2 "Send"\n', 'type "Fine."\nclick #2 "Send"\n', 'done "Sent"'], { approve }).run();
    assert.match(told(2), /\n\(click "Send": not carried out, nothing stands before the caret in the edit "Message"\. Write the text first/);
    assert.deepEqual([deeds(), asked], [['type', 'click'], 1]);

    // A picture may go without words.
    [asked, body.deeds.length] = [0, 0];
    body.things = [{ ...field(), name: 'Message' }, send];
    body.focus = body.things[0]!;
    await start(['click #2 "Send"\n', 'click #2 "Send"\n', 'done "Sent"'], { approve }).run();
    assert.deepEqual([deeds(), asked], [['click'], 1]);

    // A message that is written with its Enter finds an empty field, of course.
    [asked, body.deeds.length] = [0, 0];
    body.app = 'slack.exe';
    body.things = [{ ...field(), name: 'Message' }];
    body.focus = body.things[0]!;
    await start(['type "Fine.\\n"\n', 'done "Sent"'], { approve }).run();
    assert.deepEqual([deeds(), asked], [['type'], 1]);
  });

  test('what the program calls a button counts, not what the brain calls it', async () => {
    body.things = [{ role: 'button', name: 'Delete', x: 0.3, y: 0.3 }];
    const asked: string[] = [];
    await start(['click 300,150 "Archive"\n', 'stuck "You said no"'], {
      approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return false; },
    }).run();
    assert.deepEqual(asked, ['delete: Delete']);
    assert.deepEqual(deeds(), []);
  });

  test('a button that only says OK is judged by the question above it', async () => {
    body.things = [{ role: 'text', name: 'Delete 3 notes?', x: 0.5, y: 0.4 }, { role: 'button', name: 'OK', x: 0.5, y: 0.6 }];
    const asked: string[] = [];
    await start(['click #2 "OK"\n', 'done "Gone"'], {
      approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return true; },
    }).run();
    assert.deepEqual(asked, ['delete: OK (Delete 3 notes?)']);
    assert.deepEqual(deeds(), ['click']);
  });

  test('a letter in a menu is asked about by the entry it chooses', async () => {
    const asked: string[] = [];
    body.app = 'explorer.exe';
    body.things = [{ role: 'menu item', name: 'Open', x: 0.5, y: 0.3 }, { role: 'menu item', name: 'Delete', x: 0.5, y: 0.35 }];
    body.focus = body.things[0]!;
    await start(['press d\n', 'stuck "You said no."'], { approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return false; } }).run();
    assert.deepEqual([asked, deeds()], [['delete: Delete'], []]);
  });

  test('dropping something on the bin is asked about', async () => {
    body.things = [{ role: 'list item', name: 'Plan', x: 0.2, y: 0.5 }, { role: 'button', name: 'Trash', x: 0.8, y: 0.8 }];
    const asked: string[] = [];
    await start(['drag #1 -> #2\n', 'stuck "You said no"'], {
      approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return false; },
    }).run();
    assert.deepEqual(asked, ['delete: Plan → Trash']);
    assert.deepEqual(deeds(), []);
  });

  test('after Ctrl+A the question names all that goes, and a yes to one file is no yes to the others', async () => {
    const all = (): void => {
      for (const thing of body.things) if (thing.role === 'list item') thing.selected = true;
      // Somewhere it says how many are chosen.
      body.paint(0.2, 0.7);
    };
    const show = (): void => {
      body.deeds.length = 0;
      body.app = 'explorer.exe';
      body.things = [
        ...['Old invoice', 'Budget', 'Trip plan', 'Sailing boat'].map((name, i) => ({ role: 'list item', name, x: 0.5, y: 0.2 + 0.1 * i, selected: i === 0 })),
        { role: 'tree item', name: 'Documents', x: 0.1, y: 0.2, selected: true }, { role: 'button', name: 'Recycle Bin', x: 0.9, y: 0.9 },
      ];
      body.focus = body.things[0]!;
    };
    const asked: string[] = [];
    const approve = async ({ about }: ApprovalRequest): Promise<boolean> => { asked.push(about); return true; };
    body.beforeDeed = (deed) => { if (deed.do === 'press' && deed.keys.includes('a')) all(); };
    show();
    await start(['press ctrl+a\npress delete\n', 'done "ok"'], { approve }).run();
    assert.deepEqual([asked, deeds()], [['Delete (4: Old invoice, Budget, Trip plan, …)'], ['press', 'press']]);

    show();
    await start(['press ctrl+a\ndrag #1 "Old invoice" -> #6 "Recycle Bin"\n', 'done "ok"'], { approve }).run();
    assert.deepEqual([asked.at(-1), deeds()], ['4: Old invoice, Budget, Trip plan, … → Recycle Bin', ['press', 'drag']]);

    asked.length = 0;
    show();
    await start(['press delete\n', 'done "ok"'], { approve: async ({ about }) => { asked.push(about); all(); return asked.length < 2; } }).run();
    assert.deepEqual([asked, deeds()], [['Delete (Old invoice)', 'Delete (4: Old invoice, Budget, Trip plan, …)'], []]);
  });

  test('after a deletion the brain hears what is gone, and nothing of the kind when it is still there', async () => {
    const files = ['Old invoice', 'Budget', 'Trip plan'].map((name, i) => ({ role: 'list item', name, x: 0.5, y: 0.2 + 0.1 * i, selected: i === 0 }));
    const after = async (left: readonly Thing[], { sees = false, app = 'explorer.exe', window = 1 } = {}): Promise<string> => {
      Object.assign(body, { app: 'explorer.exe', window: 1, things: files, focus: files[0]! });
      body.beforeDeed = () => { Object.assign(body, { app, window, things: left, focus: left[0] ?? null }); body.paint(0.5, 0.2); };
      const session = start(['press delete\n', 'done "ok"'], { approve: async () => true });
      brain.sees = sees;
      await session.run();
      const proof = /press delete {2}=> (.*)/.exec(told(2))?.[1] ?? told(2);
      assert.equal(told(2).includes('The person said yes to press delete, and it is carried out.'), proof.includes('gone'));
      return proof;
    };
    const [, budget, plan] = files;
    const gone = 'shown: "Old invoice" is gone from the list; the keyboard focus is now on: list item "Budget"';
    assert.equal(await after([budget!, plan!]), `${gone}.`);
    assert.equal(await after([budget!, plan!], { sees: true }), `${gone}.`);
    assert.equal(await after([budget!, plan!, { role: 'text', name: '2 items', x: 0.2, y: 0.9 }]), `${gone}; new on the screen: "2 items".`);
    // Some programs ask once more, and some list is another one.
    const question = { role: 'button', name: 'Yes', x: 0.5, y: 0.8 };
    assert.doesNotMatch(await after([question, ...files]), /gone/);
    assert.doesNotMatch(await after([budget!, plan!], { window: 2 }), /gone/);
    assert.doesNotMatch(await after([budget!, plan!], { app: 'notes.exe' }), /gone/);
    assert.doesNotMatch(await after([{ ...plan!, name: 'Holiday' }]), /gone/);
  });

  test('a no is told, and the same thing is not asked twice', async () => {
    body.things = [send];
    let asked = 0;
    const outcome = await start(['click #1 "Send" !\ndone "Sent"\n', 'click #1 "Send" !\n', 'stuck "Not sent, as you wish"'], {
      approve: async () => { asked++; return false; },
    }).run();
    assert.equal(outcome.state, 'stuck');
    assert.equal(asked, 1);
    assert.deepEqual(deeds(), []);
    assert.match(told(2), /person: no, not that \("Send"\)/);
  });

  test('a no holds for the other buttons that send, and who insists is stopped', async () => {
    body.app = 'mail';
    body.things = [send, { role: 'button', name: 'Send now', x: 0.6, y: 0.3 }];
    let asked = 0;
    const outcome = await start(['click #1 "Send"\n', 'click #2 "Send now"\n', 'press ctrl+enter\n', 'click #1 "Send"\n', 'done "Sent"'], {
      approve: async () => { asked++; return false; },
    }).run();
    assert.deepEqual([asked, deeds(), outcome.state, outcome.why, outcome.insisted], [1, [], 'stuck', 'declined', 3]);
    assert.match(told(3), /The person said no to this, and a no is final\. Write done, and say what is ready and what you left undone/);
  });

  test('a no to one row is none to the next, and new words open the question again', async () => {
    body.app = 'mail';
    const remove = (y: number) => ({ role: 'button', name: 'Delete', x: 0.8, y });
    body.things = [remove(0.3), remove(0.5)];
    const asked: number[] = [];
    let session: Session;
    const words: Answer = () => { session.tell('the first one too, after all'); return 'look\n'; };
    session = start(['click #1 "Delete"\n', 'click #2 "Delete"\n', words, 'click #1 "Delete"\n', 'done "ok"'], {
      approve: async ({ spot }) => { asked.push(Math.round(spot!.y * 10)); return asked.length > 1; },
    });
    await session.run();
    assert.deepEqual(asked, [3, 5, 3]);
    assert.equal(body.deeds.length, 2);
  });

  test('a yes is for one step', async () => {
    body.things = [send];
    let asked = 0;
    await start(['click #1 "Send" !\n', 'click #1 "Send" !\n', 'done "Sent twice"'], { approve: async () => { asked++; return true; } }).run();
    assert.deepEqual([asked, deeds()], [2, ['click', 'click']]);
  });

  test('when nobody can read what a bare OK answers, the person is asked', async () => {
    body.things = [{ role: 'button', name: 'OK', x: 0.5, y: 0.6 }];
    const read = body.read.bind(body);
    body.read = async (budget, withTexts) => ({ ...(await read(budget, withTexts)), complete: !withTexts });
    const asked: string[] = [];
    await start(['click #1 "OK"\n', 'done "ok"'], { approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return true; } }).run();
    assert.deepEqual(asked, ['unread: OK']);
    assert.deepEqual(deeds(), ['click']);
  });

  test('the same when a program tells nothing at all about itself', async () => {
    const asked: string[] = [];
    const approve = async ({ reason, about }: ApprovalRequest): Promise<boolean> => { asked.push(`${reason}: ${about}`); return true; };
    await start(['click 500,250 "OK"\n', 'done "ok"'], { approve }).run();
    assert.deepEqual([asked, deeds()], [['unread: OK'], ['click']]);
    // What cannot be mistaken for an answer is left to the brain.
    await start(['click 500,250 "Bold"\nclick 500,250\n', 'done "ok"'], { approve }).run();
    assert.equal(asked.length, 1);
    body.things = [{ role: 'text', name: 'Settings saved', x: 0.5, y: 0.4 }];
    await start(['click 500,250 "OK"\n', 'done "ok"'], { approve }).run();
    assert.equal(asked.length, 1, 'here it can be read');
  });

  test('a program that has not said in time what it holds is asked once more, and then the person', async () => {
    const asked: string[] = [];
    const approve = async ({ reason, about }: ApprovalRequest): Promise<boolean> => { asked.push(`${reason}: ${about}`); return false; };
    body.things = [{ ...field(), name: 'Password', secret: true }, { role: 'button', name: 'Yes, delete all', x: 0.5, y: 0.7 }];
    const front = body.front.bind(body);
    const under = body.under.bind(body);
    for (const [wakes, line, focus, expected, level] of [
      // It wakes up when it gets more time, and tells of a password field.
      [true, 'type "hunter2"\n', 0, [], 'failed'], [false, 'type "hunter2"\n', 0, ['unread: hunter2'], undefined],
      [false, 'press enter\n', 1, ['unread: Enter'], undefined], [false, 'click 500,350 "the blue one"\n', null, ['unread: the blue one'], undefined],
      [true, 'click 500,350 "the blue one"\n', null, ['delete: Yes, delete all'], undefined],
    ] as const) {
      asked.length = body.deeds.length = events.length = 0;
      body.focus = focus === null ? null : body.things[focus]!;
      body.front = async (budget) => (wakes && budget ? front() : { ...(await front()), focus: null, late: true });
      body.under = async (at, budget) => (wakes && budget ? under(at) : undefined);
      brain = new FakeBrain(clock, []);
      const session = start([line, 'stuck "x"'], { approve });
      // Text and pictures as from a brain that points at the picture.
      const read = body.read;
      body.read = async () => ({ ...(await front()), elements: [], complete: true });
      await session.run();
      body.read = read;
      assert.deepEqual([asked, deeds(), levels()[0]], [expected, [], level], line);
    }
  });

  test('a file that is dropped into a chat beside the window in front is sent', async () => {
    body.app = 'explorer.exe';
    body.things = [{ role: 'list item', name: 'plan.pdf', x: 0.2, y: 0.5 }];
    body.behind = async ({ x }) => (x > 0.5 ? { app: 'kakaotalk.exe', title: 'Boss', window: 7, elevated: false } : null);
    const asked: string[] = [];
    const approve = async ({ reason, about }: ApprovalRequest): Promise<boolean> => { asked.push(`${reason}: ${about}`); return true; };
    const outcome = await start(['drag #1 -> 800,250\n', 'done "Sent."\n'], { approve }).run();
    assert.deepEqual([outcome.state, asked, deeds()], ['done', ['send: plan.pdf → Boss'], ['drag']]);
  });

  test('a click into a window behind the one in front is judged by that window', async () => {
    body.things = [{ role: 'text', name: 'Holiday plans', x: 0.2, y: 0.2 }];
    body.behind = async ({ x }) => (x > 0.5 ? { app: 'kakaotalk.exe', title: 'Boss', window: 7, elevated: false } : null);
    const read = body.read.bind(body);
    const spots: Array<number | undefined> = [];
    body.read = async (budget, withTexts, near) => {
      if (withTexts) spots.push(near?.x);
      return near && near.x > 0.5 ? { ...(await body.front()), app: 'kakaotalk.exe', elements: [{ ...(await read(budget, true)).elements[0]!, name: 'Delete this chat for good?', box: { x: 0.6, y: 0.4, w: 0.2, h: 0.1 } }], complete: true } : read(budget, withTexts);
    };
    const asked: string[] = [];
    const approve = async ({ app, title, reason, about }: ApprovalRequest): Promise<boolean> => { asked.push(`${app} ${title} ${reason}: ${about}`); return false; };
    await start(['click 700,250 "Send"\n', 'click 700,250 "OK"\n', 'stuck "x"'], { approve }).run();
    assert.equal(asked[0], 'kakaotalk.exe Boss send: Send');
    assert.equal(asked[1], 'kakaotalk.exe Boss delete: OK (Delete this chat for good?)');
    assert.ok(spots.every((x) => x === 0.7), 'the texts are read where the click goes');
    const outcome = await start(['click 700,250 "Smile"\n', 'stuck "x"'], { approve, hidden: new Set(['kakaotalk.exe']) }).run();
    assert.equal(outcome.steps[0]!.proof!.code, 'covered');
    assert.deepEqual(deeds(), []);
  });

  test('a button that another window lies over is not pressed, and the brain hears why', async () => {
    body.things = [{ role: 'button', name: 'Save', x: 0.8, y: 0.8 }];
    body.behind = async () => ({ app: 'teams.exe', title: 'Kim is calling', window: 7, elevated: false });
    await start(['click #1 "Save"\n', 'stuck "x"']).run();
    assert.deepEqual(deeds(), []);
    assert.match(told(2), /click "Save": not carried out, another window lies over it: "Kim is calling" \(teams\.exe\)/);
  });

  test('the hands are told which window was judged, so that no other one gets the step', async () => {
    body.things = [field(), { role: 'button', name: 'Bold', x: 0.2, y: 0.8 }];
    body.focus = body.things[0]!;
    body.beforeDeed = ({ do: what }) => { if (what !== 'type') body.paint(0.3, 0.5); };
    body.behind = async ({ x }) => (x > 0.7 ? { app: 'paint.exe', title: 'Photo', window: 7, elevated: false } : null);
    await start(['type "Hello"\npress ctrl+b\nclick #2 "Bold"\ndrag #2 -> 900,500\nclick 900,500\n', 'done "ok"']).run();
    assert.deepEqual(body.deeds.map((deed) => [deed.do, 'window' in deed && deed.window, 'goal' in deed && deed.goal]), [
      ['type', 1, false], ['press', 1, false], ['click', 1, false], ['drag', 1, 7], ['click', 7, false],
    ]);
  });

  test('in a form, what stands behind a Tab is judged by the field that gets it', async () => {
    const form = (): void => {
      body.things = [
        { role: 'edit', name: 'Email', x: 0.5, y: 0.2, value: '', beforeCaret: '' }, { role: 'edit', name: 'City', x: 0.5, y: 0.4, value: '', beforeCaret: '' },
        { role: 'edit', name: 'Password', x: 0.5, y: 0.6, value: '', beforeCaret: '', secret: true }, { role: 'button', name: 'Send', x: 0.5, y: 0.8 },
      ];
      body.focus = body.things[0]!;
      body.beforeDeed = (deed) => {
        if (deed.do !== 'press') return;
        body.focus = body.things[body.things.indexOf(body.focus!) + 1]!;
        body.paint(body.focus.x, body.focus.y);
      };
    };
    form();
    await start(['type "anna@example.com\\tSeoul\\thunter2\\t\\n"\n', 'stuck "x"']).run();
    assert.deepEqual(body.things.map(({ value }) => value), ['anna@example.com', 'Seoul', '', undefined]);
    assert.match(told(2), /type "hunter2" {2}=> failed: this is a password field/);
    // The same values one after the other are a table and no rut.
    form();
    body.things[2]!.secret = false;
    body.things[2]!.name = 'Street';
    body.deeds.length = 0;
    await start(['type "0\\t0\\t0"\n', 'done "ok"']).run();
    assert.deepEqual(deeds(), ['type', 'press', 'type', 'press', 'type']);
  });

  test('in a table a Tab stays in the text, and with a mark the person is asked once about all of it', async () => {
    const cell = { role: 'edit', name: 'A1', x: 0.5, y: 0.5, value: '', beforeCaret: '' };
    body.things = [cell];
    body.focus = cell;
    body.app = 'excel.exe';
    await start(['type "Tea\\t3\\nCake\\t5\\n"\n', 'done "ok"']).run();
    assert.deepEqual(body.deeds.map((deed) => deed.do === 'type' && deed.text), ['Tea\t3\nCake\t5\n']);
    body.app = 'notes.exe';
    const asked: string[] = [];
    await start(['type "Tea\\t3" !\n', 'stuck "x"'], { approve: async ({ about }) => { asked.push(about); return false; } }).run();
    assert.deepEqual([asked, body.deeds.length], [['Tea\t3'], 1]);
  });

  test('a number in parts for several fields is asked about as one, and no yes to it reaches a password field', async () => {
    const parts = (): void => {
      body.things = ['1', '2', '3', '4', 'CVC'].map((name, i) => ({ role: 'edit', name, x: 0.1 + i * 0.2, y: 0.5, value: '', beforeCaret: '', secret: name === 'CVC' }));
      body.focus = body.things[0]!;
      body.deeds.length = 0;
      body.beforeDeed = (deed) => { if (deed.do === 'press') body.focus = body.things[body.things.indexOf(body.focus!) + 1]!; };
    };
    const typed = async (line: string, isAllowed: boolean): Promise<[asked: string[], values: string[]]> => {
      parts();
      const asked: string[] = [];
      await start([`${line}\n`, 'stuck "x"'], { approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return isAllowed; } }).run();
      return [asked, body.things.map(({ value }) => value ?? '')];
    };
    const card = 'type "4111\\t1111\\t1111\\t1111\\t123"';
    assert.deepEqual(await typed(card, true), [['personal: 4111 1111 1111 1111'], ['4111', '1111', '1111', '1111', '']]);
    assert.deepEqual(await typed(card, false), [['personal: 4111 1111 1111 1111'], ['', '', '', '', '']]);
    assert.deepEqual(await typed('type "900101\\t1234567"', true), [['personal: 900101 1234567'], ['900101', '1234567', '', '', '']]);
    assert.deepEqual(await typed('type "a\\tb\\tc\\td\\thunter2" !', true), [['brain: a\tb\tc\td\thunter2'], ['a', 'b', 'c', 'd', '']]);
    assert.deepEqual(await typed('type "3200\\t4100\\t3900\\t5201"', true), [[], ['3200', '4100', '3900', '5201', '']], 'four numbers are no card');
  });

  test('a yes is not lost where the picture never rests', async () => {
    body.things = [];
    let asked = 0;
    const again: Answer = () => { body.paint(0.5, 0.5); return 'click 500,250 "Pay now"\n'; };
    const outcome = await start([again, again, again, 'done "Paid"'], { approve: async () => { asked++; body.paint(0.5, 0.5); return true; } }).run();
    assert.deepEqual([outcome.state, asked, deeds()], ['done', 1, ['click']]);
  });

  test('what stands at such a place is asked about by its name, also when it is not on the list', async () => {
    const under = body.under.bind(body);
    const account = (name: string) => { body.under = async (at) => (await under(at)) ?? element(0, 'button', name, 0.3, 0.6); };
    account('Delete account');
    const again: Answer = () => { body.paint(0.3, 0.6); return 'click 300,300\n'; };
    const asked: string[] = [];
    const approve = async ({ reason, about }: ApprovalRequest): Promise<boolean> => { asked.push(`${reason}: ${about}`); body.paint(0.3, 0.6); return true; };
    await start([again, again, again, 'done "ok"'], { approve }).run();
    assert.deepEqual([asked, deeds()], [['account: Delete account'], ['click']]);

    // The yes was for that one, and not for what comes up in its place.
    body.deeds.length = 0;
    await start([again, again, again, 'done "ok"'], { approve: async () => { account('Keep account'); body.paint(0.3, 0.6); return true; } }).run();
    assert.deepEqual(deeds(), []);
    assert.match(told(4), /now there: button "Keep account"/);
  });

  test('the picture of the question is taken when it is put', async () => {
    body.things = [field(), send];
    let looks = 0;
    const look = body.look.bind(body);
    body.look = async () => { looks++; const frame = await look(); frame.picture.data[0] = looks; return frame; };
    let shown = 0;
    await start(['click #1 "Subject"\ntype "Hi"\nclick #2 "Send" !\n', 'done "ok"'], { approve: async ({ picture }) => { shown = picture!.data[0]!; return false; } }).run();
    assert.equal(shown, 2);
  });

  test('what was approved is what gets pressed, also when the screen changed meanwhile', async () => {
    body.things = [send];
    let asked = 0;
    await start(['click #1 "Send" !\n', 'click #2 "Send" !\n', 'done "Sent"'], {
      approve: async () => {
        if (asked++ > 0) return true;
        body.things = [{ role: 'button', name: 'Discard', x: 0.3, y: 0.3 }, { ...send, x: 0.6 }];
        body.paint(0.3, 0.3);
        body.paint(0.6, 0.3);
        return true;
      },
    }).run();
    assert.match(told(2), /the screen has changed at that place; now there: button "Discard"/);
    assert.deepEqual(body.deeds.map((deed) => deed.do === 'click' && Math.round(deed.at.x * 10)), [6]);
    assert.equal(asked, 2, 'the yes was for the step that could not be carried out');
  });

  test('a question gets its answer into the next turn', async () => {
    await start(['ask "Which folder?"\n', 'done "Thank you"'], { answer: async () => 'the blue one' }).run();
    assert.match(told(2), /ask "Which folder\?"\nperson: "the blue one"/);
  });

  test('a secret is typed into the program, whether its field is in front or only spoken of', async () => {
    const secret = { ...field(), name: 'Password', secret: true };
    for (const [focus, question, expected] of [
      [secret, 'Ready?', true], [null, 'What is your password?', true], [null, '카드 번호를 알려 주세요', true], [null, 'Which PIN?', true],
      [null, 'Which folder?', false], [field(), 'Shall I pin it to the top of the list, or spin it?', true], [null, 'Which shopping list?', false],
      [null, 'Which code did they send to your phone?', true], [null, 'Please give me the 6-digit code from the text message', true], [null, 'What is your account number?', true],
      [null, 'Wie lautet dein Passwort?', true], [null, 'パスワードを入力してください', true], [null, '문자로 온 여섯 자리 숫자를 알려 주세요', true], [null, '주민등록번호를 알려 주세요', true],
      [null, 'What is the postcode?', false], [null, 'Which code editor do you use?', false], [null, 'Which phone shall I call?', false], [null, '전화번호를 알려 주세요', false], [null, '몇 번째 메시지에 답할까요?', false],
    ] as const) {
      body.things = focus ? [focus] : [];
      body.focus = body.things[0] ?? null;
      let secretly: boolean | null = null;
      await start([`ask "${question}"\n`, 'done "ok"'], { answer: async (_question, isSecret) => { secretly = isSecret; return 'go on'; } }).run();
      assert.equal(secretly, expected, question);
    }
  });

  test('not wanting to answer is an answer', async () => {
    await start(['ask "Which folder?"\n', 'stuck "I need to know"'], { answer: async () => null }).run();
    assert.match(told(2), /did not want to answer/);
  });

  test('and the same question is not put to them again', async () => {
    let asked = 0;
    const outcome = await start(Array.from({ length: 9 }, (_, i) => (i % 2 ? 'ask "which  folder?"\n' : 'ask "Which folder?"\n')), { answer: async () => { asked++; return null; } }).run();
    assert.equal(asked, 1);
    assert.match(told(3), /\(ask "which folder\?": not asked again, because the person did not want to answer it\. Look for it on the screen/);
    assert.deepEqual([outcome.state, outcome.why, outcome.text.toLowerCase().replace(/\s+/g, ' ')], ['stuck', 'unanswered', 'which folder?']);
  });

  test('unless they have said something since', async () => {
    const answers = [null, 'The blue one'];
    const session = start(['ask "Which folder?"\n', () => { session.tell('Ask me now'); return 'look'; }, 'ask "Which folder?"\n', 'done "ok"'], { answer: async () => answers.shift() ?? null });
    assert.equal((await session.run()).state, 'done');
    assert.equal(answers.length, 0);
    assert.match(told(4), /person: "The blue one"/);
  });

  test('a password field is theirs, and who types into it all the same is stopped', async () => {
    body.things = [{ ...field(), name: 'Password', secret: true }];
    body.focus = body.things[0]!;
    const outcome = await start(Array.from({ length: 9 }, () => 'type "Password1"\n')).run();
    assert.deepEqual([outcome.why, outcome.turns, deeds()], ['no-effect', 5, []]);
    assert.deepEqual([outcome.steps[0]!.proof!.level, outcome.steps[0]!.proof!.code], ['failed', 'secret']);
  });

  test('what a thing is called on the screen is told to the person, and a name can stand for it', async () => {
    body.things = [{ role: 'list item', name: 'Budget.xlsx', x: 0.3, y: 0.3 }, { role: 'list item', name: 'Recycle Bin', x: 0.7, y: 0.7 }];
    const asked: string[] = [];
    const outcome = await start(['click #1 "the budget"\nright click "Budget.xlsx"\ndrag "Budget.xlsx" -> "Recycle Bin"\n', 'done "ok"'], {
      approve: async ({ reason, about }) => { asked.push(`${reason}: ${about}`); return true; },
    }).run();
    assert.deepEqual(outcome.steps.map(({ target }) => target), ['Budget.xlsx', 'Budget.xlsx', undefined]);
    assert.deepEqual(asked, ['delete: Budget.xlsx → Recycle Bin']);
    assert.deepEqual(body.deeds.map((deed) => [deed.do, 'button' in deed ? deed.button : '']), [['click', 'left'], ['click', 'right'], ['drag', '']]);
  });
});

describe('the person at the computer', () => {
  test('taking over cuts the step short, and nothing moves until they say go on', async () => {
    body.things = [field(), { role: 'button', name: 'Bold', x: 0.2, y: 0.8 }];
    const session = start(['click #1 "Subject"\nclick #2 "Bold"\n', 'done "ok"']);
    body.beforeDeed = async () => {
      body.beforeDeed = null;
      body.signal({ type: 'takeover', by: 'mouse' });
      await clock.sleep(5);
    };
    const running = session.run();
    await until(() => session.state === 'paused');
    await clock.sleep(120_000);
    assert.deepEqual(deeds(), []);
    assert.equal(brain.turns.length, 1, 'and no question goes out');
    session.resume();
    const outcome = await running;
    assert.equal(outcome.state, 'done');
    assert.match(told(2), /the person used the computer themselves/);
    assert.match(told(2), /=> cut short by the person, and perhaps done already\./);
  });

  test('a step that was over when they stepped in is not said to be undone', async () => {
    body.things = [field()];
    const act = body.act.bind(body);
    body.act = async (deed) => { await act(deed); body.signal({ type: 'takeover', by: 'mouse' }); await clock.sleep(30); };
    const session = start(['click #1 "Subject"\n', 'done "ok"\n']);
    const running = session.run();
    await until(() => session.state === 'paused');
    session.resume();
    await running;
    assert.deepEqual(deeds(), ['click']);
    assert.match(told(2), /click "Subject" +=> reacted: carried out, but there was no time to see the result/);
    assert.doesNotMatch(told(2), /cut short/);
  });

  test('a step that they cut short was not tried in vain, however often that happens', async () => {
    body.things = [field()];
    let left = 7;
    body.beforeDeed = async () => {
      if (left-- <= 0) return;
      body.signal({ type: 'takeover', by: 'mouse' });
      await clock.sleep(5);
    };
    const session = start([...new Array<string>(8).fill('click #1 "Subject"\n'), 'done "ok"\n']);
    const running = session.run();
    while (left > 0) {
      await until(() => session.state === 'paused');
      session.resume();
    }
    assert.equal((await running).state, 'done');
    assert.deepEqual(deeds(), ['click']);
  });

  test('new words reach the brain at once', async () => {
    body.things = [field()];
    const session = start([
      async function* (_turn: unknown, signal: AbortSignal) {
        yield 'say "Thinking"\n';
        await clock.sleep(30_000, signal);
        yield 'click #1\n';
      } as unknown as Answer,
      'done "Changed"',
    ]);
    const running = session.run();
    await until(() => events.some((event) => event.type === 'say'));
    session.tell('no, the other one');
    const outcome = await running;
    assert.equal(outcome.state, 'done');
    assert.ok(outcome.milliseconds < 5000);
    assert.match(told(2), /person: "no, the other one"/);
    assert.ok(outcome.usage.inputTokens > 1000, 'a cut answer is paid for and counted');
  });

  test('stop means now, whatever is going on', async () => {
    const never = (): Promise<never> => new Promise(() => {});
    const cases: Array<[string, Answer, Partial<SessionOptions>]> = [
      ['while the brain writes', async function* (_turn: unknown, signal: AbortSignal) { yield 'say "hm"\n'; await clock.sleep(60_000, signal); } as unknown as Answer, {}],
      ['while it waits', 'wait 9000\n', {}],
      ['while a yes is awaited', 'click 100,100 "Send" !\n', { approve: never }],
      ['while an answer is awaited', 'ask "Which?"\n', { answer: never }],
    ];
    for (const [name, answer, more] of cases) {
      const session = start([answer], more);
      const running = session.run();
      await clock.sleep(400);
      session.stop();
      const outcome = await running;
      assert.equal(outcome.state, 'stopped', name);
      assert.equal(body.armed, false, name);
      assert.ok(outcome.milliseconds < 1500, name);
    }
  });

  test('stop also ends a wait for a program or a picture that never answers', async () => {
    const never = (): Promise<never> => new Promise(() => {});
    for (const what of ['glance', 'front', 'read', 'look', 'under'] as const) {
      for (const after of [0, 1]) { // before anything was done, and while the effect of a step is looked for
        body = new FakeBody(clock);
        body.things = [field()];
        const session = start(['click #1 "Subject"\n', 'click #1 "Subject"\n']);
        if (after === 0) Object.assign(body, { [what]: never });
        else body.beforeDeed = () => { Object.assign(body, { [what]: never }); };
        const running = session.run();
        await clock.sleep(4000);
        session.stop();
        const outcome = await Promise.race([running, clock.sleep(1000)]);
        assert.equal(outcome?.state, 'stopped', `${what} ${after}`);
      }
    }
  });

  test('two presses of Esc stop a paused session too', async () => {
    const session = start(['wait 5000\n']);
    const running = session.run();
    await clock.sleep(200);
    session.pause('talking');
    await clock.sleep(1000);
    body.signal({ type: 'stop' });
    assert.equal((await running).state, 'stopped');
  });
});

describe('trouble with the service', () => {
  test('when the line breaks off in the middle, the brain hears of it', async () => {
    body.things = [field()];
    const broken = async function* () {
      yield 'click #1 "Subject"\ntype "He';
      await until(() => body.deeds.length > 0);
      throw new ServiceError('network', 'it broke off');
    } as unknown as Answer;
    const outcome = await start([broken, 'done "ok"\n']).run();
    assert.equal(outcome.state, 'done');
    assert.match(told(2), /the connection broke in the middle of your last answer/);
  });

  test('a busy one is asked again', async () => {
    const outcome = await start([new ServiceError('busy', 'slow down', 7), 'done "ok"']).run();
    assert.equal(outcome.state, 'done');
    assert.ok(outcome.milliseconds >= 7000);
    assert.ok(events.some((event) => event.type === 'retry' && event.seconds === 7));
  });

  test('trouble that will not pass is told at once', async () => {
    const outcome = await start([new ServiceError('network', 'nobody listens there', null, false)]).run();
    assert.deepEqual([outcome.state, outcome.why, brain.turns.length], ['failed', 'network', 1]);
  });

  test('also when all it had said by then was said before', async () => {
    const breaks: Answer = () => (async function* () { yield 'say "On it."\n'; throw new ServiceError('network', 'socket hang up'); })();
    const outcome = await start(['say "On it."\nlook\n', breaks, 'done "ok"']).run();
    assert.deepEqual([outcome.state, outcome.turns], ['done', 3]);
    assert.equal((await start(['say "On it."\nlook\n', ...Array<Answer>(9).fill(breaks)]).run()).why, 'silent');
  });

  test('an answer that breaks off inside its first line is asked for again', async () => {
    body.things = [field()];
    const broken = async function* () {
      yield 'click #1 "Sub';
      throw new ServiceError('network', 'it broke off');
    } as unknown as Answer;
    const outcome = await start([broken, 'click #1 "Subject"\n', 'done "ok"\n']).run();
    assert.equal(outcome.state, 'done');
    assert.deepEqual(deeds(), ['click']);
    assert.ok(events.some(({ type }) => type === 'retry'));
  });

  /** An answer that runs into the cap on its length. */
  const tooLong = (text: string): Answer => async function* () {
    yield text;
    return { inputTokens: 1000, outputTokens: 8192, cut: true };
  } as unknown as Answer;

  test('an answer that was cut off does nothing by half, and the brain hears why', async () => {
    body.things = [field()];
    const outcome = await start([tooLong('click #1 "Subject"\ntype "Dear all, the meet'), 'type "Dear all"\ndone "ok"\n']).run();
    assert.equal(outcome.state, 'done');
    assert.deepEqual(body.deeds.map((deed) => ('text' in deed ? deed.text : deed.do)), ['click', 'Dear all']);
    assert.match(told(2), /your last answer got too long and was cut off, so "type .*the meet" was not carried out/);
  });

  test('a brain that never finds room for a step is given up, and all it wrote is paid for', async () => {
    const outcome = await start(Array.from({ length: 9 }, () => tooLong('say "On it"\ntype "la la la'))).run();
    assert.deepEqual([outcome.why, outcome.turns, outcome.usage.outputTokens], ['silent', 3, 3 * 8192]);
  });

  test('a question that was taken is paid for although no answer came', async () => {
    const cost = async (error: ServiceError): Promise<number | null> => (await start([Object.assign(error, { passing: false })]).run()).dollars;
    assert.equal(await cost(new ServiceError('network', 'cannot be reached')), 0);
    assert.ok((await cost(Object.assign(new ServiceError('network', 'nothing came for 120 seconds'), { taken: true })))! > 0);
  });

  test('a wrong key ends it with the reason', async () => {
    const outcome = await start([new ServiceError('key', 'invalid key')]).run();
    assert.equal(outcome.state, 'failed');
    assert.equal(outcome.why, 'key');
  });

  test('silence is not waited for without end, and not twice', async () => {
    const outcome = await start(Array.from({ length: 4 }, () => async function* (_turn: unknown, signal: AbortSignal) {
      await clock.sleep(1e9, signal);
      yield '';
    } as unknown as Answer)).run();
    assert.deepEqual([outcome.why, brain.turns.length], ['network', 1]);
    assert.ok(outcome.dollars! > 0);
  });

  test('the last answer is part of the cost, also when it ends with a line break', async () => {
    for (const answer of ['done "It is 14:05"', 'done "It is 14:05"\n']) {
      const { usage, dollars } = await start([answer]).run();
      assert.ok(usage.inputTokens > 0 && dollars! > 0, JSON.stringify(answer));
    }
  });

  test('an answer without a step is explained, and three of them are enough', async () => {
    const outcome = await start(['I cannot see anything.', 'Sorry!', 'Hmm.']).run();
    assert.match(told(2), /your last answer held no step/);
    assert.equal(outcome.why, 'silent');
  });

  test('a broken step is explained and the ones after it are dropped', async () => {
    body.things = [field()];
    await start(['click the subject field\nclick #1\n', 'click #1\ndone "ok"\n']).run();
    assert.equal(body.deeds.length, 1);
    assert.match(told(2), /"click the subject field" was not carried out: that needs a place/);
  });
});

describe('limits', () => {
  test('turns', async () => {
    const outcome = await start(Array.from({ length: 5 }, () => 'look\n'), { limits: { turns: 3 } }).run();
    assert.equal(outcome.why, 'turns');
    assert.equal(outcome.turns, 3);
  });

  test('money', async () => {
    const outcome = await start(Array.from({ length: 9 }, () => 'look\n'), { limits: { dollars: 0.001 } }).run();
    assert.equal(outcome.why, 'dollars');
    assert.ok(outcome.dollars! >= 0.001);
  });

  test('money, as the service itself counts it', async () => {
    const paid = (dollars?: number): Answer => async function* () {
      yield 'look\n';
      return { inputTokens: 1000, outputTokens: 50, ...(dollars !== undefined && { dollars }) } satisfies Usage;
    } as unknown as Answer;
    // From the price list, every one of these answers costs 0.0012 dollars.
    let outcome = await start([paid(0.1), paid(), 'done "ok"']).run();
    assert.equal(outcome.dollars!.toFixed(4), '0.1024');
    outcome = await start([paid(0.5), paid(0.5), paid(0.5)], { limits: { dollars: 1 } }).run();
    assert.deepEqual([outcome.why, outcome.turns, outcome.dollars], ['dollars', 2, 1]);

    const session = start([paid(0.1), paid(), paid(0.1), 'done "ok"']);
    brain.price = null;
    outcome = await session.run();
    assert.deepEqual([outcome.state, outcome.dollars], ['done', null], 'a sum with a gap in it is no sum');

    const long = start([paid(), paid(0.6), paid(0.6), 'done "ok"'], { limits: { dollars: 1 } });
    brain.price = null;
    outcome = await long.run();
    assert.deepEqual([outcome.why, outcome.turns], ['dollars', 3], 'what is known of it still counts');
  });

  test('the same step without effect, also when the brain gives it no name', async () => {
    body.things = [{ role: 'button', name: 'Save', x: 0.3, y: 0.3 }];
    body.dead.add('Save');
    const outcome = await start(Array.from({ length: 9 }, () => 'click #1\n')).run();
    assert.deepEqual([outcome.why, body.deeds.length], ['no-effect', 5]);
  });

  test('the same few steps again and again, although each of them has an effect', async () => {
    body.things = [field()];
    body.beforeDeed = (deed) => { if (deed.do === 'press') body.paint(0.5, 0.2); };
    const rut = 'click #1 "Subject"\ntype "Mina"\npress enter\n'.repeat(12);
    const outcome = await start([rut, rut, 'done "ok"']).run();
    assert.deepEqual([outcome.state, deeds().filter((deed) => deed === 'type').length], ['done', 4], 'two rounds and then a look');
    assert.match(told(2), /\(click "Subject": held back, because the same 3 steps came twice in a row just now\. Look what came of them first\)/);

    body.deeds.length = 0;
    const enters = await start([`type "Bye"\n${'press enter\n'.repeat(90)}`, 'press down x20\n', 'done "ok"']).run();
    assert.deepEqual([enters.state, body.deeds.flatMap((deed) => (deed.do === 'press' ? deed.keys : []))], ['done', [...Array(3).fill('enter'), ...Array(20).fill('down')]]);
    assert.match(told(2), /\(press enter: held back, because the same step came 3 times in a row just now\. Look what came of them first\)/);

    const hopeless = await start(Array.from({ length: 9 }, () => rut)).run();
    assert.deepEqual([hopeless.state, hopeless.why, hopeless.turns], ['stuck', 'circles', 5]);
  });

  test('but going through a list ends when the list does', async () => {
    const row = (n: number): string => `click #${n + 1} "Status"\nclick #13 "Shipped"\n`;
    const orders = () => [
      ...Array.from({ length: 12 }, (_, i) => ({ role: 'button', name: 'Status', x: 0.3, y: 0.05 + i * 0.075 })),
      { role: 'list item', name: 'Shipped', x: 0.7, y: 0.5 },
    ];
    for (const answers of [[Array.from({ length: 12 }, (_, i) => row(i)).join('')], Array.from({ length: 12 }, (_, i) => row(i))]) {
      body = new FakeBody(clock);
      body.things = orders();
      body.dead = new Set(['Status', 'Shipped']);
      body.beforeDeed = () => body.paint(0.95, 0.05, 1);
      assert.equal((await start([...answers, 'done "ok"']).run()).state, 'done');
      assert.equal(body.deeds.length, 24);
      for (const { text } of brain.turns) assert.doesNotMatch(text, /again and again|held back/);
    }
    // The end of each mail is told five times and more, and is no trouble as long as the next one opens.
    for (const step of ['scroll down 5', 'press esc']) {
      body = new FakeBody(clock);
      body.things = Array.from({ length: 10 }, (_, i) => ({ role: 'list item', name: `Mail ${i}`, x: 0.3, y: 0.05 + i * 0.09 }));
      const mails = Array.from({ length: 10 }, (_, i) => `click "Mail ${i}"\n${step}\n`);
      assert.deepEqual((await start([...mails, 'done "ok"']).run()).turns, 11, step);
      assert.equal((await start(Array(9).fill(`${step}\n`)).run()).why, 'no-effect', step);
    }
  });

  test('a key without effect that is not even pressed, and lines that only wait', async () => {
    body.things = [field()];
    body.beforeDeed = (deed) => { if (deed.do === 'press') throw new BodyError('blocked', 'the Ctrl key is held down'); };
    const outcome = await start(Array(9).fill('press ctrl+c\nclick #1 "Subject"\npress ctrl+v\n')).run();
    assert.deepEqual([outcome.why, outcome.turns, deeds()], ['no-effect', 5, []], 'nothing is pasted that was not copied');

    const waiting = await start([`${'wait 10000\n'.repeat(200)}`, 'done "ok"']).run();
    assert.deepEqual([waiting.turns, waiting.milliseconds < 40_000], [2, true]);
  });

  test('the same line that cannot be read', async () => {
    const outcome = await start(Array.from({ length: 9 }, () => 'say "Now"\nclick the file\n')).run();
    assert.deepEqual([outcome.why, outcome.turns], ['no-effect', 5]);
    assert.match(told(4), /"click the file" was not carried out: [^\n]+\) This was the third try without effect/);
    assert.match(told(4), /"click the file": no effect\. What else can fulfil the request\?/);
    assert.equal(told(5).match(/click the file" was not/g)!.length, 1, 'told once, not four times');
  });

  test('the same name that nothing has', async () => {
    assert.deepEqual((await start(Array.from({ length: 9 }, () => 'click "Print"\n')).run()).turns, 5);
  });

  test('a press that finds everything as it was, as long as nothing else has an effect', async () => {
    body.things = [{ role: 'tab', name: 'Inbox', x: 0.3, y: 0.3 }, { role: 'button', name: 'New', x: 0.7, y: 0.3 }];
    body.focus = body.things[0]!;
    body.dead.add('Inbox');
    const loop = await start(Array.from({ length: 9 }, () => 'click #1 "Inbox"\nlook\n')).run();
    assert.deepEqual([loop.why, loop.turns], ['no-effect', 5]);
    assert.match(told(3), /click "Inbox" {2}=> reacted: the tab "Inbox" had the keyboard focus already, and nothing else changed\. \(twice now\)/);
    assert.match(told(3), /click "Inbox": no effect\. What else/);
    assert.doesNotMatch(told(2), /What else/, 'once is no loop');

    const work = await start([...Array.from({ length: 9 }, () => 'click #1 "Inbox"\nclick #2 "New"\n'), 'done "ok"']).run();
    assert.deepEqual([work.state, work.steps.length], ['done', 18]);
  });

  test('the same step without effect', async () => {
    body.things = [{ role: 'button', name: 'Save', x: 0.3, y: 0.3 }];
    body.dead.add('Save');
    const outcome = await start(Array.from({ length: 9 }, () => 'click #1 "Save"\n')).run();
    assert.equal(outcome.state, 'stuck');
    assert.equal(outcome.why, 'no-effect');
    assert.equal(body.deeds.length, 5);
    assert.match(told(4), /This was the third try without effect/);
  });
});

test('a language model that cannot see works from the list alone', async () => {
  body.things = [field(), { role: 'text', name: 'Unread: 3', x: 0.5, y: 0.5 }];
  const session = start(['click #1 "Subject"\ntype "Hi"\ndone "Written"\n']);
  brain.sees = false;
  const outcome = await session.run();
  assert.equal(outcome.state, 'done');
  assert.equal(brain.turns[0]!.picture, null);
  assert.match(told(1), /#2 text "Unread: 3" 500,500/);
  assert.doesNotMatch(brain.turns[0]!.system, /picture|512,300/);
});

test('of a page that has come back, only what nobody has seen before is told', async () => {
  const words = (...names: string[]) => names.map((name, i) => ({ role: 'text', name, x: 0.7, y: 0.1 + i / 20 }));
  const page = words('Hi,', 'are you free on Thursday?', 'Mina', 'Received', 'Yesterday', 'Lunch', 'Forward');
  const keep = { role: 'button', name: 'Keep it', x: 0.3, y: 0.8, onPress: (screen: FakeBody) => { screen.things = [...page, ...words('Kept for Mina.')]; } };
  body.things = [{ role: 'button', name: 'Reply', x: 0.3, y: 0.3, onPress: (screen) => { screen.things = [keep]; } }, ...page];
  const session = start(['click "Reply"\n', 'click "Keep it"\n', 'done "Kept"\n']);
  brain.sees = false;
  await session.run();
  assert.match(told(2), /click "Reply" {2}=> [^\n]*; new on the screen: "Keep it"\./);
  assert.match(told(3), /click "Keep it" {2}=> [^\n]*; new on the screen: "Kept for Mina\."\./);
});

test('a click on a whole list goes nowhere, because it would hit whatever is in its middle', async () => {
  const items = ['Mina', 'Daniel', 'Library'].map((name, i) => ({ role: 'list item', name, x: 0.3, y: 0.4 + i / 10 }));
  body.things = [...items, { role: 'list', name: 'Mails', x: 0.3, y: 0.5, box: { x: 0.1, y: 0.2, w: 0.4, h: 0.6 } }];
  await start(['click #4 "Mails"\n', 'scroll #4 down 5\nclick #1 "Mina"\n', 'click #1 "Mina"\n', 'done "ok"\n']).run();
  assert.match(told(2), /click "Mails": that is the whole list, and a click there would hit #2 "Daniel"\. Give the number/);
  assert.deepEqual(deeds(), ['scroll', 'click']);
  body.deeds.length = 0;
  await start(['drag #1 "Mina" -> #4 "Mails"\n', 'drag #4 "Mails" -> #1 "Mina"\n', 'done "ok"\n']).run();
  assert.match(told(2), /that is the whole list, and it would be dropped onto #2 "Daniel"/);
  assert.match(told(3), /that is the whole list, and that would drag #2 "Daniel"/);
  assert.deepEqual(deeds(), []);

  // Beside its things it is like any other place.
  body = new FakeBody(clock);
  body.things = [{ role: 'list', name: 'Files', x: 0.3, y: 0.5, box: { x: 0.1, y: 0.2, w: 0.4, h: 0.6 } }];
  await start(['right #1 "Files"\n', 'done "ok"\n']).run();
  assert.deepEqual(deeds(), ['click']);
});

test('an app on the hidden list is neither described nor touched', async () => {
  body.app = 'bank.exe';
  body.title = 'Balance: 12,345';
  body.things = [field()];
  await start(['stuck "I may not look at this"'], { hidden: new Set(['bank.exe']) }).run();
  assert.match(told(1), /in front: bank\.exe, which the person keeps hidden from you/);
  assert.doesNotMatch(told(1), /12,345|Subject/);
});
