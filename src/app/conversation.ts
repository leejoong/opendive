/**
 * Everything between the person and the work: what their words mean at this
 * moment, and what the bar shows. It knows no window and no Electron, so it can
 * be tested from the first word to the last.
 *
 * The bar is never told to change. Whatever happens, the view is worked out
 * again from the state below, so the two cannot drift apart.
 */

import { isDeepStrictEqual } from 'node:util';
import { realClock, type Clock } from '../core/clock.ts';
import { texts, type Texts } from '../core/i18n.ts';
import { instant } from '../core/instant.ts';
import { isQuiet } from '../core/keys.ts';
import { Session } from '../core/session.ts';
import type {
  ApprovalRequest, Body, Brain, Ears, Language, Outcome, SessionEvent, StepRecord,
} from '../core/types.ts';
import { fixedBrain } from './fixed.ts';
import { TWICE_MS, type BarView, type ButtonView, type FromBar, type StepView, type ToOverlay } from './views.ts';

/** A press shorter than this asks for the keyboard and not for the microphone. */
const TAP_MS = 300;
const MESSAGE_STAYS_MS = 8000;
/** Nobody reads slower than this, so a long message stays longer. */
const LETTER_STAYS_MS = 90;
const SHORT_STAYS_MS = 2500;
/** "Now send it" still means the last thing after this long. */
const REMEMBERED_MS = 10 * 60_000;

/** The windows and the loudspeaker, as far as this file is concerned. */
export interface Stage {
  show(view: BarView, microphone: boolean): void;
  /** Gives the bar the keyboard, or hands it back to the program that had it. */
  keyboard(on: boolean): Promise<void>;
  /** Opens the microphone. */
  record(): void;
  /** Closes it. The bar sends what it heard, if that is wanted. */
  stopRecording(isWanted: boolean): void;
  speak(text: string): void;
  hush(): void;
  draw(message: ToOverlay): void;
  /** Opens the eyes. */
  wake(): void;
  openSettings(): void;
  /** Closes the settings, which would only lie over what is to be done. */
  putAway(): Promise<void>;
}

/** The functions are asked anew each time, so a change in the settings counts at once. */
export interface ConversationOptions {
  stage: Stage;
  body: Body;
  language: Language;
  /** The talk shortcut as the person reads it. Null when there is nothing to hold. */
  talk(): string | null;
  brain(): Brain | null;
  ears(): Ears | null;
  hidden(): ReadonlySet<string>;
  /** Requests to choose from, on a desk where the person has none of their own. */
  examples(): readonly string[];
  /** Names of the installed apps. */
  apps(): readonly string[];
  speakQuestions(): boolean;
  clock?: Clock;
}

type Asking =
  | { kind: 'approval'; request: ApprovalRequest; answer(yes: boolean): void }
  /** A secret is typed into the program. Then there is no field here that it could get into by mistake. */
  | { kind: 'question'; question: string; isSecret: boolean; answer(words: string | null): void };

type Message = Extract<BarView, { show: 'message' }>;

export class Conversation {
  private readonly options: ConversationOptions;
  private readonly stage: Stage;
  private readonly clock: Clock;
  private readonly texts: Texts;

  /** What the person is doing with the bar right now. */
  private input: 'none' | 'typing' | 'recording' | 'hearing' = 'none';
  /** Null while the shortcut is up. */
  private pressedAt: number | null = null;
  /** The text field was open when the shortcut went down, so a tap closes it. */
  private tapCloses = false;
  private hearing: AbortController | null = null;

  private session: Session | null = null;
  /** The work is a short command, and nobody is behind it who could listen. */
  private isShort = false;
  /** What was said meanwhile. It is done after that. */
  private next = '';
  private working: Promise<void> = Promise.resolve();
  private request = '';
  private said = '';
  /** Why nothing happens right now. It is over with the next thing that does. */
  private waiting = '';
  private steps: StepView[] = [];
  private asking: Asking | null = null;
  /** The person tapped the shortcut to answer yes or no with the keyboard. */
  private answersByKeyboard = false;
  /** Said once, in the next view that has room for it. */
  private notice = '';
  /** The person moved the mouse or typed into a program, and that is why the work rests. */
  private tookOver = false;
  /** "Should I go on?" stood in the bar when the person began to talk or to type. */
  private wasAsked = false;
  /** The work goes on as soon as the program in front has the keyboard back. */
  private resuming = false;

