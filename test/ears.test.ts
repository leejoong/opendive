import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { EARS, makeEars, type EarsSetup } from '../src/ears/index.ts';
import { measureWav, toWav } from '../src/ears/wav.ts';
import { ServiceError, type ServiceErrorCode } from '../src/core/types.ts';
import { complaint, FakeService, HOLD, type Asked, type Reply } from './support/service.ts';

const KEY = 'a-key-that-only-tests-know';

/** A tone, given its frequency, length, rate and loudness (1 is as loud as it gets). */
function tone(hertz: number, seconds: number, rate = 16_000, level = 0.5): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => level * Math.sin((2 * Math.PI * hertz * i) / rate));
}

/** The same noise every time, no louder than the level. */
function noise(seconds: number, level: number, rate = 16_000): Float32Array {
  let seed = 1;
  return Float32Array.from({ length: Math.round(seconds * rate) }, () => {
    seed = (seed * 48271) % 2147483647;
    return level * ((2 * seed) / 2147483647 - 1);
  });
}

function join(...parts: Float32Array[]): Float32Array {
  const whole = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

/** The samples of a WAV, between -1 and 1. */
function samplesOf(wav: Uint8Array): Float32Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  return Float32Array.from({ length: (wav.length - 44) / 2 }, (_, i) => view.getInt16(44 + i * 2, true) / 32767);
}

/** How strong one frequency is in the middle of a recording. A tone of level 0.5 gives 0.5. */
function strength(samples: Float32Array, hertz: number, rate = 16_000): number {
  const from = Math.floor(samples.length / 4);
  const count = Math.floor(samples.length / 2);
  let real = 0;
  let imaginary = 0;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / count);
    const turn = (2 * Math.PI * hertz * i) / rate;
    real += window * samples[from + i]! * Math.cos(turn);
    imaginary += window * samples[from + i]! * Math.sin(turn);
    sum += window;
  }
  return (2 * Math.hypot(real, imaginary)) / sum;
}

const decibels = (ratio: number): number => 20 * Math.log10(ratio);

// ───────────────────────────── the recording ─────────────────────────────

describe('a WAV', () => {
  test('says what is in it: 16 kHz, one channel, 16 bits', () => {
    const wav = toWav(Float32Array.of(0, 0.5, -0.5, 1, -1), 16_000);
    const view = new DataView(wav.buffer);
    const name = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
    assert.deepEqual([name(0), name(8), name(12), name(36)], ['RIFF', 'WAVE', 'fmt ', 'data']);
    assert.equal(view.getUint32(4, true), wav.length - 8);
    assert.equal(view.getUint32(16, true), 16);
    assert.equal(view.getUint16(20, true), 1);
    assert.equal(view.getUint16(22, true), 1);
    assert.equal(view.getUint32(24, true), 16_000);
    assert.equal(view.getUint32(28, true), 32_000);
    assert.equal(view.getUint16(32, true), 2);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), 10);
    assert.deepEqual(Array.from({ length: 5 }, (_, i) => view.getInt16(44 + i * 2, true)), [0, 16384, -16383, 32767, -32767]);
  });

  test('clips what is too loud instead of turning it over', () => {
    const [high, low] = samplesOf(toWav(Float32Array.of(1.7, -1.7), 16_000));
    assert.deepEqual([high, low], [1, -1]);
  });

  test('of nothing is a WAV without sound', () => {
    for (const rate of [16_000, 48_000]) assert.equal(toWav(new Float32Array(0), rate).length, 44);
  });

  for (const rate of [8000, 11_025, 16_000, 22_050, 44_100, 48_000, 96_000]) {
    test(`keeps length, pitch and loudness of a voice recorded at ${rate} Hz`, () => {
      const samples = samplesOf(toWav(tone(1000, 1, rate), rate));
      assert.ok(Math.abs(samples.length - 16_000) <= 1, String(samples.length));
      assert.ok(Math.abs(decibels(strength(samples, 1000) / 0.5)) < 0.1);
      const high = samplesOf(toWav(tone(3000, 1, rate), rate));
      assert.ok(Math.abs(decibels(strength(high, 3000) / 0.5)) < 0.1);
    });
  }

  test('has everything at the time it was said', () => {
    const rate = 48_000;
    const bump = Float32Array.from({ length: 241 }, (_, i) => 0.9 * Math.sin((Math.PI * i) / 240) ** 2);
    const samples = samplesOf(toWav(join(new Float32Array(rate), bump, new Float32Array(rate)), rate));
    const middle = (rate + 120) / 3;
    assert.equal(samples.indexOf(Math.max(...samples)), middle);
    assert.ok(Math.abs(samples[middle - 5]! - samples[middle + 5]!) < 0.0002, 'the two sides differ');
  });

  test('has nothing left of tones that are too high for it', () => {
    // Without a low-pass each of these would come back as the tone behind it.
    for (const [rate, hertz, ghost] of [[48_000, 10_000, 6000], [48_000, 15_000, 1000], [44_100, 9000, 7000], [96_000, 31_000, 1000]] as const) {
      const samples = samplesOf(toWav(tone(hertz, 1, rate), rate));
      assert.ok(decibels(strength(samples, ghost) / 0.5) < -70, `${hertz} Hz at ${rate}: ${decibels(strength(samples, ghost) / 0.5)}`);
      assert.ok(samples.subarray(500, -500).every((value) => Math.abs(value) < 0.001), `${hertz} Hz at ${rate}`);
    }
  });

  test('has nothing added when it comes from a lower rate', () => {
    // 3 kHz at 8 kHz has a mirror image at 5 kHz.
    const samples = samplesOf(toWav(tone(3000, 1, 8000), 8000));
    assert.ok(decibels(strength(samples, 5000) / 0.5) < -70);
  });
});

