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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Settings } from '../../src/app/store.ts';
import { electronPath } from '../support/practice.ts';
import { FakeService, HOLD, type Asked, type Reply } from '../support/service.ts';

if (process.platform !== 'win32' || process.env.OPENDIVE_TEST_DESKTOP !== 'yes') {
  console.log('skipped: these tests take over the mouse. Set OPENDIVE_TEST_DESKTOP=yes on a machine nobody uses.');
  process.exit(0);
}

const { GetForegroundWindow, GetSystemMetrics, GetWindowThreadProcessId, RegisterHotKey, SendInput, UnregisterHotKey } = await import('../../src/body/windows/native.ts');
const { INPUT_SIZE, key, unicode, VK } = await import('../../src/body/windows/input.ts');
const { describeWindow, windowsFrontToBack } = await import('../../src/body/windows/desk.ts');
const { Automation } = await import('../../src/body/windows/uia.ts');

const root = path.join(import.meta.dirname, '../..');
/** A packaged OpenDive.exe that is to be tried in place of the sources. */
const packaged = process.env.OPENDIVE_PROGRAM;
const [program, ...first] = packaged ? [packaged] : [electronPath()!, root];
const results = path.join(root, 'bench/results/desktop');
const folder = mkdtempSync(path.join(tmpdir(), 'opendive-'));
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

function mouse(x: number, y: number, flags: number): void {
  const record = Buffer.alloc(INPUT_SIZE);
  record.writeInt32LE(x, 8);
  record.writeInt32LE(y, 12);
  record.writeUInt32LE(flags, 20);
  send(record);
}
const [MOVE, LEFT_DOWN, LEFT_UP, TO_A_PLACE] = [0x1, 0x2, 0x4, 0x8000];

function nudgeMouse(): void {
  for (let i = 0; i < 4; i++) mouse(15, 9, MOVE);
}

const screenReader = new Automation();

/** The place of a button of OpenDive, and all the words around it. */
function buttonOnBar(name: string): { x: number; y: number; words: string } | null {
  for (const { handle, pid } of windowsFrontToBack()) {
    if (pid !== app.pid) continue;
    const { list } = screenReader.elements(handle, 100, true, null);
    const button = list.find((element) => element.name === name);
    if (button) return { x: (button.left + button.right) / 2, y: (button.top + button.bottom) / 2, words: list.map((element) => element.name).join(' | ') };
  }
  return null;
}

/** Reads the question as a screen reader does, answers it with the mouse, and gives its words. */
async function answer(name: string): Promise<string> {
  await until(`the button "${name}"`, () => buttonOnBar(name) !== null, 40_000);
  // The bar still grows, and nobody reads that fast.
  await sleep(1000);
  const { x, y, words } = buttonOnBar(name)!;
  const [width, height] = [GetSystemMetrics(0) as number, GetSystemMetrics(1) as number];
  mouse(Math.ceil((x * 65536) / width), Math.ceil((y * 65536) / height), MOVE | TO_A_PLACE);
  await sleep(100);
  mouse(0, 0, LEFT_DOWN);
  await sleep(40);
  mouse(0, 0, LEFT_UP);
  return words;
}

/** Taps the shortcut, writes the request into the field that opens, and gives the time each of the two took. */
async function ask(request: string): Promise<{ field: number; work: number }> {
  await press('ctrl', 'alt', 'space');
  const field = await until('the text field has the keyboard', () => frontProcess() === app.pid);
  await sleep(300);
  keep();
  [service.asked, kept] = [[], 0];
  // Looked at every millisecond: what comes to the front by mistake may be gone again after three.
  const inFront = new Set<string>();
  const written = write(request);
  const work = await until('the first question to the model', () => {
    inFront.add(describeWindow(GetForegroundWindow())?.className ?? '');
    return service.asked.length > 0;
  }, 30_000, 1);
  await written;
  assert.ok(!inFront.has('Shell_TrayWnd'), 'the task bar never had the keyboard on the way back');
  return { field, work };
}

// ───────────────────────────── the model ─────────────────────────────

const says = (script: string, ...then: Reply['parts']): Reply =>
  ({ parts: [`data: ${JSON.stringify({ choices: [{ delta: { content: script } }] })}\n\n`, ...(then.length > 0 ? then : ['data: [DONE]\n\n'])] });

interface Told { words: string; parts: Array<{ text?: string; image_url?: { url: string } }> }

function read({ body }: Asked): Told {
  const { messages } = JSON.parse(body.toString()) as { messages: Array<{ content: string | Told['parts'] }> };
  const parts = messages.at(-1)!.content;
  assert.ok(typeof parts !== 'string', 'it comes with a picture');
  return { parts, words: parts.map(({ text }) => text ?? '').join('\n').trim() };
}

type Find = (role: string, name: string) => string;

/**
 * A model that knows what to do. Each answer can look up the number of a thing
 * in the list. When it is not there yet, the model waits and looks again.
 */
