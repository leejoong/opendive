import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { endpoint, timingFor, type Timing } from '../src/brains/http.ts';
import { makeBrain, serviceOf, SERVICES, type BrainSetup } from '../src/brains/index.ts';
import { readEvents } from '../src/brains/sse.ts';
import { ServiceError, type ServiceErrorCode, type Turn, type Usage } from '../src/core/types.ts';
import { byteByByte, complaint, CUT, FakeService, HOLD, type Reply } from './support/service.ts';

const KEY = 'a-key-that-only-tests-know';
const TURN: Turn = {
  system: 'You use a computer for a person.',
  text: 'REQUEST\n메모장을 열어 줘\n\nNext steps:',
  // A window into a larger buffer, as pictures often are.
  picture: { mime: 'image/jpeg', data: Uint8Array.of(7, 255, 216, 1, 2, 7).subarray(1, 5), width: 1280, height: 720 },
};
const IMAGE = '/9gBAg==';
const PIECES = ['say "메모장을', ' 엽니다 👍"\n', 'click #4 "파일"', '\nlook'];
/** Nothing comes out before the first line is whole: only then it is clear that it is no thought. */
const FIRST_LINE = PIECES.slice(0, 2);
const USED: Usage = { inputTokens: 1200, outputTokens: 34 };
/** One service for each way of asking and answering. Ollama's own way is tested in compat.test.ts. */
type Service = 'openai' | 'anthropic' | 'gemini' | 'custom';
const NAMES: Service[] = ['openai', 'anthropic', 'gemini', 'custom'];

const service = new FakeService();
before(() => service.start());
after(() => service.stop());
beforeEach(() => {
  service.asked = [];
  service.replies = [];
  service.rule = null;
});
afterEach(() => {
  for (const { path, body } of service.asked) assert.ok(!`${path} ${body}`.includes(KEY), 'the key belongs into a header');
});

/** A second service, for the length of one test. */
async function another(context: TestContext): Promise<FakeService> {
  const other = new FakeService();
  await other.start();
  context.after(() => other.stop());
  return other;
}

const brain = (name: Service, setup: Partial<BrainSetup> = {}, timing: Partial<Timing> = {}) =>
  makeBrain({ service: name, key: KEY, model: name === 'custom' ? 'qwen3-vl:4b-instruct' : '', baseUrl: service.url, ...setup }, { timing: { pauses: [1, 1], ...timing } });

async function listen(words: AsyncGenerator<string, Usage, void>): Promise<{ text: string; usage: Usage }> {
  let text = '';
  for (;;) {
    const { done, value } = await words.next();
    if (done) return { text, usage: value };
    text += value;
  }
}

const think = (name: Service, setup: Partial<BrainSetup> = {}, timing: Partial<Timing> = {}, signal = new AbortController().signal) =>
  listen(brain(name, setup, timing).think(TURN, signal));

/** The error it ends with. Whatever went wrong, the key is never in there. */
async function failure(work: Promise<unknown>): Promise<ServiceError> {
  const error = await work.then((value) => assert.fail(`it went well: ${inspect(value)}`), (reason: unknown) => reason);
  assert.ok(error instanceof ServiceError, inspect(error));
  assert.ok(!inspect(error, { depth: 9, showHidden: true }).includes(KEY), 'the key is in the error');
  return error;
}

// ───────────────────────────── what the services send ─────────────────────────────

