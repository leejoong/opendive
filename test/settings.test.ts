/** The app's side of the settings: which key goes where, and what gets into use. */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { Draft, FromSettings, ToSettings } from '../src/app/settings.ts';
import { Store, type Settings } from '../src/app/store.ts';
import { pages, takeItsPlace, visited, type FakePage } from './support/electron.ts';
import { complaint, FakeService, type Asked, type Reply } from './support/service.ts';

takeItsPlace();
const { SettingsWindow } = await import('../src/app/settings.ts');
const { keyFor } = await import('../src/app/keys.ts');
const { SERVICES } = await import('../src/brains/index.ts');

const defaults: Settings = { language: 'en', brain: null, ears: null, talk: ['ctrl', 'alt', 'space'], pace: 'normal', hidden: [], speak: false };
const service = new FakeService();
const other = new FakeService();
let folder: string;
let canLock: boolean;
let store: Store;
let window: InstanceType<typeof SettingsWindow>;
let page: FakePage;
let troubles: unknown[];
let unsaved: unknown[];
/** How often the person was told how one begins. */
let greetings: number;
/** What the desk was told to hide, each time that something was changed. */
let hidden: string[][];

before(() => Promise.all([service.start(), other.start()]));
after(() => { service.stop(); other.stop(); });
beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'opendive-settings-'));
  for (const one of [service, other]) Object.assign(one, { asked: [], replies: [], rule: null });
  canLock = true;
  troubles = [];
  unsaved = [];
  greetings = 0;
  hidden = [];
  store = new Store(folder, { isEncryptionAvailable: () => canLock, encryptString: (text) => Buffer.from(text), decryptString: String }, defaults);
  window = new SettingsWindow(store, { language: 'en', openApps: async () => ['editor.exe'], apply: async (settings) => { hidden.push(settings.hidden); return true; }, begin: () => { greetings++; }, practise: () => {}, unsaved: (error) => unsaved.push(error), trouble: (error) => troubles.push(error) });
  await window.open();
  page = pages.at(-1)!;
});
afterEach(() => {
  delete process.env.VLLM_API_KEY;
  rmSync(folder, { recursive: true });
});

type Sent<Kind extends ToSettings['do']> = Extract<ToSettings, { do: Kind }>;
/** Says something in the name of the page and waits for the answer of this kind. */
function ask<Kind extends ToSettings['do']>(message: FromSettings, kind: Kind): Promise<Sent<Kind>> {
  return new Promise((resolve) => {
    page.onSent = (answer: ToSettings) => { if (answer.do === kind) resolve(answer as Sent<Kind>); };
    page.say(message);
  });
}
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 60); });

const models = (...ids: string[]): Reply => complaint(200, { data: ids.map((id) => ({ id })) });
const vllm = SERVICES.find(({ id }) => id === 'vllm')!;
const at = (server: FakeService, model = 'm'): Draft => ({ service: 'vllm', model, baseUrl: `${server.url}/v1` });
const keysSeen = (server: FakeService): unknown[] => server.asked.map(({ headers }) => headers.authorization);

describe('a key', () => {
  test('that was typed in for one server never goes to another', async () => {
    service.rule = other.rule = () => models('m');
    await ask({ do: 'key', ...at(service), key: ' secret-of-the-first ' }, 'show');
    await ask({ do: 'models', ...at(service) }, 'models');
    await ask({ do: 'models', ...at(other) }, 'models');
    assert.deepEqual([keysSeen(service), keysSeen(other)], [['Bearer secret-of-the-first'], [undefined]]);
  });

  test('out of the environment only goes to a new address when the person presses the button', async () => {
    process.env.VLLM_API_KEY = 'secret-of-the-house';
    service.rule = ({ headers }: Asked) => (headers.authorization ? models('m') : complaint(401, { error: 'who are you?' }));
    // The address was typed and the field left. That it wants a key is no news, and nobody has refused one.
    page.say({ do: 'models', ...at(service) });
    while (service.asked.length === 0) await settle();
    await settle();
    assert.deepEqual(keysSeen(service), [undefined]);
    assert.equal(page.sent.some(({ do: kind }) => kind === 'models'), false);

    await ask({ do: 'check', about: at(service) }, 'checked');
    assert.equal(keysSeen(service).at(-1), 'Bearer secret-of-the-house');
  });

  test('out of the environment goes to the usual address, and to the one in use', async () => {
    process.env.VLLM_API_KEY = 'secret-of-the-house';
    assert.equal(keyFor(store, vllm), 'secret-of-the-house');
    service.rule = () => models('m');
    store.change({ brain: at(service) });
    await ask({ do: 'models', ...at(service) }, 'models');
    assert.deepEqual(keysSeen(service), ['Bearer secret-of-the-house']);
  });

  test('that was refused is a problem', async () => {
    service.rule = () => complaint(401, { error: 'not this one' });
    await ask({ do: 'key', ...at(service), key: 'wrong' }, 'show');
    assert.equal((await ask({ do: 'models', ...at(service) }, 'models')).problem?.code, 'key');
  });

  test('is not taken where it could not be locked away', async () => {
    canLock = false;
    const { view } = await ask({ do: 'key', ...at(service), key: 'secret' }, 'show');
    assert.equal(view.canKeepKeys, false);
    assert.deepEqual([store.kept, troubles], [[], []]);
  });

  test('has a page where one gets it, which the browser of the person opens', async () => {
    page.say({ do: 'key-page', service: 'openai' });
    page.say({ do: 'key-page', service: 'https://somewhere-else.example' });
    await settle();
    assert.deepEqual(visited, [SERVICES.find(({ id }) => id === 'openai')!.keyPage]);
  });
});

