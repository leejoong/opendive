/**
 * Loading a model on this computer before it is needed. That can take half a
 * minute, and whoever begins to speak wants it a moment later.
 */

import type { Endpoint, Question } from './http.ts';
import { ROOM } from './ollama.ts';

/** Asks and gives back what came, taken out of its JSON. */
type Ask = (question: Question) => Promise<unknown>;

interface StudioModel {
  key: string;
  max_context_length?: number;
  loaded_instances: object[];
}

/** What is being loaded just now. */
const loading = new Map<string, Promise<void>>();
const nameOf = ({ baseUrl, model }: Endpoint): string => `${baseUrl} ${model}`;

/** Loads it, or joins whoever is already at it: next to a running load, LM Studio begins a second one. */
export function warmUp(to: Endpoint, load: () => Promise<unknown>): Promise<void> {
  const name = nameOf(to);
  const running = loading.get(name) ?? load().then(() => {}, () => {}).finally(() => loading.delete(name));
  loading.set(name, running);
  return running;
}

/** A question in the middle of a load would begin a second one too. */
export async function beforeQuestion(to: Endpoint, signal: AbortSignal): Promise<void> {
  const running = loading.get(nameOf(to));
  if (!running) return;
  signal.throwIfAborted();
  await Promise.race([running, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))]);
}

/** By the id of the service. All others load a model with the first question, or have it loaded already. */
export const WARM: Readonly<Record<string, (to: Endpoint, ask: Ask) => Promise<unknown>>> = {
  // A question without a message. With another room than later the model would be loaded twice.
  ollama: ({ baseUrl, model }, ask) =>
    ask({ url: `${baseUrl}/api/chat`, body: { model, messages: [], options: { num_ctx: ROOM }, keep_alive: '30m' } }),

  // Left alone, it loads a model with too little room for a screen. One that is loaded already belongs to somebody.
  async lmstudio({ baseUrl, model }, ask) {
    const { href } = new URL('../api/v1/models', `${baseUrl}/`);
    const { models } = await ask({ url: href }) as { models: StudioModel[] };
    const mine = models.find(({ key }) => key === model);
    if (mine?.loaded_instances.length !== 0) return;
    await ask({ url: `${href}/load`, body: { model, context_length: Math.min(ROOM, mine.max_context_length ?? ROOM) } });
  },
};
