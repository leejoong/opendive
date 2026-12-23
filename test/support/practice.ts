/** Starts Electron with a hidden practice desk and lets a test use it from outside. */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { BenchOptions, BenchResult } from '../../src/bench/run.ts';
import type { PracticeBody } from '../../src/body/practice.ts';
import { BodyError, type BodyErrorCode, type Element, type Language } from '../../src/core/types.ts';
import { pack, unpack } from './messages.ts';

type Shared = Pick<PracticeBody, 'look' | 'glance' | 'read' | 'front' | 'under' | 'act' | 'state' | 'reset' | 'close'>;

export type BenchCall = Pick<BenchOptions, 'only' | 'times'> & {
  /** Answers for a brain that gives one of them in every turn. */
  script?: string[];
  /** It writes on without looking what its steps have brought up. */
  isHasty?: boolean;
  /** The service of the brain refuses the key. */
  isBroken?: boolean;
};

export interface RemoteDesk extends Shared {
  letGo(): Promise<void>;
  /** Runs a piece of script in the page. */
  page<T>(script: string): Promise<T>;
  /** One command of the browser's own debugging protocol. */
  command<T>(name: string, parameters?: object): Promise<T>;
  /** Where each window of this Electron was, or wanted to be, on the screen. */
  shownAt(): Promise<Array<{ x: number; y: number; width: number; height: number }>>;
  /** Lets the next pictures fail, as they do in a window that has only just opened. */
  failToDraw(times: number): Promise<void>;
  /** Ends the process of the page: now, and resolves when it is gone, or while the next desk is loading. */
  crash(when: 'now' | 'loading'): Promise<void>;
  /** Runs the benchmark on a hidden desk of its own, with the scripted brain unless told otherwise. The file it writes is read and removed. */
  bench(options: BenchCall): Promise<BenchResult & { written: string; printed: string }>;
}

const CALLS = ['look', 'glance', 'read', 'front', 'under', 'act', 'state', 'reset', 'close', 'letGo', 'page', 'command', 'shownAt', 'failToDraw', 'crash', 'bench'] as const;

export interface Question {
  id: number;
  language: Language;
  visible: boolean;
  call: (typeof CALLS)[number];
  args: unknown[];
}

/** Asking the package itself for its path would download Electron where it is missing. */
export function electronPath(): string | null {
  try {
    const folder = path.dirname(createRequire(import.meta.url).resolve('electron/package.json'));
    const file = path.join(folder, 'dist', readFileSync(path.join(folder, 'path.txt'), 'utf8'));
    return existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/** Since 23.10, Ubuntu only lets a program build a sandbox when its helper belongs to root. */
function hasNoSandbox(): boolean {
  try {
    const isRestricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1';
    return isRestricted && statSync(path.join(path.dirname(electronPath()!), 'chrome-sandbox')).uid !== 0;
  } catch {
    return false;
  }
}

/** Why the desk cannot be opened here, or false when it can. Made for the `skip` option of a test. */
export const cannotOpen: string | false = electronPath() === null ? 'Electron is not here yet, get it with: npx install-electron'
  : process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? 'Electron needs a display on Linux, use xvfb-run'
    : hasNoSandbox() ? 'Ubuntu does not let Electron build its sandbox yet, CONTRIBUTING.md says how to change that'
      : false;

export interface Desks {
  /** The desk in this language, opened at the first call. The one for people is a common window, kept off the screen. */
  desk(language: Language, visible?: boolean): RemoteDesk;
  stop(): void;
}

/** Test files run side by side, so each of them needs a folder of its own for Electron's data. */
export async function startDesks(folder: string): Promise<Desks> {
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const child = spawn(electronPath()!, [path.join(import.meta.dirname, 'practice-main.ts'), folder], {
    env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true,
  });
  let trouble = '';
  child.stderr!.on('data', (text) => { trouble = (trouble + text).slice(-2000); });

  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  await new Promise<void>((resolve, reject) => {
    child.once('message', () => resolve());
    child.once('error', reject);
    child.once('exit', (code) => {
      const error = new Error(`Electron ended with code ${code}: ${trouble}`);
      reject(error);
      for (const { reject: fail } of waiting.values()) fail(error);
    });
  });
  child.on('message', (text: string) => {
    const { id, value, error }: { id: number; value?: unknown; error?: { message: string; code?: BodyErrorCode } } = unpack(text);
    const question = waiting.get(id);
    waiting.delete(id);
    if (error) question?.reject(error.code ? new BodyError(error.code, error.message) : new Error(error.message));
    else question?.resolve(value);
  });

  let asked = 0;
  const ask = (question: Omit<Question, 'id'>): Promise<any> => new Promise((resolve, reject) => {
    const id = ++asked;
    waiting.set(id, { resolve, reject });
    child.send(pack({ id, ...question } satisfies Question));
  });
  return {
    desk: (language, visible = false) =>
      Object.fromEntries(CALLS.map((call) => [call, (...args: unknown[]) => ask({ language, visible, call, args })])) as unknown as RemoteDesk,
    stop: () => {
      // It is gone at once, but a busy Windows may take half a minute to say so. Nobody waits for that.
      child.kill('SIGKILL');
      if (child.connected) child.disconnect();
      child.stderr!.destroy();
      child.unref();
    },
  };
}

// ───────────────────────────── what a person would do ─────────────────────────────

/** Hands that find things by what they are called, as a person does. */
export class Hands {
  readonly desk: RemoteDesk;
  constructor(desk: RemoteDesk) { this.desk = desk; }

  /** Waits a moment for a thing to appear, because menus and lists take their time. */
  async find(role: string, name: string | RegExp): Promise<Element> {
    const isIt = (element: Element): boolean => element.role === role && (typeof name === 'string' ? element.name === name : name.test(element.name));
    let elements: Element[] = [];
    for (const start = performance.now(); performance.now() - start < 2000;) {
      elements = (await this.desk.read(1000)).elements;
      const found = elements.find(isIt);
      if (found) return found;
    }
    throw new Error(`there is no ${role} ${name} on the desk, only ${elements.map((element) => `${element.role} "${element.name}"`).join(', ')}`);
  }

  async click(role: string, name: string | RegExp, button: 'left' | 'right' = 'left', count: 1 | 2 = 1): Promise<void> {
    await this.desk.act({ do: 'click', at: middle(await this.find(role, name)), button, count, mods: [] });
  }

  async drag(from: [role: string, name: string], to: [role: string, name: string]): Promise<void> {
    await this.desk.act({ do: 'drag', from: middle(await this.find(...from)), to: middle(await this.find(...to)) });
  }

  async scroll(role: string, name: string | RegExp, direction: 'up' | 'down', notches: number): Promise<void> {
    await this.desk.act({ do: 'scroll', at: middle(await this.find(role, name)), direction, notches });
  }

  open(what: string): Promise<void> { return this.desk.act({ do: 'open', what }); }
  type(text: string): Promise<void> { return this.desk.act({ do: 'type', text }); }
  press(...keys: string[]): Promise<void> { return this.desk.act({ do: 'press', keys }); }
}

export const middle = ({ box }: Element): { x: number; y: number } => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
