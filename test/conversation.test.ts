import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { Conversation, type ConversationOptions, type Stage } from '../src/app/conversation.ts';
import { TWICE_MS, type BarView, type ToOverlay } from '../src/app/views.ts';
import { texts } from '../src/core/i18n.ts';
import { BodyError, ServiceError, type Ears, type Outcome, type Usage } from '../src/core/types.ts';
import { FakeBody, FakeBrain, FakeClock, type Answer } from './support/fakes.ts';

const t = texts('en');
const ENDED: Outcome = { state: 'done', text: '', why: null, steps: [], insisted: 0, milliseconds: 0, firstDeedMs: null, turns: 0, usage: { inputTokens: 0, outputTokens: 0 }, dollars: 0 };
const SOUND = new Uint8Array([1, 2, 3]);

/** Writes down what the windows would do. */
class FakeStage implements Stage {
  readonly log: string[] = [];
  readonly views: BarView[] = [];
  readonly drawn: ToOverlay[] = [];
  hasKeyboard = false;
  /** Handing the keyboard back takes until this is over. */
  handover: Promise<void> = Promise.resolve();

  get view(): BarView { return this.views.at(-1) ?? { show: 'nothing' }; }
  get shows(): string { return this.view.show; }
  /** The text of the newest view that has one. */
  get text(): string { const { view } = this; return 'text' in view ? view.text : ''; }

  show(view: BarView, microphone: boolean): void {
    this.views.push(view);
    this.log.push(microphone ? `${view.show} with microphone` : view.show);
  }
  async keyboard(on: boolean): Promise<void> {
    if (!on) await this.handover;
    this.hasKeyboard = on;
    this.log.push(on ? 'takes the keyboard' : 'gives the keyboard back');
  }
  record(): void { this.log.push('record'); }
  stopRecording(isWanted: boolean): void { this.log.push(isWanted ? 'stop recording' : 'forget the recording'); }
  speak(text: string): void { this.log.push(`says ${text}`); }
  hush(): void {}
  draw(message: ToOverlay): void { this.drawn.push(message); }
  wake(): void {}
  openSettings(): void { this.log.push('settings'); }
  async putAway(): Promise<void> { this.log.push('puts the settings away'); }
}

let clock: FakeClock;
let body: FakeBody;
let brain: FakeBrain;
let stage: FakeStage;
/** What the ears make of the next recording. */
let heard: string | Error;
/** The language that the ears were told to expect. */
let told: string | null;
/** Ears that take their time, when a test wants them to. */
let slow: Promise<string> | null;
const ears: Ears = {
  label: 'fake ears',
  hear: async (_wav, language, signal) => {
    told = language;
    if (slow) return Promise.race([slow, new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))]);
    if (heard instanceof Error) throw heard;
    return heard;
  },
};

beforeEach(() => {
  clock = new FakeClock();
  body = new FakeBody(clock);
  body.things = [{ role: 'button', name: 'Save', x: 0.3, y: 0.3 }, { role: 'button', name: 'Bold', x: 0.7, y: 0.3 }];
  stage = new FakeStage();
  heard = '';
  slow = null;
});

function begin(answers: Answer[], more: Partial<ConversationOptions> = {}): Conversation {
  brain = new FakeBrain(clock, answers);
  return new Conversation({
    stage, body, clock, language: 'en', talk: () => 'Ctrl+Alt+Space', brain: () => brain, ears: () => ears,
    hidden: () => new Set(), apps: () => [], examples: () => [], speakQuestions: () => false, ...more,
  });
}

function tap(conversation: Conversation): void {
  conversation.talk(true);
  conversation.talk(false);
}

async function say(conversation: Conversation, words: string | Error): Promise<void> {
  heard = words;
  conversation.talk(true);
  await clock.sleep(900);
  conversation.talk(false);
  await conversation.fromBar({ do: 'sound', wav: SOUND });
}

/** Types into the bar. Resolves when the work that follows from it is over. */
const type = (conversation: Conversation, words: string): Promise<void> => conversation.fromBar({ do: 'words', words });

async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`never happened: ${what}\nlast: ${stage.log.slice(-12).join(' | ')}`);
}

const showing = (show: BarView['show']) => (): boolean => stage.view.show === show;