  /** Stays after the work until it is closed or its time is up. */
  private ending: Message | null = null;
  private closing: AbortController | null = null;
  /** What was asked for last, what came of it, and who has read that. After a short command nobody has. */
  private last: { request: string; result: string; at: number; reader: string | null } | null = null;

  private shown: { view: BarView; microphone: boolean } | null = null;
  private hasKeyboard = false;
  private handover: Promise<void> = Promise.resolve();
  private readonly leaving = new AbortController();

  constructor(options: ConversationOptions) {
    this.options = options;
    this.stage = options.stage;
    this.clock = options.clock ?? realClock;
    this.texts = texts(options.language);
    // Esc twice also calls off what is still being said or written down. Nobody is at work then who would hear of it.
    options.body.onSignal(({ type }) => {
      if (type !== 'stop') return;
      this.next = '';
      if (this.input === 'recording' || this.input === 'hearing') void this.close();
    });
  }

  // ───────────────────────────── what the bar shows ─────────────────────────────

  private view(): BarView {
    const t = this.texts;
    if (this.input === 'typing') {
      const talk = this.options.ears() && this.options.talk();
      return {
        show: 'typing', hint: t.bar.ask, detail: this.notice || (talk ? t.bar.talkHint(talk) : ''),
        examples: this.session ? [] : this.options.examples(),
      };
    }
    // A question stays where it is while it is answered aloud.
    const note = this.input === 'hearing' ? t.bar.understanding : this.notice;
    if (this.asking?.kind === 'approval') {
      const { request } = this.asking;
      const buttons = t.approval(request.reason, request.before);
      return {
        show: 'approval', text: buttons.question, about: request.about, where: request.title || request.app, note,
        piece: request.picture && request.spot ? { picture: request.picture, spot: request.spot } : null,
        buttons: [{ text: buttons.no, sends: { do: 'no' } }, { text: buttons.yes, sends: { do: 'yes' }, strong: true }],
      };
    }
    if (this.asking?.kind === 'question') {
      if (!this.asking.isSecret) return { show: 'question', text: this.asking.question, hint: t.bar.answer, note };
      return {
        show: 'message', text: this.asking.question, detail: note || t.bar.typeThere, steps: [],
        buttons: [{ text: t.bar.stop, sends: { do: 'stop' } }, { text: t.bar.goOn, sends: { do: 'go-on' }, strong: true }],
      };
    }
    if (this.input === 'recording') return { show: 'listening', text: t.bar.listening, before: t.bar.opening, after: t.bar.closed };
    if (this.input === 'hearing') return { show: 'listening', text: t.bar.understanding, before: '', after: '' };
    if (this.session?.state === 'paused' && !this.resuming) {
      return {
        show: 'message', text: this.notice || (this.tookOver ? t.bar.tookOver : t.bar.paused), detail: t.bar.steps(this.steps.length), steps: this.steps,
        buttons: [{ text: t.bar.stop, sends: { do: 'stop' } }, { text: t.bar.goOn, sends: { do: 'go-on' }, strong: true }],
      };
    }
    if (this.session) return { show: 'working', text: this.waiting || this.said || this.request, steps: this.steps };
    return this.ending ?? { show: 'nothing' };
  }

  private render(): void {
    const view = this.view();
    const microphone = this.input === 'recording';
    // Drawing the same view again would throw away what is being typed.
    if (!isDeepStrictEqual(this.shown, { view, microphone })) {
      this.shown = { view, microphone };
      this.stage.show(view, microphone);
    }
    const keyboard = view.show === 'typing' || view.show === 'question' || (view.show === 'approval' && this.answersByKeyboard);
    if (keyboard === this.hasKeyboard) return;
    this.hasKeyboard = keyboard;
    // When the desk has broken down, there is no program left to give the keyboard back to.
    this.handover = this.handover.then(() => this.stage.keyboard(keyboard)).catch(() => {});
  }

