/**
 * The loop between a brain and a body.
 *
 *   look ─▶ think ─▶ for each line as it arrives: check, ask, act, prove ─▶ look …
 *
 * The rest of an answer is thrown away as soon as the screen turns out not to
 * be what the brain wrote it for. Everything that waits can be cut short, so
 * stop means now.
 */

import { aim, hitInside, type Aim } from './aim.ts';
import { aboutOf, hasNumberInParts, judge, keepsTabs, needsSurroundings } from './approvals.ts';
import { realClock, type Clock } from './clock.ts';
import { isQuiet } from './keys.ts';
import { buildCheck, buildTurn, CUT_SHORT, missingIn, openedList, quote, stepLine, type Entry, type TurnInput } from './prompt.ts';
import {
  addedTo, calm, compare, countCells, goneFrom, isExactly, joinedInField, joinedOnScreen, leftIn, lightsUp, nameOf, numberAfterKey, plain, prove, sameName, searchedBefore,
} from './proof.ts';
import { roundBefore, type Done, type Round } from './rounds.ts';
import { ScriptReader, type Line } from './script.ts';
import { isAmount, slide } from './slider.ts';
import { findAgain, isSolid, standing, stirAround } from './still.ts';
import {
  BodyError, ServiceError,
  type ApprovalRequest, type Body, type Box, type Brain, type Deed, type Element, type EndReason, type Fingerprint, type Frame,
  type Hint, type Language, type Outcome, type Proof, type Reason, type Scene, type SessionEvent, type SessionState, type Spot, type Step,
  type StepRecord, type Target, type Turn, type Usage, type Verdict,
} from './types.ts';
import { Unrest } from './unrest.ts';
import { estimate } from './usage.ts';
import { fieldOf, isWayBack, saves } from './words.ts';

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
const DEEDS: ReadonlySet<Step['do']> = new Set<DeedStep['do']>(['click', 'move', 'drag', 'scroll', 'type', 'press', 'open']);
const isDeed = (step: Step): step is DeedStep => DEEDS.has(step.do);

/** What the brain was shown for the current answer. */
interface View {
  scene: Scene;
  frame: Frame;
  /** Taken before the list of elements was read, so that nothing can move unnoticed in between. */
  base: Fingerprint;
}

/** What a place is held against. */
interface Before {
  elements: readonly Element[];
  /** Taken before the list was read. */
  base: Fingerprint;
  print: Fingerprint;
  /** The person saw it and said yes. Then the names have to agree, whatever the picture says. */
  isApproved: boolean;
}

/** How things stood right before a step. */
interface Moment {
  print: Fingerprint;
  scene: Scene;
  /** What was in the window, and which of its entries the person has given away. */
  list: readonly Element[];
  taken: readonly Element[];
}

/** What to do after a line: go on with the next one, look again, or end. */
type Next = 'next' | 'fresh' | Outcome;

/** What a step will reach, as far as the program says. */
interface There {
  element: Element | null;
  /** It may have become the same button of something else. */
  isUnsure?: boolean;
  /** The program has not answered in time. */
  isLate?: boolean;
  gone?: undefined;
}

/** Why a step was not carried out. What stands there now belongs to it, or the third try would not know what it presses. */
interface Gone extends Omit<There, 'gone'> {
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
  done: Done[];
  waitedMs: number;
}

