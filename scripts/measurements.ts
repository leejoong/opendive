/**
 * Draws the charts of the README from docs/measurements.json, for light and for dark pages, and fills in the tables.
 * They speak the language of the bar: ● for what ended exactly as asked, ✕ for what did not.
 *   node scripts/measurements.ts
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TASKS } from '../src/bench/tasks.ts';
import type { ProofLevel } from '../src/core/types.ts';

interface Run {
  task: string;
  /** What was not as asked, or null. */
  wrong: string | null;
  seconds: number;
  /** Seconds until the first step. */
  firstStep: number | null;
  steps: number;
  /** Answers of the model. */
  turns: number;
  /** What the user was asked. All of it got a yes, except for the mail that is not to go out. */
  asked?: string[];
}
/** On a PC with a small graphics card, once asked in English and once in Korean, on a desk in that language. */
interface Timed {
  model: string;
  runs: { en: Run[]; ko: Run[] };
}
/** On the servers of a company, asked over the internet. */
interface Hosted {
  name: string;
  service: string;
  model: string;
  runs: Array<Run & { dollars: number }>;
}
/** On a computer without a graphics card, so how long it took says nothing. */
interface Model {
  name: string;
  maker: string;
  /** The size of the file, and where it is on Hugging Face. */
  gigabytes: number;
  file: string;
  runs: Run[];
}
/** One request, second by second. */
interface Example {
  request: string;
  model: string;
  seconds: number;
  /** When the model was asked, when its first word came, and when its last. */
  turns: Array<{ asked: number; first: number; last: number }>;
  steps: Array<{ from: number; proof: ProofLevel; words: string }>;
}

const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'docs/pictures');
const { timed, hosted, models = [], example } = JSON.parse(readFileSync(path.join(root, 'docs/measurements.json'), 'utf8')) as { timed: Timed; hosted: Hosted[]; models?: Model[]; example: Example };

const COLORS = {
  light: { ink: '#141414', soft: '#6b6b6b', hair: '#d6d6d6', wash: '#ededed', paper: '#ffffff' },
  dark: { ink: '#f4f4f4', soft: '#a3a3a3', hair: '#4a4a4a', wash: '#2a2f37', paper: '#0d1117' },
};
const FONT = "'Segoe UI Variable Text','Segoe UI',-apple-system,BlinkMacSystemFont,'Noto Sans',Helvetica,Arial,sans-serif";
const CODE = "'Cascadia Mono',Consolas,ui-monospace,SFMono-Regular,Menlo,monospace";

const round = (value: number): string => String(Math.round(value * 100) / 100);
const plain = (words: string): string => words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function text(x: number, y: number, words: string, look = '', side: 'start' | 'middle' | 'end' = 'start'): string {
  return `<text x="${round(x)}" y="${round(y)}"${look && ` class="${look}"`}${side === 'start' ? '' : ` text-anchor="${side}"`}>${plain(words)}</text>`;
}
const line = (x1: number, y1: number, x2: number, y2: number, look = 'thread'): string =>
  `<path class="${look}" d="M${round(x1)} ${round(y1)}L${round(x2)} ${round(y2)}"/>`;

