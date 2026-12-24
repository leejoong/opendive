/** Starts the whole app in a box, where no window appears, and lets a test use it as a person would. */

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Settings } from '../../src/app/store.ts';
import { electronPath } from './practice.ts';

export type Part = 'bar' | 'overlay' | 'settings' | 'practice';

export interface AppQuestion {
  id: number;
  call: 'isShown' | 'page' | 'type' | 'press' | 'closeWindow' | 'menu' | 'hands' | 'handsComing' | 'endHands' | 'talk' | 'goTo' | 'brought' | 'later' | 'spelling' | 'again' | 'quit';
  args: unknown[];
}

const LONGEST_WAIT_MS = 30_000;

export class BoxedApp {
  /** Where it keeps its files. */
  readonly folder: string;
  /** What went wrong inside, although nobody asked. */
  readonly troubles: string[] = [];
  /** Settles when the process has ended, with its exit code. */
  readonly ended: Promise<number | null>;
  private readonly child;
  private readonly waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private asked = 0;

  constructor(context: TestContext, settings: Partial<Settings>, ...flags: string[]) {
    const folder = this.folder = path.join(import.meta.dirname, '../../.dev/electron', `app-${context.name.replace(/\W+/g, '-')}`);
    rmSync(folder, { recursive: true, force: true });
    const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
    this.child = spawn(electronPath()!, [path.join(import.meta.dirname, 'app-main.ts'), folder, JSON.stringify(settings), ...flags], {
      env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    this.child.on('message', ({ id, value, error, trouble }: { id: number; value?: unknown; error?: string; trouble?: string }) => {
      if (trouble !== undefined) this.troubles.push(trouble);
      const question = this.waiting.get(id);
      this.waiting.delete(id);
      if (error === undefined) question?.resolve(value);
      else question?.reject(new Error(error));
    });
    this.ended = new Promise((resolve) => this.child.once('exit', (code) => {
      resolve(code);
      for (const { reject } of this.waiting.values()) reject(new Error(`the app ended with code ${code}: ${this.troubles.join('\n')}`));
    }));
    context.after(() => { this.child.kill('SIGKILL'); });
  }

  private ask<T>(call: AppQuestion['call'], ...args: unknown[]): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++this.asked;
      this.waiting.set(id, { resolve, reject });
      this.child.send({ id, call, args } satisfies AppQuestion);
    });
  }

  isShown(part: Part): Promise<boolean> { return this.ask('isShown', part); }
  page<T>(part: Part, code: string): Promise<T> { return this.ask('page', part, code); }
  /** Types into the field that has the focus. */
  type(part: Part, text: string): Promise<void> { return this.ask('type', part, text); }
  /** Types it and presses Enter. */
  write(part: Part, text: string): Promise<void> { return this.ask('type', part, text, true); }
  /** A press with the button of the mouse, with all that follows from it. */
  press(part: Part, selector: string): Promise<void> { return this.ask('press', part, selector); }
  closeWindow(part: Part): Promise<void> { return this.ask('closeWindow', part); }
  /** Picks a line of the menu in the task bar. */
  menu(line: 'ask' | 'practice' | 'settings'): Promise<void> { return this.ask('menu', ['ask', 'practice', 'settings'].indexOf(line)); }
  /** How often it has got hands for the real desktop, which only exists in memory here. */
  hands(): Promise<number> { return this.ask('hands'); }
  /** Whether new ones are on their way at this moment. */
  handsComing(): Promise<boolean> { return this.ask('handsComing'); }
  endHands(): Promise<void> { return this.ask('endHands'); }
  /** The talk shortcut on that desktop goes down or up. */
  talk(down: boolean): Promise<void> { return this.ask('talk', down); }
  /** The person goes to another window there. */
  goTo(window: number): Promise<void> { return this.ask('goTo', window); }
  /** All windows that the app has brought to the front there. */
  brought(): Promise<number[]> { return this.ask('brought'); }
  /** Lets the clock of the app jump ahead. */
  later(ms: number): Promise<void> { return this.ask('later', ms); }
  /** The languages in which its pages check the spelling. */
  spelling(): Promise<string[]> { return this.ask('spelling'); }
  /** Somebody starts it once more, although it is running. */
  again(...flags: string[]): Promise<void> { return this.ask('again', flags); }
  quit(times = 1): void { this.ask('quit', times).catch(() => {}); }

  /** Waits until the page shows something that fits, and gives its text. */
  async until(part: Part, selector: string, words = /(?:)/): Promise<string> {
    let last: string | null = null;
    for (const start = performance.now(); performance.now() - start < LONGEST_WAIT_MS; await sleep(40)) {
      last = await this.page<string | null>(part, `document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`) ?? null;
      if (last !== null && words.test(last)) return last;
    }
    const all = await this.page<string>(part, 'document.body.innerText');
    throw new Error(`${selector} ${words} never came to the ${part}. It shows: ${all}. ${this.troubles.join('\n')}`);
  }

  async click(part: Part, selector: string): Promise<void> {
    await this.until(part, selector);
    await this.page(part, `document.querySelector(${JSON.stringify(selector)}).click()`);
  }

  async untilTrue(check: () => boolean | Promise<boolean>, otherwise = 'that never came true'): Promise<void> {
    for (const start = performance.now(); performance.now() - start < LONGEST_WAIT_MS; await sleep(40)) if (await check()) return;
    throw new Error(`${otherwise}. ${this.troubles.join('\n')}`);
  }

  untilShown(part: Part, isShown: boolean): Promise<void> {
    return this.untilTrue(async () => await this.isShown(part) === isShown, `the ${part} is still ${isShown ? 'hidden' : 'shown'}`);
  }
}
