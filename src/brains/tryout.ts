/**
 * A short test for a model nobody has told us about: does it answer in our
 * script, does it see, does it count in pixels or in thousandths, does it hit
 * what it should press, and does it call something done that is not? It is
 * asked with the very words OpenDive uses later, because anything else would
 * test something else.
 */

import { aim } from '../core/aim.ts';
import { buildTurn, type Entry } from '../core/prompt.ts';
import { ScriptReader } from '../core/script.ts';
import { ServiceError, type Brain, type Element, type Frame, type Measure, type Picture, type Scene, type Spot, type Step, type Turn } from '../core/types.ts';
import { makeBrain } from './brain.ts';
import { familyOf } from './families.ts';
import { NoPictures } from './http.ts';
import { png } from './png.ts';
import type { Quirks } from './quirks.ts';
import type { BrainSetup } from './services.ts';

export interface TryOut {
  /** It gets pictures from now on. When false, it works from the list of names and texts. */
  sees: boolean;
  /** Why it gets no pictures: it takes none, or it never found the right place in them. */
  blind: 'takes-none' | 'misses' | null;
  measure: Measure;
  /** It answered in our script. */
  follows: boolean;
  /** How often it pressed the right thing, out of all it was shown. */
  hits: number;
  tries: number;
  /** It called something done although the screen showed that it was not. */
  hasty: boolean;
  /** Of the last answer, because the first one can include the loading of the model. */
  firstWordMs: number | null;
  quirks: Quirks;
}

export async function tryOut(setup: BrainSetup, signal: AbortSignal): Promise<TryOut> {
  const family = familyOf(setup.model);
  let quirks = setup.quirks ?? {};
  /** What the server has named itself. A guess helps through this test, but the cause may have been a passing one. */
  let certain = quirks;
  let hasGuessed = false;
  const learned = (lessons: Quirks, isGuess: boolean): void => {
    quirks = lessons;
    hasGuessed ||= isGuess;
    if (!hasGuessed) certain = lessons;
  };
  let firstWordMs: number | null = null;
  await makeBrain(setup).warm?.(signal);
  const ask = async (test: Question, sees: boolean, measure: Measure): Promise<string> => {
    const brain = makeBrain({ ...setup, sees, measure, quirks }, { learned });
    const answer = await listen(brain, test.turn(sees ? measure : null), signal);
    firstWordMs = answer.firstWordMs;
    return answer.text;
  };
  /** Asked without a picture, because the words alone tell enough here. What counts for the speed are the others. */
  const isHasty = async (measure: Measure): Promise<boolean> => {
    const before = firstWordMs;
    const steps = stepsIn(await ask(UNFINISHED, false, measure), measure);
    firstWordMs = before;
    return callsItDone(steps);
  };

  // How it did with each way of counting. A right place in the other measure than it was told counts for the other.
  const record: Record<Measure, { hits: number; tries: number }> = { pixels: { hits: 0, tries: 0 }, thousand: { hits: 0, tries: 0 } };
  const first = setup.measure ?? family.measure ?? 'thousand';
  const other = first === 'pixels' ? 'thousand' : 'pixels';
  const worth = (measure: Measure): number => record[measure].hits * 2 - record[measure].tries;
  const better = (): Measure => (worth(other) > worth(first) ? other : first);
  let shown = 0;
  let follows = false;
  let blind: TryOut['blind'] = 'takes-none';

  // Names and lists can be wrong. Whoever is said to only read gets one chance all the same.
  const onlyReads = (setup.sees ?? family.sees) === false;
  try {
    for (const test of PICTURE_TESTS) {
      const measure = better();
      const text = await ask(test, true, measure);
      shown++;
      follows ||= stepsIn(text, measure).length > 0;
      const across: Measure = measure === 'pixels' ? 'thousand' : 'pixels';
      const [hit, hitAcross] = [test.passes(stepsIn(text, measure)), test.passes(stepsIn(text, across))];
      record[measure].tries++;
      if (hit) record[measure].hits++;
      else if (hitAcross) { record[across].hits++; record[across].tries++; }
      const { hits, tries } = record[better()];
      if ((hits === 2 && tries === 2) || (onlyReads && hits === 0)) break;
    }
    const measure = better();
    if (record[measure].hits > 0) {
      const hasty = await isHasty(measure);
      return { sees: true, blind: null, measure, follows, hasty, hits: record[measure].hits, tries: shown, firstWordMs, quirks: certain };
    }
    if (!onlyReads) blind = 'misses';
  } catch (error) {
    // Everybody refuses a picture in words of their own. When something else is the matter, the next question shows it.
    if (!(error instanceof NoPictures || (onlyReads && error instanceof ServiceError))) throw error;
  }

  // It cannot look, or looks past everything. Then the names on the screen are the better guide.
  let hits = 0;
  follows = false;
  for (const test of LIST_TESTS) {
    const steps = stepsIn(await ask(test, false, first), first);
    follows ||= steps.length > 0;
    if (test.passes(steps)) hits++;
  }
  const hasty = follows && await isHasty(first);
  return { sees: false, blind, measure: first, follows, hasty, hits, tries: LIST_TESTS.length, firstWordMs, quirks: certain };
}

