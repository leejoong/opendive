/** A clock, a body and a brain that exist only in memory. A minute of theirs takes a millisecond. */

import type { Clock } from '../../src/core/clock.ts';
import {
  BodyError, ServiceError,
  type Body, type BodySignal, type Brain, type Deed, type Element, type Fingerprint, type Frame, type Measure, type Scene,
  type Spot, type Turn, type Usage,
} from '../../src/core/types.ts';

/** Jumps to the next appointment whenever nothing else is left to do. */
export class FakeClock implements Clock {
  private time = 0;
  private timers: Array<{ at: number; run: () => void }> = [];
  private ticking = false;

  now(): number { return this.time; }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason); return; }
      const timer = { at: this.time + ms, run: resolve };
      this.timers.push(timer);
      signal?.addEventListener('abort', () => {
        this.timers = this.timers.filter((other) => other !== timer);
        reject(signal.reason);
      }, { once: true });
      this.kick();
    });
  }

  private kick(): void {
    if (this.ticking) return;
    this.ticking = true;
    setImmediate(() => {
      this.ticking = false;
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers.shift();
      if (!next) return;
      this.time = Math.max(this.time, next.at);
      next.run();
      if (this.timers.length > 0) this.kick();
    });
  }
}

const COLS = 32;
const ROWS = 18;

export function element(id: number, role: string, name: string, x: number, y: number, more: Partial<Element> = {}): Element {
  return { id, role, name, box: { x: x - 0.04, y: y - 0.03, w: 0.08, h: 0.06 }, enabled: true, focused: false, secret: false, ...more };
}

export interface Thing extends Partial<Element> {
  role: string;
  name: string;
  /** Its middle. */
  x: number;
  y: number;
  /** What pressing it does to the screen. */
  onPress?: (screen: FakeBody) => void;
}

/** A desktop made of named things. Pressing one paints its cells anew, unless it is dead. */
export class FakeBody implements Body {
  readonly kind = 'fake';
  readonly deeds: Deed[] = [];
  app = 'notes.exe';
  title = 'Notes';
  window = 1;
  elevated = false;
  things: Thing[] = [];
  focus: Thing | null = null;
  /** Things that swallow the press. */
  dead = new Set<string>();
  /** Fields that lose the letters typed into them. */
  deaf = false;
  armed = false;
  readonly clock: Clock;
  /** Runs right before a deed is carried out. */
  beforeDeed: ((deed: Deed) => void | Promise<void>) | null = null;
  windowsToOpen: Record<string, string> = {};

  private readonly luma = new Uint8Array(COLS * ROWS).fill(200);
  private readonly listeners = new Set<(signal: BodySignal) => void>();
  private frames = 0;

  constructor(clock: Clock) { this.clock = clock; }

  // What tests do to the screen.

  paint(x: number, y: number, reach = 1): void {
    const col = Math.floor(x * COLS);
    const row = Math.floor(y * ROWS);
    for (let r = Math.max(0, row - reach); r <= Math.min(ROWS - 1, row + reach); r++) {
      for (let c = Math.max(0, col - reach); c <= Math.min(COLS - 1, col + reach); c++) {
        this.luma[r * COLS + c] = (this.luma[r * COLS + c]! + 90) % 256;
      }
    }
  }

  signal(signal: BodySignal): void {
    for (const listener of this.listeners) listener(signal);
  }

  // What the session sees.

  private print(): Fingerprint { return { cols: COLS, rows: ROWS, luma: this.luma.slice() }; }

  private list(): Element[] {
    return this.things.map((thing, i) => {
      const { x, y, onPress: _, ...rest } = thing;
      return { ...element(i + 1, thing.role, thing.name, x, y), ...rest, focused: thing === this.focus };
    });
  }

