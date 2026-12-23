/** The hands on a Windows that is only make-believe. The real one is tried in test/windows, on machines nobody uses. */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { RawElement } from '../src/body/windows/elements.ts';
import type { ReaderQuestion } from '../src/body/windows/reader.ts';
import { BodyError, type BodyErrorCode, type Deed } from '../src/core/types.ts';
import { win } from './support/windows.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return found.url.endsWith('/src/body/windows/native.ts') ? { ...found, url: new URL('./support/windows.ts', import.meta.url).href } : found;
  },
});
const native = await import('../src/body/windows/native.ts') as object;
if (!('win' in native) || native.win !== win) throw new Error('these tests must not reach the real Windows');
/** Has the make-believe one all the names of the real one? The type check says which are missing. */
type Missing = Exclude<keyof typeof import('../src/body/windows/native.ts'), keyof typeof import('./support/windows.ts')>;
const missing: [Missing] extends [never] ? null : Missing = null;
void missing;

const { Hands } = await import('../src/body/windows/hands.ts');
const { SHARED } = await import('../src/body/windows/shared.ts');

const CTRL = 0x11;
let hands: InstanceType<typeof Hands>;
/** What the guard and the hands tell each other. The guard needs a real keyboard, so here it only seems to be on duty. */
let shared: Int32Array;
let editor: number;

beforeEach(() => {
  win.reset();
  hands = new Hands({ ourselves: [], onSignal: () => {} });
  hands.display = { left: 0, top: 0, width: 1920, height: 1080 };
  hands.pace = 'fast';
  ({ shared } = hands as unknown as { shared: Int32Array });
  Object.assign(hands, { guardIsAwake });
  Atomics.store(shared, SHARED.armed, 1);
  editor = win.open({ app: 'editor.exe', box: [0, 0, 1920, 1080], title: 'Plan' });
});

/** The guard says every so often that it is still there. On a busy computer a test would be too late for that. */
const guardIsAwake = (): boolean => true;
const takeOver = (): void => { Atomics.store(shared, SHARED.taken, 1); };
/** Runs something after so many parcels of input. */
function after(parcels: number, happens: () => void): void {
  let count = 0;
  win.onInput = () => { if (++count === parcels) happens(); };
}
const refusal = (code: BodyErrorCode) => (error: unknown): boolean => error instanceof BodyError && error.code === code;
const click = (x: number, y: number, more: Partial<Extract<Deed, { do: 'click' }>> = {}): Deed => ({ do: 'click', at: { x, y }, button: 'left', count: 1, mods: [], ...more });

/** What a program says about its parts, and how long it thinks about each question. */
let parts: Map<number, Array<Partial<RawElement> & { name: string }>>;
let thinks: number;
/** And how much longer when it is to tell all that is in its window. */
let listing: number;
/** How often somebody has asked. */
let questions: number;
/** Plays the reader thread, which needs the real Windows. */
function giveReader(): void {
  parts = new Map();
  thinks = 1;
  listing = 0;
  questions = 0;
  const inside = hands as unknown as { reader: { postMessage(question: ReaderQuestion): void }; readerCalls: Map<number, { resolve(value: unknown): void }> };
  const whole = (window: number): RawElement[] => (parts.get(window) ?? []).map((part) => ({
    type: 50000, value: '', left: 0, top: 0, right: 100, bottom: 40, enabled: true, focused: false, focusable: true, secret: false, offscreen: false,
    pid: 1000 + window, className: '', toggled: null, selected: null, unfolded: null, position: null, scrolled: null, ...part,
  }));
  inside.reader = {
    postMessage({ id, call }) {
      questions++;
      const value = call.call === 'elements' ? { list: whole(call.window), complete: true }
        : call.call === 'focused' ? whole(win.front).find(({ focused }) => focused) ?? null
          : whole(win.at(call.x, call.y)).find(({ left, top, right, bottom }) => call.x >= left && call.x < right && call.y >= top && call.y < bottom) ?? null;
      setTimeout(() => inside.readerCalls.get(id)?.resolve(value), thinks + (call.call === 'elements' ? listing : 0));
    },
  };
}

