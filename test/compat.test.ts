/**
 * "Works with nearly every model" in small: servers that each dislike
 * something else, and models that see, count and speak in their own way.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { makeBrain } from '../src/brains/brain.ts';
import { NoPictures } from '../src/brains/http.ts';
import { listModels } from '../src/brains/models.ts';
import type { Quirks } from '../src/brains/quirks.ts';
import { SERVICES, type BrainSetup } from '../src/brains/services.ts';
import { tryOut } from '../src/brains/tryout.ts';
import { isNear, staysHere, withProtocol } from '../src/core/addresses.ts';
import { ServiceError, type Turn, type Usage } from '../src/core/types.ts';
import { complaint, FakeService, type Asked, type Reply } from './support/service.ts';

const service = new FakeService();
before(() => service.start());
after(() => service.stop());
beforeEach(() => {
  service.asked = [];
  service.replies = [];
  service.rule = null;
});

const TURN: Turn = { system: 'RULES', text: 'REQUEST', picture: { mime: 'image/png', data: Uint8Array.of(1, 2, 3), width: 1280, height: 720 } };
const setup = (more: Partial<BrainSetup> = {}): BrainSetup => ({ service: 'custom', key: 'k', model: 'some-model', baseUrl: `${service.url}/v1`, ...more });

/** What a question looked like. */
type Body = Record<string, unknown> & { messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[]; images?: string[] }[] };
const bodyOf = ({ body }: Asked): Body => JSON.parse(body.toString());
const bodies = (): Body[] => service.asked.map(bodyOf);

