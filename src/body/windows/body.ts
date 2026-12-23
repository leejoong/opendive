/** The real desktop: eyes, hands and the Start menu under one roof. */

import { stat } from 'node:fs/promises';
import { screen, shell, type Display } from 'electron';
import { findApp } from '../../core/apps.ts';
import { realClock } from '../../core/clock.ts';
import { isDocument, opening } from '../../core/open.ts';
import {
  BodyError,
  type Body, type BodySignal, type Deed, type Element, type Fingerprint, type Frame, type Scene, type Spot,
} from '../../core/types.ts';
import type { Chord } from '../../core/watcher.ts';
import { installedApps, startApp, type InstalledApp } from './apps.ts';
import { HandsClient } from './client.ts';
import { Curtain } from './curtain.ts';
import type { DeskWindow } from './desk.ts';
import { Eyes } from './eyes/eyes.ts';
import type { Pace, SeenWindow } from './hands.ts';
import type { PixelRect } from './places.ts';
import { endsWork } from './shared.ts';

/** Nobody looked for this long: the capture of the screen is closed. */
const EYES_REST_MS = 20_000;

export interface WindowsBodyOptions {
  pace: Pace;
  hidden: ReadonlySet<string>;
}

/** What Electron says of a display is a snapshot. Its size, its scale and its place can change, and its number stays the same. */
const arrangement = ({ id, bounds, scaleFactor }: Display): string => JSON.stringify([id, bounds, scaleFactor]);

export class WindowsBody implements Body {
  readonly kind = 'windows';
  private readonly eyes = new Eyes();
  private readonly hands: HandsClient;
  private readonly listeners = new Set<(signal: BodySignal) => void>();
  /** Called when the hands are gone, whoever ended them. */
  onEnd: () => void = () => {};
  private readonly moved = new Set<(display: Display) => void>();
  private readonly curtain = new Curtain({ windows: () => this.hands.call<SeenWindow[]>('windows'), area: () => this.area });
  private apps: Promise<InstalledApp[]> = installedApps();
  private frames = 0;
  /** Runs while nobody looks. */
  private rest: NodeJS.Timeout | undefined;
  private looks = 0;
  /** Goes up whenever the work has to stop. What was begun before must not come to an end afterwards. */
  private stops = 0;
  /** The display we look at: the one with the window in front. */
  display: Display = screen.getPrimaryDisplay();

  private constructor() {
    this.hands = new HandsClient((signal) => {
      if (endsWork(signal)) this.stops++;
      for (const listener of this.listeners) listener(signal);
    }, () => this.onEnd());
  }

  static async start(options: WindowsBodyOptions): Promise<WindowsBody> {
    const body = new WindowsBody();
    await body.hands.call('start', [process.pid]);
    await Promise.all([body.hands.call('setPace', options.pace), body.setHidden(options.hidden), body.hands.call('setDisplay', body.area)]);
    return body;
  }

  // ───────────── settings ─────────────

  /** Resolves with false when another program already has this shortcut. */
  setTalk(chord: Chord | null): Promise<boolean> { return this.hands.call('setTalk', chord); }
  setPace(pace: Pace): Promise<void> { return this.hands.call('setPace', pace); }
  setHidden(apps: ReadonlySet<string>): Promise<void> {
    this.curtain.needed = apps.size > 0;
    return this.hands.call('setHidden', [...apps]);
  }

  /** The installed apps, with the names the person knows. */
  async appList(): Promise<InstalledApp[]> { return this.apps; }
  /** Program names of the apps that have a window right now. */
  async openApps(): Promise<string[]> {
    const windows = await this.hands.call<DeskWindow[]>('windows');
    return [...new Set(windows.map(({ app }) => app))].filter(Boolean).sort();
  }

  /** The window that had the focus, so that it can have it back after the person has typed into the bar. */
  frontWindow(): Promise<number> { return this.hands.call('frontHandle'); }
  bringForward(window: number): Promise<boolean> { return this.hands.call('bringForward', window); }

  // ───────────── which display ─────────────

  onDisplay(listener: (display: Display) => void): () => void {
    this.moved.add(listener);
    return () => this.moved.delete(listener);
  }

  /** The display in physical pixels. */
  private get area(): PixelRect {
    const { x, y, width, height } = screen.dipToScreenRect(null, this.display.bounds);
    return { left: x, top: y, width, height };
  }

  private async face(display: Display): Promise<void> {
    if (arrangement(this.display) === arrangement(display)) return;
    this.display = display;
    await this.hands.call('setDisplay', this.area);
    for (const listener of this.moved) listener(display);
  }

  /** The same display as it is now, or the main one when somebody has unplugged it. */
  private get current(): Display {
    return screen.getAllDisplays().find(({ id }) => id === this.display.id) ?? screen.getPrimaryDisplay();
  }