describe('what a program says about itself', () => {
  beforeEach(giveReader);

  test('nothing, and no answer in time, are two things', async () => {
    const { focus, late } = await hands.front();
    assert.deepEqual([focus, late, await hands.under({ x: 0.5, y: 0.5 })], [null, undefined, null]);
    thinks = 200;
    assert.deepEqual([(await hands.front(20)).late, await hands.under({ x: 0.5, y: 0.5 }, 20)], [true, undefined]);
    parts.set(editor, [{ name: 'Password', secret: true, focused: true }]);
    assert.equal((await hands.front(2000)).focus?.name, 'Password');
  });

  test('a list that does not come in time is not an empty window', async () => {
    const told = async (budgetMs: number): Promise<unknown[]> => {
      const { focus, late, complete, elements } = await hands.read(budgetMs);
      return [focus?.name, late, complete, elements.length];
    };
    assert.deepEqual(await told(1000), [undefined, undefined, true, 0]);
    parts.set(editor, [{ name: 'File name:', focused: true }]);
    assert.deepEqual(await told(1000), ['File name:', undefined, true, 1]);
    // Some know what has the focus while they are still building the rest.
    listing = 5000;
    assert.deepEqual(await told(500), ['File name:', true, false, 0]);
  });

  test('is asked of the window that will be pressed, not of the one in front', async () => {
    const notes = win.open({ app: 'notes.exe', box: [0, 0, 900, 1080], title: 'Notes' });
    win.front = editor;
    parts.set(editor, [{ name: 'Print' }]).set(notes, [{ name: 'Delete all' }]);
    assert.deepEqual(hands.behind({ x: 0.1, y: 0.5 }), { app: 'notes.exe', title: 'Notes', window: notes, elevated: false });
    const { app, elements } = await hands.read(500, true, { x: 0.1, y: 0.5 });
    assert.deepEqual([app, elements.map(({ name }) => name)], ['notes.exe', ['Delete all']]);
    // The window in front, and its menus and dialogs, need no second question.
    assert.equal(hands.behind({ x: 0.9, y: 0.5 }), null);
    win.open({ app: 'editor.exe', box: [0, 0, 900, 1080], owner: editor });
    win.front = editor;
    assert.equal(hands.behind({ x: 0.1, y: 0.5 }), null);
  });

  test('an open menu is told once, although it is a window of its own and hangs from the menu bar as well', async () => {
    const save = { type: 50011, name: 'Save', top: 40, bottom: 80 };
    const exit = { ...save, name: 'Exit', top: 80, bottom: 120 };
    const menu = win.open({ app: 'editor.exe', box: [0, 40, 100, 120], owner: editor });
    win.front = editor;
    parts.set(menu, [save, exit]).set(editor, [{ ...save, name: 'File', top: 0, bottom: 40 }, save, exit, { ...save, top: 200, bottom: 240 }]);
    const { elements } = await hands.read(500);
    assert.deepEqual(elements.map(({ name }) => name), ['Save', 'Exit', 'File', 'Save'], 'one of the same name at another place is another one');
  });

  test('the program in front is asked before anybody needs to know, unless it is hidden', async () => {
    const own = win.open({ app: 'opendive.exe', box: [0, 0, 500, 60] });
    Object.assign(hands, { options: { ourselves: [1000 + own], onSignal: () => {} } });
    await hands.meet();
    assert.equal(questions, 1, 'the one behind our own window');
    hands.hidden = new Set(['editor.exe']);
    await hands.meet();
    assert.equal(questions, 1);
  });

  test('a hidden app says nothing at all', async () => {
    const bank = win.open({ app: 'bank.exe', box: [0, 0, 900, 1080], title: 'Your 1200 dollars' });
    parts.set(bank, [{ name: 'Transfer', focused: true }]);
    hands.hidden = new Set(['bank.exe']);
    const { title, focus } = await hands.front();
    assert.deepEqual([title, focus, await hands.under({ x: 0.01, y: 0.01 })], ['', null, null]);
    win.front = editor;
    assert.equal(hands.behind({ x: 0.1, y: 0.5 })!.title, '');
    assert.deepEqual((await hands.read(500, true, { x: 0.1, y: 0.5 })).elements, []);
  });
});

