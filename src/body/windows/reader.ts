/**
 * The reader thread. Asking another program about its buttons can take a while
 * and sometimes hangs, so it happens here and never in the way of the hands.
 */

import { parentPort } from 'node:worker_threads';
import { Automation, type RawElement } from './uia.ts';

export type ReaderCall =
  | { call: 'elements'; windows: number[]; limit: number; withTexts: boolean }
  | { call: 'focused' }
  | { call: 'under'; x: number; y: number };

export interface ReaderResults {
  elements: { list: RawElement[]; complete: boolean };
  focused: RawElement | null;
  under: RawElement | null;
}

const automation = new Automation();

function answer(call: ReaderCall): ReaderResults[ReaderCall['call']] {
  switch (call.call) {
    case 'elements': {
      const list: RawElement[] = [];
      let complete = true;
      for (const window of call.windows) {
        const part = automation.elements(window, call.limit - list.length, call.withTexts);
        list.push(...part.list);
        complete &&= part.complete;
        if (list.length >= call.limit) break;
      }
      return { list, complete };
    }
    case 'focused': return automation.focused();
    case 'under': return automation.under(call.x, call.y);
  }
}

parentPort!.on('message', ({ id, call }: { id: number; call: ReaderCall }) => {
  try {
    parentPort!.postMessage({ id, value: answer(call) });
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
parentPort!.postMessage({ id: 0, value: 'ready' });
