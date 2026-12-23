/**
 * A brain out of a service, a key and a model.
 *
 * When something goes wrong before the first word, the same question is asked
 * again: a little later when the service was busy, and in another form when it
 * did not like the first one. After the first word there is no second try,
 * because what was said may already have been done.
 */

import { isDeepStrictEqual } from 'node:util';
import { staysHere } from '../core/addresses.ts';
import { estimate } from '../core/usage.ts';
import type { Brain, ServiceError, Turn, Usage } from '../core/types.ts';
import { anthropic } from './anthropic.ts';
import { chat } from './chat.ts';
import { MAX_OUTPUT_TOKENS, type Dialect, type Shape } from './dialect.ts';
import { familyOf } from './families.ts';
import { gemini } from './gemini.ts';
import {
  answerTo, brokenOff, Complaint, endpoint, explain, NoPictures, patient, pauseOrThrow, send, Silence, timingFor, trouble, understand,
  type Endpoint, type Timing,
} from './http.ts';
import { ollama } from './ollama.ts';
import { barest, lasting, learn, refusesPictures, taken, type Asked, type Fields, type Lessons, type Quirks } from './quirks.ts';
import { responses } from './responses.ts';
import { serviceOf, type BrainSetup, type Protocol, type ServiceInfo } from './services.ts';
import { readEvents, readLines } from './sse.ts';
import { ThoughtFilter } from './thoughts.ts';
import { beforeQuestion, WARM, warmUp } from './warm.ts';

const DIALECTS: Record<Protocol, Dialect> = { responses, anthropic, gemini, chat, ollama };

/** A server with more objections than this wants something else than we have. */
const MOST_LESSONS = 8;

export interface BrainOptions {
  /** Tests, which cannot wait half a minute for a silence, change the timing. */
  timing?: Partial<Timing>;
  /**
   * Told when an answer only came after the question was asked in another form. It is a guess when the server never
   * said what it disliked. Then something else may have been the matter, and the next request should begin afresh.
   */
  learned?: (quirks: Quirks, isGuess: boolean) => void;
}

export function makeBrain(setup: BrainSetup, options: BrainOptions = {}): Brain {
  const service = serviceOf(setup.service);
  const dialect = DIALECTS[service.protocol];
  const to = endpoint(service, setup);
  const family = familyOf(to.model);
  const calm = service.calm ?? dialect.calm;
  const ways = (typeof calm === 'function' ? calm(family) : calm)
    // Some services take "no thinking" for a model that always thinks, and let it think as long as it likes.
    .filter((way) => !family.alwaysThinks || !/"(none|minimal|disabled)"|:(false|0)\b/.test(JSON.stringify(way)));
  const timing = timingFor(to, options.timing ?? {});
  const way: Way = { service, dialect, to, ways, timing: family.alwaysThinks ? patient(timing) : timing };
  let quirks: Quirks = { ...(family.noSystem && { noSystem: true }), ...setup.quirks };
  let isGuess = false;
  const learned = (lessons: Quirks, guessed: boolean): void => {
    quirks = lessons;
    isGuess ||= guessed;
    options.learned?.(lessons, isGuess);
  };
  const warm = WARM[service.id];
  const free = staysHere(to.baseUrl, to.model) && !setup.away && service.group !== 'other';
  return {
    // Some services hand the questions for each of their models to another company.
    id: `${service.id} ${to.baseUrl} ${to.model}`,
    label: to.model,
    sees: setup.sees ?? family.sees ?? true,
    measure: setup.measure ?? family.measure ?? 'thousand',
    hasty: setup.hasty ?? false,
    price: setup.price ?? service.models.find(({ id }) => id === to.model)?.price ?? (free ? { input: 0, output: 0 } : null),
    ...(warm && { warm: (signal) => warmUp(to, () => warm(to, (question) => answerTo(question, to, (said) => said, signal, timing))) }),
    async *think(turn, signal) {
      await beforeQuestion(to, signal);
      return yield* think(way, turn, signal, quirks, learned);
    },
  };
}

interface Way {
  service: ServiceInfo;
  dialect: Dialect;
  to: Endpoint;
  /** Ways to ask for as little thinking as possible, the best one first. */
  ways: readonly Fields[];
  /** Grows once the model has been silent for longer. */
  timing: Timing;
}

/**
 * How much chance has a say in the choice of a word. A click wants no
 * imagination. A little of it helps a model out of doing the same thing again
 * and again. The makers of the commercial ones advise against setting it.
 */