describe('typing', () => {
  test('letters of any language and line breaks go to the window in front', async () => {
    await hands.act({ do: 'type', text: 'Hello,\n안녕 👋\n' });
    assert.equal(win.typed.get(editor), 'Hello,⏎안녕 👋⏎');
  });

  test('a window that jumps in front gets nothing of what was meant for another', async () => {
    let other = 0;
    after(3, () => { other = win.open({ app: 'installer.exe', box: [600, 300, 1300, 700] }); });
    await assert.rejects(hands.act({ do: 'type', text: 'The meeting is moved to Friday.\nPlease tell the others.\n' }), refusal('blocked'));
    assert.equal(win.typed.get(editor), 'The meeting is moved to ');
    assert.equal(win.typed.get(other), undefined);
  });

  test('what follows a line break waits to see whether that has closed the window', async () => {
    win.onInput = () => { if (win.typed.get(editor)?.endsWith('⏎')) win.front = 0; };
    await assert.rejects(hands.act({ do: 'type', text: 'ok\nand more' }), refusal('blocked'));
    assert.equal(win.typed.get(editor), 'ok⏎');
  });

  test('of a text that was meant for another window than the one in front, not even the first letter is sent', async () => {
    const chat = win.open({ app: 'chat.exe', box: [600, 300, 1300, 700], title: 'Kim' });
    for (const deed of [{ do: 'type', text: 'my secret plan\n' }, { do: 'press', keys: ['enter'] }] satisfies Deed[]) {
      await assert.rejects(hands.act({ ...deed, window: editor }), refusal('blocked'));
      await hands.act({ ...deed, window: chat });
    }
    assert.deepEqual([win.typed.get(editor), win.typed.get(chat)], [undefined, 'my secret plan⏎⏎']);
  });

  test('the first letter in the Start menu opens the search, which gets the rest', async () => {
    const menu = win.open({ app: 'startmenuexperiencehost.exe', box: [0, 0, 600, 900] });
    const search = win.open({ app: 'searchhost.exe', box: [0, 0, 600, 900] });
    await hands.act({ do: 'type', text: 'notepad', window: menu });
    assert.equal(win.typed.get(search), 'notepad');
  });

  test('a text ends where a Tab or an Enter leads to a password field or to a button', async () => {
    giveReader();
    const part = (name: string, more: Partial<RawElement> = {}): Partial<RawElement> & { name: string } => ({ name, type: 50004, ...more });
    const form = [part('Name'), part('Password', { secret: true }), part('Send', { type: 50000 }), part('City')];
    parts.set(editor, form);
    let at = 0;
    win.onInput = () => { if (win.log.at(-1) === 'tab up' || win.typed.get(editor)?.endsWith('⏎')) { win.log.length = 0; at++; } form.forEach((one, i) => { one.focused = i === at; }); };
    for (const [from, text, arrives, code] of [
      [0, 'anna\thunter2\n', 'anna', 'secret'], [0, 'anna\nhunter2\n', 'anna⏎', 'secret'], [1, 'x\t\n', 'x', 'blocked'], [2, 'Seoul\n', 'Seoul⏎', null], [2, '\tSeoul', 'Seoul', null],
    ] as const) {
      at = from;
      win.typed.clear();
      const typing = hands.act({ do: 'type', text });
      if (code) await assert.rejects(typing, refusal(code), text);
      else await typing;
      assert.equal(win.typed.get(editor), arrives, text);
    }
  });

  test('while one window gives way to the next, there is something in front as soon as it is there', async () => {
    giveReader();
    win.front = 0;
    setTimeout(() => { win.front = editor; }, 60);
    assert.equal((await hands.front()).title, 'Plan');
    win.front = 0;
    assert.deepEqual([(await hands.front()).app, (await hands.front()).focus], ['', null], 'and nobody waits for ever');
  });

  test('a focus that is on its way is nowhere', async () => {
    giveReader();
    parts.set(editor, [{ name: 'Desktop 1', type: 50033, className: '#32769', focused: true }]);
    assert.equal((await hands.front()).focus, null);
    parts.set(editor, [{ name: 'Text', type: 50004, focused: true }]);
    assert.equal((await hands.front()).focus?.name, 'Text');
  });

  test('a program that is slow to say where the focus is, is asked once and gets the whole text', async () => {
    giveReader();
    thinks = 400;
    await hands.act({ do: 'type', text: 'one\ntwo\nthree\nfour\n' });
    assert.deepEqual([win.typed.get(editor), questions], ['one⏎two⏎three⏎four⏎', 1]);
  });

  test('while the person holds Ctrl nothing is typed, or a line break would send the mail', async () => {
    after(1, () => { win.held.add(CTRL); setTimeout(() => win.held.delete(CTRL), 80); });
    await hands.act({ do: 'type', text: 'Dear Kim,\nthank you.\n' });
    assert.equal(win.typed.get(editor), 'Dear Kim,⏎thank you.⏎');
  });

  test('it ends the moment the person takes over', async () => {
    after(2, takeOver);
    await assert.rejects(hands.act({ do: 'type', text: 'a long story about many things' }), refusal('paused'));
    assert.equal(win.typed.get(editor)!.length, 16);
  });
});

