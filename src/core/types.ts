/**
 * The words every part of OpenDive shares. Nothing in here runs.
 *
 *   Body   sees and touches one desktop (the real one, or the practice desk)
 *   Brain  turns a picture and a request into a stream of script lines
 *   Ears   turn recorded speech into words
 *   Session  is the loop between them, with the rules about asking and proving
 */

// ───────────────────────────── places ─────────────────────────────

/** A spot on the display: 0 to 1 from left to right and from top to bottom. */
export interface Spot {
  x: number;
  y: number;
}

/** A rectangle on the display, in the same 0 to 1 measure. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Button = 'left' | 'right' | 'middle';
export type Direction = 'up' | 'down' | 'left' | 'right';

// ───────────────────────────── seeing ─────────────────────────────

/** A coarse grey copy of the display. Cheap to compare, useless to read. */
export interface Fingerprint {
  cols: number;
  rows: number;
  /** One byte of brightness per cell, row by row. */
  luma: Uint8Array;
}

export interface Picture {
  mime: 'image/jpeg' | 'image/png';
  data: Uint8Array;
  width: number;
  height: number;
}

/** One look at the display. */
export interface Frame {
  id: number;
  /** When the pixels were taken, on the clock of performance.now(). */
  at: number;
  picture: Picture;
  print: Fingerprint;
  /** Apps on the hidden list that were painted over in this picture. */
  covered: string[];
}

/** Something on the screen that a program describes to screen readers. */
export interface Element {
  /** Valid for the scene it came with, and for no other. */
  id: number;
  /** 'button', 'edit', 'link', 'check box', 'menu item', 'tab', 'list item' … */
  role: string;
  name: string;
  box: Box;
  /** What a text field holds. Never filled in for a secret field. */
  value?: string;
  /** The text right in front of the caret, for the focused element when it can be read. */
  beforeCaret?: string;
  enabled: boolean;
  focused: boolean;
  /** A password field. */
  secret: boolean;
}

/** Which program is in front, and what it says about itself. */
export interface Scene {
  /** Program name without a path, lower case: 'notepad.exe', or 'mail' on the practice desk. */
  app: string;
  /** The title of the window in front. */
  title: string;
  /** The window runs as administrator, so Windows throws our input away. */
  elevated: boolean;
  /** The element with the keyboard focus. */
  focus: Element | null;
  elements: Element[];
  /** False when reading took too long or the list was cut. */
  complete: boolean;
}

// ───────────────────────────── acting ─────────────────────────────

/** What the hands can do, with every place already worked out. */
export type Deed =
  | { do: 'move'; at: Spot }
  | { do: 'click'; at: Spot; button: Button; count: 1 | 2 | 3; mods: string[] }
  | { do: 'drag'; from: Spot; to: Spot }
  | { do: 'scroll'; at: Spot | null; direction: Direction; notches: number }
  | { do: 'type'; text: string }
  | { do: 'press'; keys: string[] }
  | { do: 'open'; what: string };

export type BodyErrorCode =
  | 'paused' // the person took over in the middle
  | 'elevated' // the window runs as administrator
  | 'blocked' // Windows did not carry the input out
  | 'covered' // the target belongs to an app on the hidden list
  | 'ourselves' // the target is a window of OpenDive
  | 'not-found' // no such app
  | 'unsupported'
  | 'no-guard'; // the takeover guard is not answering, so the hands stay still

export class BodyError extends Error {
  readonly code: BodyErrorCode;
  constructor(code: BodyErrorCode, message: string) {
    super(message);
    this.name = 'BodyError';
    this.code = code;
  }
}

export type BodySignal =
  | { type: 'takeover'; by: 'mouse' | 'wheel' | 'keyboard' }
  | { type: 'stop' }
  | { type: 'talk'; down: boolean };

export interface Body {
  /** 'windows' or 'practice'. */
  readonly kind: string;
  /** The newest picture of the display. */
  look(): Promise<Frame>;
  /** Only the fingerprint of the newest picture. Meant to be called many times a second. */
  glance(): Promise<Fingerprint>;
  /**
   * Program in front, focus and elements. Gives back what it has when the time
   * is up. With texts, the list also holds what is only there to be read
   * (role 'text'), for a brain that cannot look at the picture.
   */
  read(budgetMs: number, withTexts?: boolean): Promise<Scene>;
  /** Like read(), without the list of elements. Fast enough to call after every step. */
  front(): Promise<Scene>;
  /** The element under a spot, or null when the program does not say. */
  under(at: Spot): Promise<Element | null>;
  /** Carries one deed out. Rejects with a BodyError. */
  act(deed: Deed): Promise<void>;
  /** Resolves once a hand on the mouse or keyboard really sends 'takeover' (or no longer does). */
  arm(on: boolean): Promise<void>;
  /** Lets go of every key and button at once and ends the running deed. */
  letGo(): void;
  onSignal(listener: (signal: BodySignal) => void): () => void;
  close(): Promise<void>;
}

// ───────────────────────────── thinking ─────────────────────────────

/** Where a script line points: a spot on the picture, or an element by its number. */
export type Target = { by: 'spot'; spot: Spot } | { by: 'element'; id: number };

/**
 * One line of the script a brain writes.
 *
 * `careful` is the brain's own mark that a step has consequences. It can only
 * add a question to the person, never remove one.
 */
