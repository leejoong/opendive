/** The app's side of the eyes. The page that really looks is tried in app.test.ts and in test/windows. */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import type { Display } from 'electron';
import type { EyesCall, EyesReply } from '../src/body/windows/eyes/eyes.ts';
import { pages, screen, screens, takeItsPlace, type FakePage } from './support/electron.ts';

takeItsPlace();
const { Eyes } = await import('../src/body/windows/eyes/eyes.ts');

const left = { id: 1 } as Display;
const right = { id: 2 } as Display;
const PRINT = { cols: 1, rows: 1, luma: Uint8Array.of(7) };

let eyes: InstanceType<typeof Eyes>;
let page: FakePage;
/** What the page was asked to do. */
let asked: string[];
/** What it does instead of its duty. An error is its answer, and with null it says nothing. */
let instead: (call: EyesCall) => string | null | undefined;

beforeEach(() => {
  screens.splice(0, Infinity, { display_id: '1' }, { display_id: '2' });
  eyes = new Eyes();
  page = pages.at(-1)!;
  asked = [];
  instead = () => undefined;
  let isOpen = false;
  page.onSent = (call: EyesCall) => {
    asked.push(call.do);
    const trouble = instead(call);
    if (trouble === null) return;
    if (call.do === 'open') isOpen = trouble === undefined;
    if (call.do === 'close') isOpen = false;
    const error = trouble ?? (isOpen || call.do === 'close' ? undefined : 'the capture is not running');
    const value = error !== undefined || call.do === 'open' || call.do === 'close' ? null : PRINT;
    queueMicrotask(() => page.say({ id: call.id, value, ...(error === undefined ? {} : { error }) } satisfies EyesReply));
  };
});

afterEach(() => eyes.close());

const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

describe('the capture of a display', () => {
  test('is opened once, and stays open', async () => {
    await Promise.all([eyes.watch(left), eyes.watch(left)]);
    assert.deepEqual([await eyes.glance(left), await eyes.glance(left)], [PRINT, PRINT]);
    assert.deepEqual(asked, ['open', 'glance', 'glance']);
  });

  test('is another one for another display', async () => {
    await eyes.glance(left);
    await eyes.glance(right);
    assert.deepEqual(asked, ['open', 'glance', 'open', 'glance']);
  });

  test('that ended by itself is opened again', async () => {
    await eyes.glance(left);
    let isFirst = true;
    instead = ({ do: what }) => { if (what === 'glance' && isFirst) { isFirst = false; return 'the capture is not running'; } return undefined; };
    assert.deepEqual(await eyes.glance(left), PRINT);
    assert.deepEqual(asked, ['open', 'glance', 'glance', 'open', 'glance']);
  });

  test('that cannot be opened is tried twice, and again the next time', async () => {
    instead = ({ do: what }) => (what === 'open' ? 'no such display' : undefined);
    await assert.rejects(eyes.watch(left), /no such display/);
    assert.deepEqual(asked, ['open', 'open']);
    instead = () => undefined;
    assert.deepEqual(await eyes.glance(left), PRINT);
  });

  test('of a page that hangs is not waited for: the page is ended, and asked again', async () => {
    await eyes.glance(left);
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      for (const mute of ['glance', 'open'] as const) {
        asked = [];
        let isFirst = true;
        if (mute === 'open') await eyes.rest();
        instead = ({ do: what }) => { if (what === mute && isFirst) { isFirst = false; return null; } return undefined; };
        const seen = eyes.glance(left);
        await settle();
        mock.timers.tick(14_000);
        await settle();
        assert.equal(page.window.log.length, 0, 'a slow one is given its time');
        mock.timers.tick(1000);
        assert.deepEqual(await seen, PRINT);
        assert.deepEqual(asked, mute === 'glance' ? ['glance', 'open', 'glance'] : ['close', 'open', 'open', 'glance']);
        assert.deepEqual(page.window.log.splice(0), ['ended']);
      }
      // Nobody waits any more, so nothing is ended later.
      mock.timers.tick(60_000);
      assert.equal(page.window.log.length, 0);
    } finally {
      mock.timers.reset();
    }
  });

  test('of a new page is not ended because somebody had begun to wait for the old one', async () => {
    await eyes.glance(left);
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let mute = 2;
      instead = ({ do: what }) => (what === 'glance' && mute-- > 0 ? null : undefined);
      const first = eyes.glance(left);
      await settle();
      mock.timers.tick(8000);
      const second = eyes.glance(left);
      await settle();
      mock.timers.tick(7000);
      assert.deepEqual([await first, await second], [PRINT, PRINT]);
      assert.deepEqual(page.window.log.splice(0), ['ended']);
      mock.timers.tick(60_000);
      assert.deepEqual(page.window.log, []);
    } finally {
      mock.timers.reset();
    }
  });

  test('is not begun when nobody can say which screen it would show', async () => {
    screens.splice(0, Infinity, { display_id: '' }, { display_id: '' });
    screen.emit('display-added');
    await assert.rejects(eyes.glance(left), /which screen belongs to which display/);
    assert.deepEqual(asked, []);
    screens.pop();
    screen.emit('display-removed');
    assert.deepEqual(await eyes.glance(left), PRINT, 'there is only one it can be');
  });

  test('is not left running when nobody looks any more', async () => {
    await eyes.glance(left);
    await eyes.rest();
    await eyes.rest();
    assert.deepEqual(asked, ['open', 'glance', 'close']);
  });
});

describe('a change of the displays', () => {
  test('ends the capture, because it may show another one now', async () => {
    await eyes.glance(left);
    screen.emit('display-removed');
    await settle();
    await eyes.glance(right);
    assert.deepEqual(asked, ['open', 'glance', 'close', 'open', 'glance']);
  });

  test('in the middle of the opening costs a second one, and no failure', async () => {
    let isFirst = true;
    instead = ({ do: what }) => {
      if (what !== 'open' || !isFirst) return undefined;
      isFirst = false;
      screen.emit('display-added');
      return 'the capture was closed before it began';
    };
    await eyes.watch(left);
    assert.deepEqual(await eyes.glance(left), PRINT);
  });

  test('and then another one, and one more, are none either, as long as they come to an end', async (t) => {
    let changes = 6;
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    instead = ({ do: what }) => {
      if (what !== 'open' || changes-- <= 0) return undefined;
      now += 1500;
      screen.emit('display-metrics-changed');
      return 'the capture was closed before it began';
    };
    assert.deepEqual(await eyes.glance(left), PRINT);
    await eyes.rest();
    changes = Infinity;
    await assert.rejects(eyes.glance(left), /closed before it began/);
  });

  test('is of no interest to eyes that are closed for good', async () => {
    const before = screen.listenerCount('display-added');
    eyes.close();
    assert.equal(screen.listenerCount('display-added'), before - 1);
    await assert.rejects(eyes.glance(left));
  });
});
