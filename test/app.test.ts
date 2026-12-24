/** The whole app from the first letter to "Quit", on the practice desk. No window of it ever appears. */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import type { Settings } from '../src/app/store.ts';
import { demoRequests, makeScriptedBrain } from '../src/brains/scripted.ts';
import type { Turn } from '../src/core/types.ts';
import type { DeskState } from '../src/ui/practice/world.ts';
import { BoxedApp } from './support/app.ts';
import { cannotOpen } from './support/practice.ts';
import { complaint, FakeService, HOLD, type Asked, type Reply } from './support/service.ts';

const { move, note, reply } = demoRequests('en');
const onTheDesk = (app: BoxedApp): Promise<DeskState> => app.page('practice', 'desk.state()');
const start = (context: TestContext, settings: Partial<Settings> = {}, ...flags: string[]): BoxedApp =>
  new BoxedApp(context, { language: 'en', ...settings }, '--practice', ...flags);
/** Not on the practice desk, but on a desktop that only exists in memory. */
const startForReal = (context: TestContext, brain: Partial<Settings['brain']> = {}, more: Partial<Settings> = {}): BoxedApp =>
  new BoxedApp(context, { language: 'en', brain: { service: 'custom', model: 'little-reader', baseUrl: 'http://127.0.0.1:9', sees: false, measure: 'pixels', quirks: {}, ...brain }, ...more });

/** Quits, and makes sure that nothing went wrong on the way there. */
async function endWell(app: BoxedApp): Promise<void> {
  app.quit();
  assert.equal(await app.ended, 0);
  assert.deepEqual(app.troubles, []);
}

