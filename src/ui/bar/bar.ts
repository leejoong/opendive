/** Draws whatever view it is given and sends back what the person does. */

import type { Bridge } from '../../app/page.ts';
import type { BarView, ButtonView, FromBar, StepView, ToBar } from '../../app/views.ts';
import type { Picture, Spot } from '../../core/types.ts';
import { Recorder } from './recorder.ts';

const bridge = (window as unknown as { bridge: Bridge<ToBar, FromBar> }).bridge;
const bar = document.querySelector<HTMLElement>('#bar')!;
document.documentElement.lang = new URLSearchParams(location.search).get('language') ?? 'en';

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

// ───────────────────────────── pieces ─────────────────────────────

/** Short: only the knots. Open: hanging down, with the words and the proof beside each knot. */
function line(steps: StepView[], open: boolean): HTMLElement {
  const list = make('ol', open ? 'line open' : 'line');
  for (const { text, level, proof } of steps) {
    const knot = make('li', level ?? 'running');
    if (open) knot.append(text, make('small', '', proof));
    list.append(knot);
  }
  return list;
}

/** The short line with some words behind it. A click unfolds it. */
function foldedLine(steps: StepView[], words: string): HTMLElement {
  const fold = make('details');
  const summary = make('summary', 'now');
  summary.append(line(steps, false), make('span', '', words));
  fold.append(summary, line(steps, true));
  return fold;
}

function field(hint: string): HTMLInputElement {
  const input = make('input');
  input.placeholder = hint;
  input.ariaLabel = hint;
  input.addEventListener('keydown', (event) => {
    // While a Hangul syllable is being put together, Enter belongs to the keyboard and not to us.
    if (event.key === 'Enter' && !event.isComposing && input.value.trim() !== '') bridge.send({ do: 'words', words: input.value.trim() });
  });
  return input;
}

function examples(requests: readonly string[]): HTMLElement {
  const list = make('div', 'examples');
  for (const words of requests) {
    const button = make('button', '', words);
    button.addEventListener('click', () => bridge.send({ do: 'words', words }));
    list.append(button);
  }
  return list;
}

function buttons(list: ButtonView[]): HTMLElement {
  const row = make('div', 'buttons');
  for (const { text, sends, strong } of list) {
    const button = make('button', strong ? 'strong' : '', text);
    button.addEventListener('click', () => bridge.send(sends));
    row.append(button);
  }
  return row;
}

/** The part of the screen around a spot, under the same ring that aims. Null when the picture cannot be read. */
async function piece({ picture, spot }: { picture: Picture; spot: Spot }): Promise<HTMLElement | null> {
  const image = await createImageBitmap(new Blob([picture.data as Uint8Array<ArrayBuffer>], { type: picture.mime })).catch(() => null);
  if (!image) return null;
  const figure = make('figure');
  const canvas = make('canvas');
  const ring = make('i');
  figure.append(canvas, ring);
  [canvas.width, canvas.height] = [474, 118];
  const [x, y] = [spot.x * picture.width, spot.y * picture.height];
  const left = Math.max(0, Math.min(picture.width - canvas.width, x - canvas.width / 2));
  const top = Math.max(0, Math.min(picture.height - canvas.height, y - canvas.height / 2));
  ring.style.left = `${x - left}px`;
  ring.style.top = `${y - top}px`;
  canvas.getContext('2d')!.drawImage(image, -left, -top);
  image.close();
  return figure;
}

// ───────────────────────────── views ─────────────────────────────

function contents(view: BarView, cutOut: HTMLElement | null): HTMLElement[] {
  switch (view.show) {
    case 'nothing': return [];
    case 'typing': return [
      field(view.hint),
      ...(view.examples.length > 0 ? [examples(view.examples)] : []),
      ...(view.detail ? [make('p', 'detail', view.detail)] : []),
    ];
    case 'question': return [make('p', 'text', view.text), field(view.hint), ...(view.note ? [make('p', 'detail', view.note)] : [])];
    case 'listening': return [make('p', 'text', { 'not yet': view.before, now: '', 'no more': view.after }[recorder.hears] || view.text)];
    case 'working': {
      const text = make('p', 'text', view.text);
      if (view.steps.length === 0) return [text];
      const now = make('div', 'now');
      now.append(line(view.steps, false), make('span', '', view.steps.at(-1)!.text));
      return [text, now];
    }
    case 'message': return [
      make('p', 'text', view.text),
      ...(view.steps.length > 0 ? [foldedLine(view.steps, view.detail)] : view.detail ? [make('p', 'detail', view.detail)] : []),
      ...(view.buttons.length > 0 ? [buttons(view.buttons)] : []),
    ];
    case 'approval': return [
      make('p', 'text', view.text),
      ...(cutOut ? [cutOut] : []),
      make('p', 'about', view.about),
      make('p', 'detail', view.where),
      ...(view.note ? [make('p', 'note', view.note)] : []),
      buttons(view.buttons),
    ];
  }
}

