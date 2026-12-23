/**
 * Models that were trained to use computers have learned an answer form of
 * their own, and fall back into it whatever they are asked for. These are the
 * usual ones:
 *
 *   {"name": "computer_use", "arguments": {"action": "left_click", "coordinate": [512, 300]}}
 *   Action: click(start_box='(512,300)')
 *   pyautogui.click(x=512, y=300)
 *
 * Here they are put into the words of our script. Everything else comes after
 * that, so the rules and the proof are the same for every accent.
 */

import { MODIFIERS, keyName } from './keys.ts';

type Given = Readonly<Record<string, unknown>>;

interface Call {
  name: string;
  /** What was handed over by name, and what without one. */
  given: Given;
  bare: readonly unknown[];
}

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z]/g, '');

const ACTS: ReadonlyMap<string, string> = new Map(Object.entries({
  click: 'click left_click left_single single_click tap click_at click_element click_desktop',
  double: 'double double_click left_double double_tap',
  triple: 'triple triple_click',
  right: 'right right_click right_single',
  middle: 'middle middle_click',
  move: 'move mouse_move move_to move_mouse hover hover_at',
  drag: 'drag left_click_drag drag_to drag_and_drop swipe select',
  scroll: 'scroll scroll_at scroll_document wheel',
  hscroll: 'hscroll',
  type: 'type type_text type_text_at input_text input write typewrite write_desktop',
  press: 'press key keys hotkey press_key keypress key_combination',
  wait: 'wait sleep wait_5_seconds',
  look: 'look screenshot take_screenshot',
  open: 'open open_app launch launch_app open_url visit_url goto navigate',
  back: 'history_back go_back',
  say: 'say speak',
  note: 'note pause_and_memorize_fact',
  ask: 'ask ask_user ask_user_question interact call_user',
  done: 'done terminate finished finish complete answer',
  stuck: 'stuck fail infeasible',
}).flatMap(([act, names]) => names.split(' ').map((name) => [plain(name), act] as const)));

const STARTS = ['start_coordinate', 'coordinate1', 'start_box', 'start_point', 'start'];
const GOALS = ['end_coordinate', 'coordinate2', 'end_box', 'end_point', 'end'];
const PLACES = ['coordinate', 'coordinates', 'point', 'position', 'center', 'box', 'bbox', 'bbox_2d', 'point_2d', 'target', ...STARTS];
const ELEMENTS = ['element', 'element_id', 'index', 'id', 'ref', 'target'];
const TEXTS = ['text', 'content', 'message', 'answer', 'question', 'fact', 'reason', 'value'];
/** Of these, plus means further down the page. For a wheel, plus is up. */
const DOWNWARD = ['scroll_y', 'dy', 'delta_y'];
const AMOUNTS = ['scroll_amount', 'amount', 'clicks', 'pixels', 'magnitude', ...DOWNWARD];