describe('the measure of a recording', () => {
  test('gives its length', () => {
    assert.equal(measureWav(toWav(new Float32Array(48_000 * 3), 48_000)).seconds, 3);
  });

  test('gives its loudness in decibels', () => {
    // The power of a tone is half the square of its height.
    for (const [level, expected] of [[1, -3], [0.5, -9], [0.01, -43]] as const) {
      const { loudness } = measureWav(toWav(tone(440, 1, 16_000, level), 16_000));
      assert.ok(Math.abs(loudness - expected) < 0.2, `${level}: ${loudness}`);
    }
  });

  test('is that of the loudest word, however long the pause around it', () => {
    const wav = toWav(join(new Float32Array(16_000 * 20), tone(300, 0.25), new Float32Array(16_000 * 20)), 16_000);
    assert.ok(Math.abs(measureWav(wav).loudness - -9) < 0.5);
  });

  test('does not count the click of a key', () => {
    const wav = toWav(join(tone(2000, 0.03, 16_000, 0.9), new Float32Array(16_000), tone(2000, 0.03, 16_000, 0.9)), 16_000);
    assert.equal(measureWav(wav).loudness, -Infinity);
  });

  test('does not count a microphone that is off its zero', () => {
    assert.equal(measureWav(toWav(new Float32Array(16_000).fill(0.2), 16_000)).loudness, -Infinity);
  });

  test('finds the sound behind other parts of the file', () => {
    const wav = toWav(tone(440, 1), 16_000);
    const extra = Uint8Array.from([...Buffer.from('LIST'), 3, 0, 0, 0, 1, 2, 3, 0]);
    const longer = Buffer.concat([wav.subarray(0, 36), extra, wav.subarray(36)]);
    assert.deepEqual(measureWav(longer), measureWav(wav));
  });

  test('of anything else is nothing', () => {
    const wav = toWav(tone(440, 1), 16_000);
    for (const junk of [new Uint8Array(0), Buffer.from('not a recording at all, just a sentence'), wav.subarray(0, 44), wav.subarray(0, 20)]) {
      assert.deepEqual(measureWav(junk), { seconds: 0, loudness: -Infinity });
    }
  });
});

// ───────────────────────────── the services ─────────────────────────────

