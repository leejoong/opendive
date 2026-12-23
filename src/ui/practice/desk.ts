/**
 * The practice desk: a make-believe computer on one page, where nothing can go
 * wrong. It offers `window.desk` to the program that shows it.
 */

import { languageFor } from '../../core/i18n.ts';
import { calculator } from './calculator.ts';
import { files } from './files.ts';
import { mail } from './mail.ts';
import { notes } from './notes.ts';
import { readElements, readFocus, readUnder, type Described } from './reading.ts';
import { settings } from './settings.ts';
import { shop } from './shop.ts';
import { Desk, chordOf } from './windows.ts';
import type { AppName, DeskState, Setup } from './world.ts';

export interface DeskPage {
  /** The true state, whatever the screen shows. */
  state(): DeskState;
  /** Puts everything back to the beginning. */
  reset(setup?: Setup): void;
  /** Opens an app by its name. False when there is none. */
  open(name: string): boolean;
  /** Names of the apps, as the task bar shows them. */
  apps(): string[];
  /** What is to be seen and pressed right now, and with texts also what is only there to be read. */
  elements(withTexts?: boolean): Described[];
  front(): { app: string; title: string; focus: Described | null };
  under(x: number, y: number): Described | null;
  /** The window at this place, when it is not the one in front. */
  behind(x: number, y: number): { app: string; title: string } | null;
}

declare global {
  interface Window { desk: DeskPage }
}

const language = languageFor(new URLSearchParams(location.search).get('language'));
const desk = new Desk(language, { notes, mail, files, settings, shop, calculator });
const { words } = desk;
document.documentElement.lang = language;
document.title = words.title;

window.desk = {
  state: () => desk.state(),
  reset: (setup) => { copied = ''; desk.reset(setup); },
  open: (name) => {
    const wanted = name.trim().toLowerCase();
    const app = (Object.keys(words.apps) as AppName[]).find((key) => key === wanted || words.apps[key].toLowerCase() === wanted);
    if (app) desk.open(app);
    return app !== undefined;
  },
  apps: () => Object.values(words.apps),
  elements: (withTexts = false) => readElements(desk.layers, withTexts),
  front: () => ({ app: desk.front?.app ?? 'desktop', title: desk.front?.title ?? words.desktop, focus: readFocus() }),
  under: readUnder,
  behind: (x, y) => {
    const window = desk.windowAt(document.elementFromPoint(x * innerWidth, y * innerHeight));
    return window && window !== desk.front ? { app: window.app, title: window.title } : null;
  },
};

// ───────────────────────────── the clipboard ─────────────────────────────

/** The desk copies and pastes among its own windows. The clipboard of the person is neither read nor changed. */
let copied = '';

const CLIPBOARD_KEYS: Readonly<Record<string, 'copy' | 'cut' | 'paste'>> = {
  'ctrl+c': 'copy', 'ctrl+insert': 'copy', 'ctrl+x': 'cut', 'shift+delete': 'cut',
  'ctrl+v': 'paste', 'ctrl+shift+v': 'paste', 'shift+insert': 'paste',
};

document.addEventListener('keydown', (event) => {
  // The browser of a Mac does not know this chord, but the desk is the same everywhere.
  if (chordOf(event) === 'ctrl+a') {
    event.preventDefault();
    document.execCommand('selectAll');
  }
  const action = CLIPBOARD_KEYS[chordOf(event)];
  if (!action) return;
  event.preventDefault();
  const at = document.activeElement;
  const field = (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.selectionStart !== null ? at : null;
  const [start, end] = [field?.selectionStart ?? 0, field?.selectionEnd ?? 0];

  if (action !== 'paste') {
    const chosen = field ? field.value.slice(start, end) : String(getSelection());
    if (chosen === '' || field?.type === 'password') return;
    copied = chosen;
  }
  if (!field || action === 'copy') return;
  field.setRangeText(action === 'cut' ? '' : copied, start, end, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

// ───────────────────────────── what a browser does by itself ─────────────────────────────

// A computer has no browser menu, and dragging text out of the page would grab the real mouse.
for (const type of ['contextmenu', 'dragstart', 'drop', 'dragover']) document.addEventListener(type, (event) => event.preventDefault());
