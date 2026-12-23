/**
 * The hands: moves the pointer, presses buttons and keys, reads the screen's
 * elements. Runs in a process of its own (host.ts), next to its guard.
 *
 * Three promises hold for every deed:
 *   1. Before each stroke the guard's flag is read. The person's hand on the
 *      mouse ends a long text after the current few letters.
 *   2. Whatever was pressed is let go, also when a deed ends early.
 *   3. A deed Windows did not carry out is an error, never a silent success.
 */

import { Worker } from 'node:worker_threads';
import { setTimeout as sleep } from 'node:timers/promises';
import { BodyError, type Button, type Deed, type Element, type Scene, type Spot } from '../../core/types.ts';
import type { Chord, Signal } from '../../core/watcher.ts';
import {
  describeWindow, isOutOfReach, pidOf, processFacts, titleOf, toBox, windowAt, windowInFront, windowsFrontToBack,
  type DeskWindow,
} from './desk.ts';
import { INPUT_SIZE, VK, button, key, moveTo, strokes, wheel, type PixelRect } from './input.ts';
import { GetCursorPos, GetSystemMetrics, MapVirtualKeyW, PostThreadMessageW, SendInput, SetForegroundWindow, useRealPixels } from './native.ts';
import type { ReaderCall, ReaderResults } from './reader.ts';
import { ARM_MESSAGE, GUARD_SILENCE_MS, SHARED, SHARED_BYTES, TALK_MESSAGE, packChord, type GuardData, type GuardNews } from './shared.ts';
import { ROLES, type RawElement } from './uia.ts';

/** How visibly the pointer travels. A person can follow 'calm'; 'fast' jumps. */
export type Pace = 'calm' | 'normal' | 'fast';
const GLIDE_MS: Record<Pace, number> = { calm: 260, normal: 70, fast: 0 };

const TYPING_BATCH = 8;
const TYPING_PAUSE_MS = 4;
const ELEMENT_LIMIT = 220;
/** With texts the list is all a brain gets, so it may be longer. */
const TEXTS_LIMIT = 500;

