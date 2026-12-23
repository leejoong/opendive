/**
 * The hands: moves the pointer, presses buttons and keys, reads the screen's
 * elements. Runs in a process of its own (host.ts), next to its guard.
 *
 * Four promises hold for every deed:
 *   1. Before each stroke the guard's flag is read. The person's hand on the
 *      mouse ends a long text after the current few letters.
 *   2. Before each stroke it is checked who would get it. A window that jumps
 *      to the front in the middle gets nothing.
 *   3. Whatever was pressed is let go, also when a deed ends early.
 *   4. A deed Windows did not carry out is an error, never a silent success.
 */

import { Worker } from 'node:worker_threads';
import { setTimeout as sleep } from 'node:timers/promises';
import { BodyError, type Button, type Deed, type Element, type Scene, type Spot } from '../../core/types.ts';
import type { Chord, Signal } from '../../core/watcher.ts';
import {
  appOf, classOf, describeWindow, isOutOfReach, isPinned, isPlaceToWork, openedBy, pidOf, processFacts, shownIn, titleOf, windowAt, windowInFront, windowsFrontToBack,
  type DeskWindow,
} from './desk.ts';
import { INPUT_SIZE, VK, button, key, moveTo, nothing, strokes, wheel } from './input.ts';
import {
  AllowSetForegroundWindow, GetAsyncKeyState, GetCursorPos, GetSystemMetrics, MapVirtualKeyW, PostMessageW, PostThreadMessageW, SendInput, SetForegroundWindow,
  useRealPixels,
} from './native.ts';
import { ROLES, toElement, type RawElement } from './elements.ts';
import type { Pixel, PixelRect } from './places.ts';
import type { ReaderCall, ReaderQuestion, ReaderResults } from './reader.ts';
import {
  ARM_MESSAGE, GUARD_SILENCE_MS, SHARED, SHARED_BYTES, TALK_MESSAGE, endsWork, packChord, type GuardData, type GuardNews,
} from './shared.ts';

/** How visibly the pointer travels. A person can follow 'calm'; 'fast' jumps. */
export type Pace = 'calm' | 'normal' | 'fast';
const GLIDE_MS: Record<Pace, number> = { calm: 260, normal: 70, fast: 0 };

const TYPING_BATCH = 8;
const TYPING_PAUSE_MS = 4;

/** What turns every other key into something else while it is down. */
const MODIFIERS = [['Ctrl', 0x11], ['Alt', 0x12], ['Shift', 0x10], ['Win', 0x5b], ['Win', 0x5c]] as const;
/** People hold one of them for a moment. After this long the model should know why nothing happens. */
const HELD_MS = 5000;
/** Windows takes no input while it shows a prompt of its own. What could not be let go of is tried again. */
const LET_GO_AGAIN_MS = 250;
/** From one window to the next there may be none in front for a moment. */
const BETWEEN_WINDOWS_MS = 300;
/** An Enter in the middle of a text can close the window, and that takes a moment. */
const AFTER_ENTER_MS = 50;
/** The flag of the guard is faster than its message. What the person did should be known before what came of it. */
const FLAG_FIRST_MS = 20;
const SM_SWAPBUTTON = 23;
const ELEMENT_LIMIT = 220;
/** With texts the list is all a brain gets, so it may be longer. */
const TEXTS_LIMIT = 500;
const MEETING_MS = 5000;
const ANY_PROCESS = 0xffffffff;
/** WM_CANCELMODE, which every window also gets when a message of the system comes up. */
const CLOSE_MENUS = 0x001f;