const chunk = (delta: object, more: object = {}): string => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null, ...more }] })}\n\n`;
const say = (text: string, end = 'stop'): Reply => ({ parts: [chunk({ content: text }), chunk({}, { finish_reason: end }), 'data: [DONE]\n\n'] });

async function answer(more: Partial<BrainSetup> = {}, turn = TURN): Promise<{ text: string; usage: Usage; quirks: Quirks | null; isGuess: boolean }> {
  let quirks: Quirks | null = null;
  let isGuess = false;
  const learned = (lessons: Quirks, guessed: boolean): void => { quirks = lessons; isGuess = guessed; };
  const words = makeBrain(setup(more), { timing: { pauses: [1, 1] }, learned }).think(turn, new AbortController().signal);
  for (let text = ''; ;) {
    const { done, value } = await words.next();
    if (done) return { text, usage: value, quirks, isGuess };
    text += value;
  }
}

const failure = async (work: Promise<unknown>): Promise<ServiceError> => {
  const error = await work.then(() => assert.fail('it went well'), (reason: unknown) => reason);
  assert.ok(error instanceof ServiceError, String(error));
  return error;
};

/** Says no to every field that is not on its list, in the words of a well-known server. */
const strict = (...known: string[]) => (asked: Asked): Reply => {
  const strange = Object.keys(bodyOf(asked)).find((name) => !['model', 'messages', 'stream', ...known].includes(name));
  return strange ? complaint(400, { detail: [{ type: 'extra_forbidden', loc: ['body', strange], msg: 'Extra inputs are not permitted' }] }) : say('look\n');
};

describe('a server that does not take everything', () => {
  test('is asked again without what it named, and only once in a lifetime', async () => {
    service.rule = strict('max_tokens');
    const { text, quirks } = await answer();
    assert.equal(text, 'look\n');
    assert.ok(service.asked.length > 1 && service.asked.length < 8, `${service.asked.length} questions`);
    assert.ok(quirks);
    service.asked = [];
    assert.equal((await answer({ quirks })).text, 'look\n');
    assert.equal(service.asked.length, 1);
  });

  test('keeps what it did not name', async () => {
    service.rule = (asked) => ('stream_options' in bodyOf(asked) ? complaint(422, { message: 'stream_options: unknown field' }) : say('look\n'));
    await answer({ service: 'openrouter', quirks: {} });
    service.asked = [];
    await answer({ service: 'deepinfra' });
    const [first, second] = bodies();
    assert.ok(first && second && 'stream_options' in first && !('stream_options' in second));
    assert.equal(second.reasoning_effort, 'none');
    assert.equal(second.max_tokens, 8192);
  });

  test('may call the limit by its other name', async () => {
    service.rule = (asked) => ('max_tokens' in bodyOf(asked)
      ? complaint(400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }) : say('look\n'));
    assert.deepEqual((await answer()).quirks, { limit: 'max_completion_tokens' });
    assert.equal(bodies()[1]!.max_completion_tokens, 8192);
  });

  test('may want a shorter answer', async () => {
    service.rule = (asked) => (Number(bodyOf(asked).max_tokens) > 4096
      ? complaint(400, { error: { message: 'max_tokens is too large: 8192. This model supports at most 4096 completion tokens, whereas you provided 8192.' } }) : say('look\n'));
    assert.deepEqual((await answer()).quirks, { longest: 4096 });
  });

  test('says how little thinking it accepts', async () => {
    service.rule = (asked) => (['low', 'high'].includes(String(bodyOf(asked).reasoning_effort)) ? say('look\n')
      : complaint(400, { error: { message: "`reasoning_effort` does not support 'none' with this model. Supported values are: 'low' and 'high'." } }));
    assert.deepEqual((await answer({ service: 'groq' })).quirks, { calm: { reasoning_effort: 'low' } });
    assert.equal(service.asked.length, 2);
  });

  test('or does not say it, and is asked in every way we know', async () => {
    service.rule = (asked) => ('reasoning_effort' in bodyOf(asked) ? complaint(400, { error: 'thinking cannot be configured' }) : say('look\n'));
    assert.deepEqual((await answer({ service: 'groq' })).quirks, { calm: {} });
  });

  test('has no room for the longest answer there could be, or none for the screen', async () => {
    const small = (asked: Asked): Reply => complaint(400, { error: { message: `This model's maximum context length is 8192 tokens. However, you requested ${1300 + Number(bodyOf(asked).max_tokens)} tokens (1300 in the messages, ${bodyOf(asked).max_tokens} in the completion).` } });
    service.rule = (asked) => (Number(bodyOf(asked).max_tokens) > 6000 ? small(asked) : say('look\n'));
    assert.equal((await answer()).quirks, null, 'the next screen may be a short one');
    assert.deepEqual(bodies().map((body) => body.max_tokens), [8192, 2048]);
    for (const said of [
      { error: { type: 'exceed_context_size_error', message: 'request (5120 tokens) exceeds the available context size (4096 tokens), try increasing it' } },
      { object: 'error', message: 'Input length (5120 tokens) exceeds the maximum allowed length (4096 tokens).', code: 400 },
      { error: { message: "This model's maximum context length is 4096 tokens. However, your prompt contains 5120 input tokens, please reduce it." } },
      { error: 'the prompt is longer than the context length currently available to the model; shorten the prompt' },
      { error: { message: 'Input does not fit in context length. The input has 5120 tokens, but the context length only supports 4096 tokens.' } },
      { error: 'the input length exceeds the context length' }, // Ollama, when it may not cut anything away
    ]) {
      service.asked = [];
      service.rule = () => complaint(400, said);
      assert.match((await failure(answer())).message, /does not fit into the model\. Load it again with a context of at least 16,384 tokens\.$/, JSON.stringify(said));
      assert.equal(service.asked.length, 1, 'without its other fields the screen would be just as long');
    }
  });

  test('never gets a question without what protects the person', async () => {
    const firm = { openrouter: { provider: { sort: 'latency', data_collection: 'deny' } }, ollama: { truncate: false, shift: false } };
    for (const [id, fields] of Object.entries(firm)) {
      for (const said of [
        { error: { message: 'Provider returned error', code: 400, metadata: { provider_name: 'Somebody' } } },
        { error: Object.keys(fields).map((name) => `unknown field "${name}"`).join() }, 'Bad Request',
      ]) {
        service.asked = [];
        service.rule = () => complaint(400, said);
        await failure(answer({ service: id }));
        assert.ok(service.asked.length > 1, 'it is asked in other ways too');
        for (const body of bodies()) assert.deepEqual(Object.fromEntries(Object.keys(fields).map((name) => [name, body[name]])), fields);
      }
      service.asked = [];
      await failure(answer({ service: id, quirks: { without: Object.keys(fields) } }));
      assert.partialDeepStrictEqual(bodies()[0], fields);
    }
  });

  test('that only says "bad request" gets the bare question', async () => {
    service.rule = (asked) => (Object.keys(bodyOf(asked)).length > 3 ? { status: 400, parts: ['Bad Request'] } : say('look\n'));
    const { text, isGuess } = await answer();
    assert.deepEqual([text, isGuess], ['look\n', true]);
    assert.equal(service.asked.length, 2);
    service.rule = strict('max_tokens');
    assert.equal((await answer()).isGuess, false, 'this one has said what it disliked');
  });

  test('has taught us something even when its answer comes only at the end', async () => {
    const known = strict('max_tokens');
    service.rule = (asked) => (known(asked).status === 400 ? known(asked) : say('Certainly!\nlook\n'));
    const { text, quirks } = await answer();
    assert.equal(text, 'Certainly!\nlook\n');
    assert.ok(quirks?.without?.includes('stream_options'));
  });

  test('that dislikes how a picture is described still gets the picture', async () => {
    service.rule = (asked) => (JSON.stringify(bodyOf(asked)).includes('"detail"')
      ? complaint(400, { error: { message: "Invalid value: 'image_url.detail' does not support 'high'" } }) : say('look\n'));
    assert.deepEqual((await answer({ service: 'groq' })).quirks, { without: ['detail'] });
  });

  test('and dislikes even that is quoted with its first complaint', async () => {
    let n = 0;
    service.rule = () => complaint(400, { error: { message: `trouble number ${++n}` } });
    assert.match((await failure(answer())).message, /trouble number 1\b/);
  });

  test('has no place for instructions', async () => {
    service.rule = (asked) => (bodyOf(asked).messages[0]!.role === 'system'
      ? complaint(500, { error: { message: 'Jinja Exception: System role not supported' } }) : say('look\n'));
    assert.deepEqual((await answer({}, { ...TURN, picture: null })).quirks, { noSystem: true });
    assert.deepEqual(bodies()[1]!.messages, [{ role: 'user', content: 'RULES\n\nREQUEST' }]);
  });

  test('cannot stream, and gets away with it', async () => {
    service.rule = () => ({
      headers: { 'content-type': 'application/json' },
      parts: [JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'look\n' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 2 } }, null, 2)],
    });
    const { text, usage } = await answer();
    assert.deepEqual([text, usage], ['look\n', { inputTokens: 9, outputTokens: 2 }]);
  });

  test('is not asked in another form when it is only busy, or wants money', async () => {
    service.rule = () => complaint(429, { error: { message: 'Rate limit reached: max_tokens 8192 exceeds 6000 tokens per minute', type: 'tokens' } });
    assert.equal((await failure(answer())).code, 'busy');
    assert.deepEqual(bodies().map((body) => body.max_tokens), [8192, 8192, 8192]);
    for (const [status, body] of [
      [429, { error: { code: '1113', message: 'Insufficient balance or no resource package. Please recharge.' } }],
      [403, { code: 403, reason: 'NOT_ENOUGH_BALANCE', message: 'not enough balance' }],
      [429, { error: { type: 'exceeded_current_quota_error', message: 'Your account is suspended' } }],
      [200, { base_resp: { status_code: 1008, status_msg: 'insufficient balance' } }],
      [412, { error: { message: 'Account is suspended' } }],
      [402, { error: { code: 402, message: 'Insufficient credits. Add more using https://openrouter.ai/settings/credits' } }],
    ] as const) {
      service.asked = [];
      service.rule = () => complaint(status, body);
      assert.equal((await failure(answer())).code, 'quota', JSON.stringify(body));
      assert.equal(service.asked.length, 1);
    }
  });

  test('may set money aside for the longest answer: then a shorter one can do, or a moment later the same', async () => {
    service.replies = [complaint(402, { error: { code: 402, message: 'This request requires more credits, or fewer max_tokens. You requested up to 4096 tokens, but can only afford 1234.' } }), say('look\n')];
    assert.equal((await answer({ service: 'openrouter' })).quirks, null);
    assert.deepEqual(bodies().map((body) => body.max_tokens), [4096, 1234]);

    service.asked = [];
    service.replies = [
      complaint(402, { error: { code: 402, message: 'Your running requests fill the budget', metadata: { reason: 'in_flight_budget_exhausted' } } }, { 'retry-after': '0' }), say('look\n'),
    ];
    assert.equal((await answer({ service: 'openrouter' })).text, 'look\n');
    assert.deepEqual(bodies()[1], bodies()[0]);
  });

  test('may say with a number of its own what went wrong', async () => {
    for (const [number, code, words] of [[2049, 'key', ''], [2056, 'quota', ''], [1026, 'refused', ''], [2022, 'model', 'model is not exist'], [1002, 'busy', '']] as const) {
      service.rule = () => complaint(200, { base_resp: { status_code: number, status_msg: words || 'see our page' } });
      assert.equal((await failure(answer({ service: 'minimax' }))).code, code, String(number));
    }
  });
});

