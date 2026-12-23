/** Google Gemini, through streamGenerateContent. */

import { base64, wordsOf, type Dialect, type Piece } from './dialect.ts';

/**
 * How an answer ends that Google has nothing against. A model that tries to
 * call a tool has only misunderstood: it gets told, like after an empty answer.
 */
const FINE = /^(STOP|MAX_TOKENS|CONTINUATION|UNEXPECTED_TOOL_CALL|MALFORMED_\w+)$/;

export interface GeminiAnswer {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean; audioTranscription?: { text?: string } }[] };
    finishReason?: string;
    finishMessage?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: object;
}

export const geminiUrl = (baseUrl: string, model: string, method: string): string =>
  `${baseUrl}/models/${encodeURIComponent(model)}:${method}`;

export const gemini: Dialect = {
  calm: [
    { thinkingConfig: { thinkingLevel: 'minimal' } }, { thinkingConfig: { thinkingLevel: 'low' } },
    // For models from before the levels.
    { thinkingConfig: { thinkingBudget: 0 } }, {},
  ],
  // The size that Google means for using a computer.
  picture: { mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } },

  ask(to, turn, shape) {
    const { system, text } = wordsOf(turn, shape);
    const { picture } = turn;
    return {
      url: geminiUrl(to.baseUrl, to.model, 'streamGenerateContent?alt=sse'),
      body: {
        systemInstruction: system && { parts: [{ text: system }] },
        contents: [{
          role: 'user',
          parts: [...(picture ? [{ inlineData: { mimeType: picture.mime, data: base64(picture.data) }, ...shape.picture }] : []), { text }],
        }],
        generationConfig: { maxOutputTokens: shape.longest, ...shape.extra },
      },
    };
  },

  /** There is no closing event: the last piece of an answer is the one that says why it ends. */
  read({ candidates, promptFeedback, usageMetadata: used, error }: GeminiAnswer): Piece {
    const candidate = candidates?.[0];
    const end = promptFeedback?.blockReason ?? candidate?.finishReason;
    const whole = end !== undefined && FINE.test(end);
    return {
      text: candidate?.content?.parts?.map((part) => (part.thought ? '' : part.text ?? '')).join(''),
      usage: used && {
        inputTokens: used.promptTokenCount ?? 0,
        outputTokens: (used.candidatesTokenCount ?? 0) + (used.thoughtsTokenCount ?? 0),
      },
      whole,
      cut: end === 'MAX_TOKENS',
      refused: whole ? null : candidate?.finishMessage ?? end,
      error,
    };
  },
};
