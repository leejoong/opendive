/**
 * Runs inside Electron, started by app.ts next to it: the whole app, in a box.
 * None of its windows ever appears, it takes no shortcut and puts no icon into
 * the task bar. Everything else is the app as it is.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, globalShortcut, type Menu } from 'electron';
import type { AppQuestion, Part } from './app.ts';

const [folder, settings, ...flags] = process.argv.slice(2) as [string, string, ...string[]];
const main = path.join(import.meta.dirname, '../../dist/app/main.js');

mkdirSync(folder, { recursive: true });
writeFileSync(path.join(folder, 'settings.json'), settings);
app.setPath('userData', folder);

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

const report = (message: object): void => { process.send?.(message); };
const fail = (error: unknown): void => report({ trouble: String((error as Error)?.stack ?? error) });
dialog.showErrorBox = (_title, text) => fail(text);
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

/** An icon in the task bar is there as soon as it is made, so the app gets one that only remembers its menu. */
const box = globalThis as unknown as { trayMenu: Menu };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron' && context.parentURL === pathToFileURL(main).href) return { url: 'box:electron', format: 'module', shortCircuit: true };
    return next(specifier, context.parentURL === 'box:electron' ? { ...context, parentURL: import.meta.url } : context);
  },
  load(url, context, next) {
    if (url !== 'box:electron') return next(url, context);
    const source = "export * from 'electron';\nexport class Tray { setImage() {} setToolTip() {} on() {} setContextMenu(menu) { globalThis.trayMenu = menu; } }";
    return { format: 'module', shortCircuit: true, source };
  },
});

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
      return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
    })()`) as { x: number; y: number };
    for (const type of ['mouseDown', 'mouseUp'] as const) window.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
  },
  /** What Alt+F4 and the cross in the corner do. */
  closeWindow: (part: Part) => windowOf(part)?.close(),
  menu: (index: number) => box.trayMenu.items[index]!.click(),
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
