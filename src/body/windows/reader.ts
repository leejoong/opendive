/**
 * The reader thread. Asking another program about its buttons can take a while
 * and sometimes hangs, so it happens here and never in the way of the hands.
 */

import { parentPort } from 'node:worker_threads';
import type { Pixel } from './places.ts';
import type { RawElement } from './elements.ts';
import { Automation } from './uia.ts';

export type ReaderCall =
  | { call: 'elements'; window: number; limit: number; withTexts: boolean; near: Pixel | null }
  | { call: 'focused' }
  | { call: 'under'; x: number; y: number };

export interface ReaderResults {
  elements: { list: RawElement[]; complete: boolean };
  focused: RawElement | null;
  under: RawElement | null;
}

/** Nobody waits for the answer any more after this moment, on the clock of Date.now(). */
export interface ReaderQuestion {
  id: number;
  call: ReaderCall;
  until: number;
}

const automation = new Automation();

function answer(call: ReaderCall): ReaderResults[ReaderCall['call']] {
  switch (call.call) {
    case 'elements': return automation.elements(call.window, call.limit, call.withTexts, call.near);
    case 'focused': return automation.focused();
    case 'under': return automation.under(call.x, call.y);
  }
}

parentPort!.on('message', ({ id, call, until }: ReaderQuestion) => {
  try {
    // A slow program must not keep the next question waiting with one that was given up.
    if (Date.now() > until) throw new Error('too late');
    parentPort!.postMessage({ id, value: answer(call) });
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
parentPort!.postMessage({ id: 0, value: 'ready' });
