import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { Watcher, type RawEvent } from '../src/core/watcher.ts';

const ESC = 0x1b;
const ENTER = 0x0d;
const CTRL = 0x11;
const ALT = 0x12;
const SHIFT = 0x10;
const WINDOWS = 0x5b;
const SPACE = 0x20;
const A = 0x41;
const CAPS_LOCK = 0x14;
const HAN_ENG = 0x15;
const HANJA = 0x19;

let watcher: Watcher;
let clock = 0;

const press = (vk: number, ours = false) => watcher.feed({ kind: 'key', vk, down: true, ours, at: clock });
const release = (vk: number, ours = false) => watcher.feed({ kind: 'key', vk, down: false, ours, at: clock });
const move = (dx: number, dy: number, ours = false) => watcher.feed({ kind: 'move', dx, dy, ours, at: clock });
/** Arms after the hands have rested, as they have at the start of nearly every run. */
const arm = () => { clock += 1000; assert.equal(watcher.arm(true, clock), true); };

beforeEach(() => {
  clock = 1000;
  watcher = new Watcher();
  watcher.setTalk({ mods: ['ctrl', 'alt'], vk: SPACE });
});

describe('takeover', () => {
  test('nothing counts before the hands start working', () => {
    assert.deepEqual(move(500, 500), []);
    assert.deepEqual(press(A), []);
    assert.deepEqual(watcher.feed({ kind: 'button', down: true, ours: false, at: clock }), []);
  });

  test('our own input never counts, however much of it there is', () => {
    arm();
    const events: RawEvent[] = [
      { kind: 'move', dx: 900, dy: 900, ours: true, at: clock },
      { kind: 'button', down: true, ours: true, at: clock },
      { kind: 'wheel', ours: true, at: clock },
      { kind: 'key', vk: A, down: true, ours: true, at: clock },
      { kind: 'key', vk: ESC, down: true, ours: true, at: clock },
      { kind: 'key', vk: ESC, down: false, ours: true, at: clock },
      { kind: 'key', vk: ESC, down: true, ours: true, at: clock },
    ];
    assert.deepEqual(events.flatMap((event) => watcher.feed(event)), []);
  });

  test('a click, the wheel and a key count at once, and only once', () => {
    for (const event of [
      { kind: 'button', down: true, ours: false, at: 0 },
      { kind: 'wheel', ours: false, at: 0 },
      { kind: 'key', vk: A, down: true, ours: false, at: 0 },
    ] satisfies RawEvent[]) {
      arm();
      assert.equal(watcher.feed({ ...event, at: clock }).length, 1, event.kind);
      assert.deepEqual(move(400, 0), [], 'the second sign adds nothing');
    }
  });

  test('a bumped desk is not a hand on the mouse', () => {
    arm();
    for (let i = 0; i < 200; i++) {
      clock += 100;
      assert.deepEqual(move(i % 2 ? 3 : -3, 1), []);
    }
  });

  test('reaching for the mouse counts within a few reports', () => {
    arm();
    let reports = 0;
    for (;;) {
      clock += 8;
      reports++;
      if (move(6, 4).length > 0) break;
      assert.ok(reports < 10);
    }
    assert.ok(reports <= 4);
  });

  test('the Enter that sent the command does not stop the work it started', () => {
    press(ENTER);
    assert.equal(watcher.arm(true, clock), false, 'waits for the key to come up');
    for (let i = 0; i < 20; i++) { clock += 30; assert.deepEqual(press(ENTER), [], 'auto-repeat'); }
    assert.equal(watcher.settle(clock), false);
    assert.deepEqual(release(ENTER), []);
    clock += 100;
    assert.equal(watcher.settle(clock), false, 'and for the hand to rest');
    clock += 200;
    assert.equal(watcher.settle(clock), true);
    assert.deepEqual(press(ENTER), [{ type: 'takeover', by: 'keyboard' }], 'a new press counts');
  });

  test('a Ctrl that is still held would turn letters into shortcuts, so the work waits', () => {
    press(CTRL);
    watcher.arm(true, clock);
    clock += 5000;
    assert.equal(watcher.settle(clock), false);
    release(CTRL);
    clock += 300;
    assert.equal(watcher.settle(clock), true);
  });

  test('keys that never report their release hold nothing up', () => {
    for (const vk of [CAPS_LOCK, HAN_ENG, HANJA]) {
      press(vk);
      watcher.arm(true, clock);
      clock += 300;
      assert.equal(watcher.settle(clock), true, `key ${vk}`);
      assert.deepEqual(press(vk), [{ type: 'takeover', by: 'keyboard' }], 'a press of the person all the same');
    }
  });

  test('the mouse still leaving the "go on" button does not stop the work', () => {
    watcher.feed({ kind: 'button', down: true, ours: false, at: clock });
    watcher.arm(true, clock);
    for (let i = 0; i < 40; i++) { clock += 10; assert.deepEqual(move(12, 5), []); assert.equal(watcher.settle(clock), false); }
    clock += 260;
    assert.equal(watcher.settle(clock), true);
    clock += 10;
    assert.deepEqual(move(30, 20), [{ type: 'takeover', by: 'mouse' }]);
  });

  test('a mouse that trembles on its pad does not hold the work up', () => {
    watcher.arm(true, clock);
    for (let i = 0; i < 10; i++) { clock += 50; move(1, 0); }
    assert.equal(watcher.settle(clock), true);
  });

  test('a start that was called off does not happen later', () => {
    press(A);
    watcher.arm(true, clock);
    release(A);
    assert.equal(watcher.arm(false, clock), false);
    clock += 5000;
    assert.equal(watcher.settle(clock), false);
  });

  test('Ctrl, Alt or Shift alone waits for the key that follows', () => {
    for (const vk of [CTRL, ALT, SHIFT]) {
      arm();
      assert.deepEqual([...press(vk), ...release(vk), ...press(vk)], []);
      assert.deepEqual(press(A), [{ type: 'takeover', by: 'keyboard' }]);
      release(A); release(vk);
    }
  });

  test('the Windows key opens the Start menu, so it counts by itself', () => {
    arm();
    assert.deepEqual(press(WINDOWS), [{ type: 'takeover', by: 'keyboard' }]);
    release(WINDOWS);
    // As a part of the talk shortcut it could be the beginning of that, until it is let go.
    watcher.setTalk({ mods: ['ctrl', 'win'], vk: SPACE });
    arm();
    assert.deepEqual([...press(WINDOWS), ...press(CTRL)], []);
    assert.deepEqual(press(SPACE), [{ type: 'talk', down: true }]);
    for (const vk of [SPACE, CTRL, WINDOWS]) release(vk);
    arm();
    assert.deepEqual(press(WINDOWS), []);
    assert.deepEqual(release(WINDOWS), [{ type: 'takeover', by: 'keyboard' }]);
  });
});