const service = new FakeService();
before(() => service.start());
after(() => service.stop());
beforeEach(() => {
  service.asked = [];
  service.replies = [];
});

const SPEECH = toWav(tone(300, 1), 16_000);
const heard = (body: object): Reply => complaint(200, body);

const hear = (name: string, language: string | null = null, setup: Partial<EarsSetup> = {}, wav = SPEECH, signal = new AbortController().signal) =>
  makeEars({ service: name, key: KEY, baseUrl: service.url, ...setup }, { pauses: [1, 1] }).hear(wav, language, signal);

/** The form that was sent, as pairs. The recording comes back as its bytes. */
async function form({ headers, body }: Asked): Promise<Record<string, unknown>> {
  const data = await new Response(new Uint8Array(body), { headers: { 'content-type': headers['content-type']! } }).formData();
  const pairs = [...data].map(async ([name, value]) => [
    name, typeof value === 'string' ? value : { name: value.name, type: value.type, bytes: await value.bytes() },
  ]);
  return Object.fromEntries(await Promise.all(pairs));
}

describe('a recording', () => {
  const FILE = { name: 'speech.wav', type: 'audio/wav', bytes: new Uint8Array(SPEECH) };

  test('goes to OpenAI as a form, with the languages to expect', async () => {
    service.replies.push(heard({ text: ' 메모장 열어 줘.\n', languages: [{ code: 'ko' }] }));
    assert.equal(await hear('openai', 'ko'), '메모장 열어 줘.');
    const [asked] = service.asked;
    assert.equal(asked!.path, '/audio/transcriptions');
    assert.equal(asked!.headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual(await form(asked!), { model: 'gpt-transcribe', file: FILE, 'languages[]': 'ko' });
  });

  test('goes to Groq and to a server of one\'s own with one language', async () => {
    for (const [name, model] of [['groq', 'whisper-large-v3-turbo'], ['custom-ears', 'gemma4:e2b']] as const) {
      service.replies.push(heard({ text: 'open the notepad' }));
      assert.equal(await hear(name, 'en'), 'open the notepad');
      assert.deepEqual(await form(service.asked.at(-1)!), { model, file: FILE, language: 'en' });
    }
  });

  test('goes out without a language when it is not known', async () => {
    service.replies.push(heard({ text: 'hello' }), heard({ text: 'hello' }));
    await hear('openai');
    await hear('custom-ears', null, { key: '', model: 'whisper-1' });
    assert.deepEqual(await form(service.asked[0]!), { model: 'gpt-transcribe', file: FILE });
    assert.deepEqual(await form(service.asked[1]!), { model: 'whisper-1', file: FILE });
    assert.equal(service.asked[1]!.headers.authorization, undefined);
  });

  test('goes to Gemini in one piece with the question', async () => {
    service.replies.push(heard({ candidates: [{ content: { parts: [{ audioTranscription: { text: '메모장 열어 줘. ' } }, { audioTranscription: { text: '고마워.' } }] }, finishReason: 'STOP' }] }));
    assert.equal(await hear('gemini', 'ko'), '메모장 열어 줘. 고마워.');
    const [asked] = service.asked;
    assert.equal(asked!.path, '/models/gemini-transcribe-1:generateContent');
    assert.equal(asked!.headers['x-goog-api-key'], KEY);
    assert.deepEqual(JSON.parse(asked!.body.toString()), {
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: Buffer.from(SPEECH).toString('base64') } }] }],
      generationConfig: { audioTranscriptionConfig: { languageCodes: ['ko-KR'] } },
    });
  });

  test('comes with an instruction for a Gemini model that can do more than write down', async () => {
    service.replies.push(heard({ candidates: [{ content: { parts: [{ text: 'They say something.', thought: true }, { text: 'open the notepad\n' }] }, finishReason: 'STOP' }] }));
    assert.equal(await hear('gemini', 'en', { model: 'gemini-3.5-flash-lite' }), 'open the notepad');
    const { contents, generationConfig } = JSON.parse(service.asked[0]!.body.toString());
    assert.match(contents[0].parts[1].text, /^Write down exactly what is said .* and nothing else/);
    assert.equal(generationConfig, undefined);
  });

  test('of a quiet room is never sent', async () => {
    const quiet = [new Float32Array(48_000), noise(3, 0.005), tone(300, 0.1), new Float32Array(0)];
    for (const samples of quiet) assert.equal(await hear('openai', 'en', {}, toWav(samples, 16_000)), '');
    assert.equal(service.asked.length, 0);
  });

  test('of a low voice is sent', async () => {
    service.replies.push(heard({ text: 'psst' }));
    assert.equal(await hear('openai', 'en', {}, toWav(join(noise(1, 0.002), tone(200, 0.3, 16_000, 0.02), noise(1, 0.002)), 16_000)), 'psst');
  });

  test('without words in it gives an empty text', async () => {
    service.replies.push(heard({ text: ' ' }), heard({ candidates: [{ content: {}, finishReason: 'STOP' }] }));
    assert.equal(await hear('openai'), '');
    assert.equal(await hear('gemini'), '');
  });
});