/** The desktop itself and the task bars. They stand on every display and say nothing about where the work is. */
const DESKTOP = ['Progman', 'WorkerW'];
/** What lies behind everything. It is said to have the focus while that is on its way to another window. */
const NOWHERE = '#32769';
/** With the small window for the icons that have no room on it. */
const TASK_BAR = ['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland'];
const SHELL = new Set([...DESKTOP, ...TASK_BAR]);
const ELSEWHERE = 'another window came to that place just now';
/** Letters and line breaks press these. */
const PRESSED = new Set(['button', 'split button', 'menu item', 'link', 'check box', 'radio button']);
/** The first letter typed into the Start menu opens the search, which is a program of its own and gets the rest. */
const START = new Set(['startmenuexperiencehost.exe', 'searchhost.exe', 'searchapp.exe', 'searchui.exe']);

export interface HandsOptions {
  /** Process numbers of OpenDive itself. Its windows are never a target. */
  ourselves: number[];
  onSignal: (signal: Signal) => void;
  /** The guard ended, so these hands will not move again. */
  onEnd?: () => void;
}

/** A window, and which hidden apps can be seen in it. */
export interface SeenWindow extends DeskWindow {
  shows: string[];
}

const sibling = (name: string): URL => new URL(`./${name}${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url);

export class Hands {
  private readonly shared = new Int32Array(new SharedArrayBuffer(SHARED_BYTES));
  private readonly options: HandsOptions;
  private guard: Worker | null = null;
  private reader: Worker | null = null;
  private readerCalls = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private nextCall = 1;
  /** Counts the calls of arm(). Always even; the lowest bit carries on or off. */
  private wish = 0;
  private readonly down = { keys: new Set<number>(), buttons: new Set<Button>() };
  /** Where a drag began, until its button is up again. */
  private dragged: Pixel | null = null;
  private again: ReturnType<typeof setTimeout> | undefined;
  private closing = false;

  display: PixelRect = { left: 0, top: 0, width: 1, height: 1 };
  pace: Pace = 'normal';
  /** Lower-case program names whose windows OpenDive neither shows to a model nor touches. */
  hidden: ReadonlySet<string> = new Set();

  constructor(options: HandsOptions) {
    this.options = options;
  }

  async start(): Promise<void> {
    useRealPixels();
    this.display = { left: 0, top: 0, width: GetSystemMetrics(0) as number, height: GetSystemMetrics(1) as number };
    await Promise.all([this.startGuard(), this.startReader()]);
  }

  private startGuard(): Promise<void> {
    const data: GuardData = { shared: this.shared.buffer as SharedArrayBuffer };
    const guard = new Worker(sibling('guard'), { workerData: data });
    this.guard = guard;
    return new Promise((resolve, reject) => {
      guard.on('message', (news: GuardNews) => {
        if (news.type === 'ready') resolve();
        else if (news.type === 'broken') reject(new BodyError('no-guard', news.why));
        else {
          if (endsWork(news.signal)) this.letGo();
          this.options.onSignal(news.signal);
        }
      });
      guard.on('error', (error) => reject(error));
      guard.on('exit', () => {
        reject(new BodyError('no-guard', 'the guard ended'));
        if (!this.closing) this.options.onEnd?.();
      });
    });
  }

  private startReader(): Promise<void> {
    const reader = new Worker(sibling('reader'));
    this.reader = reader;
    return new Promise((resolve, reject) => {
      reader.on('message', ({ id, value, error }: { id: number; value?: unknown; error?: string }) => {
        if (id === 0) { resolve(); return; }
        const waiting = this.readerCalls.get(id);
        this.readerCalls.delete(id);
        if (error === undefined) waiting?.resolve(value);
        else waiting?.reject(new Error(error));
      });
      reader.on('error', (error) => {
        reject(error);
        for (const waiting of this.readerCalls.values()) waiting.reject(error);
        this.readerCalls.clear();
        this.reader = null;
        // Hands that cannot see what they touch are of no use. The app opens the desk again.
        if (!this.closing) this.options.onEnd?.();
      });
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    this.letGo();
    Atomics.store(this.shared, SHARED.quit, 1);
    this.wake(ARM_MESSAGE, 0);
    await Promise.allSettled([this.guard?.terminate(), this.reader?.terminate()]);
  }

  // ───────────── the guard ─────────────

  private wake(message: number, value: number): void {
    const thread = Atomics.load(this.shared, SHARED.thread);
    if (thread) PostThreadMessageW(thread >>> 0, message, value, 0);
  }

  /**
   * Resolves once the guard really is on duty (or off). Going on duty takes as
   * long as the person's hands are still moving. A later call replaces this one.
   */
  async arm(on: boolean): Promise<void> {
    this.letGo();
    this.wish = (this.wish + 2) & 0x3ffffffe;
    const wish = this.wish | (on ? 1 : 0);
    this.wake(ARM_MESSAGE, wish);
    const deadline = Date.now() + 1000;
    for (;;) {
      if ((this.wish | (on ? 1 : 0)) !== wish) throw new BodyError('paused', 'the start was called off');
      const heard = Atomics.load(this.shared, SHARED.wish) === wish;
      if (heard && (!on || Atomics.load(this.shared, SHARED.armed) === 1)) return;
      if (heard && Atomics.load(this.shared, SHARED.taken) === 1) {
        await sleep(FLAG_FIRST_MS);
        throw new BodyError('paused', 'the person took over');
      }
      if (!this.guardIsAwake() || (!heard && Date.now() > deadline)) throw new BodyError('no-guard', 'the guard does not answer');
      await sleep(4);
    }
  }

  /** Resolves with false when another program already has this shortcut. */
  async setTalk(chord: Chord | null): Promise<boolean> {
    Atomics.store(this.shared, SHARED.talk, 0);
    this.wake(TALK_MESSAGE, packChord(chord));
    const deadline = Date.now() + 1000;
    while (Atomics.load(this.shared, SHARED.talk) === 0) {
      if (Date.now() > deadline) throw new BodyError('no-guard', 'the guard does not answer');
      await sleep(4);
    }
    return Atomics.load(this.shared, SHARED.talk) === 1;
  }

  private guardIsAwake(): boolean {
    const silence = ((Date.now() & 0x7fffffff) - Atomics.load(this.shared, SHARED.beat)) & 0x7fffffff;
    return silence < GUARD_SILENCE_MS;
  }

  /** Throws when the hands have to stay still. Called before everything they send. */
  private check(): void {
    if (Atomics.load(this.shared, SHARED.taken) === 1) throw new BodyError('paused', 'the person took over');
    if (Atomics.load(this.shared, SHARED.armed) === 0 || !this.guardIsAwake()) {
      throw new BodyError('no-guard', 'the takeover guard is not on duty');
    }
  }

  /**
   * Called before every stroke. While the person holds Ctrl, a line break of
   * ours would be Ctrl+Enter, which sends a mail. So the hands wait until the
   * key is up, or until its shortcut turns out to be meant for us.
   */
  private async clear(): Promise<void> {
    const start = performance.now();
    for (;;) {
      this.check();
      const held = MODIFIERS.find(([, vk]) => !this.down.keys.has(vk) && ((GetAsyncKeyState(vk) as number) & 0x8000) !== 0);
      if (!held) return;
      if (performance.now() - start > HELD_MS) throw new BodyError('blocked', `the ${held[0]} key is held down, which would turn every key into another one`);
      await sleep(4);
    }
  }

  // ───────────── sending input ─────────────

  private accepts(...records: Buffer[]): boolean {
    const all = records.length === 1 ? records[0]! : Buffer.concat(records);
    const count = all.length / INPUT_SIZE;
    return (SendInput(count, all, INPUT_SIZE) as number) === count;
  }

  private send(...records: Buffer[]): void {
    if (!this.accepts(...records)) throw new BodyError('blocked', 'Windows did not accept the input');
  }

  private pressKey(vk: number): void {
    this.down.keys.add(vk);
    this.send(key(vk, true, MapVirtualKeyW(vk, 0) as number));
  }

  private releaseKey(vk: number): void {
    this.send(key(vk, false, MapVirtualKeyW(vk, 0) as number));
    this.down.keys.delete(vk);
  }

  /** Where the person has swapped the two buttons, Windows swaps ours as well. So they are swapped here beforehand. */
  private pressButton(which: Button): void {
    const swapped = which !== 'middle' && GetSystemMetrics(SM_SWAPBUTTON) !== 0;
    const real = !swapped ? which : which === 'left' ? 'right' : 'left';
    this.down.buttons.add(real);
    this.send(button(real, true));
  }

  private releaseButtons(): void {
    for (const real of this.down.buttons) {
      this.send(button(real, false));
      this.down.buttons.delete(real);
    }
    this.dragged = null;
  }

  /** Lets go of everything at once. A drag goes back to where it began, or the thing would be dropped wherever the pointer just is. */
  letGo(): void {
    const { keys, buttons } = this.down;
    const back = this.dragged ? [moveTo(this.dragged.x, this.dragged.y, this.desktop())] : [];
    for (const real of buttons) if (this.accepts(...back, button(real, false))) buttons.delete(real);
    for (const vk of keys) if (this.accepts(key(vk, false, MapVirtualKeyW(vk, 0) as number))) keys.delete(vk);
    if (buttons.size === 0) this.dragged = null;
    clearTimeout(this.again);
    if (buttons.size + keys.size > 0) this.again = setTimeout(() => this.letGo(), LET_GO_AGAIN_MS).unref();
  }

  // ───────────── places ─────────────

  private toPixel(spot: Spot): Pixel {
    const clamp = (value: number, size: number): number => Math.min(size - 1, Math.max(0, Math.floor(value * size)));
    return {
      x: this.display.left + clamp(spot.x, this.display.width),
      y: this.display.top + clamp(spot.y, this.display.height),
    };
  }

  private desktop(): PixelRect {
    return {
      left: GetSystemMetrics(76) as number, top: GetSystemMetrics(77) as number,
      width: GetSystemMetrics(78) as number, height: GetSystemMetrics(79) as number,
    };
  }

  private pointer(): Pixel {
    const at = Buffer.alloc(8);
    GetCursorPos(at);
    return { x: at.readInt32LE(0), y: at.readInt32LE(4) };
  }

  private async travel(to: Pixel): Promise<void> {
    const desktop = this.desktop();
    const from = this.pointer();
    const time = GLIDE_MS[this.pace];
    const start = performance.now();
    if (time > 0 && (from.x !== to.x || from.y !== to.y)) {
      for (;;) {
        const t = (performance.now() - start) / time;
        if (t >= 1) break;
        const eased = 1 - (1 - t) ** 3;
        this.check();
        this.send(moveTo(Math.round(from.x + (to.x - from.x) * eased), Math.round(from.y + (to.y - from.y) * eased), desktop));
        await sleep(8);
      }
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      this.check();
      this.send(moveTo(to.x, to.y, desktop));
      const now = this.pointer();
      if (Math.abs(now.x - to.x) <= 1 && Math.abs(now.y - to.y) <= 1) return;
      await sleep(5);
    }
    this.check();
    throw new BodyError('blocked', 'the pointer did not arrive; Windows may be showing a protected prompt');
  }

  /** Refuses places that are not ours to touch, and windows our input cannot reach. Gives the window that is there. */
  private inspect(at: Pixel): number {
    const window = windowAt(at.x, at.y);
    if (window) this.inspectWindow(window);
    return window;
  }

  /** The rules have looked at one window, and some time has gone by since. Who is there now has to be the same. */
  private isMeantFor(window: number | undefined, spot: Spot): void {
    if (window !== undefined && (this.behind(spot)?.window ?? windowInFront()) !== window) throw new BodyError('blocked', ELSEWHERE);
  }

  /** The last look before a button goes down: something else may have come to that place while the pointer was on its way. */
  private inspectAgain(at: Pixel, before: number): void {
    if (this.inspect(at) !== before) throw new BodyError('blocked', ELSEWHERE);
  }

  private inspectWindow(window: number): void {
    const pid = pidOf(window);
    const app = appOf(window);
    if (this.options.ourselves.includes(pid)) throw new BodyError('ourselves', 'that is a window of OpenDive');
    if (this.hidden.has(app)) throw new BodyError('covered', `${app} is on the hidden list`);
    if (this.isSecret(window)) throw new BodyError('covered', 'an app on the hidden list can be seen there');
    if (isOutOfReach(pid)) throw new BodyError('elevated', `"${titleOf(window)}" runs as administrator, so Windows ignores our input`);
  }

  /** Where the wheel turns when nobody said where: under the pointer if that is over the window in front, or else in the middle of that window. */
  private overFront(): Pixel {
    const pointer = this.pointer();
    const front = this.frontWindow();
    const under = windowAt(pointer.x, pointer.y);
    if (!front || SHELL.has(front.className) || (under && openedBy(under) === openedBy(front.handle))) return pointer;
    return { x: Math.round((front.left + front.right) / 2), y: Math.round((front.top + front.bottom) / 2) };
  }

  /** The window that gets the keys, or 0 when none is in front. */
  private async keyboardWindow(meant: number | undefined): Promise<number> {
    await this.somethingInFront();
    const window = windowInFront();
    if (window) this.inspectWindow(window);
    if (meant !== undefined) this.stillInFront(meant, 'another window came to the front just now, so nothing was sent');
    return window;
  }

  /** While one window gives way to the next, there is none in front for a moment. */
  private async somethingInFront(): Promise<void> {
    for (const start = performance.now(); !windowInFront() && performance.now() - start < BETWEEN_WINDOWS_MS;) await sleep(10);
  }

  /** Waits until a window that closes with the last Enter is gone. */
  private async staysInFront(window: number): Promise<void> {
    for (const start = performance.now(); performance.now() - start < AFTER_ENTER_MS; await sleep(10)) {
      this.check();
      this.stillInFront(window);
    }
  }

  /** Keys go to whatever is in front. A window that jumped there in the middle of it must not get the rest. */
  private stillInFront(window: number, otherwise = 'another window came to the front in the middle of it, so the rest was not sent'): void {
    const now = windowInFront();
    if (now !== window && !(START.has(appOf(window)) && START.has(appOf(now)))) throw new BodyError('blocked', otherwise);
  }

  /** Enter and Tab can lead on to a password field, or to a button that the rest of the text would press. False when nobody says where they have led. */
  private async staysInText(): Promise<boolean> {
    const found = await this.ask({ call: 'focused' }, AFTER_ENTER_MS);
    if (found?.secret) throw new BodyError('secret', 'the text came to a password field, which only the person fills in, so the rest was not sent');
    if (found && PRESSED.has(ROLES[found.type] ?? '')) throw new BodyError('blocked', 'the text came to something that takes none, so the rest was not sent');
    return found !== undefined;
  }

  // ───────────── deeds ─────────────

  async act(deed: Deed): Promise<void> {
    try {
      this.check();
      this.letGo();
      await this.perform(deed);
    } catch (error) {
      if (error instanceof BodyError && error.code === 'paused') await sleep(FLAG_FIRST_MS);
      throw error;
    } finally {
      this.letGo();
    }
  }

  private async perform(deed: Deed): Promise<void> {
    switch (deed.do) {
      case 'move':
        await this.travel(this.toPixel(deed.at));
        return;

      case 'click': {
        const at = this.toPixel(deed.at);
        const window = this.inspect(at);
        this.isMeantFor(deed.window, deed.at);
        const mods = deed.mods.map(keyCode);
        await this.travel(at);
        await sleep(12);
        for (const vk of mods) { await this.clear(); this.pressKey(vk); }
        for (let i = 0; i < deed.count; i++) {
          await this.clear();
          this.inspectAgain(at, window);
          this.pressButton(deed.button);
          await sleep(16);
          this.releaseButtons();
          if (i + 1 < deed.count) await sleep(50);
        }
        for (const vk of mods.reverse()) this.releaseKey(vk);
        return;
      }

      case 'drag': {
        const from = this.toPixel(deed.from);
        const to = this.toPixel(deed.to);
        const window = this.inspect(from);
        const goal = this.inspect(to);
        this.isMeantFor(deed.window, deed.from);
        this.isMeantFor(deed.goal, deed.to);
        await this.travel(from);
        await this.clear();
        this.inspectAgain(from, window);
        this.dragged = from;
        this.pressButton('left');
        await sleep(60);
        const desktop = this.desktop();
        for (let i = 1; i <= 14; i++) {
          this.check();
          this.send(moveTo(Math.round(from.x + ((to.x - from.x) * i) / 14), Math.round(from.y + ((to.y - from.y) * i) / 14), desktop));
          await sleep(14);
        }
        await sleep(60);
        // Ctrl would copy what should be moved.
        await this.clear();
        // The window that is being moved may lie there now, or the small picture of the thing. Both belong to where it came from.
        if (![goal, window].map(pidOf).includes(pidOf(this.inspect(to)))) throw new BodyError('blocked', 'another program came to that place just now, so nothing was dropped there');
        this.releaseButtons();
        return;
      }

      case 'scroll': {
        const at = deed.at ? this.toPixel(deed.at) : this.overFront();
        const window = this.inspect(at);
        await this.travel(at);
        const horizontal = deed.direction === 'left' || deed.direction === 'right';
        const sign = deed.direction === 'up' || deed.direction === 'right' ? 1 : -1;
        for (let i = 0; i < deed.notches; i++) {
          await this.clear();
          this.inspectAgain(at, window);
          this.send(wheel(sign, horizontal));
          await sleep(12);
        }
        return;
      }

      case 'type': {
        const window = await this.keyboardWindow(deed.window);
        if (!window) throw new BodyError('blocked', 'no window is in front, so nobody would get the text');
        let isTold = true;
        for (const [n, part] of deed.text.replace(/\r\n?/g, '\n').split(/(?<=[\n\t])/).entries()) {
          if (n > 0) {
            await this.staysInFront(window);
            // Who does not say in time where the focus is would hold up every line of a long text.
            isTold &&= await this.staysInText();
          }
          const all = strokes(part);
          for (let i = 0; i < all.length; i += TYPING_BATCH) {
            await this.clear();
            this.stillInFront(window);
            this.send(...all.slice(i, i + TYPING_BATCH));
            await sleep(TYPING_PAUSE_MS);
          }
        }
        return;
      }

      case 'press': {
        const codes = deed.keys.map(keyCode);
        const window = await this.keyboardWindow(deed.window);
        for (const vk of codes) { await this.clear(); this.stillInFront(window); this.pressKey(vk); await sleep(6); }
        await sleep(12);
        for (const vk of codes.reverse()) { this.releaseKey(vk); await sleep(4); }
        return;
      }

      case 'open':
        throw new BodyError('unsupported', 'opening apps is done elsewhere');
    }
  }

  // ───────────── reading ─────────────

  /** Undefined when the program has not answered in time, which is not the same as nothing. */
  private ask<K extends ReaderCall['call']>(call: Extract<ReaderCall, { call: K }>, budgetMs: number): Promise<ReaderResults[K] | undefined> {
    const reader = this.reader;
    if (!reader) return Promise.resolve(undefined);
    const id = this.nextCall++;
    const result = new Promise<ReaderResults[K]>((resolve, reject) => this.readerCalls.set(id, { resolve, reject }));
    reader.postMessage({ id, call, until: Date.now() + budgetMs } satisfies ReaderQuestion);
    const late = new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), budgetMs).unref(); });
    return Promise.race([result.catch(() => undefined), late]);
  }

  private frontWindow(): DeskWindow | null {
    const window = windowInFront();
    return window ? describeWindow(window) : null;
  }

  /** Neither of a hidden app nor of ours. */
  private maySee({ pid }: RawElement): boolean {
    return !this.hidden.has(processFacts(pid).app) && !this.options.ourselves.includes(pid);
  }

  /** The hidden apps that can be seen in this window, large or small. Some let another program draw their menus, which are theirs all the same. */
  private hiddenIn({ handle, app, className }: Pick<DeskWindow, 'handle' | 'app' | 'className'>): string[] {
    const owner = appOf(openedBy(handle));
    return this.hidden.has(owner) ? [owner] : shownIn(this.hidden, { app, className });
  }

  /** Nothing is told of what is in such a window. */
  private isSecret(window: number): boolean {
    return this.hidden.size > 0 && this.hiddenIn({ handle: window, app: appOf(window), className: classOf(window) }).length > 0;
  }

  async front(budgetMs = 250): Promise<Scene> {
    await this.somethingInFront();
    const front = this.frontWindow();
    const secret = !front || this.isSecret(front.handle);
    const found = secret ? null : await this.ask({ call: 'focused' }, budgetMs);
    // A web page inside an app belongs to another program than the app. So what counts is that no other window came to the front meanwhile.
    const isSomewhere = found && found.className !== NOWHERE && windowInFront() === front!.handle && this.maySee(found);
    const focus = isSomewhere ? toElement(found, 0, this.display) : null;
    return {
      app: front?.app ?? '',
      title: secret ? '' : front.title,
      window: front?.handle ?? 0,
      elevated: front ? isOutOfReach(front.pid) : false,
      focus,
      ...(found === undefined ? { late: true } : {}),
      elements: [],
      complete: false,
    };
  }

  /** Menus and drop-down lists are windows of their own, in front of the main one. */
  private partsOf(main: DeskWindow, isInFront: boolean): number[] {
    const parts: number[] = [];
    for (const window of windowsFrontToBack()) {
      if (window.handle === main.handle) break;
      // The task bar shows the windows of hidden apps in small, and is a window of the same program as the folders.
      if (((isInFront && window.pid === main.pid) || openedBy(window.handle) === main.handle) && !this.isSecret(window.handle)) parts.push(window.handle);
    }
    return [...parts, main.handle];
  }

  /** The window under a spot, when it is neither the one in front nor a part of it. */
  behind(spot: Spot): Pick<Scene, 'app' | 'title' | 'window' | 'elevated'> | null {
    const at = this.toPixel(spot);
    const front = this.frontWindow();
    const handle = windowAt(at.x, at.y);
    const window = handle && !(front && this.partsOf(front, true).includes(handle)) ? describeWindow(handle) : null;
    return window && { app: window.app, title: this.isSecret(handle) ? '' : window.title, window: handle, elevated: isOutOfReach(window.pid) };
  }

  async read(budgetMs: number, withTexts = false, near: Spot | null = null): Promise<Scene> {
    const started = performance.now();
    const behind = near && this.behind(near);
    const scene: Scene = behind ? { ...behind, focus: null, elements: [], complete: false } : await this.front(Math.min(250, budgetMs));
    const main = behind ? describeWindow(behind.window!) : this.frontWindow();
    if (!main || this.isSecret(main.handle)) return scene;

    const windows = this.partsOf(main, !behind);
    // One after the other, so that a slow window does not take the menu in front of it along.
    const list: RawElement[] = [];
    scene.complete = true;
    for (const window of windows) {
      const left = Math.max(30, budgetMs - (performance.now() - started));
      const limit = (withTexts ? TEXTS_LIMIT : ELEMENT_LIMIT) - list.length;
      const found = limit <= 0 ? null : await this.ask({ call: 'elements', window, limit, withTexts, near: near && this.toPixel(near) }, left);
      list.push(...(found?.list ?? []));
      scene.complete &&= found?.complete ?? false;
    }
    if (list.length === 0 && !scene.complete) scene.late = true;
    // An open menu is a window of its own, and hangs from its name in the menu bar as well.
    const told = new Set<string>();
    const isNews = ({ type, name, left, top, right, bottom }: RawElement): boolean => told.size < told.add([type, name, left, top, right, bottom].join()).size;
    scene.elements = list
      .filter((raw) => raw.right > raw.left && raw.bottom > raw.top && isNews(raw))
      .map((raw, i) => toElement(raw, i + 1, this.display))
      .filter(({ box }) => box.x + box.w / 2 > 0 && box.x + box.w / 2 < 1 && box.y + box.h / 2 > 0 && box.y + box.h / 2 < 1);
    return scene;
  }

  async under(spot: Spot, budgetMs = 300): Promise<Element | null | undefined> {
    const at = this.toPixel(spot);
    const window = windowAt(at.x, at.y);
    if (window && this.isSecret(window)) return null;
    const raw = await this.ask({ call: 'under', ...at }, budgetMs);
    return raw && (this.maySee(raw) ? toElement(raw, 0, this.display) : null);
  }

  /** Windows from front to back, for painting hidden apps over. Ours are left out: the capture does not show them. */
  windows(): SeenWindow[] {
    return windowsFrontToBack()
      .filter(({ pid }) => !this.options.ourselves.includes(pid))
      .map((window) => ({ ...window, shows: this.hiddenIn(window) }));
  }

  /** Where the window in front is, in real pixels. Null when only the desktop is there. */
  place(): PixelRect & { right: number; bottom: number } | null {
    const front = this.frontWindow();
    if (!front || SHELL.has(front.className) || this.options.ourselves.includes(front.pid)) return null;
    const { left, top, right, bottom } = front;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  /**
   * The window that gets the keyboard back later. A click on the icon in the
   * task bar has put the task bar or OpenDive itself in front, and then it is
   * the one behind them.
   */
  frontHandle(): number {
    const isPassing = ({ pid, className }: DeskWindow): boolean => this.options.ourselves.includes(pid) || TASK_BAR.includes(className);
    const front = this.frontWindow();
    if (front && !isPassing(front)) return front.handle;
    const others = windowsFrontToBack().filter((window) => !isPassing(window) && (DESKTOP.includes(window.className) || isPlaceToWork(window.handle)));
    return (others.find(({ handle }) => !isPinned(handle)) ?? others[0])?.handle ?? 0;
  }

  /**
   * A program that nobody has asked before needs a moment to say what is in it.
   * So the one the person works in is asked while they still say what to do.
   */
  async meet(): Promise<void> {
    const window = this.frontHandle();
    if (window && !this.isSecret(window)) await this.ask({ call: 'elements', window, limit: ELEMENT_LIMIT, withTexts: false, near: null }, MEETING_MS);
  }

  /**
   * What opens next may come to the front, as if the person had clicked it.
   * Without this, only its button in the task bar would light up. It holds until
   * the next input, whoever that is from. While a menu is open, or only its name
   * is still lit, Windows brings nothing to the front at all.
   */
  makeWay(): void {
    PostMessageW(windowInFront(), CLOSE_MENUS, 0, 0);
    this.send(nothing());
    AllowSetForegroundWindow(ANY_PROCESS);
  }

  /**
   * Windows lets a program choose the window in front only when it was the last
   * one to have input. An event that does nothing is enough for that.
   */
  async bringForward(window: number): Promise<boolean> {
    for (let attempt = 0; attempt < 5 && windowInFront() !== window; attempt++) {
      this.send(nothing());
      SetForegroundWindow(window);
      await sleep(15);
    }
    return windowInFront() === window;
  }
}

function keyCode(name: string): number {
  const vk = VK[name];
  if (vk === undefined) throw new BodyError('unsupported', `there is no key called "${name}"`);
  return vk;
}
