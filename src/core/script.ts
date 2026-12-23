/**
 * Reads the script a brain writes, while it is being written. A line becomes a
 * step the moment its line break arrives, so the first step can run while the
 * model is still thinking about the third.
 *
 * Models are sloppy in small ways: a code fence, a list number, a missing
 * quote, a mark of their own at the end. Those are forgiven, and so is an answer
 * in the form of another program (accents.ts). What stays unclear is reported
 * and not guessed.
 */

import { Accent, opensCall } from './accents.ts';
import { unescape, unescapePath } from './escapes.ts';
import { MODIFIERS, chord, keyName } from './keys.ts';
import type { Button, Direction, Measure, Spot, Step, Target } from './types.ts';

export type Line =
  | { step: Step }
  /**
   * A line that cannot be carried out. `known` tells a broken step ("click the
   * button") from chatter around the script, which is best passed over.
   */
  | { problem: string; text: string; known: boolean };

export interface ReaderOptions {
  measure: Measure;
  /** Size of the picture the brain looked at. */
  width: number;
  height: number;
}

const MAX_TYPE_LINES = 400;
const LONGEST_CALL = 20_000;

/** What a line of the script looks like. Used to notice a text whose closing quote was forgotten. */
const STEP_SHAPE = new RegExp([
  String.raw`^\s*(?:`,
  String.raw`(?:(?:(?:left|right|middle|double|triple)[ -]?)?click|double|triple|right|middle|move|drag|scroll|point)\s+(?:[#\d(]|"[^"]*"\s*!?\s*$)`,
  String.raw`|(?:type|open|say|note|ask|done|stuck)\s+"`,
  String.raw`|scroll\s+(?:up|down|left|right)\b|press\s+\S+(?:\s*!)?\s*$|wait\s+\d+\s*$|look\s*$`,
  String.raw`)`,
].join(''), 'i');

