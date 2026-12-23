/**
 * The loop between a brain and a body.
 *
 *   look ─▶ think ─▶ for each line as it arrives: check, ask, act, prove ─▶ look …
 *
 * The rest of an answer is thrown away as soon as the screen turns out not to
 * be what the brain wrote it for. Everything that waits can be cut short, so
 * stop means now.
 */

import { aim, type Aim } from './aim.ts';
import { judge, needsSurroundings } from './approvals.ts';
import { realClock, type Clock } from './clock.ts';
import { isQuiet } from './keys.ts';
import { buildCheck, buildTurn, missingIn, quote, stepLine, type Entry, type TurnInput } from './prompt.ts';
import { changedNear, compare, countCells, isExactly, plain, prove, sameName } from './proof.ts';
import { ScriptReader, type Line } from './script.ts';
import { isAmount, slide } from './slider.ts';
import {
  BodyError, ServiceError,
  type ApprovalRequest, type Body, type Brain, type Deed, type Element, type EndReason, type Fingerprint, type Frame,
  type Language, type Outcome, type Proof, type Reason, type Scene, type SessionEvent, type SessionState, type Spot, type Step,
  type StepRecord, type Target, type Turn, type Usage, type Verdict,
} from './types.ts';
import { estimate } from './usage.ts';

export type { Language } from './types.ts';

export interface SessionOptions {
  body: Body;
  brain: Brain;
  /** What the person asked for, in their own words. */
  request: string;
  /** The request before this one, so that "now send it" can be understood. */
  earlier?: { request: string; result: string };
  language: Language;
  /** Lower-case program names that are neither shown to the brain nor touched. */
  hidden?: ReadonlySet<string>;
  limits?: { turns?: number; dollars?: number };
  /** Shows the question and resolves with the person's yes or no. */
  approve(request: ApprovalRequest, signal: AbortSignal): Promise<boolean>;
  /**
   * Resolves with the person's words, or null when they do not want to answer.
   * For a secret, they type it into the program and only say when to go on.
   */
  answer(question: string, isSecret: boolean, signal: AbortSignal): Promise<string | null>;
  onEvent?(event: SessionEvent): void;
  clock?: Clock;
}

type DeedStep = Extract<Step, { do: 'click' | 'move' | 'drag' | 'scroll' | 'type' | 'press' | 'open' }>;

/** What the brain was shown for the current answer. */
interface View {
  scene: Scene;
  frame: Frame;
  /** Taken before the list of elements was read, so that nothing can move unnoticed in between. */
  base: Fingerprint;
}

/** What to do after a line: go on with the next one, look again, or end. */
type Next = 'next' | 'fresh' | Outcome;

/** Why a step was not carried out. */
interface Gone {
  gone: string;
  /** Something else would get it. Then it is never tried on the off chance. */
  isOther: boolean;
}

/** What came of an answer so far. */
interface Answer {
  steps: number;
  deeds: number;
  /** Deeds whose effect nobody has seen yet. */
  unproven: number;
}

const READ_BUDGET_MS = 400;
/** A brain that cannot look at the picture has only the list, and a question to the person hangs on it too. Then it may take longer. */
const READ_ALL_BUDGET_MS = 2500;
/** What a step did has reached the picture after this long. Before that, the next step would get the credit for it. */
const DRAWN_MS = 120;
/** More than this is another page, and the next list shows it. */
const NEWS_AT_MOST = 6;
/** A brain gives up on its service sooner, and says why. This is for one that hangs. */
const FIRST_WORD_MS = 360_000;
const NEXT_WORD_MS = 45_000;
const SAME_STEP_TRIES = 5;
/** A window that comes up this soon after a step is one that the step has opened. */
const OPENED_MS = 1500;
/** So often the brain may come back with what the person said no to. */
const INSISTS = 3;
/** Whoever does not want this sent does not want it sent with another button either. */
const FOR_THE_WHOLE_WINDOW: ReadonlySet<Reason> = new Set(['send', 'pay', 'publish']);
/** A question for one of these gets no answer that a brain could read. */
const SECRET = /\bpass(?:word|code|phrase)\b|\bpin\b|\botp\b|\bcv[cv]\b|\b(?:one-time|verification|authentication|security|login|sign-in|2fa) code\b|\bcard (?:number|details)\b|비밀 ?번호|비번|암호|인증 ?(?:번호|코드)|보안 ?코드|일회용|카드 ?번호/i;
const DEEDS_PER_ANSWER = 40;
/** So often a brain may be sent back because what it reports cannot be seen. */
const DOUBTS = 2;
/** One line was asked for. */
const LONGEST_CHECK = 1000;
/** These hold other things. That one is still there says nothing about what is in it. */
const CONTAINERS = new Set(['document', 'custom', 'pane', 'group', 'window', 'list', 'table', 'grid', 'tree', 'image', 'tabs', 'tool bar']);
/** The focus on one of these means typed letters would press things instead of writing. */
const NOT_FOR_TEXT = new Set(['button', 'link', 'check box', 'radio button', 'tab', 'menu item', 'slider', 'image', 'split button']);
const NOT_SEEN_YET = 'you wrote this before you could see the result. If the screen shows that it is done, write done again; if not, go on';

