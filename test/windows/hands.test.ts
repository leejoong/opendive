/**
 * Moves a real mouse and types on a real keyboard. Never run this on a computer
 * someone is using: it is meant for the throwaway machines of GitHub Actions,
 * and refuses to start anywhere else.
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { InstalledApp } from '../../src/body/windows/apps.ts';
import { findApp } from '../../src/core/apps.ts';
import type { Element } from '../../src/core/types.ts';
import type { Signal } from '../../src/core/watcher.ts';

if (process.platform !== 'win32' || process.env.OPENDIVE_TEST_DESKTOP !== 'yes') {
  console.log('skipped: these tests take over the mouse. Set OPENDIVE_TEST_DESKTOP=yes on a machine nobody uses.');
  process.exit(0);
}

const { Hands } = await import('../../src/body/windows/hands.ts');
const { installedApps, startApp } = await import('../../src/body/windows/apps.ts');
const { SendInput, GetCursorPos } = await import('../../src/body/windows/native.ts');
const { INPUT_SIZE, key, VK, unicode } = await import('../../src/body/windows/input.ts');

const signals: Signal[] = [];
const hands = new Hands({ ourselves: [], onSignal: (signal) => signals.push(signal) });
const TALK = { mods: ['ctrl', 'alt'], vk: VK.space! } as const;
let notepad: ChildProcess;

/** The same bytes without our stamp: to Windows and to the guard, that is somebody else. */
function asPerson(record: Buffer): void {
  const copy = Buffer.from(record);
  copy.fill(0, copy.readUInt32LE(0) === 0 ? 32 : 24, copy.readUInt32LE(0) === 0 ? 40 : 32);
  assert.equal(SendInput(1, copy, INPUT_SIZE), 1);
}

function nudgeMouse(dx: number, dy: number): void {
  const record = Buffer.alloc(INPUT_SIZE);
  record.writeInt32LE(dx, 8);
  record.writeInt32LE(dy, 12);
  record.writeUInt32LE(1, 20);
  assert.equal(SendInput(1, record, INPUT_SIZE), 1);
}

async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 5000): Promise<number> {
  const start = performance.now();
  while (!(await ready())) {
    if (performance.now() - start > ms) throw new Error(`waited ${ms} ms for: ${what}`);
    await sleep(5);
  }
  return performance.now() - start;
}

before(async () => {
  await hands.start();
  assert.equal(await hands.setTalk(TALK), true, 'the talk shortcut is free');
  notepad = spawn('notepad.exe', { stdio: 'ignore' });
  await until('Notepad in front', async () => (await hands.front()).app.includes('notepad'), 20_000);
  await sleep(800);
});

after(async () => {
  notepad?.kill();
  await hands.close();
});

test('the pointer lands on exactly the pixel that was asked', async () => {
  await hands.arm(true);
  hands.pace = 'fast';
  const at = Buffer.alloc(8);
  const { width, height } = hands.display;
  let worst = 0;
  for (let i = 0; i < 60; i++) {
    const x = (i * 7919) % width;
    const y = (i * 104729) % height;
    await hands.act({ do: 'move', at: { x: (x + 0.5) / width, y: (y + 0.5) / height } });
    GetCursorPos(at);
    worst = Math.max(worst, Math.abs(at.readInt32LE(0) - x), Math.abs(at.readInt32LE(4) - y));
  }
  hands.pace = 'normal';
  console.log(`display ${width}x${height}, worst miss ${worst} px`);
  assert.equal(worst, 0);
});

test('our own input never counts as a takeover', async () => {
  await hands.arm(true);
  signals.length = 0;
  await hands.act({ do: 'move', at: { x: 0.5, y: 0.5 } });
  await hands.act({ do: 'click', at: { x: 0.4, y: 0.4 }, button: 'left', count: 1, mods: [] });
  await hands.act({ do: 'type', text: 'our own words' });
  await hands.act({ do: 'scroll', at: null, direction: 'down', notches: 2 });
  await sleep(150);
  assert.deepEqual(signals, []);
});

test('text arrives whole, in any script, and can be read back', async () => {
  await hands.arm(true);
  for (const text of ['Hello, world 123', '안녕하세요, 오픈다이브입니다', 'naïve café — 日本語 🙂 ok', 'two\nlines']) {
    await hands.act({ do: 'press', keys: ['ctrl', 'a'] });
    await hands.act({ do: 'press', keys: ['delete'] });
    const start = performance.now();
    await hands.act({ do: 'type', text });
    const typed = performance.now() - start;
    // Notepad may still be busy with the letters when all of them have been sent.
    let field: Partial<Element> = {};
    const seen = (): string => (field.beforeCaret ?? field.value ?? '').replace(/\r\n?/g, '\n');
    const read = await until('the text', async () => { field = (await hands.front()).focus ?? {}; return seen() === text; }, 3000).catch(() => NaN);
    console.log(JSON.stringify({ text, typedMs: Math.round(typed), readMs: Math.round(read), role: field.role, value: field.value, beforeCaret: field.beforeCaret }));
    assert.equal(seen(), text);
  }
});