describe('pressing', () => {
  test('a click with Ctrl holds the key for as long as the button is down', async () => {
    await hands.act(click(0.5, 0.5, { mods: ['ctrl'] }));
    assert.deepEqual(win.log, ['ctrl down', 'left down on editor.exe at 960,540', 'left up on editor.exe at 960,540', 'ctrl up']);
  });

  test('where the person has swapped the buttons of the mouse, ours are swapped too', async () => {
    win.swapped = true;
    await hands.act(click(0.5, 0.5));
    assert.deepEqual(win.log.map((line) => line.split(' on')[0]), ['right down', 'right up']);
  });

  test('a window that comes to that place while the pointer is on its way is not pressed', async () => {
    hands.pace = 'calm';
    after(3, () => win.open({ app: 'installer.exe', box: [600, 300, 1300, 700] }));
    await assert.rejects(hands.act(click(0.5, 0.5)), refusal('blocked'));
    assert.deepEqual(win.log, []);
  });

  test('a window that is there by now, and was not when the click was judged, is not pressed', async () => {
    const call = win.open({ app: 'teams.exe', box: [960, 0, 1920, 1080] });
    win.front = editor;
    const drag = { do: 'drag', from: { x: 0.25, y: 0.5 }, to: { x: 0.75, y: 0.5 } } as const;
    await assert.rejects(hands.act(click(0.75, 0.5, { window: editor })), refusal('blocked'));
    await assert.rejects(hands.act({ ...drag, window: editor, goal: editor }), refusal('blocked'));
    await assert.rejects(hands.act({ ...drag, from: drag.to, to: drag.from, window: editor, goal: editor }), refusal('blocked'));
    assert.deepEqual(win.log, []);
    // A menu of the window in front is no other window.
    win.open({ app: 'editor.exe', box: [0, 0, 400, 400], owner: editor });
    win.front = editor;
    await hands.act(click(0.1, 0.1, { window: editor }));
    await hands.act(click(0.75, 0.5, { window: call }));
    await hands.act({ ...drag, window: editor, goal: call });
    assert.equal(win.log.length, 6);
  });

  test('the small picture of a hidden app in a view of all windows opens nothing', async () => {
    win.open({ app: 'bank.exe', box: [0, 0, 400, 400] });
    win.open({ app: 'explorer.exe', box: [0, 0, 1920, 1080], className: 'XamlExplorerHostIslandWindow' });
    hands.hidden = new Set(['bank.exe']);
    await assert.rejects(hands.act(click(0.5, 0.5)), refusal('covered'));
    assert.deepEqual(win.log, []);
  });

  test('hidden apps, our own windows and those of the administrator are left alone', async () => {
    const bank = win.open({ app: 'bank.exe', box: [0, 0, 400, 400] });
    const ours = win.open({ app: 'opendive.exe', box: [400, 0, 800, 400] });
    win.open({ app: 'regedit.exe', box: [800, 0, 1200, 400], elevated: true });
    const careful = new Hands({ ourselves: [1000 + ours], onSignal: () => {} });
    Object.assign(careful, { shared, guardIsAwake, display: hands.display, pace: 'fast', hidden: new Set(['bank.exe']) });
    await assert.rejects(careful.act(click(0.1, 0.1)), refusal('covered'));
    await assert.rejects(careful.act(click(0.3, 0.1)), refusal('ourselves'));
    await assert.rejects(careful.act(click(0.5, 0.1)), refusal('elevated'));
    win.front = bank;
    await assert.rejects(careful.act({ do: 'type', text: '1' }), refusal('covered'));
    await assert.rejects(careful.act({ do: 'drag', from: { x: 0.9, y: 0.9 }, to: { x: 0.1, y: 0.1 } }), refusal('covered'));
    assert.deepEqual([win.log, win.typed.size], [[], 0]);
  });
});