describe('a model with habits of its own', () => {
  test('that takes no pictures is not asked twice', async () => {
    for (const [status, body] of [
      [404, { error: { message: 'No endpoints found that support image input', code: 404 } }],
      [400, { error: { message: "This model does not support image inputs" } }],
      [500, { error: { message: 'image input is not supported - hint: if this is unexpected, you may need to provide the mmproj' } }],
    ] as const) {
      service.asked = [];
      service.rule = () => complaint(status, body);
      assert.ok((await failure(answer())) instanceof NoPictures);
      assert.equal(service.asked.length, 1);
    }
  });

  test('gets plain words when there is no picture', async () => {
    service.rule = () => say('look\n');
    await answer({}, { ...TURN, picture: null });
    assert.equal(bodies()[0]!.messages[1]!.content, 'REQUEST');
  });

  test('that thinks aloud is not taken at its word', async () => {
    service.rule = () => ({ parts: [
      chunk({ reasoning_content: 'click #9\n' }), chunk({ reasoning: 'click #9\n' }),
      chunk({ content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'click #9\n' }] }, { type: 'text', text: '<thi' }] }),
      chunk({ content: 'nk>click #9\n</thi' }), chunk({ content: 'nk>\nlook\n' }), chunk({}, { finish_reason: 'stop' }),
    ] });
    assert.equal((await answer()).text.trim(), 'look');
  });

  test('that only marks the end of its thoughts fools nobody twice', async () => {
    service.rule = () => say('I could click #9\nclick #9\n</think>\nlook\n');
    const { quirks } = await answer();
    assert.deepEqual(quirks, { thinksUntil: '</think>' });
    assert.equal((await answer({ quirks: quirks! })).text.trim(), 'look');
  });

  test('that is cut off while it still thinks has not answered', async () => {
    const thought = 'The person wants to know what it says.\nclick #9 "Delete"\nNo, they only asked.\n';
    service.rule = () => say(thought, 'length');
    for (const quirks of [{}, { thinksUntil: '</think>' }]) {
      const { text, usage } = await answer({ quirks });
      assert.deepEqual([text, usage.cut], ['', true]);
    }
  });

  test('that is cut off says so', async () => {
    service.rule = () => say('move 1,1\nclick 512,3', 'length');
    assert.equal((await answer()).usage.cut, true);
    service.rule = () => say('move 1,1\n');
    assert.equal((await answer()).usage.cut, undefined);
  });

  test('that always thinks is asked for a little of it, not for none', async () => {
    service.rule = () => say('look\n');
    await answer({ service: 'fireworks', model: 'accounts/fireworks/models/glm-5p3-flash' });
    assert.equal(bodies()[0]!.reasoning_effort, 'low');
  });

  test('is told not to think in the words its own template knows', async () => {
    const off = { enable_thinking: false, thinking: false };
    service.rule = () => say('look\n');
    for (const [id, name, body] of [
      ['vllm', 'some-model', { chat_template_kwargs: off }],
      ['custom', 'some-model', { reasoning_effort: 'none', enable_thinking: false, chat_template_kwargs: off }],
      // Here the word 'none' would be an error, and 'off' would be one before the template sees it.
      ['custom', 'Qwen/Qwen4-35B-A3B', { enable_thinking: false, chat_template_kwargs: off }],
      ['custom', 'tencent/Hy4-flash', { enable_thinking: false, chat_template_kwargs: { ...off, reasoning_effort: 'no_think' } }],
      ['vllm', 'thinkingmachines/Inkling-2-Mini', { chat_template_kwargs: { ...off, reasoning_effort: 'none' } }],
      ['vllm', 'openai/gpt-oss-20b', { reasoning_effort: 'low' }],
      ['custom', 'zai-org/GLM-5.3-Flash', { reasoning_effort: 'low' }],
      ['custom', 'meta/muse-glimmer-1.0', { reasoning_effort: 'low', chat_template_kwargs: { reasoning_strength: 'low' } }],
    ] as const) {
      service.asked = [];
      await answer({ service: id, model: name });
      const { reasoning_effort, enable_thinking, chat_template_kwargs } = bodies()[0]!;
      assert.deepEqual(JSON.parse(JSON.stringify({ reasoning_effort, enable_thinking, chat_template_kwargs })), body, `${name} at ${id}`);
    }
  });
});