export class Session {
  state: SessionState = 'working';

  private readonly options: SessionOptions;
  private readonly body: Body;
  private readonly clock: Clock;
  private readonly startedAt: number;
  /** Aborted by stop(). */
  private readonly whole = new AbortController();
  /** Aborted when the answer being written is no longer worth reading. */
  private answering: AbortController | null = null;
  private goOn: (() => void) | null = null;
  private duty: Promise<void> | null = null;
  private acting: Promise<void> = Promise.resolve();

  private readonly entries: Entry[] = [];
  private readonly steps: StepRecord[] = [];
  private readonly persons: string[];
  /** How often a line was written without anything coming of it. */
  private readonly tries = new Map<string, number>();
  /** Those of them that start anew as soon as something has an effect. */
  private readonly passing = new Set<string>();
  private readonly drops = new Map<string, number>();
  /** What the person said no to, and how much they had said by then. New words of theirs may mean something else. */
  private readonly denied = new Map<string, number>();
  /** The same for questions that got no answer. */
  private readonly unanswered = new Map<string, number>();
  private insists = 0;
  private doubts = 0;
  /** The window our last step left in front. Typing goes there and nowhere else. */
  private expected: Pick<Scene, 'app' | 'window'> = { app: '' };
  private restless: Uint8Array | null = null;
  /** When the last deed was over, on our clock. */
  private actedAt = -Infinity;
  /** The names on the last list that was read, for a brain that cannot look. */
  private listed: ReadonlySet<string> = new Set();
  /** What was said to the person already, so that they do not hear it again. */
  private readonly said = new Set<string>();

  private turns = 0;
  private silent = 0;
  private usage: Usage = { inputTokens: 0, outputTokens: 0 };
  /** In dollars, as far as it is known. */
  private spent = 0;
  /** The cost of one of the answers is not known. */
  private isMore = false;
  private firstDeedMs: number | null = null;

  constructor(options: SessionOptions) {
    this.options = options;
    this.body = options.body;
    this.clock = options.clock ?? realClock;
    this.startedAt = this.clock.now();
    this.persons = [options.request];
    if (options.earlier) this.entries.push({ kind: 'earlier', ...options.earlier });
  }

  // ───────────────────────────── from outside ─────────────────────────────

  /** Works until it is done, stuck, stopped or failed. Never rejects. */
  async run(): Promise<Outcome> {
    const quiet = this.body.onSignal((signal) => {
      if (signal.type === 'takeover') this.pause('takeover');
      else if (signal.type === 'stop') this.stop();
    });
    let outcome: Outcome;
    try {
      this.emit({ type: 'state', state: 'working' });
      outcome = await this.work();
    } catch (error) {
      outcome = this.whole.signal.aborted ? this.end('stopped', '')
        : this.end('failed', error instanceof Error ? error.message : String(error), error instanceof ServiceError ? error.code : 'body');
    } finally {
      quiet();
      this.answering?.abort();
      this.body.letGo();
      await this.offDuty();
    }
    this.setState(outcome.state);
    return outcome;
  }

  /** More words from the person while it works. The current answer did not know them, so it is dropped. */
  tell(words: string): void {
    if (words.trim() === '' || this.whole.signal.aborted) return;
    this.persons.push(words);
    this.entries.push({ kind: 'words', text: words });
    this.answering?.abort();
  }

  /** Lets go of everything at once. Nothing moves again before resume(). */
  pause(why: 'takeover' | 'talking' | 'typing'): void {
    if (this.state !== 'working' || this.whole.signal.aborted) return;
    this.body.letGo();
    void this.offDuty();
    if (why === 'takeover') this.entries.push({ kind: 'takeover' });
    this.setState('paused', why);
    this.answering?.abort();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.setState('working');
    this.goOn?.();
    this.goOn = null;
  }

  stop(): void {
    if (this.whole.signal.aborted) return;
    this.whole.abort(new Error('stopped'));
    this.body.letGo();
    void this.offDuty();
  }

  // ───────────────────────────── the loop ─────────────────────────────

  private async work(): Promise<Outcome> {
    const { turns = 60, dollars = 0.5 } = this.options.limits ?? {};
    for (;;) {
      await this.waitWhilePaused();
      if (this.turns >= turns) return this.end('stuck', '', 'turns');
      if (this.spent >= dollars) return this.end('stuck', '', 'dollars');
      if (this.silent >= 3) return this.end('failed', '', 'silent');
      this.turns++;
      // Reading and thinking take longer than the hands need to rest, so this costs no time.
      this.onDuty().catch(() => {});
      const next = await this.turn(await this.look());
      if (typeof next === 'object') return next;
    }
  }