export interface HandsOptions {
  talk: Chord | null;
  /** Process numbers of OpenDive itself. Its windows are never a target. */
  ourselves: number[];
  onSignal: (signal: Signal) => void;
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
    const data: GuardData = { shared: this.shared.buffer as SharedArrayBuffer, talk: this.options.talk };
    const guard = new Worker(sibling('guard'), { workerData: data });
    this.guard = guard;
    return new Promise((resolve, reject) => {
      guard.on('message', (news: GuardNews) => {
        if (news.type === 'ready') resolve();
        else if (news.type === 'broken') reject(new BodyError('no-guard', news.why));
        else {
          if (news.signal.type !== 'talk') this.letGo();
          this.options.onSignal(news.signal);
        }
      });
      guard.on('error', (error) => reject(error));
      guard.on('exit', () => reject(new BodyError('no-guard', 'the guard ended')));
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
      });
    });
  }

  async close(): Promise<void> {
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
    this.wish = (this.wish + 2) & 0x3ffffffe;
    const wish = this.wish | (on ? 1 : 0);
    this.wake(ARM_MESSAGE, wish);
    const deadline = Date.now() + 1000;
    for (;;) {
      if ((this.wish | (on ? 1 : 0)) !== wish) throw new BodyError('paused', 'the start was called off');
      const heard = Atomics.load(this.shared, SHARED.wish) === wish;
      if (heard && (!on || Atomics.load(this.shared, SHARED.armed) === 1)) return;
      if (!this.guardIsAwake() || (!heard && Date.now() > deadline)) throw new BodyError('no-guard', 'the guard does not answer');
      await sleep(4);
    }
  }

  setTalk(chord: Chord | null): void {
    this.wake(TALK_MESSAGE, packChord(chord));
  }

  private guardIsAwake(): boolean {
    const silence = ((Date.now() & 0x7fffffff) - Atomics.load(this.shared, SHARED.beat)) & 0x7fffffff;
    return silence < GUARD_SILENCE_MS;
  }

  /** Throws when the hands have to stay still. Called before every single stroke. */
  private check(): void {
    if (Atomics.load(this.shared, SHARED.taken) === 1) throw new BodyError('paused', 'the person took over');
    if (Atomics.load(this.shared, SHARED.armed) === 0 || !this.guardIsAwake()) {
      throw new BodyError('no-guard', 'the takeover guard is not on duty');
    }
  }

  // ───────────── sending input ─────────────

  private send(...records: Buffer[]): void {
    const all = records.length === 1 ? records[0]! : Buffer.concat(records);
    const count = all.length / INPUT_SIZE;
    if ((SendInput(count, all, INPUT_SIZE) as number) !== count) {
      throw new BodyError('blocked', 'Windows did not accept the input');
    }
  }

  private pressKey(vk: number): void {
    this.down.keys.add(vk);
    this.send(key(vk, true, MapVirtualKeyW(vk, 0) as number));
  }

  private releaseKey(vk: number): void {
    this.send(key(vk, false, MapVirtualKeyW(vk, 0) as number));
    this.down.keys.delete(vk);
  }

  private pressButton(which: Button): void {
    this.down.buttons.add(which);
    this.send(button(which, true));
  }

  private releaseButton(which: Button): void {
    this.send(button(which, false));
    this.down.buttons.delete(which);
  }

  letGo(): void {
    for (const which of this.down.buttons) SendInput(1, button(which, false), INPUT_SIZE);
    for (const vk of this.down.keys) SendInput(1, key(vk, false, MapVirtualKeyW(vk, 0) as number), INPUT_SIZE);
    this.down.buttons.clear();
    this.down.keys.clear();
  }

  // ───────────── places ─────────────

  private toPixel(spot: Spot): { x: number; y: number } {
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

  private pointer(): { x: number; y: number } {
    const at = Buffer.alloc(8);
    GetCursorPos(at);
    return { x: at.readInt32LE(0), y: at.readInt32LE(4) };
  }

  private async travel(to: { x: number; y: number }): Promise<void> {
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

  /** Refuses places that are not ours to touch, and windows our input cannot reach. */
  private inspect(at: { x: number; y: number }): void {
    const window = windowAt(at.x, at.y);
    if (window) this.inspectWindow(window);
  }

  private inspectWindow(window: number): void {
    const pid = pidOf(window);
    const { app } = processFacts(pid);
    if (this.options.ourselves.includes(pid)) throw new BodyError('ourselves', 'that is a window of OpenDive');
    if (this.hidden.has(app)) throw new BodyError('covered', `${app} is on the hidden list`);
    if (isOutOfReach(pid)) throw new BodyError('elevated', `"${titleOf(window)}" runs as administrator, so Windows ignores our input`);
  }

  // ───────────── deeds ─────────────

  async act(deed: Deed): Promise<void> {
    try {
      this.check();
      await this.perform(deed);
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
        this.inspect(at);
        const mods = deed.mods.map(keyCode);
        await this.travel(at);
        await sleep(12);
        for (const vk of mods) { this.check(); this.pressKey(vk); }
        for (let i = 0; i < deed.count; i++) {
          this.check();
          this.pressButton(deed.button);
          await sleep(16);
          this.releaseButton(deed.button);
          if (i + 1 < deed.count) await sleep(50);
        }
        for (const vk of mods.reverse()) this.releaseKey(vk);
        return;
      }

      case 'drag': {
        const from = this.toPixel(deed.from);
        const to = this.toPixel(deed.to);
        this.inspect(from);
        this.inspect(to);
        await this.travel(from);
        this.check();
        this.pressButton('left');
        await sleep(60);
        const desktop = this.desktop();
        for (let i = 1; i <= 14; i++) {
          this.check();
          this.send(moveTo(Math.round(from.x + ((to.x - from.x) * i) / 14), Math.round(from.y + ((to.y - from.y) * i) / 14), desktop));
          await sleep(14);
        }
        await sleep(60);
        this.releaseButton('left');
        return;
      }

      case 'scroll': {
        if (deed.at) {
          const at = this.toPixel(deed.at);
          this.inspect(at);
          await this.travel(at);
        }
        const horizontal = deed.direction === 'left' || deed.direction === 'right';
        const sign = deed.direction === 'up' || deed.direction === 'right' ? 1 : -1;
        for (let i = 0; i < deed.notches; i++) {
          this.check();
          this.send(wheel(sign, horizontal));
          await sleep(12);
        }
        return;
      }

      case 'type': {
        this.inspectWindow(windowInFront());
        const all = strokes(deed.text);
        for (let i = 0; i < all.length; i += TYPING_BATCH) {
          this.check();
          this.send(...all.slice(i, i + TYPING_BATCH));
          await sleep(TYPING_PAUSE_MS);
        }
        return;
      }

      case 'press': {
        const codes = deed.keys.map(keyCode);
        this.inspectWindow(windowInFront());
        for (const vk of codes) { this.check(); this.pressKey(vk); await sleep(6); }
        await sleep(12);
        for (const vk of codes.reverse()) { this.releaseKey(vk); await sleep(4); }
        return;
      }

      case 'open':
        throw new BodyError('unsupported', 'opening apps is done elsewhere');
    }
  }

  // ───────────── reading ─────────────

  private ask<K extends ReaderCall['call']>(call: Extract<ReaderCall, { call: K }>, budgetMs: number): Promise<ReaderResults[K] | null> {
    const reader = this.reader;
    if (!reader) return Promise.resolve(null);
    const id = this.nextCall++;
    const result = new Promise<ReaderResults[K]>((resolve, reject) => this.readerCalls.set(id, { resolve, reject }));
    reader.postMessage({ id, call });
    const late = new Promise<null>((resolve) => { setTimeout(() => resolve(null), budgetMs).unref(); });
    return Promise.race([result.catch(() => null), late]);
  }

  private toElement(raw: RawElement, id: number): Element {
    return {
      id,
      role: ROLES[raw.type] ?? 'custom',
      name: raw.name.trim().slice(0, 500),
      box: toBox(raw, this.display),
      ...(raw.value ? { value: raw.value.slice(0, 2000) } : {}),
      ...(raw.beforeCaret !== undefined ? { beforeCaret: raw.beforeCaret } : {}),
      enabled: raw.enabled,
      focused: raw.focused,
      secret: raw.secret,
    };
  }

  private frontWindow(): DeskWindow | null {
    const window = windowInFront();
    return window ? describeWindow(window) : null;
  }

  async front(budgetMs = 250): Promise<Scene> {
    const front = this.frontWindow();
    const focus = front && !this.hidden.has(front.app) ? await this.ask({ call: 'focused' }, budgetMs) : null;
    return {
      app: front?.app ?? '',
      title: front && !this.hidden.has(front.app) ? front.title : '',
      elevated: front ? isOutOfReach(front.pid) : false,
      focus: focus && focus.pid === front?.pid ? this.toElement(focus, 0) : null,
      elements: [],
      complete: false,
    };
  }

  async read(budgetMs: number, withTexts = false): Promise<Scene> {
    const started = performance.now();
    const scene = await this.front(Math.min(250, budgetMs));
    const front = this.frontWindow();
    if (!front || this.hidden.has(front.app)) return scene;

    // Menus and drop-down lists are windows of their own, in front of the main one.
    const windows: number[] = [];
    for (const window of windowsFrontToBack()) {
      if (window.handle === front.handle) { windows.push(window.handle); break; }
      if (window.pid === front.pid) windows.push(window.handle);
    }
    const left = Math.max(30, budgetMs - (performance.now() - started));
    const found = await this.ask({ call: 'elements', windows, limit: withTexts ? TEXTS_LIMIT : ELEMENT_LIMIT, withTexts }, left);
    if (!found) return scene;
    scene.elements = found.list
      .filter((raw) => raw.right > raw.left && raw.bottom > raw.top)
      .map((raw, i) => this.toElement(raw, i + 1))
      .filter(({ box }) => box.x + box.w / 2 > 0 && box.x + box.w / 2 < 1 && box.y + box.h / 2 > 0 && box.y + box.h / 2 < 1);
    scene.complete = found.complete;
    return scene;
  }

  async under(spot: Spot): Promise<Element | null> {
    const at = this.toPixel(spot);
    const window = windowAt(at.x, at.y);
    if (window && this.hidden.has(processFacts(pidOf(window)).app)) return null;
    const raw = await this.ask({ call: 'under', ...at }, 300);
    return raw ? this.toElement(raw, 0) : null;
  }

  /** Windows from front to back, for painting hidden apps over. */
  windows(): DeskWindow[] {
    return windowsFrontToBack();
  }

  /** Which program is in front, to give it the focus back later. */
  frontHandle(): number {
    return windowInFront();
  }

  bringForward(window: number): boolean {
    return SetForegroundWindow(window) !== 0;
  }
}

function keyCode(name: string): number {
  const vk = VK[name];
  if (vk === undefined) throw new BodyError('unsupported', `there is no key called "${name}"`);
  return vk;
}
