import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { barest, lasting, learn, refusesPictures, taken, type Asked, type Fields, type Lessons, type Quirks } from '../src/brains/quirks.ts';

const WAYS: readonly Fields[] = [{ reasoning_effort: 'none' }, { reasoning_effort: 'minimal' }, { reasoning_effort: 'low' }, {}];
const asked: Asked = {
  spare: ['max_tokens', 'stream_options', 'reasoning_effort', 'temperature'], calm: ['reasoning_effort'], ways: WAYS, tried: [WAYS[0]!], longest: 8192,
};

/** What real servers have said, shortened, and what has to follow from it. */
describe('learning from complaints', () => {
  test('another name for the limit', () => {
    const said = '{"error":{"message":"Unsupported parameter: \'max_tokens\' is not supported with this model. Use \'max_completion_tokens\' instead.","param":"max_tokens"}}';
    assert.deepEqual(learn(said, asked, {}), { limit: 'max_completion_tokens' });
  });

  test('a lower limit', () => {
    assert.deepEqual(learn('max_tokens is too large: 8192. This model supports at most 4096 completion tokens, whereas you provided 8192.', asked, {}), { longest: 4096 });
    for (const said of [
      'Invalid max_tokens value, the valid range of max_tokens is [1, 2,048]',
      '`max_tokens` must be less than or equal to `2048`, the maximum value for `max_tokens` is less than the `context_window` for this model', // Groq
      '{"detail":[{"type":"less_than_equal","loc":["body","max_tokens"],"msg":"Input should be less than or equal to 2048","input":8192}]}',
    ]) assert.deepEqual(learn(said, asked, {}), { longest: 2048 }, said);
  });

  test('and not from the id of a request, a date or the name of a model', () => {
    for (const said of [
      '{"error":{"message":"Range of max_tokens should be [1, 4096]"},"request_id":"a3f1c7d2-5812-9012-8021-333312345678"}',
      '{"error":{"message":"Range of max_tokens should be [1,4096]"},"id":"req_011CTabc2048"}',
      'max_tokens: integer above maximum value, expected a value <= 4096, but got 8192 instead. Request id: 021742900000000fde0a0865fdffdde7f8cd4a4f',
      'max_tokens must not be larger than 4096 for the model some-vl-2603',
      'max_tokens may be 1-4096 for llama-405b since 2026-10-21, see docs/v1/2048.',
      'max_tokens is above the 4,096-token limit of glm-4.6-2512',
    ]) assert.deepEqual(learn(said, asked, {}), { longest: 4096 }, said);
  });

  test('a field it does not know', () => {
    assert.deepEqual(learn('{"detail":[{"type":"extra_forbidden","loc":["body","stream_options"],"msg":"Extra inputs are not permitted"}]}', asked, {}), { without: ['stream_options'] });
    assert.deepEqual(learn("property 'temperature' is unsupported", asked, { without: ['stream_options'] }), { without: ['stream_options', 'temperature'] });
  });

  test('"detail" is the envelope of an error and the name of a field', () => {
    const picture = { ...asked, spare: ['detail', 'stream_options'], calm: [], ways: [], tried: [] };
    assert.deepEqual(learn('{"detail":"stream_options: unknown field"}', picture, {}), { without: ['stream_options'] });
    assert.deepEqual(learn('{"detail":"image_url.detail: Extra inputs are not permitted"}', picture, {}), { without: ['detail'] });
  });

  test('how little thinking it accepts, when it says so', () => {
    const said = "Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', and 'high'.";
    assert.deepEqual(learn(said, asked, {}), { calm: { reasoning_effort: 'low' } });
  });

  test('in the words of the templates that open models come with', () => {
    for (const [sent, said, word] of [
      ['none', 'Unexpected reasoning effort none. Supported efforts are xhigh, high, low and off.', 'off'], // Qwen4
      ['none', 'Unexpected reasoning effort none. Supported types are xhigh (default), medium, and low.', 'low'], // Qwen3.8
      ['none', 'reasoning_effort error : none, should be no_think/high', 'no_think'], // Hy4
      ['none', 'Unsupported reasoning_effort: none. Expected one of: low, medium, high, xhigh.', 'low'], // Muse Glimmer
      ['none', 'reasoning_effort must be one of "low", "medium", "high"', 'low'], // Mistral Large 4
      ['low', 'reasoning_effort must be either "none" or "high"', 'none'], // Mistral Small 4
      ['none', 'thinking.type "disabled" is not supported on this model. Use output_config.effort "low" instead', 'low'],
    ] as const) assert.deepEqual(learn(said, { ...asked, tried: [{ reasoning_effort: sent }] }, {}), { calm: { reasoning_effort: word } }, said);
  });

  test('and one way after the other when it does not, down to saying nothing', () => {
    const tried: Fields[] = [WAYS[0]!];
    for (;;) {
      const next = learn('reasoning_effort is invalid', { ...asked, tried }, {});
      if (!next?.calm) break;
      tried.push(next.calm);
    }
    assert.deepEqual(tried, WAYS);
  });

  test('without falling for a word twice', () => {
    const said = 'This model does not support to turn thinking off';
    const first = learn(said, asked, {})!.calm!;
    assert.deepEqual(first, { reasoning_effort: 'off' });
    assert.deepEqual(learn(said, { ...asked, tried: [WAYS[0]!, first] }, {}), { calm: WAYS[1] });
  });

  test("Ollama says thinking and means the field 'think'", () => {
    const ways = [{ think: false }, { think: 'low' }, {}];
    const question = { spare: ['think', 'keep_alive'], calm: ['think'], ways, longest: 4096 };
    assert.deepEqual(learn('"llama3:8b" does not support thinking', { ...question, tried: [ways[0]!] }, {}), { calm: ways[1] });
    assert.deepEqual(learn('"llama3:8b" does not support thinking', { ...question, tried: ways.slice(0, 2) }, {}), { calm: {} });
  });

  test('that the longest answer counts as if it had been written', () => {
    const said = "This model's maximum context length is 8192 tokens. However, you requested 9492 tokens (1300 in the messages, 8192 in the completion).";
    const question = { ...asked, spare: ['stream_options'], calm: [], ways: [], tried: [] };
    assert.deepEqual(learn(said, question, {}), { room: 2048 });
    assert.deepEqual(learn(said, { ...question, longest: 2048 }, {}), { room: 512 });
    assert.equal(learn(said, { ...question, longest: 512 }, {}), null, 'then it is the screen that does not fit');
  });

  test('what only this screen, or the money of today, leaves room for is no lesson for the next one', () => {
    for (const [said, room] of [
      ["'max_tokens' is too large: 8192. This model's maximum context length is 16384 tokens and your request has 14800 input tokens (8192 > 16384 - 14800).", 2048],
      ['Input validation error: `inputs` tokens + `max_new_tokens` must be <= 8193. Given: 7400 `inputs` tokens and 8192 `max_new_tokens`', 7400],
      ["Requested token count exceeds the model's maximum context length of 16384 tokens. You requested a total of 17192 tokens: 9000 tokens from the input messages and 8192 tokens for the completion.", 2048],
      ['Request needs 17192 context tokens (9000 prompt + 8192 max generation), but MAX_KV_SIZE is 16384.', 2048],
      ['input length and `max_tokens` exceed context limit: 195000 + 8192 > 200000, decrease input length or `max_tokens` and try again', 2048],
      ['This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 1234.', 1234],
    ] as const) {
      const lesson: Lessons = learn(said, asked, { noSystem: true })!;
      assert.deepEqual(lesson, { noSystem: true, room }, said);
      assert.deepEqual(lasting(lesson), { noSystem: true });
    }
  });

  test('the number of an error is no number of tokens', () => {
    for (const said of [
      '{"error":{"code":400,"message":"max_tokens is too large"}}', '{"base_resp":{"status_code":2013,"status_msg":"invalid params, max_tokens"}}',
      '{"error":{"message":"max_tokens is too large","http_status_code":"400"}}',
      `Error code: 400 - {'error': {'message': "'max_tokens' is too large", 'code': 400}}`, // a proxy written in Python
    ]) assert.deepEqual(learn(said, asked, {}), { without: ['max_tokens'] }, said);
  });

  test('in the letter, not in its envelope', () => {
    const wrapped = (message: string): string => JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } });
    assert.equal(learn(wrapped('The system is on holiday.'), asked, {}), null);
    assert.equal(refusesPictures(wrapped('image is 3840x2160')), false);
    assert.equal(refusesPictures(wrapped('messages.0.content.0.image: this model does not support image input')), true);
    // OpenRouter passes on what another service said, letter in letter.
    const passedOn = JSON.stringify({ error: { message: 'Provider returned error', code: 400, metadata: { raw: wrapped("reasoning_effort: 'none' is not supported. Supported values are: 'low' and \"high\".") } } });
    assert.deepEqual(learn(passedOn, asked, {}), { calm: { reasoning_effort: 'low' } });
    assert.deepEqual(learn(wrapped('Unexpected value for "temperature": 0'), asked, {}), { without: ['temperature'] });
  });

  test('no place for instructions', () => {
    for (const said of [
      'System role not supported',
      'Developer instruction is not enabled for models/gemma-3-27b-it',
      'Conversation roles must alternate user/assistant/user/assistant/...',
      "messages[0].role: 'system' is not allowed for this model",
      'Prompting with images is incompatible with system messages.',
    ]) assert.deepEqual(learn(said, asked, {}), { noSystem: true }, said);
  });

  test('what cannot be helped teaches nothing', () => {
    for (const said of [
      'This model\'s maximum context length is 8192 tokens. However, your messages resulted in 11020 tokens.',
      'Invalid API key', 'The model `x` does not exist', 'Internal server error',
    ]) assert.equal(learn(said, { ...asked, spare: ['stream_options'], calm: [], ways: [], tried: [] }, {}), null, said);
  });

  test('a lesson always changes the question, so it cannot go round for ever', () => {
    const said = "max_tokens, max_completion_tokens, stream_options, reasoning_effort, temperature and 'system' role: not supported. Use 'low'. At most 4096 tokens.";
    const tried: Fields[] = [];
    /** As brain.ts puts a question together. */
    const ask = (quirks: Quirks): Asked => {
      const calm = quirks.calm ?? WAYS[0]!;
      const body = taken({ [quirks.limit ?? 'max_tokens']: 1, stream_options: {}, temperature: 0, ...calm }, quirks);
      return {
        spare: Object.keys(body), calm: Object.keys(calm).filter((name) => name in body),
        ways: WAYS, tried: [...tried, calm], longest: quirks.longest ?? 8192,
      };
    };
    let quirks: Quirks = {};
    const seen = new Set<string>();
    for (;;) {
      const question = JSON.stringify([ask(quirks), quirks.noSystem]);
      assert.ok(!seen.has(question), `asked twice: ${question}`);
      seen.add(question);
      const next = learn(said, ask(quirks), quirks);
      if (!next) break;
      tried.push(quirks.calm ?? WAYS[0]!);
      quirks = next;
    }
    assert.ok(seen.size <= 9, `${seen.size} questions`);
  });
});