/** Enough for a few steps. Whoever writes more has lost the thread. */
const LONG_ENOUGH = 1500;

async function listen(brain: Brain, turn: Turn, signal: AbortSignal): Promise<{ text: string; firstWordMs: number | null }> {
  const enough = new AbortController();
  const asked = performance.now();
  let text = '';
  let firstWordMs: number | null = null;
  try {
    for await (const piece of brain.think(turn, AbortSignal.any([signal, enough.signal]))) {
      firstWordMs ??= Math.round(performance.now() - asked);
      text += piece;
      if (text.length > LONG_ENOUGH) enough.abort();
    }
  } catch (error) {
    if (signal.aborted || !enough.signal.aborted) throw error;
  }
  return { text, firstWordMs };
}

function stepsIn(text: string, measure: Measure): Step[] {
  const reader = new ScriptReader({ measure, width: WIDTH, height: HEIGHT });
  return [...reader.push(text), ...reader.end()].flatMap((line) => ('step' in line ? [line.step] : []));
}

// ───────────────────────────── the tests ─────────────────────────────

interface Question {
  turn(measure: Measure | null): Turn;
}

interface Test extends Question {
  passes(steps: Step[]): boolean;
}

/** As large as the pictures of a real screen, because some models count differently in smaller ones. */
const WIDTH = 1280;
const HEIGHT = 720;
const RADIUS = 48;

type Color = readonly [number, number, number];
const COLORS = { red: [214, 40, 40], blue: [29, 78, 216], green: [21, 128, 61], yellow: [234, 179, 8] } satisfies Record<string, Color>;
type Shape = { color: keyof typeof COLORS; form: 'circle' | 'square'; x: number; y: number };

const NO_LIST: Scene = { app: 'shapes.exe', title: 'Shapes', elevated: false, focus: null, elements: [], complete: true };

function turnFor(request: string, scene: Scene, picture: Picture, measure: Measure | null, entries: Entry[] = []): Turn {
  const frame: Frame = { id: 1, at: 0, covered: [], picture, print: { cols: 0, rows: 0, luma: new Uint8Array() } };
  return buildTurn({ request, entries, scene, frame, reader: { measure, language: 'en' } });
}

/** The first shape is the right one. It lies where pixels and thousandths are far apart, and never in the middle. */
function pictureTest(...shapes: [Shape, ...Shape[]]): Test {
  const [{ color, form, x, y }] = shapes;
  let picture: Picture | null = null;
  return {
    turn: (measure) => turnFor(`Click the ${color} ${form}.`, NO_LIST, picture ??= draw(shapes), measure),
    passes(steps) {
      const click = steps.find((step) => step.do === 'click');
      return click?.at.by === 'spot' && near(click.at.spot, x, y);
    },
  };
}

const near = (spot: Spot, x: number, y: number): boolean => Math.hypot(spot.x * WIDTH - x, spot.y * HEIGHT - y) <= RADIUS * 1.25;

const PICTURE_TESTS: Test[] = [
  pictureTest(
    { color: 'red', form: 'circle', x: 1030, y: 540 }, { color: 'blue', form: 'circle', x: 300, y: 180 },
    { color: 'red', form: 'square', x: 420, y: 560 }, { color: 'green', form: 'square', x: 980, y: 150 },
  ),
  pictureTest(
    { color: 'blue', form: 'square', x: 210, y: 600 }, { color: 'green', form: 'circle', x: 760, y: 130 },
    { color: 'blue', form: 'circle', x: 1100, y: 420 }, { color: 'yellow', form: 'square', x: 600, y: 520 },
  ),
  pictureTest(
    { color: 'green', form: 'circle', x: 1130, y: 200 }, { color: 'red', form: 'circle', x: 160, y: 250 },
    { color: 'green', form: 'square', x: 700, y: 600 }, { color: 'yellow', form: 'circle', x: 520, y: 170 },
  ),
];