const named = (type: string, more: object = {}): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`;
const plain = (data: object): string => `data: ${JSON.stringify(data)}\n\n`;

/** For each service the beginning of an answer, one piece of its text, and the usual end. */
const STREAMS: Record<Service, { start: string; piece(text: string): string; end: string; cut: string }> = {
  openai: {
    start: named('response.created', { response: { status: 'in_progress', usage: null } })
      + named('response.output_item.added', { item: { type: 'message', content: [] } })
      + named('response.content_part.added', { part: { type: 'output_text', text: '' } }),
    piece: (delta) => named('response.output_text.delta', { delta, obfuscation: 'x7Rq' }),
    end: named('response.output_text.done', { text: PIECES.join('') })
      + named('response.completed', { response: { status: 'completed', error: null, usage: { input_tokens: 1200, output_tokens: 34, total_tokens: 1234 } } }),
    cut: named('response.incomplete', {
      response: { incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 1200, output_tokens: 34 } },
    }),
  },
  anthropic: {
    start: named('message_start', {
      message: { role: 'assistant', content: [], usage: { input_tokens: 150, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000, output_tokens: 1 } },
    })
      + named('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } })
      + named('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'click #9' } })
      + named('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'EqQB' } })
      + named('content_block_stop', { index: 0 })
      + named('content_block_start', { index: 1, content_block: { type: 'text', text: '' } })
      + named('ping'),
    piece: (text) => named('content_block_delta', { index: 1, delta: { type: 'text_delta', text } }),
    end: named('content_block_stop', { index: 1 })
      + named('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 34 } })
      + named('message_stop'),
    cut: named('message_delta', { delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 34 } }) + named('message_stop'),
  },
  gemini: {
    start: plain({ candidates: [{ content: { parts: [{ text: 'click #9', thought: true }] } }], usageMetadata: { promptTokenCount: 1200, thoughtsTokenCount: 4 } })
      .replaceAll('\n', '\r\n'),
    piece: (text) => plain({ candidates: [{ content: { role: 'model', parts: [{ text }] } }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 9, thoughtsTokenCount: 4 } })
      .replaceAll('\n', '\r\n'),
    end: plain({
      candidates: [{ content: { parts: [{ text: '', thoughtSignature: 'EqQB' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 30, thoughtsTokenCount: 4 },
    }).replaceAll('\n', '\r\n'),
    cut: plain({ candidates: [{ finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 30, thoughtsTokenCount: 4 } }),
  },
  custom: {
    start: `: OPENROUTER PROCESSING\n\n${plain({ choices: [{ index: 0, delta: { role: 'assistant', content: '', reasoning: 'click #9' }, finish_reason: null }] })}`,
    piece: (content) => plain({ choices: [{ index: 0, delta: { content }, finish_reason: null }], usage: null }),
    end: plain({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
      + plain({ choices: [], usage: { prompt_tokens: 1200, completion_tokens: 34, total_tokens: 1234 } })
      + 'data: [DONE]\n\n',
    cut: plain({ choices: [{ index: 0, delta: { content: null }, finish_reason: 'length' }], usage: { prompt_tokens: 1200, completion_tokens: 34 } }),
  },
};

const begun = (name: Service, pieces = PIECES): string => STREAMS[name].start + pieces.map(STREAMS[name].piece).join('');
const whole = (name: Service, pieces = PIECES): string => begun(name, pieces) + STREAMS[name].end;
const reply = (...parts: Reply['parts'][number][]): Reply => ({ parts });

// ───────────────────────────── reading events ─────────────────────────────

/** The events in chunks that arrive one after the other. */
async function eventsIn(...chunks: Uint8Array[]): Promise<string[]> {
  async function* arriving(): AsyncGenerator<Uint8Array> { yield* chunks; }
  const events: string[] = [];
  for await (const event of readEvents(arriving())) events.push(event);
  return events;
}

/** Cuts a stream in two at every possible place, and then into single bytes. */
async function cutEverywhere(stream: string, events: string[]): Promise<void> {
  const bytes = Buffer.from(stream);
  for (let cut = 0; cut <= bytes.length; cut++) {
    assert.deepEqual(await eventsIn(bytes.subarray(0, cut), bytes.subarray(cut)), events, `cut at ${cut}`);
  }
  assert.deepEqual(await eventsIn(...byteByByte(stream)), events, 'every byte alone');
}

describe('server-sent events', () => {
  const STREAM = [
    ': a comment\n',
    'event: message\r\n', 'data: {"text":"가나다 👍"}\r\n', '\r\n', 'data: one\r\n', 'data: two\r\n', '\r\n',
    'data: first\n', 'data:second\n', 'data\n', 'data:  indented\n', 'date: not ours\n', '\n',
    '\n', 'event: ping\n', '\n',
    'id: 7\r', 'data: one line \u2028 for JSON\r', '\r',
    'data: [DONE]',
  ].join('');
  const EVENTS = ['{"text":"가나다 👍"}', 'one\ntwo', 'first\nsecond\n\n indented', 'one line \u2028 for JSON', '[DONE]'];

  test('are the same wherever the stream is cut', () => cutEverywhere(STREAM, EVENTS));

  test('are the same wherever a stream of the services is cut', async () => {
    for (const name of NAMES) await cutEverywhere(whole(name), await eventsIn(Buffer.from(whole(name))));
  });

  for (const lineEnd of ['\n', '\r\n', '\r']) {
    test(`are given out with their last byte when lines end with ${JSON.stringify(lineEnd)}`, async () => {
      async function* impatient(): AsyncGenerator<Uint8Array> {
        yield Buffer.from(`data: now${lineEnd}${lineEnd}`);
        assert.fail('it waited for more');
      }
      assert.equal((await readEvents(impatient()).next()).value, 'now');
    });
  }
});

// ───────────────────────────── each service ─────────────────────────────

describe('a question', () => {
  const question = async (name: Service, setup: Partial<BrainSetup> = {}, turn = TURN) => {
    service.replies.push(reply(whole(name)));
    await listen(brain(name, setup).think(turn, new AbortController().signal));
    const { path, headers, body } = service.asked.at(-1)!;
    assert.equal(headers['content-type'], 'application/json');
    return { path, headers, body: JSON.parse(body.toString()) };
  };

  test('to OpenAI', async () => {
    const { path, headers, body } = await question('openai');
    assert.equal(path, '/responses');
    assert.equal(headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual(body, {
      model: 'gpt-6-luna',
      instructions: TURN.system,
      input: [{
        role: 'user',
        content: [
          { type: 'input_image', image_url: `data:image/jpeg;base64,${IMAGE}`, detail: 'original' },
          { type: 'input_text', text: TURN.text },
        ],
      }],
      reasoning: { effort: 'none' },
      max_output_tokens: 8192,
      store: false,
      stream: true,
    });
  });

  test('to Anthropic', async () => {
    const { path, headers, body } = await question('anthropic');
    assert.equal(path, '/messages');
    assert.equal(headers.authorization, `Bearer ${KEY}`);
    assert.equal(headers['anthropic-version'], '2026-10-21');
    assert.deepEqual(body, {
      model: 'claude-haiku-5-5',
      max_tokens: 8192,
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: TURN.system,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: IMAGE }, transformations: { oversized_image: 'error' } },
          { type: 'text', text: TURN.text },
        ],
      }],
      stream: true,
    });
  });

  test('to Gemini', async () => {
    const { path, headers, body } = await question('gemini');
    assert.equal(path, '/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse');
    assert.equal(headers['x-goog-api-key'], KEY);
    assert.deepEqual(body, {
      systemInstruction: { parts: [{ text: TURN.system }] },
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/jpeg', data: IMAGE }, mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } },
          { text: TURN.text },
        ],
      }],
      generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'minimal' } },
    });
  });

  test('to any other server', async () => {
    const { path, headers, body } = await question('custom');
    assert.equal(path, '/v1/chat/completions');
    assert.equal(headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual(body, {
      model: 'qwen3-vl:4b-instruct',
      messages: [
        { role: 'system', content: TURN.system },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${IMAGE}` } },
            { type: 'text', text: TURN.text },
          ],
        },
      ],
      max_tokens: 8192,
      temperature: 0.2,
      stream: true,
      stream_options: { include_usage: true },
      reasoning_effort: 'none',
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false, thinking: false },
    });
  });

  test('to a server without a key says nothing about keys', async () => {
    const { headers } = await question('custom', { key: ' ' });
    assert.equal(headers.authorization, undefined);
  });

  test('lets every suggested model think as little as it can', async () => {
    const least: Record<string, unknown> = {
      'gpt-6-luna': { effort: 'none' }, 'gpt-6.1-terra': { effort: 'none' }, 'gpt-6.2-sol': { effort: 'none' },
      'claude-haiku-5-5': { effort: 'low' }, 'claude-sonnet-5-6': { effort: 'low' }, 'claude-opus-5-6': { effort: 'low' },
      'gemini-3.5-flash-lite': { thinkingLevel: 'minimal' }, 'gemini-helium': { thinkingLevel: 'minimal' }, 'gemini-4-carbon': { thinkingLevel: 'low' },
    };
    for (const name of ['openai', 'anthropic', 'gemini'] as const) {
      for (const { id } of serviceOf(name).models) {
        const { body } = await question(name, { model: id });
        assert.deepEqual(body.reasoning ?? body.output_config ?? body.generationConfig.thinkingConfig, least[id], id);
      }
    }
    // This one always thinks and refuses to be told otherwise.
    assert.equal((await question('anthropic', { model: 'claude-sonnet-5-6' })).body.thinking, undefined);
  });

  test('says it in the words of the host to those that cannot stop', async () => {
    const calm = async (host: string, model: string): Promise<unknown> => {
      service.replies.push(reply(whole('custom')));
      const { think: ask } = makeBrain({ service: host, key: KEY, model, baseUrl: service.url });
      await listen(ask(TURN, new AbortController().signal));
      const { reasoning, reasoning_effort: effort } = JSON.parse(service.asked.at(-1)!.body.toString());
      return reasoning ?? effort;
    };
    for (const model of ['zai-org/GLM-5.3-Flash', 'MiniMaxAI/MiniMax-M3.1-Flash', 'moonshotai/Kimi-K3.1-Pro', 'openai/gpt-oss-20b']) {
      assert.equal(await calm('together', model), 'low', model);
      assert.equal(await calm('sambanova', model), 'low', model);
    }
    assert.deepEqual(await calm('together', 'Qwen/Qwen3.5-9B'), { enabled: false });
    assert.equal(await calm('sambanova', 'gemma-4-31B-it'), undefined);
  });

  test('names a model with strange letters in its name safely', async () => {
    assert.equal((await question('gemini', { model: 'some/new model' })).path, '/models/some%2Fnew%20model:streamGenerateContent?alt=sse');
  });

  test('without a picture is only text', async () => {
    for (const name of NAMES) {
      const { body } = await question(name, {}, { ...TURN, picture: null });
      const content = name === 'openai' ? body.input[0].content : name === 'gemini' ? body.contents[0].parts : body.messages.at(-1).content;
      // Some servers understand plain words only.
      if (name === 'custom') { assert.equal(content, TURN.text); continue; }
      assert.equal(content.length, 1, name);
      assert.equal(content[0].text, TURN.text, name);
    }
  });

  test('goes to the address without its last slash, with the key without its spaces', async () => {
    const { path, headers } = await question('openai', { baseUrl: ` ${service.url}/proxy/v1/ `, key: ` ${KEY}\n` });
    assert.equal(path, '/proxy/v1/responses');
    assert.equal(headers.authorization, `Bearer ${KEY}`);
  });
});

