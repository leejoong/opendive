/**
 * Which places of the screen move although nobody does anything: a video, the
 * seconds of a clock, a caret. They say nothing about a step. What changed once
 * and came to rest is none of them. A notice goes away while the brain thinks,
 * and the next step brings up another one at the same place.
 */

import { compare, countCells } from './proof.ts';
import type { Fingerprint } from './types.ts';

/** What moves by itself does it again within this time. */
const LONGEST_REST_MS = 1400;
/** A notice fades away in less than this. What moves on and on is a video, and after a short look half of the time has to do. */
const FADING_MS = 500;
const LASTING_MS = 1000;
/** When more of the screen than this moves, a page is still loading. */
const MOST = 0.15;

interface Cell {
  /** How often it began to move, and when it did so last. */
  times: number;
  since: number;
  movedAt: number;
  longestRest: number;
}

export class Unrest {
  private readonly startedAt: number;
  private last: Fingerprint;
  private lastAt: number;
  private readonly cells = new Map<number, Cell>();

  constructor(first: Fingerprint, now: number) {
    this.startedAt = now;
    this.last = first;
    this.lastAt = now;
  }

  /** One more look at the screen. */
  see(print: Fingerprint, now: number): void {
    compare(this.last, print).forEach((hasChanged, i) => {
      if (!hasChanged) return;
      const { startedAt } = this;
      const cell = this.cells.get(i) ?? { times: 0, since: startedAt, movedAt: startedAt, longestRest: 0 };
      if (cell.times === 0 || cell.movedAt < this.lastAt) { cell.times++; cell.since = this.lastAt; }
      cell.longestRest = Math.max(cell.longestRest, now - cell.movedAt);
      cell.movedAt = now;
      this.cells.set(i, cell);
    });
    this.last = print;
    this.lastAt = now;
  }

  /** Marks what never rests. */
  restless(): Uint8Array {
    const marked = new Uint8Array(this.last.luma.length);
    const lasting = Math.max(FADING_MS, Math.min(LASTING_MS, (this.lastAt - this.startedAt) / 2));
    for (const [i, { times, since, movedAt, longestRest }] of this.cells) {
      const isSteady = times > 1 || movedAt - since > lasting;
      if (isSteady && Math.max(longestRest, this.lastAt - movedAt) <= LONGEST_REST_MS) marked[i] = 1;
    }
    return countCells(marked) < marked.length * MOST ? marked : marked.fill(0);
  }
}
