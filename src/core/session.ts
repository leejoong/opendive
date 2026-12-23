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
import { judge } from './approvals.ts';
import { realClock, type Clock } from './clock.ts';
import { buildTurn, quote, stepLine, type Entry } from './prompt.ts';
import { changedNear, compare, countCells, isQuiet, plain, prove, sameName } from './proof.ts';
import { ScriptReader, type Line } from './script.ts';
import {
  BodyError, ServiceError,
  type ApprovalRequest, type Body, type Brain, type Deed, type Element, type EndReason, type Fingerprint, type Frame,
  type Language, type Outcome, type Proof, type Scene, type SessionEvent, type SessionState, type Step, type StepRecord,
  type Turn, type Usage, type Verdict,
} from './types.ts';

export type { Language } from './types.ts';

export interface SessionOptions {
  body: Body;
  brain: Brain;
  /** What the person asked for, in their own words. */
  request: string;
  language: Language;
  /** Lower-case program names that are neither shown to the brain nor touched. */
  hidden?: ReadonlySet<string>;
  limits?: { turns?: number; dollars?: number };
  /** Shows the question and resolves with the person's yes or no. */
  approve(request: ApprovalRequest, signal: AbortSignal): Promise<boolean>;
  /** Resolves with the person's words, or null when they do not want to answer. */
  answer(question: string, signal: AbortSignal): Promise<string | null>;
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

const READ_BUDGET_MS = 400;
/** A brain that cannot look at the picture has only the list, so the list may take longer. */
const READ_ALL_BUDGET_MS = 1200;
const FIRST_WORD_MS = 120_000;
const NEXT_WORD_MS = 45_000;
const SAME_STEP_TRIES = 5;
const DEEDS_PER_ANSWER = 40;
/** These hold other things. That one is still there says nothing about what is in it. */
const CONTAINERS = new Set(['document', 'custom', 'pane', 'group', 'window', 'list', 'table', 'grid', 'tree', 'image', 'tabs', 'tool bar']);
/** The focus on one of these means typed letters would press things instead of writing. */
const NOT_FOR_TEXT = new Set(['button', 'link', 'check box', 'radio button', 'tab', 'menu item', 'slider', 'image', 'split button']);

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
  private readonly tries = new Map<string, number>();
  private readonly drops = new Map<string, number>();
  private readonly granted = new Set<string>();
  private readonly denied = new Set<string>();
  /** The window our last step left in front. Typing goes there and nowhere else. */
  private expected: Pick<Scene, 'app' | 'title'> = { app: '', title: '' };
  private restless: Uint8Array | null = null;

  private turns = 0;
  private silent = 0;
  private usage: Usage = { inputTokens: 0, outputTokens: 0 };
  private firstDeedMs: number | null = null;

  constructor(options: SessionOptions) {
    this.options = options;
    this.body = options.body;
    this.clock = options.clock ?? realClock;
    this.startedAt = this.clock.now();
    this.persons = [options.request];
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
      if ((this.dollars() ?? 0) >= dollars) return this.end('stuck', '', 'dollars');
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
    return { scene, frame, base };
  }

