/**
 * The whole program on a real desktop, used the way a person uses it: with the
 * shortcut, a typed request and a hand on the mouse. A made-up service answers
 * in place of a model, and what it is told in the next turn shows what really
 * happened. The pictures it gets are kept, for a person to look at.
 *
 * Never run this on a computer someone is using: it is meant for the throwaway
 * machines of GitHub Actions, and refuses to start anywhere else.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Settings } from '../../src/app/store.ts';
import { electronPath } from '../support/practice.ts';
import { FakeService, HOLD, type Reply } from '../support/service.ts';

if (process.platform !== 'win32' || process.env.OPENDIVE_TEST_DESKTOP !== 'yes') {
  console.log('skipped: these tests take over the mouse. Set OPENDIVE_TEST_DESKTOP=yes on a machine nobody uses.');
  process.exit(0);
}

const { GetForegroundWindow, GetWindowThreadProcessId, RegisterHotKey, SendInput, UnregisterHotKey } = await import('../../src/body/windows/native.ts');
const { INPUT_SIZE, key, unicode, VK } = await import('../../src/body/windows/input.ts');
const { describeWindow } = await import('../../src/body/windows/desk.ts');

const root = path.join(import.meta.dirname, '../..');
const results = path.join(root, 'bench/results/desktop');
const service = new FakeService();
let app: ChildProcess;
let turns = 0;
/** What the program wrote to its console. */
let printed = '';

// ───────────────────────────── the person ─────────────────────────────

/** Without our stamp. To Windows and to the guard, that is somebody else. */
function send(record: Buffer): void {
  const copy = Buffer.from(record);
  const isMouse = copy.readUInt32LE(0) === 0;
  copy.fill(0, isMouse ? 32 : 24, isMouse ? 40 : 32);
  assert.equal(SendInput(1, copy, INPUT_SIZE), 1);
}

async function press(...names: string[]): Promise<void> {
  for (const name of names) send(key(VK[name]!, true));
  await sleep(40);
  for (const name of names.toReversed()) send(key(VK[name]!, false));
}

async function write(text: string): Promise<void> {
  for (let i = 0; i < text.length; i++) for (const down of [true, false]) send(unicode(text.charCodeAt(i), down));
  await press('enter');
}

function nudgeMouse(): void {
  const record = Buffer.alloc(INPUT_SIZE);
  record.writeInt32LE(15, 8);
  record.writeInt32LE(9, 12);
  record.writeUInt32LE(1, 20);
  for (let i = 0; i < 4; i++) send(record);
}

/** Taps the shortcut, writes the request into the field that opens, and gives the time each of the two took. */
async function ask(request: string): Promise<{ field: number; work: number }> {
  await press('ctrl', 'alt', 'space');
  const field = await until('the text field has the keyboard', () => frontProcess() === app.pid);
  await sleep(300);
  service.asked = [];
  await write(request);
  const work = await until('the first question to the model', () => service.asked.length > 0, 30_000);
  return { field, work };
}

// ───────────────────────────── the model ─────────────────────────────

const says = (script: string, ...then: Reply['parts']): Reply =>
  ({ parts: [`data: ${JSON.stringify({ choices: [{ delta: { content: script } }] })}\n\n`, ...(then.length > 0 ? then : ['data: [DONE]\n\n'])] });

/** The nth question since the person asked: its words, and whether a picture came with it. */
async function told(n: number): Promise<string> {
  await until(`question ${n}`, () => service.asked.length >= n, 40_000);
  const { messages } = JSON.parse(service.asked[n - 1]!.body.toString()) as { messages: Array<{ content: string | Array<{ type: string; text?: string; image_url?: { url: string } }> }> };
  const parts = messages.at(-1)!.content;
  assert.ok(typeof parts !== 'string', 'it comes with a picture');
  const words = parts.map(({ text }) => text ?? '').join('\n').trim();
  const picture = Buffer.from(parts.find(({ image_url }) => image_url)!.image_url!.url.split(',')[1]!, 'base64');
  const name = String(++turns).padStart(2, '0');
  writeFileSync(path.join(results, `${name}.jpg`), picture);
  writeFileSync(path.join(results, `${name}.txt`), words);
  assert.ok(picture.length > 8000, `a picture of ${picture.length} bytes shows nothing`);
  return words;
}

// ───────────────────────────── the computer ─────────────────────────────

async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 15_000): Promise<number> {
  const start = performance.now();
  while (!(await ready())) {
    if (performance.now() - start > ms) throw new Error(`waited ${ms} ms for: ${what}\n${printed}`);
    await sleep(10);
  }
  return Math.round(performance.now() - start);
}

function frontProcess(): number {
  const id = Buffer.alloc(4);
  GetWindowThreadProcessId(GetForegroundWindow(), id);
  return id.readUInt32LE(0);
}

/** The program has the shortcut as soon as nobody else can take it. */
function isShortcutTaken(): boolean {
  const [CONTROL_AND_ALT, SPACE] = [0x0003, 0x20];
  if (!RegisterHotKey(0, 1, CONTROL_AND_ALT, SPACE)) return true;
  UnregisterHotKey(0, 1);
  return false;
}