describe('when hearing fails', () => {
  async function failure(work: Promise<string>): Promise<ServiceError> {
    const error = await work.then((text) => assert.fail(`it heard "${text}"`), (reason: unknown) => reason);
    assert.ok(error instanceof ServiceError, inspect(error));
    assert.ok(!inspect(error, { depth: 9, showHidden: true }).includes(KEY));
    return error;
  }

  test('the error says why', async () => {
    const mishaps: [string, Reply, ServiceErrorCode, number][] = [
      ['openai', complaint(401, { error: { message: `Incorrect API key: ${KEY}` } }), 'key', 1],
      ['groq', complaint(498, { error: { message: 'No room.' } }), 'busy', 3],
      ['groq', complaint(400, { error: { message: `What is ${KEY}?` } }), 'request', 1],
      ['custom-ears', complaint(404, { error: { message: "model 'gemma4:e2b' not found" } }), 'model', 1],
      ['gemini', complaint(400, { error: { code: 400, details: [{ reason: 'API_KEY_INVALID' }] } }), 'key', 1],
      ['gemini', heard({ promptFeedback: { blockReason: 'SAFETY' } }), 'refused', 1],
      ['openai', heard({ words: 'no text' }), 'network', 3],
      ['openai', { parts: ['not JSON'] }, 'network', 3],
    ];
    for (const [name, answer, code, tries] of mishaps) {
      service.asked = [];
      service.replies = Array<Reply>(tries).fill(answer);
      assert.equal((await failure(hear(name))).code, code);
      assert.equal(service.asked.length, tries, code);
    }
  });

  test('a passing trouble is tried again', async () => {
    service.replies.push(complaint(503, {}), complaint(429, {}), heard({ text: 'hello' }));
    assert.equal(await hear('openai'), 'hello');
    assert.deepEqual(await form(service.asked[2]!), await form(service.asked[0]!));
  });

  test('silence is a network error', async () => {
    service.replies.push({ parts: [HOLD] });
    const ears = makeEars({ service: 'openai', key: KEY, baseUrl: service.url }, { first: 100, pauses: [] });
    assert.equal((await failure(ears.hear(SPEECH, null, new AbortController().signal))).code, 'network');
  });

  test('a missing key is noticed before anything is sent', async () => {
    assert.equal((await failure(hear('groq', null, { key: '' }))).code, 'key');
    assert.equal(service.asked.length, 0);
  });

  test('stopping ends it at once, with the reason of whoever stopped it', async () => {
    const reason = new Error('let go');
    const hand = new AbortController();
    service.replies.push({ parts: ['{"text":', HOLD] });
    const stopped = assert.rejects(hear('openai', null, {}, SPEECH, hand.signal), (error) => error === reason);
    while (service.asked.length === 0) await sleep(5);
    hand.abort(reason);
    await stopped;
    assert.equal(await service.asked[0]!.hungUp, true);
  });
});

test('every service has a usual model', () => {
  for (const { id, models } of EARS) assert.equal(makeEars({ service: id, key: KEY }).label, models[0]!.id);
});