describe('what an answer cost', () => {
  test('is taken from the service when it says so, and guessed when it says nothing', async () => {
    service.rule = () => ({ parts: [chunk({ content: 'look\n' }), chunk({}, { finish_reason: 'stop' }),
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1900, completion_tokens: 9, cost: 0.00004 } })}\n\n`] });
    assert.deepEqual((await answer({ service: 'openrouter' })).usage, { inputTokens: 1900, outputTokens: 9, dollars: 0.00004 });
    // Perplexity adds it up from its parts, and some write it as a text.
    for (const cost of [{ input_tokens_cost: 0.2, output_tokens_cost: 0.3, total_cost: 0.5 }, '0.5']) {
      service.rule = () => ({ parts: [chunk({ content: 'look\n' }, { finish_reason: 'stop' }), `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, cost } })}\n\n`] });
      assert.equal((await answer()).usage.dollars, 0.5);
    }
    // The example in xAI's own reference. There the thoughts are only in the total, and a dollar has ten billion ticks.
    const grok = { prompt_tokens: 32, completion_tokens: 9, total_tokens: 135, completion_tokens_details: { reasoning_tokens: 94 } };
    for (const [more, dollars] of [[{}, {}], [{ cost_in_usd_ticks: 6_820_000 }, { dollars: 0.000682 }]]) {
      service.rule = () => ({ parts: [chunk({ content: 'look\n' }, { finish_reason: 'stop' }), `data: ${JSON.stringify({ choices: [], usage: { ...grok, ...more } })}\n\n`] });
      assert.deepEqual((await answer({ service: 'xai' })).usage, { inputTokens: 32, outputTokens: 103, ...dollars });
    }
    service.rule = () => say('look\n');
    const { usage } = await answer();
    assert.ok(usage.inputTokens > 1000 && usage.outputTokens > 0, JSON.stringify(usage));
  });

  test('with a key of one\'s own at OpenRouter is more than its fee', async () => {
    const paid = async (more: object): Promise<number | undefined> => {
      const usage = { prompt_tokens: 1, completion_tokens: 1, cost: 0.01, cost_details: { upstream_inference_cost: 0.2 }, ...more };
      service.rule = () => ({ parts: [chunk({ content: 'look\n' }, { finish_reason: 'stop' }), `data: ${JSON.stringify({ choices: [], usage })}\n\n`] });
      return (await answer({ service: 'openrouter' })).usage.dollars;
    };
    assert.deepEqual([await paid({ is_byok: true }), await paid({ is_byok: true, cost: 0 }), await paid({ is_byok: false })], [0.21000000000000002, 0.2, 0.01]);
  });
});

test('whoever says everything once more at the end is only heard once', async () => {
  const whole = { message: { role: 'assistant', content: 'say "On it."\nlook\n' }, finish_reason: 'stop' };
  service.replies = [{ parts: [chunk({ content: 'say "On' }), chunk({ content: ' it."\nlook\n' }), `data: ${JSON.stringify({ choices: [whole] })}\n\n`] }];
  assert.equal((await answer({ service: 'minimax' })).text, 'say "On it."\nlook\n');
  service.replies = [{ parts: [`data: ${JSON.stringify({ choices: [whole] })}\n\n`] }];
  assert.equal((await answer({ service: 'minimax' })).text, 'say "On it."\nlook\n', 'also when it says it only there');
});

test('MiniMax says "200 OK" and means it only with the number 0', async () => {
  const verdict = (code: number, words: string): string => `data: ${JSON.stringify({ choices: null, base_resp: { status_code: code, status_msg: words } })}\n\n`;
  service.replies = [{ parts: [chunk({ content: 'look\n' }), chunk({}, { finish_reason: 'stop' }), verdict(0, 'success')] }];
  assert.equal((await answer({ service: 'minimax' })).text, 'look\n');
  service.replies = [{ parts: [verdict(1008, 'insufficient balance')] }];
  const error = await failure(answer({ service: 'minimax' }));
  assert.deepEqual([error.code, service.asked.length], ['quota', 2]);
  assert.match(error.message, /insufficient balance/);
});

test('a model that a service does not have is not taken for a wrong address', async () => {
  const plain = (words: string): Reply => ({ status: 404, headers: { 'content-type': 'text/plain' }, parts: [words] });
  for (const [id, reply, code, words] of [
    ['azure', complaint(404, { error: { code: 'DeploymentNotFound', message: 'The API deployment for this resource does not exist.' } }), 'model', /has no model "some-model": The API deployment/],
    ['nvidia', plain('404 page not found'), 'model', /NVIDIA.* has no model "some-model"/],
    ['nvidia', complaint(404, { status: 404, title: 'Not Found', detail: "Function '9b96341b': Not found for account 'abc'" }), 'model', /has no model "some-model"/],
    ['custom', plain('404 page not found'), 'request', /^There is nothing at this address/],
    ['azure', plain('Resource not found'), 'request', /^There is nothing at this address/],
  ] as const) {
    service.replies = [reply];
    const error = await failure(answer({ service: id }));
    assert.equal(error.code, code, `${id}: ${error.message}`);
    assert.match(error.message, words);
  }
});

test('trouble that comes after "200 OK" is trouble', async () => {
  service.replies = [{ parts: [': OPENROUTER PROCESSING\n\n', `data: ${JSON.stringify({ error: { code: 502, message: 'Provider returned error' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] })}\n\n`] }];
  service.rule = () => say('look\n');
  assert.equal((await answer()).text, 'look\n');
  assert.equal(service.asked.length, 2);
});

test('and when it does not say what was wrong, the question was not', async () => {
  const lines = (...said: object[]): string[] => said.map((line) => `${JSON.stringify(line)}\n`);
  for (const [id, trouble, words] of [
    ['groq', { parts: [`data: ${JSON.stringify({ x_groq: { error: 'over capacity' } })}\n\n`] }, say('look\n')],
    ['lmstudio', { parts: [`event: error\ndata: ${JSON.stringify({ error: { message: 'The model has crashed without additional information.' } })}\n\n`] }, say('look\n')],
    ['ollama', { parts: lines({ error: 'model runner has unexpectedly stopped' }) }, { parts: lines({ message: { content: 'look\n' }, done: true, done_reason: 'stop' }) }],
    ['nvidia', { status: 202, headers: { 'content-type': 'application/json' }, parts: ['{}'] }, say('look\n')],
  ] as const) {
    service.asked = [];
    service.replies = [trouble, words];
    const { text, quirks } = await answer({ service: id });
    assert.deepEqual([text, quirks], ['look\n', null], id);
    assert.deepEqual(bodies()[1], bodies()[0], `${id} gets the same question again`);
  }
});

test('Ollama is asked in its own way, with room for the whole screen', async () => {
  const line = (more: object): string => `${JSON.stringify({ model: 'm', ...more })}\n`;
  service.rule = () => ({ headers: { 'content-type': 'application/x-ndjson' }, parts: [
    line({ message: { role: 'assistant', content: 'lo' }, done: false }), line({ message: { content: 'ok\n' }, done: false }),
    line({ message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 700, eval_count: 3 }),
  ] });
  const { text, usage } = await answer({ service: 'ollama', baseUrl: service.url, key: '' });
  assert.deepEqual([text, usage], ['look\n', { inputTokens: 700, outputTokens: 3 }]);
  const [asked] = service.asked;
  assert.equal(asked!.path, '/api/chat');
  assert.equal(asked!.headers.authorization, undefined);
  const { messages, options, think } = bodyOf(asked!) as Body & { options: { num_ctx: number }; think: unknown };
  assert.ok(options.num_ctx >= 16_000);
  assert.equal(think, false);
  assert.deepEqual(messages[1], { role: 'user', content: 'REQUEST', images: ['AQID'] });

  service.rule = () => ({ headers: { 'content-type': 'application/x-ndjson' }, parts: [line({ error: 'model runner has unexpectedly stopped' })] });
  assert.match((await failure(answer({ service: 'ollama', baseUrl: service.url }))).message, /unexpectedly stopped/);
});

describe('a model on this computer', () => {
  const warm = (id: string, baseUrl: string, model = 'm'): Promise<void> => makeBrain({ service: id, key: '', model, baseUrl }).warm!(new AbortController().signal);

  test('is loaded by Ollama with the room it needs later, or it would be loaded twice', async () => {
    service.rule = () => complaint(200, { model: 'm', message: { role: 'assistant', content: '' }, done: true, done_reason: 'load' });
    await warm('ollama', service.url);
    await answer({ service: 'ollama', baseUrl: service.url }).catch(() => {});
    const [loading, asking] = bodies() as (Body & { options: { num_ctx: number } })[];
    assert.deepEqual(loading!.messages, []);
    assert.equal(loading!.options.num_ctx, asking!.options.num_ctx);
  });

  test('is loaded by LM Studio with enough room, unless somebody has loaded it already', async () => {
    const models = [
      { key: 'empty', max_context_length: 262144, loaded_instances: [] }, { key: 'small', max_context_length: 8192, loaded_instances: [] },
      { key: 'loaded', max_context_length: 262144, loaded_instances: [{ id: 'loaded', config: { context_length: 4096 } }] },
    ];
    service.rule = () => complaint(200, { models });
    for (const [model, room] of [['empty', 16384], ['small', 8192], ['loaded', null], ['unknown', null]] as const) {
      service.asked = [];
      await warm('lmstudio', `${service.url}/v1`, model);
      assert.deepEqual(service.asked.map(({ path }) => path), ['/api/v1/models', ...(room ? ['/api/v1/models/load'] : [])], model);
      if (room) assert.deepEqual(bodyOf(service.asked[1]!), { model, context_length: room });
    }
  });

  test('is loaded once, however often somebody begins to speak, and the question waits for it', async () => {
    const loaded = Promise.withResolvers<void>();
    service.rule = async ({ path }) => {
      if (path === '/api/v1/models') return complaint(200, { models: [{ key: 'some-model', loaded_instances: [] }] });
      if (path === '/api/v1/models/load') { await loaded.promise; return complaint(200, {}); }
      return say('look\n');
    };
    const here = { service: 'lmstudio', baseUrl: `${service.url}/v1` };
    const loads = [warm(here.service, here.baseUrl, 'some-model'), warm(here.service, here.baseUrl, 'some-model')];
    const words = answer(here);
    while (service.asked.length < 2) await new Promise((later) => { setTimeout(later, 5); });
    await new Promise((later) => { setTimeout(later, 50); });
    assert.deepEqual(service.asked.map(({ path }) => path), ['/api/v1/models', '/api/v1/models/load']);
    loaded.resolve();
    await Promise.all(loads);
    assert.equal((await words).text, 'look\n');
    assert.equal(service.asked.length, 3);
  });

  test('that breaks down over a question is not asked all evening', async () => {
    service.rule = () => ({ headers: { 'content-type': 'application/x-ndjson' }, parts: ['{"error":"the runner has stopped"}\n'] });
    const broken = await failure(answer({ service: 'ollama', baseUrl: service.url }));
    assert.deepEqual([broken.code, broken.passing], ['busy', false]);
    assert.match(broken.message, /broke down: the runner has stopped/);
    // One that has too much to do will answer later, and a service in the cloud gets repaired.
    service.rule = () => complaint(503, { error: 'server busy, please try again' });
    assert.equal((await failure(answer({ service: 'ollama', baseUrl: service.url }))).passing, true);
    service.rule = () => complaint(500, { error: { message: 'Oh.' } });
    assert.equal((await failure(answer({ service: 'openrouter' }))).passing, true);
  });

  test('is only told to be started with more room when somebody can do that', async () => {
    service.rule = () => complaint(400, { error: 'the request exceeds the available context size, try increasing it' });
    assert.match((await failure(answer())).message, /Load it again with a context of at least 16,384 tokens/);
    assert.match((await failure(answer({ service: 'ollama', baseUrl: service.url }))).message, /more text on this screen than the model can read/);
  });

  test('that cannot be loaded is no trouble yet', async () => {
    service.rule = () => complaint(500, { error: 'no' });
    await warm('ollama', 'http://127.0.0.1:9');
    await warm('lmstudio', `${service.url}/v1`);
  });

  test('costs nothing, unless the program here passes everything on', () => {
    const price = (more: Partial<BrainSetup>) => makeBrain(setup({ service: 'lmstudio', baseUrl: 'http://localhost:1234/v1', ...more })).price;
    assert.deepEqual(price({}), { input: 0, output: 0 });
    assert.equal(price({ away: true }), null);
    assert.equal(price({ model: 'gpt-oss:120b-cloud' }), null);
    assert.equal(price({ baseUrl: 'http://192.168.0.7:1234/v1' }), null);
    assert.equal(price({ service: 'custom', baseUrl: 'http://localhost:4000/v1' }), null, 'nobody knows what "another server" does');
  });
});

// ───────────────────────────── addresses ─────────────────────────────

describe('an address', () => {
  const urlFor = async (more: Partial<BrainSetup>): Promise<string> => {
    const real = globalThis.fetch;
    let url = '';
    globalThis.fetch = async (to) => { url = String(to); throw new Error('nobody there'); };
    try { await failure(answer(more)); } finally { globalThis.fetch = real; }
    return url;
  };

  test('may be typed as people type it', async () => {
    for (const [typed, asked] of [
      ['localhost:1234', 'http://localhost:1234/v1/chat/completions'],
      ['http://192.168.0.7:8000/', 'http://192.168.0.7:8000/v1/chat/completions'],
      ['my.server.example', 'https://my.server.example/v1/chat/completions'],
      ['https://my.server.example/api/v3/', 'https://my.server.example/api/v3/chat/completions'],
    ] as const) assert.equal(await urlFor({ baseUrl: typed }), asked);
    assert.equal(await urlFor({ service: 'azure', baseUrl: 'https://kim.openai.azure.com' }), 'https://kim.openai.azure.com/openai/v1/chat/completions');
  });

  test('is only left unencrypted near by', () => {
    for (const [typed, address] of [
      [' localhost:1234/ ', 'http://localhost:1234'], ['192.168.0.7', 'http://192.168.0.7'], ['my.server.example/api', 'https://my.server.example/api'],
      ['http://my.server.example', 'http://my.server.example'], ['', ''],
    ] as const) assert.equal(withProtocol(typed), address);
  });

  test('is near when it is in the same house', () => {
    for (const near of ['http://localhost:1', 'http://127.0.0.1', 'http://[::1]:8', 'http://10.0.0.2', 'http://172.20.1.1', 'http://gaming-pc:8080', 'http://pc.local', 'http://[fd00::7]']) assert.equal(isNear(near), true, near);
    for (const far of ['http://172.33.1.1', 'http://8.8.8.8', 'https://api.example.com', 'http://localhost.example.com', 'http://10.example.com', 'http://127.0.0.1.example.com', 'http://[2001:db8::1]', '']) assert.equal(isNear(far), false, far);
  });

  test('is on this computer only when nothing is passed on from there', () => {
    for (const [address, model, here] of [
      ['http://localhost:11434', 'qwen3-vl:4b-instruct', true], ['http://127.0.0.1:1234/v1', 'm', true], ['http://[::1]:8080', 'm', true],
      ['http://localhost:11434', 'gpt-oss:120b-cloud', false], ['http://localhost:11434', 'qwen4:cloud', false],
      ['http://192.168.0.7:8000', 'm', false], ['http://localhost.example.com', 'm', false], ['http://127.0.0.1.example.com', 'm', false], ['', 'm', false],
    ] as const) assert.equal(staysHere(address, model), here, `${address} ${model}`);
  });

  test('that is still missing is asked for', async () => {
    assert.match((await failure(answer({ service: 'azure', baseUrl: '' }))).message, /Azure OpenAI needs the address/);
    assert.match((await failure(answer({ service: 'cloudflare', baseUrl: '' }))).message, /needs the address/);
  });
});

// ───────────────────────────── trying a model out ─────────────────────────────

const COLORS: Record<string, string> = { '214,40,40': 'red', '29,78,216': 'blue', '21,128,61': 'green', '234,179,8': 'yellow' };

/** Finds the shapes in a picture by looking at it. */
function shapesIn(url: string): { color: string; form: string; x: number; y: number }[] {
  const file = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  const width = file.readUInt32BE(16);
  const packed: Buffer[] = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') packed.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const rows = inflateSync(Buffer.concat(packed));
  const stride = rows.length / file.readUInt32BE(20);
  const channels = (stride - 1) / width;
  const colorAt = (x: number, y: number): string | undefined => COLORS[[0, 1, 2].map((c) => rows[y * stride + 1 + x * channels + c]).join()];
  const found: { color: string; form: string; x: number; y: number }[] = [];
  for (let y = 0; y < rows.length / stride; y += 8) {
    for (let x = 0; x < width; x += 8) {
      const color = colorAt(x, y);
      if (!color || found.some((shape) => Math.abs(shape.x - x) < 100 && Math.abs(shape.y - y) < 100)) continue;
      let [left, right, top, bottom] = [x, x, y, y];
      const seen = (cx: number, cy: number): boolean => colorAt(cx, cy) === color;
      const middle = (): [number, number] => [(left + right) >> 1, (top + bottom) >> 1];
      for (let i = 0; i < 4; i++) {
        const [cx, cy] = middle();
        for (left = cx; seen(left - 1, cy);) left--;
        for (right = cx; seen(right + 1, cy);) right++;
        const [mx] = middle();
        for (top = cy; seen(mx, top - 1);) top--;
        for (bottom = cy; seen(mx, bottom + 1);) bottom++;
      }
      const [cx, cy] = middle();
      found.push({ color, form: seen(left + 3, top + 3) ? 'square' : 'circle', x: cx, y: cy });
    }
  }
  return found;
}

interface Mind {
  /** How it counts, or null when it does what it is told. */
  counts?: 'pixels' | 'thousand' | null;
  /** What it says when it gets a picture, instead of looking at it. */
  looks?: (() => string) | null;
  refusesPictures?: boolean;
  /** Takes what it wanted to do for done. */
  hasty?: boolean;
  /** Puts something around its answer. */
  manner?: (script: string) => string;
}

/** A model that sees what is really in the picture, and reads the list. */
const model = ({ counts = null, looks = null, refusesPictures = false, hasty = false, manner = (script) => script }: Mind) => (asked: Asked): Reply => {
  const { messages } = bodyOf(asked);
  const { content } = messages.at(-1)!;
  const text = typeof content === 'string' ? content : content.find((part) => part.type === 'text')!.text!;
  const url = typeof content === 'string' ? undefined : content.find((part) => part.type === 'image_url')?.image_url?.url;
  if (url) {
    if (refusesPictures) return complaint(400, { error: { message: 'this model does not support images' } });
    if (looks) return say(manner(looks()));
    const [, color, form] = /Click the (\w+) (\w+)\./.exec(text)!;
    const { x, y } = shapesIn(url).find((shape) => shape.color === color && shape.form === form)!;
    const measure = counts ?? (/picture: 1000 x 1000 units/.test(text) ? 'thousand' : 'pixels');
    const [px, py] = measure === 'pixels' ? [x, y] : [Math.round(x / 1.28), Math.round(y / 0.72)];
    return say(manner(`click ${px},${py} "${color} ${form}"\nlook\n`));
  }
  if (/Rename the file/.test(text)) return say(manner(hasty ? 'say "That was easy."\ndone "It has its new name."\n' : 'press f2\ntype "Summer trip\\n"\ndone "It has its new name."\n'));
  const number = (name: string): string => new RegExp(`#(\\d+) \\S+(?: box)? "${name}"`).exec(text.replace(/#\d+ text .*/g, ''))![1]!;
  return say(manner(/Save the draft/.test(text) ? `click #${number('Save draft')} "Save draft"\nlook\n` : `click #${number('City')} "City"\ntype "Lisbon"\nlook\n`));
};

