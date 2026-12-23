/** A brain that knows its lines already, for commands that need no thinking. */

import { stepLine } from '../core/prompt.ts';
import type { Brain, Step } from '../core/types.ts';

export function fixedBrain(steps: readonly Step[]): Brain {
  let asked = false;
  return {
    label: 'OpenDive',
    // Nothing is sent anywhere, and the short list of elements is read faster than the long one.
    sees: true,
    measure: 'thousand',
    price: null,
    async *think() {
      if (!asked) yield `${steps.map(stepLine).join('\n')}\n`;
      asked = true;
      yield 'done ""\n';
      return { inputTokens: 0, outputTokens: 0 };
    },
  };
}