  /** One question to the brain, and its answer carried out line by line. */
  private async turn(view: View): Promise<Next> {
    if (this.state !== 'working') return 'fresh';
    const answering = new AbortController();
    this.answering = answering;
    const signal = AbortSignal.any([this.whole.signal, answering.signal]);
    const lines = new Queue<Line>();
    const { brain, language, request } = this.options;
    const turn = buildTurn({
      request, entries: this.entries, scene: view.scene, frame: view.frame,
      reader: { measure: brain.sees ? brain.measure : null, language },
    });
    const listening = this.listen(turn, view.frame, lines, signal);

    const answer = { steps: 0, deeds: 0, last: null as Proof | null };
    this.restless = null;
    try {
      for (;;) {
        const line = await lines.next(signal);
        if (line === null) break;
        if ('problem' in line) {
          if (!line.known) continue;
          answer.steps++;
          this.entries.push({ kind: 'trouble', text: `${quote(line.text, 120)} was not carried out: ${line.problem}` });
          return 'fresh';
        }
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
      if (error instanceof ServiceError && answer.steps > 0 && isPassing(error)) return 'fresh';
      throw error;
    } finally {
      if (answer.steps > 0) this.silent = 0;
      answering.abort();
      await listening;
      if (this.answering === answering) this.answering = null;
    }
  }

  // ───────────────────────────── listening to the brain ─────────────────────────────

  /** Reads the answer into the queue. Problems go into the queue too, so this never rejects. */
  private async listen(turn: Turn, frame: Frame, lines: Queue<Line>, signal: AbortSignal): Promise<void> {
    const { brain } = this.options;
    for (let attempt = 0; ; attempt++) {
      const reader = new ScriptReader({ measure: brain.measure, width: frame.picture.width, height: frame.picture.height });
      let written = '';
      let used: Usage | null = null;
      const stream = new AbortController();
      const both = AbortSignal.any([signal, stream.signal]);
      try {
        const words = brain.think(turn, both);
        for (;;) {
          const chunk = await this.inTime(words.next(), written === '' ? FIRST_WORD_MS : NEXT_WORD_MS, both);
          if (chunk.done) { used = chunk.value; break; }
          written += chunk.value;
          for (const line of reader.push(chunk.value)) lines.put(line);
        }
        for (const line of reader.end()) lines.put(line);
        this.pay(used ?? estimate(turn, written));
        lines.finish();
        return;
      } catch (error) {
        stream.abort();
        if (written !== '' || signal.aborted) this.pay(estimate(turn, written));
        if (signal.aborted) { lines.finish(); return; }
        const trouble = error instanceof ServiceError ? error : new ServiceError('network', error instanceof Error ? error.message : String(error));
        if (written !== '' || attempt >= 3 || !isPassing(trouble)) { lines.fail(trouble); return; }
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
    this.emit({ type: 'usage', usage: this.usage, dollars: this.dollars() });
  }

  private dollars(): number | null {
    const { price } = this.options.brain;
    return price && (this.usage.inputTokens * price.input + this.usage.outputTokens * price.output) / 1e6;
  }

  // ───────────────────────────── one line ─────────────────────────────

  private async take(step: Step, view: View, answer: { deeds: number; last: Proof | null }, signal: AbortSignal): Promise<Next> {
    switch (step.do) {
      case 'say':
        if (step.text !== '') {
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
        const text = await this.withPerson('question', signal, () => {
          this.emit({ type: 'question', question: step.question });
          return this.options.answer(step.question, this.whole.signal);
        });
        this.entries.push({ kind: 'answer', question: step.question, text });
        if (text !== null) this.persons.push(text);
        return 'fresh';
      }

      case 'done':
        // The brain wrote this before it could see what its last step did.
        if (answer.deeds > 0 && answer.last?.level !== 'shown') {
          return this.trouble(step, 'you wrote this before you could see the result. If the picture shows that it is done, write done again; if not, go on');
        }
        return this.end('done', step.text);

      case 'stuck':
        return this.end('stuck', step.text);

      default: {
        answer.deeds++;
        const result = await this.perform(step, view, signal);
        if (typeof result === 'string') return result;
        answer.last = result;
        const stands = result.level === 'shown' || result.level === 'reacted' || (step.do === 'press' && isQuiet({ do: 'press', keys: step.keys }));
        if (stands) return 'next';
        return this.tries.get(stepLine(step))! >= SAME_STEP_TRIES ? this.end('stuck', result.detail, 'no-effect') : 'fresh';
      }
    }
  }

  private trouble(step: Step, text: string): 'fresh' {
    this.entries.push({ kind: 'trouble', text: `${stepLine(step)}: ${text}` });
    return 'fresh';
  }

  // ───────────────────────────── one deed ─────────────────────────────

  /** Checks, asks, acts and proves. Gives the proof, or 'fresh' when the step was not carried out. */
  private async perform(step: DeedStep, view: View, signal: AbortSignal): Promise<Proof | 'fresh'> {
    const places = this.places(step, view);
    if ('problem' in places) return this.trouble(step, places.problem);
    const named = withLabel(step, places.aims[0]);
    const line = stepLine(named);

    for (;;) {
      await abortable(this.onDuty(), signal);
      const [print, scene] = await Promise.all([this.body.glance(), this.body.front()]);
      signal.throwIfAborted();

      const check = places.aims.length > 0
        ? await this.stillThere(places.aims, view, print)
        : this.stillInFront(step, scene);
      if ('gone' in check) {
        const drops = (this.drops.get(line) ?? 0) + 1;
        this.drops.set(line, drops);
        // A picture that never rests would keep us here for ever. The brain has now looked three times.
        if (drops < 3) return this.trouble(named, check.gone);
      }
      const element = 'gone' in check ? null : check.element;
      this.drops.delete(line);

      const verdict = judge({
        step: named, scene, element, request: this.persons.join('\n'), hidden: this.options.hidden ?? new Set(),
      });
      const allowed = await this.allow(verdict, named, places.aims[0], view, scene, signal);
      if (allowed === 'no') return 'fresh';
      if (allowed === 'asked') continue; // the person may have moved things while deciding: check again

      signal.throwIfAborted();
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
  private async stillThere(aims: Aim[], view: View, now: Fingerprint): Promise<{ element: Element | null } | { gone: string }> {
    let first: Element | null = null;
    for (const [i, place] of aims.entries()) {
      const there = await this.body.under(place.at);
      if (i === 0) first = there ?? place.element;
      if (!changedNear(compare(place.fromList ? view.base : view.frame.print, now), now, place.at)) continue;
      const same = there !== null && ((place.element !== null && isSame(place.element, there)) || (place.label !== '' && sameName(place.label, there.name)));
      if (!same) {
        return { gone: `not carried out, the screen has changed at that place${there?.name ? `; now there: ${there.role} ${quote(there.name, 80)}` : ''}` };
      }
    }
    return { element: first };
  }

  /** Letters go to whatever has the focus, so a window that jumped in front must not get them. */
  private stillInFront(step: DeedStep, scene: Scene): { element: Element | null } | { gone: string } {
    if (step.do !== 'type' && step.do !== 'press') return { element: null };
    if (scene.app !== this.expected.app) {
      return { gone: `not carried out, another window came to the front: ${quote(scene.title, 120)} (${scene.app})` };
    }
    if (step.do === 'type' && scene.focus && NOT_FOR_TEXT.has(scene.focus.role)) {
      return { gone: `not carried out, the keyboard focus is on a ${scene.focus.role} ${quote(scene.focus.name, 80)}; click the text field first` };
    }
    return { element: scene.focus };
  }

  /** Turns a verdict into go or no-go, with the person's help when needed. */
  private async allow(
    verdict: Verdict, step: DeedStep, place: Aim | undefined, view: View, scene: Scene, signal: AbortSignal,
  ): Promise<'go' | 'asked' | 'no'> {
    if (verdict.kind === 'go') return 'go';
    if (verdict.kind === 'refuse') {
      const why = {
        'secret-field': 'this is a password field, and only the person types there. Use ask',
        'covered-app': 'the person keeps this app hidden from you. Leave it alone',
        ourselves: 'this is a window of OpenDive itself. Leave it alone',
      }[verdict.reason];
      const code = verdict.reason === 'covered-app' ? 'covered' : verdict.reason === 'ourselves' ? 'ourselves' : 'unsupported';
      this.conclude(this.begin(step), { level: 'failed', detail: why, code });
      return 'no';
    }

    const key = JSON.stringify([verdict.reason, verdict.about, scene.app]);
    if (this.granted.delete(key)) return 'go';
    if (this.denied.has(key)) {
      this.entries.push({ kind: 'no', about: verdict.about });
      return 'no';
    }
    const request: ApprovalRequest = {
      step, reason: verdict.reason, about: verdict.about, app: scene.app, title: scene.title,
      spot: place?.at ?? null, picture: view.frame.picture,
    };
    const yes = await this.withPerson('approval', signal, () => {
      this.emit({ type: 'approval', request });
      return this.options.approve(request, this.whole.signal);
    });
    if (!yes) {
      this.denied.add(key);
      this.entries.push({ kind: 'no', about: verdict.about });
      return 'no';
    }
    this.granted.add(key);
    return 'asked';
  }

  private async act(step: DeedStep, deed: Deed, element: Element | null, before: { print: Fingerprint; scene: Scene }, signal: AbortSignal): Promise<Proof | 'fresh'> {
    const record = this.begin(step);
    const at = 'at' in deed ? deed.at : 'from' in deed ? deed.from : null;
    if (at) this.emit({ type: 'aim', at });
    try {
      // A step that was cut short may still be letting go of the mouse.
      await this.acting;
      const acting = this.body.act(deed);
      this.acting = acting.catch(() => {});
      await abortable(acting, signal);
    } catch (error) {
      if (error instanceof BodyError && !this.whole.signal.aborted) {
        // The flag of the guard can reach the hands before its message reaches us.
        if (error.code === 'paused') this.pause('takeover');
        const cut = this.answering === null || this.answering.signal.aborted;
        const proof: Proof = { level: 'failed', detail: cut ? 'cut short by the person' : error.message, code: error.code };
        if (error.code === 'no-guard' && !cut) throw error;
        return this.conclude(record, proof);
      }
      this.conclude(record, { level: 'failed', detail: 'cut short by the person' });
      throw error;
    }

    const proof = await prove(deed, element, { body: this.body, clock: this.clock, signal, before, restless: this.restless })
      .catch((error: unknown) => { this.conclude(record, { level: 'reacted', detail: 'carried out, but there was no time to see the result' }); throw error; });
    // The program calls it something else than the brain did: it should know what it really pressed.
    if (step.do === 'click' && element?.name && !sameName(step.label, element.name)) {
      proof.detail = `it was ${element.role} ${quote(element.name, 80)}; ${proof.detail}`;
    }
    this.expected = await this.body.front();
    return this.conclude(record, proof);
  }

  private begin(step: DeedStep): StepRecord {
    const startedAt = this.clock.now() - this.startedAt;
    this.firstDeedMs ??= startedAt;
    const record: StepRecord = { n: this.steps.length + 1, step, proof: null, startedAt, endedAt: null };
    this.steps.push(record);
    this.emit({ type: 'step', record: { ...record } });
    return record;
  }

  private conclude(record: StepRecord, proof: Proof): Proof {
    record.proof = proof;
    record.endedAt = this.clock.now() - this.startedAt;
    const line = stepLine(record.step);
    const tries = proof.level === 'nothing' || proof.level === 'failed' ? (this.tries.get(line) ?? 0) + 1 : 0;
    this.tries.set(line, tries);
    this.entries.push({ kind: 'step', step: record.step, proof, tries });
    this.emit({ type: 'step', record: { ...record } });
    return proof;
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
      firstDeedMs: this.firstDeedMs, turns: this.turns, usage: this.usage, dollars: this.dollars(),
    };
  }
}

// ───────────────────────────── small helpers ─────────────────────────────

/** Troubles that are gone when one asks again a little later. */
const isPassing = (error: ServiceError): boolean => error.code === 'busy' || error.code === 'network';

/** Cut answers are paid for too, but the service does not say how much. Four letters are about one token. */
function estimate(turn: Turn, written: string): Usage {
  return {
    inputTokens: Math.round((turn.system.length + turn.text.length) / 4) + (turn.picture ? 1200 : 0),
    outputTokens: Math.round(written.length / 3),
  };
}

/** Is this the element from the list? Without a name, only its kind and its place can tell. */
function isSame(listed: Element, there: Element): boolean {
  if (listed.role !== there.role || listed.name !== there.name || CONTAINERS.has(there.role)) return false;
  return listed.name !== '' || (Math.abs(listed.box.x - there.box.x) < 0.003 && Math.abs(listed.box.y - there.box.y) < 0.003);
}

function withLabel(step: DeedStep, place: Aim | undefined): DeedStep {
  return place && 'label' in step && step.label === '' ? { ...step, label: plain(place.label || place.element?.name || '') } : step;
}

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