export type Step =
  | { do: 'click'; at: Target; button: Button; count: 1 | 2 | 3; mods: string[]; label: string; careful: boolean }
  | { do: 'move'; at: Target; label: string; careful: boolean }
  | { do: 'drag'; from: Target; to: Target; label: string; careful: boolean }
  | { do: 'scroll'; at: Target | null; direction: Direction; notches: number; careful: boolean }
  | { do: 'type'; text: string; careful: boolean }
  | { do: 'press'; keys: string[]; careful: boolean }
  | { do: 'open'; what: string; careful: boolean }
  | { do: 'wait'; ms: number }
  | { do: 'look' }
  | { do: 'point'; at: Target; text: string }
  | { do: 'say'; text: string }
  | { do: 'note'; text: string }
  | { do: 'ask'; question: string }
  | { do: 'done'; text: string }
  | { do: 'stuck'; text: string };

/** How a brain counts places: in pixels of the picture, or from 0 to 1000 on both sides. */
export type Measure = 'pixels' | 'thousand';

/** Everything a brain gets for one answer. Each turn stands alone. */
export interface Turn {
  system: string;
  text: string;
  picture: Picture | null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface Brain {
  /** What the person sees, such as 'gpt-6-luna'. */
  readonly label: string;
  /**
   * Whether it can look at pictures. A language model that only reads gets the
   * screen as a list of names and texts, and its turns carry no picture.
   */
  readonly sees: boolean;
  readonly measure: Measure;
  /** Dollars per million tokens, when known. */
  readonly price: { input: number; output: number } | null;
  /** Streams the answer as it is written, and ends with what it used. */
  think(turn: Turn, signal: AbortSignal): AsyncGenerator<string, Usage, void>;
}

/** Why a brain or the ears could not answer, in a form the person can act on. */
export type ServiceErrorCode = 'key' | 'quota' | 'model' | 'busy' | 'network' | 'refused' | 'request';

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  /** Seconds to wait before another try, when the service said so. */
  readonly retryAfter: number | null;
  constructor(code: ServiceErrorCode, message: string, retryAfter: number | null = null) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

// ───────────────────────────── hearing ─────────────────────────────

export interface Ears {
  readonly label: string;
  /** 16-bit mono WAV in, words out. An empty string means nothing was said. */
  hear(wav: Uint8Array, language: string | null, signal: AbortSignal): Promise<string>;
}

// ───────────────────────────── proving ─────────────────────────────

/**
 * What the computer itself showed after a step.
 *
 *   shown    the thing asked for can be read back: the field holds the text, the app is in front
 *   reacted  the screen changed, which is likely but not certain to be the right change
 *   nothing  no visible reaction at all
 *   failed   the step could not be carried out
 */
export type ProofLevel = 'shown' | 'reacted' | 'nothing' | 'failed';

export interface Proof {
  level: ProofLevel;
  /** In plain English, for the brain. */
  detail: string;
  /** Why a step failed, so that the app can say it in the person's language. */
  code?: BodyErrorCode;
}

// ───────────────────────────── asking ─────────────────────────────

/** Why a step needs the person's yes. Each has a sentence in every language of the app. */
export type Reason =
  | 'send' | 'delete' | 'pay' | 'publish' | 'install' | 'run-command' | 'account' | 'permission'
  | 'address' | 'personal' | 'close-unsaved' | 'brain';

export type Verdict =
  | { kind: 'go' }
  | { kind: 'ask'; reason: Reason; about: string }
  | { kind: 'refuse'; reason: 'secret-field' | 'covered-app' | 'ourselves'; about: string };

export interface ApprovalRequest {
  step: Step;
  reason: Reason;
  /** What is about to be pressed, typed or opened, word for word. */
  about: string;
  app: string;
  title: string;
  /** Where it will happen, to cut the right piece out of the picture. */
  spot: Spot | null;
  picture: Picture | null;
}

// ───────────────────────────── the session ─────────────────────────────

/** Languages the app speaks. */
export type Language = 'en' | 'ko';

export type SessionState =
  | 'working'
  | 'paused' // the person took over, or is typing
  | 'approval' // waiting for yes or no
  | 'question' // waiting for an answer
  | 'done'
  | 'stuck'
  | 'stopped'
  | 'failed';

export interface StepRecord {
  n: number;
  step: Step;
  /** Null while it is running. */
  proof: Proof | null;
  /** Milliseconds from the start of the session. */
  startedAt: number;
  endedAt: number | null;
}

export type SessionEvent =
  | { type: 'state'; state: SessionState; why?: string }
  | { type: 'step'; record: StepRecord }
  | { type: 'say'; text: string }
  | { type: 'point'; at: Spot; text: string }
  | { type: 'aim'; at: Spot }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'question'; question: string }
  /** The service did not answer; the same question is asked again after a while. */
  | { type: 'retry'; code: ServiceErrorCode; seconds: number }
  | { type: 'usage'; usage: Usage; dollars: number | null };

/** Why a session ended without being done, when it was not the brain that said so. */
export type EndReason =
  | 'turns' | 'dollars' // a limit was reached
  | 'no-effect' // the same step kept having no effect
  | 'silent' // the brain sent no usable step
  | 'body' // eyes or hands broke
  | ServiceErrorCode;

export interface Outcome {
  state: 'done' | 'stuck' | 'stopped' | 'failed';
  /** The brain's closing sentence, or the technical side of what went wrong. */
  text: string;
  why: EndReason | null;
  steps: StepRecord[];
  milliseconds: number;
  /** From the request to the first deed. */
  firstDeedMs: number | null;
  turns: number;
  usage: Usage;
  dollars: number | null;
}
