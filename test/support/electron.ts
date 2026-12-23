/**
 * As much of Electron as the settings and the eyes need, and pages that nobody
 * sees. With it their own side can be tested in a moment and without a window.
 * The pages themselves are tested in app.test.ts, in the real one.
 */

import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';

class FakeWindow extends EventEmitter {
  readonly log: string[] = [];
  readonly webContents = Object.assign(new EventEmitter(), {
    executeJavaScript: async (): Promise<void> => { if (this.isGone) throw new Error('Object has been destroyed'); },
    forcefullyCrashRenderer: (): void => { this.log.push('ended'); setImmediate(() => this.webContents.emit('render-process-gone')); },
  });
  private isGone = false;
  show(): void { this.log.push('show'); }
  hide(): void { this.log.push('hide'); }
  focus(): void {}
  close(): void {
    let isHeld = false;
    this.emit('close', { preventDefault: () => { isHeld = true; } });
    if (!isHeld) this.destroy();
  }
  destroy(): void { this.isGone = true; this.emit('closed'); }
  isDestroyed(): boolean { return this.isGone; }
  setContentProtection(on: boolean): void { this.log.push(on ? 'left out of pictures' : 'may be in pictures'); }
}

/** A page as the app knows it. The test answers in its place. */
export class FakePage {
  readonly file: string;
  readonly window = new FakeWindow();
  readonly ready = Promise.resolve();
  readonly sent: any[] = [];
  /** Hears whatever the app sends to the page. */
  onSent: (message: any) => void = () => {};
  /** Says something in the name of the page. */
  say: (message: any) => void = () => {};
  constructor(file: string) { this.file = file; }
  send(message: unknown): void { this.sent.push(message); this.onSent(message); }
  listen(handler: (message: any) => void): void { this.say = handler; }
  onForgot(): void {}
}

/** All pages that were opened, the newest one last. */
export const pages: FakePage[] = [];
export function openPage(file: URL): FakePage {
  const page = new FakePage(file.pathname);
  pages.push(page);
  return page;
}

export const nativeTheme = { shouldUseDarkColors: false };
/** Addresses that were handed to the person's own browser. */
export const visited: string[] = [];
export const shell = { openExternal: async (url: string): Promise<void> => { visited.push(url); } };

interface Rect { x: number; y: number; width: number; height: number }
/** The displays of the computer, the main one first. One unit is one pixel. */
export const displays: Array<{ id: number; bounds: Rect; scaleFactor: number }> = [];
export const screen = Object.assign(new EventEmitter(), {
  getPrimaryDisplay: () => displays[0]!,
  getAllDisplays: () => displays,
  getDisplayMatching: ({ x }: Rect) => displays.find(({ bounds }) => x >= bounds.x && x < bounds.x + bounds.width)!,
  dipToScreenRect: (_window: null, rect: Rect) => rect,
  screenToDipRect: (_window: null, rect: Rect) => rect,
});
export const session = { fromPartition: () => ({ setPermissionRequestHandler(): void {}, setDisplayMediaRequestHandler(): void {} }) };
/** What Electron says of the screens. Their numbers are empty when it does not know which display they belong to. */
export const screens = [{ display_id: '1' }, { display_id: '2' }];
export const desktopCapturer = { getSources: async () => [...screens] };
export const BrowserWindow = null;

/** From here on, whoever imports Electron or opens a page gets this file. */
export function takeItsPlace(): void {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron') return { url: import.meta.url, shortCircuit: true };
      const found = next(specifier, context);
      return found.url.endsWith('/src/app/page.ts') ? { ...found, url: import.meta.url } : found;
    },
  });
}
