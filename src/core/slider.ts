/**
 * Sets a slider to a number. Nobody knows beforehand how far one press of an
 * arrow key moves it, but it says itself where it stands, so that is found out
 * on the way.
 */

import type { Clock } from './clock.ts';
import { nameOf } from './proof.ts';
import { BodyError, type Body, type Element, type Proof } from './types.ts';

/** More presses than this take too long to watch. The number then probably counts something else than the slider does. */
const MOST_PRESSES = 250;
const ANSWER_MS = 400;
const LOOK_EVERY_MS = 30;

/** What somebody types who wants a slider to stand at a number: '30' or '30 %'. */
export const isAmount = (typed: string): boolean => /^\s*-?\d+(?:[.,]\d+)?\s*%?\s*$/.test(typed);

/** The number in '30', '30 %' and 'Volume 30'. There is none in 'loud', and '1:30' has more than one. */
export function amountIn(text: string | undefined): number | null {
  const found = /^\D*?(-?\d+(?:[.,]\d+)?)\D*$/.exec(text ?? '');
  return found ? Number(found[1]!.replace(',', '.')) : null;
}

export interface Hand {
  body: Pick<Body, 'act' | 'front'>;
  clock: Clock;
  signal: AbortSignal;
}

/** Moves the slider that has the keyboard focus, and tells where it stands in the end. */
export async function slide(typed: string, { body, clock, signal }: Hand): Promise<Proof> {
  const { app, window, focus } = await body.front();
  /** A window that comes to the front in the middle of it must not get the rest of the keys. */
  const slider = async (): Promise<Element | null> => {
    const now = await body.front();
    if (now.app !== app || now.window !== window) throw new BodyError('blocked', 'another window came to the front in the middle of it, so the slider was not moved any further');
    return now.focus?.role === 'slider' ? now.focus : null;
  };
  const wanted = amountIn(typed);
  const first = focus?.role === 'slider' ? focus : null;
  let at = amountIn(first?.value);
  if (!first || at === null || wanted === null) {
    return { level: 'failed', detail: 'this slider does not say where it stands. Use press right or press left, and look where it goes' };
  }
  const name = `the ${nameOf(first)}`;
  if (at === wanted) return { level: 'shown', detail: `${name} stands at "${at}" already`, idle: true };

  /** How far one press of the right arrow moves it. */
  let step: number | null = null;
  let left = MOST_PRESSES;
  for (;;) {
    const presses: number = step === null ? Math.sign(wanted - at) : Math.round((wanted - at) / step);
    if (presses === 0) return { level: 'reacted', detail: `${name} is now at "${at}"; ${wanted} lies between two of its steps` };
    if (Math.abs(presses) > left) return { level: 'reacted', detail: `${name} is now at "${at}"; one press of an arrow key moves it by no more than ${Number(Math.abs(step!).toPrecision(2))}` };
    left -= Math.abs(presses);
    for (let n = 0; n < Math.abs(presses); n++) {
      signal.throwIfAborted();
      await slider();
      await body.act({ do: 'press', keys: [presses > 0 ? 'right' : 'left'] });
    }
    const now = await settled(async () => amountIn((await slider())?.value), at, clock, signal);
    if (now === wanted) return { level: 'shown', detail: `${name} is now at "${now}"` };
    if (now === null || now === at) {
      return step === null ? { level: 'nothing', detail: `the arrow keys do not move ${name}; it stands at "${at}"` } : { level: 'reacted', detail: `${name} is now at "${at}" and goes no further` };
    }
    step = (now - at) / presses;
    at = now;
  }
}

/** A program takes a moment to show where its slider stands. Waits for something new, and then until it stays so. */
async function settled(read: () => Promise<number | null>, before: number, clock: Clock, signal: AbortSignal): Promise<number | null> {
  const start = clock.now();
  let last: number | null = before;
  for (;;) {
    const now = await read();
    if (now !== before && now === last) return now;
    last = now;
    if (clock.now() - start >= ANSWER_MS) return now;
    await clock.sleep(LOOK_EVERY_MS, signal);
  }
}