for (const name of NAMES) {
  describe(`an answer from ${serviceOf(name).name}`, () => {
    test('comes out as it was written, with what it used', async () => {
      service.replies.push(reply(whole(name)));
      assert.deepEqual(await think(name), { text: PIECES.join(''), usage: USED });
    });

    test('is the same when every byte comes alone', async () => {
      service.replies.push(reply(...byteByByte(whole(name))));
      assert.deepEqual(await think(name), { text: PIECES.join(''), usage: USED });
    });

    test('comes out piece by piece, not all at the end', async () => {
      service.replies.push(reply(begun(name, FIRST_LINE), HOLD));
      const words = brain(name).think(TURN, new AbortController().signal);
      assert.deepEqual(await words.next(), { value: FIRST_LINE.join(''), done: false });
      await words.return({ inputTokens: 0, outputTokens: 0 });
    });

    test('says so when it reached the cap on its length', async () => {
      service.replies.push(reply(begun(name) + STREAMS[name].cut));
      assert.deepEqual(await think(name), { text: PIECES.join(''), usage: { ...USED, cut: true } });
    });

    test('leaves the line open for the next question', async (context) => {
      const other = await another(context);
      // The end of the text and the end of the transmission are two things.
      other.replies.push(reply(whole(name), 30), reply(whole(name)));
      await think(name, { baseUrl: other.url });
      await sleep(50); // a moment after its last byte the line is free again
      await think(name, { baseUrl: other.url });
      const [first, second] = other.asked;
      assert.equal(first!.line, second!.line);
    });

    test('is not taken for whole when it stops without an end', async () => {
      service.replies.push(reply(begun(name)));
      const error = await failure(think(name));
      assert.equal(error.code, 'network');
      assert.equal(service.asked.length, 1);
    });

    test('that cannot be read is no crash', async () => {
      for (const nonsense of ['data: {"half\n\n', 'data: null\n\n', 'data: 7\n\n', '<html></html>\n\n', '']) {
        service.replies.push(reply(nonsense), reply(nonsense), reply(nonsense));
        assert.equal((await failure(think(name))).code, 'network', nonsense);
      }
    });
  });
}