describe('stop', () => {
  test('Esc twice within a second', () => {
    press(ESC); release(ESC);
    clock += 700;
    assert.deepEqual(press(ESC), [{ type: 'stop' }]);
  });

  test('not when the presses are far apart', () => {
    press(ESC); release(ESC);
    clock += 1400;
    assert.deepEqual(press(ESC), []);
  });

  test('holding Esc is one press', () => {
    press(ESC);
    for (let i = 0; i < 20; i++) { clock += 30; assert.deepEqual(press(ESC), []); }
  });

  test('the first Esc already takes over while the hands work', () => {
    arm();
    assert.deepEqual(press(ESC), [{ type: 'takeover', by: 'keyboard' }]);
    release(ESC);
    clock += 200;
    assert.deepEqual(press(ESC), [{ type: 'stop' }]);
  });
});

describe('the talk shortcut', () => {
  test('is not a takeover, and ends when any part of it is let go', () => {
    for (const first of [SPACE, CTRL, ALT]) {
      arm();
      assert.deepEqual([...press(CTRL), ...press(ALT)], []);
      assert.deepEqual(press(SPACE), [{ type: 'talk', down: true }]);
      assert.deepEqual(press(SPACE), [], 'auto-repeat');
      assert.deepEqual(release(first), [{ type: 'talk', down: false }]);
      for (const vk of [SPACE, CTRL, ALT]) if (vk !== first) assert.deepEqual(release(vk), []);
    }
  });

  test('ends the work at once, before anybody has understood a word', () => {
    arm();
    press(CTRL); press(ALT); press(SPACE);
    assert.equal(watcher.isArmed, false);
    for (const vk of [SPACE, CTRL, ALT]) release(vk);
    clock += 5000;
    assert.equal(watcher.settle(clock), false, 'and it begins again only when it is told to');
  });

  test('needs exactly its own modifiers', () => {
    arm();
    press(CTRL);
    assert.deepEqual(press(SPACE), [{ type: 'takeover', by: 'keyboard' }]);
  });

  test('works while nothing is running', () => {
    press(CTRL); press(ALT);
    assert.deepEqual(press(SPACE), [{ type: 'talk', down: true }]);
  });

  test('reported as a whole, it still needs the hands of the person on its modifiers', () => {
    assert.deepEqual(watcher.talkPressed(clock), [], 'they are still on their way');
    press(CTRL, true); press(ALT, true);
    assert.deepEqual(watcher.talkPressed(clock), [], 'we pressed them, so the microphone stays off');
    press(CTRL); press(ALT);
    assert.deepEqual(watcher.talkPressed(clock), [{ type: 'talk', down: true }]);
    assert.deepEqual(release(SPACE), [{ type: 'talk', down: false }]);
  });

  test('can be changed or switched off', () => {
    watcher.setTalk(null);
    press(CTRL); press(ALT);
    assert.deepEqual(press(SPACE), []);
  });
});

test('a release that got lost can be made up for', () => {
  press(A);
  assert.deepEqual(watcher.holding(), [A]);
  release(A);
  assert.deepEqual(watcher.holding(), []);
});