function plan(...answers: Array<string | ((find: Find) => string)>): void {
  let patience = 6;
  service.replies = [];
  service.rule = (asked) => {
    const { words } = read(asked);
    const [next] = answers;
    if (next === undefined) return says('done "ok"\n');
    let isMissing = false;
    const find: Find = (role, name) => {
      const row = words.split('\n').find((line) => line.startsWith('#') && line.includes(` ${role} "${name}`));
      isMissing ||= row === undefined;
      return row?.replace(/^(#\d+) .*?("[^"]*").*$/, '$1 $2') ?? '';
    };
    const script = typeof next === 'string' ? next : next(find);
    const isPatient = isMissing && patience-- > 0;
    const said = isPatient ? 'wait 1' : isMissing ? 'stuck "it is not there"' : script;
    if (!isPatient) answers.shift();
    planned.set(asked, said);
    return says(`${said}\nlook\n`);
  };
}
const planned = new Map<Asked, string>();

/** Waits for a turn that says this, and gives it. What came before it is over. */
async function toldThat(what: RegExp): Promise<string> {
  for (let n = 1; ; n++) {
    const words = await told(n);
    if (what.test(words)) return words;
    assert.ok(n < 20, `nobody ever told that ${what}, but at last:\n${words}`);
  }
}

/** The nth question since the person asked. */
async function told(n: number): Promise<string> {
  await until(`question ${n}`, () => service.asked.length >= n, 40_000);
  const { words, parts } = read(service.asked[n - 1]!);
  const { length } = pictureIn(parts);
  assert.ok(length > 8000, `a picture of ${length} bytes shows nothing`);
  return words;
}

const pictureIn = (parts: Told['parts']): Buffer => Buffer.from(parts.find(({ image_url }) => image_url)!.image_url!.url.split(',')[1]!, 'base64');

/** How many of the questions since the person asked are written down. */
let kept = 0;

/** Every question with its picture. When a test fails, they show what was on the screen. */
function keep(): void {
  for (const asked of service.asked.slice(kept)) {
    const { words, parts } = read(asked);
    const name = path.join(results, String(++turns).padStart(2, '0'));
    writeFileSync(`${name}.jpg`, pictureIn(parts));
    writeFileSync(`${name}.txt`, `${words}\n\n(${Math.round(asked.at)} ms) ${planned.get(asked) ?? ''}\n`);
  }
  kept = service.asked.length;
}
afterEach(keep);

// ───────────────────────────── the computer ─────────────────────────────

async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 15_000, pause = 10): Promise<number> {
  const start = performance.now();
  while (!(await ready())) {
    if (performance.now() - start > ms) throw new Error(`waited ${ms} ms for: ${what}\n${printed}`);
    await sleep(pause);
  }
  return Math.round(performance.now() - start);
}

/** Nothing is asked any more, so the work is over. */
async function atRest(): Promise<void> {
  for (let count = -1; count !== service.asked.length; await sleep(2500)) count = service.asked.length;
  service.rule = null;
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

/** A program that has started may still take seconds to open its window, and that one comes to the front then. */
const hasWindow = (program: string): boolean => windowsFrontToBack().some(({ app }) => app === program);

const running = (program: string): number =>
  execFileSync('tasklist', ['/fi', `imagename eq ${program}`, '/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith('"')).length;

before(async () => {
  mkdirSync(results, { recursive: true });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.ts')], { stdio: 'inherit' });
  await service.start();
  const settings: Partial<Settings> = {
    language: 'en', hidden: ['charmap.exe'],
    brain: { service: 'custom', model: 'made-up', baseUrl: service.url, sees: true, measure: 'thousand', quirks: {} },
  };
  writeFileSync(path.join(folder, 'settings.json'), JSON.stringify(settings));

  spawn('charmap.exe', { stdio: 'ignore', detached: true }).unref();
  await until('the hidden program', () => hasWindow('charmap.exe'), 60_000);
  await sleep(1500);
  spawn('notepad.exe', { stdio: 'ignore', detached: true }).unref();
  await until('Notepad', () => hasWindow('notepad.exe'), 60_000);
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
  app = spawn(program!, [...first, `--user-data-dir=${folder}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [app.stdout!, app.stderr!]) stream.on('data', (piece: Buffer) => { printed += piece.toString(); });
  await until('the shortcut of OpenDive', isShortcutTaken, 60_000);
  console.log(`ready after ${Math.round(performance.now() - start)} ms`);
  await sleep(1000);
});

after(async () => {
  app.kill();
  service.stop();
  // The hands run in a process of their own. They must not outlive the program.
  await until('all of it has ended', () => running(path.basename(program!)) === 0);
  console.log(printed);
});

test('a request that is typed reaches Notepad, and the model is told what really happened', async () => {
  service.replies = [
    // Many clear what they write into, also when it is empty.
    says('press ctrl+a\npress delete\ntype "Hello from OpenDive\\n안녕하세요 👋"\nlook\n'),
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

  // On a slow computer Notepad may not answer for seconds. Then the model hears just that, and finds the words with its next look.
  const second = await told(2);
  assert.match(second, /\npress ctrl\+a {2}=> [^\n]+\npress delete {2}=> [^\n]+\ntype "Hello from OpenDive\\n안녕하세요 👋" {2}=> (?:shown: |reacted: [^\n]* has not said yet )/);
  assert.match(second, /\nkeyboard focus: [^\n]*"Hello from OpenDive\\n안녕하세요 👋"/);
  const dialog = await told(3);
  assert.match(dialog, /\nin front: "Save As" \(notepad\.exe\)\n/i);
  assert.match(dialog, /button "Cancel"|this window has not said yet what is in it/);
  assert.match(await told(4), /\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i);
  await sleep(1000);
});

test('what was written is in the file that it was saved in', async () => {
  const file = path.join(folder, 'note.txt');
  plan('press ctrl+s', `type "${file.replaceAll('\\', '\\\\')}\\n"`);
  await ask('Save it as note.txt');
  // Windows may be set to hide what a name ends in.
  await toldThat(/\nin front: "note(\.txt)? - Notepad" \(notepad\.exe\)\n/i);
  assert.equal(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'Hello from OpenDive\n안녕하세요 👋');
  await atRest();
});

test('a menu is opened by its number, and an app by its name', async () => {
  plan((find) => `click ${find('menu item', 'File')}`, 'press esc\nopen "Calculator"', 'open "Notepad"');
  await ask('Open the menu, then the calculator, then come back');
  const menu = await toldThat(/\nclick "File" {2}=> (?:shown|reacted): /);
  assert.equal(menu.match(/\n#\d+ menu item "Save As/g)?.length, 1, 'each entry stands there once');
  await toldThat(/\nopen "Calculator" {2}=> (?:shown|reacted): /);
  await toldThat(/\nin front: "[^"]*Notepad" \(notepad\.exe\)\n/i);
  await atRest();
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

test('a text that nobody has saved is not closed without a yes', async () => {
  const before = running('notepad.exe');
  plan('press alt+f4');
  await ask('Close the editor');
  assert.match(await answer('Don’t'), /Unsaved work could be lost\. May I go on\? \| .*Notepad/);
  await toldThat(/\nperson: no, not that \(/);
  await atRest();
  assert.equal(running('notepad.exe'), before);
});

test('a form on a web page is filled in, and sent only after a yes', async () => {
  const sent: string[] = [];
  const site = createServer(async (request, response) => {
    if (request.method === 'POST') sent.push(new URLSearchParams(Buffer.concat(await request.toArray()).toString()).get('message') ?? '');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.method === 'POST' ? '<title>Thank you</title><h1>It is on its way</h1>' : `<title>Write to us</title><h1>Write to us</h1>
      <form method="post"><p><label>Your name <input name="who"></label><p><label>Message <textarea name="message" rows="4"></textarea></label><p><button>Send</button></form>`);
  }).listen(0, '127.0.0.1');
  await until('the web page', () => site.listening);
  try {
    plan(
      `open "http://127.0.0.1:${(site.address() as AddressInfo).port}/"`,
      (find) => `click ${find('edit', 'Message')}\npress ctrl+a\ntype "See you at six. 여섯 시에 봐요."`,
      (find) => `click ${find('button', 'Send')}`,
    );
    await ask('Open the page and write to them that we meet at six');
    console.log('the question:', await answer('Don’t'));
    await toldThat(/\nperson: no, not that \(/);
    assert.deepEqual(sent, [], 'nothing leaves without a yes');
    await atRest();

    plan((find) => `click ${find('button', 'Send')}`);
    await ask('Send it now');
    await answer('Allow');
    await toldThat(/\nin front: "Thank you/);
    assert.deepEqual(sent, ['See you at six. 여섯 시에 봐요.']);
    await atRest();
  } finally {
    site.close();
    site.closeAllConnections();
  }
});

test('a file goes to the bin only after a yes, and the question names it', async () => {
  const files = path.join(folder, 'Lists');
  mkdirSync(files);
  for (const name of ['old list.txt', 'new list.txt']) writeFileSync(path.join(files, name), name);
  plan(`open "${files.replaceAll('\\', '\\\\')}"`, (find) => `click ${find('list item', 'old list')}\npress delete`);
  await ask('Open the folder with the lists and delete the old one');
  const question = await answer('Don’t');
  console.log('the question:', question);
  assert.match(question, /old list/);
  await atRest();
  assert.ok(existsSync(path.join(files, 'old list.txt')), 'nothing is deleted without a yes');

  plan((find) => `click ${find('list item', 'old list')}\npress delete`);
  await ask('Now delete it');
  await answer('Allow');
  await until('the file is gone', () => !existsSync(path.join(files, 'old list.txt')));
  assert.ok(existsSync(path.join(files, 'new list.txt')));
  await atRest();
});