describe('the whole app', { skip: cannotOpen, concurrency: false }, () => {
  before(() => { execFileSync(process.execPath, [path.join(import.meta.dirname, '../scripts/build.ts')]); });

  test('answers a mail, and asks before it sends', async (context) => {
    const app = start(context);
    await app.until('bar', 'input');
    await app.write('bar', reply);
    await app.until('bar', '.about', /^Send$/);
    assert.equal((await onTheDesk(app)).sent.length, 0, 'nothing is sent before the yes');
    assert.equal(await app.page('bar', 'document.querySelectorAll("figure canvas").length'), 1, 'the person sees what is about to be pressed');
    await app.click('bar', '.buttons .strong');
    await app.until('bar', 'details');
    assert.equal((await onTheDesk(app)).sent.length, 1);
    assert.deepEqual(await app.page('bar', '[...document.querySelectorAll(".line.open li")].filter((knot) => !/shown|reacted/.test(knot.className)).map((knot) => knot.innerText)'), []);
    await endWell(app);
  });

  test('a no is a no', async (context) => {
    const app = start(context);
    await app.until('bar', 'input');
    await app.write('bar', reply);
    await app.until('bar', '.about');
    await app.click('bar', '.buttons button:not(.strong)');
    await app.until('bar', 'details');
    assert.equal((await onTheDesk(app)).sent.length, 0);
    await endWell(app);
  });

  test('Alt+F4 puts the bar away, and it can come back', async (context) => {
    const app = start(context);
    await app.untilShown('bar', true);
    await app.closeWindow('bar');
    await app.untilShown('bar', false);
    await app.menu('ask');
    await app.untilShown('bar', true);
    await endWell(app);
  });

  test('ends in the middle of its work, however often somebody clicks', async (context) => {
    const app = start(context);
    await app.until('bar', 'input');
    await app.write('bar', note);
    await app.until('bar', '.now');
    app.quit(3);
    assert.equal(await app.ended, 0);
    assert.deepEqual(app.troubles, []);
  });

  test('a service that only a newer OpenDive knows does not keep it from starting', async (context) => {
    const app = start(context, { brain: { service: 'of-tomorrow', model: 'm', sees: true, measure: 'pixels', quirks: {} } }, '--settings');
    await app.until('settings', '#service');
    await app.menu('ask');
    await app.until('bar', 'input');
    await app.write('bar', move);
    await app.until('bar', 'details');
    // A Mac has its own dictionaries and always lists them.
    if (process.platform !== 'darwin') assert.deepEqual(await app.spelling(), [], 'and nobody fetches a dictionary for its pages');
    await endWell(app);
  });

  describe('away from the practice desk', { skip: process.platform !== 'win32' && 'only Windows has hands so far' }, () => {
    const ready = /^Ready\. Press Ctrl\+Alt\+Space and type/;

    test('says how to begin, also to whoever comes from the practice desk', async (context) => {
      const app = startForReal(context);
      await app.until('bar', '.text', ready);
      await app.menu('practice');
      await app.until('bar', '.examples button');
      await app.closeWindow('practice');
      await app.until('bar', '.text', ready);
      await endWell(app);
    });

    test('says so too when the first model has been found', async (context) => {
      const service = new FakeService();
      await service.start();
      context.after(() => service.stop());
      service.rule = withoutEyes;
      const app = new BoxedApp(context, { language: 'en' });
      await app.until('settings', '#service');
      await pick(app, '#service', 'custom');
      await pick(app, '#address', service.url);
      await app.until('settings', '#who-sees', /go to 127\.0\.0\.1/);
      await pick(app, '#model', 'little-reader', 'input');
      await app.click('settings', 'button.strong');
      await app.until('bar', '.text', ready);
      await endWell(app);
    });

    test('whoever has no model yet comes to the settings, however they start it', async (context) => {
      const app = start(context);
      await app.until('bar', '.examples button');
      const settingsAreGone = async (): Promise<boolean> => await app.page('settings', '1').catch(() => null) !== 1;
      assert.equal(await settingsAreGone(), true);
      await app.again();
      await app.until('settings', '#service');
      await app.closeWindow('settings');
      await app.untilTrue(settingsAreGone);
      await app.closeWindow('practice');
      await app.until('settings', '#service');
      assert.equal(await app.hands(), 1);
      await endWell(app);
    });

    test('a click while one desk takes the place of another means the new one', async (context) => {
      const app = startForReal(context);
      await app.untilTrue(async () => await app.hands() === 1);
      await app.menu('practice');
      await app.menu('ask');
      await app.until('bar', '.examples button');
      await app.untilShown('bar', true);
      await app.closeWindow('practice');
      await app.menu('ask');
      await app.untilTrue(async () => await app.hands() === 2);
      await app.until('bar', '#bar:not(:has(.examples)) input');
      await app.untilShown('bar', true);
      await endWell(app);
    });

    test('hands that end are replaced, and the person hears that the work was cut short', async (context) => {
      const service = new FakeService();
      await service.start();
      context.after(() => service.stop());
      service.rule = () => ({ parts: [HOLD] });
      const app = startForReal(context, { baseUrl: service.url });
      await app.untilTrue(async () => await app.hands() === 1);
      await app.menu('ask');
      await app.until('bar', 'input');
      await app.write('bar', 'Write to Kim');
      await app.untilTrue(() => service.asked.length > 0);
      await app.later(11_000);
      await app.endHands();
      await app.until('bar', '#bar', /was started again\. Your request is not finished/);
      assert.equal(await app.hands(), 2);
      await endWell(app);
    });

    test('hands that end at once will not do better the next time', async (context) => {
      const app = startForReal(context);
      await app.untilTrue(async () => await app.hands() === 1);
      await app.menu('ask');
      await app.until('bar', 'input');
      await app.endHands();
      assert.equal(await app.ended, 1);
      assert.deepEqual(app.troubles, ['The part of OpenDive that moves the mouse keeps ending. Without it, OpenDive cannot do anything here.']);
    });

    test('whoever quits while the hands are still coming hears nothing of their end', async (context) => {
      const app = start(context);
      await app.untilShown('bar', true);
      await app.closeWindow('practice');
      await app.untilTrue(() => app.handsComing());
      await endWell(app);
    });

    test('says that it listens once it does, and does what it heard', async (context) => {
      const service = new FakeService();
      await service.start();
      context.after(() => service.stop());
      service.rule = ({ path: address }) => (address.endsWith('/transcriptions') ? complaint(200, { text: 'Write to Kim' }) : { parts: [HOLD] });
      const app = startForReal(context, { baseUrl: service.url }, { ears: { service: 'custom-ears', baseUrl: service.url } });
      await app.untilTrue(async () => await app.hands() === 1);
      // Such as a microphone without a wire, which goes to sleep.
      await app.page('bar', `(() => {
        const { mediaDevices } = navigator;
        const open = mediaDevices.getUserMedia.bind(mediaDevices);
        mediaDevices.getUserMedia = async (wish) => { await new Promise((ready) => { window.wakeUp = ready; }); window.stream = await open(wish); return window.stream; };
      })()`);
      await app.talk(true);
      await app.until('bar', '#bar:not(.microphone) .text', /^Opening the microphone$/);
      await app.page('bar', 'window.wakeUp()');
      await app.until('bar', '#bar.microphone .text', /^Listening$/);
      // The made-up microphone beeps twice a second.
      await app.page('bar', 'new Promise((later) => { setTimeout(later, 1500); })');
      await app.page('bar', 'window.stream.getTracks()[0].stop()');
      await app.until('bar', '#bar:not(.microphone) .text', /^The microphone is off/);
      await app.talk(false);
      await app.until('bar', '.text', /^Write to Kim$/);
      assert.match(service.asked.at(-1)!.body.toString(), /Write to Kim/);
      await endWell(app);
    });

    test('the keyboard goes back to the program where the person is now', async (context) => {
      const app = startForReal(context);
      await app.untilTrue(async () => await app.hands() === 1);
      await app.menu('ask');
      await app.until('bar', 'input');
      await app.goTo(2);
      await app.write('bar', 'scroll down');
      await app.until('bar', 'details');
      const [bar, ...then] = await app.brought();
      assert.ok(bar !== undefined && bar > 2);
      assert.deepEqual(then, [2]);
      await endWell(app);
    });

    test('what cannot be written to the disk counts all the same, and leaves the text in the bar alone', async (context) => {
      const app = startForReal(context);
      await app.untilTrue(async () => await app.hands() === 1);
      await app.menu('settings');
      await app.until('settings', '#hide');
      await app.menu('ask');
      await app.until('bar', 'input');
      await app.type('bar', 'Write to K');
      mkdirSync(path.join(app.folder, 'settings.json.new'));
      await pick(app, '#hide', 'editor.exe');
      await app.until('settings', '[id="show-editor.exe"]');
      await app.until('bar', '.detail', /could not be saved.+settings\.json/);
      rmdirSync(path.join(app.folder, 'settings.json.new'));
      await app.type('bar', 'im');
      assert.equal(await app.page('bar', 'document.querySelector("input").value'), 'Write to Kim');
      await endWell(app);
    });
  });

  test('a key that still stands in its field is not lost when the settings are closed', async (context) => {
    const app = start(context, {}, '--settings');
    await app.until('settings', '#service');
    await pick(app, '#service', 'openai');
    await app.until('settings', '#key-openai:enabled');
    await app.press('settings', '#key-openai');
    await app.type('settings', 'made-up-key');
    await app.untilTrue(async () => await app.page('settings', 'document.querySelector("#key-openai").value') === 'made-up-key', 'the key is not in its field');
    await app.closeWindow('settings');
    await app.untilTrue(async () => await app.page('settings', '1').catch(() => null) !== 1, 'the settings are still open');
    await app.menu('settings');
    await app.until('settings', '#service');
    await pick(app, '#service', 'openai');
    await app.until('settings', '#forget-openai');
    await endWell(app);
  });

  describe('with a server of its own', () => {
    const service = new FakeService();
    before(() => service.start());
    after(() => service.stop());

    test('tries a model without eyes out, and then works with it', async (context) => {
      service.rule = withoutEyes;
      const app = start(context, {}, '--settings');
      await app.until('settings', '#service');
      await pick(app, '#service', 'custom');
      await pick(app, '#address', service.url);
      await app.until('settings', '#who-sees', /go to 127\.0\.0\.1/);
      await pick(app, '#model', 'little-reader', 'input');
      await app.click('settings', 'button.strong');
      await app.until('settings', '.line.under li:nth-child(4)');
      assert.deepEqual(await app.page('settings', '[...document.querySelectorAll(".line.under li")].map((knot) => knot.className)'), ['shown', 'shown', 'reacted', 'shown']);

      const inUse = /works with this model now/;
      await app.until('settings', '#end', inUse);
      await pick(app, '#model', 'another-one', 'input');
      assert.doesNotMatch(await app.until('settings', '#end'), inUse, 'nobody has tried this one out');
      assert.equal(await app.page('settings', 'document.querySelector("#result").hidden'), true);
      await pick(app, '#model', 'little-reader', 'input');
      assert.match(await app.until('settings', '#end'), inUse);

      service.asked = [];
      await app.menu('ask');
      await app.until('bar', 'input');
      await app.write('bar', move);
      await app.until('bar', 'details');
      const { files } = await onTheDesk(app);
      assert.equal(files.find(({ name }) => name === 'Sailing boat')?.folder, 'pictures');
      assert.equal(await app.isShown('settings'), false, 'the settings are out of the way');
      assert.ok(service.asked.length > 1 && service.asked.every(({ body }) => !body.includes('image_url')), 'it gets no pictures any more');
      await endWell(app);
    });

    test('a press on the next thing still counts when the page draws itself anew', async (context) => {
      service.rule = withoutEyes;
      const app = start(context, {}, '--settings');
      await app.until('settings', '#service');
      await pick(app, '#service', 'custom');
      await app.until('settings', '#address');
      await app.press('settings', '#address');
      await app.type('settings', service.url);
      await app.press('settings', '#model');
      await app.until('settings', '#who-sees', /go to 127\.0\.0\.1/);
      await app.type('settings', 'little-');
      await app.page('settings', 'document.querySelector("#model").dataset.isOld = "yes"');
      await app.click('settings', '#speak');
      await app.until('settings', '#model:not([data-is-old])');
      await app.type('settings', 'reader');
      await app.press('settings', '#check');
      await app.until('settings', '.line.under li:nth-child(4)');
      assert.equal(await app.page('settings', 'document.querySelector("#model").value'), 'little-reader');
      await endWell(app);
    });

    test('a program that has no model yet is said to have none', async (context) => {
      service.rule = () => ({ headers: { 'content-type': 'application/json' }, parts: ['{"models":[]}'] });
      const app = start(context, {}, '--settings');
      await app.until('settings', '#service');
      await pick(app, '#service', 'ollama');
      await pick(app, '#address', service.url);
      assert.equal(await app.until('settings', '#model-hint', /./), 'There is no model in Ollama yet. Get one there first.');
      await endWell(app);
    });

    test('what is there does better than a suggestion that is not, and a choice stays', async (context) => {
      let models: object[] = [{ name: 'cramped', details: { context_length: 4096 } }];
      service.rule = () => ({ headers: { 'content-type': 'application/json' }, parts: [JSON.stringify({ models })] });
      const app = start(context, {}, '--settings');
      const model = (): Promise<string> => app.page('settings', 'document.querySelector("#model").value');
      await app.until('settings', '#service');
      await pick(app, '#service', 'ollama');
      await pick(app, '#address', service.url);
      await app.until('settings', '#model-hint', /loaded with too little room/);
      assert.equal(await model(), 'qwen3.5:9b');
      models = [{ name: 'llama3.2:3b' }, { name: 'far-away', remote_host: 'https://ollama.com' }, { name: 'qwen3.8:27b' }];
      await pick(app, '#address', service.url);
      await app.untilTrue(async () => await model() === 'qwen3.8:27b', 'the other suggestion is not taken');
      models = [{ name: 'far-away', remote_host: 'https://ollama.com' }, { name: 'llama3.2:3b' }, { name: 'watcher', capabilities: ['completion', 'vision'] }];
      await pick(app, '#address', service.url);
      await app.untilTrue(async () => await model() === 'watcher', 'one that sees is not taken');
      await pick(app, '#model', 'my-own', 'input');
      await pick(app, '#address', service.url);
      await app.until('settings', '#models option[value="watcher"]', /(?:)/);
      assert.equal(await model(), 'my-own');
      await endWell(app);
    });

    test('the key for one server goes to no other', async (context) => {
      const other = new FakeService();
      await other.start();
      context.after(() => other.stop());
      service.asked = [];
      service.rule = other.rule = withoutEyes;
      const app = start(context, {}, '--settings');
      await app.until('settings', '#service');
      await pick(app, '#service', 'custom');
      await pick(app, '#address', service.url);
      await app.until('settings', '#key-custom:enabled');
      await pick(app, '#key-custom', 'made-up-key');
      await app.until('settings', '#forget-custom');
      await pick(app, '#address', other.url);
      await app.until('settings', '#settings:not(:has(#forget-custom))');
      await pick(app, '#address', service.url);
      await app.until('settings', '#forget-custom');
      await endWell(app);
      const keys = ({ asked }: FakeService): Array<string | undefined> => asked.map(({ headers }) => headers.authorization);
      assert.deepEqual([keys(service), keys(other)], [[undefined, 'Bearer made-up-key', 'Bearer made-up-key'], [undefined]]);
    });
  });
});

