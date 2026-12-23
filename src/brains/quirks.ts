/**
 * What a server or a model does differently from the rest.
 *
 * Hundreds of services speak "OpenAI's chat completions", and nearly every one
 * leaves something out or wants it under another name. Nobody can keep a list
 * of that. So the full question is asked first, and a complaint that names the
 * trouble changes the next one. What was learned is kept with the settings: a
 * lesson is paid for once.
 */

import { isDeepStrictEqual } from 'node:util';

export type Fields = Readonly<Record<string, unknown>>;

const LIMITS = ['max_tokens', 'max_completion_tokens'] as const;
export type Limit = (typeof LIMITS)[number];

export interface Quirks {
  /** Fields it does not take. */
  without?: string[];
  /** What it calls the limit on the length of an answer. */
  limit?: Limit;
  /** The longest answer one may ask it for, in tokens. */
  longest?: number;
  /** How to ask it for as little thinking as possible, when it refused the usual way. */
  calm?: Fields;
  /** It has no place for instructions, so they stand in front of the request. */
  noSystem?: boolean;
  /** It thinks aloud in front of its answer and marks only the end of that. */
  thinksUntil?: string;
}

/** What is known while one question is asked in one form after the other. */
export interface Lessons extends Quirks {
  /** How long this answer may get, in tokens, because the screen takes up the rest. The next screen may be a short one. */
  room?: number;
}

/** What also counts for the next question. */
export const lasting = ({ room: _, ...quirks }: Lessons): Quirks => quirks;

/** What stood in a question besides the question itself. */
export interface Asked {
  /** The fields that can be left out. */
  spare: readonly string[];
  /** Those among them that ask for little thinking. */
  calm: readonly string[];
  /** All ways to ask for that, the best one first. The last one is to say nothing. */
  ways: readonly Fields[];
  /** Those that this server has already been asked in. */
  tried: readonly Fields[];
  /** How long the answer may get, in tokens. */
  longest: number;
}

/** Words for little thinking, the least first. */
const LITTLE = ['off', 'none', 'no_think', 'disabled', 'minimal', 'low', 'medium'];

/** The length of this screen, or the money that is left, has a part in it. */
const isPassing = /\b(input|prompt|messages?)\b\W*(tokens?|length)\b|\binputs\b|\btokens?\W+(\w+\W+){0,3}(input|prompt|messages)\b|\bafford\b/i;

const refuses = new RegExp(
  String.raw`(?:not|n't|un|no longer|cannot|only)\W*(?:\w+\W+){0,3}(?:support|allow|accept|permit|enable|recogni[sz]e|know|valid|implement)`
  + String.raw`|unsupported|unknown|unrecogni[sz]ed|invalid|unexpected|extra|incompatible`, 'i');

