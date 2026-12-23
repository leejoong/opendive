/**
 * Reads the script a brain writes, while it is being written. A line becomes a
 * step the moment its line break arrives, so the first step can run while the
 * model is still thinking about the third.
 *
 * Models are sloppy in small ways: a code fence, a list number, a missing
 * quote. Those are forgiven. What stays unclear is reported and not guessed.
 */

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

/** What a line of the script looks like. Used to notice a text whose closing quote was forgotten. */
const STEP_SHAPE = new RegExp([
  String.raw`^\s*(?:`,
  String.raw`(?:click|double|triple|right|middle|move|drag|scroll|point)\s+[#\d(]`,
  String.raw`|(?:type|open|say|note|ask|done|stuck)\s+"`,
  String.raw`|scroll\s+(?:up|down|left|right)\b|press\s+\S+(?:\s*!)?\s*$|wait\s+\d+\s*$|look\s*$`,
  String.raw`)`,
].join(''), 'i');

export class ScriptReader {
  private readonly options: ReaderOptions;
  private pending = '';
  /** A `type` line whose quote is still open: some models put real line breaks inside. */
  private open: string[] | null = null;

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
    return lines;
  }

  private take(line: string): Line[] {
    if (this.open) {
      if (STEP_SHAPE.test(line) || this.open.length >= MAX_TYPE_LINES) {
        // Typing the script itself into someone's letter would be the worst guess of all.
        const first = this.open[0]!;
        this.open = null;
        return [unclosed(first), ...this.take(line)];
      }
      this.open.push(line);
      if (!closesQuote(line)) return [];
      const whole = this.open.join('\n');
      this.open = null;
      return this.understand(whole);
    }
    const start = line.replace(/^\s*(?:[-*•]\s+|\d{1,3}[.)]\s+)?/, '');
    if (/^type\s+"/i.test(start) && !closesQuote(start.replace(/^type\s+"/i, ''))) {
      this.open = [start];
      return [];
    }
    return this.understand(start);
  }

  private understand(raw: string): Line[] {
    const line = raw.trim();
    if (line === '' || /^`{3,}\w*$/.test(line)) return [];
    const text = uncall(line.startsWith('`') ? line.replace(/^`+|`+$/g, '').trim() : line);
    try {
      return this.steps(text).map((step) => ({ step }));
    } catch (error) {
      if (error instanceof Unclear) return [{ problem: error.message, text: text.slice(0, 200), known: !(error instanceof NoStep) }];
      throw error;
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
        const { careful, rest } = takeMark(tail);
        const { target, label } = this.place(rest);
        return [{ do: 'move', at: target, label, careful }];
      }
      case 'drag': {
        const { careful, rest } = takeMark(tail);
        const from = this.target(rest.replace(/^from\s+/i, ''));
        const second = from.after.replace(/^\s*(?:->|=>|→|,|to\b)\s*/i, '');
        if (!/^[#(\d]/.test(second.trim())) throw new Unclear('a drag needs two places, like: drag #1 -> #2');
        const to = this.target(second);
        return [{ do: 'drag', from: from.target, to: to.target, label: words(to.after), careful }];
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
        const { careful, rest } = takeMark(tail);
        const times = /\s+x\s*(\d{1,2})$/i.exec(rest);
        const keys = chord(unquote(times ? rest.slice(0, times.index) : rest));
        if (!keys) throw new Unclear(`"${rest}" is not a key. Write one key or one combination per line, like: press ctrl+s`);
        const count = Math.min(30, Math.max(1, times ? Number(times[1]) : 1));
        return Array.from({ length: count }, () => ({ do: 'press', keys, careful }));
      }
      case 'open': {
        const { careful, rest } = takeMark(tail);
        const what = words(rest);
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
    const found = /["']?\b(up|down|left|right)\b["']?[\s,]*(\d{1,3})?/i.exec(rest);
    if (!found) throw new Unclear('scroll which way? For example: scroll #3 down 5');
    const place = (rest.slice(0, found.index).trim() || rest.slice(found.index + found[0].length).trim()).replace(/^(?:at|in|on|,)\s*/i, '');
    const amount = Number(found[2] ?? 3);
    return {
      do: 'scroll',
      at: /^[#(\d]/.test(place) ? this.target(place).target : null,
      direction: found[1]!.toLowerCase() as Direction,
      // More than thirty turns of the wheel can only have been meant as pixels.
      notches: Math.max(1, amount > 30 ? Math.round(amount / 100) : amount),
      careful,
    };
  }

  /** A place with its label, in either order: click #4 "File", or click "File" #4. */
  private place(text: string): { target: Target; label: string } {
    const early = /^\s*"((?:[^"\\]|\\.)*)"\s*(?:at\s+)?(?=[#(\d])/i.exec(text);
    const { target, after } = this.target(early ? text.slice(early[0].length) : text);
    return { target, label: words(after) || (early ? unescape(early[1]!) : '') };
  }

  private target(text: string): { target: Target; after: string } {
    const element = /^\s*#\s*(\d{1,4})\b/.exec(text);
    if (element) return { target: { by: 'element', id: Number(element[1]) }, after: text.slice(element[0].length) };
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

/** Takes the mark for a step with consequences off the end of a line. */
function takeMark(text: string): { careful: boolean; rest: string } {
  const trimmed = text.trim();
  // Inside quotes an exclamation mark is just a character.
  if (!trimmed.endsWith('!')) return { careful: false, rest: trimmed };
  const before = trimmed.slice(0, -1).trimEnd();
  if (trimmed.includes('"') && !before.endsWith('"')) return { careful: false, rest: trimmed };
  return { careful: true, rest: before };
}

/** What is written in quotes, or the bare rest when there are none. */
function words(text: string): string {
  const trimmed = text.trim().replace(/^[,:;-]\s*/, '');
  return trimmed.startsWith('"') ? unquote(trimmed) : unescape(trimmed);
}

function unquote(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('"')) return trimmed;
  const end = trimmed.lastIndexOf('"');
  const inner = end > 0 ? trimmed.slice(1, end) : trimmed.slice(1);
  return unescape(inner);
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/' };

/** JSON's escapes, but a stray backslash (C:\Users) stays what it is. */
function unescape(text: string): string {
  return text.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (whole, code: string | undefined, sign: string | undefined) => {
    if (code !== undefined) return String.fromCharCode(parseInt(code, 16));
    return ESCAPES[sign!] ?? whole;
  });
}

/** True when a quote that is open at the start of this text is closed at its end. */
function closesQuote(text: string): boolean {
  return /(?:^|[^\\])(?:\\\\)*"\s*!?\s*$/.test(text);
}