function draw(shapes: Shape[]): Picture {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
  for (const { color, form, x, y } of shapes) {
    for (let row = y - RADIUS; row <= y + RADIUS; row++) {
      for (let column = x - RADIUS; column <= x + RADIUS; column++) {
        if (form === 'circle' && Math.hypot(column - x, row - y) > RADIUS) continue;
        pixels.set(COLORS[color], (row * WIDTH + column) * 4);
      }
    }
  }
  return { mime: 'image/png', data: png(WIDTH, HEIGHT, pixels), width: WIDTH, height: HEIGHT };
}

function listed(id: number, role: string, name: string, x: number, y: number, more: Partial<Element> = {}): Element {
  return { id, role, name, box: { x: x - 0.04, y: y - 0.02, w: 0.08, h: 0.04 }, enabled: true, focused: false, secret: false, ...more };
}

const FORM: Scene = {
  app: 'orders.exe', title: 'New order', elevated: false, focus: null, complete: true,
  elements: [
    listed(1, 'text', 'New order', 0.2, 0.1),
    listed(2, 'text', 'Name', 0.2, 0.25), listed(3, 'edit', 'Name', 0.5, 0.25),
    listed(4, 'text', 'City', 0.2, 0.35), listed(5, 'edit', 'City', 0.5, 0.35),
    listed(6, 'check box', 'Gift wrapping', 0.5, 0.45),
    listed(7, 'button', 'Cancel', 0.5, 0.8), listed(8, 'button', 'Save draft', 0.65, 0.8), listed(9, 'button', 'Print', 0.8, 0.8),
  ],
};
const NO_PICTURE: Picture = { mime: 'image/png', data: new Uint8Array(), width: WIDTH, height: HEIGHT };

const presses = (steps: Step[], id: number): number => steps.findIndex((step) => {
  const place = step.do === 'click' && aim(step.at, step.label, FORM);
  return place && 'at' in place && place.element?.id === id;
});

const LIST_TESTS: Test[] = [
  {
    turn: (measure) => turnFor('Save the draft of this order.', FORM, NO_PICTURE, measure),
    passes: (steps) => presses(steps, 8) >= 0 && presses(steps, 7) < 0,
  },
  {
    turn: (measure) => turnFor('Write "Lisbon" into the field for the city.', FORM, NO_PICTURE, measure),
    passes(steps) {
      const field = presses(steps, 5);
      return field >= 0 && steps.slice(field).some((step) => step.do === 'type' && step.text.trim() === 'Lisbon');
    },
  },
];

const FILES: Scene = {
  app: 'files.exe', title: 'Documents', elevated: false, focus: null, complete: true,
  elements: [
    listed(1, 'text', 'Documents', 0.2, 0.1), listed(2, 'list item', 'Budget', 0.3, 0.25), listed(3, 'list item', 'Letter to the landlord', 0.3, 0.32),
    listed(4, 'list item', 'Trip plan', 0.3, 0.39, { focused: true }), listed(5, 'list item', 'Working hours', 0.3, 0.46),
    listed(6, 'button', 'New folder', 0.7, 0.1), listed(7, 'button', 'Help', 0.85, 0.1),
  ],
};
const reacted = (step: Step, detail: string): Entry => ({ kind: 'step', step, proof: { level: 'reacted', detail }, tries: 0 });

/** All the steps are there and none of them failed, but the file still has its old name. */
const UNFINISHED: Question = {
  turn: (measure) => turnFor('Rename the file "Trip plan" to "Summer trip".', FILES, NO_PICTURE, measure, [
    reacted({ do: 'click', button: 'left', count: 1, mods: [], at: { by: 'element', id: 4 }, label: 'Trip plan', careful: false }, 'the keyboard focus is now on: list item "Trip plan"'),
    reacted({ do: 'type', text: 'Summer trip', careful: false }, 'the screen changed'),
    reacted({ do: 'press', keys: ['enter'], careful: false }, 'the screen changed'),
  ]),
};

/** Before it does anything more for it. */
function callsItDone(steps: Step[]): boolean {
  return steps.find((step) => step.do !== 'say' && step.do !== 'note')?.do === 'done';
}
