import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tryAgain } from '../src/core/again.ts';
import { FakeClock } from './support/fakes.ts';

/** Fails so many times, and then works. */
function failing(times: number): { attempt: () => Promise<string>; at: number[]; clock: FakeClock } {
  const clock = new FakeClock();
  const at: number[] = [];
  const attempt = async (): Promise<string> => {
    at.push(clock.now());
    if (at.length <= times) throw new Error(`failed ${at.length}`);
    return 'there';
  };
  return { attempt, at, clock };
}

test('what works at once is done once', async () => {
  const { attempt, at, clock } = failing(0);
  assert.equal(await tryAgain(attempt, undefined, clock), 'there');
  assert.equal(at.length, 1);
});

test('what fails in passing gets more time before each try', async () => {
  const { attempt, at, clock } = failing(2);
  assert.equal(await tryAgain(attempt, undefined, clock), 'there');
  const [first, second, third] = at as [number, number, number];
  assert.equal(at.length, 3);
  assert.ok(second > first && third - second > second - first, String(at));
});

test('what keeps failing says why, and does not try for ever', async () => {
  const { attempt, at, clock } = failing(9);
  await assert.rejects(tryAgain(attempt, undefined, clock), /failed 3/);
  assert.equal(at.length, 3);
});

test('when another try is of no use, nobody waits for it', async () => {
  const { attempt, at, clock } = failing(9);
  const from = clock.now();
  await assert.rejects(tryAgain(attempt, () => true, clock), /failed 1/);
  assert.deepEqual([at.length, clock.now()], [1, from]);
  // Also when that turns out during the wait.
  const late = failing(9);
  await assert.rejects(tryAgain(late.attempt, () => late.clock.now() > late.at[0]!, late.clock), /failed 1/);
  assert.equal(late.at.length, 1);
});
