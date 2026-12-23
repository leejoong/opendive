/**
 * Some models think aloud in front of their answer. A step that was only
 * considered must not be carried out, so nothing of it gets through.
 *
 * Most put their thoughts between two marks. But often the template of the
 * model has already written the first one, and only the second arrives, after
 * all that was thought. Whoever does not begin with a step is therefore only
 * believed at the end, when no such mark has come. The network can cut
 * everything anywhere.
 */

import { isChatter } from '../core/script.ts';

/** How a thought begins and ends, in the ways different families write it. */
const MARKS: ReadonlyArray<readonly [begin: string, end: string]> = [
  ['<think>', '</think>'],
  ['<thinking>', '</thinking>'],
  ['<thought>', '</thought>'],
  ['<reasoning>', '</reasoning>'],
  ['<THINK>', '</THINK>'],
  ['<mm:think>', '</mm:think>'],
  ['<seed:think>', '</seed:think>'],
  ['<think:opensource>', '</think:opensource>'],
  ['<longcat_think>', '</longcat_think>'],
  ['[THINK]', '[/THINK]'],
  ['◁think▷', '◁/think▷'],
  ['<|think:start|>', '<|think:end|>'],
  ['<|START_THINKING|>', '<|END_THINKING|>'],
  ['<|begin_of_thought|>', '<|end_of_thought|>'],
  ['<|content_thinking|>', '<|content_text|>'],
  ['<|message_model|><|content_thinking|>', '<|content_text|>'],
  ['<|open|>think<|sep|>', '<|open|>response<|sep|>'],
  ['<|channel>thought', '<channel|>'],
  ['<|channel|>analysis<|message|>', '<|channel|>final<|message|>'],
  ['<|start|>assistant<|channel|>analysis<|message|>', '<|channel|>final<|message|>'],
  ['to=self<|message|>', 'to=user<|message|>'],
];
/** The last two are what is left of such marks where a server takes out everything between < and >. */
const ENDS = [...MARKS.map(([, end]) => end), 'assistantfinal', 'assistant to=user'];
const LONGEST = Math.max(...ENDS.map(({ length }) => length));

/** Takes the pieces of one answer and gives back what is meant to be read. */
export class ThoughtFilter {
  /** What cannot be judged yet. */
  private held = '';
  /** The mark that ends the thought we are in. */
  private until: string | null;
  /** Nothing was given out yet, and all of it may still turn out to be the answer. */
  private undecided: boolean;
  /** It has begun with a step. */
  private begun = false;
  /** It has begun with something else, which may be a thought. */
  private doubted = false;
  private atLineStart = true;
  private readonly onLoneEnd: (mark: string) => void;

  /**
   * With `until`, everything before that mark is thought. Without it, a mark
   * that ends a thought nobody began is reported, for the next time.
   */
  constructor(until: string | null, onLoneEnd: (mark: string) => void) {
    this.until = until;
    this.undecided = until !== null;
    this.onLoneEnd = onLoneEnd;
  }

  push(piece: string): string {
    this.held += piece;
    let clear = '';
    for (;;) {
      if (this.until !== null) {
        const at = this.held.indexOf(this.until);
        if (at < 0) {
          if (!this.undecided) this.held = this.held.slice(1 - this.until.length);
          return clear;
        }
        this.leave(at + this.until.length);
        this.until = null;
        this.undecided = false;
        continue;
      }
      if (this.atLineStart && !this.doubted) {
        const start = this.held.trimStart();
        const mark = MARKS.find(([begin]) => start.startsWith(begin));
        if (mark) {
          this.leave(this.held.length - start.length + mark[0].length);
          this.until = mark[1];
          continue;
        }
        if (MARKS.some(([begin]) => begin.startsWith(start))) return clear; // too early to tell
      }
      const lone = this.loneEnd();
      const line = this.held.indexOf('\n') + 1;
      if (lone && (this.doubted || line === 0 || lone.at < line)) {
        const opened = MARKS.some(([begin, end]) => end === lone.mark && this.held.slice(0, lone.at).includes(begin));
        if (!opened) this.onLoneEnd(lone.mark);
        this.leave(lone.at + lone.mark.length);
        this.doubted = false;
        continue;
      }
      if (this.doubted) return clear;
      if (line === 0) {
        if (!this.begun) return clear;
        const safe = this.held.length - beginningOfMark(this.held);
        clear += this.held.slice(0, safe);
        if (safe > 0) this.atLineStart = false;
        this.held = this.held.slice(safe);
        return clear;
      }
      const text = this.held.slice(0, line);
      if (!this.begun && isChatter(text)) {
        this.doubted = true;
        continue;
      }
      // A line with nothing but a mark is no beginning yet.
      this.begun ||= /\w{2}/.test(text.replace(/<[^>]*>|```\w*/g, ''));
      clear += text;
      this.leave(line);
    }
  }

  /** What was held back and never became a thought. When the answer was cut off, the mark that ends one may just not have come yet. */
  end(isCut: boolean): string {
    if (this.until !== null ? !this.undecided || isCut : this.doubted && isCut) return '';
    return this.held;
  }

  /** The first mark in what is held that ends a thought. */
  private loneEnd(): { mark: string; at: number } | undefined {
    return ENDS.map((mark) => ({ mark, at: this.held.indexOf(mark) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at)[0];
  }

  private leave(length: number): void {
    this.held = this.held.slice(length);
    this.atLineStart = true;
  }
}

/** How many letters at the end of the text could be the beginning of a mark that ends a thought. */
function beginningOfMark(text: string): number {
  for (let length = Math.min(text.length, LONGEST - 1); length > 0; length--) {
    const tail = text.slice(-length);
    if (ENDS.some((mark) => mark.startsWith(tail))) return length;
  }
  return 0;
}
