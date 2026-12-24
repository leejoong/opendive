/**
 * Runs inside Electron, started by app.ts next to it: the whole app, in a box.
 * None of its windows ever appears, it takes no shortcut, puts no icon into the
 * task bar, and has no hands that could reach the real desktop. Everything else
 * is the app as it is.
 */

import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, globalShortcut, safeStorage, type Menu } from 'electron';
import type { Desk } from '../../src/app/desks.ts';
import { realClock } from '../../src/core/clock.ts';
import type { AppQuestion, Part } from './app.ts';
import { FakeBody } from './fakes.ts';

const [folder, settings, ...flags] = process.argv.slice(2) as [string, string, ...string[]];
const main = path.join(import.meta.dirname, '../../dist/app/main.js');

mkdirSync(folder, { recursive: true });
writeFileSync(path.join(folder, 'settings.json'), settings);
app.setPath('userData', folder);
// It beeps, and the microphone of this computer stays closed.
app.commandLine.appendSwitch('use-fake-device-for-media-stream');

// ───────────────────────────── the box ─────────────────────────────

/** The windows that a person would see now. */
const shown = new WeakSet<BrowserWindow>();
const usable = (window: BrowserWindow): void => { if (window.isDestroyed()) throw new TypeError('Object has been destroyed'); };

function appear(this: BrowserWindow): void {
  usable(this);
  if (shown.has(this)) return;
  shown.add(this);
  this.emit('show');
}
Object.assign(BrowserWindow.prototype, {
  show: appear,
  showInactive: appear,
  hide(this: BrowserWindow) { usable(this); if (shown.delete(this)) this.emit('hide'); },
  isVisible(this: BrowserWindow) { usable(this); return shown.has(this); },
  focus(this: BrowserWindow) { usable(this); },
} satisfies Partial<BrowserWindow>);
globalShortcut.register = () => true;
// Only Windows locks a key away without a word. A Mac may ask its owner, and Linux has no lock without a wallet.
if (process.platform !== 'win32') {
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text).reverse(),
    decryptString: (locked) => Buffer.from(locked).reverse().toString(),
  } satisfies Partial<typeof safeStorage>);
}

const report = (message: object): void => { process.send?.(message); };
const fail = (error: unknown): void => report({ trouble: String((error as Error)?.stack ?? error) });
dialog.showErrorBox = (_title, text) => fail(text);
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

const box = globalThis as unknown as { trayMenu: Menu; madeUpDesk: () => Promise<Desk> };
/** What the app gets instead of the real thing. */
const MADE_UP: Record<string, string> = {
  // An icon in the task bar is there as soon as it is made. This one only remembers its menu.
  electron: "export * from 'electron';\nexport class Tray { setImage() {} setToolTip() {} on() {} setContextMenu(menu) { globalThis.trayMenu = menu; } }",
  './desks.js': "export { practiceDesk } from './desks.js';\nexport const windowsDesk = () => globalThis.madeUpDesk();",
};
const mainUrl = pathToFileURL(main).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === mainUrl && specifier in MADE_UP) return { url: `box:${specifier}`, format: 'module', shortCircuit: true };
    return next(specifier, context.parentURL?.startsWith('box:') ? { ...context, parentURL: specifier === 'electron' ? import.meta.url : mainUrl } : context);
  },
  load(url, context, next) {
    if (!url.startsWith('box:')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: MADE_UP[url.slice('box:'.length)]! };
  },
});

/** How often the app got hands, whether new ones are on their way, and what it does when they end. */
const hands = { opened: 0, areComing: false, end: (): void => {} };
/** The window in front, and all that the app has brought there. */
const front = { window: 1, brought: [] as number[] };
let onTalk = (_down: boolean): void => {};
/** The real desktop, but one that only exists in memory. */
box.madeUpDesk = async () => {
  hands.areComing = true;
  // The real ones end together with the app, and whoever is still waiting for them hears that they failed.
  await Promise.race([realClock.sleep(300), once(app, 'quit').then(() => { throw new Error('the hands ended'); })]);
  hands.areComing = false;
  hands.opened++;
  return {
    real: true, body: new FakeBody(realClock), wake: () => {}, apps: () => [], openApps: async () => ['editor.exe'],
    front: async () => front.window, bringForward: async (window) => { front.brought.push(window); },
    onArea: (listener) => listener({ x: 0, y: 0, width: 1280, height: 720 }), apply: async () => true, onTalk: (listener) => { onTalk = listener; },
    onClosed: (listener) => { hands.end = listener; }, close: async () => {},
  };
};

/** So that nobody has to wait for what only counts after a while. */
let ahead = 0;
const now = performance.now.bind(performance);
performance.now = () => now() + ahead;

// ───────────────────────────── what the test asks for ─────────────────────────────

const windowOf = (part: Part): BrowserWindow | undefined =>
  BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes(`/ui/${part}/`));

/** Keys reach a page only while it has the focus. This tells it so without giving it any. */
async function withFocus({ webContents }: BrowserWindow): Promise<void> {
  if (webContents.debugger.isAttached()) return;
  webContents.debugger.attach('1.3');
  await webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
}

const answers = {
  isShown: (part: Part) => { const window = windowOf(part); return window !== undefined && shown.has(window); },
  page: (part: Part, code: string) => windowOf(part)?.webContents.executeJavaScript(code),
  async type(part: Part, text: string, withEnter = false) {
    const window = windowOf(part)!;
    await withFocus(window);
    await window.webContents.insertText(text);
    if (!withEnter) return;
    for (const type of ['keyDown', 'char', 'keyUp'] as const) window.webContents.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
  },
  async press(part: Part, selector: string) {
    const window = windowOf(part)!;
    await withFocus(window);
    const at = await window.webContents.executeJavaScript(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      target.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = target.getBoundingClientRect();
      window.isPressed = new Promise((done) => { addEventListener('mouseup', () => setTimeout(done), { once: true, capture: true }); });
      return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
    })()`) as { x: number; y: number };
    for (const type of ['mouseDown', 'mouseUp'] as const) window.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
    // Text takes another way into the page than a press, and could be there first.
    await window.webContents.executeJavaScript('window.isPressed');
  },
  /** What Alt+F4 and the cross in the corner do. */
  closeWindow: (part: Part) => windowOf(part)?.close(),
  menu: (index: number) => box.trayMenu.items[index]!.click(),
  hands: () => hands.opened,
  handsComing: () => hands.areComing,
  endHands: () => hands.end(),
  talk: (down: boolean) => onTalk(down),
  goTo: (window: number) => { front.window = window; },
  brought: () => front.brought,
  later: (ms: number) => { ahead += ms; },
  spelling: () => BrowserWindow.getAllWindows().flatMap(({ webContents }) => webContents.session.getSpellCheckerLanguages()),
  again: (flags: string[]) => { app.emit('second-instance', {}, [process.argv[0]!, main, ...flags]); },
  /** As often as an impatient person clicks. */
  quit: (times: number) => { for (let i = 0; i < times; i++) app.quit(); },
} satisfies Record<AppQuestion['call'], (...args: any[]) => unknown>;

process.on('message', async ({ id, call, args }: AppQuestion) => {
  try {
    report({ id, value: await (answers[call] as (...args: unknown[]) => unknown)(...args) });
  } catch (error) {
    report({ id, error: String(error) });
  }
});
// Without the test process nobody would ever end this one.
process.on('disconnect', () => app.exit());

process.argv = [process.argv[0]!, main, ...flags];
await import(pathToFileURL(main).href);