const running = (program: string): number =>
  execFileSync('tasklist', ['/fi', `imagename eq ${program}`, '/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith('"')).length;

before(async () => {
  mkdirSync(results, { recursive: true });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.ts')], { stdio: 'inherit' });
  await service.start();
  const folder = mkdtempSync(path.join(tmpdir(), 'opendive-'));
  const settings: Partial<Settings> = {
    language: 'en', hidden: ['charmap.exe'],
    brain: { service: 'custom', model: 'made-up', baseUrl: service.url, sees: true, measure: 'thousand', quirks: {} },
  };
  writeFileSync(path.join(folder, 'settings.json'), JSON.stringify(settings));

  spawn('charmap.exe', { stdio: 'ignore', detached: true }).unref();
  await until('the hidden program', () => running('charmap.exe') === 1);
  await sleep(1500);
  spawn('notepad.exe', { stdio: 'ignore', detached: true }).unref();
  await until('Notepad', () => running('notepad.exe') === 1);
  await sleep(1500);
  // Windows opens what nobody has clicked behind the window in front.
  await until('Notepad in front', async () => {
    if (describeWindow(GetForegroundWindow())?.app === 'notepad.exe') return true;
    await press('alt', 'tab');
    await sleep(800);
    return false;
  });

  assert.equal(isShortcutTaken(), false);
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const start = performance.now();
  app = spawn(electronPath()!, [root, `--user-data-dir=${folder}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [app.stdout!, app.stderr!]) stream.on('data', (piece: Buffer) => { printed += piece.toString(); });
  await until('the shortcut of OpenDive', isShortcutTaken, 60_000);
  console.log(`ready after ${Math.round(performance.now() - start)} ms`);
  await sleep(1000);
});

after(async () => {
  app.kill();
  service.stop();
  // The hands run in a process of their own. They must not outlive the program.
  await until('all of it has ended', () => running('electron.exe') === 0);
  console.log(printed);
});

test('a request that is typed reaches Notepad, and the model is told what really happened', async () => {
  service.replies = [
    says('type "Hello from OpenDive\\n안녕하세요 👋"\nlook\n'),
    says('press ctrl+s\nlook\n'),
    says('press esc\nlook\n'),
    says('done "It is written."\n'),
  ];
  const { field, work } = await ask('Write hello');
  console.log(`tap to text field: ${field} ms, Enter to the first question: ${work} ms`);

  const first = await told(1);
  assert.match(first, /^REQUEST\nWrite hello\n/);
  assert.match(first, /\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i, 'the keyboard is back where it was');
  assert.match(first, /\npainted over because the person keeps them hidden: charmap\.exe\n/);
  assert.match(first, /\n#\d+ menu item "File"/);

  assert.match(await told(2), /\ntype "Hello from OpenDive\\n안녕하세요 👋" {2}=> shown: /);
  const dialog = await told(3);
  assert.match(dialog, /\nin front: "Save As" \(notepad\.exe\)\n/i);
  assert.match(dialog, /button "Cancel"/);
  assert.match(await told(4), /\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i);
  await sleep(1000);
});

test('a menu is opened by its number, and an app by its name', async () => {
  const number = (words: string, name: string): string => new RegExp(String.raw`^#(\d+) menu item "${name}`, 'm').exec(words)![1]!;
  let step = 0;
  service.replies = [];
  service.rule = async ({ body }) => {
    const words = body.toString().replaceAll('\\n', '\n').replaceAll('\\"', '"');
    step++;
    if (step === 1) return says(`click #${number(words, 'File')} "File"\nlook\n`);
    if (step === 2) return says('press esc\nopen "Calculator"\nlook\n');
    if (step === 3) return says('open "Notepad"\nlook\n');
    return says('done "ok"\n');
  };
  try {
    await ask('Open the menu, then the calculator, then come back');
    await told(1);
    const menu = await told(2);
    assert.match(menu, /\nclick "File" {2}=> (?:shown|reacted): /);
    assert.equal(menu.match(/\n#\d+ menu item "Save As/g)?.length, 1, 'each entry stands there once');
    assert.match(await told(3), /\nopen "Calculator" {2}=> (?:shown|reacted): /);
    assert.match(await told(4), /\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i);
    await sleep(1000);
  } finally {
    service.rule = null;
  }
});

test('a hand on the mouse stops the typing at once, and Esc twice ends the work', async () => {
  service.replies = [says(`type "${'x'.repeat(6000)}"\n`, HOLD), says('done "never"\n')];
  await ask('Write a lot');
  await told(1);
  let hungUp = false;
  void service.asked[0]!.hungUp.then((was) => { hungUp = was; });
  await sleep(900);
  nudgeMouse();
  await sleep(2000);
  assert.equal(service.asked.length, 1, 'nobody asks the model while the person has the mouse');
  assert.equal(hungUp, true, 'its answer is not waited for any more');
  await press('esc');
  await press('esc');
  await sleep(1500);

  // What arrived in Notepad is told with the next request.
  service.replies = [says('done "ok"\n')];
  await ask('What is in the field?');
  const words = await told(1);
  const field = /\nkeyboard focus: [^\n]*?(x*)"\n/.exec(words);
  console.log('the field ends with', field?.[1]?.length ?? 'something else than', 'x');
  assert.match(words, /\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i);
});