/** Every error comes in an envelope. It has a number, a "message" or a "detail", and is an "invalid_request", whatever it is about. */
const letterIn = (complaint: string): string => complaint
  .replace(/\\?"\w*(code|status)\\?"\s*:\s*\\?"?\d+|\bcode\b\W{0,4}\d{3}\b/gi, ' ')
  .replace(/\\?"(errors?|message|msg|details?|type|code|status|reason|title)\\?"\s*:/g, ' ')
  .replace(/invalid_(request(_error)?|argument)/gi, ' ');

/** Whether the server says that it, or this model, does not take pictures. What it says about a field that went with one is no such thing. */
export function refusesPictures(complaint: string, fields: readonly string[] = []): boolean {
  const letter = letterIn(complaint);
  if (fields.some((name) => mentions(letter, name))) return false;
  // Where a picture goes along, the content is a list. Whoever wants a string there only reads.
  if (/at most 0 image|only '?text'? content|text-only messages|\bcontent\b.{0,60}(be a (valid )?string|expected a string)|missing data required for image/i.test(letter)) return true;
  return /image|picture|vision|visual|multi-?\s?modal|media/i.test(letter)
    && (refuses.test(letter) || /no endpoints|text[- ]only|not (a |an )?(vision|multi|image)|requires? (a |an )?(vision|multi)|does not have|expected `?text/i.test(letter))
    // This is about the size, the form or the place of the picture. Without pictures nothing would get better.
    && !/too large|too big|exceeds?|dimensions?|resolution|could not (be )?(process|decode|download)|corrupt|invalid image|base64|\bdata:|\bsystem\b/i.test(letter);
}

/**
 * What the complaint about a question teaches us. Null when it teaches nothing
 * that could be done differently.
 */
export function learn(complaint: string, { spare, calm, ways, tried, longest: asked }: Asked, quirks: Lessons): Lessons | null {
  const letter = letterIn(complaint);
  const named = spare.filter((name) => mentions(letter, name));

  const limit = LIMITS.find((name) => spare.includes(name));
  const other = LIMITS.find((name) => name !== limit)!;
  if (limit && !quirks.limit && mentions(letter, other)) return { ...quirks, limit: other };
  const namesLimit = named.some((name) => /tokens/i.test(name)) || /max(imum)?[ _](output|new|completion)[ _]tokens/i.test(letter);
  const longest = namesLimit && numbersIn(letter).filter((n) => n >= 256 && n < asked).at(-1);
  if (longest) return { ...quirks, [isPassing.test(letter) ? 'room' : 'longest']: longest };
  // Some count the longest answer there could be as if it had been written.
  if (asked >= 2048 && /context|total/i.test(letter) && (namesLimit || /\b(output|completion|new|generat\w+)\b/i.test(letter))) return { ...quirks, room: asked >> 2 };

  if (calm.some((name) => mentions(letter, name)) || (calm.length > 0 && /\b(effort|reasoning|thinking)\b/i.test(letter))) {
    // Many say which words they know. Otherwise the ways are tried one after another. Saying nothing comes last,
    // because a model that is told nothing thinks for as long as it likes.
    const word = leastNamed(letter, tried.flatMap(wordsIn));
    const worded = ways.find((way) => wordsIn(way).join() === 'low');
    const next = word && worded ? saying(word, worded) : ways.find((way) => !tried.some((one) => isDeepStrictEqual(one, way)));
    if (next) return { ...quirks, calm: next };
  }

  if (!quirks.noSystem && /\b(system|developer)\b/i.test(letter) && /role|message|instruction|prompt/i.test(letter) && refuses.test(letter)) {
    return { ...quirks, noSystem: true };
  }
  // Some templates only know two speakers who take turns.
  if (!quirks.noSystem && /roles? must alternate|must be alternat|first message.*user/i.test(letter)) return { ...quirks, noSystem: true };

  return named.length === 0 ? null : { ...quirks, without: [...(quirks.without ?? []), ...named] };
}

/** Nothing but the question itself. The last thing to try with a server that only says "bad request". */
export const barest = ({ spare }: Asked, quirks: Lessons): Lessons | null =>
  spare.length === 0 ? null : { ...quirks, without: [...(quirks.without ?? []), ...spare] };

/** The fields among these that the server takes, and those that it gets in any case. */
export const taken = (fields: Fields, quirks: Quirks, firm: readonly string[] = []): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => firm.includes(name) || !quirks.without?.includes(name)));

/** Servers write a name as they like: media_resolution, mediaResolution, "media resolution". */
function mentions(letter: string, name: string): boolean {
  const words = name.split(/_|(?=[A-Z])/).join(String.raw`[\s_.-]?`);
  // Ollama says "does not support thinking" and means the field 'think'.
  const end = name === 'think' ? '(ing)?' : '';
  return new RegExp(String.raw`(?<![a-z0-9])${words}${end}(?![a-z0-9])`, 'i').test(letter);
}

/** The least thinking among the words that a server says it knows, leaving out those it has refused. */
function leastNamed(letter: string, refused: readonly string[]): string | null {
  const [, list = ''] = /(?:support|expect|should be|must be|one of|allow|valid|accept|available)\w*([\s\S]*)/i.exec(letter) ?? [];
  const named: string[] = list.toLowerCase().match(/[a-z_]+/g) ?? [];
  return LITTLE.find((word) => named.includes(word) && !refused.includes(word)) ?? null;
}

/** The same way of asking, with another word in it. */
const saying = (word: string, value: Fields): Fields =>
  Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, typeof inner === 'string' ? word : saying(word, inner as Fields)]));

const wordsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(wordsIn) : [];

/** Numbers that stand for themselves, also as the end of "1-4096". Those in a date, in the name of a model or in the id of a request mean something else. */
const numbersIn = (text: string): number[] =>
  [...text.matchAll(/(?<![\w./-])(?:[01](?:-|\.\.+))?(\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:-?tokens?)?(?![\w/-]|\.\d)/gi)].map(([, digits]) => Number(digits!.replaceAll(',', '')));