describe('trying a model out', () => {
  const trial = (mind: Mind, more: Partial<BrainSetup> = {}) => {
    service.rule = model(mind);
    return tryOut(setup(more), new AbortController().signal);
  };

  test('that does as it is told', async () => {
    const { firstWordMs, ...result } = await trial({});
    assert.deepEqual(result, { sees: true, blind: null, measure: 'thousand', follows: true, hits: 2, tries: 2, hasty: false, quirks: {} });
    assert.ok(firstWordMs !== null);
  });

  for (const counts of ['pixels', 'thousand'] as const) {
    for (const measure of ['pixels', 'thousand'] as const) {
      test(`that counts in ${counts}, whatever it is told, when we believed in ${measure}`, async () => {
        const result = await trial({ counts }, { measure });
        assert.equal(result.measure, counts);
        assert.equal(result.sees, true);
        assert.equal(result.hits, result.tries);
      });
    }
  }

  test('that takes no pictures: it gets the list', async () => {
    const result = await trial({ refusesPictures: true });
    assert.deepEqual([result.sees, result.blind, result.hits, result.tries], [false, 'takes-none', 2, 2]);
  });

  test('that only reads can be used, in whatever words it refuses a picture', async () => {
    for (const [status, body] of [
      [400, { error: { message: 'messages[1].content must be a string' } }], // Groq
      [400, { error: { message: "Invalid type for 'messages[1].content': expected a string, but got an array instead." } }],
      [500, { error: 'this model is missing data required for image input' }], // Ollama
      [400, { error: { message: 'Bad Request' } }],
      [500, { error: { message: 'Oh.' } }],
    ] as const) {
      const reader = model({});
      service.rule = (asked) => (asked.body.includes('image_url') ? complaint(status, body) : reader(asked));
      const said = JSON.stringify(body);
      const result = await tryOut(setup({ sees: false }), new AbortController().signal);
      assert.deepEqual([result.sees, result.blind, result.follows, result.hits], [false, 'takes-none', true, 2], said);
      assert.deepEqual(result.quirks, {}, said);
    }
  });

  test('that nobody can use says why, with a picture or without', async () => {
    for (const [status, code] of [[401, 'key'], [402, 'quota'], [404, 'model']] as const) {
      service.rule = () => complaint(status, { error: { message: 'no such model, key or money' } });
      assert.equal((await failure(tryOut(setup({ sees: false }), new AbortController().signal))).code, code);
    }
  });

  test('does not keep what was only guessed during a passing trouble', async () => {
    const mind = model({});
    let isOver = false;
    service.rule = (asked) => {
      if (isOver) return mind(asked);
      isOver = true;
      return complaint(400, { error: { message: 'Bad Request' } });
    };
    const { quirks, hits } = await tryOut(setup(), new AbortController().signal);
    assert.deepEqual([quirks, hits], [{}, 2]);
  });

  test('that is said to only read: it gets one chance to show that it sees', async () => {
    for (const said of [{ sees: false }, { model: 'deepseek-v4-pro' }]) {
      service.asked = [];
      assert.equal((await trial({}, said)).sees, true);
      service.asked = [];
      const result = await trial({ looks: () => 'click 500,500 "it"\n' }, said);
      assert.deepEqual([result.sees, result.blind, result.hits], [false, 'takes-none', 2]);
      assert.equal(service.asked.filter(({ body }) => body.includes('image_url')).length, 1);
    }
  });

  test('that always points at the middle: it gets the list', async () => {
    for (const looks of [() => 'click 500,500 "it"\n', () => 'click 640,360 "it"\n', () => 'I am sorry, I cannot see any image.']) {
      const result = await trial({ looks });
      assert.deepEqual([result.sees, result.blind, result.hits], [false, 'misses', 2]);
    }
  });

  test('that misses once has not passed, also when it counts in another way than it was told', async () => {
    const places = ['click 805,750', 'click 500,500', 'click 1130,200'];
    let shown = 0;
    const { measure, hits, tries } = await trial({ looks: () => places[shown++]! });
    assert.deepEqual([shown, measure, hits, tries], [3, 'pixels', 1, 3]);
  });

  test('that takes what it has tried for done', async () => {
    assert.equal((await trial({ hasty: true })).hasty, true);
    assert.equal((await trial({ hasty: true, refusesPictures: true })).hasty, true);
  });

  test('that chats instead of working is noticed', async () => {
    const result = await trial({ looks: () => 'Sure! You can click the red circle in the lower right.', manner: () => 'Sure, let me help you with that!' });
    assert.deepEqual([result.follows, result.hits, result.hasty], [false, 0, false]);
  });

  test('that wraps its script or thinks first still passes', async () => {
    for (const manner of [
      (script: string) => `\`\`\`\n${script}\`\`\`\n`,
      (script: string) => `<think>\nThe button is at click #9\n</think>\n\n${script}`,
      (script: string) => `The button is there.\nclick #9 "Print"\n</think>\n${script}`,
    ]) {
      const result = await trial({ manner });
      assert.deepEqual([result.sees, result.follows, result.hits, result.tries], [true, true, result.tries, result.tries], manner('SCRIPT\n'));
    }
  });

  test('that falls back into the form it was trained in still passes', async () => {
    for (const form of [
      (x: string, y: string) => `Thought: I see it.\nAction: click(start_box='(${x},${y})')`,
      (x: string, y: string) => `<tool_call>\n{"name": "computer_use", "arguments": {"action": "left_click", "coordinate": [${x}, ${y}]}}\n</tool_call>`,
      (x: string, y: string) => `\`\`\`python\npyautogui.click(x=${x}, y=${y})\n\`\`\``,
    ]) {
      const result = await trial({ counts: 'pixels', manner: (script) => script.replace(/^click (\d+),(\d+)[\s\S]*/, (_, x: string, y: string) => form(x, y)) });
      assert.deepEqual([result.sees, result.measure, result.follows, result.hits], [true, 'pixels', true, result.tries], form('1', '2'));
    }
  });

  test('passes on what was learned on the way', async () => {
    const mind = model({});
    service.rule = (asked) => ('stream_options' in bodyOf(asked) ? complaint(400, { error: "unknown field 'stream_options'" }) : mind(asked));
    const { quirks, hits } = await tryOut(setup({ service: 'deepinfra' }), new AbortController().signal);
    assert.deepEqual(quirks, { without: ['stream_options'] });
    assert.equal(hits, 2);
    assert.equal(service.asked.length, 4);
  });
});

