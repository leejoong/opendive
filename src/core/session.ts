/** The loop between a brain and a body. */

import type {
  ApprovalRequest, Body, Brain, Outcome, SessionEvent, SessionState,
} from './types.ts';

export type Language = 'en' | 'ko';

export interface SessionOptions {
  body: Body;
  brain: Brain;
  /** What the person asked for, in their own words. */
  request: string;
  language: Language;
  /** Lower-case program names that are neither shown to the brain nor touched. */
  hidden?: ReadonlySet<string>;
  limits?: { turns?: number; dollars?: number };
  /** Shows the question and resolves with the person's yes or no. */
  approve(request: ApprovalRequest, signal: AbortSignal): Promise<boolean>;
  /** Resolves with the person's words, or null when they do not want to answer. */
  answer(question: string, signal: AbortSignal): Promise<string | null>;
  onEvent?(event: SessionEvent): void;
}

export class Session {
  state: SessionState = 'working';
  constructor(options: SessionOptions) { void options; }
  /** Works until it is done, stuck, stopped or failed. Never rejects. */
  run(): Promise<Outcome> { throw new Error('not written yet'); }
  /** More words from the person while it works. */
  tell(words: string): void { void words; }
  pause(why: 'takeover' | 'talking' | 'typing'): void { void why; }
  resume(): void { }
  stop(): void { }
}
