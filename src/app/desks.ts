/**
 * Where OpenDive works: on the real desktop, or on the practice desk. The rest
 * of the app does not have to know which.
 */

import { globalShortcut, screen, type Rectangle } from 'electron';
import { openPractice } from '../body/practice.ts';
import type { Body, Language } from '../core/types.ts';
import type { Modifier } from '../core/watcher.ts';
import type { Settings } from './store.ts';

export interface Desk {
  /** False on the practice desk. */
  readonly real: boolean;
  readonly body: Body;
  /** Opens the eyes early, because that takes a second. */
  wake(): void;
  /** Names of the apps that can be opened. */
  apps(): readonly string[];
  /** Program names of what is open. */
  openApps(): Promise<string[]>;
  /** Number of the window that has the keyboard, and the way to give it back. */
  front(): Promise<number>;
  bringForward(window: number): Promise<unknown>;
  /** Where the overlay has to lie. Called at once, and again whenever that changes. */
  onArea(listener: (area: Rectangle) => void): void;
  /** Resolves with false when the talk shortcut belongs to another program. */
  apply(settings: Settings): Promise<boolean>;
  /** The shortcut went down or up. A desk that only learns of the press reports both at once. */
  onTalk(listener: (down: boolean) => void): void;
  /** The person closed it themselves, or its hands ended. */
  onClosed(listener: () => void): void;
  close(): Promise<void>;
}

export async function windowsDesk(settings: Settings): Promise<Desk> {
  // Loaded only here: on other systems the file cannot even be read.
  const { WindowsBody } = await import('../body/windows/body.ts');
  const { VK } = await import('../body/windows/input.ts');
  const body = await WindowsBody.start({ pace: settings.pace, hidden: new Set(settings.hidden) });
  let names: string[] = [];
  void body.appList().then((apps) => { names = apps.map(({ name }) => name); });
  return {
    real: true,
    body,
    wake: () => void body.wake().catch(() => {}),
    apps: () => names,
    openApps: () => body.openApps(),
    front: () => body.frontWindow(),
    bringForward: (window) => body.bringForward(window),
    onArea: (listener) => {
      listener(body.display.bounds);
      body.onDisplay((display) => listener(display.bounds));
    },
    async apply({ pace, hidden, talk }) {
      const mods = talk.slice(0, -1) as Modifier[];
      const [free] = await Promise.all([body.setTalk({ mods, vk: VK[talk.at(-1)!]! }), body.setPace(pace), body.setHidden(new Set(hidden))]);
      return free;
    },
    onTalk: (listener) => void body.onSignal((signal) => { if (signal.type === 'talk') listener(signal.down); }),
    onClosed: (listener) => { body.onEnd = listener; },
    close: () => body.close(),
  };
}

export async function practiceDesk(language: Language): Promise<Desk> {
  const body = await openPractice({ visible: true, language });
  const { window } = body;
  // Low on the screen, so that the bar has room above it.
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const size = window.getBounds();
  window.setPosition(Math.round(x + (width - size.width) / 2), y + height - size.height);
  let onTalk: (down: boolean) => void = () => {};
  return {
    real: false,
    body,
    wake: () => {},
    apps: () => [],
    openApps: async () => [],
    front: async () => 0,
    bringForward: async (bar) => { if (bar === 0 && !window.isDestroyed()) window.focus(); },
    onArea: (listener) => {
      const tell = (): void => listener(window.getContentBounds());
      tell();
      window.on('move', tell);
    },
    async apply({ talk }) {
      globalShortcut.unregisterAll();
      const keys = talk.map((key) => (key === 'win' ? 'super' : key)).join('+');
      try {
        return globalShortcut.register(keys, () => { onTalk(true); onTalk(false); });
      } catch {
        return false; // Electron does not know the name of every key.
      }
    },
    onTalk: (listener) => { onTalk = listener; },
    onClosed: (listener) => { window.on('closed', listener); },
    async close() {
      globalShortcut.unregisterAll();
      await body.close();
    },
  };
}