describe('letting go', () => {
  const drag: Deed = { do: 'drag', from: { x: 0.25, y: 0.5 }, to: { x: 0.75, y: 0.5 } };

  test('a drag that is cut short puts the thing back where it was', async () => {
    after(8, takeOver);
    await assert.rejects(hands.act(drag), refusal('paused'));
    assert.deepEqual(win.log, ['left down on editor.exe at 480,540', 'left up on editor.exe at 480,540']);
  });

  test('nothing is dropped on a program that came to that place in the middle of it', async () => {
    win.open({ app: 'mail.exe', box: [960, 0, 1920, 1080] });
    after(8, () => win.open({ app: 'chat.exe', box: [1200, 300, 1700, 800] }));
    await assert.rejects(hands.act(drag), refusal('blocked'));
    assert.deepEqual(win.log, ['left down on editor.exe at 480,540', 'left up on editor.exe at 480,540']);
  });

  test('a button that Windows did not take back in time comes up later', async () => {
    after(4, () => { win.accepts = false; });
    await assert.rejects(hands.act(drag), refusal('blocked'));
    assert.equal(win.log.length, 1);
    win.accepts = true;
    await sleep(400);
    assert.deepEqual(win.log.map((line) => line.split(' on')[0]), ['left down', 'left up']);
  });

  test('keys do not stay down either', async () => {
    after(1, takeOver);
    await assert.rejects(hands.act({ do: 'press', keys: ['ctrl', 'a'] }), refusal('paused'));
    assert.deepEqual(win.log, ['ctrl down', 'ctrl up']);
  });
});

test('when the guard has not been heard of for a while, the hands stay still', async () => {
  const alone = new Hands({ ourselves: [], onSignal: () => {} });
  Object.assign(alone, { shared, display: hands.display, pace: 'fast' });
  Atomics.store(shared, SHARED.beat, (Date.now() - 60_000) & 0x7fffffff);
  await assert.rejects(alone.act({ do: 'type', text: '1' }), refusal('no-guard'));
  assert.equal(win.typed.size, 0);
});

describe('going on duty', () => {
  /** As the guard does it: first the wish is heard, then something becomes of it. */
  const guard = (becomes: () => void): void => {
    const { wish } = hands as unknown as { wish: number };
    Atomics.store(shared, SHARED.wish, wish | 1);
    becomes();
  };

  test('is over when the guard says so', async () => {
    Atomics.store(shared, SHARED.armed, 0);
    const start = hands.arm(true);
    guard(() => Atomics.store(shared, SHARED.armed, 1));
    await start;
  });

  test('waits, when the person calls it off, for the word about what they did', async () => {
    Atomics.store(shared, SHARED.armed, 0);
    const start = hands.arm(true);
    const at = performance.now();
    guard(takeOver);
    await assert.rejects(start, refusal('paused'));
    assert.ok(performance.now() - at >= 15, 'the reason comes by another way and is a little slower');
  });
});

describe('the wheel without a place', () => {
  test('turns under the pointer when that is over the window in front', async () => {
    win.cursor = { x: 100, y: 900 };
    await hands.act({ do: 'scroll', at: null, direction: 'down', notches: 2 });
    assert.deepEqual(win.log, ['wheel -120 over editor.exe', 'wheel -120 over editor.exe']);
    assert.deepEqual(win.cursor, { x: 100, y: 900 });
  });

  test('or else in the middle of the window in front', async () => {
    win.open({ app: 'player.exe', box: [0, 0, 300, 300] });
    win.front = editor;
    win.cursor = { x: 100, y: 100 };
    await hands.act({ do: 'scroll', at: null, direction: 'up', notches: 1 });
    assert.deepEqual(win.log, ['wheel 120 over editor.exe']);
  });
});