  private async waitWhilePaused(): Promise<void> {
    while (this.state === 'paused') {
      await abortable(new Promise<void>((resolve) => { this.goOn = resolve; }), this.whole.signal);
    }
    this.whole.signal.throwIfAborted();
  }

  private async look(): Promise<View> {
    await this.body.wake?.();
    await this.drawn(this.whole.signal);
    const base = await this.body.glance();
    const { sees } = this.options.brain;
    const scene = await this.body.read(sees ? READ_BUDGET_MS : READ_ALL_BUDGET_MS, !sees);
    const frame = await this.body.look();
    this.whole.signal.throwIfAborted();
    if (this.options.hidden?.has(scene.app)) {
      // The body leaves these out already. A second lock costs nothing.
      Object.assign(scene, { title: '', focus: null, elements: [] });
      if (!frame.covered.includes(scene.app)) frame.covered.push(scene.app);
    }
    this.expected = scene;
    this.listed = namesIn(scene);
    return { scene, frame, base };
  }

  /** Waits until what the last deed did must be in the picture. */
  private async drawn(signal: AbortSignal): Promise<void> {
    const left = DRAWN_MS - (this.clock.now() - this.actedAt);
    if (left > 0) await this.clock.sleep(left, signal);
  }

  /** One question to the brain, and its answer carried out line by line. */
  private async turn(view: View): Promise<Next> {
    if (this.state !== 'working') return 'fresh';
    const answering = new AbortController();
    this.answering = answering;
    const signal = AbortSignal.any([this.whole.signal, answering.signal]);
    const lines = new Queue<Line | Cut>();
    const listening = this.listen(buildTurn(this.inputFor(view)), view.frame, lines, signal);

    const answer: Answer = { steps: 0, deeds: 0, unproven: 0 };
    this.restless = null;
    try {
      for (;;) {
        const line = await lines.next(signal);
        if (line === null) break;
        if ('cut' in line) {
          // Talk alone is no progress when there was no room left for the work.
          if (answer.deeds === 0) { answer.steps = 0; this.silent++; }
          const lost = line.cut && `, so ${quote(line.cut, 120)} was not carried out`;
          this.entries.push({ kind: 'trouble', text: `your last answer got too long and was cut off${lost}. Keep it short, and spread a long text over several type lines` });
          return 'fresh';
        }
        if ('problem' in line) {
          if (!line.known) continue;
          answer.steps++;
          const written = quote(line.text, 120);
          return this.inTrouble(written, `${written} was not carried out: ${line.problem}`);
        }
        if (line.step.do === 'say' && this.said.has(line.step.text)) continue;
        answer.steps++;
        const next = await this.take(line.step, view, answer, signal);
        if (next !== 'next') return next;
        if (answer.deeds >= DEEDS_PER_ANSWER) return 'fresh';
      }
      if (answer.steps === 0) {
        this.silent++;
        this.entries.push({ kind: 'trouble', text: 'your last answer held no step. Answer with lines of the script only' });
      }
      return 'fresh';
    } catch (error) {
      this.whole.signal.throwIfAborted();
      if (answering.signal.aborted) return 'fresh';
      if (!(error instanceof ServiceError) || answer.steps === 0 || !error.passing) throw error;
      this.entries.push({ kind: 'trouble', text: 'the connection broke in the middle of your last answer, so the rest of it is missing' });
      return 'fresh';
    } finally {
      if (answer.steps > 0) this.silent = 0;
      answering.abort();
      await listening;
      if (this.answering === answering) this.answering = null;
    }
  }

  // ───────────────────────────── listening to the brain ─────────────────────────────

  private inputFor({ scene, frame }: View): TurnInput {
    const { brain, language, request } = this.options;
    return { request, entries: this.entries, scene, frame, reader: { measure: brain.sees ? brain.measure : null, language } };
  }

  /** One answer, piece by piece. It is paid for whatever comes of it. */
  private async *hear(turn: Turn, signal: AbortSignal): AsyncGenerator<string, Usage> {
    const stream = new AbortController();
    const both = AbortSignal.any([signal, stream.signal]);
    let written = '';
    let used: Usage | null = null;
    try {
      const words = this.options.brain.think(turn, both);
      for (;;) {
        const chunk = await this.inTime(words.next(), written === '' ? FIRST_WORD_MS : NEXT_WORD_MS, both);
        if (chunk.done) { used = chunk.value ?? estimate(turn, written); return used; }
        written += chunk.value;
        yield chunk.value;
      }
    } finally {
      stream.abort();
      if (used || written !== '' || signal.aborted) this.pay(used ?? estimate(turn, written));
    }
  }

