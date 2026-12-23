/**
 * Ollama, through its own API. The one that looks like OpenAI's would be
 * enough for a chat, but there one cannot say how long the text may get, and
 * what does not fit is cut off without a word: the screen, in our case.
 */

import { base64, wordsOf, type Dialect, type Piece } from './dialect.ts';

/** Room for the instructions, a picture, a long list and the answer, in tokens. More would only cost memory. */
export const ROOM = 16_384;

interface Line {
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: unknown;
}

export const ollama: Dialect = {
  form: 'lines',
  calm: [{ think: false }, { think: 'low' }, {}],

  ask(to, turn, shape) {
    const { system, text } = wordsOf(turn, shape);
    const { picture } = turn;
    const { temperature, ...extra } = shape.extra;
    return {
      url: `${to.baseUrl}/api/chat`,
      body: {
        model: to.model,
        messages: [
          ...(system === undefined ? [] : [{ role: 'system', content: system }]),
          { role: 'user', content: text, ...(picture && { images: [base64(picture.data)] }) },
        ],
        stream: true,
        options: { num_ctx: ROOM, num_predict: shape.longest, temperature },
        ...extra,
      },
    };
  },

  read({ message, done, done_reason: why, prompt_eval_count: read, eval_count: written, error }: Line): Piece {
    return {
      text: message?.content,
      usage: done ? { inputTokens: read ?? 0, outputTokens: written ?? 0 } : null,
      whole: done === true,
      cut: why === 'length',
      error,
    };
  },
};
