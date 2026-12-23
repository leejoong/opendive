/**
 * What the bar and the overlay are told to show, and what they answer. The
 * pages know nothing else: every sentence arrives finished, in the person's
 * language.
 */

import type { Picture, ProofLevel, Spot } from '../core/types.ts';

/** Some people always click twice. For so long the bar still takes the second click, and nothing is done on the screen. */
export const TWICE_MS = 300;

/** One knot on the line. */
export interface StepView {
  text: string;
  /** Null while it runs. */
  level: ProofLevel | null;
  /** What the computer showed. */
  proof: string;
}

export interface ButtonView {
  text: string;
  sends: FromBar;
  /** The one that lets something happen. There is at most one. */
  strong?: boolean;
}

export type BarView =
  | { show: 'nothing' }
  /** The examples are whole requests, and a click on one sends it. */
  | { show: 'typing'; hint: string; detail: string; examples: readonly string[] }
  /** Nobody should speak before the microphone is open, or after it was unplugged. Then something else stands there. */
  | { show: 'listening'; text: string; before: string; after: string }
  | { show: 'working'; text: string; steps: StepView[] }
  | { show: 'message'; text: string; detail: string; steps: StepView[]; buttons: ButtonView[] }
  /** With the piece of the screen it is about, when it is about one. The note says what became of a spoken answer. */
  | { show: 'approval'; text: string; about: string; where: string; piece: { picture: Picture; spot: Spot } | null; note: string; buttons: ButtonView[] }
  | { show: 'question'; text: string; hint: string; note: string };

export type ToBar =
  /** The microphone can be open on top of any view, for a spoken yes or an answer. */
  | { do: 'show'; view: BarView; microphone: boolean }
  | { do: 'record' }
  | { do: 'stop-recording'; isWanted: boolean }
  | { do: 'speak'; text: string; language: string }
  | { do: 'hush' };

export type FromBar =
  /** The answer to every 'show', and to every change of its size after that. */
  | { do: 'height'; pixels: number }
  | { do: 'words'; words: string }
  /** Without a recording the microphone was not open yet when the shortcut was let go, or there is a problem with it. */
  | { do: 'sound'; wav: Uint8Array | null; problem?: string }
  | { do: 'yes' }
  | { do: 'no' }
  | { do: 'go-on' }
  | { do: 'stop' }
  | { do: 'close' }
  /** The mouse is over the bar, or left it. */
  | { do: 'hover'; on: boolean }
  | { do: 'settings' }
  /** The person has something else to ask for. */
  | { do: 'ask' };

/** Places are fractions of the overlay. */
export type ToOverlay =
  | { do: 'aim'; x: number; y: number }
  | { do: 'proof'; level: ProofLevel }
  | { do: 'point'; x: number; y: number; text: string }
  | { do: 'clear' };