  /** Some brains call a thing done because they have tried. They are asked once more, with nothing else to think of. Gives what is missing. */
  private async doubt(claim: string, view: View, signal: AbortSignal): Promise<string | null> {
    let answer = '';
    try {
      for await (const piece of this.hear(buildCheck(this.inputFor(view), claim), signal)) {
        answer += piece;
        if (answer.length > LONGEST_CHECK) break;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ServiceError)) throw error;
    }
    return missingIn(answer);
  }

  /** Reads the answer into the queue. Problems go into the queue too, so this never rejects. */
  private async listen(turn: Turn, frame: Frame, lines: Queue<Line | Cut>, signal: AbortSignal): Promise<void> {
    const { measure } = this.options.brain;
    for (let attempt = 0; ; attempt++) {
      const reader = new ScriptReader({ measure, width: frame.picture.width, height: frame.picture.height });
      let given = false;
      const give = (whole: Line[]): void => { for (const line of whole) { given = true; lines.put(line); } };
      try {
        const words = this.hear(turn, signal);
        let chunk = await words.next();
        for (; !chunk.done; chunk = await words.next()) give(reader.push(chunk.value));
        // "click 512,3" can be the beginning of "click 512,300".
        if (chunk.value.cut) lines.put({ cut: reader.unfinished });
        else give(reader.end());
        lines.finish();
        return;
      } catch (error) {
        if (signal.aborted) { lines.finish(); return; }
        const trouble = error instanceof ServiceError ? error : new ServiceError('network', error instanceof Error ? error.message : String(error));
        // Until the first line was whole, nothing was carried out, and the question can be asked again.
        if (given || attempt >= 3 || !trouble.passing) { lines.fail(trouble); return; }
        const seconds = Math.min(30, trouble.retryAfter ?? 2 ** attempt);
        this.emit({ type: 'retry', code: trouble.code, seconds });
        try {
          await this.clock.sleep(seconds * 1000, signal);
        } catch {
          lines.finish();
          return;
        }
      }
    }
  }

  private async inTime<T>(work: Promise<T>, limitMs: number, signal: AbortSignal): Promise<T> {
    const done = new AbortController();
    const late = this.clock.sleep(limitMs, AbortSignal.any([signal, done.signal])).then(() => {
      throw new ServiceError('network', `no answer for ${Math.round(limitMs / 1000)} seconds`);
    });
    late.catch(() => {});
    try {
      return await Promise.race([work, late]);
    } finally {
      done.abort();
      work.catch(() => {});
    }
  }

  private pay(used: Usage): void {
    this.usage = {
      inputTokens: this.usage.inputTokens + used.inputTokens,
      outputTokens: this.usage.outputTokens + used.outputTokens,
    };
    const { price } = this.options.brain;
    const cost = used.dollars ?? (price && (used.inputTokens * price.input + used.outputTokens * price.output) / 1e6);
    if (cost === null) this.isMore = true;
    else this.spent += cost;
    this.emit({ type: 'usage', usage: this.usage, dollars: this.dollars });
  }

  private get dollars(): number | null {
    return this.isMore ? null : this.spent;
  }

  // ───────────────────────────── one line ─────────────────────────────

  private async take(step: Step, view: View, answer: Answer, signal: AbortSignal): Promise<Next> {
    switch (step.do) {
      case 'say':
        if (step.text !== '') {
          this.said.add(step.text);
          this.entries.push({ kind: 'said', text: step.text });
          this.emit({ type: 'say', text: step.text });
        }
        return 'next';

      case 'note':
        if (step.text !== '') this.entries.push({ kind: 'note', text: step.text });
        return 'next';

      case 'wait':
        await this.clock.sleep(step.ms, signal);
        return 'next';

      case 'look':
        return 'fresh';

      case 'point': {
        const place = aim(step.at, step.text, view.scene);
        if ('problem' in place) return this.trouble(step, place.problem);
        this.emit({ type: 'point', at: place.at, text: step.text });
        this.entries.push({ kind: 'said', text: `(pointing) ${step.text}` });
        return 'next';
      }

      case 'ask': {
        const question = plain(step.question).toLowerCase();
        if (this.unanswered.get(question) === this.persons.length) {
          const next = this.trouble(step, 'not asked again, because the person did not want to answer it. Look for it on the screen, or write stuck and say what is missing');
          return this.tries.get(stepLine(step))! >= INSISTS ? this.end('stuck', step.question, 'unanswered') : next;
        }
        const isSecret = SECRET.test(step.question) || (await this.body.front()).focus?.secret === true;
        const text = await this.withPerson('question', signal, () => {
          this.emit({ type: 'question', question: step.question });
          return this.options.answer(step.question, isSecret, this.whole.signal);
        });
        this.entries.push({ kind: 'answer', question: step.question, text });
        if (text !== null) this.persons.push(text);
        else this.unanswered.set(question, this.persons.length);
        return 'fresh';
      }

      case 'done': {
        // The brain wrote this before it could see what its steps did.
        if (answer.unproven > 0) return this.trouble(step, NOT_SEEN_YET);
        // After a no something is missing on purpose, and the person is there anyway.
        const isRefused = [...this.denied.values()].includes(this.persons.length);
        if (!this.options.brain.hasty || isRefused) return this.end('done', step.text);
        const missing = await this.doubt(step.text, answer.deeds > 0 ? await this.look() : view, signal);
        if (missing === null) return this.end('done', step.text);
        if (++this.doubts > DOUBTS) return this.end('stuck', step.text, 'unseen');
        return this.trouble(step, `a second look says no: ${quote(missing, 200)}. Go on until it can be seen, or write stuck when it cannot be done`);
      }

      case 'stuck':
        return this.end('stuck', step.text);

      default: {
        answer.deeds++;
        const result = await this.perform(step, view, signal);
        if (typeof result === 'string' || 'state' in result) return result;
        if (result.level !== 'shown') answer.unproven++;
        if (step.do === 'press' && isQuiet(step.keys)) return 'next';
        // The record has the name that was found for the step, and the tries are counted by it.
        if (this.tries.get(stepLine(this.steps.at(-1)!.step))! >= SAME_STEP_TRIES) return this.end('stuck', result.detail, 'no-effect');
        return result.level === 'shown' || result.level === 'reacted' ? 'next' : 'fresh';
      }
    }
  }

  private trouble(step: Step, text: string): Next {
    const line = stepLine(step);
    return this.inTrouble(line, `${line}: ${text}`);
  }

  /** A line that was not carried out, and why. The brain gets a new look, but not for ever. */
  private inTrouble(line: string, text: string): Next {
    const tries = this.inVain(line);
    this.entries.push({ kind: 'trouble', text, line, tries });
    return tries >= SAME_STEP_TRIES ? this.end('stuck', text, 'no-effect') : 'fresh';
  }

  /** Counts a line of which nothing came. */
  private inVain(line: string, isPassing = true): number {
    const tries = (this.tries.get(line) ?? 0) + 1;
    this.tries.set(line, tries);
    if (isPassing) this.passing.add(line);
    return tries;
  }

  // ───────────────────────────── one deed ─────────────────────────────

  /** Checks, asks, acts and proves. Gives the proof, or what comes next when the step was not carried out. */
  private async perform(step: DeedStep, view: View, signal: AbortSignal): Promise<Proof | Next> {
    const places = this.places(step, view);
    if ('problem' in places) return this.trouble(step, places.problem);
    const named = withFound(step, places.aims);
    const line = stepLine(named);
    /** What stands around a button like OK, once somebody had to know. */
    let around: Scene | null = null;
    /** What the person said yes to. It counts for this step and in this window. */
    let granted = '';

    for (;;) {
      await abortable(this.onDuty(), signal);
      // Typed letters are read back from the field, not from the picture.
      if (step.do !== 'type') await this.drawn(signal);
      const [print, scene] = await Promise.all([this.body.glance(), this.body.front()]);
      signal.throwIfAborted();

      const check = places.aims.length > 0
        ? await this.stillThere(places.aims, view, print)
        : this.stillInFront(step, scene);
      if ('gone' in check) {
        const drops = (this.drops.get(line) ?? 0) + 1;
        this.drops.set(line, drops);
        if (drops >= SAME_STEP_TRIES) return this.end('stuck', check.gone, 'no-effect');
        // A picture that never rests would keep us here for ever, and the brain has now looked three times.
        if (drops < 3 || check.isOther) return this.trouble(named, check.gone);
      }
      const element = 'gone' in check ? null : check.element;

      if (!around && needsSurroundings({ step: named, scene, element })) {
        around = await abortable(this.body.read(READ_ALL_BUDGET_MS, true, places.aims[0]?.at ?? (scene.focus ? middle(scene.focus) : undefined)), signal);
        continue; // reading takes a while: check again
      }
      const { elements } = around?.elements.length ? around : view.scene;
      const judged = judge({
        step: named, scene: { ...scene, elements }, element, request: this.persons.join('\n'), hidden: this.options.hidden ?? new Set(),
      });
      // OK can mean anything. When nobody could read the question it answers, the person has to.
      const verdict: Verdict = judged.kind === 'go' && around?.complete === false
        ? { kind: 'ask', reason: 'unread', about: element?.name || ('label' in named ? named.label : '') }
        : judged;
      const allowed = await this.allow(verdict, named, places.aims[0], scene, granted, signal);
      if (typeof allowed === 'object' && 'yes' in allowed) {
        // The person may have moved things while deciding: check again.
        granted = allowed.yes;
        around = null;
        continue;
      }
      if (allowed !== 'next') return allowed;

      signal.throwIfAborted();
      this.drops.delete(line);
      this.restless ??= selfMoving(view.frame.print, print);
      return this.act(named, places.deed, element, { print, scene }, signal);
    }
  }

  private places(step: DeedStep, view: View): { aims: Aim[]; deed: Deed } | { problem: string } {
    const one = (target: Parameters<typeof aim>[0], label: string): Aim | { problem: string } => aim(target, label, view.scene);
    switch (step.do) {
      case 'click':
      case 'move': {
        const place = one(step.at, step.label);
        if ('problem' in place) return place;
        return {
          aims: [place],
          deed: step.do === 'move' ? { do: 'move', at: place.at } : { do: 'click', at: place.at, button: step.button, count: step.count, mods: step.mods },
        };
      }
      case 'drag': {
        const from = one(step.from, '');
        const to = one(step.to, '');
        if ('problem' in from) return from;
        if ('problem' in to) return to;
        return { aims: [from, to], deed: { do: 'drag', from: from.at, to: to.at } };
      }
      case 'scroll': {
        const place = step.at ? one(step.at, '') : null;
        if (place && 'problem' in place) return place;
        // Scrolled things move by themselves and do no harm, so their place needs no check.
        return { aims: [], deed: { do: 'scroll', at: place?.at ?? null, direction: step.direction, notches: step.notches } };
      }
      case 'type': return { aims: [], deed: { do: 'type', text: step.text } };
      case 'press': return { aims: [], deed: { do: 'press', keys: step.keys } };
      case 'open': return { aims: [], deed: { do: 'open', what: step.what } };
    }
  }

  /** Is what the brain saw still where it saw it? */
  private async stillThere(aims: Aim[], view: View, now: Fingerprint): Promise<{ element: Element | null } | Gone> {
    let first: Element | null = null;
    for (const [i, place] of aims.entries()) {
      const there = await this.body.under(place.at);
      if (i === 0) first = there ?? place.element;
      if (!changedNear(compare(place.fromList ? view.base : view.frame.print, now), now, place.at)) continue;
      // In a list that has moved up, the next row has a button of the same name. So a name proves something only when it is the only one.
      const isCalledSo = there !== null && place.label !== '' && sameName(place.label, there.name);
      const isMeant = isCalledSo || (there !== null && place.element !== null && isSame(place.element, there));
      const isOnlyOne = there !== null && view.scene.elements.filter(({ role, name }) => role === there.role && isExactly(name, there.name)).length < 2;
      if (isMeant && isOnlyOne) continue;
      return {
        gone: `not carried out, the screen has changed at that place${there?.name ? `; now there: ${there.role} ${quote(there.name, 80)}` : ''}`,
        isOther: !isMeant && place.label !== '' && !!there?.name && !CONTAINERS.has(there.role),
      };
    }
    return { element: first };
  }

  /** Letters go to whatever has the focus, so a window that jumped in front must not get them. */
  private stillInFront(step: DeedStep, scene: Scene): { element: Element | null } | Gone {
    if (step.do !== 'type' && step.do !== 'press') return { element: null };
    const isOurs = scene.window === this.expected.window || this.clock.now() - this.actedAt < OPENED_MS;
    if (scene.app !== this.expected.app || !isOurs) {
      return { gone: `not carried out, another window is in front now: ${quote(scene.title, 120)} (${scene.app})`, isOther: true };
    }
    if (step.do === 'type' && scene.focus && NOT_FOR_TEXT.has(scene.focus.role) && !isForSlider(step, scene)) {
      const instead = scene.focus.role === 'slider' ? 'which takes nothing but a number, as in type "30"' : 'which takes no text. Click the text field first';
      return { gone: `not carried out, the keyboard focus is on the ${scene.focus.role} ${quote(scene.focus.name, 80)}, ${instead}`, isOther: true };
    }
    return { element: scene.focus };
  }

  /** Turns a verdict into go or no-go, with the person's help when needed. Gives their yes, or 'next' when nothing is in the way. */
  private async allow(
    verdict: Verdict, step: DeedStep, place: Aim | undefined, scene: Scene, granted: string, signal: AbortSignal,
  ): Promise<{ yes: string } | Next> {
    if (verdict.kind === 'go') return 'next';
    if (verdict.kind === 'refuse') {
      const why = {
        'secret-field': 'this is a password field, and only the person types there. Use ask, and they will do it',
        'covered-app': 'the person keeps this app hidden from you. Leave it alone',
        ourselves: 'this is a window of OpenDive itself. Leave it alone',
      }[verdict.reason];
      const code = { 'secret-field': 'secret', 'covered-app': 'covered', ourselves: 'ourselves' } as const;
      const { tries } = this.conclude(this.begin(step), { level: 'failed', detail: why, code: code[verdict.reason] });
      return tries >= SAME_STEP_TRIES ? this.end('stuck', why, 'no-effect') : 'fresh';
    }

    const { reason, about } = verdict;
    const window = [scene.app, scene.window, steady(scene.title)];
    const yes = JSON.stringify([reason, about, ...window]);
    if (yes === granted) return 'next';
    // Another row is another thing, even when its button has the same name.
    const row = place && [Math.round(place.at.x * 50), Math.round(place.at.y * 50)];
    const no = JSON.stringify(FOR_THE_WHOLE_WINDOW.has(reason) ? [reason, ...window] : [reason, about, ...window, row]);
    const said = this.persons.length;
    if (this.denied.get(no) === said) {
      if (++this.insists >= INSISTS) return this.end('stuck', '', 'declined');
      return this.trouble(step, 'not carried out. The person said no to this, and a no is final. Write done, and say what is ready and what you left undone');
    }
    const { picture } = await abortable(this.body.look(), signal);
    const request: ApprovalRequest = { step, reason, about, app: scene.app, title: scene.title, spot: place?.at ?? null, picture };
    const allowed = await this.withPerson('approval', signal, () => {
      this.emit({ type: 'approval', request });
      return this.options.approve(request, this.whole.signal);
    });
    if (allowed) return { yes };
    if (this.persons.length > said) return this.trouble(step, 'not carried out yet. The person answered in words of their own instead of a plain yes');
    this.denied.set(no, said);
    this.entries.push({ kind: 'no', about });
    return 'fresh';
  }

  private async act(step: DeedStep, deed: Deed, element: Element | null, before: { print: Fingerprint; scene: Scene }, signal: AbortSignal): Promise<Proof> {
    // A step that was cut short may still be letting go of the mouse.
    await abortable(this.acting, signal);
    const record = this.begin(step, step.do === 'click' || step.do === 'move' ? element?.name : '');
    const at = 'at' in deed ? deed.at : 'from' in deed ? deed.from : null;
    if (at) this.emit({ type: 'aim', at });
    /** What a slider said about itself. */
    let told: Proof | void;
    try {
      const acting = isForSlider(step, before.scene) ? slide(step.text, { body: this.body, clock: this.clock, signal }) : this.body.act(deed);
      this.acting = acting.then(() => {}, () => {});
      told = await abortable<Proof | void>(acting, signal);
    } catch (error) {
      const code = error instanceof BodyError ? error.code : undefined;
      // The flag of the guard can reach the hands before its message reaches us.
      if (code === 'paused') this.pause('takeover');
      const detail = signal.aborted ? 'cut short by the person' : error instanceof Error ? error.message : String(error);
      const { proof } = this.conclude(record, { level: 'failed', detail, ...(code ? { code } : {}) });
      if (signal.aborted || code === 'no-guard') throw error;
      return proof;
    }
    this.actedAt = this.clock.now();

    const proof = told ?? await prove(deed, element, { body: this.body, clock: this.clock, signal, before, restless: this.restless })
      .catch((error: unknown) => { this.conclude(record, { level: 'reacted', detail: 'carried out, but there was no time to see the result' }); throw error; });
    // The program calls it something else than the brain did: it should know what it really pressed.
    if (step.do === 'click' && element?.name && !isExactly(step.label, element.name)) {
      proof.detail = `it was ${element.role} ${quote(element.name, 80)}; ${proof.detail}`;
    }
    this.expected = await this.body.front();
    if (!this.options.brain.sees && proof.level !== 'nothing' && proof.level !== 'failed') proof.detail += await this.news();
    return this.conclude(record, proof).proof;
  }

  /** Words that have come up, for a brain that cannot look. A notice may be gone before its next list. */
  private async news(): Promise<string> {
    const before = this.listed;
    this.listed = namesIn(await this.body.read(READ_BUDGET_MS, true));
    const fresh = [...this.listed].filter((name) => !before.has(name));
    return fresh.length === 0 || fresh.length > NEWS_AT_MOST ? '' : `; new on the screen: ${fresh.map((name) => quote(name, 160)).join(', ')}`;
  }

  private begin(step: DeedStep, target = ''): StepRecord {
    const startedAt = this.clock.now() - this.startedAt;
    this.firstDeedMs ??= startedAt;
    const record: StepRecord = { n: this.steps.length + 1, step, ...(target ? { target } : {}), proof: null, startedAt, endedAt: null };
    this.steps.push(record);
    this.emit({ type: 'step', record: { ...record } });
    return record;
  }

  private conclude(record: StepRecord, proof: Proof): { proof: Proof; tries: number } {
    record.proof = proof;
    record.endedAt = this.clock.now() - this.startedAt;
    const { step } = record;
    const line = stepLine(step);
    const isVain = proof.level === 'nothing' || proof.level === 'failed';
    let tries = 0;
    if (proof.idle) tries = this.inVain(line);
    else if (!isVain) {
      this.tries.delete(line);
      for (const other of this.passing) this.tries.delete(other);
      this.passing.clear();
    } else if (!(step.do === 'press' && isQuiet(step.keys))) tries = this.inVain(line, false);
    this.entries.push({ kind: 'step', step, proof, tries });
    this.emit({ type: 'step', record: { ...record } });
    return { proof, tries };
  }

  // ───────────────────────────── the person ─────────────────────────────

  /** Puts something to the person. Their hands are free meanwhile: nothing they do counts as a takeover. */
  private async withPerson<T>(state: 'approval' | 'question', signal: AbortSignal, ask: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await this.offDuty();
    this.setState(state);
    try {
      return await abortable(ask(), this.whole.signal);
    } finally {
      if (!this.whole.signal.aborted) this.setState('working');
    }
  }

  private onDuty(): Promise<void> {
    this.duty ??= this.body.arm(true);
    return this.duty;
  }

  private async offDuty(): Promise<void> {
    this.duty = null;
    await this.body.arm(false).catch(() => {});
  }

  // ───────────────────────────── telling ─────────────────────────────

  private setState(state: SessionState, why?: string): void {
    if (this.state === state) return;
    this.state = state;
    this.emit({ type: 'state', state, ...(why ? { why } : {}) });
  }

  private emit(event: SessionEvent): void {
    this.options.onEvent?.(event);
  }

  private end(state: Outcome['state'], text: string, why: EndReason | null = null): Outcome {
    return {
      state, text, why, steps: this.steps, milliseconds: Math.round(this.clock.now() - this.startedAt),
      firstDeedMs: this.firstDeedMs, turns: this.turns, usage: this.usage, dollars: this.dollars,
    };
  }
}

