/** The desk itself: which windows are open, which one is in front, and where the keys go. */

import { button, make } from './parts.ts';
import { WORDS, type Words } from './words.ts';
import { NOW, newWorld, type AppName, type DeskFile, type DeskState, type Setup, type World } from './world.ts';
import type { Language } from '../../core/types.ts';

export interface App {
  /** Where its window opens. */
  place: { left: number; top: number; width: number; height: number };
  /** Fills a new window. */
  start(window: DeskWindow, desk: Desk): void;
}

/** What can hold the keyboard focus. A window itself holds it only when nothing in it does. */
const TAB_STOPS = 'button, input, textarea, select, [tabindex]:not(.window)';

export class DeskWindow {
  readonly app: AppName;
  readonly root: HTMLElement;
  readonly body = make('div', { class: 'body' });
  /** The element that gets the keyboard back when the window comes to the front again. */
  lastFocus: HTMLElement | null = null;

  // An app fills in what it needs of the following.
  /** Shortcuts while this window is in front, written like 'ctrl+s'. */
  shortcuts: Readonly<Record<string, () => void>> = {};
  /** Shows the world as it is now. */
  draw: () => void = () => {};
  openFile: (file: DeskFile) => void = () => {};
  /** Calls `close` when nothing stands against closing the window. */
  beforeClose: (close: () => void) => void = (close) => close();
  /** What this app adds to the state while it is open. */
  report: () => Partial<DeskState> = () => ({});

  private readonly name: string;
  private readonly heading: HTMLElement;
  private readonly status = make('p', { role: 'status' });

  constructor(app: AppName, words: Words, close: () => void) {
    this.app = app;
    this.name = words.apps[app];
    this.heading = make('h1', {}, this.name);
    this.root = make('section', { class: `window ${app}`, tabindex: '-1', 'aria-label': this.name },
      make('header', {}, this.heading, button(words.close, close, { tabindex: '-1', 'aria-label': words.closeApp(this.name) })),
      this.body, this.status);
    this.root.addEventListener('focusin', (event) => { this.lastFocus = event.target as HTMLElement; });
  }

  /** What the window shows, in front of the name of its app. */
  setTitle(shown: string): void {
    this.heading.textContent = `${shown} – ${this.name}`;
  }

  get title(): string {
    const question = this.dialog?.getAttribute('aria-label');
    return question ? `${question} – ${this.name}` : this.heading.textContent;
  }

  /** The question that lies over the window, if there is one. */
  get dialog(): HTMLElement | null {
    return this.root.querySelector<HTMLElement>('[role=dialog]');
  }

  /** A line at the lower edge about what just happened. */
  tell(text: string): void {
    this.status.textContent = text;
  }
}

export class Desk {
  readonly language: Language;
  readonly words: Words;
  world: World;

  private readonly apps: Readonly<Record<AppName, App>>;
  private readonly ground = make('main');
  private readonly bar: HTMLElement;
  private readonly clock = make('time');
  /** Open windows, the one in front last. */
  private windows: DeskWindow[] = [];

  constructor(language: Language, apps: Readonly<Record<AppName, App>>) {
    this.language = language;
    this.words = WORDS[language];
    this.world = newWorld(language);
    this.apps = apps;
    const names = Object.keys(apps) as AppName[];
    this.bar = make('nav', { 'aria-label': this.words.taskBar },
      ...names.map((app) => button(this.words.apps[app], () => this.open(app), { 'data-app': app })), this.clock);
    document.body.append(this.ground, this.bar);
    document.addEventListener('keydown', (event) => this.onKey(event));
    // In a real program, a click on a tool or between two buttons does not take the keyboard away from the text.
    document.addEventListener('mousedown', (event) => {
      const at = event.target as Element;
      if (at.closest('.tools button') || !at.closest(`${TAB_STOPS}, label, article`)) event.preventDefault();
    });
    this.drawBar();
  }

  get front(): DeskWindow | null {
    return this.windows.at(-1) ?? null;
  }

  windowAt(element: Element | null): DeskWindow | null {
    return this.windows.find(({ root }) => root.contains(element)) ?? null;
  }

