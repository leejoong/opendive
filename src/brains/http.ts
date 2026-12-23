/**
 * One request to a service, and everything that can go wrong with it.
 *
 * Whatever happens comes out as a ServiceError that says what to do about it.
 * Only the caller's own abort stays what it is.
 */

import { withProtocol } from '../core/addresses.ts';
import { realClock } from '../core/clock.ts';
import { texts } from '../core/i18n.ts';
import { ServiceError, type Hint, type ServiceErrorCode } from '../core/types.ts';

/** Who is asked, with which key and for which model. */
export interface Endpoint {
  /** For messages: 'OpenAI', or 'localhost:11434'. */
  name: string;
  baseUrl: string;
  key: string;
  /** Where a person gets a key. Null for a server that may need none. */
  keyPage: string | null;
  /** What goes with every question, the key among it. */
  headers: Record<string, string>;
  model: string;
  /** The question itself says how long the text may get, so nobody has to see to that. */
  makesRoom: boolean;
  /** The person has typed the address, so it can be wrong. */
  ownAddress: boolean;
}

export interface Question {
  url: string;
  /** A form goes out as it is, everything else as JSON. Without one, the question only asks to be told something. */
  body?: object;
}

/** In milliseconds. */
export interface Timing {
  /** How long the first byte of an answer may take. */
  first: number;
  /** How long the service may be silent after that. */
  silence: number;
  /** How long both may take for a model that thinks without a word. */
  thinking: number;
  /** What came to nothing after more than this is only asked for once more. The model was perhaps at work, and would begin from the beginning. */
  long: number;
  /** The waits before the second try and those after it. */
  pauses: number[];
}

const CLOUD: Timing = { first: 30_000, silence: 30_000, thinking: 120_000, long: 15_000, pauses: [500, 1500] };
/**
 * A server on this computer says nothing before the model is loaded and has
 * read the question, or only that it is still alive. Asking again would make
 * it start from the beginning.
 */
const LOCAL: Timing = { first: 300_000, silence: 300_000, thinking: 300_000, long: 15_000, pauses: [1000] };
/** When a service asks for a longer wait, trying again is up to the caller. */
const LONGEST_PAUSE = 5000;

/** What the services for thinking and those for hearing have in common. */
interface Reachable {
  name: string;
  protocol?: string;
  baseUrl: string;
  ownAddress?: boolean;
  path?: string;
  keyPage: string | null;
  keyHeader?: string;
  headers?: Record<string, string>;
  models: ReadonlyArray<{ id: string }>;
}

/** Fills in what the person left out. */
export function endpoint(service: Reachable, setup: { key: string; model?: string; baseUrl?: string }): Endpoint {
  const typed = withProtocol(setup.baseUrl?.trim() || service.baseUrl);
  // Ollama has two ways in. Most guides name the other one.
  const address = service.protocol === 'ollama' ? typed.replace(/\/v1$/, '') : typed;
  // Few people know that nearly every server wants a /v1 behind its address.
  const baseUrl = service.path && URL.parse(address)?.pathname === '/' ? address + service.path : address;
  const key = setup.key.trim();
  return {
    name: (service.keyPage ? '' : URL.parse(baseUrl)?.host) || service.name,
    baseUrl,
    key,
    keyPage: service.keyPage,
    headers: { ...(key !== '' && (service.keyHeader ? { [service.keyHeader]: key } : { authorization: `Bearer ${key}` })), ...service.headers },
    model: setup.model?.trim() || (service.models[0]?.id ?? ''),
    makesRoom: service.protocol === 'ollama',
    ownAddress: service.ownAddress ?? false,
  };
}

export const timingFor = (to: Endpoint, changes: Partial<Timing>): Timing => ({ ...(to.keyPage ? CLOUD : LOCAL), ...changes });

/** The same with time to think. */
export const patient = (timing: Timing): Timing =>
  ({ ...timing, first: Math.max(timing.first, timing.thinking), silence: Math.max(timing.silence, timing.thinking) });

