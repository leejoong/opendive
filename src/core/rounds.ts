/**
 * Small models get into a rut at times: they write the same few lines again
 * and again until their answer is full. Each of these steps works, so nothing
 * else would stop the fourteenth lamp from going into the basket.
 */

/** A step of an answer that was carried out. */
export interface Done {
  /** As the brain wrote it. */
  line: string;
  kind: string;
  /** The spot of a click, or the field that got the letters. Null when that is not known, or means nothing. */
  where: string | null;
  /** One of many that were ordered with a number: press down x20. */
  isCounted?: boolean;
}

/** Steps that came several times in a row. */
export interface Round {
  length: number;
  times: number;
}

/** A round of more steps than this is a piece of work. */
const LONGEST = 8;

/** Whoever wants a key more often than this writes the number behind it. */
const IN_A_ROW = 12;
/** Enter says yes to whatever comes up, or adds one empty line more. */
const ENTERS_IN_A_ROW = 3;

/** The round that begins at a place of the list, and how often it comes in a row there. The one that covers the most wins. */
export function roundFrom(lines: readonly string[], at: number): Round {
  let best = { length: 1, times: 1 };
  for (let length = 1; length <= LONGEST; length++) {
    let end = at + length;
    while (end < lines.length && lines[end] === lines[end - length]) end++;
    const times = Math.floor((end - at) / length);
    if ((times - 1) * length > (best.times - 1) * best.length) best = { length, times };
  }
  return best;
}

/** How many different steps at the end have come at least twice in a row by now. None when the last ones were new. */
export function circleAtEnd(lines: readonly string[]): number {
  for (let length = 2; length <= LONGEST && 2 * length <= lines.length; length++) {
    const last = lines.slice(-length);
    if (new Set(last).size > 1 && last.every((line, i) => line === lines.at(i - 2 * length))) return length;
  }
  return 0;
}

/** In a table every row has a button of the same name. Which field gets the letters shows only when they are there. */
const isSame = (done: Done, { line, kind, where }: Done): boolean => done.line === line && (kind !== 'click' || done.where === where);

/** The round that `next` would begin once more, when it came often enough already. */
export function roundBefore(done: readonly Done[], next: Done): Round | null {
  const same = done.length - 1 - done.findLastIndex((one) => !isSame(one, next) || one.isCounted);
  if (same >= (next.line === 'press enter' ? ENTERS_IN_A_ROW : IN_A_ROW)) return { length: 1, times: same };
  for (let length = 1; length <= LONGEST && 2 * length <= done.length; length++) {
    const last = done.slice(-length);
    const before = done.slice(-2 * length, -length);
    if (!isSame(last[0]!, next) || !last.every(({ line, where }, i) => line === before[i]!.line && where === before[i]!.where)) continue;
    // To press + five times is one thing to do, and with the keyboard one goes down a list. The same words
    // in the same field are something else, and so is a click that brings one back to where one was.
    const isClick = last.some(({ kind }) => kind === 'click') && new Set(last.map(({ line }) => line)).size > 1;
    if (isClick || last.some(({ kind, where }) => kind === 'type' && where !== null)) return { length, times: 2 };
  }
  return null;
}