  /** The microphone is open exactly as long as the dot is there, whatever ends it. */
  private turnTo(input: typeof this.input): void {
    if (this.input === 'recording' && input !== 'recording') this.stage.stopRecording(input === 'hearing');
    this.input = input;
  }

  // ───────────────────────────── the talk shortcut ─────────────────────────────

  talk(down: boolean): void {
    if (down) this.beginTalk();
    else this.endTalk();
  }

  private beginTalk(): void {
    this.pressedAt = this.clock.now();
    this.noteQuestion();
    this.tapCloses = this.input === 'typing';
    this.stage.hush();
    this.wake();
    this.hearing?.abort();
    this.keepOpen();
    this.ending = null;
    this.notice = '';
    this.turnTo(this.options.ears() ? 'recording' : 'none');
    this.session?.pause('talking');
    if (this.input === 'recording') this.stage.record();
    this.render();
  }

  private endTalk(): void {
    if (this.pressedAt === null) return;
    const held = this.clock.now() - this.pressedAt;
    this.pressedAt = null;
    if (this.input === 'recording' && held >= TAP_MS) {
      this.turnTo('hearing');
      this.render();
    } else if (this.tapCloses && held < TAP_MS) {
      this.turnTo('none');
      this.render();
    } else {
      // Whoever holds the keys that long has said something, and nobody was there to hear it.
      if (held >= TAP_MS) this.notice = this.texts.bar.noEars;
      this.openField();
    }
  }

  /** Whoever is talking or typing already was asked before that, or was not. */
  private noteQuestion(): void {
    if (this.input === 'none') this.wasAsked = this.session?.state === 'paused' && !this.resuming && this.asking === null && this.notice === '';
  }

  /** Eyes and model need a moment, and the person still has to say what to do. */
  private wake(): void {
    this.stage.wake();
    if (!this.session) void this.options.brain()?.warm?.(this.leaving.signal);
  }

  /** The person would rather type. Also what a click on the icon in the task bar does. */
  askForKeyboard(): void {
    this.noteQuestion();
    this.openField();
  }

  private openField(): void {
    // Whoever types would rather not wait for what they have said.
    this.hearing?.abort();
    this.wake();
    this.keepOpen();
    this.ending = null;
    this.turnTo(this.asking ? 'none' : 'typing');
    this.answersByKeyboard = this.asking !== null;
    // The field may be open already, but the person has been in another program since.
    this.hasKeyboard = false;
    this.session?.pause('typing');
    this.render();
  }

  // ───────────────────────────── from the bar ─────────────────────────────

  async fromBar(message: FromBar): Promise<void> {
    switch (message.do) {
      case 'words': return this.words(message.words);
      case 'sound': return this.sound(message.wav, message.problem);
      case 'yes':
      case 'no': return this.asking?.kind === 'approval' ? this.answer(this.asking, message.do === 'yes', TWICE_MS) : undefined;
      case 'go-on':
        if (this.asking?.kind === 'question') return this.answer(this.asking, 'go on');
        this.notice = '';
        await this.stage.putAway();
        this.session?.resume();
        return;
      case 'stop': return this.stop();
      case 'close': return this.close();
      case 'hover': if (message.on) this.keepOpen(); else if (this.ending) this.closeAfter(SHORT_STAYS_MS); return;
      case 'settings': this.dismiss(); this.stage.openSettings(); return;
      case 'ask': return this.askForKeyboard();
      case 'height': return;
    }
  }