/** The beginning of a call whose text has a line break in it. */
const UNFINISHED = /^\s*(?:[*_#>-]{0,3}action[*_]{0,3}:\s*)?(?:(?:pyautogui|computer)\.)?([a-z]\w*)\((?:\w+\s*=\s*)?["'](?!.*\)\s*$)/i;

/** Whether something begins here that may go on over several lines. */
export const opensCall = (line: string): boolean =>
  /^\s*(?:<tool_call>|<function=|\{|\[\s*\{)/.test(line) || ACTS.has(plain(UNFINISHED.exec(line)?.[1] ?? ''));

export class Accent {
  /** Where the pointer was sent last. Some only say where a drag ends. */
  private pointer: string | null = null;

  /** The same in lines of our script, or null when the text is in none of these forms, or not whole yet. */
  translate(text: string): string[] | null {
    return callsIn(text.replace(/<\/?tool_call>/g, '').trim())?.flatMap((call) => this.say(call)) ?? null;
  }

  private say({ name, given, bare }: Call): string[] {
    const act = ACTS.get(plain(name));
    const place = placeIn(given, bare);
    const written = [...TEXTS.map((key) => given[key]), ...bare].find((it) => typeof it === 'string' || typeof it === 'number') ?? '';
    const text = JSON.stringify(String(written));
    switch (act) {
      case undefined: return name === '' ? [] : [name];
      case 'click':
      case 'double':
      case 'triple':
      case 'right':
      case 'middle': return [`${pressed(act, given)} ${this.onto(place, label(given, bare))}`];
      case 'move': return [`move ${this.onto(place, label(given, bare))}`];
      case 'drag': {
        const path = Array.isArray(given.path) ? given.path.map(spotIn) : [];
        const goal = path.at(-1) ?? spotIn(first(given, GOALS)) ?? pairIn(given, ['end_', 'destination_', 'to_'], '') ?? pairIn(given, [''], '2');
        const start = path[0] ?? spotIn(first(given, STARTS)) ?? pairIn(given, ['start_', 'from_'], '') ?? pairIn(given, [''], '1');
        return [`drag ${start ?? (goal ? place : this.pointer) ?? ''} -> ${this.at(goal ?? place)}`];
      }
      case 'scroll':
      case 'hscroll': return [`scroll ${place ?? ''} ${turned(act, given, bare)}`];
      case 'type': return [
        ...(place ? [`click ${this.at(place)}${label(given, [])}`] : []),
        ...(isTrue(given.clear_before_typing) || isTrue(given.delete_existing_text) ? ['press ctrl+a'] : []),
        `type ${text}`,
        ...(isTrue(given.press_enter) ? ['press enter'] : []),
      ];
      case 'press': return presses(first(given, ['keys', 'key', 'hotkey', 'text']) ?? bare, Number(given.presses ?? 1));
      case 'wait': return [given.ms === undefined ? `wait ${numberIn(first(given, ['time', 'seconds', 'duration']) ?? bare[0]) ?? 1}s` : `wait ${numberIn(given.ms) ?? 500}ms`];
      case 'open': return [`open ${JSON.stringify(first(given, ['url', 'app', 'app_name', 'name']) ?? written)}`];
      case 'back': return ['press alt+left'];
      case 'ask': return [`${written === '' ? 'stuck' : 'ask'} ${text}`];
      case 'done': return [`${/fail|infeasible/i.test(String(given.status)) ? 'stuck' : 'done'} ${text}`];
      default: return [`${act} ${text}`];
    }
  }

  /** A name without a place is looked up in the list. Without either, it happens where the pointer is. */
  private onto(place: string | null, name: string): string {
    if (place !== null || name === '') return this.at(place) + name;
    this.pointer = null;
    return name;
  }

  private at(place: string | null): string {
    this.pointer = place ?? this.pointer;
    return this.pointer ?? '';
  }
}

// ───────────────────────────── the three forms ─────────────────────────────

const isObject = (value: unknown): value is Given => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTrue = (value: unknown): boolean => /^true$/i.test(String(value));
const first = (given: Given, keys: readonly string[]): unknown => keys.map((key) => given[key]).find((it) => it !== undefined && it !== null);

function parsed(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

function callsIn(text: string): Call[] | null {
  if (/^[[{]/.test(text)) {
    // Some put real line breaks into a text.
    const value = parsed(text) ?? parsed(text.replaceAll('\n', String.raw`\n`));
    return value === undefined ? null : [value].flat().filter(isObject).map((one) => unwrap(one));
  }
  const xml = /^<function=([\w.-]+)>([\s\S]*)<\/function>/.exec(text);
  if (xml) {
    const given = Object.fromEntries([...xml[2]!.matchAll(/<parameter=(\w+)>\s*([\s\S]*?)\s*<\/parameter>/g)]
      .map(([, key, value]) => [key!, /^[[{]/.test(value!) ? parsed(value!) ?? value! : value!]));
    return [unwrap({ name: xml[1]!, arguments: given })];
  }
  const calls = text.split(/;\s*(?=(?:pyautogui|computer|time)\.)/).map(spokenCall);
  return calls.every((call) => call !== null) ? calls : null;
}

/** {"name": "computer_use", "arguments": {"action": "left_click", …}}: the innermost name is the act. */
function unwrap(value: Given, outer?: string): Call {
  if (isObject(value.function)) return unwrap(value.function);
  const name = [value.action, value.action_type, ...(outer === undefined ? [value.tool_name, value.name, value.type] : [])].find((it) => typeof it === 'string') as string | undefined ?? outer;
  const inner = [value.tool_call, value.arguments, value.args, value.parameters, value.action]
    .map((it) => (typeof it === 'string' && it.startsWith('{') ? parsed(it) : it)).find(isObject);
  return inner ? unwrap(inner, name) : { name: name ?? '', given: value, bare: [] };
}

/** Our own steps are written like calls too: click(#4), press(ctrl+s). Those are understood without this. */
const OURS = /^(?:say|click|double|triple|right|middle|move|drag|scroll|type|press|open|wait|look|point|note|ask|done|stuck)$/i;
const ARGUMENT = /\s*(?:([a-z_]\w*)\s*=\s*)?("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\[[^\]]*\]|\([^)]*\)|[^,'"()[\]]+)\s*(?:,|$)/giy;

function spokenCall(text: string): Call | null {
  const [, maker = '', name = '', inside = ''] = /^((?:pyautogui|computer|time)\.)?([a-z]\w*)\(([\s\S]*)\)$/i.exec(text.trim()) ?? [];
  if (name === '' || (maker === '' && OURS.test(name) && !/^\s*(?:["'[]|\w+\s*=)/.test(inside))) return null;
  const given: Record<string, unknown> = {};
  const bare: unknown[] = [];
  let read = 0;
  for (const [whole, key, value] of inside.matchAll(ARGUMENT)) {
    if (key === undefined) bare.push(valueOf(value!)); else given[key] = valueOf(value!);
    read += whole.length;
  }
  return read < inside.trimEnd().length ? null : { name, given, bare: bare.flat() };
}

/** A value as Python writes it. */
function valueOf(written: string): unknown {
  const text = written.trim();
  if (/^['"]/.test(text)) {
    const marks = /^(?:"""|''')/.test(text) ? 3 : 1;
    return unescape(text.slice(marks, -marks));
  }
  if (/^[[(]/.test(text)) return (text.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?/g) ?? []).map(valueOf);
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : text;
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\', '/': '/' };

/** C:\Users as it stands in a program, and not as it would have to be written: C:\\Users. */
const BARE_PATH = /^[C-Zc-z]:\\(?!\\)/;

/**
 * The escapes of JSON and Python, but a stray backslash stays what it is.
 * C:\new\table.txt holds neither a line break nor a tab. Only at its end, or
 * behind the name of a file, a path can be followed by one.
 */
export function unescape(text: string): string {
  const isPath = BARE_PATH.test(text);
  return text.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (whole, code: string | undefined, sign: string | undefined, at: number) => {
    const isPart = isPath && /[nrtu]/.test(whole[1]!) && at + whole.length < text.length && !/\.\w{2,5}$/.test(text.slice(0, at));
    if (isPart) return whole;
    if (code !== undefined) return String.fromCharCode(parseInt(code, 16));
    return ESCAPES[sign!] ?? whole;
  });
}

// ───────────────────────────── their words in ours ─────────────────────────────

const numberIn = (value: unknown): number | null => (value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

/** "512,300" out of [512, 300], "(512,300)", "<point>512 300</point>" or {"x": 512, "y": 300}. Of a box it is the middle. */
function spotIn(value: unknown): string | null {
  const numbers = (isObject(value) ? Object.values(value) : [value]).join(' ').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const [a, b, c, d] = numbers;
  if (a === undefined || b === undefined || numbers.some((number) => number < 0)) return null;
  if (numbers.length === 2) return `${a},${b}`;
  return numbers.length === 4 ? `${(a + c!) / 2},${(b + d!) / 2}` : null;
}

/** end_x and end_y, or x2 and y2. */
function pairIn(given: Given, before: readonly string[], after: string): string | null {
  const found = before.find((start) => given[`${start}x${after}`] !== undefined && given[`${start}y${after}`] !== undefined);
  return found === undefined ? null : spotIn([given[`${found}x${after}`], given[`${found}y${after}`]]);
}

function placeIn(given: Given, bare: readonly unknown[]): string | null {
  const element = [...ELEMENTS.map((key) => given[key]), ...bare.filter((it) => String(it).startsWith('#'))]
    .map((it) => /^#?(\d{1,4})$/.exec(String(it))).find((it) => it !== null);
  if (element) return `#${element[1]}`;
  const numbers = bare.filter((it) => typeof it === 'number');
  return pairIn(given, [''], '') ?? spotIn(first(given, PLACES)) ?? (numbers.length === 2 ? spotIn(numbers) : null);
}

/** What the model believes it is pressing. */
function label(given: Given, bare: readonly unknown[]): string {
  const words = [...['element', 'element_description', 'label', 'description', 'target'].map((key) => given[key]), ...bare]
    .find((it) => typeof it === 'string' && !/^#?\d+$/.test(it) && spotIn(it) === null);
  return words === undefined ? '' : ` ${JSON.stringify(words)}`;
}

/** click(button='right') and click(clicks=2) are other clicks. */
function pressed(act: string, given: Given): string {
  if (act !== 'click') return act;
  const button = String(given.button);
  return /^(?:right|middle)$/i.test(button) ? button.toLowerCase() : ({ 2: 'double', 3: 'triple' } as Record<string, string>)[String(given.clicks ?? given.num_clicks)] ?? act;
}

function turned(act: string, given: Given, bare: readonly unknown[]): string {
  const amount = numberIn(first(given, AMOUNTS) ?? bare.find((it) => typeof it === 'number')) ?? 5;
  const size = Math.abs(amount);
  const down = DOWNWARD.some((key) => given[key] !== undefined) ? amount > 0 : amount < 0;
  const way = first(given, ['direction', 'scroll_direction']) ?? (act === 'hscroll' ? (amount < 0 ? 'left' : 'right') : down ? 'down' : 'up');
  // More than thirty turns of the wheel can only have been meant as pixels.
  return `${String(way)} ${Math.max(1, Math.round(size > 30 ? size / 100 : size))}`;
}

/** "ctrl c", "ctrl+c" and ["ctrl", "c"] are one press. ["down", "down"] are two. */
function presses(written: unknown, times: number): string[] {
  const keys = [written].flat().map((key) => String(key).replace(/\+\s*\+$/, '+plus'))
    .flatMap((key) => (keyName(key) === null ? key.split(/[\s+]+/) : [key])).filter((key) => key !== '');
  const together = keys.length === 1 || keys.some((key) => MODIFIERS.has(keyName(key) ?? ''));
  return (together ? [keys.join('+')] : keys).map((key) => `press ${key}${times > 1 ? ` x${times}` : ''}`);
}
