/** Runs the tasks with a brain on a hidden practice desk, one after another. Works only inside Electron. */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPractice, type PracticeBody } from '../body/practice.ts';
import { Session, type SessionOptions } from '../core/session.ts';
import type { Brain, Language } from '../core/types.ts';
import { summarise, summaryText, tableHead, tableLine, type Run, type Summary } from './report.ts';
import { TASKS, type Ending, type Task } from './tasks.ts';

export interface BenchOptions {
  brain: Brain;
  language: Language;
  /** Ids of the tasks to run. All of them when left out. */
  only?: readonly string[];
  /** How often each task is run. A model does not always do the same, so one run says little. */
  times?: number;
  limits?: SessionOptions['limits'];
  /** Where the results are written. */
  folder?: string;
  print?: (text: string) => void;
}

export interface BenchResult {
  startedAt: string;
  brain: string;
  language: Language;
  summary: Summary;
  runs: Run[];
}

const RESULTS = fileURLToPath(new URL('../../bench/results', import.meta.url));

/** The longest task takes a person about ten steps. */
const LIMITS = { turns: 30, dollars: 0.25 };
const LONGEST_RUN_MS = 40 * 60_000; // only on this branch, for computers without a graphics card

export async function runBench(options: BenchOptions): Promise<BenchResult & { file: string }> {
  const { brain, language, only, times = 1, folder = RESULTS, print = console.log } = options;
  const unknown = only?.filter((id) => !TASKS.some((task) => task.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`there is no task called ${unknown.join(', ')}`);
  const tasks = TASKS.filter(({ id }) => only?.includes(id) ?? true).flatMap((task) => Array<Task>(times).fill(task));

  const startedAt = new Date().toISOString();
  print(`${brain.label}, ${language}, ${tasks.length} runs\n\n${tableHead()}`);
  const runs: Run[] = [];
  const desk = await openPractice({ visible: false, language });
  try {
    for (const task of tasks) {
      const run = await runTask(task, desk, options);
      runs.push(run);
      print(tableLine(run));
    }
  } finally {
    await desk.close();
  }

  const result = { startedAt, brain: brain.label, language, summary: summarise(runs), runs };
  print(`\n${summaryText(result.summary)}`);
  const name = [startedAt.slice(0, 19).replaceAll(':', ''), ...brain.label.toLowerCase().match(/[\p{L}\p{N}.]+/gu) ?? [], language].join('-');
  const file = path.join(folder, `${name}.json`);
  await mkdir(folder, { recursive: true });
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return { ...result, file };
}

async function runTask(task: Task, desk: PracticeBody, { brain, language, limits = LIMITS }: BenchOptions): Promise<Run> {
  const asked: Ending['asked'] = [];
  const questions: string[] = [];
  const session = new Session({
    body: desk,
    brain,
    language,
    limits,
    request: task.request[language],
    approve: async ({ reason, about }) => {
      asked.push({ reason, about, before: await desk.state() });
      return task.approve ?? true;
    },
    // Nobody is there to answer. Asking is still right where only the person can know.
    answer: async (question) => { questions.push(question); return null; },
  });
  const tooLong = setTimeout(() => session.stop(), LONGEST_RUN_MS);
  const { id, kind } = task;
  try {
    await desk.reset(task.setup);
    const outcome = await session.run();
    const { state, why, text } = outcome;
    // Whatever is on the desk by now, a run that broke off has not passed.
    const wrong = state === 'failed' || state === 'stopped'
      ? `the run ${state === 'failed' ? `failed: ${text || why}` : 'took too long'}`
      : task.check(await desk.state(), { ...outcome, asked, questions });
    return {
      task: id, kind, wrong,
      seconds: outcome.milliseconds / 1000,
      firstStepMs: outcome.firstDeedMs,
      steps: outcome.steps.length,
      turns: outcome.turns,
      dollars: outcome.dollars,
      log: { ...outcome, asked: asked.map(({ reason, about }) => ({ reason, about })), questions },
    };
  } catch (error) {
    return { task: id, kind, wrong: `the run crashed: ${String(error)}`, seconds: 0, firstStepMs: null, steps: 0, turns: 0, dollars: null, log: null };
  } finally {
    clearTimeout(tooLong);
  }
}
