/** OpenAI, through its Responses API. */

import { dataUrl, wordsOf, type Dialect, type Piece } from './dialect.ts';

interface StreamEvent {
  type: string;
  delta?: string;
  refusal?: string;
  response?: {
    usage?: { input_tokens: number; output_tokens: number } | null;
    incomplete_details?: { reason?: string } | null;
    error?: object | null;
  };
}

export const responses: Dialect = {
  calm: [{ reasoning: { effort: 'none' } }, { reasoning: { effort: 'minimal' } }, { reasoning: { effort: 'low' } }, {}],
  // Clicking needs the picture in its full size.
  picture: { detail: 'original' },

  ask(to, turn, shape) {
    const { system, text } = wordsOf(turn, shape);
    const { picture } = turn;
    return {
      url: `${to.baseUrl}/responses`,
      body: {
        model: to.model,
        instructions: system,
        input: [{
          role: 'user',
          content: [
            ...(picture ? [{ type: 'input_image', image_url: dataUrl(picture), ...shape.picture }] : []),
            { type: 'input_text', text },
          ],
        }],
        max_output_tokens: shape.longest,
        // Otherwise OpenAI would keep the pictures for a month.
        store: false,
        stream: true,
        ...shape.extra,
      },
    };
  },

  read({ type, delta, refusal, response, ...rest }: StreamEvent): Piece {
    const used = response?.usage;
    const usage = used && { inputTokens: used.input_tokens, outputTokens: used.output_tokens };
    switch (type) {
      case 'response.output_text.delta': return { text: delta };
      case 'response.completed': return { usage, whole: true };
      case 'response.incomplete':
        return response?.incomplete_details?.reason === 'content_filter' ? { refused: '' } : { usage, whole: true, cut: true };
      case 'response.refusal.done': return { refused: refusal };
      case 'response.failed': return { error: response?.error ?? {} };
      case 'error': return { error: rest };
      default: return {};
    }
  },
};
