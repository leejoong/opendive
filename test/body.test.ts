/** The desktop as a whole, with a made-up Electron. The real one is tried in app.test.ts and in test/windows. */

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { EyesCall, EyesReply } from '../src/body/windows/eyes/eyes.ts';
import { hands } from './support/body.ts';
import { displays, pages, takeItsPlace } from './support/electron.ts';

takeItsPlace();
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return /\/src\/body\/windows\/(?:client|apps)\.ts$/.test(found.url) ? { ...found, url: new URL('./support/body.ts', import.meta.url).href } : found;
  },
});
const { WindowsBody } = await import('../src/body/windows/body.ts');

const PRINT = { cols: 1, rows: 1, luma: Uint8Array.of(7) };
const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

let body: Awaited<ReturnType<typeof WindowsBody.start>>;
/** What the page with the eyes was asked to do. */
let asked: string[];
/** Runs before the page answers. With false it says nothing. */
let first: (call: EyesCall) => boolean | void;

beforeEach(async () => {
  displays.splice(0, Infinity, { id: 1, bounds: { x: 0, y: 0, width: 1000, height: 1000 }, scaleFactor: 1 }, { id: 2, bounds: { x: 1000, y: 0, width: 1000, height: 1000 }, scaleFactor: 1 });
  hands.asked.length = 0;
  hands.answer = (call) => (call === 'windows' ? [] : null);
  asked = [];
  first = () => {};
  mock.timers.enable({ apis: ['setTimeout'] });
  body = await WindowsBody.start({ pace: 'fast', hidden: new Set() });
  const page = pages.at(-1)!;
  page.onSent = (call: EyesCall) => {
    asked.push(call.do);
    if (first(call) === false) return;
    const value = call.do === 'take' ? { picture: null, print: PRINT } : call.do === 'glance' ? PRINT : null;
    queueMicrotask(() => page.say({ id: call.id, value } as unknown as EyesReply));
  };
});
afterEach(async () => {
  mock.timers.reset();
  await body.close();
});

test('the capture ends a while after the last look is over, however long that took', async () => {
  await body.look();
  mock.timers.tick(19_000);
  assert.deepEqual(asked, ['open', 'take']);
  let answer = (): void => {};
  first = ({ id, do: what }) => {
    if (what !== 'glance') return undefined;
    answer = () => pages.at(-1)!.say({ id, value: PRINT });
    return false;
  };
  const glance = body.glance();
  await settle();
  mock.timers.tick(14_000);
  answer();
  await glance;
  mock.timers.tick(19_000);
  assert.deepEqual(asked.splice(0), ['open', 'take', 'glance'], 'a slow answer is no rest');
  mock.timers.tick(1000);
  assert.deepEqual(asked, ['close']);
});

test('the eyes are on the display with the window in front', async () => {
  hands.answer = (call) => (call === 'place' ? { left: 1200, top: 100, right: 1800, bottom: 900 } : null);
  const seen: number[] = [];
  body.onDisplay(({ id }) => seen.push(id));
  await body.wake();
  assert.deepEqual([seen, body.display.id], [[2], 2]);
  assert.deepEqual(hands.asked.at(-1), { call: 'setDisplay', args: [{ left: 1000, top: 0, width: 1000, height: 1000 }] });
});

test('an app may come to the front when it opens, and does not open any more after a stop', async () => {
  hands.asked.length = 0;
  await body.act({ do: 'open', what: 'Notes' });
  assert.deepEqual(hands.asked.map(({ call }) => call), ['makeWay', 'start']);
  hands.answer = (call) => { if (call === 'makeWay') body.letGo(); };
  await assert.rejects(body.act({ do: 'open', what: 'Notes' }), { code: 'paused' });
  assert.deepEqual(hands.asked.map(({ call }) => call), ['makeWay', 'start', 'makeWay', 'letGo']);
});

test('a picture that was taken while the displays changed is taken again', async () => {
  let isFirst = true;
  first = ({ do: what }) => {
    if (what !== 'take' || !isFirst) return;
    isFirst = false;
    displays[0] = { ...displays[0]!, scaleFactor: 1.5 };
  };
  await body.look();
  assert.deepEqual(asked, ['open', 'take', 'take']);
});
