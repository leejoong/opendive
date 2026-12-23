/** The app's side of the hands: starts their process and calls them. */

import { fileURLToPath } from 'node:url';
import { utilityProcess, type UtilityProcess } from 'electron';
import { BodyError, type BodyErrorCode, type BodySignal } from '../../core/types.ts';
import type { HandsCall, HandsReply } from './host.ts';

export class HandsClient {
  private readonly process: UtilityProcess;
  private readonly calls = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private next = 1;
  private over = false;

  constructor(onSignal: (signal: BodySignal) => void, onEnd: () => void) {
    this.process = utilityProcess.fork(fileURLToPath(new URL('./host.js', import.meta.url)), [], { serviceName: 'OpenDive hands' });
    this.process.on('message', (message: HandsReply) => {
      if ('event' in message) { onSignal(message.signal); return; }
      const call = this.calls.get(message.id);
      this.calls.delete(message.id);
      if ('error' in message) call?.reject(new BodyError(message.error.code as BodyErrorCode, message.error.message));
      else call?.resolve(message.value);
    });
    this.process.on('exit', () => {
      this.over = true;
      for (const { reject } of this.calls.values()) reject(new BodyError('no-guard', 'the hands ended'));
      this.calls.clear();
      onEnd();
    });
  }

  call<T = void>(name: string, ...args: unknown[]): Promise<T> {
    if (this.over) return Promise.reject(new BodyError('no-guard', 'the hands ended'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.process.postMessage({ id, call: name, args } satisfies HandsCall);
    });
  }

  /** Resolves when their process is gone, and with it what it had to itself, such as the talk shortcut. */
  end(): Promise<void> {
    return new Promise((resolve) => {
      if (this.over) { resolve(); return; }
      this.process.once('exit', () => resolve());
      this.process.kill();
    });
  }
}