  async look(): Promise<Frame> {
    this.frames++;
    return { id: this.frames, at: this.clock.now(), covered: [], print: this.print(), picture: { mime: 'image/jpeg', data: new Uint8Array([1]), width: 1000, height: 500 } };
  }
  async glance(): Promise<Fingerprint> { return this.print(); }
  async front(_budgetMs?: number): Promise<Scene> {
    const focus = this.focus ? this.list()[this.things.indexOf(this.focus)] ?? null : null;
    return { app: this.app, title: this.title, window: this.window, elevated: this.elevated, focus: focus && { ...focus }, elements: [], complete: false };
  }
  async read(_budgetMs: number, withTexts = false, _near?: Spot | null): Promise<Scene> {
    return { ...(await this.front()), elements: this.list().filter(({ role }) => withTexts || role !== 'text'), complete: true };
  }
  async under(at: Spot, _budgetMs?: number): Promise<Element | null | undefined> {
    return this.list().find(({ box }) => at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h) ?? null;
  }
  async behind(_at: Spot): Promise<Pick<Scene, 'app' | 'title' | 'window' | 'elevated'> | null> { return null; }

  async act(deed: Deed): Promise<void> {
    if (!this.armed) throw new BodyError('no-guard', 'the guard is off duty');
    await this.beforeDeed?.(deed);
    if (!this.armed) throw new BodyError('paused', 'the person took over');
    if (this.elevated) throw new BodyError('elevated', 'this window runs as administrator');
    this.deeds.push(deed);
    await this.clock.sleep(20);
    if (deed.do === 'click') {
      const hit = this.things.find(({ x, y }) => Math.abs(x - deed.at.x) <= 0.04 && Math.abs(y - deed.at.y) <= 0.03);
      if (!hit || this.dead.has(hit.name)) return;
      if (hit.role === 'edit') this.focus = hit;
      this.paint(hit.x, hit.y);
      hit.onPress?.(this);
    } else if (deed.do === 'type' && this.focus && !this.deaf) {
      this.focus.value = (this.focus.value ?? '') + deed.text;
      this.focus.beforeCaret = this.focus.value;
      this.paint(this.focus.x, this.focus.y);
    } else if (deed.do === 'open') {
      const title = this.windowsToOpen[deed.what];
      if (title === undefined) throw new BodyError('not-found', `there is no app called "${deed.what}"`);
      this.app = `${deed.what.toLowerCase()}.exe`;
      this.title = title;
      this.paint(0.5, 0.5, 8);
    }
  }

  async arm(on: boolean): Promise<void> { this.armed = on; }
  letGo(): void {}
  onSignal(listener: (signal: BodySignal) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async close(): Promise<void> {}
}

export type Answer = string | Error | ((turn: Turn, signal: AbortSignal) => string | AsyncGenerator<string, Usage, void>);

/** Gives its answers in order, piece by piece, 20 milliseconds apart. */
export class FakeBrain implements Brain {
  id = 'fake';
  readonly label = 'fake';
  readonly measure: Measure = 'pixels';
  sees = true;
  hasty = false;
  price: Brain['price'] = { input: 1, output: 4 };
  readonly turns: Turn[] = [];
  private readonly answers: Answer[];
  private readonly clock: Clock;

  constructor(clock: Clock, answers: Answer[]) {
    this.clock = clock;
    this.answers = answers;
  }

  async *think(turn: Turn, signal: AbortSignal): AsyncGenerator<string, Usage, void> {
    this.turns.push(turn);
    const answer = this.answers[this.turns.length - 1];
    if (answer === undefined) throw new ServiceError('request', `no answer was prepared for turn ${this.turns.length}`);
    if (answer instanceof Error) throw answer;
    const text = typeof answer === 'function' ? answer(turn, signal) : answer;
    if (typeof text !== 'string') return yield* text;
    for (let at = 0; at < text.length; at += 9) {
      await this.clock.sleep(20, signal);
      yield text.slice(at, at + 9);
    }
    return { inputTokens: 1000, outputTokens: 50 };
  }
}