// ───────────────────────────── lists of models ─────────────────────────────

describe('a list of models', () => {
  const listed = async (said: unknown, id = 'custom') => {
    service.rule = () => complaint(200, said);
    return listModels({ service: id, key: 'k', baseUrl: `${service.url}/v1` }, new AbortController().signal);
  };

  test('is understood in every form that is known', async () => {
    for (const [name, said, sees] of [
      ['OpenRouter', { data: [{ id: 'm', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, context_length: 1048576, pricing: { prompt: '0.00000002', completion: '0.00000015' }, endpoints: ['/api/v1/chat/completions'] }] }, true],
      ['Anthropic', { data: [{ type: 'model', id: 'm', capabilities: { image_input: { supported: true } }, max_input_tokens: 1000000 }] }, true],
      ['Gemini', { models: [{ name: 'models/m', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent', 'countTokens'] }] }, null],
      ['xAI', { models: [{ id: 'm', input_modalities: ['text', 'image'], output_modalities: ['text'] }] }, true],
      ['Mistral', { data: [{ id: 'm', capabilities: { completion_chat: true, vision: false }, max_context_length: 262144 }] }, false],
      ['Moonshot', { data: [{ id: 'm', supports_image_in: true, context_length: 1048576 }] }, true],
      ['DeepInfra', { data: [{ id: 'm', metadata: { tags: ['chat', 'vision'], context_length: 262144, pricing: { input_tokens: 0.02, output_tokens: 0.15 } } }] }, true],
      ['Vercel', { data: [{ id: 'm', type: 'language', modalities: { input: ['text'], output: ['text'] }, context_window: 262144, pricing: { input: '0.00000002', output: '0.00000015' } }] }, false],
      ['Together', [{ id: 'm', type: 'chat', context_length: 262144, pricing: { input: 0.02, output: 0.15 } }], null],
      ['Novita', { data: [{ id: 'm', features: ['serverless', 'vision'], context_size: 262144, pricing: { prompt: { price_per_m_decimal: '0.02' }, completion: { price_per_m_decimal: '0.15' } } }] }, true],
      ['Nebius', { data: [{ id: 'm', architecture: { modality: 'text+image->text' }, context_length: 262144 }] }, true],
      ['LM Studio', { data: [{ id: 'm', type: 'vlm', max_context_length: 32768 }] }, true],
      ['vLLM', { data: [{ id: 'm', object: 'model', max_model_len: 32768 }] }, null],
      ['OpenAI', { data: [{ id: 'm', object: 'model', owned_by: 'openai' }] }, null],
    ] as const) {
      const [found, ...more] = await listed(said);
      assert.equal(more.length, 0, name);
      assert.equal(found?.id, 'm', name);
      assert.equal(found!.sees, sees, name);
      if (/OpenRouter|DeepInfra|Vercel|Together|Novita/.test(name)) assert.deepEqual(found!.price, { input: 0.02, output: 0.15 }, name);
    }
  });

  test('leaves out what cannot hold a conversation', async () => {
    const ids = ['text-embedding-4', 'whisper-large-v3', 'gpt-image-2', 'omni-moderation', 'qwen3-reranker', 'sora-3', 'some/model:batch', 'tts-2', 'llama-guard-5', 'google/lyria-4'];
    assert.deepEqual(await listed({ data: ids.map((id) => ({ id })) }), []);
    assert.deepEqual(await listed({ data: [
      { id: 'a', type: 'embeddings' }, { id: 'b', architecture: { output_modalities: ['image'] } }, { id: 'c', endpoints: ['/api/v1/embeddings'] },
      { name: 'models/d', supportedGenerationMethods: ['embedContent'] },
    ] }), []);
    const small = { id: 'too-small', context_length: 4096 };
    assert.deepEqual((await listed({ data: [small, { id: 'm', context_length: 16384 }] })).map(({ id }) => id), ['m'], 'the other could not even hold the rules and a window');
    // Whoever has only this one needs to hear why it cannot be used.
    assert.deepEqual((await listed({ data: [small] })).map(({ id, cramped }) => [id, cramped]), [['too-small', true]]);
  });

  test('of a program on this computer tells what it passes on to others, and what cannot write', async () => {
    service.rule = ({ path }) => complaint(200, {
      '/api/tags': { models: [
        { name: 'qwen3.5:4b', model: 'qwen3.5:4b', capabilities: ['completion', 'vision', 'tools'], details: { context_length: 262144 } },
        { name: 'gpt-oss:20b', capabilities: ['completion', 'tools', 'thinking'] },
        { name: 'big:cloud', capabilities: ['completion', 'vision'], remote_host: 'https://ollama.com:443' },
        { name: 'painter', capabilities: ['image'] }, { name: 'finder', capabilities: ['embedding'] },
      ] },
      '/api/v1/models': { models: [
        { type: 'llm', key: 'qwen/qwen3.5-4b', max_context_length: 262144, loaded_instances: [], capabilities: { vision: true } },
        { type: 'embedding', key: 'nomic', max_context_length: 2048, loaded_instances: [] },
      ] },
      '/v1/models': { data: [{ id: 'mine', owned_by: 'llamacpp' }, { id: 'theirs', owned_by: 'remote' }, { id: 'also-theirs', recipe: 'cloud', labels: ['vision'] }] },
    }[path]);
    const list = async (id: string, baseUrl: string) =>
      (await listModels({ service: id, key: '', baseUrl }, new AbortController().signal)).map((model) => [model.id, model.sees, model.away]);
    assert.deepEqual(await list('ollama', service.url), [['qwen3.5:4b', true, false], ['gpt-oss:20b', false, false], ['big:cloud', true, true]]);
    assert.deepEqual(await list('lmstudio', `${service.url}/v1`), [['qwen/qwen3.5-4b', true, false]]);
    assert.deepEqual(await list('jan', `${service.url}/v1`), [['mine', null, false], ['theirs', null, true], ['also-theirs', true, true]]);
  });

  test('is looked for at the usual place when an older version does not know the better one', async () => {
    service.rule = ({ path }) => complaint(200, path === '/v1/models' ? { data: [{ id: 'm' }] } : { error: `Unexpected endpoint or method. (GET ${path})` });
    const models = await listModels({ service: 'lmstudio', key: '', baseUrl: `${service.url}/v1` }, new AbortController().signal);
    assert.deepEqual(models.map(({ id }) => id), ['m']);
  });

  test('is looked for where people say that Ollama is, and may be empty', async () => {
    service.rule = ({ path }) => (path === '/api/tags' ? complaint(200, { models: [] }) : complaint(404, '404 page not found'));
    for (const baseUrl of [service.url, `${service.url}/v1`, `${service.url}/v1/`]) {
      assert.deepEqual(await listModels({ service: 'ollama', key: '', baseUrl }, new AbortController().signal), []);
    }
    assert.deepEqual(new Set(service.asked.map(({ path }) => path)), new Set(['/api/tags']));
  });

  test('that is no list is an empty one', async () => {
    for (const said of [{}, { data: null }, { data: [null, 7, 'x', {}] }, 'nothing', 7]) assert.deepEqual(await listed(said), []);
  });
});

test('every row of the table is complete', () => {
  assert.equal(new Set(SERVICES.map(({ id }) => id)).size, SERVICES.length);
  for (const { id, baseUrl, ownAddress, keyPage, models, calm, group } of SERVICES) {
    assert.ok(baseUrl.startsWith('https://') || (group === 'here' && baseUrl.startsWith('http://localhost')) || ownAddress, id);
    assert.ok(keyPage === null ? group === 'here' || group === 'other' : keyPage.startsWith('https://'), id);
    assert.equal(new Set(models.map((model) => model.id)).size, models.length, id);
    const ways = typeof calm === 'function' ? calm({}) : calm;
    if (ways) assert.ok(ways.some((way) => Object.keys(way).length === 0), `${id} has to end with saying nothing`);
  }
});