const READ_BUDGET_MS = 400;
/** A brain that cannot look at the picture has only the list, and a question to the person hangs on it too. Then it may take longer. */
const READ_ALL_BUDGET_MS = 2500;
/** What a step did has reached the picture after this long. Before that, the next step would get the credit for it. */
const DRAWN_MS = 120;
/** So long a program may be too busy to say anything about its window, and so often it is asked. */
const BUSY_MS = 3000;
const BUSY_EVERY_MS = 100;
/** More than this is another page, and the next list shows it. */
const NEWS_AT_MOST = 6;
/** A brain gives up on its service sooner, and says why. This is for one that hangs. */
const FIRST_WORD_MS = 360_000;
const NEXT_WORD_MS = 45_000;
const SAME_STEP_TRIES = 5;
/** A line that was held back so often because the screen had changed is tried all the same, unless something else would get it. */
const RESTLESS_DROPS = 3;
/** Something as wide as this, in parts of the display, is a row and not a button in it. */
const WIDE = 0.2;
/** A window that comes up this soon after a step is one that the step has opened. */
const OPENED_MS = 1500;
/** So often the brain may come back with what the person said no to. */
const INSISTS = 3;
/** Whoever does not want this sent does not want it sent with another button either. */
const FOR_THE_WHOLE_WINDOW: ReadonlySet<Reason> = new Set(['send', 'pay', 'publish']);
/** Who has not noticed that it is done does it again. The person has to hear then that it is not the first time. */
const ONCE_IS_ENOUGH: ReadonlySet<Reason> = new Set(['send', 'call', 'pay', 'publish']);
/** A question for one of these gets no answer that a brain could read. */
const SECRET = new RegExp([
  String.raw`\bpass(?:word|code|phrase)s?\b|\bpin\b|\botp\b|\bcv[cv]\b|\b(?:card|account|social security|passport) (?:number|details)\b|\bssn\b|\bsecret key\b|\brecovery (?:key|phrase)\b`,
  // A code by which somebody proves who they are. A postcode or the code of a door is none.
  String.raw`\b(?:one-time|verification|authentication|authenticator|confirmation|security|login|sign-in|access|backup|2fa|sms) codes?\b`,
  String.raw`\b(?:codes?|digits)\b.*\b(?:phone|text(?:ed)?(?: message)?|sms|e-?mail|sent|received|got|authenticator)\b|\b(?:sent|received|got|texted|\d+-digit)\b.*\bcodes?\b`,
  '비밀 ?번호|비번|암호|인증 ?(?:번호|코드)|보안 ?코드|일회용|카드 ?번호|계좌 ?번호|주민 ?(?:등록)? ?번호|여권 ?번호|복구 ?(?:키|코드|문구)',
  '(?:문자|메시지|휴대폰|핸드폰|전화|이메일|메일|카톡).{0,12}(?:온|받은|받으신|전송된|보낸|도착한).{0,12}(?:번호|숫자|코드)|\\d ?자리 ?(?:번호|숫자|코드)',
  'passwort|kennwort|mot de passe|contraseña|clave de acceso|senha|parola d.ordine|wachtwoord|hasło|lösenord|пароль|şifre|パスワード|暗証番号|認証コード|密码|密碼|验证码|驗證碼|mật khẩu|kata sandi|รหัสผ่าน|كلمة (?:المرور|السر)',
].join('|'), 'iu');
const DEEDS_PER_ANSWER = 40;
/** Who has waited so long in one answer looks what has come of it. */
const LONGEST_WAIT_MS = 30_000;
/** After this long, the person hears that the next step waits for their hands. */
const HANDS_MS = 1500;
/** So long hands that were called off have to say whether they were done. */
const LAST_WORD_MS = 500;
/** While the brain thinks, the screen is watched for what moves by itself. */
const WATCH_EVERY_MS = 250;
/** After this many it is clear that the brain has names of its own for things, perhaps in another language. */
const OWN_NAMES = 2;
/** So often a brain may be sent back because what it reports cannot be seen. */
const DOUBTS = 2;
/** One line was asked for. */
const LONGEST_CHECK = 1000;
/** The focus on one of these means typed letters would press things instead of writing. */
const NOT_FOR_TEXT = new Set(['button', 'link', 'check box', 'radio button', 'tab', 'menu item', 'slider', 'image', 'split button']);
/** On one of these they write, whatever a display shows. */
const HOLDS_TEXT = new Set(['edit', 'combo box', 'document', 'spinner', 'row', 'list item']);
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
  /** How often a round of steps was held back because it would have begun for the third time. */
  private readonly rounds = new Map<string, number>();
  /** How often something was sent, called, paid or published, each time with a yes. */
  private readonly carriedOut = new Map<string, number>();
  /** What the person said no to, and how much they had said by then. New words of theirs may mean something else. */
  private readonly denied = new Map<string, number>();
  /** The same for questions that got no answer. */
  private readonly unanswered = new Map<string, number>();
  /** What is most likely a mistake is held back once. Whoever writes the same line again means it. */
  private readonly warned = new Set<string>();
  /** How often it has stood by a name that is not on the list. */
  private ownNames = 0;
  private insists = 0;
  private doubts = 0;
  /** The window our last step left in front. Typing goes there and nowhere else. */
  private expected: Scene = { app: '', title: '', elevated: false, focus: null, elements: [], complete: false };
  /** What moves although nobody does anything, and how that is found out while the brain thinks. */
  private restless: Uint8Array | null = null;
  private unrest: Unrest | null = null;
  /** Windows that were waited for in vain. Nobody waits for them in every turn. */
  private readonly silentWindows = new Set<number | undefined>();
  /** What we have clicked and typed into since the last look. That it looks different now is no news. */
  private ours: Box[] = [];
  /** What the pointer is on since the last step that moved it, if that looks different for it. */
  private pointed: Box | null = null;
  /** The number on the display since the last step, when that was a click on a digit of a calculator. */
  private entered = '';
  /** What the screen looked like before the words were typed that stand in the search field now. */
  private searching: Fingerprint | null = null;
  /** When the last deed was over, on our clock. */
  private actedAt = -Infinity;
  /** What the brain saw when it last asked for a look without having done anything. */
  private lookedAt: Fingerprint | null = null;
  /** The names on the last list that was read, and on all of them. */
  private listed: ReadonlySet<string> = new Set();
  private readonly known = new Set<string>();
  /** Whether the last list also had what can only be read. */
  private hasTexts = false;
  /** The last step brought up something that the brain has to see before it goes on. */
  private hasNew = false;
  /** What was there when the brain began its answer. It comes back when a menu or a list closes, and is no news then. */
  private shown: ReadonlySet<string> = new Set();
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
        : { ...this.end('failed', error instanceof Error ? error.message : String(error), error instanceof ServiceError ? error.code : 'body'), error };
    } finally {
      quiet();
      this.answering?.abort();
      this.body.letGo();
      await this.offDuty();
    }
    this.setState(outcome.state);
    // The last answer is only paid for once nobody listens to it any more.
    return { ...outcome, usage: this.usage, dollars: this.dollars };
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
      const next = await this.turn(await abortable(this.look(), this.whole.signal));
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
    const { base, scene } = await this.answered();
    const frame = await this.body.look();
    this.whole.signal.throwIfAborted();
    if (this.options.hidden?.has(scene.app)) {
      // The body leaves these out already. A second lock costs nothing.
      Object.assign(scene, { title: '', focus: null, elements: [] });
      if (!frame.covered.includes(scene.app)) frame.covered.push(scene.app);
    }
    this.expected = scene;
    this.ours = [];
    this.keepNames(scene, !this.options.brain.sees);
    return { scene, frame, base };
  }

  /**
   * The list of a program that has time to give one. The first dialog of its
   * life can keep a program busy for seconds, and a brain that is asked
   * meanwhile knows neither what is in front nor what is in it.
   */
  private async answered(): Promise<Pick<View, 'base' | 'scene'>> {
    for (const start = this.clock.now(); ; await this.clock.sleep(BUSY_EVERY_MS, this.whole.signal)) {
      const base = await this.body.glance();
      const scene = await this.list();
      const isSilent = scene.late === true && scene.elements.length === 0;
      const isBusy = isSilent && !this.silentWindows.has(scene.window);
      if (isBusy && this.clock.now() - start < BUSY_MS) continue;
      if (isBusy) this.silentWindows.add(scene.window);
      // One that was silent all the time before has nothing to tell, and nobody should wait for it.
      else if (isSilent) scene.late = false;
      return { base, scene };
    }
  }

  /** What the brain gets to choose from. */
  private list(): Promise<Scene> {
    const { sees } = this.options.brain;
    return this.body.read(sees ? READ_BUDGET_MS : READ_ALL_BUDGET_MS, !sees);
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

    const answer: Answer = { steps: 0, deeds: 0, unproven: 0, done: [], waitedMs: 0 };
    this.hasNew = false;
    this.shown = namesIn(view.scene);
    this.restless = null;
    this.unrest = new Unrest(view.frame.print, this.clock.now());
    void this.watch(this.unrest, signal);
    let isHeard = false;
    let following: Line | Cut | null = null;
    try {
      for (;;) {
        const line = following ?? await lines.next(signal);
        if (line === null) break;
        if ('over' in line) {
          const text = `your last answer was read up to ${quote(line.over, 120)}, and nothing behind that was carried out. Answer with steps alone: what comes of them is told to you`;
          // Where nothing has been done, the same question would bring the same answer. Otherwise, to hear it once is enough.
          if (answer.deeds === 0) return this.inTrouble('over', text);
          if (this.isFirst('over')) this.entries.push({ kind: 'trouble', text });
          break;
        }
        following = null;
        isHeard = true;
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
        if (next === 'fresh' && this.hasNew) {
          following = await lines.next(signal);
          if (following && 'step' in following && this.isForThat(following.step, line.step, view)) continue;
          this.postpone(following ? [following, ...lines.left] : []);
        }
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
      if (!(error instanceof ServiceError) || !isHeard || !error.passing) throw error;
      if (answer.steps === 0) this.silent++;
      this.entries.push({ kind: 'trouble', text: 'the connection broke in the middle of your last answer, so the rest of it is missing' });
      return 'fresh';
    } finally {
      if (answer.steps > 0) this.silent = 0;
      this.unrest = null;
      answering.abort();
      await listening;
      if (this.answering === answering) this.answering = null;
    }
  }

  /** Looks now and then, until the first step begins. */
  private async watch(unrest: Unrest, signal: AbortSignal): Promise<void> {
    try {
      for (;;) {
        await this.clock.sleep(WATCH_EVERY_MS, signal);
        const print = await this.body.glance();
        if (this.unrest !== unrest) return;
        unrest.see(print, this.clock.now());
      }
    } catch {
      // The answer is over. And when the screen cannot be seen any more, the next step finds that out by itself.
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
    let isTaken = false;
    try {
      const words = this.options.brain.think(turn, both);
      for (;;) {
        const chunk = await this.inTime(words.next(), written === '' ? FIRST_WORD_MS : NEXT_WORD_MS, both);
        if (chunk.done) { used = chunk.value ?? estimate(turn, written); return used; }
        written += chunk.value;
        yield chunk.value;
      }
    } catch (error) {
      isTaken = error instanceof ServiceError && error.taken;
      throw error;
    } finally {
      stream.abort();
      if (used || written !== '' || isTaken || signal.aborted) this.pay(used ?? estimate(turn, written));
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
    return missingIn(answer, claim);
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
      // Whoever has said nothing for so long before the first word will not do better the next time.
      const details: Hint = { is: 'silent', who: this.options.brain.label, more: String(Math.round(limitMs / 1000)) };
      throw Object.assign(new ServiceError('network', `no answer for ${details.more} seconds`, null, limitMs < FIRST_WORD_MS), { taken: true, details });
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
        answer.waitedMs += step.ms;
        return answer.waitedMs < LONGEST_WAIT_MS ? 'next' : 'fresh';

      case 'look': {
        // The same question would bring the same answer, over and over again. What stands behind this line counts then.
        const { print } = view.frame;
        const isIdle = answer.deeds === 0 && answer.waitedMs === 0;
        const isSame = isIdle && this.lookedAt !== null && countCells(compare(this.lookedAt, print)) < 2;
        this.lookedAt = isIdle ? print : null;
        const orWait = this.options.brain.hasty ? '' : ', or write wait 5000 before look when it only needs time';
        const next = isSame ? this.inTrouble('look', `look: nothing has changed since you looked. Do what is still missing${orWait}`) : 'fresh';
        return isSame && next === 'fresh' ? 'next' : next;
      }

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
        const isSecret = SECRET.test(step.question) || (await abortable(this.inFront(true), signal)).focus?.secret === true;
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
        const missing = await this.doubt(step.text, answer.deeds > 0 ? await abortable(this.look(), signal) : view, signal);
        if (missing === null) return this.end('done', step.text);
        if (++this.doubts > DOUBTS) return this.end('stuck', step.text, 'unseen');
        return this.trouble(step, `a second look says no: ${quote(missing, 200)}. Go on until it can be seen, or write stuck when it cannot be done`);
      }

      case 'stuck':
        return this.end('stuck', step.text);

      default: {
        // What stands behind a Tab is judged by the field that gets it, also after a yes to all of it.
        if (step.do === 'type' && step.text.includes('\t') && !keepsTabs(this.expected)) {
          const allowed = step.careful || hasNumberInParts(step.text) ? await this.askAbout(step, signal) : 'next';
          if (allowed !== 'next') return allowed;
          for (const part of step.text.split(/(\t)/).filter(Boolean)) {
            const next = await this.take(part === '\t' ? { do: 'press', keys: ['tab'], careful: false } : { do: 'type', text: part, careful: false }, view, answer, signal);
            if (next !== 'next') return next;
          }
          return 'next';
        }
        const line = stepLine(step);
        if (this.options.brain.hasty && step.do === 'click') {
          if (isOnOpenList(step, view.scene)) {
            const next = this.trouble(step, 'left out, because this list is open already. Type the name of the entry you want in it, and press enter');
            return next === 'fresh' ? 'next' : next;
          }
          const wrong = this.ownNames < OWN_NAMES ? misnamed(step, view.scene) : null;
          if (wrong && this.isFirst(`${wrong}: ${line}`)) return this.trouble(step, `not carried out, ${wrong}. Give the number of what you mean, or write this line again when it is that`);
          if (wrong) this.ownNames++;
        }
        const deed: Done = { line, kind: step.do, where: spotOf(step, view.scene), isCounted: step.do === 'press' && step.isCounted === true };
        // Once the field is empty, the rest of "press backspace x10" has nothing to do.
        if (step.do === 'press' && answer.done.at(-1)?.line === line && this.steps.at(-1)?.proof?.idle) return 'next';
        const round = roundBefore(answer.done, deed);
        if (round) return this.holdBack(line, round);
        answer.deeds++;
        const result = await this.perform(step, view, signal);
        if (typeof result === 'string' || 'state' in result) return result;
        const { focus } = this.expected;
        answer.done.push(step.do === 'type' && focus ? { ...deed, where: `${nameOf(focus)} ${JSON.stringify(focus.box)}` } : deed);
        if (result.level !== 'shown') answer.unproven++;
        if (this.hasNew) return 'fresh';
        if (step.do === 'press' && isQuiet(step.keys) && result.level !== 'failed') return 'next';
        // The record has the name that was found for the step, and the tries are counted by it.
        if (this.tries.get(stepLine(this.steps.at(-1)!.step))! >= SAME_STEP_TRIES) return this.end('stuck', result.detail, 'no-effect');
        // What was so before the step is what the rest of the answer counts on.
        return result.level === 'shown' || result.level === 'reacted' || result.idle ? 'next' : 'fresh';
      }
    }
  }

  /**
   * Two steps are written for exactly what the one before them has brought up:
   * the words for a field or for the list that it has opened, and the key that
   * pastes into the folder it has gone to.
   */
  private isForThat(step: Step, last: Step, { scene }: View): boolean {
    if (this.expected.window !== scene.window || this.expected.app !== scene.app) return false;
    if (step.do === 'press') return chordOf(step) === 'ctrl+v';
    if (step.do !== 'type' || last.do !== 'click') return false;
    const place = aim(last.at, last.label, scene);
    const field = 'problem' in place ? null : place.element;
    const { focus } = this.expected;
    return field?.role === 'combo box' || (field?.role === 'edit' && focus?.role === 'edit' && focus.name === field.name);
  }

  /**
   * What stood behind a step that has brought up something new is left for the
   * next look. When nobody says so, some take it for done: they have cut a file
   * out and gone to the other folder, and believe that they have pasted it too.
   * Only of a key: reminded of a text, they type it wherever they are by now.
   */
  private postpone(rest: ReadonlyArray<Line | Cut>): void {
    const left = rest.flatMap((line) => ('step' in line && isDeed(line.step) ? [line.step] : []))[0];
    if (left?.do === 'press') this.entries.push({ kind: 'left', line: stepLine(left) });
  }

  /** The brain looks at what came of its steps before it does the same once more. */
  private holdBack(line: string, { length, times }: Round): Next {
    const held = (this.rounds.get(line) ?? 0) + 1;
    this.rounds.set(line, held);
    const often = times === 2 ? 'twice' : `${times} times`;
    const text = `${line}: held back, because the ${length === 1 ? 'same step' : `same ${length} steps`} came ${often} in a row just now. Look what came of them first`;
    this.entries.push({ kind: 'trouble', text });
    return held >= SAME_STEP_TRIES ? this.end('stuck', text, 'circles') : 'fresh';
  }

  private isFirst(mistake: string): boolean {
    return this.warned.size < this.warned.add(mistake).size;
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
    let granted: Yes | null = null;
    let { aims } = places;
    /** The screen the brain saw, and after a yes the one the person saw. */
    let before: Before = { elements: view.scene.elements, base: view.base, print: view.frame.print, isApproved: false };

    for (;;) {
      await this.handsFree(signal);
      // Typed letters are read back from the field, not from the picture.
      if (step.do !== 'type') await this.drawn(signal);
      const [target, end] = aims;
      const [print, front, behind, behindEnd] = await abortable(Promise.all([
        this.body.glance(), this.inFront(step.do === 'type' || step.do === 'press'),
        target ? this.body.behind(target.at) : null, end ? this.body.behind(end.at) : null,
      ]), signal);
      if (this.unrest) {
        this.unrest.see(print, this.clock.now());
        this.restless = this.unrest.restless();
        this.unrest = null;
      }

      // The program names its buttons also where another window lies over them, and a click would press what is on top.
      if (target?.fromList && behind && behind.window !== view.scene.window) {
        return this.trouble(named, `not carried out, another window lies over it: ${quote(behind.title, 80)} (${behind.app})`);
      }

      const check = target
        ? await abortable(this.stillThere(aims, before, print), signal)
        : this.stillInFront(step, front);
      if (check.gone !== undefined) {
        const next = this.dropped(line, named, check);
        if (next) return next;
      }
      const { element, isUnsure, isLate } = check;

      // A click also reaches a window that is not in front. Then it is that one which has to be judged.
      const scene: Scene = behind ? { ...front, ...behind, focus: null } : front;
      if (!around && needsSurroundings({ step: named, scene: { ...scene, elements: view.scene.elements }, element })) {
        around = await abortable(this.body.read(READ_ALL_BUDGET_MS, true, target?.at ?? (scene.focus ? middle(scene.focus) : undefined)), signal);
        continue; // reading takes a while: check again
      }
      // The numbers in a drag are those of the list that the brain has seen.
      const { elements, complete } = step.do === 'drag' ? view.scene
        : around?.elements.length ? around : { elements: behind ? [] : view.scene.elements, complete: false };
      const judged = judge({
        step: named, scene: { ...scene, elements, complete }, element, drop: end ? behindEnd ?? front : null, ...(around && { fresh: around }),
        request: this.persons.join('\n'), hidden: this.options.hidden ?? new Set(),
      });
      // OK can mean anything. When nobody could read the question it answers, or what gets the key, the person has to.
      const about = aboutOf(named, element);
      const isUnread = isLate || (around !== null && (!around.complete || (step.do === 'click' && about !== '' && isSilent(around, about))));
      const verdict: Verdict = judged.kind === 'go' && isUnread ? { kind: 'ask', reason: 'unread', about: about || element?.name || '' } : judged;
      if (verdict.kind === 'ask' && isUnsure && check.gone === undefined) {
        const next = this.dropped(line, named, { gone: 'not carried out, the screen has changed beside that place. Look whether it is still what you mean', isOther: false });
        if (next) return next;
      }
      // Some take a text for written that never was. Once is enough: a picture may go without words.
      const { focus } = front;
      const isWordless = verdict.kind === 'ask' && verdict.reason === 'send' && (named.do === 'click' || named.do === 'press')
        && !behind && !front.late && focus?.role === 'edit' && focus.beforeCaret === '' && !focus.value;
      if (isWordless && !granted && this.isFirst(`wordless: ${line}`)) {
        return this.trouble(named, `not carried out, nothing stands before the caret in the ${nameOf(focus)}. Write the text first, or this line again when nothing belongs there`);
      }
      // A hasty one writes its words again before it has seen that they are there.
      if (this.options.brain.hasty && named.do === 'type' && !granted && standsThere(named.text, focus) && this.isFirst(`twice: ${line}`)) {
        return this.trouble(named, `not carried out, the ${nameOf(focus!)} holds ${quote(plain(named.text), 80)} already. Go on with what is still missing, or write this line again when it should be there twice`);
      }
      // It clicks a digit of a calculator, as one clicks a field, and then types the whole number behind it.
      if (this.options.brain.hasty && named.do === 'type' && !granted && this.entered !== '' && /^\d./.test(named.text) && !(focus && HOLDS_TEXT.has(focus.role))
        && this.isFirst(`behind ${this.steps.length}: ${line}`)) {
        return this.trouble(named, `not carried out, the "${this.entered}" that was just pressed stands there already and would become one number with it. Clear it first, then write this line again`);
      }
      // It says "to turn it on" and presses a switch that is on.
      if (this.options.brain.hasty && !granted && wouldTurnOff(named, element) && this.isFirst(`off: ${line}`)) {
        return this.trouble(named, `not carried out, the ${nameOf(element!)} is "on" already and this would turn it off. Go on with what is still missing, or write this line again when it should be off`);
      }
      // Nobody should have to think about a button that does nothing.
      if (verdict.kind === 'ask' && !granted && named.do === 'click' && element?.enabled === false && this.isFirst(`disabled: ${line}`)) {
        return this.trouble(named, `not carried out, the ${nameOf(element)} is disabled and would do nothing. Look what has happened already, or what is still missing`);
      }
      const allowed = await this.allow(verdict, named, target, scene, granted, signal);
      if (typeof allowed === 'object' && 'yes' in allowed) {
        // Things may have moved while the person was deciding: check again.
        granted = allowed.yes;
        around = null;
        const { elements } = allowed;
        before = { elements, base: print, print, isApproved: true };
        // From here on it is this one that counts, also when the brain gave no more than a spot.
        aims = aims.map((one, i) => {
          const seen = findAgain(one, elements) ?? one.element ?? (i === 0 ? element : null);
          return { ...one, element: seen, label: one.label || (isSolid(seen) ? seen.name : '') };
        });
        // Where the picture never rests, the yes must not be lost to that.
        this.drops.set(line, Math.min(this.drops.get(line) ?? 0, RESTLESS_DROPS - 1));
        continue;
      }
      if (allowed !== 'next') return allowed;

      signal.throwIfAborted();
      this.drops.delete(line);
      const { same } = granted && verdict.kind === 'ask' ? granted : { same: '' };
      const times = this.carriedOut.get(same) ?? 0;
      // It counts from here on, because what is cut short may have been done all the same.
      this.carriedOut.set(same, times + 1);
      const taken = (verdict.kind === 'ask' && verdict.taken) || [];
      const proof = await this.act(named, meantFor(places.deed, (behind ?? front).window, (behindEnd ?? front).window), element, { print, scene: front, list: before.elements, taken }, signal);
      const entry = this.entries.at(-1);
      if (proof.level === 'failed') this.carriedOut.set(same, times);
      else if (same !== '' && entry?.kind === 'step') entry.isAllowed = true;
      return proof;
    }
  }

  /** Puts a text for several fields to the person as a whole. Gives 'next' after a yes. */
  private async askAbout(step: DeedStep, signal: AbortSignal): Promise<Next> {
    let granted: Yes | null = null;
    for (;;) {
      await this.handsFree(signal);
      const scene = await abortable(this.inFront(true), signal);
      const { gone } = this.stillInFront(step, scene);
      if (gone !== undefined) return this.trouble(step, gone);
      const verdict = judge({ step, scene, element: scene.focus, request: this.persons.join('\n'), hidden: this.options.hidden ?? new Set() });
      const allowed = await this.allow(verdict, step, undefined, scene, granted, signal);
      if (typeof allowed === 'string' || 'state' in allowed) return allowed;
      granted = allowed.yes;
    }
  }

  /** Counts how often a line was held back. Gives what comes next, or null when it is time to try it all the same. */
  private dropped(line: string, step: DeedStep, { gone, isOther }: Pick<Gone, 'gone' | 'isOther'>): Next | null {
    const drops = (this.drops.get(line) ?? 0) + 1;
    this.drops.set(line, drops);
    if (drops >= SAME_STEP_TRIES) return this.end('stuck', gone, 'no-effect');
    // A picture that never rests would keep us here for ever, and the brain has now looked three times.
    return drops < RESTLESS_DROPS || isOther ? this.trouble(step, gone) : null;
  }

  /** The window in front. When it matters who gets the keys, a slow program has more time to say what has the focus. */
  private async inFront(isForKeys: boolean): Promise<Scene> {
    const scene = await this.body.front();
    return scene.late && isForKeys ? this.body.front(READ_ALL_BUDGET_MS) : scene;
  }

  private places(step: DeedStep, view: View): { aims: Aim[]; deed: Deed } | { problem: string } {
    const one = (target: Parameters<typeof aim>[0], label: string): Aim | { problem: string } => aim(target, label, view.scene);
    switch (step.do) {
      case 'click':
      case 'move': {
        const place = one(step.at, step.label);
        if ('problem' in place) return place;
        const problem = step.do === 'click' ? tooWide(place, view.scene, 'a click there would hit') : null;
        if (problem) return { problem };
        if (step.do === 'move') return { aims: [place], deed: { do: 'move', at: place.at } };
        // The first click takes the entry and closes the list. The second one would press what was under it.
        const isEntry = place.element?.role === 'list item' && openedList(view.scene) !== undefined;
        return { aims: [place], deed: { do: 'click', at: place.at, button: step.button, count: isEntry ? 1 : step.count, mods: step.mods } };
      }
      case 'drag': {
        const from = one(step.from, '');
        const to = one(step.to, '');
        if ('problem' in from) return from;
        if ('problem' in to) return to;
        const problem = tooWide(from, view.scene, 'that would drag') ?? tooWide(to, view.scene, 'it would be dropped onto');
        if (problem) return { problem };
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
  private async stillThere(aims: Aim[], before: Before, now: Fingerprint): Promise<There | Gone> {
    const result: There = { element: null };
    let later: Element[] | null = null;
    for (const [i, place] of aims.entries()) {
      const own = place.element && place.element.box.w < WIDE ? [place.element.box] : [];
      const stir = stirAround(compare(place.fromList ? before.base : before.print, now), now, place.at, [...this.ours, ...own]);
      const hasMoved = before.isApproved || stir.near || stir.beside || stir.anywhere;
      let there = await this.body.under(place.at);
      // As long as nothing has moved, the list says what is there.
      if (there === undefined && (hasMoved || !place.element)) there = await this.body.under(place.at, READ_ALL_BUDGET_MS);
      if (i === 0) Object.assign(result, { element: there ?? place.element, isLate: there === undefined && (hasMoved || !place.element) });
      if (!hasMoved) continue;
      if (place.element || stir.near) later ??= (await (before.isApproved ? this.body.read(READ_ALL_BUDGET_MS, true, place.at) : this.list())).elements;
      const verdict = standing(place, there ?? null, before.elements, later ?? [], stir);
      if (verdict === 'unsure') result.isUnsure = true;
      if (verdict === 'same' || verdict === 'unsure') continue;
      const isOther = verdict === 'other';
      const isTwin = place.element?.name === there?.name;
      const instead = there?.name && (isOther || !isTwin) ? `; now there: ${there.role} ${quote(there.name, 80)}${isTwin ? ' of something else' : ''}` : '';
      return { ...result, gone: `not carried out, the screen has changed at that place${instead}`, isOther };
    }
    return result;
  }

  /** Letters go to whatever has the focus, so a window that jumped in front must not get them. */
  private stillInFront(step: DeedStep, scene: Scene): There | Gone {
    if (step.do !== 'type' && step.do !== 'press') return { element: null };
    const isOurs = scene.window === this.expected.window || this.clock.now() - this.actedAt < OPENED_MS;
    if (scene.app !== this.expected.app || !isOurs) {
      return { element: scene.focus, gone: `not carried out, another window is in front now: ${quote(scene.title, 120)} (${scene.app})`, isOther: true };
    }
    if (step.do === 'type' && scene.focus && NOT_FOR_TEXT.has(scene.focus.role) && !isForSlider(step, scene)) {
      const instead = scene.focus.role === 'slider' ? 'which takes nothing but a number, as in type "30"' : 'which takes no text. Click the text field first';
      return { element: scene.focus, gone: `not carried out, the keyboard focus is on the ${scene.focus.role} ${quote(scene.focus.name, 80)}, ${instead}`, isOther: true };
    }
    return { element: scene.focus, isLate: scene.late === true };
  }

  /**
   * Turns a verdict into go or no-go, with the person's help when needed. Gives
   * their yes and what was on the screen when they were asked, or 'next' when
   * nothing is in the way.
   */
  private async allow(
    verdict: Verdict, step: DeedStep, place: Aim | undefined, scene: Scene, granted: Yes | null, signal: AbortSignal,
  ): Promise<{ yes: Yes; elements: Element[] } | Next> {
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
    // What may be written into one field may not be written into the next.
    const field = scene.focus && (step.do === 'type' || step.do === 'press') ? [nameOf(scene.focus), cellOf(middle(scene.focus))] : [];
    const what = [reason, about, scene.app, scene.window, ...field];
    const exactly = JSON.stringify([...what, steady(scene.title)]);
    const nearly = JSON.stringify([...what, withoutNumbers(scene.title)]);
    // Where a price runs in the title, it is another one behind every yes. The second yes settles that, unless something would be gone.
    const isSettled = granted !== null && granted.times > 1 && granted.nearly === nearly && reason !== 'delete';
    if (granted?.exactly === exactly || isSettled) return 'next';
    // A yes is for exactly this. A no reaches further: it also holds when the clock in the title goes on.
    const window = [scene.app, scene.window, withoutNumbers(scene.title)];
    // Another row is another thing, even when its button has the same name.
    const row = place && cellOf(place.at);
    const no = JSON.stringify(FOR_THE_WHOLE_WINDOW.has(reason) ? [reason, ...window] : [reason, about, ...window, row]);
    const said = this.persons.length;
    if (this.denied.get(no) === said) {
      if (++this.insists >= INSISTS) return this.end('stuck', '', 'declined');
      return this.trouble(step, 'not carried out. The person said no to this, and a no is final. Write done, and say what is ready and what you left undone');
    }
    const [{ picture }, { elements }] = await abortable(Promise.all([
      this.body.look(), this.body.read(READ_ALL_BUDGET_MS, true, place?.at),
    ]), signal);
    const same = ONCE_IS_ENOUGH.has(reason) ? JSON.stringify([reason, about, scene.app]) : '';
    const before = same === '' ? 0 : this.carriedOut.get(same) ?? 0;
    const request: ApprovalRequest = { step, reason, about, before, app: scene.app, title: scene.title, spot: place?.at ?? null, picture };
    const allowed = await this.withPerson('approval', signal, () => {
      this.emit({ type: 'approval', request });
      return this.options.approve(request, this.whole.signal);
    });
    if (allowed) return { yes: { exactly, nearly, times: granted?.nearly === nearly ? granted.times + 1 : 1, same }, elements };
    if (this.persons.length > said) return this.trouble(step, 'not carried out yet. The person answered in words of their own instead of a plain yes');
    this.denied.set(no, said);
    this.entries.push({ kind: 'no', about });
    return 'fresh';
  }

  private async act(step: DeedStep, deed: Deed, element: Element | null, before: Moment, signal: AbortSignal): Promise<Proof> {
    this.hasNew = false;
    // A step that was cut short may still be letting go of the mouse.
    await abortable(this.acting, signal);
    const record = this.begin(step, step.do === 'click' || step.do === 'move' ? element?.name : '');
    const at = 'at' in deed ? deed.at : 'from' in deed ? deed.from : null;
    if (at) this.emit({ type: 'aim', at });
    const unseen = (): Proof => ({ level: 'reacted', detail: 'carried out, but there was no time to see the result', code: 'paused' });
    const acting = isForSlider(step, before.scene) ? slide(step.text, { body: this.body, clock: this.clock, signal }) : this.body.act(deed);
    this.acting = acting.then(() => {}, () => {});
    /** What a slider said about itself. */
    let told: Proof | void;
    try {
      told = await abortable<Proof | void>(acting, signal);
    } catch (error) {
      // The flag of the guard can reach the hands before its message reaches us.
      if (error instanceof BodyError && error.code === 'paused') this.pause('takeover');
      // The hands stop at once, but they may have been done already. Nobody should think then that it is still to be done.
      if (signal.aborted && await Promise.race([acting.then(() => true, () => false), this.clock.sleep(LAST_WORD_MS).then(() => false)])) {
        this.conclude(record, unseen(), deed);
        throw error;
      }
      const code = signal.aborted ? 'paused' : error instanceof BodyError ? error.code : undefined;
      const detail = signal.aborted ? CUT_SHORT : error instanceof Error ? error.message : String(error);
      const { proof } = this.conclude(record, { level: 'failed', detail, ...(code ? { code } : {}) }, deed);
      if (signal.aborted || code === 'no-guard') throw error;
      return proof;
    }
    this.actedAt = this.clock.now();
    const touched = step.do === 'type' || step.do === 'press' ? before.scene.focus : element;
    if (isSolid(touched)) this.ours.push(touched.box);

    const { pointed, entered } = this;
    if (at) this.pointed = isSolid(element) && lightsUp(element) ? element.box : null;
    this.entered = '';
    this.lookedAt = null;

    const proof = await abortable(this.effect(step, deed, element, { before, told: told ?? null, left: pointed, entered }, signal), signal)
      .catch((error: unknown) => { this.conclude(record, unseen(), deed); throw error; });
    return this.conclude(record, proof, deed).proof;
  }

  private async effect(
    step: DeedStep, deed: Deed, element: Element | null,
    { before, told, left, entered }: { before: Moment; told: Proof | null; left: Box | null; entered: string }, signal: AbortSignal,
  ): Promise<Proof> {
    const proof = told ?? await prove(deed, element, { body: this.body, clock: this.clock, signal, before, restless: this.restless, left });
    // The program calls it something else than the brain did: it should know what it really pressed.
    if (step.do === 'click' && element?.name && step.label !== element.name && !isExactly(step.label, element.name)) {
      proof.detail = `it was ${element.role} ${quote(element.name, 80)}; ${proof.detail}`;
    }
    // A click that misses its button lands on the page behind it, which takes the focus all the same.
    if (step.do === 'click' && element?.role === 'document' && proof.level === 'shown' && step.label && !sameName(step.label, element.name)) proof.level = 'reacted';
    const front = await this.body.front();
    // Nobody waits for this any more, and the next look knows better what is in front.
    signal.throwIfAborted();
    this.expected = front;
    // Another program may have jumped to the front just now, and the next line was not meant for that one.
    this.hasNew = front.app !== before.scene.app && !hasBrought(step, element, proof, front);
    const { sees, hasty } = this.options.brain;
    const found = this.searched(step, before, proof);
    // Nobody has seen yet what the words have brought.
    if (found) this.hasNew = true;
    if (found || proof.level === 'nothing' || proof.level === 'failed') return found ?? await this.unsaved(step, proof, signal) ?? proof;
    // The rest of the answer would count, search or buy with something that nobody meant.
    const [last, field] = [this.steps.at(-2), before.scene.focus];
    const isMeant = step.do === 'type' && (isNextDigit(step.text, last, entered) || (!hasty && goesOn(step.text, last, field)));
    const number = step.do === 'type' && !told && !isMeant ? step.text : '';
    const isAfterAll = !told && last?.proof?.idle && chordOf(last.step) === 'ctrl+a';
    const isOneKey = step.do === 'press' && !step.isCounted && /^(?:backspace|delete)$/.test(chordOf(step));
    const wrong = joinedInField(number, field, front.focus)
      ?? (isAfterAll && step.do === 'type' ? addedTo(step.text, field, front.focus) : isAfterAll && isOneKey ? leftIn(field, front.focus) : null);
    if (wrong) return wrong;
    const isButton = step.do === 'click' && element?.role === 'button';
    if (isButton) this.entered = numberAfterKey(element.name, [], []);
    if (sees && !hasty && before.taken.length === 0) return proof;
    const [listed, hadTexts] = [[...this.listed], this.hasTexts];
    const { now, fresh, first } = await this.news(signal);
    const isSameWindow = front.app === before.scene.app && front.window === before.scene.window;
    const gone = now.complete && isSameWindow ? goneFrom(before.list, before.taken, now.elements) : null;
    if (gone) Object.assign(proof, { level: 'shown', detail: `${gone}; ${proof.detail}`, gone: true });
    if (sees && !hasty) return proof;
    const shown = fresh.map(({ name }) => name);
    // A field that tells its text knows better. And where the last list was without texts, they may have stood there all the time.
    const onScreen = proof.level === 'shown' || !hadTexts ? null : joinedOnScreen(number, listed, shown);
    if (onScreen) return onScreen;
    if (isButton) this.entered = numberAfterKey(element.name, listed, fresh.filter(({ role }) => role === 'text').map(({ name }) => name));
    // A hasty one writes on without knowing what is in the menu, and presses something of the page behind it.
    // Letters change a title at most, and words that can only be read are told with the proof.
    if (hasty && step.do !== 'type') {
      const hasMore = fresh.some(({ role, name }) => role !== 'text' && !this.shown.has(plain(name)));
      this.hasNew ||= hasMore || !now.complete || front.window !== before.scene.window || calm(front.title) !== calm(before.scene.title);
    }
    // A notice may be gone before the next list. Where a whole page has come back, it is what nobody has seen before.
    const names = [fresh, first].map((some) => [...new Set(some.map(({ name }) => plain(name)))]).find(({ length }) => length <= NEWS_AT_MOST) ?? [];
    if (!sees && names.length > 0) proof.detail += `; new on the screen: ${names.map((name) => quote(name, 160)).join(', ')}`;
    return proof;
  }

  /** Follows a search from its first words on. When the list has followed them too, Enter has nothing left to do, and this says so. */
  private searched(step: DeedStep, { print, scene: { focus } }: { print: Fingerprint; scene: Scene }, proof: Proof): Proof | null {
    const isEnter = chordOf(step) === 'enter';
    if (!focus || focus.secret || fieldOf(focus.name) !== 'search' || (step.do !== 'type' && !isEnter)) this.searching = null;
    else if (step.do === 'type') this.searching ??= print;
    return focus && this.searching && isEnter && proof.level === 'nothing' ? searchedBefore(focus, this.searching, print, this.restless) : null;
  }

  /** Where a window asks for the name of the file, Ctrl+S does nothing. That is not the usual silence of this key, after which the file is saved. */
  private async unsaved(step: DeedStep, { level }: Proof, signal: AbortSignal): Promise<Proof | null> {
    if (chordOf(step) !== 'ctrl+s' || level !== 'nothing') return null;
    const buttons = (await this.body.read(READ_BUDGET_MS)).elements.filter(({ role, enabled }) => role === 'button' && enabled);
    signal.throwIfAborted();
    const save = buttons.find(({ name }) => saves(name));
    if (!save || !buttons.some(({ name }) => isWayBack(name))) return null;
    return { level: 'failed', detail: `this window is still open, and its ${quote(save.name, 60)} has not been pressed` };
  }

  /** What has come up since the last list was read, and what of it has never been on any. */
  private async news(signal: AbortSignal): Promise<{ now: Scene; fresh: Element[]; first: Element[] }> {
    const [before, known] = [this.listed, new Set(this.known)];
    const now = await this.body.read(READ_BUDGET_MS, true);
    signal.throwIfAborted();
    this.keepNames(now, true);
    // What a slow program has not told in time is not gone, and would be news the next time.
    if (!now.complete) this.listed = new Set([...before, ...this.listed]);
    const fresh = now.elements.filter(({ name }) => plain(name) !== '' && !before.has(plain(name)));
    return { now, fresh, first: fresh.filter(({ name }) => !known.has(plain(name))) };
  }

  private keepNames(scene: Scene, hasTexts: boolean): void {
    this.hasTexts = hasTexts;
    this.listed = namesIn(scene);
    for (const name of this.listed) this.known.add(name);
  }

  private begin(step: DeedStep, target = ''): StepRecord {
    const startedAt = this.clock.now() - this.startedAt;
    this.firstDeedMs ??= startedAt;
    const record: StepRecord = { n: this.steps.length + 1, step, ...(target ? { target } : {}), proof: null, startedAt, endedAt: null };
    this.steps.push(record);
    this.emit({ type: 'step', record: { ...record } });
    return record;
  }

  private conclude(record: StepRecord, proof: Proof, deed?: Deed): { proof: Proof; tries: number } {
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
    } else if (proof.code !== 'paused' && (proof.level === 'failed' || !(step.do === 'press' && isQuiet(step.keys)))) {
      // The end of a list is no trouble when the next list goes on. A dead button stays dead. What was cut short was not tried.
      tries = this.inVain(line, step.do === 'scroll' || step.do === 'press');
    }
    this.entries.push({ kind: 'step', step, proof, tries, where: deed?.do === 'click' ? cellOf(deed.at) : null });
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

  /** Our hands begin once those of the person are at rest. */
  private async handsFree(signal: AbortSignal): Promise<void> {
    const over = new AbortController();
    this.clock.sleep(HANDS_MS, over.signal).then(() => this.emit({ type: 'hands' }), () => {});
    try {
      await abortable(this.onDuty(), signal);
    } finally {
      over.abort();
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
      state, text, why, steps: this.steps, insisted: this.insists, milliseconds: Math.round(this.clock.now() - this.startedAt),
      firstDeedMs: this.firstDeedMs, turns: this.turns, usage: this.usage, dollars: this.dollars,
    };
  }
}

// ───────────────────────────── small helpers ─────────────────────────────

/** Some programs draw everything themselves and tell nothing about it, apart from the button at most. */
const isSilent = ({ elements }: Scene, button: string): boolean => elements.every(({ name }) => name.trim() === '' || isExactly(name, button));

/** A title without what programs change in it all the time: the number of unread messages, the star of an unsaved text, a clock. */
const steady = (title: string): string => calm(title.replace(/\(\d+\+?\)|\[\d+\+?\]|[*•●]/g, ''));
const withoutNumbers = (title: string): string => title.replace(/[\d.,()[\]*•●▲▼+-]+/g, '').trim();

/**
 * What a yes was given for: exactly this, or this but for the numbers in the title, and how often in a row.
 * `same` finds it again when it is to be done once more.
 */
interface Yes { exactly: string; nearly: string; times: number; same: string }

/** Places in one of these cells are the same. A row of a list is higher. */
const cellOf = ({ x, y }: Spot): string => `${Math.round(x * 50)},${Math.round(y * 50)}`;

function spotOf(step: DeedStep, scene: Scene): string | null {
  if (step.do !== 'click') return null;
  const place = aim(step.at, step.label, scene);
  return 'problem' in place ? null : cellOf(place.at);
}

/** Some click a list once more before they type into it. That would close it, or take what lies in its middle. */
function isOnOpenList({ at, label }: Extract<Step, { do: 'click' }>, scene: Scene): boolean {
  const box = openedList(scene);
  if (!box) return false;
  const place = aim(at, label, scene);
  const element = 'problem' in place ? null : place.element;
  return element?.id === box.id || (element?.role === 'list' && element.name === box.name);
}

/**
 * A hasty brain guesses the number of what it expects to come up. Then its
 * words fit neither to the thing with that number nor to anything else.
 */
function misnamed({ at, label }: Extract<Step, { do: 'click' }>, scene: Scene): string | null {
  const place = at.by === 'element' ? aim(at, label, scene) : null;
  const element = place && !('problem' in place) ? place.element : null;
  if (!element || (element.name === '' && !element.value) || !/[\p{L}\p{N}]/u.test(label)) return null;
  const words = (text: string): string[] => plain(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const [said, there] = [words(label), words(`${element.name} ${element.value ?? ''} ${element.role}`)];
  if (said.some((word) => there.some((other) => other.includes(word) || word.includes(other)))) return null;
  return `because #${element.id} is ${nameOf(element)} and nothing on the list is called ${quote(label, 80)}`;
}

/** Digits that are entered one after the other are meant to stand together. */
function isNextDigit(text: string, last: StepRecord | undefined, clicked: string): boolean {
  const step = last?.step;
  const entered = step?.do === 'type' ? step.text.slice(-1) : step?.do === 'press' ? step.keys.at(-1) : step?.do === 'click' ? clicked.slice(-1) || last!.target : '';
  return /^\d$/.test(text) && /^\d$/.test(entered ?? '');
}

/** "ctrl+a" for the step that presses it, and nothing for any other. */
const chordOf = (step: Step | undefined): string => (step?.do === 'press' ? step.keys.join('+') : '');

const TO_THE_PLACE: ReadonlySet<string> = new Set(['backspace', 'delete', 'end', 'ctrl+end', 'left', 'right']);

/** Whoever has just put the caret behind a number, or has typed it, goes on with it on purpose. A hasty brain only believes that the field is empty. */
function goesOn(text: string, last: StepRecord | undefined, focus: Element | null): boolean {
  const step = last?.step;
  if (step?.do === 'press') return TO_THE_PLACE.has(chordOf(step));
  return step?.do === 'type' && step.text !== '' && step.text !== text && (focus?.beforeCaret ?? focus?.value ?? '').endsWith(step.text);
}

const TOGGLES = new Set(['check box', 'button', 'split button', 'menu item']);

function wouldTurnOff(step: DeedStep, element: Element | null): boolean {
  return step.do === 'click' && step.button === 'left' && step.count === 1 && element?.value === 'on' && TOGGLES.has(element.role);
}

/** Whether these words stand right before the caret, so that they would be there twice. */
function standsThere(text: string, focus: Element | null): boolean {
  const [there, wanted] = [plain(focus?.beforeCaret ?? focus?.value ?? ''), plain(text)];
  // The last letters of a word are not the word, and a single one says nothing.
  return wanted.length > 1 && there.endsWith(wanted) && !/[\p{L}\p{N}]$/u.test(there.slice(0, -wanted.length));
}

/** Whoever names a whole list gets what lies in its middle. */
function tooWide(place: Aim, scene: Scene, what: string): string | null {
  const inside = hitInside(place, scene);
  return inside && `that is the whole ${place.element!.role}, and ${what} #${inside.id} ${quote(inside.name, 80)}. Give the number of what you mean in it`;
}

/** What the keys of Windows itself bring up. */
const SHELL = new Set(['explorer.exe', 'searchhost.exe', 'searchapp.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe']);

/** Whether the program that is in front now is what the step was to bring there. */
function hasBrought(step: DeedStep, element: Element | null, proof: Proof, { app, title }: Scene): boolean {
  switch (step.do) {
    case 'open': return proof.level === 'shown';
    case 'press': return step.keys.includes('win') && SHELL.has(app);
    case 'click': return [step.label, element?.name ?? ''].some((name) => sameName(name, title) || sameName(name, app.replace(/\.exe$/, '')));
    default: return false;
  }
}

const namesIn = (scene: Scene): ReadonlySet<string> => new Set(scene.elements.map(({ name }) => plain(name)).filter(Boolean));

/** By the time the hands begin, another window may be there than the one that was judged. */
function meantFor(deed: Deed, window: number | undefined, goal: number | undefined): Deed {
  if (window === undefined) return deed;
  if (deed.do === 'drag') return { ...deed, window, ...(goal !== undefined && { goal }) };
  return deed.do === 'click' || deed.do === 'type' || deed.do === 'press' ? { ...deed, window } : deed;
}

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

  /** What has arrived and was not taken yet. */
  get left(): readonly T[] { return this.items; }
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