test('a field that protects the person is asked with in any case', () => {
  const quirks: Quirks = { without: ['provider', 'temperature'] };
  assert.deepEqual(taken({ provider: { data_collection: 'deny' }, temperature: 0 }, quirks, ['provider']), { provider: { data_collection: 'deny' } });
});

test('the barest question has nothing left to complain about', () => {
  const quirks = barest(asked, { limit: 'max_completion_tokens' })!;
  assert.deepEqual(taken({ max_tokens: 1, stream_options: {}, reasoning_effort: 'low', temperature: 0 }, quirks), {});
  assert.equal(barest({ ...asked, spare: [] }, {}), null);
});

test('servers that take no pictures are recognised, and only they', () => {
  for (const said of [
    'No endpoints found that support image input', 'Invalid content type. image_url is only supported by certain models.',
    'messages[1]: unknown variant `image_url`, expected `text`', 'this model does not support images', 'Model does not support vision',
    'This model is not multimodal', '"image" is not supported by this model', 'image input is not supported - hint: if this is unexpected, you may need to provide the mmproj',
    // vLLM, SGLang, LM Studio, mlx-lm and a part of Ollama
    'my-model is not a multimodal model', 'At most 0 image(s) may be provided in one prompt.', "Model only supports text input; received unsupported content type 'image_url'.",
    'Model does not support images. Please use a model that does.', "Only 'text' content type is supported.", 'ripple: text-only messages required',
    'image or audio input requires a multimodal model', // Foundry Local
    'messages[1].content must be a string', 'input content must be a string.', 'this model is missing data required for image input',
    '{"detail":[{"type":"string_type","loc":["body","messages",1,"content"],"msg":"Input should be a valid string","input":[{"type":"text"}]}]}',
  ]) assert.equal(refusesPictures(said), true, said);
  for (const said of [
    'Image too large: 5.2 MB exceeds the maximum of 5 MB', 'Could not process image', 'Unsupported parameter: stream_options',
    'image dimensions exceed max allowed size: 8000 pixels', 'Invalid API key', 'Prompting with images is incompatible with system messages.',
    'reasoning_effort: expected a string', 'Invalid image detected at index 0', 'image URLs are not currently supported, please use base64 encoded data instead', 'image_url must be a data: URL',
  ]) assert.equal(refusesPictures(said), false, said);
});

test('what is wrong with a field that goes with a picture is not wrong with the picture', () => {
  for (const [said, field] of [
    ["messages.0.content.0.image.transformations: Extra inputs are not permitted", 'transformations'],
    ["Unsupported value: 'image_url.detail' does not support 'high' with this model.", 'detail'],
    ['Invalid JSON payload received. Unknown name "mediaResolution" at contents[0].parts[0]: Cannot find field. (image)', 'mediaResolution'],
  ] as const) {
    assert.equal(refusesPictures(said, [field]), false, said);
    assert.deepEqual(learn(said, { ...asked, spare: [field], calm: [], ways: [], tried: [] }, {}), { without: [field] }, said);
  }
});
