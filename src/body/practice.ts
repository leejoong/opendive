/**
 * A body for the practice desk: a page in a window of its own. The mouse and
 * the keys are events sent into that page, so nobody's real mouse ever moves.
 *
 * The desk cannot tell the person's hand from ours, so there is no takeover
 * here. That does no harm: nothing on this desk is real.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, screen, type NativeImage } from 'electron';
import { tryAgain } from '../core/again.ts';
import {
  BodyError, type Body, type Button, type Deed, type Element, type Fingerprint, type Frame, type Language, type Scene, type Spot,
} from '../core/types.ts';
import type { Described } from '../ui/practice/reading.ts';
import type { DeskState, Setup } from '../ui/practice/world.ts';

export interface PracticeBody extends Body {
  readonly window: BrowserWindow;
  /** What is really true on the desk, whatever the picture shows. */
  state(): Promise<DeskState>;
  /** Puts the desk back to its beginning. */
  reset(setup?: Setup): Promise<void>;
}

const PAGE = fileURLToPath(new URL('../ui/practice/index.html', import.meta.url));

/** The desk is laid out for this size. A smaller window shows it smaller. */
const WIDTH = 1280;
const HEIGHT = 720;

const PRINT = { width: 160, height: 90 };
const JPEG_QUALITY = 82;

/** A visible pointer glides, so that a person can follow it. Nobody watches a hidden desk. */
const GLIDE_MS = 240;
const PRESS_MS = 12;
const DRAG_STEPS = 12;
const TYPING_BATCH = 8;
/** One turn of the wheel, in pixels. */
const NOTCH = 100;
/**
 * Turns of the wheel within half a second are one gesture to the browser, and
 * one that began at the end of a list moves nothing any more. On a busy
 * computer it notices late that the gesture is over.
 */
const GESTURE_MS = 800;
const FRAME_MS = 60;
/** A computer with a lot to do may need a while until it draws a window that has just been opened. */
const PICTURE_MS = 20_000;

