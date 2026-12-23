/** Another try for what may fail in passing, with a little more time before each. */

import { realClock, type Clock } from './clock.ts';

const PAUSES_MS = [300, 1500];

/** Gives the error when no try helps, or as soon as another one is of no use. */
export async function tryAgain<T>(attempt: () => Promise<T>, isOfNoUse: () => boolean = () => false, clock: Clock = realClock): Promise<T> {
  for (const pause of PAUSES_MS) {
    try {
      return await attempt();
    } catch (error) {
      if (!isOfNoUse()) await clock.sleep(pause);
      if (isOfNoUse()) throw error;
    }
  }
  return attempt();
}