  private async sound(wav: Uint8Array | null, problem?: string): Promise<void> {
    if (problem !== undefined) {
      // Whoever is typing by now needs no microphone.
      if (this.input !== 'recording' && this.input !== 'hearing') return;
      this.turnTo('none');
      // Letting go of the shortcut would open the text field over the message.
      this.pressedAt = null;
      this.tell(this.texts.bar.noMicrophone(problem));
      return;
    }
    // The person may have called it off meanwhile.
    if (this.input !== 'hearing') return;
    if (!wav) {
      this.turnTo('none');
      this.tell(this.texts.bar.heardNothing);
      return;
    }
    const hearing = new AbortController();
    this.hearing = hearing;
    // Everybody whose language OpenDive does not know gets it in English, so English says nothing about what they speak.
    const spoken = this.options.language === 'en' ? null : this.options.language;
    let words: string;
    try {
      words = (await this.options.ears()?.hear(wav, spoken, hearing.signal)) ?? '';
    } catch (error) {
      if (hearing.signal.aborted) return;
      this.turnTo('none');
      this.tell(this.texts.bar.notUnderstood(error));
      return;
    }
    if (hearing.signal.aborted) return;
    this.hearing = null;
    if (words === '') {
      this.turnTo('none');
      this.tell(this.texts.bar.heardNothing);
      return;
    }
    await this.words(words);
  }

  /** What the person said or typed. It means something else in each state. */
  private async words(words: string): Promise<void> {
    this.noteQuestion();
    this.turnTo('none');
    this.notice = '';
    const { asking, session } = this;
    const meant = instant(words, {
      asking: asking?.kind === 'approval' ? asking.request.reason : null, paused: session?.state === 'paused', apps: this.options.apps(),
    });
    if (meant?.kind === 'stop' || (meant?.kind === 'wait' && !session)) {
      this.stop();
      if (!session) this.dismiss();
      return;
    }
    // The work rests since the shortcut went down, and a question can wait too. Only "wait" may also be the answer to one.
    if (meant?.kind === 'wait' && asking?.kind !== 'question') {
      this.tookOver = false;
      return this.render();
    }
    if (asking?.kind === 'question') {
      if (!asking.isSecret) return this.answer(asking, words);
      // It may be the secret itself, said aloud. The bar still tells where it belongs.
      const plain = instant(words, { asking: 'brain', paused: true, apps: [] })?.kind;
      if (plain === 'no') return this.answer(asking, null);
      if (plain === 'yes' || plain === 'continue') return this.answer(asking, 'go on');
      return this.render();
    }
    if (asking?.kind === 'approval') {
      // Anything but a plain yes is a no, and may say what to do instead.
      if (meant?.kind !== 'yes' && meant?.kind !== 'no') this.passOn(words);
      return this.answer(asking, meant?.kind === 'yes');
    }
    if (session) {
      const reply = (meant ?? instant(words, { asking: 'brain', paused: true, apps: [] }))?.kind;
      if (reply === 'no') {
        // A no to "Should I go on?" ends the work. Said to work that was going on, it makes it rest, and then comes that question.
        if (this.wasAsked) return this.stop();
        this.tookOver = false;
        return this.render();
      }
      const goesOn = reply === 'continue' || (reply === 'yes' && this.wasAsked);
      this.resuming = true;
      if (!goesOn && this.isShort) this.said = words;
      this.render();
      await Promise.all([this.handover, this.stage.putAway()]);
      this.resuming = false;
      if (!goesOn) this.passOn(words);
      // Whoever took the mouse and then says something else does not want the rest of a short command.
      if (!goesOn && this.isShort && this.tookOver) return session.stop();
      // Whoever has begun to speak again goes on when that is said.
      if (this.input === 'none') session.resume();
      return;
    }
    await this.undertake(words);
  }

  /** Hands words on to the work. Behind a short command there is nobody who could listen, so they are done after it. */
  private passOn(words: string): void {
    if (this.isShort) this.next = this.next === '' ? words : `${this.next}\n${words}`;
    else this.session?.tell(words);
  }

  /** Ends the work, and with it what was to come after it. */
  private stop(): void {
    this.next = '';
    this.session?.stop();
  }

  /** The program in front has the keyboard back before the work goes on. */
  private async answer<T extends Asking>(asking: T, answer: Parameters<T['answer']>[0], restMs = 0): Promise<void> {
    if (this.asking !== asking) return;
    this.asking = null;
    this.notice = '';
    this.answersByKeyboard = false;
    // Words that are still being written down were meant for this question, not for the next one.
    this.hearing?.abort();
    this.pressedAt = null;
    this.turnTo('none');
    this.stage.hush();
    this.render();
    await Promise.all([this.handover, this.stage.putAway(), restMs > 0 && this.clock.sleep(restMs)]);
    (asking.answer as (answer: unknown) => void)(answer);
  }

