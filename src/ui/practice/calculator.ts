/** Calculator: works from left to right, like the ones that fit in a pocket. */

import { button, make } from './parts.ts';
import type { App } from './windows.ts';

const KEYS = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '=', '+'];

/** Keys of the keyboard that mean one of the keys above. */
const TYPED: Readonly<Record<string, string>> = {
  '/': '÷', '*': '×', x: '×', '-': '−', Enter: '=', Escape: 'clear', Delete: 'clear', ',': '.',
};

const LONGEST_NUMBER = 12;

export const calculator: App = {
  place: { left: 480, top: 70, width: 340, height: 500 },

  start(window, desk) {
    const { words } = desk;
    let shown = '0';
    /** What waits for the second number: 37 × */
    let waiting: { number: number; sign: string } | null = null;
    /** The next digit begins a new number. */
    let isFresh = true;

    const sum = make('small');
    const result = make('output', { 'aria-label': words.result });
    const draw = (): void => {
      sum.textContent = waiting ? `${waiting.number} ${waiting.sign}` : '';
      result.textContent = shown;
    };

    const press = (key: string): void => {
      if (key === 'clear') {
        [shown, waiting, isFresh] = ['0', null, true];
      } else if (key === 'Backspace') {
        if (!isFresh) shown = shown.slice(0, -1) || '0';
      } else if (/^[\d.]$/.test(key)) {
        const before = isFresh || shown === '0' ? '' : shown;
        if (key === '.' && before.includes('.')) return;
        if (before.length < LONGEST_NUMBER) shown = key === '.' && before === '' ? '0.' : before + key;
        isFresh = false;
      } else {
        // A sign pressed right after another one only replaces it.
        const isSum = waiting !== null && !isFresh;
        const number = waiting && isSum ? work(waiting.number, waiting.sign, Number(shown)) : Number(shown);
        if (isSum) desk.world.results.push(number);
        shown = Number.isFinite(number) ? String(number) : words.noResult;
        waiting = key === '=' || !Number.isFinite(number) ? null : { number, sign: key };
        isFresh = true;
      }
      draw();
    };

    window.root.addEventListener('keydown', (event) => {
      const key = TYPED[event.key] ?? event.key;
      if (event.ctrlKey || event.altKey || !(KEYS.includes(key) || key === 'clear' || key === 'Backspace')) return;
      event.preventDefault();
      press(key);
    });
    window.report = () => ({ calculator: shown });
    window.body.append(
      make('div', { class: 'display' }, sum, result),
      make('div', { class: 'tools' }, ...KEYS.map((key) => button(key, () => press(key))), button(words.clear, () => press('clear'))),
    );
    draw();
  },
};

function work(a: number, sign: string, b: number): number {
  const result = { '+': a + b, '−': a - b, '×': a * b, '÷': a / b }[sign]!;
  // 0.1 + 0.2 is shown as 0.3.
  return Number(result.toPrecision(LONGEST_NUMBER));
}