// ───────────────────────────── small helpers ─────────────────────────────

/** Is this the element from the list? Without a name, only its kind and its place can tell. */
function isSame(listed: Element, there: Element): boolean {
  if (listed.role !== there.role || listed.name !== there.name || CONTAINERS.has(there.role)) return false;
  return listed.name !== '' || (Math.abs(listed.box.x - there.box.x) < 0.003 && Math.abs(listed.box.y - there.box.y) < 0.003);
}

/** A title without what programs change in it all the time: the number of unread messages, the star of an unsaved text. */
const steady = (title: string): string => title.replace(/[\d()[\]*•●]+/g, '').trim();

const namesIn = (scene: Scene): ReadonlySet<string> => new Set(scene.elements.map(({ name }) => plain(name)).filter(Boolean));

function withFound(step: DeedStep, [first, second]: Aim[]): DeedStep {
  if (!first || !('label' in step)) return step;
  const label = step.label || plain(first.label || first.element?.name || '');
  const found = (target: Target, place = first): Target => (target.by === 'name' && place.element ? { by: 'element', id: place.element.id } : target);
  return step.do === 'drag' ? { ...step, label, from: found(step.from), to: found(step.to, second) } : { ...step, label, at: found(step.at) };
}

/** A slider is no field, but a number means something to it. */
const isForSlider = (step: DeedStep, { focus }: Scene): step is Extract<DeedStep, { do: 'type' }> =>
  step.do === 'type' && focus?.role === 'slider' && isAmount(step.text);