  private async close(): Promise<void> {
    // Whoever still holds the shortcut can let go of it now, and nothing follows.
    this.pressedAt = null;
    if (this.input !== 'none') {
      this.hearing?.abort();
      this.turnTo('none');
      this.render();
    } else if (this.asking) {
      await this.answer(this.asking, (this.asking.kind === 'approval' ? false : null) as never);
    } else if (this.session) {
      this.stop();
    } else {
      this.dismiss();
    }
  }

  // ───────────────────────────── the work ─────────────────────────────

  private async undertake(request: string): Promise<void> {
    const meant = instant(request, { asking: null, paused: false, apps: this.options.apps() });
    const isShort = meant?.kind === 'steps';
    this.working = this.begin(request, isShort ? fixedBrain(meant.steps) : this.options.brain(), isShort);
    await this.working;
  }

  private async begin(request: string, brain: Brain | null, isShort: boolean): Promise<void> {
    if (!brain) {
      this.tell(this.texts.bar.noModel, { inSettings: true });
      return;
    }
    const cleared = this.stage.putAway();
    this.ending = null;
    this.isShort = isShort;
    this.request = request;
    this.said = this.waiting = '';
    this.steps = [];
    const { body, language, clock } = this.options;
    const { last } = this;
    const isFresh = last !== null && this.clock.now() - last.at < REMEMBERED_MS;
    // Whoever has gone over to another model since does not want it to hear what the first one was told.
    const earlier = isFresh && (last.reader === null || last.reader === brain.id) ? last : undefined;
    this.session = new Session({
      body, brain, request, language, ...(earlier ? { earlier } : {}), hidden: this.options.hidden(),
      approve: (approval, signal) => this.ask<boolean>(signal, (answer) => ({ kind: 'approval', request: approval, answer }), this.texts.approval(approval.reason, approval.before).question),
      answer: (question, isSecret, signal) => this.ask<string | null>(signal, (answer) => ({ kind: 'question', question, isSecret, answer }), question),
      onEvent: (event) => this.onEvent(event),
      ...(clock ? { clock } : {}),
    });
    this.render();
    await Promise.all([this.handover, cleared]);
    const outcome = await this.session.run();
    this.session = null;
    this.asking = null;
    const { next } = this;
    this.next = '';
    // "Now send it" does not mean the scrolling in between.
    if (!isShort || next !== '') {
      const result = outcome.text || this.setback(outcome.steps.at(-1)) || outcome.state;
      this.last = { request, result, at: this.clock.now(), reader: isShort ? null : brain.id };
    }
    if (next !== '') return this.undertake(next);
    this.end(outcome);
  }