  /** Everything that can hold something to press, from the top down. */
  get layers(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('.menu'), ...this.windows.map(({ root }) => root).reverse(), this.bar];
  }

  open(app: AppName, file?: DeskFile): void {
    let window = this.windows.find((open) => open.app === app);
    if (!window) {
      window = this.build(app);
      this.windows.push(window);
      this.ground.append(window.root);
      this.apps[app].start(window, this);
      window.draw();
    }
    this.toFront(window);
    if (file) window.openFile(file);
  }

  /** Something in the world is different: every open window shows it. */
  changed(): void {
    for (const window of this.windows) window.draw();
    this.drawBar();
  }

  close(window: DeskWindow): void {
    this.toFront(window);
    if (window.dialog) return;
    window.beforeClose(() => {
      window.root.remove();
      this.windows = this.windows.filter((open) => open !== window);
      if (this.front) this.toFront(this.front);
      else this.drawBar();
    });
  }

  reset(setup: Setup = {}): void {
    for (const layer of this.layers) if (layer !== this.bar) layer.remove();
    this.windows = [];
    this.world = newWorld(this.language);
    for (const app of setup.open ?? []) this.open(app);
    this.drawBar();
  }

  state(): DeskState {
    const closed = { calculator: null, note: null, draft: null, passwordLength: 0 };
    const open = this.windows.map(({ app }) => app);
    return structuredClone(Object.assign({ ...this.world, open, ...closed }, ...this.windows.map((window) => window.report())));
  }

  private build(app: AppName): DeskWindow {
    const window = new DeskWindow(app, this.words, () => this.close(window));
    const { root } = window;
    for (const [side, pixels] of Object.entries(this.apps[app].place)) root.style.setProperty(side, `${pixels}px`);
    root.addEventListener('pointerdown', () => this.toFront(window), { capture: true });
    root.querySelector('header')!.addEventListener('pointerdown', (event) => {
      if (event.button === 0 && !(event.target as Element).closest('button')) this.carry(root, event);
    });
    return window;
  }

  private toFront(window: DeskWindow): void {
    if (this.front !== window) this.windows = [...this.windows.filter((open) => open !== window), window];
    this.windows.forEach(({ root }, i) => {
      root.style.zIndex = String(i + 1);
      root.classList.toggle('front', root === window.root);
    });
    if (!window.root.contains(document.activeElement)) (window.lastFocus?.isConnected ? window.lastFocus : window.root).focus();
    this.drawBar();
  }

  /** Moves a window with the mouse. Its title always stays within reach. */
  private carry(root: HTMLElement, from: PointerEvent): void {
    const start = { left: root.offsetLeft, top: root.offsetTop };
    const header = from.currentTarget as HTMLElement;
    const move = (event: PointerEvent): void => {
      const within = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
      root.style.left = `${within(start.left + event.clientX - from.clientX, 120 - root.offsetWidth, innerWidth - 120)}px`;
      root.style.top = `${within(start.top + event.clientY - from.clientY, 0, this.ground.offsetHeight - header.offsetHeight)}px`;
    };
    header.setPointerCapture(from.pointerId);
    header.addEventListener('pointermove', move);
    header.addEventListener('lostpointercapture', () => header.removeEventListener('pointermove', move), { once: true });
  }

  private onKey(event: KeyboardEvent): void {
    const window = this.front;
    if (document.querySelector('.menu')) {
      if (event.key === 'Tab') event.preventDefault();
      return;
    }
    const keys = chordOf(event);
    if (keys === 'alt+tab') {
      event.preventDefault();
      if (this.windows.length > 1) this.toFront(this.windows.at(-2)!);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      if (window) nextStop(window.dialog ?? window.root, event.shiftKey ? -1 : 1);
    } else if (window && !window.dialog) {
      const close = (): void => this.close(window);
      const run = { 'ctrl+w': close, 'alt+f4': close, ...window.shortcuts }[keys];
      if (!run) return;
      event.preventDefault();
      run();
    }
  }

  private drawBar(): void {
    for (const entry of this.bar.querySelectorAll('button')) {
      const { app } = entry.dataset;
      entry.classList.toggle('open', this.windows.some((window) => window.app === app));
      entry.toggleAttribute('aria-current', this.front?.app === app);
    }
    const { moment } = NOW[this.language];
    const { timeZone } = this.world.settings;
    const locale = this.language === 'en' ? 'en-GB' : 'ko-KR';
    const show = (options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(new Date(moment));
    this.clock.replaceChildren(
      make('span', {}, show({ weekday: 'short', month: 'long', day: 'numeric' })),
      show({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    );
  }
}

/** 'ctrl+shift+s' for a key press, in the order OpenDive writes it everywhere. */
export function chordOf(event: KeyboardEvent): string {
  return [event.ctrlKey && 'ctrl', event.altKey && 'alt', event.shiftKey && 'shift', event.key.toLowerCase()].filter(Boolean).join('+');
}

/** Tab goes round within one window, or within the question that lies over it. */
function nextStop(within: HTMLElement, step: 1 | -1): void {
  const stops = [...within.querySelectorAll<HTMLElement>(TAB_STOPS)]
    .filter((stop) => stop.tabIndex >= 0 && !stop.matches(':disabled') && stop.checkVisibility());
  const at = stops.indexOf(document.activeElement as HTMLElement);
  stops[(at < 0 && step < 0 ? stops.length - 1 : at + step + stops.length) % stops.length]?.focus();
}