describe('a model', () => {
  /** Answers every test with the same words, so that it passes none of them. */
  const parrot = ({ path: way }: Asked): Reply => (way.endsWith('/models') ? models('weak', 'strong')
    : { parts: ['data: {"choices":[{"delta":{"content":"wait 1\\n"},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n'] });

  test('that did not pass is only used when the person says so, and only that one', async () => {
    service.rule = parrot;
    const { result } = await ask({ do: 'check', about: at(service, 'weak') }, 'checked');
    assert.equal(result?.hits, 0);
    assert.equal(store.settings.brain, null);
    // Another name was typed meanwhile.
    await ask({ do: 'use-anyway', about: at(service, 'strong') }, 'show');
    assert.deepEqual([store.settings.brain, greetings], [null, 0]);
    await ask({ do: 'use-anyway', about: at(service, 'weak') }, 'show');
    assert.deepEqual([(store.settings as Settings).brain?.model, greetings], ['weak', 1]);
  });

  test('whose test was called off does not get into use', async () => {
    let begun = (): void => {};
    const started = new Promise<void>((resolve) => { begun = resolve; });
    service.rule = (asked) => { if (!asked.path.endsWith('/models')) begun(); return { parts: [300, ...parrot(asked).parts] }; };
    page.say({ do: 'check', about: at(service) });
    await started;
    page.say({ do: 'leave-check' });
    await settle();
    await ask({ do: 'use-anyway', about: at(service) }, 'show');
    assert.equal(store.settings.brain, null);
    assert.equal(page.sent.some(({ do: kind }) => kind === 'checked'), false);
  });

  test('of Ollama that runs elsewhere is known by its short name too', async () => {
    const listed = { models: [{ name: 'helper:latest', model: 'helper:latest', remote_model: 'big', remote_host: 'https://ollama.com:443' }] };
    service.rule = ({ path: way }) => (way === '/api/tags' ? complaint(200, listed)
      : { parts: [`${JSON.stringify({ message: { content: 'wait 1\n' }, done: true, done_reason: 'stop' })}\n`] });
    for (const model of ['helper:latest', 'helper']) {
      const about: Draft = { service: 'ollama', model, baseUrl: service.url };
      await ask({ do: 'check', about }, 'checked');
      await ask({ do: 'use-anyway', about }, 'show');
      assert.deepEqual([store.settings.brain?.model, store.settings.brain?.away], [model, true]);
    }
    assert.equal(greetings, 1, 'whoever only takes another model knows how it goes');
  });

  test('of a program that has none yet is an empty list and no problem', async () => {
    service.rule = () => complaint(200, { models: [] });
    const { models: list, problem } = await ask({ do: 'models', service: 'ollama', baseUrl: service.url }, 'models');
    assert.deepEqual([list, problem], [[], null]);
  });
});

describe('what stands in a field', () => {
  test('counts when the window is closed, and before the work begins', async () => {
    page.onSent = (message: ToSettings) => {
      if (message.do !== 'let-go') return;
      page.say({ do: 'key', service: 'openai', baseUrl: '', key: 'made-up' });
      if (message.andClose) page.say({ do: 'close' });
    };
    window.letGo();
    await settle();
    assert.deepEqual([store.kept, page.window.isDestroyed()], [['openai'], false]);
    store.setKey('openai', '');
    await window.close();
    assert.deepEqual([store.kept, page.window.isDestroyed()], [['openai'], true]);
    await window.close();
  });

  test('is lost with a page that hangs, but the window is out of sight at once and can be opened again', async () => {
    page.window.close();
    assert.deepEqual([page.window.log.at(-1), page.window.isDestroyed()], ['hide', false]);
    await window.open();
    assert.deepEqual([page.window.isDestroyed(), pages.at(-1) === page, pages.at(-1)!.window.log[0]], [true, false, 'show']);
  });
});

test('what cannot be written to the disk counts all the same, and the person hears of it', async () => {
  const obstacle = path.join(folder, 'settings.json.new');
  mkdirSync(obstacle);
  const { view } = await ask({ do: 'change', settings: { hidden: ['editor.exe'] } }, 'show');
  rmdirSync(obstacle);
  await settle();
  assert.deepEqual([view.settings.hidden, hidden], [['editor.exe'], [['editor.exe']]]);
  assert.match(String(unsaved), /settings\.json/);
});

test('pictures of the screen are to be without the settings, but the practice desk shows everything', async () => {
  window.unseen = true;
  assert.equal(page.window.log.at(-1), 'left out of pictures');
  await window.close();
  await window.open();
  assert.deepEqual(pages.at(-1)!.window.log, ['show', 'left out of pictures']);
  window.unseen = false;
  assert.equal(pages.at(-1)!.window.log.at(-1), 'may be in pictures');
});
