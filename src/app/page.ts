/** Opens one of our own pages, locked down: no Node inside, no way to go elsewhere, one line to talk over. */

import { fileURLToPath } from 'node:url';
import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';

/** What a page sees as `window.bridge`. */
export interface Bridge<FromApp, ToApp> {
  send(message: ToApp): void;
  listen(handler: (message: FromApp) => void): void;
}

export interface Page<FromApp, ToApp> {
  readonly window: BrowserWindow;
  /** Resolves when the page listens. */
  readonly ready: Promise<void>;
  /** Waits until the page listens, so nothing gets lost. */
  send(message: FromApp): void;
  listen(handler: (message: ToApp) => void): void;
  /** The page ended by itself. It is loaded again, but has forgotten what it was told. */
  onForgot(listener: () => void): void;
}

/** A page that ends this soon after it was there will not do better the next time. */
const TOO_SOON_MS = 10_000;

export function openPage<FromApp, ToApp>(file: URL, options: BrowserWindowConstructorOptions & { language?: string }): Page<FromApp, ToApp> {
  const { language, ...rest } = options;
  const window = new BrowserWindow({
    ...rest,
    webPreferences: {
      ...rest.webPreferences,
      preload: fileURLToPath(new URL('./bridge.cjs', import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  const { webContents } = window;
  window.setMenu(null);
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => event.preventDefault());

  const open = (): Promise<void> => window.loadFile(fileURLToPath(file), language ? { query: { language } } : {});
  /** Null while it loads. */
  let loadedAt: number | null = null;
  const load = async (): Promise<void> => {
    // Its process may end while it loads, when the computer has too much to do. That deserves a second try.
    await open().catch((error: unknown) => { if (window.isDestroyed()) throw error; return open(); });
    loadedAt = performance.now();
  };
  const listeners: Array<() => void> = [];
  let ready = load();
  // Whoever needs the page waits for it and hears of the failure there.
  ready.catch(() => {});
  webContents.on('render-process-gone', (_event, { reason }) => {
    if (loadedAt === null || window.isDestroyed()) return;
    const tooSoon = performance.now() - loadedAt < TOO_SOON_MS;
    loadedAt = null;
    ready = tooSoon ? Promise.reject(new Error(`A page of OpenDive keeps ending (${reason}).`)) : load();
    ready.catch(() => {});
    for (const listener of listeners) listener();
  });

  return {
    window,
    get ready() { return ready; },
    send: (message) => { ready.then(() => { if (!window.isDestroyed()) webContents.send('bridge', message); }, () => {}); },
    // The page may still have something to say when its window is gone.
    listen: (handler) => { webContents.ipc.on('bridge', (_event, message: ToApp) => { if (!window.isDestroyed()) handler(message); }); },
    onForgot: (listener) => { listeners.push(listener); },
  };
}
