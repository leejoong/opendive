import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { Session, type SessionOptions } from '../src/core/session.ts';
import { ServiceError, type ApprovalRequest, type SessionEvent, type Usage } from '../src/core/types.ts';
import { FakeBody, FakeBrain, FakeClock, type Answer } from './support/fakes.ts';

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
    assert.match(told(2), /SO FAR\nclick "Subject" {2}=> shown: the edit "Subject" has the keyboard focus\.\ntype "Hello" {2}=> shown: the field holds the text\./);
    assert.equal(body.armed, false, 'the guard goes off duty at the end');
    assert.deepEqual(states(), ['working', 'done']);
  });

  test('the first step does not wait for the end of the answer', async () => {
    body.things = [field()];
    let done = false;
    const outcome = await start([
      async function* () {
        yield 'click #1 "Subject"\n';
        while (body.deeds.length === 0) await clock.sleep(10);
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

  test('done, written before the result could be seen, needs a second look', async () => {
    body.things = [{ role: 'button', name: 'Send', x: 0.3, y: 0.3 }];
    const outcome = await start(['click #1 "Send"\ndone "Sent"\n', 'done "Sent, I can see it"']).run();
    assert.equal(outcome.text, 'Sent, I can see it');
    assert.match(told(2), /before you could see the result/);
  });

  test('done right after a proven step counts', async () => {
    body.things = [field()];
    const outcome = await start(['click #1\ntype "Hi"\ndone "Written"\n']).run();
    assert.equal(outcome.text, 'Written');
    assert.equal(outcome.turns, 1);
  });

  test('text that a program loses is noticed', async () => {
    body.things = [field()];
    body.deaf = true;
    await start(['click #1\ntype "Hello"\ndone "Written"\n', 'stuck "The field takes no text"']).run();
    assert.deepEqual(levels(), ['shown', 'nothing']);
    assert.match(told(2), /the text did not arrive; the field is empty/);
  });

  test('the brain learns what it really pressed', async () => {
    body.things = [{ role: 'button', name: 'Delete', x: 0.3, y: 0.3 }];
    await start(['click 300,150 "Archive"\nlook\n', 'done "ok"']).run();
    assert.match(told(2), /it was button "Delete"; /);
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

describe('a screen that changes under our hands', () => {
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
    assert.match(told(2), /another window came to the front: "Chat with Kim" \(chat\.exe\)/);
  });

  test('letters do not press buttons', async () => {
    body.things = [{ role: 'button', name: 'Delete', x: 0.3, y: 0.3 }];
    body.focus = body.things[0]!;
    await start(['type "Dear Kim"\n', 'stuck "no field"']).run();
    assert.deepEqual(deeds(), []);
    assert.match(told(2), /focus is on a button "Delete"/);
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

  test('what was approved is what gets pressed, also when the screen changed meanwhile', async () => {
    body.things = [send];
    let asked = 0;
    await start(['click #1 "Send" !\n', 'click #2 "Send" !\n', 'done "Sent"'], {
      approve: async () => {
        asked++;
        body.things = [{ role: 'button', name: 'Discard', x: 0.3, y: 0.3 }, { ...send, x: 0.6 }];
        body.paint(0.3, 0.3);
        body.paint(0.6, 0.3);
        return true;
      },
    }).run();
    assert.match(told(2), /the screen has changed at that place; now there: button "Discard"/);
    assert.deepEqual(body.deeds.map((deed) => deed.do === 'click' && Math.round(deed.at.x * 10)), [6]);
    assert.equal(asked, 1, 'the yes still holds for the same thing');
  });

  test('a question gets its answer into the next turn', async () => {
    await start(['ask "Which folder?"\n', 'done "Thank you"'], { answer: async () => 'the blue one' }).run();
    assert.match(told(2), /ask "Which folder\?"\nperson: "the blue one"/);
  });

  test('not wanting to answer is an answer', async () => {
    await start(['ask "Which folder?"\n', 'stuck "I need to know"'], { answer: async () => null }).run();
    assert.match(told(2), /did not want to answer/);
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
    while (session.state !== 'paused') await clock.sleep(5);
    await clock.sleep(120_000);
    assert.deepEqual(deeds(), []);
    assert.equal(brain.turns.length, 1, 'and no question goes out');
    session.resume();
    const outcome = await running;
    assert.equal(outcome.state, 'done');
    assert.match(told(2), /the person used the computer themselves/);
    assert.match(told(2), /cut short by the person/);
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
    while (!events.some((event) => event.type === 'say')) await clock.sleep(5);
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
  test('a busy one is asked again', async () => {
    const outcome = await start([new ServiceError('busy', 'slow down', 7), 'done "ok"']).run();
    assert.equal(outcome.state, 'done');
    assert.ok(outcome.milliseconds >= 7000);
    assert.ok(events.some((event) => event.type === 'retry' && event.seconds === 7));
  });

  test('a wrong key ends it with the reason', async () => {
    const outcome = await start([new ServiceError('key', 'invalid key')]).run();
    assert.equal(outcome.state, 'failed');
    assert.equal(outcome.why, 'key');
  });

  test('silence is not waited for without end', async () => {
    const outcome = await start(Array.from({ length: 4 }, () => async function* (_turn: unknown, signal: AbortSignal) {
      await clock.sleep(1e9, signal);
      yield '';
    } as unknown as Answer)).run();
    assert.equal(outcome.why, 'network');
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

test('an app on the hidden list is neither described nor touched', async () => {
  body.app = 'bank.exe';
  body.title = 'Balance: 12,345';
  body.things = [field()];
  await start(['stuck "I may not look at this"'], { hidden: new Set(['bank.exe']) }).run();
  assert.match(told(1), /in front: bank\.exe, which the person keeps hidden from you/);
  assert.doesNotMatch(told(1), /12,345|Subject/);
});
