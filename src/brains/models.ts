/**
 * Which models a service has, and what it tells about them.
 *
 * Every service answers with a list, and each describes its models in its own
 * way. So whatever we want to know is looked for in all the places where a
 * service is known to put it. What none of them tells stays open and is found
 * out by trying the model (tryout.ts).
 */

import { familyOf } from './families.ts';
import { answerTo, endpoint, timingFor, type Endpoint, type Timing } from './http.ts';
import { serviceOf, type BrainSetup, type Price } from './services.ts';

export interface ModelInfo {
  id: string;
  /** Null when nobody tells. */
  sees: boolean | null;
  price: Price | null;
  /** The program on this computer passes everything on to one somewhere else. */
  away: boolean;
  /** It was loaded with too little room for a screen. Such a model is only named where there is no other. */
  cramped?: true;
}

/** In tokens. The rules, the list of a full window and a picture need this much room. */
const SMALLEST = 8000;

export async function listModels(setup: Omit<BrainSetup, 'model'>, signal: AbortSignal, timing: Partial<Timing> = {}): Promise<ModelInfo[]> {
  const service = serviceOf(setup.service);
  if (service.list === null) return [];
  const to = endpoint(service, setup);
  const rowsAt = (place: string): Promise<object[]> => {
    const url = place.startsWith('/') ? to.baseUrl + place : URL.parse(place, `${to.baseUrl}/`)?.href ?? to.baseUrl;
    return answerTo({ url }, to, rowsIn, signal, timingFor(to, timing));
  };
  const rows = await rowsAt(service.list ?? '/models');
  // An older LM Studio has nothing to say where a newer one tells more.
  const all = rows.length > 0 || service.group !== 'here' || service.protocol !== 'chat' ? rows : await rowsAt('/models');
  const models = all.flatMap((row) => describe(row) ?? []);
  const roomy = models.filter(({ cramped }) => !cramped);
  return roomy.length > 0 ? roomy : models;
}

/** The list itself, or whatever it is wrapped in. */
function rowsIn(said: unknown): object[] {
  const rows = Array.isArray(said) ? said : first(said, ['data', 'models', 'result', 'output.models']);
  return Array.isArray(rows) ? rows.filter((row) => typeof row === 'object' && row !== null) : [];
}

function describe(row: object): ModelInfo | null {
  const id = first(row, ['id', 'key', 'model', 'name']);
  if (typeof id !== 'string' || !canChat(row, id)) return null;
  const room = Number(first(row, ROOM) ?? NaN);
  const name = id.replace(/^models\//, '');
  return {
    id: name, sees: seesIn(row) ?? familyOf(name).sees ?? null, price: priceIn(row), away: isAway(row),
    ...(room > 0 && room < SMALLEST && { cramped: true }),
  };
}

// ───────────────────────────── where to look ─────────────────────────────

const INPUTS = [
  'architecture.input_modalities', 'input_modalities', 'inputModalities', 'modalities.input', 'request_modality', 'inference_metadata.request_modality',
  'metadata.tags', 'features', 'capabilities', 'labels',
];
const OUTPUTS = ['architecture.output_modalities', 'output_modalities', 'outputModalities', 'modalities.output'];
const VISION = ['capabilities.vision', 'capabilities.image_input.supported', 'supports_image_in', 'supports_vision', 'vision'];
/** How much it can read at once, in tokens. */
const ROOM = [
  'context_length', 'context_window', 'contextLength', 'context_size', 'max_context_length', 'max_model_len', 'max_input_tokens', 'inputTokenLimit',
  'limits.max_context_length', 'metadata.context_length', 'top_provider.context_length', 'details.context_length', 'meta.n_ctx', 'meta.n_ctx_train',
];
const PRICES = [
  ['pricing.prompt', 'pricing.completion'], ['pricing.input', 'pricing.output'], ['metadata.pricing.input_tokens', 'metadata.pricing.output_tokens'],
];

/** What stands at the first of these places where something stands. */
function first(row: unknown, places: readonly string[]): unknown {
  for (const place of places) {
    const found = place.split('.').reduce<unknown>((inside, name) => (inside as Record<string, unknown> | null | undefined)?.[name], row);
    if (found !== undefined && found !== null) return found;
  }
  return undefined;
}

function seesIn(row: object): boolean | null {
  const told = first(row, VISION);
  if (typeof told === 'boolean') return told;
  const kind = first(row, ['model_type', 'type']);
  if (kind === 'vlm') return true;
  // "text+image->text"
  const way = first(row, ['architecture.modality', 'modality']);
  if (typeof way === 'string') return /image/.test(way.split('->')[0]!);
  const inputs = first(row, INPUTS);
  if (Array.isArray(inputs) && inputs.length > 0) return inputs.some((input) => /image|vision|multimodal/i.test(String(input)));
  return kind === 'llm' ? false : null;
}

/** For pictures, speech, search and the like. */
const OTHER_WORK = /embed|rerank|whisper|(^|[-/])(tts|asr|stt)\b|transcri|speech|voice|moderation|guard|dall-e|sora|imagen|(^|[-/])veo|image|flux|diffusion|realtime|audio|music|lyria|video|(^|[-/.])ocr|[:-]batch$/i;

function canChat(row: object, id: string): boolean {
  const kind = first(row, ['type', 'model_type', 'sub_type']);
  const outputs = first(row, OUTPUTS);
  const uses = first(row, ['endpoints', 'supportedGenerationMethods', 'metadata.tags']);
  const skills = first(row, ['capabilities']);
  // Ollama lists what a model can do, and this is its word for writing.
  if (Array.isArray(skills) && skills.some((skill) => /^(embedding|image|speech|insert)$/.test(skill)) && !skills.includes('completion')) return false;
  return !OTHER_WORK.test(id)
    && !(typeof kind === 'string' && OTHER_WORK.test(kind))
    && !(Array.isArray(outputs) && !outputs.some((output) => /text/i.test(String(output))))
    && !(Array.isArray(uses) && uses.length > 0 && !uses.some((use) => /chat|generateContent/.test(String(use))));
}

/** Ollama names the other computer, Jan and Lemonade only say that there is one. */
const isAway = (row: object): boolean =>
  Boolean(first(row, ['remote_host'])) || first(row, ['owned_by']) === 'remote' || first(row, ['recipe']) === 'cloud';

function priceIn(row: object): Price | null {
  for (const [input, output] of PRICES) {
    const both = [first(row, [input!]), first(row, [output!])].map(dollarsIn);
    if (both.every((value) => Number.isFinite(value) && value >= 0)) return { input: both[0]!, output: both[1]! };
  }
  return null;
}

/** For a million tokens. Those who write a price as text mean one token, those who write a number mean a million. Novita says which. */
function dollarsIn(said: unknown): number {
  const million = first(said, ['price_per_m_decimal']);
  const dollars = million !== undefined ? Number(million)
    : typeof said === 'string' && said !== '' ? Number(said) * 1e6
    : typeof said === 'number' ? said : NaN;
  return Number(dollars.toPrecision(6));
}
