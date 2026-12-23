import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circleAtEnd, roundBefore, roundFrom, type Done } from '../src/core/rounds.ts';

const NOTE = 'edit "Note text"';

/** Carries the lines out until one is held back, and says how many it were. */
function until(lines: string[], fieldOf: (n: number) => string | null = () => NOTE, isCounted = false): number {
  const done: Done[] = [];
  for (const line of lines) {
    if (roundBefore(done, line)) break;
    const kind = line.split(' ')[0]!;
    done.push({ line, kind, field: kind === 'type' ? fieldOf(done.length) : null, isCounted });
  }
  return done.length;
}
const times = (n: number, ...lines: string[]): string[] => Array.from({ length: n }, () => lines).flat();

test('the same few steps are held back when they come for the third time in a row', () => {
  // As a small model wrote it, fourteen times, into a note that had nothing to do with it.
  assert.equal(until(times(14, 'click "Note text"', 'type "Mina"', 'press enter')), 6);
  assert.equal(until(times(14, 'type "Mina"', 'press enter')), 4);
  assert.equal(until(times(14, 'type "Mina"')), 2);
  assert.equal(until(times(14, 'click "Desk lamp"', 'click "Add to basket"')), 4);
  assert.equal(until(['open "Notes"', ...times(9, 'click "New"', 'press enter')]), 5);
  assert.deepEqual(roundBefore([{ line: 'type "a"', kind: 'type', field: NOTE }, { line: 'type "a"', kind: 'type', field: NOTE }], 'type "a"'), { length: 1, times: 2 });
});

test('a round is found where it begins, with its number', () => {
  const found = (text: string, at = 0) => Object.values(roundFrom([...text], at));
  assert.deepEqual([found('abcd'), found('aaab'), found('ababab'), found('xabcabc', 1), found('abab', 3), found('aabaab')], [[1, 1], [1, 3], [2, 3], [3, 2], [1, 1], [3, 2]]);
  const circle = (text: string) => circleAtEnd([...text]).join('');
  assert.deepEqual([circle('mimnmnm'), circle('abcabc'), circle('aaaa'), circle('ababc'), circle('ab'), circle('')], ['nm', 'abc', '', '', '', '']);
});

test('one line that is written on and on is held back too, unless a number behind it asked for that many', () => {
  // Ninety times, by a small model, below a mail that was finished.
  assert.equal(until([...times(1, 'type "Bye"'), ...times(90, 'press enter')]), 4);
  assert.equal(until(times(90, 'press down')), 12);
  assert.equal(until(times(30, 'press enter'), undefined, true), 30);
  const twenty = times(20, 'press down').map((line) => ({ line, kind: 'press', field: null, isCounted: true }));
  assert.equal(roundBefore(twenty, 'press down'), null);
  assert.deepEqual(roundBefore(times(12, 'press down').map((line) => ({ line, kind: 'press', field: null })), 'press down'), { length: 1, times: 12 });
});

test('what people do many times in a row goes on', () => {
  for (const lines of [
    times(12, 'click "+"'), times(12, 'press down'), times(12, 'press tab', 'press space'), times(12, 'scroll down 5', 'wait 300'),
    ['1', '2', '3', '4', '5', '6'].flatMap((n) => [`click "Row ${n}"`, 'press delete']),
    [...times(2, 'click "Bold"', 'type "x"'), 'click "Save"'],
  ]) assert.equal(until(lines), lines.length, lines.slice(0, 3).join(', '));
  // Down a column, every cell is another field. And a calculator does not say where its digits go.
  assert.equal(until(times(9, 'type "0"', 'press enter'), (n) => `cell A${n}`), 18);
  assert.equal(until(times(9, 'type "7"', 'press *'), () => null), 18);
});