test('a hand on the mouse stops a long text after a few letters', async () => {
  await hands.arm(true);
  signals.length = 0;
  await hands.act({ do: 'press', keys: ['ctrl', 'a'] });
  await hands.act({ do: 'press', keys: ['delete'] });
  const text = 'x'.repeat(6000);
  const typing = hands.act({ do: 'type', text }).then(() => null, (error: { code?: string }) => error.code);
  await sleep(300);
  const start = performance.now();
  for (let i = 0; i < 4; i++) nudgeMouse(15, 9);
  const code = await typing;
  const took = performance.now() - start;
  assert.equal(code, 'paused');
  await sleep(150);
  const { focus } = await hands.front();
  console.log(`stopped ${took.toFixed(1)} ms after the first nudge`, JSON.stringify(signals), 'field length', (focus?.value ?? '').length);
  assert.ok(took < 200, `took ${took} ms`);
  assert.deepEqual(signals, [{ type: 'takeover', by: 'mouse' }]);
  await assert.rejects(hands.act({ do: 'move', at: { x: 0.1, y: 0.1 } }), { code: 'paused' });
});

test('a key press by the person stops the hands too', async () => {
  await hands.arm(true);
  signals.length = 0;
  asPerson(unicode('a'.charCodeAt(0), true));
  asPerson(unicode('a'.charCodeAt(0), false));
  await sleep(100);
  console.log('unicode key by the person:', JSON.stringify(signals));
  await hands.arm(true);
  signals.length = 0;
  asPerson(key(VK.b!, true));
  asPerson(key(VK.b!, false));
  await until('a takeover', () => signals.length > 0, 1000);
  assert.deepEqual(signals, [{ type: 'takeover', by: 'keyboard' }]);
});

test('Esc twice means stop, and the talk shortcut is not a takeover', async () => {
  await hands.arm(true);
  signals.length = 0;
  for (const name of ['ctrl', 'alt', 'space']) asPerson(key(VK[name]!, true));
  await sleep(120);
  for (const name of ['space', 'alt', 'ctrl']) asPerson(key(VK[name]!, false));
  await sleep(120);
  assert.deepEqual(signals, [{ type: 'talk', down: true }, { type: 'talk', down: false }]);
  // Whoever talks has the computer, so the work has to begin again before it can be stopped.
  await hands.arm(true);
  signals.length = 0;
  for (let i = 0; i < 2; i++) { asPerson(key(VK.esc!, true)); asPerson(key(VK.esc!, false)); await sleep(80); }
  assert.deepEqual(signals, [{ type: 'takeover', by: 'keyboard' }, { type: 'stop' }]);
});

test('the talk shortcut never reaches the program in front', async () => {
  await hands.arm(true);
  await hands.act({ do: 'press', keys: ['ctrl', 'a'] });
  await hands.act({ do: 'press', keys: ['delete'] });
  await hands.act({ do: 'type', text: 'before' });
  signals.length = 0;
  // All at once, the way a programmable mouse sends it: the modifiers may be seen after the shortcut.
  const all = ['ctrl', 'alt', 'space'].map((name) => { const r = Buffer.from(key(VK[name]!, true)); r.fill(0, 24, 32); return r; });
  assert.equal(SendInput(3, Buffer.concat(all), INPUT_SIZE), 3);
  await sleep(200);
  for (const name of ['space', 'alt', 'ctrl']) asPerson(key(VK[name]!, false));
  await sleep(150);
  assert.deepEqual(signals, [{ type: 'talk', down: true }, { type: 'talk', down: false }]);
  const { focus } = await hands.front();
  assert.equal(focus?.beforeCaret ?? focus?.value, 'before');
});

test('we cannot open the microphone ourselves', async () => {
  await hands.arm(true);
  signals.length = 0;
  await hands.act({ do: 'press', keys: ['ctrl', 'alt', 'space'] }).catch(() => {});
  await sleep(250);
  assert.deepEqual(signals.filter((signal) => signal.type === 'talk'), []);
});

