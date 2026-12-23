/**
 * Speech to text, by the service the person picked.
 *
 * Services make up words for a recording in which nobody speaks, and here
 * words are requests that get carried out. So the recording is measured first,
 * and silence never leaves the computer.
 */

import { base64 } from '../brains/dialect.ts';
import { gemini as geminiBrain, geminiUrl, type GeminiAnswer } from '../brains/gemini.ts';
import { answerTo, endpoint, timingFor, trouble, type Endpoint, type Question, type Timing } from '../brains/http.ts';
import { serviceOf, type ServiceInfo } from '../brains/services.ts';
import type { Ears } from '../core/types.ts';
import { measureWav } from './wav.ts';

/** How a service is asked, and how its answer is read. */
interface Way {
  ask(to: Endpoint, wav: Uint8Array, language: string | null): Question;
  read(answer: object, to: Endpoint): string;
}

export interface EarsInfo extends Pick<ServiceInfo, 'id' | 'name' | 'group' | 'baseUrl' | 'ownAddress' | 'path' | 'variables' | 'keyPage' | 'keyHeader'> {
  way: Way;
  /** The first one is taken unless the person names another. */
  models: ReadonlyArray<{ id: string }>;
}

export interface EarsSetup {
  /** The id of a row below. */
  service: string;
  /** May be empty for a server that needs none. */
  key: string;
  /** For another model than the usual one. */
  model?: string;
  /** For another address than the usual one. */
  baseUrl?: string;
}

/** In decibels. Chromium turns the volume up when nobody speaks, but the noise of the room at most to -50. */
const QUIETEST_SPEECH = -48;

/** Tests, which cannot wait half a minute for a silence, change the timing. */
export function makeEars(setup: EarsSetup, timing: Partial<Timing> = {}): Ears {
  const service = EARS.find(({ id }) => id === setup.service)!;
  const to = endpoint(service, setup);
  const { way } = service;
  return {
    label: to.model,
    async hear(wav, language, signal) {
      if (measureWav(wav).loudness < QUIETEST_SPEECH) return '';
      return answerTo(way.ask(to, wav, language), to, (answer: object) => way.read(answer, to), signal, timingFor(to, timing));
    },
  };
}

/** OpenAI's way, which Groq and the servers one can run at home have taken over. */
const whisper: Way = {
  ask(to, wav, language) {
    const form = new FormData();
    form.append('model', to.model);
    form.append('file', new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'speech.wav');
    // OpenAI's newest model takes several languages, and refuses the field that all others use.
    if (language) form.append(to.model.startsWith('gpt-transcribe') ? 'languages[]' : 'language', language);
    return { url: `${to.baseUrl}/audio/transcriptions`, body: form };
  },
  read: ({ text }: { text: string }) => text.trim(),
};

const INSTRUCTION = 'Write down exactly what is said in this recording, in the language it is spoken in, and nothing else. '
  + 'Do not answer it and do not describe sounds. If nobody speaks, write nothing.';

const gemini: Way = {
  ask(to, wav, language) {
    const recording = { inlineData: { mimeType: 'audio/wav', data: base64(wav) } };
    return {
      url: geminiUrl(to.baseUrl, to.model, 'generateContent'),
      // A model made for this needs no instruction. It is told the language instead.
      body: to.model.includes('transcribe') ? {
        contents: [{ role: 'user', parts: [recording] }],
        ...(language && { generationConfig: { audioTranscriptionConfig: { languageCodes: [withRegion(language)] } } }),
      } : {
        contents: [{ role: 'user', parts: [recording, { text: INSTRUCTION }] }],
      },
    };
  },
  read(answer: GeminiAnswer, to) {
    const { refused } = geminiBrain.read(answer);
    if (refused) throw trouble('refused', to, refused);
    return (answer.candidates?.[0]?.content?.parts ?? [])
      .map((part) => (part.thought ? '' : part.audioTranscription?.text ?? part.text ?? '').trim())
      .filter(Boolean)
      .join(' ');
  },
};

/** 'ko' becomes 'ko-KR'. */
function withRegion(language: string): string {
  const full = new Intl.Locale(language).maximize();
  return `${full.language}-${full.region}`;
}

/** The same address as for thinking, and so the same key. */
function at(service: string, way: Way, model: string): EarsInfo {
  const { id, name, group, baseUrl, variables, keyPage, keyHeader } = serviceOf(service);
  return { id, name, group, baseUrl, variables, keyPage, ...(keyHeader && { keyHeader }), way, models: [{ id: model }] };
}

export const EARS: readonly EarsInfo[] = [
  at('openai', whisper, 'gpt-transcribe'),
  at('groq', whisper, 'whisper-large-v3-turbo'),
  at('gemini', gemini, 'gemini-transcribe-1'),
  {
    // A key of its own: this may be another server than the one that thinks.
    id: 'custom-ears', name: 'Another server', group: 'other', baseUrl: 'http://localhost:11434/v1', ownAddress: true, path: '/v1',
    variables: [], keyPage: null, way: whisper, models: [{ id: 'gemma4:e2b' }],
  },
];
