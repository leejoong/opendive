/**
 * The process the hands live in. A crash inside Windows' own libraries ends
 * this process and not the app, and the app then says so.
 */

import { BodyError } from '../../core/types.ts';
import { Hands, type HandsOptions } from './hands.ts';

export type HandsCall = { id: number; call: string; args: unknown[] };
export type HandsReply =
  | { id: number; value: unknown }
  | { id: number; error: { code: string; message: string } }
  | { event: 'signal'; signal: Parameters<HandsOptions['onSignal']>[0] };

interface Port {
  send(message: HandsReply): void;
  listen(handler: (message: HandsCall) => void): void;
}

/** The same file runs as an Electron utility process and, in tests, as a plain child of Node. */
function openPort(): Port {
  const electron = (process as unknown as {
    parentPort?: { postMessage(m: unknown): void; on(e: 'message', h: (e: { data: HandsCall }) => void): void };
  }).parentPort;
  if (electron) {
    return { send: (m) => electron.postMessage(m), listen: (h) => electron.on('message', (e) => h(e.data)) };
  }
  return { send: (m) => process.send?.(m), listen: (h) => process.on('message', (m) => h(m as HandsCall)) };
}

const port = openPort();
let hands: Hands | null = null;

const calls: Record<string, (hands: Hands, ...args: any[]) => unknown> = {
  act: (h, deed) => h.act(deed),
  arm: (h, on) => h.arm(on),
  letGo: (h) => h.letGo(),
  // Between two plain processes, a missing number arrives as null.
  front: (h, budget) => h.front(budget ?? undefined),
  read: (h, budget, withTexts, near) => h.read(budget, withTexts, near),
  under: (h, spot, budget) => h.under(spot, budget ?? undefined),
  behind: (h, spot) => h.behind(spot),
  windows: (h) => h.windows(),
  place: (h) => h.place(),
  meet: (h) => h.meet(),
  frontHandle: (h) => h.frontHandle(),
  bringForward: (h, window) => h.bringForward(window),
  makeWay: (h) => h.makeWay(),
  setTalk: (h, chord) => h.setTalk(chord),
  setDisplay: (h, display) => { h.display = display; },
  setPace: (h, pace) => { h.pace = pace; },
  setHidden: (h, names: string[]) => { h.hidden = new Set(names); },
};

port.listen(async ({ id, call, args }) => {
  try {
    if (call === 'start') {
      const ourselves = args[0] as number[];
      hands = new Hands({
        ourselves: [...ourselves, process.pid],
        onSignal: (signal) => port.send({ event: 'signal', signal }),
        // Without a guard the hands stay still for good. The app hears of it and opens the desk again.
        onEnd: () => process.exit(1),
      });
      await hands.start();
      port.send({ id, value: hands.display });
      return;
    }
    const run = calls[call];
    if (!hands || !run) throw new BodyError('unsupported', `the hands cannot "${call}"`);
    port.send({ id, value: await run(hands, ...args) });
  } catch (error) {
    const code = error instanceof BodyError ? error.code : 'blocked';
    port.send({ id, error: { code, message: error instanceof Error ? error.message : String(error) } });
  }
});

process.on('disconnect', () => process.exit(0));
