/** What the hands and their guard agree on. */

import type { Chord, Signal } from '../../core/watcher.ts';

/** Places in the shared memory, as indexes of an Int32Array. */
export const SHARED = {
  /** Clock of the last heartbeat, in milliseconds, cut to 31 bits. */
  beat: 0,
  /** 1 from the moment the person takes over, or begins to speak, until the next arming. */
  taken: 1,
  /** 1 while the guard looks for a takeover. */
  armed: 2,
  /** 1 asks the guard to end. */
  quit: 3,
  /** Windows' number of the guard's thread, to wake it. */
  thread: 4,
  /** Number of the last wish of the hands (see Hands.arm) the guard has heard. */
  wish: 5,
  /** What became of the talk shortcut: 0 not decided yet, 1 it is ours, 2 another program has it. */
  talk: 6,
} as const;

export const SHARED_BYTES = 8 * 4;

/** Private window messages (WM_APP and up) that reach the guard while it waits. */
export const ARM_MESSAGE = 0x8001;
export const TALK_MESSAGE = 0x8002;

/** The guard beats every 50 ms. This much silence means it is gone. */
export const GUARD_SILENCE_MS = 1500;

export interface GuardData {
  shared: SharedArrayBuffer;
}

export type GuardNews =
  | { type: 'ready' }
  | { type: 'broken'; why: string }
  | { type: 'signal'; signal: Signal };

/** Whether the hands have to stop for it. They do for everything but the end of the talking. */
export const endsWork = (signal: Signal): boolean => signal.type !== 'talk' || signal.down;

/** A shortcut in one number, to fit into a window message. */
export function packChord(chord: Chord | null): number {
  if (!chord) return 0;
  const bits = (['ctrl', 'alt', 'shift', 'win'] as const)
    .reduce((sum, mod, bit) => sum | (chord.mods.includes(mod) ? 0x100 << bit : 0), 0);
  return bits | chord.vk;
}
