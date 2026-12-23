/** Every server that speaks OpenAI's chat completions, which is nearly every one there is. */

import { dataUrl, wordsOf, type Dialect, type Piece } from './dialect.ts';

interface Said {
  /** Mistral sends a list while its model thinks, and plain text otherwise. */
  content?: string | { type?: string; text?: string }[] | null;
  refusal?: string | null;
}

interface Counts {
  prompt_tokens?: number;
  completion_tokens?: number;
  /** At xAI, the thoughts are only in this one. */
  total_tokens?: number;
  /** In dollars. OpenRouter and DeepInfra say what an answer really cost, and so does xAI, in the smallest of coins. */
  cost?: unknown;
  estimated_cost?: unknown;
  cost_in_usd_ticks?: unknown;
  /** With a key of one's own at OpenRouter, the cost is only its fee. What the company behind it charges stands among the details. */
  is_byok?: boolean;
  cost_details?: { upstream_inference_cost?: unknown } | null;
}

const TICKS_IN_A_DOLLAR = 1e10;

/** A number, whether it stands there as one, as text, or as the sum below its parts. */
function amount(said: unknown): number | undefined {
  const value = typeof said === 'object' && said !== null ? (said as { total_cost?: unknown }).total_cost : said;
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

/** In dollars, for those who say it. */
function priceOf(used: Counts): number | undefined {
  const ticks = amount(used.cost_in_usd_ticks);
  const cost = amount(used.cost) ?? amount(used.estimated_cost) ?? (ticks === undefined ? undefined : ticks / TICKS_IN_A_DOLLAR);
  const behind = used.is_byok ? amount(used.cost_details?.upstream_inference_cost) : undefined;
  return behind === undefined ? cost : behind + (cost ?? 0);
}

interface Chunk {
  choices?: { delta?: Said | null; message?: Said | null; finish_reason?: string | null; error?: unknown }[] | null;
  usage?: Counts | null;
  error?: unknown;
  /** Groq keeps some things to itself. */
  x_groq?: { usage?: Counts | null; error?: unknown } | null;
  /** MiniMax says in every answer that nothing went wrong, with the number 0. */
  base_resp?: { status_code?: number } | null;
}

/** Ways to end that are no end. */
const FAILED = /^(error|aborted|network_error|insufficient_system_resource)$/;
const DECLINED = /^(content_filter|sensitive|refusal)$/;
const CUT = /^(length|max_tokens|model_context_window_exceeded)$/;

export const chat: Dialect = {
  limit: 'max_tokens',
  // Every service has a way of its own to ask for this.
  calm: [{}],

  ask(to, turn, shape) {
    const { system, text } = wordsOf(turn, shape);
    const { picture } = turn;
    return {
      url: `${to.baseUrl}/chat/completions`,
      body: {
        model: to.model,
        messages: [
          ...(system === undefined ? [] : [{ role: 'system', content: system }]),
          // Servers for language models that only read often take nothing but plain text here.
          { role: 'user', content: picture ? [{ type: 'image_url', image_url: { url: dataUrl(picture), ...shape.picture } }, { type: 'text', text }] : text },
        ],
        stream: true,
        ...shape.extra,
      },
    };
  },

  read({ choices, usage, error, x_groq: groq, base_resp: verdict }: Chunk): Piece {
    const { delta, message, finish_reason: end, error: failure } = choices?.[0] ?? {};
    // Some servers do not know how to stream and send the whole answer at once.
    const { content, refusal } = delta ?? message ?? {};
    const used = usage ?? groq?.usage;
    const { prompt_tokens: asked = 0, completion_tokens: written = 0, total_tokens: total = 0 } = used ?? {};
    const dollars = used ? priceOf(used) : undefined;
    return {
      text: typeof content === 'string' ? content : content?.map((part) => (part.type === 'text' ? part.text ?? '' : '')).join(''),
      all: !delta,
      usage: used && { inputTokens: asked, outputTokens: Math.max(written, total - asked), ...(dollars !== undefined && { dollars }) },
      whole: Boolean(end),
      cut: end ? CUT.test(end) : false,
      // A refusal comes word by word, and one word of it explains nothing.
      refused: (end && DECLINED.test(end)) || refusal ? '' : null,
      error: error ?? groq?.error ?? failure ?? (verdict?.status_code ? verdict : null) ?? (end && FAILED.test(end) ? { type: 'server_error', message: end } : null),
    };
  },
};
