import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { amountIn, isAmount, slide } from '../src/core/slider.ts';
import type { Proof } from '../src/core/types.ts';
import { FakeBody, FakeClock, type Thing } from './support/fakes.ts';

let clock: FakeClock;
let body: FakeBody;
let slider: Thing;

/** A slider that goes from 0 to 100, by `step` with every press, and tells where it stands in its own words. */
function put(at: number, step: number, words: (at: number) => string = String): void {
  slider = { role: 'slider', name: 'Volume', x: 0.5, y: 0.5, value: words(at) };
  body.things = [slider];
  body.focus = slider;
  let now = at;
  body.beforeDeed = (deed) => {
    if (deed.do !== 'press') return;
    now = Math.min(100, Math.max(0, now + (deed.keys[0] === 'right' ? step : -step)));
    // Programs take a moment.
    void clock.sleep(40).then(() => { slider.value = words(now); });
  };
}

beforeEach(() => {
  clock = new FakeClock();
  body = new FakeBody(clock);
  body.armed = true;
});

const set = (typed: string): Promise<Proof> => slide(typed, { body, clock, signal: new AbortController().signal });

describe('a slider goes to a number', () => {
  for (const [at, step, typed, presses] of [[60, 5, '30', 6], [60, 1, '30', 30], [10, 2, '80%', 35], [0, 10, '100', 10]] as const) {
    test(`from ${at} to ${typed}, ${step} at a time`, async () => {
      put(at, step, (n) => `${n}%`);
      const wanted = Number.parseInt(typed, 10);
      assert.deepEqual(await set(typed), { level: 'shown', detail: `the slider "Volume" is now at "${wanted}"` });
      assert.equal(slider.value, `${wanted}%`);
      assert.equal(body.deeds.length, presses, 'not one press too many');
    });
  }

  test('to the nearest place, when it cannot stand at that number', async () => {
    put(60, 5);
    assert.deepEqual(await set('32'), { level: 'reacted', detail: 'the slider "Volume" is now at "30"; 32 lies between two of its steps' });
  });

  test('unless another window comes to the front, which gets none of the keys', async () => {
    put(0, 1);
    const act = body.act.bind(body);
    body.act = async (deed) => { await act(deed); if (body.deeds.length === 11) body.app = 'mail.exe'; };
    await assert.rejects(set('60'), /another window came to the front/);
    assert.equal(body.deeds.length, 11);
  });

  test('and not past its end', async () => {
    put(90, 5);
    assert.deepEqual(await set('120'), { level: 'reacted', detail: 'the slider "Volume" is now at "100" and goes no further' });
    assert.ok(body.deeds.length < 30);
  });

  test('also when its arrow keys work the other way round', async () => {
    put(60, -5);
    assert.equal((await set('30')).level, 'shown');
    assert.equal(slider.value, '30');
  });

  test('and is left alone where it stands there already', async () => {
    put(30, 5);
    assert.deepEqual(await set('30'), { level: 'shown', detail: 'the slider "Volume" stands at "30" already', idle: true });
    assert.equal(body.deeds.length, 0);
  });

  test('but not when the number counts something else than the slider does', async () => {
    // It says 0.4 and means 40 percent. Pressing on would make it as loud as it goes.
    put(40, 1, (n) => String(n / 100));
    const { level, detail } = await set('90');
    assert.equal(level, 'reacted');
    assert.match(detail, /is now at "0\.41"; one press of an arrow key moves it by no more than 0\.01/);
    assert.equal(body.deeds.length, 1);
  });

  test('or when it does not move, or does not say where it stands', async () => {
    put(60, 0);
    assert.deepEqual(await set('30'), { level: 'nothing', detail: 'the arrow keys do not move the slider "Volume"; it stands at "60"' });
    put(60, 5, () => 'loud');
    assert.equal((await set('30')).level, 'failed');
    assert.equal(body.deeds.length, 1);
  });

  test('and stops at once when the person takes over', async () => {
    put(0, 1);
    const stop = new AbortController();
    const move = body.beforeDeed!;
    body.beforeDeed = async (deed) => { await move(deed); if (body.deeds.length === 9) stop.abort(new Error('enough')); };
    await assert.rejects(slide('100', { body, clock, signal: stop.signal }), /enough/);
    assert.equal(body.deeds.length, 10);
  });
});

test('what is an amount, and what is not', () => {
  for (const typed of ['30', ' 30 ', '30%', '30 %', '0.5', '-5', '12,5']) assert.equal(isAmount(typed), true, typed);
  for (const typed of ['', '30 to 40', '1:30', 'loud', '30\n40', '30px']) assert.equal(isAmount(typed), false, typed);
  for (const [text, amount] of [['60', 60], ['60%', 60], ['볼륨 60', 60], ['12,5 dB', 12.5], ['-3', -3], ['1:30', null], ['3 of 5', null], ['', null], [undefined, null]] as const) assert.equal(amountIn(text), amount, text);
});