/** Sends a question and gives the bytes of the answer as they arrive. */
export async function* send(question: Question, to: Endpoint, signal: AbortSignal, timing: Timing): AsyncGenerator<Uint8Array, void, void> {
  checkSetup(to);
  const { url, body } = question;
  const form = body instanceof FormData ? body : null;
  const line = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hangUpAfter = (ms: number): void => {
    timer = setTimeout(() => line.abort(new Silence(to, ms)), ms);
  };
  let connected = false;
  try {
    hangUpAfter(timing.first);
    const response = await fetch(url, {
      ...(body ? { method: 'POST', body: form ?? JSON.stringify(body) } : {}),
      headers: body && !form ? { 'content-type': 'application/json', ...to.headers } : to.headers,
      // Following a redirect could hand the key to another address.
      redirect: 'manual',
      signal: AbortSignal.any([signal, line.signal]),
    });
    connected = true;
    const inOnePiece = body && 'stream' in body && response.headers.get('content-type')?.startsWith('application/json');
    if (!response.ok || inOnePiece) {
      const said = await response.text().catch(() => '');
      // Where a stream was asked for, plain JSON is a complaint with status 200, or comes from a server that cannot stream.
      if (!response.ok || !/"(choices|candidates|message)"\s*:\s*[[{]/.test(said)) throw explain(said, to, response);
      yield Buffer.from(`data: ${understand(said, to, (answer) => JSON.stringify(answer))}\n\n`);
      return;
    }
    for await (const chunk of response.body ?? []) {
      // The clock stands still while the caller is busy with what it got.
      clearTimeout(timer);
      yield chunk;
      hangUpAfter(timing.silence);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ServiceError) throw error;
    if (connected) throw brokenOff(to);
    const { cause } = error as { cause?: { code?: string } };
    const noLine = advice('network', to, to.keyPage ? 'offline' : 'not-running', cause?.code);
    // A server at home that is not running will not run in a second either.
    noLine.passing = to.keyPage !== null || cause?.code !== 'ECONNREFUSED';
    throw noLine;
  } finally {
    clearTimeout(timer);
  }
}

/** For services that answer in one piece. */
export async function answerTo<Said, Answer>(
  question: Question, to: Endpoint, read: (said: Said) => Answer, signal: AbortSignal, timing: Timing,
): Promise<Answer> {
  for (let tries = 0; ; tries++) {
    const began = performance.now();
    try {
      const chunks: Uint8Array[] = [];
      for await (const chunk of send(question, to, signal, timing)) chunks.push(chunk);
      return understand(Buffer.concat(chunks).toString(), to, read);
    } catch (error) {
      await pauseOrThrow(error, tries, performance.now() - began, signal, timing);
    }
  }
}

/** Waits a little before another try, or throws the error when another try is of no use. This one has taken so many milliseconds. */
export async function pauseOrThrow(error: unknown, tries: number, took: number, signal: AbortSignal, timing: Timing): Promise<void> {
  if (!(error instanceof ServiceError) || !error.passing) throw error;
  const isLong = took > timing.long;
  const pause = isLong && tries > 0 ? undefined : timing.pauses[tries];
  const asked = (error.retryAfter ?? 0) * 1000;
  if (pause === undefined && (isLong || (error instanceof Complaint && error.staysBroken))) error.passing = false;
  if (pause === undefined || asked > LONGEST_PAUSE) throw error;
  await realClock.sleep(Math.max(pause, asked), signal);
}

/** Takes JSON apart. What comes over the line can be anything, and must not end in a TypeError. */
export function understand<Said, Answer>(json: string, to: Endpoint, read: (said: Said) => Answer): Answer {
  try {
    return read(JSON.parse(json));
  } catch (error) {
    throw error instanceof ServiceError ? error : advice('network', to, 'unreadable');
  }
}

/** These would fail anyway, but with a message that quotes the key or helps nobody. */
function checkSetup(to: Endpoint): void {
  // A service has told the person where it is. Of a server of their own they have to know that themselves.
  if (to.keyPage && (to.baseUrl === '' || to.baseUrl.includes('{'))) throw advice('request', to, 'needs-address');
  if (!/^https?:$/.test(URL.parse(to.baseUrl)?.protocol ?? '')) throw advice('request', to, 'no-address');
  if (to.key === '' && to.keyPage) throw advice('key', to, 'needs-key', to.keyPage);
  if (/[^\x21-\x7e]/.test(to.key)) throw advice('key', to, 'broken-key');
}

// ───────────────────────────── what went wrong ─────────────────────────────

/** A complaint of the server, word for word: what it did not like can perhaps be left out. */
export class Complaint extends ServiceError {
  readonly said: string;
  /** Whether the form of the question can be the reason. Being busy or out of money has others. */
  readonly aboutTheQuestion: boolean;
  /** The screen is too long for the model, whatever else goes with it. */
  readonly noRoom: boolean;
  /** At home nobody comes to repair what breaks down with every try, and each one may load the model anew. */
  readonly staysBroken: boolean;
  constructor({ code, message, retryAfter, details }: ServiceError, said: string, status: number, isHome: boolean) {
    super(code, message, retryAfter);
    this.details = details;
    this.said = said;
    this.noRoom = NO_ROOM.test(said);
    this.staysBroken = isHome && status === BROKE_DOWN;
    // Servers at home answer with 500 to what they cannot do. And a shorter answer may still be paid for.
    this.aboutTheQuestion = ((code === 'request' || code === 'busy') && [400, 413, 415, 422, 500, 501].includes(status)) || (code === 'quota' && AFFORDS.test(said));
  }
}

/** The line is open, but nothing comes. A model may be thinking all the time, and the service does not say so. */
export class Silence extends ServiceError {
  constructor(to: Endpoint, ms: number) {
    const { message, details } = advice('network', to, 'silent', String(Math.round(ms / 1000)));
    super('network', message, null, to.keyPage !== null);
    this.details = details;
    this.taken = true;
  }
}

/** The model only reads. It can still work, with the screen as text. */
export class NoPictures extends ServiceError {
  constructor(to: Endpoint) {
    const { message, details } = advice('request', { name: to.model }, 'only-reads');
    super('request', message);
    this.details = details;
  }
}

/** An error we know something about that helps. */
function advice(code: ServiceErrorCode, { name: who }: Pick<Endpoint, 'name'>, is: Hint['is'], more = ''): ServiceError {
  const details: Hint = { is, who, more };
  return Object.assign(new ServiceError(code, texts('en').hint(details)), { details });
}

/** An error in our words, with some of the service's behind them. */
export function trouble(code: ServiceErrorCode, to: Endpoint, words = '', retryAfter: number | null = null, status = 0): ServiceError {
  const what = {
    key: 'did not accept the key',
    quota: 'says that the account has no credit left or has reached its limit',
    model: `has no model "${to.model}"`,
    busy: status === BROKE_DOWN ? 'broke down' : 'is busy or gets too many requests',
    network: 'gave no complete answer',
    refused: 'declined to answer',
    request: 'did not accept the request',
  }[code];
  const quoted = withoutKey(words, to).replace(/\s+/g, ' ').trim().slice(0, 300);
  const error = new ServiceError(code, `${to.name} ${what}${quoted === '' ? '' : `: ${quoted}`}`, retryAfter);
  return Object.assign(error, { details: quoted === '' ? '' : `${to.name}: ${quoted}` });
}

/** Some services repeat the key in their complaint. A very short one is made up for a server at home, and stands in the middle of other words. */
const withoutKey = (words: string, { key }: Endpoint): string => (key.length < 8 ? words : words.replaceAll(key, '(key)'));

export const brokenOff = (to: Endpoint): ServiceError => Object.assign(advice('network', to, 'broken-off'), { taken: true });

/**
 * Names that tell more than the status does. Each service puts them in another
 * place (code, type, status, details), so any place counts. MiniMax answers
 * "200 OK" and puts a number of its own into a "status_code".
 */
const NAMES: ReadonlyArray<[ServiceErrorCode, RegExp]> = [
  ['key', /"(API_KEY_INVALID|INVALID_API_KEY|invalid_api_key)"|"status_code":\s*(1004|2049|2057)\b|incorrect api key/i],
  ['quota', /"(insufficient_quota|credit_balance_exhausted|\w+_(spend|usage)_limit_(exceeded|reached)|billing_error|FAILED_PRECONDITION|NOT_ENOUGH_BALANCE|exceeded_current_quota_error|payment_required|1113)"|"status_code":\s*(1008|2053|2056|2067)\b|PerDay|credit balance is too low|insufficient balance|reached your specified .*usage limits/i],
  ['refused', /"(\w+_policy(_violation)?|refusal|flagged_input)"|"status_code":\s*(1026|1027)\b|violating our usage polic/],
  ['model', /"(model_not_(found|supported|available)|invalid_model|1211)"|"status_code":\s*(2022|2061)\b|model\b.{0,120}\b(does not exist|not found|not available|is not a valid model)/i],
];
/** What does not fit into a model is about its context, whatever else it is called. */
const NO_ROOM = /exceed_context_size|context_length_exceeded|(maximum|available|exceeds? the) .{0,20}(context|allowed) (length|size|window)|fit in context|(longer|greater) than the (context|maximum model) length|max_kv_size/i;
/** OpenRouter sets the money for the longest answer aside before it asks. */
const AFFORDS = /can only afford \d/i;
const BROKE_DOWN = 500;
/** Names and numbers that stand for a status that begins with 5. */
const PASSING = /"(server_error|api_error|timeout_error|overloaded_error|rate_limit_error|rate_limit_exceeded)"|"status_code":\s*(100[0-2]|1024|1033|1039|1041|1045|204[5-7]|206[246])\b/;

/** Makes sense of a service's complaint: the body of a failed request, or an event in the middle of a stream. */
export function explain(text: string, to: Endpoint, response?: Response): Complaint {
  const { words, code } = complaintIn(text);
  const status = response?.ok === false ? response.status : typeof code === 'number' && code >= 400 && code < 600 ? code : statusOf(text, response);
  return new Complaint(inOurWords(text, words, status, to, response), withoutKey(text, to), status, to.keyPage === null);
}

/**
 * For a complaint without a number. One that comes instead of an answer is about the question. Once the answer has
 * begun the question was accepted, so something broke on the way, unless the words say otherwise.
 */
function statusOf(text: string, response?: Response): number {
  // 202 is how NVIDIA says that the question still waits its turn.
  if (PASSING.test(text) || response?.status === 202) return 503;
  return response || NO_ROOM.test(text) || /"invalid_\w+"/.test(text) ? 400 : BROKE_DOWN;
}

function inOurWords(text: string, words: string, status: number, to: Endpoint, response?: Response): ServiceError {
  const wait = waitFor(text, response);
  // Money that is only set aside for other questions comes back when they are answered.
  const kind = status === 402 && wait !== null ? 'busy' : NAMES.find(([, names]) => names.test(text))?.[0] ?? kindOf(status);
  if (kind === 'key' && status !== 403) {
    // Quoting the service is no option: some repeat a part of the key.
    return to.key === '' ? advice(kind, to, 'needs-key') : advice(kind, to, 'check-key', to.keyPage ?? '');
  }
  // Whoever has no such model says so. Whoever does not say so has nothing at all at this address, unless we know the address.
  if (kind === 'model' && to.ownAddress && !/model|endpoints|deployment/i.test(text)) {
    return advice('request', to, 'nothing-there', to.makesRoom ? '' : '/v1');
  }
  // Ollama was told how much room to make, so nobody could start it any better.
  if (kind === 'request' && NO_ROOM.test(text)) return advice(kind, to, to.keyPage ? 'small-model' : to.makesRoom ? 'long-screen' : 'small-room');
  // An error page made for browsers says less than its number.
  const helpful = words.trim() !== '' && !/^\s*</.test(words);
  return trouble(kind, to, helpful ? words : response ? `status ${status}` : '', wait, status);
}

function complaintIn(text: string): { words: string; code: unknown } {
  let error;
  try {
    // Google puts it in a list for some requests, Cloudflare always.
    const [said] = [JSON.parse(text)].flat();
    error = said?.error ?? said?.errors?.[0] ?? said?.base_resp ?? said;
  } catch {
    error = text;
  }
  const words = typeof error === 'string' ? error : error?.message ?? error?.detail ?? error?.status_msg ?? error?.title ?? '';
  return { words: typeof words === 'string' ? words : JSON.stringify(words), code: error?.code };
}

function kindOf(status: number): ServiceErrorCode {
  if (status === 401 || status === 403) return 'key';
  // 412 is how Fireworks says that the account is suspended.
  if (status === 402 || status === 412) return 'quota';
  if (status === 404) return 'model';
  // 498 is how Groq says that it has no room.
  if (status === 408 || status === 429 || status >= 498) return 'busy';
  return 'request';
}

/** Seconds. Most services say it in a header, as a number or a date. Google says it in the body. */
function waitFor(text: string, response?: Response): number | null {
  const wait = response?.headers.get('retry-after') ?? /"retryDelay":\s*"([\d.]+)s"/.exec(text)?.[1];
  if (!wait) return null;
  const seconds = Number.isNaN(Number(wait)) ? (Date.parse(wait) - Date.now()) / 1000 : Number(wait);
  return Number.isNaN(seconds) ? null : Math.max(0, seconds);
}