describe('who gets the keyboard back', () => {
  test('the program in front', () => {
    assert.equal(hands.frontHandle(), editor);
  });

  test('the program behind, when a click has put the task bar or our own window in front', () => {
    const ours = win.open({ app: 'opendive.exe', box: [0, 0, 1, 1] });
    win.open({ app: 'clock.exe', box: [1700, 0, 1920, 80], aside: true });
    win.open({ app: 'explorer.exe', box: [0, 1040, 1920, 1080], className: 'Shell_TrayWnd' });
    const own = new Hands({ ourselves: [1000 + ours], onSignal: () => {} });
    assert.equal(own.frontHandle(), editor);
    win.open({ app: 'explorer.exe', box: [1600, 800, 1800, 1030], className: 'TopLevelWindowForOverflowXamlIsland' });
    assert.equal(own.frontHandle(), editor);
    win.front = ours;
    assert.equal(own.frontHandle(), editor);
  });

  test('not a window that is pinned over the one the person works in', () => {
    const chat = win.open({ app: 'chat.exe', box: [1500, 0, 1920, 600], pinned: true });
    win.open({ app: 'explorer.exe', box: [0, 1040, 1920, 1080], className: 'Shell_TrayWnd' });
    assert.equal(hands.frontHandle(), editor);
    win.order = win.order.filter((window) => window !== editor);
    assert.equal(hands.frontHandle(), chat, 'unless there is no other');
  });

  test('the desktop, when the person was there', () => {
    const desktop = win.open({ app: 'explorer.exe', box: [0, 0, 1920, 1080], className: 'Progman', aside: true });
    assert.equal(hands.frontHandle(), desktop);
    win.open({ app: 'explorer.exe', box: [0, 1040, 1920, 1080], className: 'Shell_TrayWnd' });
    assert.equal(hands.frontHandle(), desktop);
  });

  test('what opens next, whoever that is', () => {
    hands.makeWay();
    assert.ok(win.isOpenToAll);
    const WM_CANCELMODE = 0x1f;
    assert.deepEqual(win.posted, [[editor, WM_CANCELMODE]], 'an open menu would keep everybody else back');
  });

  test('nobody, when there is nobody', () => {
    win.reset();
    assert.equal(hands.frontHandle(), 0);
  });
});

test('a menu that another program draws for a hidden app is hidden with it', async () => {
  giveReader();
  const chat = win.open({ app: 'chat.exe', box: [0, 0, 900, 900], title: 'Kim' });
  const menu = win.open({ app: 'webview.exe', box: [900, 0, 1200, 300], owner: chat });
  parts.set(menu, [{ name: 'Forward "I quit"', left: 900, right: 1200, bottom: 300 }]);
  hands.hidden = new Set(['chat.exe']);
  assert.deepEqual(hands.windows().map(({ app, shows }) => [app, shows]), [['webview.exe', ['chat.exe']], ['chat.exe', ['chat.exe']], ['editor.exe', []]]);
  assert.equal(await hands.under({ x: 0.5, y: 0.1 }), null);
  await assert.rejects(hands.act(click(0.5, 0.1)), refusal('covered'));
});

test('the names under the small pictures on the task bar stay there when they are of a hidden app', async () => {
  giveReader();
  const bar = win.open({ app: 'explorer.exe', box: [0, 1040, 1920, 1080], className: 'Shell_TrayWnd' });
  const small = win.open({ app: 'explorer.exe', box: [600, 850, 1000, 1030], className: 'XamlExplorerHostIslandWindow', owner: bar });
  win.front = bar;
  win.open({ app: 'bank.exe', box: [0, 0, 400, 400] });
  win.front = bar;
  parts.set(bar, [{ name: 'Start', top: 1040, bottom: 1080 }]).set(small, [{ name: 'Your 1200 dollars', left: 600, right: 1000, top: 850, bottom: 1030 }]);
  const names = async (): Promise<string[]> => (await hands.read(500, true)).elements.map(({ name }) => name);
  assert.deepEqual(await names(), ['Your 1200 dollars', 'Start']);
  hands.hidden = new Set(['bank.exe']);
  assert.deepEqual(await names(), ['Start']);
});

test('a view of all windows shows hidden apps in small, so it counts as theirs', () => {
  win.open({ app: 'bank.exe', box: [0, 0, 400, 400] });
  win.open({ app: 'explorer.exe', box: [0, 0, 1920, 1080], className: 'XamlExplorerHostIslandWindow' });
  hands.hidden = new Set(['bank.exe', 'diary.exe']);
  assert.deepEqual(hands.windows().map(({ app, shows }) => [app, shows]), [['explorer.exe', ['bank.exe']], ['bank.exe', ['bank.exe']], ['editor.exe', []]]);
});
