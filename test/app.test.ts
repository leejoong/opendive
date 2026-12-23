/** The whole app from the first letter to "Quit", on the practice desk. No window of it ever appears. */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import type { Settings } from '../src/app/store.ts';
import { demoRequests, makeScriptedBrain } from '../src/brains/scripted.ts';
import type { Turn } from '../src/core/types.ts';
import type { DeskState } from '../src/ui/practice/world.ts';
import { BoxedApp } from './support/app.ts';
import { cannotOpen } from './support/practice.ts';
import { complaint, FakeService, type Asked, type Reply } from './support/service.ts';

const { move, note, reply } = demoRequests('en');
const onTheDesk = (app: BoxedApp): Promise<DeskState> => app.page('practice', 'desk.state()');
const start = (context: TestContext, settings: Partial<Settings> = {}, ...flags: string[]): BoxedApp =>
  new BoxedApp(context, { language: 'en', ...settings }, '--practice', ...flags);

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
      await app.until('settings', '#who-sees', /stay on this computer/);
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
      await app.until('settings', '#who-sees', /stay on this computer/);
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