  /** The eyes stay open while somebody looks. They close by themselves a while after the last look is over. */
  private async awake<T>(seeing: () => Promise<T>): Promise<T> {
    this.looks++;
    clearTimeout(this.rest);
    this.curtain.up();
    try {
      return await seeing();
    } finally {
      if (--this.looks === 0) this.rest = setTimeout(() => { this.curtain.down(); void this.eyes.rest(); }, EYES_REST_MS);
    }
  }

  wake(): Promise<void> {
    return this.awake(() => this.turnToFront());
  }

  /** Gets the program in front used to being asked. */
  meet(): Promise<void> { return this.hands.call('meet'); }

  /** The eyes go to the display with the window in front. */
  private async turnToFront(): Promise<void> {
    const place = await this.hands.call<{ left: number; top: number; right: number; bottom: number } | null>('place');
    await this.face(place
      ? screen.getDisplayMatching(screen.screenToDipRect(null, { x: place.left, y: place.top, width: place.right - place.left, height: place.bottom - place.top }))
      : this.current);
    await this.eyes.watch(this.display);
  }

  // ───────────── seeing ─────────────

  look(): Promise<Frame> {
    return this.awake(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        await this.face(this.current);
        const { taken, covered } = await this.curtain.take((cover) => this.eyes.take(this.display, cover));
        // When the displays have changed meanwhile, hidden windows were painted over at the wrong places.
        if (arrangement(this.display) === arrangement(this.current)) return { id: ++this.frames, at: performance.now(), ...taken, covered };
      }
      throw new BodyError('blocked', 'the displays keep changing');
    });
  }

  glance(): Promise<Fingerprint> {
    return this.awake(async () => {
      await this.face(this.current);
      return this.eyes.glance(this.display);
    });
  }

  async read(budgetMs: number, withTexts = false, near: Spot | null = null): Promise<Scene> {
    await this.face(this.current);
    return this.hands.call('read', budgetMs, withTexts, near);
  }

  front(budgetMs?: number): Promise<Scene> { return this.hands.call('front', budgetMs); }
  under(at: Spot, budgetMs?: number): Promise<Element | null | undefined> { return this.hands.call('under', at, budgetMs); }
  behind(at: Spot): ReturnType<Body['behind']> { return this.hands.call('behind', at); }

  // ───────────── acting ─────────────

  async act(deed: Deed): Promise<void> {
    if (deed.do === 'open') await this.open(deed.what.trim());
    else await this.hands.call('act', deed);
  }

  /** Throws when the work had to stop since then. */
  private goesOn(since: number): void {
    if (this.stops !== since) throw new BodyError('paused', 'called off by the person');
  }

  private async open(what: string): Promise<void> {
    const began = this.stops;
    const wish = opening(what);
    if (wish.kind === 'refused') throw new BodyError('unsupported', wish.why);
    if (wish.kind === 'address') return this.bringUp(began, () => shell.openExternal(wish.url));
    if (wish.kind === 'path') return this.openPath(wish.path);

    // It may have been installed since we last asked.
    const app = findApp(wish.name, await this.apps) ?? findApp(wish.name, await (this.apps = installedApps()));
    const { address } = wish;
    if (app) await this.bringUp(began, () => startApp(app));
    else if (address) await this.bringUp(began, () => shell.openExternal(address));
    else throw new BodyError('not-found', `there is no app called "${wish.name}" on this computer`);
  }

  /** Opens something in front of all else, unless the work had to stop since then. */
  private async bringUp<T>(since: number, open: () => T): Promise<T> {
    await this.hands.call('makeWay');
    this.goesOn(since);
    return open();
  }

  private async openPath(file: string): Promise<void> {
    const began = this.stops;
    const facts = await stat(file).catch(() => null);
    this.goesOn(began);
    if (!facts) throw new BodyError('not-found', `there is no "${file}"`);
    if (!facts.isDirectory() && !isDocument(file)) {
      throw new BodyError('unsupported', 'only folders and documents can be opened by their path');
    }
    const problem = await this.bringUp(began, () => shell.openPath(file));
    if (problem) throw new BodyError('blocked', problem);
  }

  arm(on: boolean): Promise<void> {
    if (!on) this.stops++;
    return this.hands.call('arm', on);
  }

  letGo(): void {
    this.stops++;
    void this.hands.call('letGo').catch(() => {});
  }

  onSignal(listener: (signal: BodySignal) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async close(): Promise<void> {
    clearTimeout(this.rest);
    this.curtain.down();
    this.eyes.close();
    // A key that is still held down would stay down for good.
    await Promise.race([this.hands.call('letGo').catch(() => {}), realClock.sleep(500)]);
    await Promise.race([this.hands.end(), realClock.sleep(1000)]);
  }
}