export async function openPractice(options: { visible: boolean; language: Language }): Promise<PracticeBody> {
  const { visible, language } = options;
  const { width, height } = visible ? sizeOnScreen() : { width: WIDTH, height: HEIGHT };
  const window = new BrowserWindow({
    width,
    height,
    show: false,
    useContentSize: true,
    resizable: false,
    fullscreenable: false,
    webPreferences: {
      offscreen: visible ? false : { deviceScaleFactor: 1 },
      // Without "persist:" it lives in memory only. Pages of one partition share their zoom, so each size has its own.
      partition: `practice ${width}`,
      sandbox: true,
      contextIsolation: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  // With a menu come its shortcuts, and ctrl+r would reload the desk in the middle of the work.
  window.removeMenu();
  // The page has grown by the height of the menu.
  window.setContentSize(width, height);
  const page = window.webContents;
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.on('will-navigate', (event) => event.preventDefault());
  const open = (): Promise<void> => window.loadFile(PAGE, { query: { language } });
  // Its process may end while it loads, when the computer has too much to do.
  await tryAgain(open, () => window.isDestroyed());

  // The keyboard works on the desk also while another window is the active one, or none is.
  page.debugger.attach('1.3');
  await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (visible) {
    page.setZoomFactor(width / WIDTH);
    placeLow(window);
    window.show();
  }
  return new Practice(window, visible ? GLIDE_MS : 0);
}

function sizeOnScreen(): { width: number; height: number } {
  const room = screen.getPrimaryDisplay().workAreaSize;
  const scale = Math.min(1, (room.width - 40) / WIDTH, (room.height - 80) / HEIGHT);
  return { width: Math.round(WIDTH * scale), height: Math.round(HEIGHT * scale) };
}

/** Low on the screen, so that the bar of OpenDive has room above the window. */
function placeLow(window: BrowserWindow): void {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const size = window.getBounds();
  window.setPosition(Math.round(x + (width - size.width) / 2), y + height - size.height);
}

class Practice implements PracticeBody {
  readonly kind = 'practice';
  readonly window: BrowserWindow;

  private readonly glideMs: number;
  /** Rejects when the window goes away, so that no question to the page waits for ever. */
  private readonly gone: Promise<never>;
  private pointer = { x: 0, y: 0 };
  private readonly held = { keys: new Set<string>(), buttons: new Set<Button>() };
  private lastWheel = { direction: '', at: -Infinity };
  private frames = 0;
  /** Raised by letGo(): whatever was running is over. */
  private cuts = 0;

  constructor(window: BrowserWindow, glideMs: number) {
    this.window = window;
    this.glideMs = glideMs;
    this.gone = new Promise((_, reject) => {
      window.once('closed', () => reject(new BodyError('blocked', 'the practice window is closed')));
    });
    this.gone.catch(() => {});
    // Without its page the window shows nothing and never answers.
    window.webContents.once('render-process-gone', () => setImmediate(() => { if (!window.isDestroyed()) window.destroy(); }));
  }

  // ───────────── seeing ─────────────

  async look(): Promise<Frame> {
    await this.nextFrame();
    const at = performance.now();
    const image = await this.capture();
    const picture = image.getSize().width === WIDTH ? image : image.resize({ width: WIDTH, height: HEIGHT, quality: 'best' });
    return {
      id: ++this.frames,
      at,
      picture: { mime: 'image/jpeg', data: picture.toJPEG(JPEG_QUALITY), ...picture.getSize() },
      print: printOf(image),
      covered: [],
    };
  }

  async glance(): Promise<Fingerprint> {
    return printOf(await this.capture());
  }

  async front(): Promise<Scene> {
    const { app, title, focus } = await this.ask<{ app: string; title: string; focus: Described | null }>('desk.front()');
    return { app, title, elevated: false, focus: focus && { id: 0, ...focus }, elements: [], complete: false };
  }

  async read(budgetMs: number, withTexts = false): Promise<Scene> {
    const scene = await this.front();
    const found = await Promise.race([this.ask<Described[]>(`desk.elements(${withTexts})`), sleep(budgetMs, null, { ref: false })]);
    if (!found) return scene;
    return { ...scene, elements: found.map((element, i) => ({ id: i + 1, ...element })), complete: true };
  }

  async under(at: Spot): Promise<Element | null> {
    const found = await this.ask<Described | null>(`desk.under(${at.x}, ${at.y})`);
    return found && { id: 0, ...found };
  }

  async behind(at: Spot): ReturnType<Body['behind']> {
    const found = await this.ask<{ app: string; title: string } | null>(`desk.behind(${at.x}, ${at.y})`);
    return found && { ...found, elevated: false };
  }

  state(): Promise<DeskState> {
    return this.ask('desk.state()');
  }

  async reset(setup: Setup = {}): Promise<void> {
    this.letGo();
    await this.ask(`desk.reset(${JSON.stringify(setup)})`);
    await this.nextFrame();
  }

  private ask<T>(code: string): Promise<T> {
    if (this.window.isDestroyed()) return this.gone;
    const page = this.window.webContents;
    const answer = (page.executeJavaScript(code) as Promise<T>).catch((error: unknown) => {
      if (page.isDestroyed() || page.isCrashed()) return this.gone;
      throw error;
    });
    return Promise.race([answer, this.gone]);
  }

  /**
   * Input reaches a page with its next frame at the latest, and is drawn in the one after.
   * A window nobody can see, such as a minimised one, only draws while its picture is taken.
   */
  private async nextFrame(): Promise<void> {
    const drawn = this.ask<true>('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    for (let attempt = 0; attempt < 10; attempt++) {
      if (await Promise.race([drawn, sleep(FRAME_MS, false)])) return;
      await this.capture();
    }
  }

  /** The first pictures after opening can fail or be empty. */
  private async capture(): Promise<NativeImage> {
    for (const start = performance.now(); performance.now() - start < PICTURE_MS; await sleep(30)) {
      if (this.window.isDestroyed()) return this.gone;
      const image = await Promise.race([this.window.webContents.capturePage().catch(() => null), this.gone]);
      if (image && !image.isEmpty()) return image;
    }
    throw new BodyError('blocked', 'the practice window gives no picture');
  }

  // ───────────── acting ─────────────

  async act(deed: Deed): Promise<void> {
    const cuts = this.cuts;
    const check = (): void => {
      if (this.cuts !== cuts) throw new BodyError('paused', 'cut short');
      if (this.window.isDestroyed()) throw new BodyError('blocked', 'the practice window is closed');
    };
    check();
    try {
      await this.perform(deed, check);
      check();
    } finally {
      this.release();
    }
    await this.nextFrame();
  }

  letGo(): void {
    this.cuts++;
    this.release();
  }

  private release(): void {
    if (!this.window.isDestroyed()) {
      for (const button of this.held.buttons) this.mouse('mouseUp', button);
      for (const key of this.held.keys) this.key(key, false);
    }
    this.held.buttons.clear();
    this.held.keys.clear();
  }

  private async perform(deed: Deed, check: () => void): Promise<void> {
    switch (deed.do) {
      case 'move':
        await this.travel(deed.at, check);
        return;

      case 'click':
        await this.travel(deed.at, check);
        for (const mod of deed.mods) this.key(mod, true);
        for (let count = 1; count <= deed.count; count++) {
          check();
          this.mouse('mouseDown', deed.button, count);
          await sleep(PRESS_MS);
          if (this.held.buttons.has(deed.button)) this.mouse('mouseUp', deed.button, count);
        }
        return;

      case 'drag': {
        await this.travel(deed.from, check);
        check();
        this.mouse('mouseDown', 'left');
        for (let i = 1; i <= DRAG_STEPS; i++) {
          await sleep(PRESS_MS);
          check();
          const part = i / DRAG_STEPS;
          this.moveTo({ x: deed.from.x + (deed.to.x - deed.from.x) * part, y: deed.from.y + (deed.to.y - deed.from.y) * part });
        }
        // Where a thing is dropped is decided by the last frame, so the page gets to see the pointer there.
        await this.nextFrame();
        return;
      }

      case 'scroll': {
        if (deed.at) await this.travel(deed.at, check);
        const [x, y] = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[deed.direction] as [number, number];
        if (deed.direction !== this.lastWheel.direction) await sleep(Math.max(0, this.lastWheel.at + GESTURE_MS - performance.now()));
        for (let i = 0; i < deed.notches; i++) {
          check();
          this.window.webContents.sendInputEvent({
            type: 'mouseWheel', ...this.pointer, deltaX: x * NOTCH, deltaY: y * NOTCH, wheelTicksX: x, wheelTicksY: y, canScroll: true,
            hasPreciseScrollingDeltas: true, // otherwise the list glides, and is somewhere else than it was seen
          });
          await sleep(PRESS_MS);
        }
        this.lastWheel = { direction: deed.direction, at: performance.now() };
        return;
      }

      case 'type':
        await this.type(deed.text, check);
        return;

      case 'press':
        for (const key of deed.keys) codeOf(key);
        for (const key of deed.keys) this.key(key, true);
        await sleep(PRESS_MS);
        for (const key of deed.keys.toReversed()) if (this.held.keys.has(key)) this.key(key, false);
        return;

      case 'open':
        if (await this.ask<boolean>(`desk.open(${JSON.stringify(deed.what)})`)) return;
        throw new BodyError('not-found', `there is no app called "${deed.what}" here, only ${(await this.ask<string[]>('desk.apps()')).join(', ')}`);
    }
  }

  /** Letters that a keyboard has go in as keys, so that they also reach things that are no text field. In a text field, Hangul and emoji go in as words. */
  private async type(text: string, check: () => void): Promise<void> {
    for (const line of text.replace(/\r\n?/g, '\n').split(/([\n\t])/)) {
      if (/^[\x20-\x7e\n\t]*$/.test(line)) {
        for (const [i, letter] of [...line].entries()) {
          if (i % TYPING_BATCH === 0) { check(); await sleep(4); }
          this.stroke(letter);
        }
      } else {
        // Words and keys reach the page on different ways, and must not overtake each other.
        await this.nextFrame();
        const page = this.window.webContents;
        const isField = (await this.front()).focus?.role === 'edit';
        for (const word of line.match(/\S+\s*|\s+/g) ?? []) {
          check();
          if (isField) await page.insertText(word);
          // A list hears single letters, and finds the row that begins with them.
          else for (const text of word) await page.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', text });
        }
      }
    }
  }

  private stroke(letter: string): void {
    const key = { '\n': 'enter', '\t': 'tab', ' ': 'space' }[letter] ?? letter;
    const modifiers = /[A-Z]/.test(letter) ? ['shift' as const] : [];
    const keyCode = codeOf(key);
    for (const type of ['keyDown', 'char', 'keyUp'] as const) this.window.webContents.sendInputEvent({ type, keyCode, modifiers });
  }

  private key(key: string, down: boolean): void {
    if (down) this.held.keys.add(key);
    else this.held.keys.delete(key);
    const page = this.window.webContents;
    const modifiers = this.modifiers();
    page.sendInputEvent({ type: down ? 'keyDown' : 'keyUp', keyCode: codeOf(key), modifiers });
    const writes = [...key].length === 1 || key === 'enter' || key === 'space';
    if (down && writes && !modifiers.some((mod) => mod !== 'shift')) {
      page.sendInputEvent({ type: 'char', keyCode: codeOf(modifiers.length > 0 ? key.toUpperCase() : key), modifiers });
    }
  }

  private modifiers(): Array<'ctrl' | 'alt' | 'shift' | 'meta'> {
    return (['ctrl', 'alt', 'shift', 'win'] as const).filter((mod) => this.held.keys.has(mod)).map((mod) => (mod === 'win' ? 'meta' : mod));
  }

  private mouse(type: 'mouseDown' | 'mouseUp' | 'mouseMove', button?: Button, clickCount = 1): void {
    if (button && type === 'mouseDown') this.held.buttons.add(button);
    if (button && type === 'mouseUp') this.held.buttons.delete(button);
    const pressed = [...this.held.buttons].map((held) => `${held}buttondown` as const);
    this.window.webContents.sendInputEvent({
      type, ...this.pointer, modifiers: [...this.modifiers(), ...pressed], ...(button ? { button, clickCount } : {}),
    });
  }

  private moveTo(spot: Spot): void {
    const [width, height] = this.window.getContentSize() as [number, number];
    const within = (part: number, size: number): number => Math.min(size - 1, Math.max(0, Math.round(part * size)));
    this.pointer = { x: within(spot.x, width), y: within(spot.y, height) };
    this.mouse('mouseMove');
  }

  private async travel(to: Spot, check: () => void): Promise<void> {
    const [width, height] = this.window.getContentSize() as [number, number];
    const from = { x: this.pointer.x / width, y: this.pointer.y / height };
    const start = performance.now();
    for (let part = 0; part < 1;) {
      check();
      part = this.glideMs === 0 ? 1 : Math.min(1, (performance.now() - start) / this.glideMs);
      const eased = 1 - (1 - part) ** 3;
      this.moveTo({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased });
      if (part < 1) await sleep(8);
    }
  }

  // ───────────── the rest ─────────────

  async arm(): Promise<void> {}

  onSignal(): () => void {
    return () => {};
  }

  async close(): Promise<void> {
    if (!this.window.isDestroyed()) this.window.destroy();
  }
}

/** Electron's names for the keys that are not single characters. */
const KEY_CODES: Readonly<Record<string, string>> = {
  enter: 'Enter', tab: 'Tab', esc: 'Escape', space: 'Space', backspace: 'Backspace', delete: 'Delete', insert: 'Insert',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  ctrl: 'Control', alt: 'Alt', shift: 'Shift', win: 'Meta',
};

function codeOf(key: string): string {
  const code = KEY_CODES[key] ?? (/^f\d+$/.test(key) ? key.toUpperCase() : key.length === 1 ? key : null);
  if (code === null) throw new BodyError('unsupported', `the practice desk has no key called "${key}"`);
  return code;
}

/** Small and grey, from the same pixels as the picture. */
function printOf(image: NativeImage): Fingerprint {
  const { width: cols, height: rows } = PRINT;
  const pixels = image.resize({ ...PRINT, quality: 'good' }).toBitmap();
  const luma = new Uint8Array(cols * rows);
  // Four bytes a pixel: blue, green, red, and one that is always full.
  for (let i = 0; i < luma.length; i++) luma[i] = (pixels[i * 4]! * 29 + pixels[i * 4 + 1]! * 150 + pixels[i * 4 + 2]! * 77) >> 8;
  return { cols, rows, luma };
}
