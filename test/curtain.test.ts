import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Curtain } from '../src/body/windows/curtain.ts';
import type { Box } from '../src/core/types.ts';

type Window = Awaited<ReturnType<ConstructorParameters<typeof Curtain>[0]['windows']>>[number];

const window = (left: number, top: number, right: number, bottom: number, more: Partial<Window> = {}): Window => ({ left, top, right, bottom, opaque: true, shows: [], ...more });
const secret = { shows: ['bank.exe'] };

/** Front to back. */
let windows: Window[];
let covers: Box[][];
let curtain: Curtain;

beforeEach(() => {
  windows = [];
  covers = [];
  curtain = new Curtain({ windows: async () => windows, area: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) });
  curtain.needed = true;
});
afterEach(() => curtain.down());

/** Takes a picture. While that is done, something may happen. */
const take = (happens: () => void = () => {}): Promise<{ taken: string; covered: string[] }> =>
  curtain.take(async (cover) => { covers.push(cover); happens(); return 'picture'; });

describe('a hidden app', () => {
  test('is covered where it can be seen, and only there', async () => {
    windows = [window(500, 0, 1000, 1000), window(400, 200, 800, 400, secret)];
    assert.deepEqual(await take(), { taken: 'picture', covered: ['bank.exe'] });
    assert.deepEqual(covers.flat(), [{ x: 0.4, y: 0.2, w: 0.1, h: 0.2 }]);
  });

  test('that lies behind something else is not even mentioned', async () => {
    windows = [window(0, 0, 1000, 1000), window(400, 200, 800, 400, secret)];
    assert.deepEqual(await take(), { taken: 'picture', covered: [] });
    assert.deepEqual(covers, [[]]);
  });

  test('is seen through a window of glass', async () => {
    windows = [window(0, 0, 1000, 1000, { opaque: false }), window(0, 0, 100, 100, secret)];
    assert.deepEqual((await take()).covered, ['bank.exe']);
  });

  test('that was closed a moment ago is still covered, because it fades away', async () => {
    curtain.up();
    windows = [window(0, 0, 100, 100, secret)];
    await sleep(300);
    windows = [];
    await take();
    assert.deepEqual(covers.at(-1)![0], { x: 0, y: 0, w: 0.1, h: 0.1 });
    await sleep(700);
    await take();
    assert.deepEqual(covers.at(-1), []);
  });

  test('that moves while the picture is taken makes that picture worthless', async () => {
    windows = [window(0, 0, 100, 100, secret)];
    let moves = 2;
    const { covered } = await take(() => { if (moves-- > 0) windows = [window(moves * 100, 0, moves * 100 + 100, 100, secret)]; });
    assert.deepEqual([covered, covers.length], [['bank.exe'], 3]);
  });

  test('that never stands still leaves nothing to be seen', async () => {
    windows = [window(0, 0, 100, 100, secret)];
    let at = 0;
    const { covered } = await take(() => { at += 10; windows = [window(at, 0, at + 100, 100, secret)]; });
    assert.deepEqual([covered, covers.at(-1)], [['bank.exe'], [{ x: 0, y: 0, w: 1, h: 1 }]]);
  });
});

test('without one, no time is lost', async () => {
  curtain.needed = false;
  curtain = new Curtain({ windows: async () => assert.fail('nobody needs to look'), area: () => assert.fail('nobody needs to look') });
  assert.deepEqual(await take(), { taken: 'picture', covered: [] });
  assert.deepEqual(covers, [[]]);
});