/** "Action: click #4", as models write that were taught to think aloud first. */
const ANNOUNCED = /^[\s*_#>-]{0,5}action[\s*_]{0,3}:[*_]{0,3}(?:\s+|$)/i;

/** "right click" and "double-click" mean what the first word means alone. */
const TWO_WORDS = /^((?:\w+\+)*)(left|right|middle|double|triple)[\s_-]?click(?=[\s:(]|$)/i;

/** What some models and servers put around an answer: <answer>, <|im_end|>, <|START_TEXT|>, <|close|>response<|sep|>. */
const WRAPPED_BEFORE = /^\s*(?:<(?:answer|nothink|\|(?:open\|>response<\|sep|[\w ]+)\|)>\s*)+/;
const WRAPPED_BEHIND = /(?:<(?:\/answer|\/s|turn\||\|(?:close\|>response<\|sep|[\w ]+)\|)>\s*)+$/;

export class ScriptReader {
  private readonly options: ReaderOptions;
  private pending = '';
  /** A `type` line whose quote is still open: some models put real line breaks inside. */
  private open: string[] | null = null;
  /** A step in the form of another program, as far as it has been written. */
  private call: string | null = null;
  private readonly accent = new Accent();
  /** The line before was "Action:" and nothing else. */
  private announced = false;

  constructor(options: ReaderOptions) {
    this.options = options;
  }

  push(chunk: string): Line[] {
    this.pending += chunk;
    const lines: Line[] = [];
    for (;;) {
      const end = this.pending.indexOf('\n');
      if (end < 0) return lines;
      const line = this.pending.slice(0, end).replace(/\r$/, '');
      this.pending = this.pending.slice(end + 1);
      lines.push(...this.take(line));
    }
  }

  /** What has been written since the last whole line. */
  get unfinished(): string {
    return [...(this.open ?? []), ...(this.call === null ? [] : [this.call]), this.pending].join('\n').trim();
  }

  /** The answer is over: whatever is left counts as a last line. */
  end(): Line[] {
    const rest = this.pending;
    this.pending = '';
    const lines = rest === '' ? [] : this.take(rest);
    if (this.open) {
      const [first, ...more] = this.open;
      this.open = null;
      // One line without its last quote is clear enough. Several are a text that was cut off.
      lines.push(...(more.length === 0 ? this.understand(first!) : [unclosed(first!)]));
    }
    // The last bracket is easily forgotten.
    for (const missing of ['}', '}}']) if (this.call !== null) lines.push(...(this.translated(this.call + missing) ?? []));
    this.call = null;
    return lines;
  }

  private take(whole: string): Line[] {
    const inner = whole.replace(WRAPPED_BEHIND, '');
    const bare = this.open ? inner : inner.replace(WRAPPED_BEFORE, '');
    // In the middle of a text to type, such a mark may belong to the text.
    const line = (this.open || /^\W*type\s+"/i.test(bare)) && !closesQuote(bare) ? whole : bare;
    if (this.open) {
      if (STEP_SHAPE.test(line) || this.open.length >= MAX_TYPE_LINES) {
        // Typing the script itself into someone's letter would be the worst guess of all.
        const first = this.open[0]!;
        this.open = null;
        return [unclosed(first), ...this.take(line)];
      }
      this.open.push(line);
      if (!closesQuote(line)) return [];
      const text = this.open.join('\n');
      this.open = null;
      return this.understand(text);
    }
    if (this.call !== null || opensCall(line)) {
      const text = this.call === null ? line : `${this.call}\n${line}`;
      const lines = this.translated(text);
      if (lines) return lines;
      this.call = text.length > LONGEST_CALL || STEP_SHAPE.test(line) ? null : text;
      if (this.call !== null) return [];
    }
    const start = startOf(line);
    if (opensText(start)) {
      this.open = [start];
      return [];
    }
    return this.understand(start);
  }

  /** A step in the form of another program, or null when it is none or not whole yet. */
  private translated(text: string): Line[] | null {
    const lines = this.accent.translate(text.replace(ANNOUNCED, ''))?.flatMap((line) => this.understand(line)) ?? null;
    if (lines) this.call = null;
    return lines;
  }

  private understand(raw: string): Line[] {
    const line = raw.trim();
    if (line === '' || /^`{3,}\w*$/.test(line)) return [];
    const bare = line.startsWith('`') ? line.replace(/^`+|`+$/g, '').trim() : line;
    const announced = this.announced || ANNOUNCED.test(bare);
    const said = bare.replace(ANNOUNCED, '');
    this.announced = said === '';
    if (said === '') return [];
    const lines = this.translated(said);
    if (lines) return lines;
    const text = uncall(said.replace(TWO_WORDS, (_, held: string, kind: string) => held + (/^left$/i.test(kind) ? 'click' : kind)));
    try {
      return this.steps(text).map((step) => ({ step }));
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
      // "Action: click the File menu" only tells what the next line will do.
      return [{ problem: error.message, text: text.slice(0, 200), known: !(error instanceof NoStep) && !announced }];
    }
  }

  private steps(text: string): Step[] {
    const [, head = '', tail = ''] = /^(\S+)\s*([\s\S]*)$/.exec(text) ?? [];
    const parts = head.toLowerCase().replace(/[:.,]$/, '').split('+');
    const verb = parts.pop()!;
    const mods = parts.map((part) => keyName(part));

    if (verb === 'click' || verb === 'double' || verb === 'triple' || verb === 'right' || verb === 'middle') {
      if (mods.some((mod) => mod === null || !MODIFIERS.has(mod))) throw new Unclear(`"${head}" is not a click`);
      const { careful, rest } = takeMark(tail);
      const { target, label } = this.place(rest);
      return [{
        do: 'click', at: target, label, careful, mods: mods as string[],
        button: (verb === 'right' || verb === 'middle' ? verb : 'left') as Button,
        count: verb === 'double' ? 2 : verb === 'triple' ? 3 : 1,
      }];
    }
    if (parts.length > 0) throw new NoStep(`there is no step called "${head.slice(0, 40)}"`);

    switch (verb) {
      case 'move':
      case 'hover': {
        // With two places it is not the pointer that moves: move #3 "photo" -> #8 "Album".
        if (verb === 'move' && TWO_PLACES.test(tail.replace(QUOTED, '0'))) return this.steps(`drag ${tail}`);
        const { careful, rest } = takeMark(tail);
        const { target, label } = this.place(rest);
        return [{ do: 'move', at: target, label, careful }];
      }
      case 'drag': {
        const { careful, rest } = takeMark(tail);
        const from = this.target(rest.replace(/^from\s+/i, ''));
        // The list has a name and a spot behind each number, and some write them behind it here, too.
        const named = quoted(from.after);
        const second = (named?.after ?? from.after).replace(/^(?:\s*[\d.]+\s*,\s*[\d.]+(?=\s*(?:[-=]>|→|to\b)))?\s*(?:[-=]>|→|,|(?:on|in)?to\b)?\s*/i, '');
        if (!/^[#(\d"]/.test(second)) throw new Unclear('a drag needs two places, like: drag #1 -> #2');
        const to = this.target(second);
        const end = quoted(to.after);
        if (/#\s*\d/.test(end?.after ?? to.after)) throw new Unclear('which two places? Write it like: drag #1 -> #2');
        const nameOf = (target: Target): string => (target.by === 'name' ? target.name : '');
        const label = [named?.inside ?? nameOf(from.target), (end?.inside ?? words(to.after)) || nameOf(to.target)].filter(Boolean).join(' to ');
        return [{ do: 'drag', from: from.target, to: to.target, label, careful }];
      }
      case 'scroll': return [this.scroll(tail)];
      case 'type': {
        const { careful, rest } = takeMark(tail);
        if (!rest.startsWith('"')) throw new Unclear('put the text in double quotes, like: type "hello"');
        const typed = words(rest).replace(/\r\n?/g, '\n');
        if (typed === '') throw new Unclear('there is nothing to type');
        return [{ do: 'type', text: typed, careful }];
      }
      case 'press':
      case 'key': {
        // Keys are pressed, and so are buttons.
        if (/^#\s*\d/.test(tail)) return this.steps(`click ${tail}`);
        const { careful, rest } = takeMark(tail);
        const times = /\s+x\s*(\d{1,2})$/i.exec(rest);
        const keys = chord(unquote(times ? rest.slice(0, times.index) : rest));
        if (!keys) throw new Unclear(`"${rest}" is not a key. Write one key or one combination per line, like: press ctrl+s`);
        const count = Math.min(30, Math.max(1, times ? Number(times[1]) : 1));
        return Array.from({ length: count }, () => ({ do: 'press', keys, careful, ...(count > 1 && { isCounted: true }) }));
      }
      case 'open': {
        const { careful, rest } = takeMark(tail);
        const what = words(rest, unescapePath);
        if (what === '') throw new Unclear('open what?');
        return [{ do: 'open', what, careful }];
      }
      case 'wait': {
        const amount = /^(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?)?$/i.exec(tail.trim());
        const value = amount ? Number(amount[1]) : 500;
        // Nobody waits 2 milliseconds: a small bare number was meant as seconds.
        const seconds = amount?.[2] ? !/^ms$/i.test(amount[2]) : value <= 20;
        return [{ do: 'wait', ms: Math.min(10_000, Math.round(seconds ? value * 1000 : value)) }];
      }
      case 'look': return [{ do: 'look' }];
      case 'point': {
        const { target, label } = this.place(tail);
        return [{ do: 'point', at: target, text: label }];
      }
      case 'say':
      case 'note':
      case 'done':
      case 'stuck': return [{ do: verb, text: words(tail) }];
      case 'ask': {
        const question = words(tail);
        if (question === '') throw new Unclear('ask what?');
        return [{ do: 'ask', question }];
      }
      default: throw new NoStep(`there is no step called "${head.slice(0, 40)}"`);
    }
  }

  private scroll(tail: string): Step {
    const { careful, rest } = takeMark(tail);
    // A thing may be called "Left pane".
    const found = /["']?\b(up|down|left|right)\b["']?[\s,]*(\d{1,3})?/i.exec(rest.replace(QUOTED, (name) => (name.includes(' ') ? '_'.repeat(name.length) : name)));
    if (!found) throw new Unclear('scroll which way? For example: scroll #3 down 5');
    const place = (rest.slice(0, found.index).trim() || rest.slice(found.index + found[0].length).trim()).replace(/^(?:at|in|on|,)\s*/i, '');
    const amount = Number(found[2] ?? 3);
    return {
      do: 'scroll',
      at: /^[#(\d]/.test(place) || quoted(place) ? this.target(place).target : null,
      direction: found[1]!.toLowerCase() as Direction,
      // More than thirty turns of the wheel can only have been meant as pixels.
      notches: Math.max(1, amount > 30 ? Math.round(amount / 100) : amount),
      careful,
    };
  }

  /** A place with its label, in either order: click #4 "File", or click "File" #4. The label alone will do as well. */
  private place(whole: string): { target: Target; label: string } {
    const text = whole.replace(/^\s*(?:on|at|to)\s+/i, '');
    const early = quoted(text);
    const rest = early?.after.replace(/^\s*at\s+/i, '').trim() ?? '';
    const { target, after } = this.target(/^[#(\[\d]/.test(rest) ? rest : text);
    return { target, label: (quoted(after)?.inside ?? words(after)) || (early?.inside ?? '') };
  }

  private target(text: string): { target: Target; after: string } {
    const element = /^\s*#\s*(\d{1,4})\b/.exec(text);
    if (element) return { target: { by: 'element', id: Number(element[1]) }, after: text.slice(element[0].length) };
    const named = quoted(text);
    if (named && named.inside.trim() !== '') return { target: { by: 'name', name: named.inside }, after: named.after };
    const spot = /^\s*[([]?\s*(\d+(?:\.\d+)?)\s*[,;\s]\s*(\d+(?:\.\d+)?)\s*[)\]]?/.exec(text);
    if (!spot) throw new Unclear('that needs a place: an element like #4, or a spot like 512,300');
    return { target: { by: 'spot', spot: this.spot(spot[1]!, spot[2]!) }, after: text.slice(spot[0].length) };
  }

  private spot(a: string, b: string): Spot {
    const x = Number(a);
    const y = Number(b);
    // Numbers like 0.42,0.8 can only be meant as parts of the whole.
    if (x <= 1 && y <= 1 && (a.includes('.') || b.includes('.'))) return { x, y };
    const width = this.options.measure === 'pixels' ? this.options.width : 1000;
    const height = this.options.measure === 'pixels' ? this.options.height : 1000;
    if (x > width || y > height) throw new Unclear(`${a},${b} is outside the picture (${width} by ${height})`);
    return { x: Math.min(x / width, 0.9999), y: Math.min(y / height, 0.9999) };
  }
}

class Unclear extends Error {}
class NoStep extends Unclear {}

/** Whether a line is neither a step nor an attempt at one. */
export const isChatter = (line: string): boolean =>
  new ScriptReader({ measure: 'thousand', width: 0, height: 0 }).push(`${line}\n`).some((read) => 'problem' in read && !read.known);

const unclosed = (text: string): Line => ({
  problem: 'the text to type has no closing quote. Keep it on one line and write \\n for a line break',
  text: text.slice(0, 200),
  known: true,
});

const CALL = new RegExp(String.raw`^((?:(?:ctrl|alt|shift|win)\+)*`
  + String.raw`(?:say|click|double|triple|right|middle|move|drag|scroll|type|press|open|wait|look|point|note|ask|done|stuck))\((.*)\)\s*(!?)$`, 'is');

/** Some models cannot help writing steps as function calls: click(512, 300) for click 512,300. */
function uncall(line: string): string {
  const call = CALL.exec(line);
  return call ? `${call[1]} ${call[2]!.trim()}${call[3] ? ' !' : ''}` : line;
}

const QUOTED = /"(?:[^"\\]|\\.)*"/g;
/** One place, and another one behind an arrow or a "to". Names in quotes have become a 0. */
const TWO_PLACES = /\d\s*\)?\s*(?:(?:[-=]>|→|\b(?:on)?to\b)\s*[#(]?\s*\d|,\s*#)/i;

/** Takes the mark for a step with consequences off the end of a line. */
function takeMark(text: string): { careful: boolean; rest: string } {
  const trimmed = text.trim();
  // Inside quotes an exclamation mark is just a character.
  if (!trimmed.endsWith('!')) return { careful: false, rest: trimmed };
  const before = trimmed.slice(0, -1).trimEnd();
  if (trimmed.includes('"') && !before.endsWith('"')) return { careful: false, rest: trimmed };
  return { careful: true, rest: before };
}

/** The name in quotes at the beginning, and what comes after it. A quote with a letter right behind it belongs to the name. */
function quoted(text: string): { inside: string; after: string } | null {
  const found = /^[\s,:;-]*"((?:[^"\\]|\\.|"(?![\s!),;:.=→-]|$))*)"/.exec(text);
  return found && { inside: unescape(found[1]!), after: text.slice(found[0].length) };
}

/** The name of a key needs no quotes, and one of them is a backslash. */
const unquote = (text: string): string => (text.trim().startsWith('"') ? words(text) : text.trim());

/** What is written in quotes, or the bare rest when there are none. */
function words(text: string, read = unescape): string {
  const trimmed = text.trim().replace(/^[,:;-]\s*/, '');
  if (!trimmed.startsWith('"')) return read(trimmed);
  const end = trimmed.lastIndexOf('"');
  return read(end > 0 ? trimmed.slice(1, end) : trimmed.slice(1));
}

/** True when a quote that is open at the start of this text is closed at its end. */
function closesQuote(text: string): boolean {
  return /(?:^|[^\\])(?:\\\\)*"\s*!?\s*$/.test(text);
}

/** A line without the number or the dot of a list in front of it. */
const startOf = (line: string): string => line.replace(/^\s*(?:[-*•]\s+|\d{1,3}[.)]\s+)?/, '');

/** The text to type goes on in the next line. */
const opensText = (line: string): boolean => /^type\s+"/i.test(line) && !closesQuote(line.replace(/^type\s+"/i, ''));

/** Whether a script breaks off between the quotes of a step. What stands there next is part of what it types or says. */
export function endsInQuote(script: string): boolean {
  const lines = script.split('\n');
  const last = lines.pop()!;
  let isOpen = false;
  for (const line of lines) isOpen = isOpen && !STEP_SHAPE.test(line) ? !closesQuote(line) : opensText(startOf(line));
  const quotes = last.replace(/\\./g, '').split('"').length - 1;
  return (quotes % 2 === 1) !== (isOpen && !STEP_SHAPE.test(last));
}
