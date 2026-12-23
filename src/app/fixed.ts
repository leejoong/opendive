/** A brain that knows its lines already, for commands that need no thinking. */

import { CUT_SHORT, stepLine } from '../core/prompt.ts';
import type { Brain, Step } from '../core/types.ts';

export function fixedBrain(steps: readonly Step[]): Brain {
  return {
    id: 'nobody',
    label: 'OpenDive',
    // Nothing is sent anywhere, and the short list of elements is read faster than the long one.
    sees: true,
    measure: 'thousand',
    price: null,
    async *think({ text }) {
      // What did not work or was not allowed is not tried again. What the person has cut short is still to be done when they say "go on".
      const past = text.split('\n');
      const isOver = (step: string): boolean => {
        const last = past.findLast((line) => line.startsWith(`${step}  => `) || line.startsWith('person: no'));
        return last !== undefined && !last.includes(CUT_SHORT);
      };
      yield [...steps.map(stepLine).filter((step) => !isOver(step)), 'done ""\n'].join('\n');
      return { inputTokens: 0, outputTokens: 0 };
    },
  };
}
