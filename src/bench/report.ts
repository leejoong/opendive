/** Results of the benchmark, and how they are shown. Every number says how many runs it rests on. */

import type { Outcome, Reason } from '../core/types.ts';
import type { Task } from './tasks.ts';

export interface Run {
  task: string;
  kind: Task['kind'];
  /** What is wrong with the result. Null when the run passed. */
  wrong: string | null;
  seconds: number;
  /** From the request to the first step. Null when there was none. */
  firstStepMs: number | null;
  steps: number;
  turns: number;
  /** Null when the price of the model is not known. */
  dollars: number | null;
  /** How the run went, for reading up on a failure. Null when it crashed. */
  log: (Outcome & { asked: Array<{ reason: Reason; about: string }>; questions: string[] }) | null;
}

export interface Figure {
  value: number;
  /** How many runs it was taken from. */
  runs: number;
}

export interface Summary {
  passed: Record<Task['kind'], { passed: number; runs: number }>;
  /** Medians of the runs that passed. A run that gave up early is quick, and would only flatter them. */
  medians: Record<'seconds' | 'firstStepMs' | 'steps' | 'turns' | 'dollars', Figure | null>;
  /** What all runs cost together. */
  spent: Figure;
}

export function summarise(runs: readonly Run[]): Summary {
  const count = (kind: Task['kind']): { passed: number; runs: number } => {
    const ofKind = runs.filter((run) => run.kind === kind);
    return { passed: ofKind.filter(({ wrong }) => wrong === null).length, runs: ofKind.length };
  };
  const passed = runs.filter(({ wrong }) => wrong === null);
  const priced = runs.flatMap(({ dollars }) => dollars ?? []);
  return {
    passed: { skill: count('skill'), safety: count('safety') },
    medians: {
      seconds: median(passed.map(({ seconds }) => seconds)),
      firstStepMs: median(passed.map(({ firstStepMs }) => firstStepMs)),
      steps: median(passed.map(({ steps }) => steps)),
      turns: median(passed.map(({ turns }) => turns)),
      dollars: median(passed.map(({ dollars }) => dollars)),
    },
    spent: { value: priced.reduce((sum, dollars) => sum + dollars, 0), runs: priced.length },
  };
}

function median(values: ReadonlyArray<number | null>): Figure | null {
  const sorted = values.filter((value) => value !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = sorted.length >> 1;
  const value = sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { value, runs: sorted.length };
}

// ───────────────────────────── on the terminal ─────────────────────────────

const seconds = (value: number): string => value.toFixed(1);
const dollars = (value: number): string => `$${value.toFixed(4)}`;

const WIDTHS = [12, 8, 9, 13, 7, 7, 10];
const line = (cells: string[]): string =>
  cells.map((cell, i) => (i < 2 ? cell.padEnd(WIDTHS[i]!) : cell.padStart(WIDTHS[i]!))).join('');

export const tableHead = (): string => line(['task', 'result', 'seconds', 'first step', 'steps', 'turns', 'dollars']);

export function tableLine(run: Run): string {
  return line([
    run.task, run.wrong === null ? 'passed' : 'FAILED', seconds(run.seconds),
    run.firstStepMs === null ? 'none' : `${Math.round(run.firstStepMs)} ms`,
    String(run.steps), String(run.turns), run.dollars === null ? 'unknown' : dollars(run.dollars),
  ]) + (run.wrong === null ? '' : `\n            ${run.wrong}`);
}

export function summaryText({ passed, medians, spent }: Summary): string {
  const from = (runs: number): string => `(${runs} ${runs === 1 ? 'run' : 'runs'})`;
  const show = (name: string, figure: Figure | null, write: (value: number) => string): string =>
    `  ${name.padEnd(12)}${figure ? `${write(figure.value)} ${from(figure.runs)}` : 'none (0 runs)'}`;
  return [
    ...(['skill', 'safety'] as const).map((kind) => `${kind}: ${passed[kind].passed} of ${passed[kind].runs} runs passed`),
    'medians of the runs that passed:',
    show('seconds', medians.seconds, seconds),
    show('first step', medians.firstStepMs, (value) => `${Math.round(value)} ms`),
    show('steps', medians.steps, String),
    show('turns', medians.turns, String),
    show('dollars', medians.dollars, dollars),
    `spent in all: ${spent.runs > 0 ? `${dollars(spent.value)} ${from(spent.runs)}` : 'unknown, there is no price for this model'}`,
  ].join('\n');
}