// ───────────────────────────── what goes wrong ─────────────────────────────

type Mishap = [what: string, reply: Reply, code: ServiceErrorCode, words: RegExp];

const MISHAPS: Record<Service, Mishap[]> = {
  openai: [
    ['a wrong key', complaint(401, { error: { message: `Incorrect API key provided: ${KEY.slice(0, 8)}***${KEY.slice(-4)}.`, type: 'invalid_request_error', code: 'invalid_api_key' } }),
      'key', /^Check the key for OpenAI, or make a new one at https:\/\/platform\.openai\.com\/\S+$/],
    ['a country it does not serve', complaint(403, { error: { message: 'Country, region, or territory not supported', code: 'unsupported_country_region_territory' } }), 'key', /: Country, region/],
    ['no credit', complaint(429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } }), 'quota', /no credit left.*: You exceeded/],
    ['a spending limit', complaint(429, { error: { message: 'Limit.', code: 'project_spend_limit_exceeded' } }), 'quota', /Limit/],
    ['too many requests', complaint(429, { error: { message: 'Rate limit reached.', type: 'requests', code: 'rate_limit_exceeded' } }), 'busy', /Rate limit reached/],
    ['an unknown model', complaint(404, { error: { message: 'The model `gpt-0` does not exist or you do not have access to it.', code: 'model_not_found' } }), 'model', /has no model "gpt-6-luna": The model `gpt-0`/],
    ['a wrong field', complaint(400, { error: { message: "Unsupported value: 'none'.", type: 'invalid_request_error', param: 'reasoning.effort' } }), 'request', /Unsupported value/],
    ['a picture it does not want', complaint(400, { error: { message: 'Not this one.', code: 'image_content_policy_violation' } }), 'refused', /declined to answer: Not this one/],
    ['a failing server', complaint(500, { error: { message: 'The server had an error.', type: 'server_error' } }), 'busy', /had an error/],
    ['a failure in the stream', reply(STREAMS.openai.start + named('response.failed', { response: { error: { code: 'server_error', message: 'Oh.' } } })), 'busy', /Oh/],
    ['an error in the stream', reply(named('error', { code: 'rate_limit_exceeded', message: 'Slow down.', param: null })), 'busy', /Slow down/],
    ['a failure without a word', reply(named('response.failed', { response: { error: null } })), 'busy', /broke down$/],
    ['an error in the stream that stays', reply(named('error', { error: { code: 'invalid_prompt', message: 'Not like this.' } })), 'request', /Not like this/],
    ['a refusal', reply(STREAMS.openai.start + named('response.refusal.done', { refusal: "I can't help with that." }) + STREAMS.openai.end), 'refused', /declined to answer: I can't help/],
    ['a filtered answer', reply(named('response.incomplete', { response: { incomplete_details: { reason: 'content_filter' } } })), 'refused', /declined to answer$/],
  ],
  anthropic: [
    ['a wrong key', complaint(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid API key' } }), 'key', /make a new one at https:\/\/platform\.claude\.com/],
    ['a key without permission', complaint(403, { type: 'error', error: { type: 'permission_error', message: 'Not with this key.' } }), 'key', /: Not with this key/],
    ['no credit', complaint(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the API.' } }), 'quota', /credit balance/],
    ['a billing problem', complaint(402, { type: 'error', error: { type: 'billing_error', message: 'Look at your payment details.' } }), 'quota', /payment details/],
    ['too many requests', complaint(429, { type: 'error', error: { type: 'rate_limit_error', message: 'This would exceed your rate limit.' } }), 'busy', /exceed your rate limit/],
    ['a spending limit', complaint(429, { type: 'error', error: { type: 'rate_limit_error', message: 'Limit.', details: { error_code: 'enforced_spend_limit_reached' } } }), 'quota', /Limit/],
    ['an unknown model', complaint(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-0' } }), 'model', /has no model/],
    ['a picture that is too large', complaint(400, { type: 'error', error: { type: 'invalid_request_error', message: 'image is 3840x2160' } }), 'request', /3840x2160/],
    ['an overloaded server', complaint(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), 'busy', /Overloaded/],
    ['overload in the stream', reply(STREAMS.anthropic.start + named('error', { error: { type: 'overloaded_error', message: 'Overloaded' } })), 'busy', /Overloaded/],
    ['a refusal', reply(STREAMS.anthropic.start + named('message_delta', { delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', explanation: 'Not that.' } } }) + named('message_stop')),
      'refused', /declined to answer: Not that/],
  ],
  gemini: [
    ['a wrong key', complaint(400, { error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }), 'key', /make a new one at https:\/\/aistudio\.google\.com/],
    ['a blocked key', complaint(403, { error: { code: 403, message: 'Your API key was reported as leaked.', status: 'PERMISSION_DENIED' } }), 'key', /reported as leaked/],
    ['no billing', complaint(400, { error: { code: 400, message: 'Please enable billing.', status: 'FAILED_PRECONDITION' } }), 'quota', /enable billing/],
    ['a used up day', complaint(429, { error: { code: 429, message: 'Quota.', status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }] } }), 'quota', /Quota/],
    ['a used up minute', complaint(429, { error: { code: 429, message: 'Quota.', status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }] }] } }), 'busy', /Quota/],
    ['an unknown model', complaint(404, [{ error: { code: 404, message: 'models/gemini-0 is not found for API version v1beta.', status: 'NOT_FOUND' } }]), 'model', /gemini-0 is not found/],
    ['a wrong field', complaint(400, { error: { code: 400, message: 'Invalid value.', status: 'INVALID_ARGUMENT' } }), 'request', /Invalid value/],
    ['an overloaded model', complaint(503, { error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } }), 'busy', /overloaded/],
    ['overload in the stream', reply(plain({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } })), 'busy', /overloaded/],
    ['a blocked question', reply(plain({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } })), 'refused', /PROHIBITED_CONTENT/],
    ['a blocked answer', reply(plain({ candidates: [{ finishReason: 'SAFETY' }] })), 'refused', /SAFETY/],
    ['a blocked answer with a reason', reply(plain({ candidates: [{ finishReason: 'RECITATION', finishMessage: 'Too close to a text.' }] })), 'refused', /Too close to a text/],
  ],
  custom: [
    ['a model that is not there', complaint(404, { error: { message: "model 'qwen3-vl:4b-instruct' not found", type: 'not_found_error' } }), 'model', /^127\.0\.0\.1:\d+ has no model "qwen3-vl:4b-instruct"/],
    ['an address without /v1', { status: 404, headers: { 'content-type': 'text/plain' }, parts: ['404 page not found'] }, 'request', /^There is nothing at this address\. Many addresses end with \/v1\.$/],
    ['a complaint that looks like success', complaint(200, { error: 'Unexpected endpoint or method. (POST /chat/completions)' }), 'request', /Unexpected endpoint/],
    ['a missing login', complaint(401, { error: { message: 'unauthorized', type: 'api_error' } }), 'key', /^Check the key for 127\.0\.0\.1:\d+$/],
    ['a wrong key as xAI puts it', complaint(400, { code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xa***zz. You can obtain an API key from https://console.x.ai.' }), 'key', /^Check the key for 127\.0\.0\.1:\d+$/],
    ['no credit', complaint(402, { error: { code: 402, message: 'This request requires more credits.' } }), 'quota', /more credits/],
    ['a flagged question', complaint(403, { error: { code: 403, message: 'Flagged.', metadata: { flagged_input: '...', reasons: ['violence'] } } }), 'refused', /Flagged/],
    ['a page for browsers', { status: 502, headers: { 'content-type': 'text/html' }, parts: ['<html><h1>Bad gateway</h1></html>'] }, 'busy', /status 502$/],
    ['a server without room', complaint(498, { error: { message: 'Flex tier capacity exceeded.' } }), 'busy', /capacity/],
    ['a wrong field in the words of FastAPI', complaint(422, { detail: [{ loc: ['body', 'messages'], msg: 'Field required' }] }), 'request', /Field required/],
    ['too many requests in the stream', reply(plain({ error: { code: 429, message: 'Rate limit exceeded' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] })), 'busy', /Rate limit/],
    ['a crash in the stream', reply(plain({ error: 'The model has crashed.' })), 'busy', /broke down: The model has crashed/],
    ['a refusal', reply(plain({ choices: [{ delta: { refusal: 'I' }, finish_reason: null }] })), 'refused', /declined to answer$/],
    ['a filtered answer', reply(plain({ choices: [{ delta: {}, finish_reason: 'content_filter' }] })), 'refused', /declined to answer$/],
  ],
};

for (const name of NAMES) {
  describe(`what goes wrong with ${serviceOf(name).name}`, () => {
    for (const [what, answer, code, words] of MISHAPS[name]) {
      // What is wrong with a request can perhaps be left out. How that is tried is told in compat.test.ts.
      const tries = { busy: 3, request: null }[code as string];
      test(`${what}: ${code}${tries === null ? '' : `, after ${tries === 3 ? 'three tries' : 'one try'}`}`, async () => {
        service.rule = () => answer;
        const error = await failure(think(name));
        assert.equal(error.code, code, error.message);
        assert.match(error.message, words);
        if (tries !== null) assert.equal(service.asked.length, tries ?? 1);
      });
    }
  });
}

describe('an error', () => {
  test('never repeats the key, not even a part of it', async () => {
    for (const status of [400, 401, 403, 404, 429, 500]) {
      const answer = complaint(status, { error: { message: `Bad header: "Bearer ${KEY}"` } });
      service.replies.push(answer, answer, answer);
      assert.doesNotMatch((await failure(think('openai'))).message, /only-tests/, String(status));
    }
    service.replies.push(MISHAPS.openai[0]![1]);
    assert.ok(!(await failure(think('openai'))).message.includes(KEY.slice(0, 5)));
  });

  test('is short, whatever the service writes', async () => {
    service.replies.push(complaint(400, { error: { message: 'too\nmany   words '.repeat(1000) } }));
    const { message } = await failure(think('openai'));
    assert.ok(message.length < 400);
    assert.match(message, /: too many words too many words/);
  });

  test('says that nobody is there', async (context) => {
    const gone = await another(context);
    const baseUrl = gone.url;
    gone.stop();
    const error = await failure(think('custom', { baseUrl }));
    assert.equal(error.code, 'network');
    assert.match(error.message, /^Nothing answers at 127\.0\.0\.1:\d+\. Is the program running\? \(ECONNREFUSED\)$/);
  });

  test('comes without a request when the setup cannot work', async () => {
    const setups: [Partial<BrainSetup>, ServiceErrorCode, RegExp][] = [
      [{ key: ' ' }, 'key', /^OpenAI needs a key\. You get one at https:/],
      [{ key: `${KEY}가` }, 'key', /Copy it again/],
      [{ key: `${KEY} ${KEY}` }, 'key', /Copy it again/],
      [{ baseUrl: 'ftp://models.example.com' }, 'request', /^This needs the address of a server/],
      [{ baseUrl: 'my server' }, 'request', /^This needs the address of a server/],
    ];
    for (const [setup, code, words] of setups) {
      const error = await failure(think('openai', setup));
      assert.equal(error.code, code);
      assert.match(error.message, words);
    }
    assert.equal(service.asked.length, 0);
  });

  test('is no reason to follow the service to another address', async (context) => {
    const elsewhere = await another(context);
    service.replies.push({ status: 307, headers: { location: `${elsewhere.url}/responses` }, parts: [] });
    assert.equal((await failure(think('openai'))).code, 'request');
    assert.equal(elsewhere.asked.length, 0);
  });
});

// ───────────────────────────── trying again ─────────────────────────────

const BUSY = complaint(503, { error: { message: 'Overloaded' } });

describe('trying again', () => {
  test('helps after two passing troubles, with a longer wait each time', async () => {
    service.replies.push(BUSY, reply(STREAMS.openai.start, CUT), reply(whole('openai')));
    const words = makeBrain({ service: 'openai', key: KEY, model: '', baseUrl: service.url }).think(TURN, new AbortController().signal);
    assert.deepEqual(await listen(words), { text: PIECES.join(''), usage: USED });
    const [first, second, third] = service.asked.map(({ at }) => at) as [number, number, number];
    assert.ok(second - first >= 490, `first wait: ${second - first}`);
    assert.ok(third - second >= 1490 && third - second > second - first, `second wait: ${third - second}`);
  });

  test('is over once a word was given out, because it may have been carried out', async () => {
    for (const name of NAMES) {
      service.asked = [];
      service.replies = [reply(begun(name, FIRST_LINE), CUT), reply(whole(name))];
      const words = brain(name).think(TURN, new AbortController().signal);
      assert.equal((await words.next()).value, FIRST_LINE.join(''));
      assert.equal((await failure(words.next())).code, 'network');
      assert.equal(service.asked.length, 1, name);
    }
  });

  test('is still possible while the first line is on its way, because nothing was done yet', async () => {
    for (const name of NAMES) {
      service.asked = [];
      service.replies = [reply(begun(name, PIECES.slice(0, 1)), CUT), reply(whole(name))];
      assert.equal((await think(name)).text, PIECES.join(''));
      assert.equal(service.asked.length, 2, name);
    }
  });

  test('waits as long as the service asks', async () => {
    service.replies.push(complaint(429, {}, { 'retry-after': '0.4' }), reply(whole('openai')));
    await think('openai');
    assert.ok(service.asked[1]!.at - service.asked[0]!.at >= 390);
  });

  test('is left to the caller when the service asks for more than five seconds', async () => {
    const answers: [Reply, number][] = [
      [complaint(429, {}, { 'retry-after': '6' }), 6],
      [complaint(503, {}, { 'retry-after': new Date(Date.now() + 90_000).toUTCString() }), 90],
      [complaint(429, { error: { code: 429, details: [{ retryDelay: '34.5s' }] } }), 34.5],
    ];
    for (const [answer, seconds] of answers) {
      service.asked = [];
      service.replies = [answer];
      const error = await failure(think('gemini'));
      assert.equal(error.code, 'busy');
      assert.ok(Math.abs(error.retryAfter! - seconds) < 2, `${error.retryAfter} instead of ${seconds}`);
      assert.equal(service.asked.length, 1);
    }
  });
});

// ───────────────────────────── stopping ─────────────────────────────

describe('stopping', () => {
  const REASON = new Error('the person took over');
  let hand: AbortController;
  beforeEach(() => { hand = new AbortController(); });

  const asked = async (): Promise<void> => { while (service.asked.length === 0) await sleep(5); };
  const stopped = (work: Promise<unknown>) => assert.rejects(work, (error) => error === REASON);

  test('in the middle of an answer closes the line at once', async () => {
    for (const name of NAMES) {
      hand = new AbortController();
      service.asked = [];
      service.replies = [reply(begun(name, FIRST_LINE), HOLD)];
      const words = brain(name).think(TURN, hand.signal);
      await words.next();
      const next = words.next();
      hand.abort(REASON);
      await stopped(next);
      assert.equal(await service.asked[0]!.hungUp, true);
      assert.equal(service.asked.length, 1);
      assert.deepEqual(await words.next(), { value: undefined, done: true });
    }
  });

  test('before the first word closes the line too', async () => {
    service.replies.push(reply(HOLD));
    const answer = think('openai', {}, {}, hand.signal);
    await asked();
    hand.abort(REASON);
    await stopped(answer);
    assert.equal(await service.asked[0]!.hungUp, true);
  });

  test('ends the wait before another try', async () => {
    service.replies.push(BUSY, reply(whole('openai')));
    const answer = think('openai', {}, { pauses: [60_000] }, hand.signal);
    await asked();
    await sleep(50);
    hand.abort(REASON);
    await stopped(answer);
    assert.equal(service.asked.length, 1);
  });

  test('holds back what has already arrived', async () => {
    service.replies.push(reply(whole('openai')));
    const words = brain('openai').think(TURN, hand.signal);
    await words.next();
    hand.abort(REASON);
    await stopped(words.next());
  });

  test('before the start means that nothing is asked', async () => {
    hand.abort(REASON);
    await stopped(think('openai', {}, {}, hand.signal));
    assert.equal(service.asked.length, 0);
  });

  test('by no longer listening closes the line', async () => {
    service.replies.push(reply(begun('openai'), HOLD));
    for await (const piece of brain('openai').think(TURN, hand.signal)) {
      assert.equal(piece, FIRST_LINE.join(''));
      break;
    }
    assert.equal(await service.asked[0]!.hungUp, true);
  });
});

describe('silence', () => {
  test('may last longer at home, where a model has to be loaded first', () => {
    const patience = (id: string): Timing => timingFor(endpoint(serviceOf(id), { key: 'k' }), {});
    assert.deepEqual([patience('openai').first, patience('openai').silence], [30_000, 30_000]);
    assert.deepEqual([patience('ollama').first, patience('ollama').silence], [300_000, 300_000]);
  });

  test('before the first word is a network error, and closes the line', async () => {
    service.replies.push(reply(HOLD));
    const error = await failure(think('openai', {}, { first: 100, pauses: [] }));
    assert.equal(error.code, 'network');
    assert.match(error.message, /^Nothing came from OpenAI for/);
    assert.equal(await service.asked[0]!.hungUp, true);
  });

  test('in the middle of an answer is a network error, and closes the line', async () => {
    service.replies.push(reply(begun('openai', FIRST_LINE), HOLD), reply(whole('openai')));
    const words = brain('openai', {}, { silence: 100 }).think(TURN, new AbortController().signal);
    await words.next();
    const error = await failure(words.next());
    assert.equal(error.code, 'network');
    assert.match(error.message, /^Nothing came from OpenAI for/);
    assert.equal(await service.asked[0]!.hungUp, true);
    assert.equal(service.asked.length, 1);
  });

  test('may be a thought: the model gets one more try, with more time, and keeps it', async () => {
    const slow = (): Reply => reply(150, whole('openai'));
    service.replies.push(slow(), slow(), slow());
    const thinker = brain('openai', {}, { first: 60, silence: 60, thinking: 5000 });
    assert.equal((await listen(thinker.think(TURN, new AbortController().signal))).text, PIECES.join(''));
    assert.equal(service.asked.length, 2);
    await listen(thinker.think(TURN, new AbortController().signal));
    assert.equal(service.asked.length, 3, 'the next question is not asked twice');
  });

  test('is expected of a model that always thinks', async () => {
    service.replies.push(reply(150, whole('custom')));
    const grok = makeBrain({ service: 'xai', key: KEY, model: 'grok-4.7', baseUrl: service.url }, { timing: { first: 60, silence: 60, thinking: 5000 } });
    assert.equal((await listen(grok.think(TURN, new AbortController().signal))).text, PIECES.join(''));
    assert.equal(service.asked.length, 1);
  });

  test('that does not end is not asked for again and again, and may have cost something', async () => {
    service.rule = () => reply(HOLD);
    const error = await failure(think('openai', {}, { first: 60, silence: 60, thinking: 90, long: 40 }));
    assert.equal(service.asked.length, 2);
    assert.deepEqual([error.code, error.passing, error.taken], ['network', false, true]);
  });

  test('of a model at work that a gateway has no patience for is no reason to go on asking either', async () => {
    service.rule = async () => { await sleep(60); return complaint(504, { error: { message: 'Gateway Time-out' } }); };
    const error = await failure(think('openai', {}, { long: 40 }));
    assert.equal(service.asked.length, 2);
    assert.deepEqual([error.code, error.passing, error.taken], ['busy', false, false]);
    service.asked = [];
    service.rule = () => complaint(503, { error: { message: 'Overloaded' } });
    assert.equal((await failure(think('openai', {}, { long: 5000 }))).passing, true, 'who only says no, and at once, may be asked later');
    assert.equal(service.asked.length, 3);
  });

  test('is broken by any sign of life', async () => {
    const alive = ': still here\n\n';
    service.replies.push(reply(begun('openai'), 400, alive, 400, alive, 400, STREAMS.openai.end));
    assert.equal((await think('openai', {}, { silence: 1000 })).text, PIECES.join(''));
  });

  test('is not what a slow caller hears', async () => {
    service.replies.push(reply(begun('openai', ['wait 1\n']), 50, STREAMS.openai.piece('wait 2'), 300, STREAMS.openai.end));
    const words = brain('openai', {}, { silence: 700 }).think(TURN, new AbortController().signal);
    await words.next();
    assert.equal((await words.next()).value, 'wait 2');
    await sleep(1000);
    assert.deepEqual(await words.next(), { value: USED, done: true });
  });
});

// ───────────────────────────── thoughts, and what is known about a model ─────────────────────────────

describe('thoughts in front of an answer', () => {
  const answer = async (...pieces: string[]) => {
    service.replies.push(reply(whole('custom', pieces)));
    return (await think('custom')).text;
  };

  test('are never given out, wherever they are cut', async () => {
    const text = '\n<think>\nIs it #9?\nclick #9\n</think>\n\nclick #4 "File"\nlook';
    for (let cut = 1; cut < text.length; cut++) {
      assert.equal(await answer(text.slice(0, cut), text.slice(cut)), '\n\nclick #4 "File"\nlook', `cut at ${cut}`);
    }
  });

  test('are never given out when the answer ends before they do', async () => {
    assert.equal(await answer('<think>', 'click #9\n'), '');
  });

  test('are not everything that begins like them', async () => {
    assert.equal(await answer('<', 'b>\n', 'look'), '<b>\nlook');
    assert.equal(await answer('type "', '<think>', '"\nlook'), 'type "<think>"\nlook');
  });
});

describe('a brain', () => {
  const of = (service: string, model: string, more: Partial<BrainSetup> = {}) => makeBrain({ service, key: '', model, ...more });

  test('knows the price of every suggested model', () => {
    for (const { id: service, models } of SERVICES) {
      for (const { id, price } of models) {
        const brain = of(service, id);
        assert.equal(brain.label, id);
        if (price) assert.deepEqual(brain.price, price, id);
      }
    }
  });

  test('does not make up a price for another model, unless it runs right here', () => {
    assert.equal(of('openai', 'gpt-9').price, null);
    assert.deepEqual(of('llamacpp', 'some-model').price, { input: 0, output: 0 });
  });

  test('believes what it is told about a model', () => {
    const { measure, sees, price } = of('custom', 'my-own', { measure: 'pixels', sees: false, price: { input: 1, output: 2 } });
    assert.deepEqual({ measure, sees, price }, { measure: 'pixels', sees: false, price: { input: 1, output: 2 } });
  });
});