describe('asking for something', () => {
  test('a tap opens the text field, and what is typed gets done', async () => {
    const conversation = begin(['say "On it."\nclick #1 "Save"\n', 'done "Saved."\n']);
    tap(conversation);
    assert.equal(stage.shows, 'typing');
    await until('the bar has the keyboard', () => stage.hasKeyboard);
    await type(conversation, 'save it');
    assert.deepEqual(body.deeds.map((deed) => deed.do), ['click']);
    assert.deepEqual(stage.log.slice(stage.log.indexOf('typing')).slice(0, 5), ['typing', 'takes the keyboard', 'puts the settings away', 'working', 'gives the keyboard back']);
    assert.equal(stage.views.some((view) => view.show === 'working' && view.text === 'On it.'), true);
    const end = stage.views.findLast((view) => view.show === 'message');
    assert.ok(end?.show === 'message' && end.text.includes('Saved.'));
    assert.deepEqual(end.steps.map(({ level }) => level), ['reacted']);
  });

  test('the bar says why nothing happens, for as long as nothing does', async () => {
    const texts = (): string[] => stage.views.flatMap((view) => (view.show === 'working' ? [view.text] : []));
    // The person still moves the mouse.
    body.arm = async (on) => { if (on) await clock.sleep(4000); body.armed = on; };
    await type(begin(['say "On it."\nclick #1 "Save"\n', 'done "Saved."\n']), 'save it');
    assert.deepEqual([...new Set(texts())], ['save it', 'On it.', t.bar.handsOff]);
    assert.equal(texts().at(-1), 'On it.');

    stage.views.length = 0;
    body = new FakeBody(clock);
    const slow = async function* (): AsyncGenerator<string, Usage> { await clock.sleep(5000); yield 'done "Saved."\n'; return { inputTokens: 1, outputTokens: 1 }; };
    await type(begin([new ServiceError('busy', 'later'), slow]), 'save it');
    assert.deepEqual(texts(), ['save it', t.retry('busy', 1), 'save it'], 'once it is asked again, nobody waits any more');
  });

  test('nothing moves before the program in front has the keyboard back', async () => {
    let over = (): void => {};
    stage.handover = new Promise((resolve) => { over = resolve; });
    const conversation = begin(['click #1 "Save"\n', 'done "Saved."\n']);
    tap(conversation);
    const work = type(conversation, 'save it');
    await until('the bar shows the work', showing('working'));
    await clock.sleep(1000);
    assert.equal(brain.turns.length, 0);
    over();
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('the settings are out of the way before the work begins', async () => {
    const conversation = begin(['done "Saved."\n']);
    await type(conversation, 'save it');
    assert.ok(stage.log.includes('puts the settings away') && stage.log.indexOf('puts the settings away') < stage.log.indexOf('working'));
  });

  test('the model is loaded while the person still speaks, and not again during the work', async () => {
    let loaded = 0;
    const conversation = begin(['wait 5000\ndone "Waited."\n'], { brain: () => Object.assign(brain, { warm: async () => { loaded++; } }) });
    conversation.talk(true);
    assert.equal(loaded, 1);
    heard = 'wait a little';
    await clock.sleep(900);
    conversation.talk(false);
    const work = conversation.fromBar({ do: 'sound', wav: SOUND });
    await until('it works', showing('working'));
    conversation.talk(true);
    conversation.talk(false);
    assert.equal(loaded, 1);
    await conversation.leave();
    await work;
  });

  test('a second tap closes the text field again', async () => {
    const conversation = begin([]);
    tap(conversation);
    tap(conversation);
    assert.equal(stage.shows, 'nothing');
    await until('the keyboard is given back', () => !stage.hasKeyboard);
  });

  test('the icon brings the keyboard back to a field the person has left', async () => {
    const conversation = begin([]);
    conversation.askForKeyboard();
    await until('the bar has the keyboard', () => stage.hasKeyboard);
    stage.hasKeyboard = false; // a click into another program
    conversation.askForKeyboard();
    await until('the bar has it again', () => stage.hasKeyboard);
    assert.equal(stage.views.length, 1, 'what was typed stays');
  });

  test('held, the shortcut opens the microphone for as long as it is held', async () => {
    const conversation = begin(['done "It is Tuesday."\n']);
    await say(conversation, 'what day is it');
    assert.deepEqual(stage.log.slice(0, 6), ['record', 'listening with microphone', 'stop recording', 'listening', 'puts the settings away', 'working']);
    assert.match(brain.turns[0]!.text, /what day is it/);
  });

  test('the ears are only told a language that the person is known to speak', async () => {
    await say(begin(['done "It is Tuesday."\n']), 'welcher Tag ist heute');
    assert.equal(told, null, 'whoever speaks German gets OpenDive in English');
    await say(begin(['done "화요일이에요."\n'], { language: 'ko' }), '오늘 무슨 요일이야');
    assert.equal(told, 'ko');
  });

  test('the recording of a mere tap is thrown away', async () => {
    const conversation = begin([]);
    heard = 'something overheard';
    tap(conversation);
    assert.deepEqual(stage.log.slice(0, 3), ['record', 'listening with microphone', 'forget the recording']);
    await conversation.fromBar({ do: 'sound', wav: SOUND });
    assert.equal(stage.shows, 'typing');
    assert.equal(brain.turns.length, 0);
  });

  test('Escape closes the microphone although the shortcut is still held, and letting go opens nothing', async () => {
    const conversation = begin(['done "It is Tuesday."\n']);
    conversation.talk(true);
    await clock.sleep(900);
    await conversation.fromBar({ do: 'close' });
    assert.deepEqual(stage.log.slice(-2), ['forget the recording', 'nothing']);
    await clock.sleep(900);
    conversation.talk(false);
    assert.equal(stage.shows, 'nothing');
    await say(conversation, 'what day is it');
    assert.equal(stage.text, 'It is Tuesday.');
  });

  test('a desk that goes away closes the microphone too', async () => {
    const conversation = begin([]);
    conversation.talk(true);
    assert.equal(await conversation.leave(), false, 'no work was cut short');
    assert.ok(stage.log.includes('forget the recording'));
  });

  test('without ears the shortcut only opens the text field', () => {
    const conversation = begin([], { ears: () => null });
    conversation.talk(true);
    conversation.talk(false);
    assert.ok(!stage.log.includes('record'));
    assert.equal(stage.shows, 'typing');
  });

  test('a short command needs no model, and nobody claims that it worked when it did not', async () => {
    const conversation = begin([], { brain: () => null });
    await type(conversation, 'scroll down');
    assert.deepEqual(body.deeds.map((deed) => deed.do), ['scroll']);
    assert.ok(stage.view.show === 'message');
    const [step] = stage.view.steps;
    assert.equal(step?.level, 'nothing');
    assert.equal(stage.text, step.proof);
  });

  test('a key that shows nothing has done its work, and one that was kept back has not', async () => {
    const quiet = begin([], { brain: () => null });
    await type(quiet, 'copy');
    assert.deepEqual(body.deeds.map((deed) => deed.do), ['press']);
    assert.equal(stage.text, t.ending(ENDED).text);
    await quiet.fromBar({ do: 'close' });

    // Enter on a button that sends needs a yes, and the person says no.
    body.app = 'mail';
    body.things = [{ role: 'button', name: 'Send', x: 0.3, y: 0.3 }];
    body.focus = body.things[0]!;
    const refused = begin([], { brain: () => null });
    const work = type(refused, 'press enter');
    await until('the question', showing('approval'));
    await refused.fromBar({ do: 'no' });
    await work;
    assert.equal(body.deeds.length, 1);
    assert.equal(stage.text, t.bar.leftUndone);
  });

  test('what is said during a short command is done after it', async () => {
    const conversation = begin(['type "bread, milk"\n', 'done "Written."\n'], { apps: () => ['Notepad'] });
    body.windowsToOpen = { Notepad: 'Untitled - Notepad' };
    // Looking a program up takes time, and what was called off meanwhile is not started any more.
    const act = body.act.bind(body);
    let stops = 0;
    body.arm = async (on) => { body.armed = on; stops += on ? 0 : 1; };
    body.act = async (deed) => {
      const began = stops;
      if (deed.do === 'open') await clock.sleep(3000);
      if (stops !== began) throw new BodyError('paused', 'called off by the person');
      return act(deed);
    };
    const work = type(conversation, 'open notepad');
    await until('the program is being opened', () => stage.view.show === 'working' && stage.view.steps.length === 1);
    await say(conversation, 'write a shopping list');
    assert.deepEqual([stage.shows, stage.text], ['working', 'write a shopping list'], 'the bar shows that it was heard');
    await say(conversation, 'and print it');
    await work;
    assert.deepEqual(body.deeds.map((deed) => deed.do), ['open', 'type'], 'opened once, although it was interrupted twice');
    assert.match(brain.turns[0]!.text, /^REQUEST\nwrite a shopping list\nand print it\n\nSO FAR\n\(before this, the person asked "open notepad", and it ended with "done"\)/);
    assert.deepEqual(stage.views.filter(({ show }) => show === 'message').map((view) => 'text' in view && view.text), ['Written.'], 'nobody was asked whether to go on');
  });

  test('a short command that was cut short is done after "Go on", and is over when something else is said', async () => {
    const act = body.act.bind(body);
    const interrupted = async (): Promise<never> => { body.act = act; body.signal({ type: 'takeover', by: 'mouse' }); throw new BodyError('paused', 'called off by the person'); };
    for (const [answer, deeds, turns] of [['go on', ['scroll'], 0], ['open the calendar', [], 1], ['stop', [], 0]] as const) {
      stage = new FakeStage();
      body.act = interrupted;
      const conversation = begin(['done "Open."\n']);
      const work = type(conversation, 'scroll down');
      await until('the pause', () => stage.text === t.bar.tookOver);
      assert.deepEqual(stage.view.show === 'message' && stage.view.steps.map(({ proof }) => proof), [t.describeProof({ level: 'failed', detail: '', code: 'paused' })]);
      await say(conversation, answer);
      await work;
      assert.deepEqual([body.deeds.splice(0).map((deed) => deed.do), brain.turns.length], [deeds, turns], answer);
    }
  });

  test('a no to a short command ends it, and may say what to do instead', async () => {
    body.things = [{ role: 'edit', name: 'Terminal', x: 0.5, y: 0.5 }];
    Object.assign(body, { app: 'windowsterminal.exe', title: 'PowerShell' });
    for (const [answer, turns] of [['no', 0], ['no, open the calendar', 1]] as const) {
      const conversation = begin(['done "Open."\n']);
      const work = type(conversation, 'press enter');
      await until('the question', showing('approval'));
      await say(conversation, answer);
      await work;
      assert.deepEqual([body.deeds.length, brain.turns.length], [0, turns], answer);
    }
  });

  test('a step that did nothing is named at the end, whatever the model says', async () => {
    // Clicks come to nothing here.
    body.beforeDeed = () => { throw new BodyError('blocked', 'the program did not take it'); };
    await type(begin(['click #1 "Save"\n', 'done "The document is saved."\n']), 'save it');
    const end = stage.views.findLast((view) => view.show === 'message');
    assert.ok(end?.show === 'message' && end.text === 'The document is saved.');
    assert.match(end.detail, /^Last step: Windows did not let me\. 1 step · /);
    // An answer without any step has none that could have failed.
    await type(begin(['done "It is five o\'clock."\n']), 'what time is it?');
    assert.doesNotMatch(stage.views.findLast((view) => view.show === 'message')!.detail, /Last step/);
  });

  test('where nobody has work of their own, the way to the next example stays', async () => {
    const conversation = begin(['done "Saved."\n'], { examples: () => ['save it', 'open the calendar'] });
    await type(conversation, 'save it');
    await clock.sleep(10 * 60_000);
    const { view } = stage;
    assert.ok(view.show === 'message' && view.text === 'Saved.');
    assert.deepEqual(view.buttons.map(({ text }) => text), [t.bar.another]);
    await conversation.fromBar(view.buttons[0]!.sends);
    assert.ok(stage.view.show === 'typing' && stage.view.examples.length === 2);
  });

  test('whoever talks although nothing can hear them is told so, and can type', async () => {
    const conversation = begin(['done "Open."\n'], { ears: () => null });
    for (const isOpen of [false, true]) {
      if (isOpen) { tap(conversation); tap(conversation); }
      conversation.talk(true);
      await clock.sleep(900);
      conversation.talk(false);
      assert.ok(stage.view.show === 'typing' && stage.view.detail === t.bar.noEars, String(isOpen));
    }
    // Whoever only taps the keys wants to type anyway.
    tap(conversation);
    tap(conversation);
    assert.ok(stage.view.show === 'typing' && stage.view.detail === '');
  });

  test('without a model it says so and shows the way to the settings', async () => {
    const conversation = begin([], { brain: () => null });
    tap(conversation);
    await type(conversation, 'do something');
    const { view } = stage;
    assert.ok(view.show === 'message' && view.text === t.bar.noModel);
    await conversation.fromBar(view.buttons[0]!.sends);
    assert.equal(stage.log.at(-1), 'settings');
    assert.equal(stage.shows, 'nothing');
  });

  test('the next request knows the one before', async () => {
    const conversation = begin(['done "The mail is written."\n', 'done "Sent."\n']);
    await type(conversation, 'write to Kim');
    await type(conversation, 'now send it');
    assert.match(brain.turns[1]!.text, /before this, the person asked "write to Kim", and it ended with "The mail is written\."/);
  });

  test('and a short command in between does not hide it', async () => {
    const conversation = begin(['done "The mail to Anna is written."\n', 'done "ok"\n']);
    await type(conversation, 'write a mail to Anna');
    await type(conversation, 'scroll down');
    await type(conversation, 'now send it');
    assert.match(brain.turns[1]!.text, /the person asked "write a mail to Anna"/);
  });

  test('but no other model hears what one was told', async () => {
    const own = new FakeBrain(clock, ['done "The letter says: call back on Monday."\n', 'done "Open."\n']);
    const cloud = new FakeBrain(clock, ['done "Open."\n']);
    own.id = 'the one on this computer';
    let chosen = own;
    const conversation = begin([], { brain: () => chosen });
    await type(conversation, 'read me the letter from the clinic');
    chosen = cloud;
    await type(conversation, 'open the calculator');
    assert.match(cloud.turns[0]!.text, /^REQUEST\nopen the calculator\n/);
    assert.doesNotMatch(cloud.turns[0]!.text, /before this|clinic|Monday/);
    // Back at the first one, only that is known which it has not heard, and that stays where it was said.
    chosen = own;
    await type(conversation, 'open the calendar');
    assert.doesNotMatch(own.turns[1]!.text, /before this/);
  });

  test('after ten minutes it is forgotten', async () => {
    const conversation = begin(['done "The mail is written."\n', 'done "Sent."\n']);
    await type(conversation, 'write to Kim');
    await clock.sleep(11 * 60_000);
    await type(conversation, 'now send it');
    assert.doesNotMatch(brain.turns[1]!.text, /before this/);
  });
});

describe('when hearing goes wrong', () => {
  test('silence, a refused microphone and a deaf service each get a sentence', async () => {
    const conversation = begin([]);
    await say(conversation, '');
    assert.equal(stage.text, t.bar.heardNothing);

    conversation.talk(true);
    await conversation.fromBar({ do: 'sound', wav: null, problem: 'NotAllowedError' });
    assert.equal(stage.text, t.bar.noMicrophone('NotAllowedError'));
    await clock.sleep(900);
    conversation.talk(false);
    assert.equal(stage.text, t.bar.noMicrophone('NotAllowedError'), 'letting go does not cover it');

    const error = new ServiceError('key', 'wrong key');
    await say(conversation, error);
    assert.equal(stage.views.some((view) => 'text' in view && view.text === t.bar.notUnderstood(error)), true);
  });

  test('a microphone that opens or fails too late leaves nobody waiting', async () => {
    const conversation = begin([]);
    for (const [answer, words] of [
      [{ do: 'sound', wav: null }, t.bar.heardNothing],
      [{ do: 'sound', wav: null, problem: 'NotReadableError' }, t.bar.noMicrophone('NotReadableError')],
    ] as const) {
      conversation.talk(true);
      await clock.sleep(900);
      conversation.talk(false);
      assert.equal(stage.shows, 'listening');
      await conversation.fromBar(answer);
      assert.equal(stage.text, words);
    }
    tap(conversation);
    for (const late of [{}, { problem: 'NotAllowedError' }]) await conversation.fromBar({ do: 'sound', wav: null, ...late });
    assert.equal(stage.shows, 'typing', 'after a tap there is nothing to say about it');
    assert.equal(stage.view.show === 'typing' && stage.view.detail, t.bar.talkHint('Ctrl+Alt+Space'));
  });

  test('Esc twice calls off what is still being written down, whether anything is being done or not', async () => {
    for (const isWorking of [false, true]) {
      const conversation = begin([async function* (_turn, signal) { await clock.sleep(600_000, signal); return { inputTokens: 1, outputTokens: 1 }; }, 'done "ok"\n']);
      const work = isWorking ? type(conversation, 'go') : Promise.resolve();
      if (isWorking) await until('the model is asked', () => brain.turns.length === 1);
      let finish = (_words: string): void => {};
      slow = new Promise((resolve) => { finish = resolve; });
      const spoken = say(conversation, '');
      await until('it is written down', () => stage.text === t.bar.understanding);
      body.signal({ type: 'stop' });
      await work;
      finish('throw away all drafts');
      await spoken;
      assert.equal(brain.turns.length, isWorking ? 1 : 0);
      assert.notEqual(stage.text, t.bar.understanding);
    }
  });

  test('whoever would rather type does not wait for what they have said', async () => {
    let finish = (_words: string): void => {};
    slow = new Promise((resolve) => { finish = resolve; });
    const conversation = begin(['done "ok"\n']);
    const spoken = say(conversation, '');
    await until('it is written down', () => stage.text === t.bar.understanding);
    conversation.askForKeyboard();
    const views = stage.views.length;
    finish('open the calendar');
    await spoken;
    assert.deepEqual([stage.shows, stage.views.length, brain.turns.length], ['typing', views, 0], 'half a sentence may stand in the field by now');
  });

  test('pressing again forgets the recording that is still being understood', async () => {
    let finish: (words: string) => void = () => {};
    const slow: Ears = { label: 'slow', hear: (_wav, _language, signal) => new Promise((resolve, reject) => { finish = resolve; signal.addEventListener('abort', () => reject(signal.reason)); }) };
    const conversation = begin([], { ears: () => slow });
    conversation.talk(true);
    await clock.sleep(900);
    conversation.talk(false);
    const first = conversation.fromBar({ do: 'sound', wav: SOUND });
    conversation.talk(true);
    finish('too late');
    await first;
    assert.equal(brain.turns.length, 0);
    assert.equal(stage.log.at(-1), 'listening with microphone');
  });
});

describe('while it works', () => {
  /** Keeps thinking until it is told to stop. */
  const forever: Answer = async function* (_turn: unknown, signal: AbortSignal) {
    yield 'click #2 "Bold"\n';
    await clock.sleep(60_000, signal);
    return { inputTokens: 1, outputTokens: 1 };
  } as unknown as Answer;

  test('a hand on the mouse stops it, and it goes on only when told', async () => {
    const conversation = begin([forever, 'done "Finished."\n']);
    const work = type(conversation, 'go');
    await until('the first press', () => body.deeds.length === 1);
    body.signal({ type: 'takeover', by: 'mouse' });
    assert.equal(stage.text, t.bar.tookOver);
    await clock.sleep(30_000);
    assert.equal(brain.turns.length, 1, 'nothing happens by itself');
    await conversation.fromBar({ do: 'go-on' });
    await work;
    assert.match(brain.turns[1]!.text, /the person used the computer themselves/);
  });

  test('no is an answer to "Should I go on?", by word and by voice', async () => {
    for (const answer of [
      (conversation: Conversation) => say(conversation, 'No, thank you.'),
      (conversation: Conversation) => type(conversation, 'no'),
      async (conversation: Conversation) => { tap(conversation); await type(conversation, 'no'); },
    ]) {
      const deeds = body.deeds.length;
      const conversation = begin([forever, 'done "Finished."\n']);
      const work = type(conversation, 'go');
      await until('the first press', () => body.deeds.length === deeds + 1);
      body.signal({ type: 'takeover', by: 'mouse' });
      await answer(conversation);
      await work;
      assert.deepEqual([brain.turns.length, stage.text], [1, 'Stopped.']);
    }
  });

  test('a no to work that is going on holds it, and the second one ends it', async () => {
    const conversation = begin([forever, 'done "Finished."\n']);
    const work = type(conversation, 'go');
    await until('the first press', () => body.deeds.length === 1);
    await say(conversation, 'No!');
    assert.equal(stage.text, t.bar.paused);
    await clock.sleep(30_000);
    assert.equal(brain.turns.length, 1);
    await say(conversation, 'no');
    await work;
    assert.equal(brain.turns.length, 1);
  });

  test('a yes to "Should I go on?" goes on, and is no news for the model', async () => {
    const conversation = begin([forever, 'done "Finished."\n']);
    const work = type(conversation, 'go');
    await until('the first press', () => body.deeds.length === 1);
    body.signal({ type: 'takeover', by: 'mouse' });
    await say(conversation, 'Yes, please.');
    await work;
    assert.equal(brain.turns.length, 2);
    assert.doesNotMatch(brain.turns[1]!.text, /Yes, please/);
  });

  test('words change what it does', async () => {
    const conversation = begin([forever, 'done "In red."\n']);
    const work = type(conversation, 'make it bold');
    await until('the first press', () => body.deeds.length === 1);
    tap(conversation);
    assert.equal(stage.shows, 'typing');
    await type(conversation, 'and red, please');
    await work;
    assert.match(brain.turns[1]!.text, /person: "and red, please"/);
  });

  test('closing the text field leaves it resting, not blaming the person', async () => {
    const conversation = begin([forever, 'done "ok"\n']);
    const work = type(conversation, 'go');
    await until('the first press', () => body.deeds.length === 1);
    tap(conversation);
    await conversation.fromBar({ do: 'close' });
    assert.equal(stage.text, t.bar.paused);
    stage.log.length = 0;
    await conversation.fromBar({ do: 'go-on' });
    await work;
    assert.equal(stage.log[0], 'puts the settings away', 'they may have been opened meanwhile, and would lie over everything');
  });

  test('a wait leaves it resting too, and asks no model what that means', async () => {
    const conversation = begin([forever, 'done "ok"\n']);
    const work = type(conversation, 'go');
    await until('the first press', () => body.deeds.length === 1);
    await say(conversation, 'Wait a moment.');
    assert.equal(stage.text, t.bar.paused);
    await clock.sleep(30_000);
    assert.equal(brain.turns.length, 1);
    await say(conversation, 'go on');
    await work;
    assert.doesNotMatch(brain.turns[1]!.text, /Wait a moment/);
    await say(conversation, 'wait');
    assert.deepEqual([stage.shows, brain.turns.length], ['nothing', 2], 'there is nothing left that could wait');
  });

  test('stop is stop, by word, by button and by closing the bar', async () => {
    for (const stop of [
      (conversation: Conversation) => type(conversation, 'stop'),
      (conversation: Conversation) => conversation.fromBar({ do: 'stop' }),
      (conversation: Conversation) => conversation.fromBar({ do: 'close' }),
    ]) {
      const deeds = body.deeds.length;
      const conversation = begin([forever]);
      const work = type(conversation, 'go');
      await until('the first press', () => body.deeds.length === deeds + 1);
      await stop(conversation);
      await work;
      assert.equal(brain.turns.length, 1);
    }
  });
});

describe('asking for a yes', () => {
  const asking = (): Conversation => begin(['click #1 "Save" !\n', 'done "Saved."\n']);

  test('the step waits for the button, and the ring shows where it will press', async () => {
    const conversation = asking();
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    assert.equal(body.deeds.length, 0);
    assert.equal(stage.hasKeyboard, false, 'a key pressed by chance must not answer');
    assert.equal(stage.drawn.at(-1)?.do, 'aim');
    const { view } = stage;
    assert.ok(view.show === 'approval' && view.piece !== null);
    await conversation.fromBar(view.buttons.find(({ strong }) => strong)!.sends);
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('the second click of somebody who clicks twice finds the bar still there', async () => {
    const conversation = asking();
    const work = type(conversation, 'save it');
    await until('the question', showing('approval'));
    const [at, deeds] = [clock.now(), new Array<number>()];
    const act = body.act.bind(body);
    body.act = (deed) => { deeds.push(clock.now() - at); return act(deed); };
    await conversation.fromBar({ do: 'yes' });
    await work;
    assert.ok(deeds.length === 1 && deeds[0]! >= TWICE_MS, String(deeds));
  });

  test('an answer that was not heard is told where the question stands, and only there', async () => {
    const conversation = asking();
    const work = type(conversation, 'save it');
    const note = (): string => (stage.view.show === 'approval' ? stage.view.note : `no question, but ${stage.shows}`);
    await until('the question', showing('approval'));
    assert.equal(note(), '');
    let finish = (_words: string): void => {};
    slow = new Promise((resolve) => { finish = resolve; });
    const spoken = say(conversation, '');
    await until('it is written down', () => note() === t.bar.understanding);
    finish('');
    await spoken;
    assert.equal(note(), t.bar.heardNothing);
    void conversation.fromBar({ do: 'yes' });
    await until('the deed', () => body.deeds.length === 1);
    body.signal({ type: 'takeover', by: 'mouse' });
    assert.equal(stage.text, t.bar.tookOver);
    await conversation.fromBar({ do: 'stop' });
    await work;
  });

  test('no means no', async () => {
    const conversation = begin(['click #1 "Save" !\n', 'stuck "You said no."\n']);
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    await conversation.fromBar({ do: 'no' });
    await work;
    assert.equal(body.deeds.length, 0);
    assert.match(brain.turns[1]!.text, /person: no, not that/);
  });

  test('a spoken yes counts', async () => {
    const conversation = asking();
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    await say(conversation, 'Yes.');
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('a yes may name the act, and a wait leaves the question open', async () => {
    const conversation = begin(['click #1 "Send"\n', 'done "Sent."\n']);
    const work = type(conversation, 'send it');
    await until('the question', showing('approval'));
    await say(conversation, 'hold on');
    assert.equal(stage.shows, 'approval');
    await clock.sleep(30_000);
    assert.equal(body.deeds.length, 0);
    await say(conversation, 'yes, send it');
    await work;
    assert.equal(body.deeds.length, 1);
    assert.doesNotMatch(brain.turns[1]!.text, /person: "yes, send it"/);
  });

  test('anything else is a no and is passed on', async () => {
    const conversation = begin(['click #1 "Save" !\n', 'done "Bold it is."\n']);
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    await say(conversation, 'press Bold first');
    await work;
    assert.equal(body.deeds.length, 0);
    assert.match(brain.turns[1]!.text, /person: "press Bold first"/);
  });

  test('a tap gives the bar the keyboard, so that one can answer without a mouse', async () => {
    const conversation = asking();
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    tap(conversation);
    await until('the bar has the keyboard', () => stage.hasKeyboard);
    assert.equal(stage.shows, 'approval');
    await conversation.fromBar({ do: 'yes' });
    await work;
    assert.equal(stage.hasKeyboard, false);
    assert.equal(body.deeds.length, 1);
  });

  test('what was paid for already is not asked about as if it were the first time', async () => {
    body.things.push({ role: 'button', name: 'Buy now', x: 0.5, y: 0.7 });
    const conversation = begin(['click #3 "Buy now"\n', 'click #3 "Buy now"\n', 'stuck "You said no"\n']);
    const work = type(conversation, 'buy it');
    const question = (): string => (stage.view.show === 'approval' ? stage.view.text : '');
    await until('the first question', showing('approval'));
    assert.equal(question(), 'This can cost money. May I go on?');
    await conversation.fromBar({ do: 'yes' });
    await until('the second question', () => question() !== '' && body.deeds.length === 1);
    assert.equal(question(), 'This would be the second time. This can cost money. May I go on?');
    await conversation.fromBar({ do: 'no' });
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('words that come too late for one question do not answer the next', async () => {
    const conversation = begin(['click #1 "Save" !\nclick #2 "Bold" !\n', 'done "ok"\n']);
    const work = type(conversation, 'go');
    await until('the first question', showing('approval'));
    // They say yes, and while it is still being written down they also press the button.
    let written = (_words: string): void => {};
    slow = new Promise((resolve) => { written = resolve; });
    const spoken = say(conversation, 'yes');
    await clock.sleep(1000);
    await conversation.fromBar({ do: 'yes' });
    await until('the second question', () => stage.view.show === 'approval' && body.deeds.length === 1);
    written('yes');
    await spoken;
    await clock.sleep(1000);
    assert.equal(body.deeds.length, 1);
    assert.equal(stage.shows, 'approval');
    await conversation.fromBar({ do: 'no' });
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('nor do words that are still being spoken when the button is clicked', async () => {
    body.things.push({ role: 'button', name: 'Delete', x: 0.5, y: 0.7 });
    const conversation = begin(['click #1 "Save" !\nclick #3 "Delete" !\n', 'done "Saved."\n']);
    const work = type(conversation, 'save it');
    await until('the first question', showing('approval'));
    conversation.talk(true);
    await clock.sleep(900);
    await conversation.fromBar({ do: 'yes' });
    assert.ok(stage.log.includes('forget the recording'));
    await until('the second question', () => stage.shows === 'approval' && 'about' in stage.view && stage.view.about === 'Delete');
    heard = 'yes';
    conversation.talk(false);
    await conversation.fromBar({ do: 'sound', wav: SOUND });
    assert.equal(stage.shows, 'approval');
    await conversation.fromBar({ do: 'no' });
    await work;
    assert.equal(body.deeds.length, 1);
  });

  test('stopping takes the question back', async () => {
    const conversation = asking();
    const work = type(conversation, 'go');
    await until('the question', showing('approval'));
    body.signal({ type: 'stop' });
    await work;
    assert.equal(body.deeds.length, 0);
    assert.notEqual(stage.view.show, 'approval');
  });
});

describe('a question of the brain', () => {
  test('is answered by typing', async () => {
    const conversation = begin(['ask "Which folder?"\n', 'done "Put into Work."\n'], { speakQuestions: () => true });
    const work = type(conversation, 'file it');
    await until('the question', showing('question'));
    assert.ok(stage.log.includes('says Which folder?'));
    await until('the bar has the keyboard', () => stage.hasKeyboard);
    await type(conversation, 'Work');
    await work;
    assert.match(brain.turns[1]!.text, /ask "Which folder\?"\nperson: "Work"/);
  });

  test('a password is never typed into the bar', async () => {
    const conversation = begin(['ask "Please type your password."\n', 'done "You are in."\n']);
    const work = type(conversation, 'log in');
    await until('the question', showing('message'));
    const { view } = stage;
    assert.ok(view.show === 'message');
    assert.deepEqual([view.text, view.detail], ['Please type your password.', t.bar.typeThere]);
    await clock.sleep(1000);
    assert.equal(stage.hasKeyboard, false);
    await conversation.fromBar(view.buttons.find(({ strong }) => strong)!.sends);
    await work;
    assert.match(brain.turns[1]!.text, /ask "Please type your password\."\nperson: "go on"/);
  });

  test('nor does one that is said aloud reach the model', async () => {
    body.things = [{ role: 'edit', name: 'Password', secret: true, x: 0.5, y: 0.2 }];
    for (const [words, passes] of [['done', true], ['다 했어요', true], ['go on', true], ['no', true]] as const) {
      const conversation = begin(['ask "Please type your password, then tell me to go on"\n', 'done "You are in."\n']);
      const work = type(conversation, 'sign me in');
      await until('the question', () => stage.shows === 'message' && stage.text.startsWith('Please type'));
      await say(conversation, 'hunter 2');
      await type(conversation, 'hunter2');
      assert.match(stage.text, /^Please type/, 'the question still stands');
      await say(conversation, words);
      await work;
      assert.equal(passes, brain.turns.length === 2);
      assert.ok(brain.turns.every(({ text }) => !text.includes('hunter')));
    }
  });

  test('closing it is an answer too', async () => {
    const conversation = begin(['ask "Which folder?"\n', 'stuck "Then I leave it."\n']);
    const work = type(conversation, 'file it');
    await until('the question', showing('question'));
    await conversation.fromBar({ do: 'close' });
    await work;
    assert.match(brain.turns[1]!.text, /did not want to answer/);
  });
});

describe('afterwards', () => {
  test('a good end closes by itself, a bad one stays until it was seen', async () => {
    const good = begin(['done "Saved."\n']);
    await type(good, 'go');
    await clock.sleep(20_000);
    assert.equal(stage.shows, 'nothing');

    const bad = begin([new ServiceError('key', 'wrong key')]);
    await type(bad, 'go');
    await clock.sleep(600_000);
    assert.equal(stage.shows, 'message');
    await bad.fromBar({ do: 'close' });
    assert.equal(stage.shows, 'nothing');
  });

  test('a long answer stays for as long as it takes to read it', async () => {
    const conversation = begin([`done "${'The driver comes on Friday. '.repeat(20)}"\n`]);
    await type(conversation, 'go');
    await clock.sleep(40_000);
    assert.equal(stage.shows, 'message');
    await clock.sleep(20_000);
    assert.equal(stage.shows, 'nothing');
  });

  test('news that nobody may miss stays too', async () => {
    const conversation = begin([]);
    conversation.tell('By the way.');
    await clock.sleep(20_000);
    assert.equal(stage.shows, 'nothing');
    conversation.tell('The hands have ended.', { isLasting: true });
    await clock.sleep(600_000);
    assert.equal(stage.text, 'The hands have ended.');
  });

  test('whoever asks for the next thing has seen it', async () => {
    const conversation = begin(['done "Saved."\n']);
    await type(conversation, 'go');
    tap(conversation);
    await conversation.fromBar({ do: 'close' });
    assert.equal(stage.shows, 'nothing', 'it does not come back to stay for good');
  });

  test('it waits while the mouse rests on it', async () => {
    const conversation = begin(['done "Saved."\n']);
    await type(conversation, 'go');
    await conversation.fromBar({ do: 'hover', on: true });
    await clock.sleep(60_000);
    assert.equal(stage.shows, 'message');
    await conversation.fromBar({ do: 'hover', on: false });
    await clock.sleep(5000);
    assert.equal(stage.shows, 'nothing');
  });

  test('nothing is drawn twice, because that would throw typed text away', async () => {
    const conversation = begin(['say "On it."\nclick #1 "Save"\ndone "ok"\n', 'done "ok"\n']);
    await type(conversation, 'go');
    for (let i = 1; i < stage.views.length; i++) assert.notDeepEqual(stage.views[i], stage.views[i - 1]);
  });
});