const middle = ({ box }: Element): Spot => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** What changed while we did nothing moves by itself. When that is much of the screen, a page was still loading. */
function selfMoving(seen: Fingerprint, now: Fingerprint): Uint8Array {
  const cells = compare(seen, now);
  return countCells(cells) < cells.length * 0.15 ? cells : new Uint8Array(cells.length);
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { work.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** The answer ended before it was over. Holds the line that was being written. */
interface Cut {
  cut: string;
}

/** Lines on their way from the brain to the hands. */
class Queue<T> {
  private readonly items: T[] = [];
  private over = false;
  private error: Error | null = null;
  private waiting: (() => void) | null = null;

  put(item: T): void { this.items.push(item); this.wake(); }
  finish(): void { this.over = true; this.wake(); }
  fail(error: Error): void { this.error = error; this.wake(); }

  /** The next item, or null after the last one. An error waits until everything before it was taken. */
  async next(signal: AbortSignal): Promise<T | null> {
    for (;;) {
      signal.throwIfAborted();
      if (this.items.length > 0) return this.items.shift()!;
      if (this.error) throw this.error;
      if (this.over) return null;
      await abortable(new Promise<void>((resolve) => { this.waiting = resolve; }), signal);
    }
  }

  private wake(): void { this.waiting?.(); this.waiting = null; }
}