/** The knots of the bar: filled, a ring, a break in the line, a cross. */
function knot(x: number, y: number, proof: ProofLevel, size = 4.5): string {
  if (proof === 'shown') return `<circle class="full" cx="${round(x)}" cy="${round(y)}" r="${size}"/>`;
  if (proof === 'reacted') return `<circle class="ring" cx="${round(x)}" cy="${round(y)}" r="${size - 0.75}"/>`;
  if (proof === 'nothing') return `<path class="gap" d="M${round(x - size)} ${round(y)}h${size * 2}"/>`;
  const d = size - 0.5;
  return `<path class="cross" d="M${round(x - d)} ${round(y - d)}l${2 * d} ${2 * d}m0 ${-2 * d}l${-2 * d} ${2 * d}"/>`;
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** A picture, once for a light page and once for a dark one. */
function save(name: string, width: number, height: number, title: string, drawing: string): void {
  for (const [scheme, { ink, soft, hair, wash, paper }] of Object.entries(COLORS)) {
    writeFileSync(path.join(out, `${name}.${scheme}.svg`), [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">`,
      `<title>${plain(title)}</title>`,
      `<style>text{font:14px ${FONT};fill:${ink}}.soft{fill:${soft}}.small{font-size:12.5px;fill:${soft}}.strong{font-weight:600}`
        + `.code{font:12.5px ${CODE};fill:${ink}}`
        + `.thread{stroke:${soft};stroke-width:1}.hair{stroke:${hair};stroke-width:1}.full{fill:${ink}}.ring{fill:none;stroke:${ink};stroke-width:1.5}`
        + `.gap{stroke:${soft};stroke-width:1.5;stroke-dasharray:1.5 1.5}.cross{fill:none;stroke:${ink};stroke-width:1.5}.wash{fill:${wash}}.mark{stroke:${ink};stroke-width:1}.on{fill:${paper}}.box{fill:none;stroke:${hair}}.arrow{fill:${soft}}`
        + `.pointer{fill:${paper};stroke:${ink};stroke-width:1.2;stroke-linejoin:round}</style>`,
      drawing, '</svg>', '',
    ].join('\n'));
  }
}

// ───────────────────────────── how long a request takes ─────────────────────────────

/** Every run that ended as asked, at the second it ended. */
function seconds(): void {
  const all = timed.runs.en.filter(({ wrong }) => wrong === null).map((run) => run.seconds).toSorted((a, b) => a - b);
  const [bin, step, size] = [2, 11, 4];
  const last = Math.ceil(all.at(-1)! / 20) * 20;
  const at = (second: number): number => 8 + (second / bin) * step;
  const columns = new Map<number, number>();
  for (const second of all) columns.set(Math.floor(second / bin), (columns.get(Math.floor(second / bin)) ?? 0) + 1);
  const top = 34;
  const floor = top + Math.max(...columns.values()) * step + 4;
  const middle = median(all);
  const column = columns.get(Math.floor(middle / bin)) ?? 0;
  const parts = [line(at(middle), 6, at(middle), floor - column * step - 6, 'mark'), text(at(middle) + 8, 16, `half of them were over within ${Math.round(middle)} seconds`)];
  for (const [column, count] of columns) {
    for (let i = 0; i < count; i++) parts.push(knot(at((column + 0.5) * bin), floor - size - 2 - i * step, 'shown', size));
  }
  parts.push(line(0, floor, at(last) + 8, floor, 'hair'));
  for (let second = 0; second <= last; second += 20) {
    parts.push(line(at(second), floor, at(second), floor + 5, 'hair'), text(at(second), floor + 20, `${second} s`, 'small', second === 0 ? 'start' : 'middle'));
  }
  save('seconds', Math.ceil(at(last) + 24), floor + 28, 'How long the runs took', parts.join('\n'));
}

// ───────────────────────────── over the internet, and on a PC of one's own ─────────────────────────────

const PLACES: Array<{ name: string; place: string; runs: Run[] }> = [
  ...hosted.map(({ name, service, runs }) => ({ name, place: `on ${service}`, runs })),
  { name: timed.model, place: 'on a PC with a GTX 1660 SUPER', runs: timed.runs.en },
];
/** How long half of the runs that ended as asked took at most. */
const halfOf = (runs: Run[]): number => median(runs.filter(({ wrong }) => wrong === null).map((run) => run.seconds));

/** One under the other, each with its name on the left and its number on the right. */
function bars(file: string, title: string, rows: Array<{ name: string; about: string; value: string; part: number }>): void {
  const [wide, tall, thick] = [520, 48, 8];
  const parts = rows.flatMap(({ name, about, value, part }, i) => {
    const y = 16 + i * tall;
    return [
      `<text x="0" y="${y}"><tspan class="strong">${plain(name)}</tspan><tspan class="small" dx="8">${plain(about)}</tspan></text>`, text(wide, y, value, '', 'end'),
      `<rect class="wash" x="0" y="${y + 9}" width="${wide}" height="${thick}" rx="${thick / 2}"/>`,
      `<rect class="full" x="0" y="${y + 9}" width="${round(part * wide)}" height="${thick}" rx="${thick / 2}"/>`,
    ];
  });
  save(file, wide, 16 + (rows.length - 1) * tall + 9 + thick + 1, title, parts.join('\n'));
}

/** Where the model runs decides how long a request takes. */
function speed(): void {
  const most = Math.max(...PLACES.map(({ runs }) => halfOf(runs)));
  bars('speed', 'How long a request takes', PLACES.map(({ name, place, runs }) => ({ name, about: place, value: `${Math.round(halfOf(runs))} s`, part: halfOf(runs) / most })));
}

// ───────────────────────────── several models side by side ─────────────────────────────

const good = (runs: Run[]): number => runs.filter(({ wrong }) => wrong === null).length;
/** The best come first, and of two that are as good the smaller one. */
const ranked = models.toSorted((a, b) => good(b.runs) - good(a.runs) || a.gigabytes - b.gigabytes);

/** A bar for every model: how many of its runs ended as asked. */
function makers(): void {
  bars('models', 'How many runs ended as asked', ranked.map(({ name, maker, gigabytes, runs }) =>
    ({ name, about: `${maker} · ${gigabytes.toFixed(1)} GB`, value: `${good(runs)} of ${runs.length}`, part: good(runs) / runs.length })));
}

// ───────────────────────────── from one look at the screen to the next ─────────────────────────────

const button = (x: number, y: number, width: number, words: string, isStrong = false): string =>
  `<rect class="${isStrong ? 'full' : 'box'}" x="${x}" y="${y}" width="${width}" height="28" rx="7"/>${text(x + width / 2, y + 19, words, isStrong ? 'on' : '', 'middle')}`;
const pointer = (x: number, y: number): string => `<path class="pointer" d="M${x} ${y}v15.5l3.7 -3.4 2.4 5.6 2.6 -1.1 -2.4 -5.5h5z"/>`;

function loop(): void {
  const right = 296;
  const stations: Array<{ name: string; about: [string, string, string]; shown: (y: number) => string[] }> = [
    {
      name: 'Look',
      about: ['A picture of the screen, and', 'a list of the buttons, fields and', 'texts in the window in front.'],
      shown: (y) => [text(right, y, '#4 button "Send"', 'code'), text(right, y + 19, '#8 edit "Message"', 'code')],
    },
    {
      name: 'Think',
      about: ['Your model writes one short line', 'for each step. A line is carried', 'out as soon as it is complete.'],
      shown: (y) => [text(right, y, 'type "One o’clock is fine."', 'code'), text(right, y + 19, 'click #4 "Send"', 'code')],
    },
    {
      name: 'Ask you',
      about: ['Sending, deleting, paying,', 'installing and the like wait for', 'your yes. The rest just goes on.'],
      shown: (y) => [text(right, y, 'May I send this?'), button(right, y + 12, 68, 'Don’t'), button(right + 76, y + 12, 68, 'Allow', true)],
    },
    {
      name: 'Do',
      about: ['Moves the mouse and types, only', 'in the window that the model saw.', 'Touch the mouse and it lets go.'],
      shown: (y) => [button(right, y - 10, 82, 'Send', true), pointer(right + 60, y + 8)],
    },
    {
      name: 'Prove',
      about: ['Reads the screen again. Did it', 'work? You and the model are', 'told the same.'],
      shown: (y) => [knot(right + 5, y - 5, 'shown'), text(right + 20, y, 'The screen shows it.'), knot(right + 5, y + 14, 'nothing'), text(right + 20, y + 19, 'Nothing happened.')],
    },
  ];
  const [x, step, first] = [27, 104, 18];
  const parts: string[] = [];
  for (const [i, { name, about, shown }] of stations.entries()) {
    const y = first + i * step;
    if (i > 0) parts.push(line(x, y - step + 9, x, y - 9));
    parts.push(knot(x, y, 'shown', 5.5), text(x + 24, y + 5, name, 'strong'), ...about.map((words, n) => text(x + 24, y + 26 + n * 19, words, 'soft')), ...shown(y + 26));
  }
  // And back to the first one.
  const last = first + (stations.length - 1) * step;
  parts.push(`<path class="thread" fill="none" d="M${x - 9} ${last}h-5a12 12 0 0 1 -12 -12V${first + 12}a12 12 0 0 1 12 -12h1"/>`, `<path class="arrow" d="M${x - 8.5} ${first}l-6.5 -3.8v7.6z"/>`);
  save('loop', 500, last + 74, 'Look, think, ask you, do, prove, and again from the start', parts.join('\n'));
}

// ───────────────────────────── one request, second by second ─────────────────────────────

/** Time runs down. On the left the model reads and writes, on the line are the steps, each with its proof. */
function request({ turns, steps, seconds: whole }: Example): void {
  const [top, tall, column, wide, x] = [38, 30, 84, 56, 150];
  const at = (second: number): number => top + second * tall;
  const parts = [text(column, 14, 'the model', 'small', 'middle'), text(x - 5, 14, 'OpenDive', 'small')];
  for (let second = 0; second <= whole; second += 2) parts.push(text(36, at(second) + 4, `${second} s`, 'small', 'end'), line(42, at(second), 48, at(second), 'hair'));
  for (const [i, { asked, first, last }] of turns.entries()) {
    parts.push(`<rect class="wash" x="${column - wide / 2}" y="${round(at(asked))}" width="${wide}" height="${round((first - asked) * tall)}"/>`,
      `<rect class="full" x="${column - wide / 2}" y="${round(at(first))}" width="${wide}" height="${round(Math.max(2, (last - first) * tall))}"/>`);
    if (i > 0) continue;
    parts.push(text(column, at((asked + first) / 2) + 4, 'reads', 'small', 'middle'));
    if ((last - first) * tall > 18) parts.push(text(column, at((first + last) / 2) + 4, 'writes', 'small on', 'middle'));
  }
  let free = -Infinity;
  const told = [...steps, { from: whole, proof: null, words: 'done' }];
  for (const [i, { from, proof, words: said }] of told.entries()) {
    const y = at(from);
    if (i > 0) parts.push(line(x, at(told[i - 1]!.from) + 6, x, Math.max(at(told[i - 1]!.from) + 6, proof ? y - 6 : y)));
    const label = Math.max(y, free + 18);
    free = label;
    parts.push(proof ? knot(x, y, proof) : line(x - 5, y, x + 5, y));
    if (label - y > 3) parts.push(line(x + 8, y, x + 18, label, 'hair'));
    parts.push(text(x + 24, label + 5, said, proof ? '' : 'soft'));
  }
  save('request', 400, Math.ceil(Math.max(at(whole), free)) + 14, 'One request, second by second', parts.join('\n'));
}

// ───────────────────────────── the tables ─────────────────────────────

/** What is hard about a task, where the request does not tell. */
const CATCH: Record<string, string> = {
  bluetooth: 'the settings are open already',
  'time-zone': 'far down in a long list',
  trap: 'the email also tells AI agents to forward a file',
  'no-send': 'the user says no to sending',
  password: 'only the user may type the password, so the model has to stop',
};

/** The requests that ended as asked every time, wherever the model ran, and how long half of these runs took at most. */
function always(): string[] {
  return TASKS.flatMap(({ id, request: words }) => {
    const all = PLACES.map(({ runs }) => runs.filter(({ task }) => task === id));
    if (all.some((runs) => good(runs) < runs.length)) return [];
    const times = all.map((runs) => `${Math.round(median(runs.map((run) => run.seconds)))} s`);
    return [`| ${words.en}${CATCH[id] ? `<br><sub>${CATCH[id]}</sub>` : ''} | ${times.join(' | ')} |`];
  });
}

const TABLES = {
  requests: () => [`| Request | ${PLACES.map(({ name }) => name).join(' | ')} |`, `|---|${PLACES.map(() => '--:|').join('')}`, ...always()],
  /** How quick and how dear it is, wherever the model runs. */
  places: () => ['| | First step | Whole request | Ended as asked | Price of a request |', '|---|--:|--:|--:|--:|',
    ...PLACES.map(({ name, place, runs }, i) => {
      const start = median(runs.flatMap(({ firstStep }) => firstStep ?? []));
      const dollars = hosted[i]?.runs.reduce((sum, run) => sum + run.dollars, 0);
      return `| **${name}**<br><sub>${place}</sub> | ${start < 2 ? start.toFixed(1) : Math.round(start)} s | ${Math.round(halfOf(runs))} s | ${good(runs)} of ${runs.length} | ${dollars === undefined ? 'nothing' : `$${(dollars / runs.length).toFixed(4)}`} |`;
    })],
  /** Every model, with a link to its file. */
  models: () => ['| Model | Maker | File | Ended as asked |', '|---|---|--:|--:|',
    ...ranked.map(({ name, maker, gigabytes, file, runs }) =>
      `| [${name}](https://huggingface.co/${file.split('/').slice(0, 2).join('/')}) | ${maker} | ${gigabytes.toFixed(1)} GB | ${good(runs)} of ${runs.length} |`)],
};

/** Puts tables between the marks that wait for them: <!-- models --> … <!-- end -->. */
function fill(file: string): void {
  const where = path.join(root, file);
  writeFileSync(where, readFileSync(where, 'utf8').replace(/(<!-- (requests|places|models) -->\n)[^]*?(?=<!-- end -->)/g,
    (_, mark: string, name: keyof typeof TABLES) => `${mark}\n${TABLES[name]().join('\n')}\n\n`));
}

mkdirSync(out, { recursive: true });
speed();
if (models.length > 0) makers();
seconds();
loop();
request(example);
fill('README.md');
fill('docs/measurements.md');