/** Changes a field as a person does. */
const pick = (app: BoxedApp, selector: string, value: string, event = 'change'): Promise<void> =>
  app.page('settings', `(() => { const field = document.querySelector(${JSON.stringify(selector)}); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event(${JSON.stringify(event)})); })()`);

/** A server whose model takes no pictures. It passes the short test, and for the rest it knows the script of the demo. */
async function withoutEyes({ path: address, body }: Asked): Promise<Reply> {
  if (address.endsWith('/models')) return { headers: { 'content-type': 'application/json' }, parts: [JSON.stringify({ data: [{ id: 'little-reader' }] })] };
  const { messages } = JSON.parse(body.toString()) as { messages: Array<{ content: string | Array<{ type: string; text?: string }> }> };
  const said = messages.at(-1)!.content;
  if (typeof said !== 'string' && said.some(({ type }) => type !== 'text')) return complaint(400, { error: { message: 'little-reader is not a multimodal model' } });
  const text = typeof said === 'string' ? said : said.map((part) => part.text).join('\n');
  let script = '';
  if (text.includes('Save the draft')) script = 'click #8 "Save draft"\n';
  else if (text.includes('Lisbon')) script = 'click #5 "City"\ntype "Lisbon"\n';
  else for await (const piece of makeScriptedBrain('en').think({ text } as Turn, new AbortController().signal)) script += piece;
  return { parts: [`data: ${JSON.stringify({ choices: [{ delta: { content: script } }] })}\n\n`, 'data: [DONE]\n\n'] };
}