test('the elements of a window can be read, found again and pressed', async () => {
  await hands.arm(true);
  await hands.act({ do: 'press', keys: ['esc'] });
  const times: number[] = [];
  let scene = await hands.read(2000);
  for (let i = 0; i < 8; i++) { const t = performance.now(); scene = await hands.read(2000); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  console.log(`read: median ${times[4]!.toFixed(1)} ms, ${scene.elements.length} elements, complete ${scene.complete}, app ${scene.app}, title ${scene.title}`);
  console.log(scene.elements.slice(0, 14).map((e) => `${e.id} ${e.role} "${e.name}" ${e.box.x.toFixed(3)},${e.box.y.toFixed(3)}`).join('\n'));
  assert.ok(!scene.elements.some((e) => e.name === 'Line up'), 'the arrows of its scroll bars are not');
  const file = scene.elements.find((e) => e.role === 'menu item' && /^file$/i.test(e.name));
  assert.ok(file, 'the File menu is listed');
  const middle = { x: file.box.x + file.box.w / 2, y: file.box.y + file.box.h / 2 };
  const t = performance.now();
  const under = await hands.under(middle);
  console.log(`under: ${(performance.now() - t).toFixed(1)} ms`, under?.role, under?.name);
  assert.equal(under?.name, file.name);
  await hands.act({ do: 'click', at: middle, button: 'left', count: 1, mods: [] });
  await sleep(500);
  const open = await hands.read(2000);
  console.log('with the menu open:', open.elements.map((e) => `${e.role}:${e.name}`).slice(0, 30).join(' | '));
  assert.ok(open.elements.some((e) => /save as/i.test(e.name)), 'the open menu is listed as well');
  await hands.act({ do: 'press', keys: ['esc'] });
  await hands.act({ do: 'press', keys: ['esc'] });
});

test('what is opened comes to the front, also while a menu is open', async () => {
  const calculator = findApp('Calculator', await installedApps()) as InstalledApp;
  await hands.arm(true);
  for (const menu of [false, true]) {
    // It puts the focus into the menu bar, and there it stays.
    if (menu) await hands.act({ do: 'press', keys: ['f10'] });
    hands.makeWay();
    startApp(calculator);
    const took = await until(`the calculator in front${menu ? ' of an open menu' : ''}`, async () => /calc/i.test((await hands.front()).app), 15_000);
    console.log(`in front ${menu ? 'of an open menu ' : ''}after ${Math.round(took)} ms`);
    await sleep(500);
    await hands.act({ do: 'press', keys: ['alt', 'f4'] });
    await until('Notepad in front again', async () => (await hands.front()).app === 'notepad.exe');
  }
  await hands.act({ do: 'press', keys: ['esc'] });
});

// The guidance for the LLM says so.
test('a calculator takes a whole calculation that is typed at once', async () => {
  await hands.arm(true);
  startApp(findApp('Calculator', await installedApps()) as InstalledApp);
  await until('the calculator in front', async () => /calc/i.test((await hands.front()).app), 15_000);
  await sleep(500);
  await hands.act({ do: 'type', text: '12*5=' });
  let texts: string[] = [];
  const isDone = async (): Promise<boolean> => {
    texts = (await hands.read(2000, true)).elements.flatMap(({ name, value }) => [name, value ?? '']).filter((text) => /\d/.test(text));
    return texts.some((text) => /(?<!\d)60(?!\d)/.test(text));
  };
  await until('60 on its display', isDone).finally(() => console.log('on the calculator:', texts.join(' | ').slice(0, 300)));
  await hands.act({ do: 'press', keys: ['alt', 'f4'] });
  await until('Notepad in front again', async () => (await hands.front()).app === 'notepad.exe');
});

test('an app on the hidden list is neither read nor touched', async () => {
  await hands.arm(true);
  const { app } = await hands.front();
  hands.hidden = new Set([app]);
  try {
    const scene = await hands.read(1000);
    assert.deepEqual({ title: scene.title, focus: scene.focus, elements: scene.elements }, { title: '', focus: null, elements: [] });
    await assert.rejects(hands.act({ do: 'type', text: 'no' }), { code: 'covered' });
  } finally {
    hands.hidden = new Set();
  }
});

test('a store app goes by its own name, not by the frame that Windows puts around it', async () => {
  await hands.arm(true);
  spawn('explorer.exe', ['ms-settings:'], { stdio: 'ignore' });
  await until('the Settings app in front', async () => (await hands.front()).app === 'systemsettings.exe', 20_000);
  await until('its buttons', async () => (await hands.read(3000)).elements.length > 5, 15_000);
  hands.hidden = new Set(['systemsettings.exe']);
  try {
    assert.equal((await hands.front()).title, '');
    await assert.rejects(hands.act({ do: 'press', keys: ['tab'] }), { code: 'covered' });
  } finally {
    hands.hidden = new Set();
  }
  await hands.act({ do: 'press', keys: ['alt', 'f4'] });
});

test('without a guard the hands stay still', async () => {
  await hands.arm(false);
  await assert.rejects(hands.act({ do: 'move', at: { x: 0.2, y: 0.2 } }), { code: 'no-guard' });
});
