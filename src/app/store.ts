/**
 * What the person has chosen, in one small file they can read. Keys lie in a
 * second file, locked by the operating system: nobody but this user on this
 * computer can open them.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BrainSetup } from '../brains/index.ts';
import type { Language } from '../core/types.ts';

/** The model in use, with what its test has shown. The key is kept elsewhere. */
export type ChosenBrain = Omit<BrainSetup, 'key'>;

export interface Settings {
  language: Language;
  /** Null until the person has picked a model. */
  brain: ChosenBrain | null;
  /** Null when talking is switched off. */
  ears: { service: string; model?: string; baseUrl?: string } | null;
  /** Names of keys, such as ['ctrl', 'alt', 'space']. */
  talk: string[];
  pace: 'calm' | 'normal' | 'fast';
  /** Program names whose windows are painted over and never touched. */
  hidden: string[];
  /** Read questions aloud. */
  speak: boolean;
}

/** Locks and unlocks text. Electron's safeStorage does this in the app. */
export interface Lock {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(locked: Buffer): string;
}

export class Store {
  private readonly folder: string;
  private readonly lock: Lock;
  private readonly keys: Record<string, string>;
  settings: Settings;

  constructor(folder: string, lock: Lock, defaults: Settings) {
    this.folder = folder;
    this.lock = lock;
    mkdirSync(folder, { recursive: true });
    this.settings = { ...defaults, ...this.read<Partial<Settings>>('settings.json') };
    this.keys = { ...this.read<Record<string, string>>('keys.json') };
  }

  /** Null when there is none yet. One that cannot be read ends the start, because the next change would overwrite it. */
  private read<T>(name: string): T | null {
    const file = path.join(this.folder, name);
    let text: string;
    try {
      text = patiently(() => readFileSync(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      // Some editors put a mark at the beginning that is no part of the text.
      return JSON.parse(text.replace(/^\uFEFF/, '')) as T;
    } catch {
      // Somebody edited it and slipped. Start afresh, but do not lose their work.
      renameSync(file, `${file}.broken`);
      return null;
    }
  }

  /** Written beside and moved over, so that a power cut never leaves half a file. */
  private write(name: string, content: unknown): void {
    const file = path.join(this.folder, name);
    writeFileSync(`${file}.new`, `${JSON.stringify(content, null, 2)}\n`);
    patiently(() => renameSync(`${file}.new`, file));
  }

  change(settings: Partial<Settings>): void {
    this.settings = { ...this.settings, ...settings };
    this.write('settings.json', this.settings);
  }

  get canKeepKeys(): boolean {
    return this.lock.isEncryptionAvailable();
  }

  /** The names of all keys that can be opened here. */
  get kept(): string[] {
    return Object.keys(this.keys).filter((name) => this.key(name) !== '');
  }

  /** Empty when there is none, or when it was locked on another computer. */
  key(name: string): string {
    const locked = this.keys[name];
    if (!locked) return '';
    try {
      return this.lock.decryptString(Buffer.from(locked, 'base64'));
    } catch {
      return '';
    }
  }

  /** An empty key forgets the old one. */
  setKey(name: string, key: string): void {
    if (key === '') delete this.keys[name];
    else this.keys[name] = this.lock.encryptString(key).toString('base64');
    this.write('keys.json', this.keys);
  }
}

/** A virus scanner or a backup may hold a file for a moment. */
function patiently<T>(work: () => T): T {
  for (let tries = 1; ; tries++) {
    try {
      return work();
    } catch (error) {
      if (tries === 10 || !/^(EBUSY|EPERM|EACCES)$/.test((error as NodeJS.ErrnoException).code ?? '')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}