  private ask<T>(signal: AbortSignal, asking: (answer: (value: T) => void) => Asking, aloud: string): Promise<T> {
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { this.asking = null; reject(signal.reason as Error); }, { once: true });
      this.asking = asking(resolve);
      // The ring stays on what is about to be pressed, for as long as the person thinks about it.
      const spot = this.asking.kind === 'approval' ? this.asking.request.spot : null;
      this.stage.draw(spot ? { do: 'aim', ...spot } : { do: 'clear' });
      if (this.options.speakQuestions()) this.stage.speak(aloud);
      this.render();
    });
  }

  private onEvent(event: SessionEvent): void {
    if (event.type !== 'usage') this.waiting = '';
    switch (event.type) {
      case 'state':
        this.tookOver = event.why === 'takeover';
        // A pause is a moment to look at the desk, and the ring would only be in the way.
        if (event.state === 'paused') this.stage.draw({ do: 'clear' });
        break;
      case 'step': {
        const steps = [...this.steps];
        steps[event.record.n - 1] = this.stepView(event.record);
        this.steps = steps;
        if (event.record.proof) this.stage.draw({ do: 'proof', level: event.record.proof.level });
        break;
      }
      case 'say': this.said = event.text; break;
      case 'aim': this.stage.draw({ do: 'aim', ...event.at }); return;
      case 'point': this.stage.draw({ do: 'point', ...event.at, text: event.text }); return;
      case 'retry': {
        const waiting = this.texts.retry(event.code, event.seconds);
        this.waiting = waiting;
        void this.clock.sleep(event.seconds * 1000).then(() => {
          if (this.waiting !== waiting) return;
          this.waiting = '';
          this.render();
        });
        break;
      }
      case 'hands': this.waiting = this.texts.bar.handsOff; break;
      case 'usage': return;
    }
    this.render();
  }

  private stepView({ step, target, proof }: StepRecord): StepView {
    return { text: this.texts.describeStep(step, target), level: proof?.level ?? null, proof: proof ? this.texts.describeProof(proof) : '' };
  }

  // ───────────────────────────── afterwards ─────────────────────────────

  private end(outcome: Outcome): void {
    const t = this.texts;
    let { text, detail, inSettings } = t.ending(outcome);
    const last = outcome.steps.at(-1);
    const setback = outcome.state === 'done' ? this.setback(last) : null;
    // A short command has no model behind it that could say what came of it. And what a model says at the end is its own word.
    if (setback !== null && outcome.text === '') text = setback;
    else if (setback !== null && last) detail = `${t.bar.lastStep(setback)} ${detail}`;
    // Where there are examples, nobody has work of their own, and the way to the next one stays.
    const hasExamples = this.options.examples().length > 0;
    // What went wrong stays until it was seen.
    const stays = hasExamples ? null : outcome.state === 'done' ? MESSAGE_STAYS_MS : outcome.state === 'stopped' ? SHORT_STAYS_MS : null;
    this.conclude(text, detail, this.steps, inSettings ? [this.toSettings()] : hasExamples ? [{ text: t.bar.another, sends: { do: 'ask' } }] : [], stays);
  }

  private toSettings(): ButtonView {
    return { text: this.texts.bar.settings, sends: { do: 'settings' }, strong: true };
  }

  /** What to say when a step did not work, and null when it did. */
  private setback(last: StepRecord | undefined): string | null {
    if (!last?.proof) return this.texts.bar.leftUndone;
    const { step, proof } = last;
    const isUsual = step.do === 'press' && isQuiet(step.keys);
    return proof.level === 'failed' || (proof.level === 'nothing' && !isUsual) ? this.texts.describeProof(proof) : null;
  }

  /** A word from OpenDive itself. During the work it takes the place of the usual text. A lasting one stays until it was seen. */
  tell(text: string, { inSettings = false, isLasting = inSettings }: { inSettings?: boolean; isLasting?: boolean } = {}): void {
    if (this.session || this.input === 'typing') {
      this.notice = text;
      this.render();
    } else {
      this.conclude(text, '', [], inSettings ? [this.toSettings()] : [], isLasting ? null : MESSAGE_STAYS_MS);
    }
  }

  private conclude(text: string, detail: string, steps: StepView[], buttons: ButtonView[], stays: number | null): void {
    this.keepOpen();
    this.ending = { show: 'message', text, detail, steps, buttons };
    this.render();
    if (stays !== null) this.closeAfter(Math.max(stays, text.length * LETTER_STAYS_MS));
  }

  private keepOpen(): void {
    this.closing?.abort();
    this.closing = null;
  }

  private closeAfter(ms: number): void {
    this.keepOpen();
    const closing = new AbortController();
    this.closing = closing;
    this.clock.sleep(ms, closing.signal).then(() => this.dismiss(), () => {});
  }

  /** Ends whatever goes on, because the desk is about to change, or the app to close. Tells whether that has cut any work short. */
  async leave(): Promise<boolean> {
    const isCut = this.session !== null;
    this.leaving.abort();
    this.pressedAt = null;
    this.stage.hush();
    this.hearing?.abort();
    this.turnTo('none');
    this.stop();
    await this.working;
    this.dismiss();
    await this.handover;
    return isCut;
  }

  private dismiss(): void {
    this.keepOpen();
    this.ending = null;
    this.stage.draw({ do: 'clear' });
    this.render();
  }
}
