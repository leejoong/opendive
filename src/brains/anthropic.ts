/** Anthropic, through its Messages API. */

import { base64, wordsOf, type Dialect, type Piece } from './dialect.ts';

interface Counts {
  input_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  output_tokens?: number;
}

interface StreamEvent {
  type: string;
  message?: { usage?: Counts };
  delta?: { type?: string; text?: string; stop_reason?: string; stop_details?: { explanation?: string | null } | null };
  usage?: Counts;
  error?: object;
}

export const anthropic: Dialect = {
  calm: [
    { thinking: { type: 'disabled' }, output_config: { effort: 'low' } },
    // For models that always think.
    { output_config: { effort: 'low' } },
    // For models from before one could say how much.
    { thinking: { type: 'disabled' } },
    {},
  ],
  // A picture that is too large would be shrunk without a word, and every click would land beside its place.
  picture: { transformations: { oversized_image: 'error' } },

  ask(to, turn, shape) {
    const { system, text } = wordsOf(turn, shape);
    const { picture } = turn;
    return {
      url: `${to.baseUrl}/messages`,
      body: {
        model: to.model,
        max_tokens: shape.longest,
        system,
        messages: [{
          role: 'user',
          content: [
            ...(picture ? [{ type: 'image', source: { type: 'base64', media_type: picture.mime, data: base64(picture.data) }, ...shape.picture }] : []),
            { type: 'text', text },
          ],
        }],
        stream: true,
        ...shape.extra,
      },
    };
  },

  read({ type, message, delta, usage, error }: StreamEvent): Piece {
    switch (type) {
      case 'message_start': {
        const used = message?.usage;
        return used ? {
          usage: {
            inputTokens: (used.input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0),
            outputTokens: used.output_tokens ?? 0,
          },
        } : {};
      }
      case 'content_block_delta': return delta?.type === 'text_delta' ? { text: delta.text } : {};
      case 'message_delta':
        if (delta?.stop_reason === 'refusal') return { refused: delta.stop_details?.explanation ?? '' };
        return {
          cut: delta?.stop_reason === 'max_tokens' || delta?.stop_reason === 'model_context_window_exceeded',
          usage: usage?.output_tokens ? { outputTokens: usage.output_tokens } : null,
        };
      case 'message_stop': return { whole: true };
      case 'error': return { error };
      default: return {};
    }
  },
};