function tellHeight(): void {
  bridge.send({ do: 'height', pixels: Math.ceil(bar.getBoundingClientRect().height) });
}

/** Most microphones are open sooner, and then nobody has to read that they are not. */
const EARLY_MS = 250;

let views = 0;
/** What the app wants to be on the bar, and what is on it. */
let wanted: BarView = { show: 'nothing' };
let drawn: BarView = wanted;
let microphone = false;

async function draw(view: BarView): Promise<void> {
  const mine = ++views;
  // Nobody should be asked about an empty frame, so the question waits for its picture.
  const cutOut = view.show === 'approval' && view.piece ? await piece(view.piece) : null;
  if (view.show === 'listening' && view.before !== '' && recorder.hears === 'not yet') await new Promise((resolve) => { setTimeout(resolve, EARLY_MS); });
  if (mine !== views) return; // the next view came first
  showDot();
  const isSame = fieldOf(drawn) !== null && fieldOf(drawn) === fieldOf(view);
  drawn = view;
  replace(contents(view, cutOut), isSame);
  tellHeight();
}

/** What one is to type into this view, and null when there is no field. */
const fieldOf = (view: BarView): string | null => (view.show === 'typing' ? `typing ${view.hint}` : view.show === 'question' ? `question ${view.text}` : null);

/** A field that stays is not touched: there may be half a sentence in it, and half a syllable. */
function replace(next: HTMLElement[], keepsField: boolean): void {
  const kept = keepsField ? bar.querySelector('input') : null;
  const at = next.findIndex((element) => element instanceof HTMLInputElement);
  if (kept && at >= 0) {
    for (const child of [...bar.children]) if (child !== kept) child.remove();
    kept.before(...next.slice(0, at));
    kept.after(...next.slice(at + 1));
    return;
  }
  bar.replaceChildren(...next);
  (bar.querySelector<HTMLElement>('input') ?? bar.querySelector<HTMLElement>('button'))?.focus();
}

/** The dot is there exactly as long as the microphone hears. */
const showDot = (): void => void bar.classList.toggle('microphone', microphone && recorder.hears === 'now');

// ───────────────────────────── talking to the app ─────────────────────────────

let hears: Recorder['hears'] = 'not yet';

const recorder = new Recorder((loudness) => {
  bar.style.setProperty('--loudness', String(0.4 + loudness * 0.6));
  if (recorder.hears === hears) return;
  ({ hears } = recorder);
  showDot();
  if (wanted.show === 'listening') void draw(wanted);
});

bridge.listen(async (message) => {
  switch (message.do) {
    case 'show':
      ({ microphone, view: wanted } = message);
      return draw(wanted);
    case 'record':
      try {
        await recorder.start();
      } catch (error) {
        bridge.send({ do: 'sound', wav: null, problem: error instanceof Error ? error.name : String(error) });
      }
      return;
    case 'stop-recording': {
      const wav = await recorder.stop();
      // What was called off goes nowhere, not even to the rest of the app.
      if (message.isWanted) bridge.send({ do: 'sound', wav });
      return;
    }
    case 'speak': {
      speechSynthesis.cancel();
      const words = new SpeechSynthesisUtterance(message.text);
      words.lang = message.language;
      speechSynthesis.speak(words);
      return;
    }
    case 'hush': speechSynthesis.cancel(); return;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.isComposing) bridge.send({ do: 'close' });
});
document.documentElement.addEventListener('mouseenter', () => bridge.send({ do: 'hover', on: true }));
document.documentElement.addEventListener('mouseleave', () => bridge.send({ do: 'hover', on: false }));
// Unfolding the steps changes the height without a new view.
new ResizeObserver(tellHeight).observe(bar);