const TEMPERATURE = 0.2;

/** What goes with a question, as far as we know this server, and what of it could be done without. */
function shapeFor({ service, dialect, ways }: Way, quirks: Lessons, tried: readonly Fields[], withPicture: boolean): { shape: Shape; asked: Asked } {
  const longest = Math.min(service.longest ?? MAX_OUTPUT_TOKENS, quirks.longest ?? Infinity, quirks.room ?? Infinity);
  const { firm = [] } = service;
  const limit = dialect.limit && (quirks.limit ?? service.limit ?? dialect.limit);
  const calm = quirks.calm ?? ways[0] ?? {};
  const open = service.group !== 'commercial' && service.group !== 'china' && { temperature: TEMPERATURE };
  const extra = taken({ ...(limit && { [limit]: longest }), ...open, ...service.fields, ...calm }, quirks, firm);
  const picture = taken(withPicture ? service.picture ?? dialect.picture ?? {} : {}, quirks);
  return {
    shape: { extra, picture, longest, noSystem: quirks.noSystem ?? false },
    asked: {
      spare: [...Object.keys(extra), ...Object.keys(picture)].filter((name) => !firm.includes(name)),
      calm: Object.keys(calm).filter((name) => name in extra),
      ways,
      tried: [...tried, calm],
      longest,
    },
  };
}

async function* think(
  way: Way, turn: Turn, signal: AbortSignal, known: Quirks, learned: (quirks: Quirks, isGuess: boolean) => void,
): AsyncGenerator<string, Usage, void> {
  const { dialect, to } = way;
  let quirks: Lessons = known;
  let lessons = 0;
  let isGuess = false;
  /** The server has taken the question in this form. */
  const passOn = (): void => { if (!isDeepStrictEqual(lasting(quirks), known)) learned(lasting(quirks), isGuess); };
  /** The first complaint says more than what a server thinks of our makeshift. */
  let first: ServiceError | null = null;
  let tried: readonly Fields[] = [];
  for (let tries = 0; ;) {
    const { shape, asked } = shapeFor(way, quirks, tried, turn.picture !== null);
    const usage: Partial<Usage> = {};
    const filter = new ThoughtFilter(quirks.thinksUntil ?? null, (mark) => { quirks = { ...quirks, thinksUntil: mark }; passOn(); });
    let written = '';
    let hasBegun = false;
    let whole = false;
    let cut = false;
    const began = performance.now();
    try {
      const read = dialect.form === 'lines' ? readLines : readEvents;
      for await (const data of read(send(dialect.ask(to, turn, shape), to, signal, way.timing))) {
        if (data === '[DONE]') {
          whole = true;
          continue; // leaving here would close a connection that the next turn can use
        }
        const piece = understand(data, to, dialect.read);
        if (piece.error) throw explain(JSON.stringify(piece.error), to);
        if (typeof piece.refused === 'string') throw trouble('refused', to, piece.refused);
        whole ||= piece.whole ?? false;
        cut ||= piece.cut ?? false;
        Object.assign(usage, piece.usage);
        const said: string = piece.all && hasBegun ? '' : piece.text ?? '';
        hasBegun ||= said !== '';
        const text = filter.push(said);
        if (text === '') continue;
        if (written === '') passOn();
        written += text;
        yield text;
        signal.throwIfAborted();
      }
      if (!whole) throw brokenOff(to);
      if (written === '') passOn();
      const rest = filter.end(cut);
      written += rest;
      if (rest !== '') yield rest;
    } catch (error) {
      // What was given out may already have been carried out, so there is no second try.
      if (written !== '' || signal.aborted) throw error;
      if (error instanceof Complaint) {
        if (turn.picture && refusesPictures(error.said, Object.keys(shape.picture))) throw new NoPictures(to);
        if (error.aboutTheQuestion) {
          first ??= error;
          const lesson = learn(error.said, asked, quirks);
          const bare = lesson || error.code !== 'request' || error.noRoom ? null : barest(asked, quirks);
          if ((lesson ?? bare) && lessons < MOST_LESSONS) {
            lessons++;
            isGuess ||= bare !== null;
            quirks = (lesson ?? bare)!;
            tried = asked.tried;
            continue;
          }
          if (error.code === 'request') throw first;
        }
      }
      if (error instanceof Silence) way.timing = patient(way.timing);
      await pauseOrThrow(error, tries++, performance.now() - began, signal, way.timing);
      continue;
    }
    return { ...estimate(turn, written), ...usage, ...(cut && { cut }) };
  }
}
