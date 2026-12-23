/**
 * How one kind of service is asked, and how its answer is read. Waiting,
 * trying again and giving up are the same for all of them and live in
 * brain.ts and http.ts.
 */

import type { Picture, Turn, Usage } from '../core/types.ts';
import type { Endpoint, Question } from './http.ts';
import type { Fields, Limit } from './quirks.ts';

export interface Dialect {
  /** One JSON object per line. Without this, server-sent events. */
  form?: 'lines';
  /** Its field for the longest answer, where a server may use another name or have none at all. */
  limit?: Limit;
  /** Ways to ask for as little thinking as possible, the best one first and saying nothing last. */
  calm: readonly Fields[];
  /** Fields that go with the picture. */
  picture?: Fields;
  ask(to: Endpoint, turn: Turn, shape: Shape): Question;
  /** What one event of the stream says. Events that say nothing of use give an empty piece. */
  read(event: object): Piece;
}

/** What a question holds besides the question itself, as this server and this model want it. */
export interface Shape {
  extra: Fields;
  /** Further fields for the picture. */
  picture: Fields;
  /** How long the answer may get, in tokens. Stands among the extra fields already where it can be left out. */
  longest: number;
  /** There is no place for instructions, so they stand in front of the request. */
  noSystem: boolean;
}

export interface Piece {
  text?: string | null;
  /** This is the whole answer. Some servers say everything once more at the end, others say it only once. */
  all?: boolean;
  /** Counted so far. A later number replaces an earlier one. */
  usage?: Partial<Usage> | null;
  /** The answer is complete, or ends here because of the cap on its length. */
  whole?: boolean;
  /** It ends here because of the cap, perhaps in the middle of a line. */
  cut?: boolean;
  /** The service declined, with its reason if it gave one. */
  refused?: string | null;
  /** The service's own description of what went wrong. */
  error?: unknown;
}

/** Room for a long text to type and a little thinking before it. Stops a model that keeps repeating itself. */
export const MAX_OUTPUT_TOKENS = 8192;

/** Instructions and request, or both in one. */
export const wordsOf = ({ system, text }: Turn, { noSystem }: Shape): { system?: string; text: string } =>
  noSystem ? { text: `${system}\n\n${text}` } : { system, text };

export const base64 = (data: Uint8Array): string => Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64');

export const dataUrl = (picture: Picture): string => `data:${picture.mime};base64,${base64(picture.data)}`;
