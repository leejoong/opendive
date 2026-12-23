import type { Turn, Usage } from './types.ts';

/** For services that do not say what an answer took, and for answers that were cut off. Four letters are about one token. */
export function estimate(turn: Turn, written: string): Usage {
  return {
    inputTokens: Math.round((turn.system.length + turn.text.length) / 4) + (turn.picture ? 1200 : 0),
    outputTokens: Math.round(written.length / 3),
  };
}
