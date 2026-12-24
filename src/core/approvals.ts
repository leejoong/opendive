/**
 * Which steps wait for the person's yes, and which are never taken.
 *
 * The model reads the screen and can be fooled by it. So the rules go by what
 * the program itself calls a thing, by the question that stands next to it and
 * by what the person said. What the model believes can add a question, but
 * never take one away.
 *
 * Too many questions make people say yes without reading. A rule that asks for
 * no reason is as wrong as one that stays silent.
 */

import { MODIFIERS, readable } from './keys.ts';
import { isDocument, opening } from './open.ts';
import type { Box, Element, Reason, Scene, Spot, Step, Verdict } from './types.ts';
import {
  act, announced, asksToSave, callsOff, closes, fieldOf, fetches, isAnswer, isBin, isDownloads, isEarnest, isMenu, isOnlineEditor, isOpen, isPart, isRefusal, isSafeguard, isVague, privatePart, showsUnsaved,
  startsAs, titleParts, type Field,
} from './words.ts';

export interface Situation {
  step: Step;
  scene: Scene;
  /** What the program itself says is under the target, or null when it does not say. */
  element: Element | null;
  /** The window in which a drag ends. */
  drop?: Pick<Scene, 'app' | 'title'> | null;
  /** The list as it was just now. The one of the scene belongs to the numbers in a drag. */
  fresh?: Pick<Scene, 'elements' | 'complete'>;
  /** Everything the person said for this task. */
  request: string;
  /** Programs the person keeps hidden, by the names a scene gives them. */
  hidden: ReadonlySet<string>;
}

type Pressing = Pick<Situation, 'step' | 'scene' | 'element'>;

const ask = (reason: Reason, about: string): Verdict => ({ kind: 'ask', reason, about });
/** What goes is told too, so that somebody can look afterwards whether it is gone. */
const askToDelete = (about: string, taken: Element[]): Verdict => ({ kind: 'ask', reason: 'delete', about, taken });

export function judge(situation: Situation): Verdict {
  const { step, scene, element, hidden } = situation;
  // Opening something else leads away from a hidden window and touches nothing in it.
  if (step.do !== 'open' && hidden.has(scene.app)) return { kind: 'refuse', reason: 'covered-app', about: scene.app };
  if ((step.do === 'type' || step.do === 'press') && scene.app === 'opendive.exe') return { kind: 'refuse', reason: 'ourselves', about: scene.title };
  const verdict = byItself(situation) ?? bySurroundings(situation);
  if (verdict) return verdict;
  return 'careful' in step && step.careful ? ask('brain', aboutOf(step, element)) : { kind: 'go' };
}

function byItself({ step, scene, element, drop, fresh, request }: Situation): Verdict | null {
  switch (step.do) {
    case 'click': return clicking(step, scene, element);
    case 'drag': return dragging(step, scene, element, drop ?? null, fresh);
    case 'press': return pressing(step.keys, scene, request);
    case 'type': return typing(step.text, scene, request);
    // What is not opened anyway needs no question.
    case 'open': return opening(step.what).kind === 'refused' ? null : carrying(step.what, request) ?? visiting(step.what, request);
    default: return null;
  }
}

/** What a step says of itself, word for word. */
export function aboutOf(step: Step, element: Element | null): string {
  switch (step.do) {
    case 'click': return namesOf(step, element)[0] ?? '';
    case 'type': return step.text;
    case 'press': return readable(step.keys);
    case 'open': return step.what;
    default: return 'label' in step ? step.label : '';
  }
}

// ───────────────────────────── programs ─────────────────────────────

const programs = (names: string): ((app: string) => boolean) => {
  const known = new Set(names.split(/\s+/));
  return (app) => known.has(app.replace(/\.exe$/, ''));
};

// The practice desk has a 'mail' and a 'files' of its own.
const isChat = programs('kakaotalk kakaowork slack discord telegram whatsapp whatsapp.root line teams ms-teams signal messenger wechat weixin skype viber qq nateon');
const isMail = programs('mail outlook olk hxoutlook thunderbird');
const isFiles = programs('files explorer');
/** What one does there is done to all that is chosen in a list. */
const hasLists = (app: string): boolean => isFiles(app) || isMail(app);
const isEditor = programs('winword excel powerpnt onenote hwp hcell hshow soffice.bin');
const isPlainEditor = programs('notepad notepad++ code cursor windsurf sublime_text devenv idea64 pycharm64 webstorm64 rider64 clion64 studio64 zed emeditor editplus akelpad gvim');
const isTerminal = programs(`cmd powershell powershell_ise pwsh windowsterminal wt conhost openconsole mintty alacritty wezterm-gui conemu64 hyper tabby warp ghostty rio kitty putty ssh bash wsl ubuntu
  mobaxterm xshell securecrt termius ttermpro finalshell electerm wave`);
/** The search of the Start menu. */
const isStart = programs('searchhost searchapp startmenuexperiencehost');
const isBrowser = programs('chrome msedge firefox whale brave opera vivaldi arc');
const isStore = programs('winstore.app');
/** They show one picture after the other, and the Delete key takes the one that is seen. */
const showsPictures = programs('photos microsoft.photos honeyview bandiview i_view64 i_view32 xnview xnviewmp imageglass');

/** Whether the work is in a table or a text document, in a program or in the browser. */
const inDocument = ({ app, title }: Scene): boolean => isEditor(app) || (isBrowser(app) && isOnlineEditor(title));

/** The box behind Win+R belongs to the file manager and starts whatever is written in it. */
const isRunBox = ({ app, title }: Scene): boolean => app === 'explorer.exe' && /^(?:run|실행|ファイル名を指定して実行|运行|ejecutar|exécuter|ausführen)$/i.test(title.trim());

const takesCommands = (scene: Scene): boolean => isTerminal(scene.app) || isRunBox(scene)
  || (scene.focus !== null && isField(scene.focus) && fieldOf(scene.focus.name) === 'command');

/** In a table, a document and a program text, a Tab stays in the text. Elsewhere it goes on to the next field. */
export const keepsTabs = (scene: Scene): boolean => inDocument(scene) || isPlainEditor(scene.app) || takesCommands(scene);

/** The number of a card is often asked for in four parts, a field for each. Read as one, it is still that number. */
const acrossFields = (text: string): string => text.replaceAll('\t', ' ');
export const hasNumberInParts = (text: string): boolean => privatePart(acrossFields(text), '') !== null && text.split('\t').every((part) => privatePart(part, '') === null);

/** Attachments and downloads open with a single click. */
const opensFiles = ({ app, title }: Scene): boolean => isChat(app) || isMail(app) || (isBrowser(app) && isDownloads(title));

// ───────────────────────────── kinds of elements ─────────────────────────────

const BUTTONS = new Set(['button', 'split button', 'menu item']);
const SWITCHES = new Set(['check box', 'radio button']);
/** What these are called can be anything: a headline, the subject of a mail, the name of a file. */
const CONTENTS = new Set(['link', 'list item', 'row', 'text', 'image']);
/** They take letters. */
const FIELDS = new Set(['edit', 'document', 'combo box', 'spinner']);
/** A click on these puts the caret there, opens a list or turns a page. */
const QUIET = new Set(['edit', 'combo box', 'spinner', 'slider', 'tab', 'tree item', 'column header', 'title bar', 'scroll bar']);

/** Of the rest, windows and groups for instance, the name says nothing about the spot itself. */
const isTelling = ({ role }: Element): boolean => BUTTONS.has(role) || SWITCHES.has(role) || CONTENTS.has(role);
const isField = ({ role }: Element): boolean => FIELDS.has(role);

/** Files and mails. The folder they are in is chosen as well, but it stays where it is. */
const TAKEN = new Set(['list item', 'row']);

/**
 * The files or mails that are chosen. "Delete" takes all of them, and after
 * Ctrl+A that is everything: a yes to one name must not become a yes to the
 * others.
 */
const chosen = (app: string, { elements }: Pick<Scene, 'elements'>): Element[] =>
  (hasLists(app) ? elements.filter(({ role, selected }) => selected && TAKEN.has(role)) : []);

/** One name, or how many there are and the first few. */
function all(taken: Element[], { elements, complete }: Pick<Scene, 'elements' | 'complete'>): string {
  const names = taken.map(({ name }) => (name.trim().length > 40 ? `${name.trim().slice(0, 39).trim()}…` : name.trim()));
  if (names.length < 2) return names.join('') + (names.length > 0 && !complete ? ', …' : '');
  // Where the list goes on, the chosen ones may go on too.
  const isMore = !complete || elements.some(({ more }) => more !== undefined);
  return `${names.length}${isMore ? '+' : ''}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}`;
}

/** What is pressed is called: first by the program, then by the model. */
function namesOf(step: Extract<Step, { do: 'click' }>, element: Element | null): string[] {
  const names = [element && isTelling(element) ? element.name : '', step.label].map((name) => name.trim());
  return [...new Set(names)].filter((name) => name !== '');
}

const isSecret = ({ role, name, secret }: Element): boolean => secret || (role === 'edit' && fieldOf(name) === 'password');

/** Fields in which Enter tells nobody anything. */
const DISCREET: ReadonlySet<Field | null> = new Set(['search', 'header', 'password', 'address bar']);

/** Whether there is something to send in the field with the caret. */
function isFilled(field: Element | null): boolean {
  if (field?.role !== 'edit' || DISCREET.has(fieldOf(field.name))) return false;
  const text = field.value ?? field.beforeCaret;
  // Some programs tell nothing about what a field holds. Then its name has to do.
  return text === undefined ? fieldOf(field.name) === 'message' : text.trim() !== '';
}

// ───────────────────────────── the mouse ─────────────────────────────

function clicking(step: Extract<Step, { do: 'click' }>, scene: Scene, element: Element | null): Verdict | null {
  const role = element?.role ?? '';
  // The other buttons open a menu, or a page in the background.
  if (step.button !== 'left' || QUIET.has(role)) return null;
  for (const name of namesOf(step, element)) {
    const opened = step.count > 1 ? starting(name, scene, element) : null;
    // Files are called whatever people like, and one click only selects them.
    const verdict = opened ?? (isFiles(scene.app) && CONTENTS.has(role) ? null : pressed(name, role, scene));
    if (verdict) return verdict;
  }
  return null;
}

/** What pressing something of this name does, as far as the name tells. */
function pressed(name: string, role: string, scene: Scene): Verdict | null {
  const reason = act(name, CONTENTS.has(role));
  if ((BUTTONS.has(role) || SWITCHES.has(role)) && isSafeguard(name)) return ask('account', name);
  // Ticking a box decides nothing yet, unless the box itself is the consent.
  if (SWITCHES.has(role)) return reason === 'permission' || reason === 'account' ? ask(reason, name) : null;
  // "Run" in a menu bar opens a menu, and "보내기" in the file manager a list of places.
  if ((role === 'menu item' && isMenu(name)) || (reason === 'send' && isFiles(scene.app))) return null;
  if (reason === 'delete' && inDocument(scene) && isPart(name)) return null;
  if (reason === 'delete') {
    const taken = chosen(scene.app, scene);
    return askToDelete(withText(name, all(taken, scene)), taken);
  }
  if (reason) return ask(reason, name);
  if (closes(name, scene.title) && showsUnsaved(scene.title)) return ask('close-unsaved', name);
  if (isAnswer(name) && isFilled(scene.focus)) return ask('send', name);
  if (isStore(scene.app) && BUTTONS.has(role) && fetches(name)) return ask('install', name);
  return BUTTONS.has(role) || opensFiles(scene) || (isBrowser(scene.app) && WITH_SIZE.test(name)) ? starting(name, scene) : null;
}

const SCRIPT = /\.(?:bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|hta|reg|py|sh|jar)$/i;
const PROGRAM = /\.(?:exe|scr|cpl|msi|msp|msix|msixbundle|appx|appinstaller)$/i;
/** Elsewhere this is the end of an address. */
const OLD_PROGRAM = /\.com$/i;
/** Lists of downloads write the size and more behind the name. */
const WITH_SIZE = /^(\S.*?\.[a-z][a-z\d]{1,11})(?=[\s,].*\d)[\s,].*$/i;
/** "Setup-x64", "installer (2)", "python-3.13.1-amd64". */
const SETUP = /^install$|설치(?: ?(?:파일|프로그램))?$|(?:setup|installer)(?:full)?[._-]?(?:(?:v?\d|x64|x86|win|arm)[\w.-]*)?(?: (?:(?:v?\d|x64|x86|win|arm)[\w.-]*|\(\d+\)))*$|[ _.-](?:x64|x86|x86[_-]64|amd64|arm64|win(?:32|64)|(?:32|64)-?bit)(?: \(\d+\))?$/i;

/** Some files do something when they are opened. The file manager says beside the name what kind of file it is, unless it shows only pictures. */
function starting(file: string, { app }: Scene, element: Element | null = null): Verdict | null {
  const kind = isFiles(app) && element?.value !== element?.name ? startsAs(element?.value ?? '') : undefined;
  if (kind) return ask(kind, file);
  const name = file.replace(WITH_SIZE, '$1');
  if (SCRIPT.test(name)) return ask('run-command', file);
  // It hides the ends of the names, so without the kind "Setup-x64" has to do. Elsewhere that may be "Page Setup".
  const isSetup = isFiles(app) && kind === undefined && !isDocument(file) && SETUP.test(file);
  return PROGRAM.test(name) || isSetup || (isFiles(app) && OLD_PROGRAM.test(name)) ? ask('install', file) : null;
}

/** Dropping something on the bin deletes it, and into the window of a chat it is sent. */
function dragging(step: Extract<Step, { do: 'drag' }>, scene: Scene, element: Element | null, drop: Situation['drop'], now: Situation['fresh'] = scene): Verdict | null {
  const { to } = step;
  const under = scene.elements.filter(({ id, box }) => (to.by === 'element' ? id === to.id : to.by === 'spot' && isIn(to.spot, box)));
  const bin = [...under.map(({ name }) => name), step.label].find(isBin);
  // One of the chosen ones takes the others along, and one that is not chosen goes by itself.
  const others = chosen(scene.app, now);
  const isOneOfThem = element !== null && others.some(({ name }) => name === element.name);
  const taken = isOneOfThem ? all(others, now) : element?.name;
  const moved = (to: string): string => (taken ? `${taken} → ${to}` : to);
  if (bin !== undefined) return askToDelete(moved(bin), isOneOfThem ? others : element ? [element] : []);
  return drop && drop.app !== scene.app && isChat(drop.app) ? ask('send', moved(drop.title || drop.app)) : null;
}

// ───────────────────────────── the keyboard ─────────────────────────────

/** ['shift', 'ctrl', 'v'] as the key 'v' with 'ctrl+shift' held down. */
function split(keys: readonly string[]): { key: string; held: string } {
  return { key: keys.find((key) => !MODIFIERS.has(key)) ?? '', held: keys.filter((key) => MODIFIERS.has(key)).sort().join('+') };
}

/** Enter and space press what has the focus, with Shift or Ctrl held down too. With Alt they show a menu or the properties. */
const isPress = (key: string, held: string): boolean => (key === 'enter' || key === 'space') && !/alt|win/.test(held);

const PASTES = new Set(['ctrl+v', 'ctrl+shift+v', 'shift+insert', 'win+v']);
const CLOSES = new Set(['ctrl+w', 'ctrl+shift+w', 'ctrl+f4', 'ctrl+q']);
const DELETES = new Set(['delete', 'shift+delete', 'ctrl+d']);
/** Shortcuts that act at once, without a name anywhere on the screen. */
const SHORTCUTS: ReadonlyArray<readonly [is: (scene: Scene) => boolean, chords: string, reason: Reason]> = [
  [({ app }) => programs('teams ms-teams')(app), 'alt+shift+a alt+shift+v', 'call'],
  [({ app }) => programs('slack')(app), 'ctrl+shift+h', 'call'],
  [({ app, title, focus }) => isBrowser(app) && /gmail/i.test(title) && !(focus && isField(focus)), '# shift+3', 'delete'],
];

/** What is pressed, and what that is about, as far as it can be read. */
function withText(what: string, text = ''): string {
  const about = text.trim();
  return what === '' || about === '' ? what + about : `${what} (${about})`;
}

function pressing(keys: readonly string[], scene: Scene, request: string): Verdict | null {
  const { app, title, focus } = scene;
  const { key, held } = split(keys);
  const chord = held === '' ? key : `${held}+${key}`;
  const shown = readable(keys);
  const isLetter = (key.length === 1 || key === 'space') && (held === '' || held === 'shift');
  if (focus && isSecret(focus) && (isLetter || PASTES.has(chord))) return { kind: 'refuse', reason: 'secret-field', about: focus.name };
  if (takesCommands(scene) && PASTES.has(chord)) return ask('run-command', shown);
  if (takesCommands(scene) && key === 'enter') return ask('run-command', withText(shown, (focus?.value ?? focus?.beforeCaret)?.trim().split('\n').at(-1)));
  if (chord === 'alt+f4' || (CLOSES.has(chord) && showsUnsaved(title))) return ask('close-unsaved', shown);
  if (chord === 'alt+s' && isMail(app)) return ask('send', shown);
  const shortcut = SHORTCUTS.find(([is, chords]) => chords.split(' ').includes(chord) && is(scene));
  if (shortcut) return ask(shortcut[2], shown);
  const isItem = focus !== null && (ITEMS.has(focus.role) || (isBrowser(app) && ITEMS_OF_PAGES.has(focus.role)));
  const hasFiles = (hasLists(app) || showsPictures(app)) && !(focus && isField(focus));
  if ((key === 'delete' && isItem) || (DELETES.has(chord) && hasFiles)) {
    const others = chosen(app, scene);
    const taken = others.length === 0 && isItem ? [focus] : others;
    return askToDelete(withText(shown, all(others, scene) || focus?.name), taken);
  }
  const entry = held === '' ? entryFor(key, scene) : null;
  if (entry) return pressed(entry.name, entry.role, scene);
  if (focus && isTelling(focus) && isPress(key, held)) {
    const verdict = activating(focus, scene);
    // Ctrl+Enter sends a mail even while one of its buttons has the focus.
    if (verdict || chord !== 'ctrl+enter') return verdict;
  }
  return key === 'enter' ? entering(held, shown, scene, request) : null;
}

/** The Delete key takes these along. */
const ITEMS = new Set(['list item', 'tree item']);
/** Pages make their lists of anything. A mail in Outlook or a file in Google Drive is a row there, or a button. */
const ITEMS_OF_PAGES = new Set(['row', 'button', 'image']);

/** In an open menu, a letter chooses the entry it is marked on, as in "삭제(D)", or the first one it begins. */
function entryFor(key: string, { focus, elements }: Scene): Element | null {
  if (!/^[a-z\d]$/.test(key) || (focus?.role !== 'menu item' && focus?.role !== 'menu')) return null;
  const entries = elements.filter(({ role, enabled }) => role === 'menu item' && enabled);
  return entries.find(({ name }) => name.toLowerCase().includes(`(${key})`)) ?? entries.find(({ name }) => name.trim().toLowerCase().startsWith(key)) ?? null;
}

/** A button is pressed, and a file is opened. */
const activating = (focus: Element, scene: Scene): Verdict | null => (
  isFiles(scene.app) && CONTENTS.has(focus.role) ? starting(focus.name, scene, focus) : pressed(focus.name, focus.role, scene)
);

/** Enter in a field. */
function entering(held: string, shown: string, { app, focus }: Scene, request: string): Verdict | null {
  const role = focus?.role ?? '';
  const field = fieldOf(focus?.name ?? '');
  const text = focus?.value ?? focus?.beforeCaret;
  if (field === 'address bar' || isStart(app)) return goingTo(text ?? '', app, request);
  // Shift+Enter starts a new line, and so does Enter in a mail. Ctrl+Enter sends a mail from all of its fields.
  const isInMail = field === 'body' || (isMail(app) && focus !== null && isField(focus));
  const isNewLine = (held !== '' && held !== 'ctrl') || (held === '' && isInMail);
  if (isNewLine || (DISCREET.has(field) && !(held === 'ctrl' && field === 'header'))) return null;
  const sends = field === 'message'
    || ((isChat(app) || isMail(app)) && (role === 'edit' || !QUIET.has(role)))
    || (held === 'ctrl' && isBrowser(app) && FIELDS.has(role));
  return sends ? ask('send', withText(shown, text)) : null;
}

function typing(text: string, scene: Scene, request: string): Verdict | null {
  const { app, focus } = scene;
  if (focus && isSecret(focus)) return { kind: 'refuse', reason: 'secret-field', about: focus.name };
  if (takesCommands(scene)) return ask('run-command', text);
  const field = fieldOf(focus?.name ?? '');
  const secret = privatePart(keepsTabs(scene) ? text : acrossFields(text), focus?.name ?? '');
  // Browsers send what stands in the address bar while it is still being typed.
  const personal = secret !== null ? ask('personal', secret) : field === 'address bar' ? carrying(text.trim(), request) : null;
  if (personal) return personal;
  // Spaces and line breaks are keys as well, and press a button that has the focus.
  if (focus && isTelling(focus) && !isChat(app)) return /\s/.test(text) ? activating(focus, scene) : null;
  // The text of a mail has lines. In a chat the first line break sends it.
  if (!hasEnter(text) || isMail(app)) return null;
  if (field === 'address bar' || isStart(app)) return goingTo(text.trim(), app, request);
  return field === 'message' || (isChat(app) && !DISCREET.has(field)) ? ask('send', text.trim() || 'Enter') : null;
}

/** A line break is typed as the Enter key. */
const hasEnter = (text: string): boolean => /[\r\n]/.test(text);

/** The keys of a step. Of a text only the one that may do more than write. */
function keysOf(step: Step): readonly string[] {
  if (step.do === 'press') return step.keys;
  if (step.do !== 'type') return [];
  return [hasEnter(step.text) ? 'enter' : step.text.includes(' ') ? 'space' : step.text.toLowerCase()];
}

// ───────────────────────────── addresses ─────────────────────────────

/** What Enter does with a line in an address bar, or in the search of the Start menu. */
function goingTo(line: string, app: string, request: string): Verdict | null {
  // The file manager and the Start menu also carry out commands.
  const isCommand = /^(?:javascript|data|vbscript):/i.test(line) || ((isFiles(app) || isStart(app)) && COMMANDS.some((shape) => shape.test(line)));
  return isCommand ? ask('run-command', line) : visiting(line, request);
}

const COMMANDS = [
  // A program and what it shall do: "powershell -c …", "mshta https://…". The names of folders have spaces too.
  /^(?!https?:|[a-z]:|[\\/%]|shell:)\S+\s(?:.*\s)?(?:[-/]\w|\S*[\\:"%])/i,
  /^(?!https?:).*\.(?:exe|com|msi|bat|cmd|ps1|vbs|js|hta)\b/i,
];

/** The number of a card in an address is told to the page as much as one that is typed into it. */
function carrying(what: string, request: string): Verdict | null {
  if (!addressIn(what) || request.includes(what)) return null;
  // A plus is a space there.
  const secret = privatePart(decoded(what), '') ?? privatePart(decoded(what.replaceAll('+', ' ')), '');
  return secret === null ? null : ask('personal', secret);
}

/** Pages of the web are found with less than this. A longer address may carry something away. */
const LONG = 70;

/** Asks before an address that could tell a stranger what was on the screen. */
function visiting(what: string, request: string): Verdict | null {
  const url = addressIn(what);
  if (!url || request.includes(what)) return null;
  // Looking into a folder of another computer already signs the person in there.
  const isShare = /^\s*[\\/]{2}/.test(what);
  const carries = url.search !== '' || url.username + url.password !== '' || decoded(url.host + url.pathname + url.hash).length > LONG;
  if (!carries && !isShare) return null;
  // An address inside the address may be where it really leads.
  if (!decoded(url.search + url.hash).includes('://') && (isSearch(url) || isNamed(url, request.toLowerCase()))) return null;
  // The parser writes letters that only look like Latin ones in a way that shows them.
  return ask('address', url.hostname.includes('xn--') ? url.href : what);
}

/** The address in a line, as an address bar understands it: without https, and with spaces behind the name of the site. */
function addressIn(line: string): URL | null {
  const written = line.trim().replace(/^view-source:/i, '');
  // The path of a file, or a mail address to search for.
  if (/^[a-z]:|^[^\s:/?#]+@[^\s:/?#]+$/i.test(written)) return null;
  const url = URL.parse(/^(?:https?|ftp):|^[a-z][a-z\d+.-]*:\/\//i.test(written) ? written : `https://${written}`);
  const isHere = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(url?.hostname ?? '');
  return url && !isHere && /^(?:https?|ftp):$/.test(url.protocol) ? url : null;
}

/** One piece after the other, so that a single stray % does not hide the rest. */
const decoded = (text: string): string => text.replace(/(?:%[\da-f]{2})+/gi, (piece) => {
  try { return decodeURIComponent(piece); } catch { return piece; }
});

const SEARCHES = new Set([
  'google.com/search', 'bing.com/search', 'duckduckgo.com/', 'search.naver.com/search.naver', 'search.daum.net/search',
  'search.yahoo.com/search', 'search.yahoo.co.jp/search', 'baidu.com/s', 'search.brave.com/search', 'ecosia.org/search', 'youtube.com/results',
]);
const isSearch = (url: URL): boolean => SEARCHES.has(url.host.replace(/^www\./, '').replace(/^google\.(?:com?\.)?[a-z]{2}$/, 'google.com') + url.pathname);

/** Sites that people call by name, and what they are called besides the first word of their address. */
const SITES = `google.com 구글, youtube.com 유튜브, naver.com 네이버, daum.net 다음, kakao.com 카카오, github.com 깃허브, wikipedia.org 위키백과 위키피디아, namu.wiki 나무위키,
  amazon.com 아마존, coupang.com 쿠팡, gmarket.co.kr 지마켓, 11st.co.kr 11번가, auction.co.kr 옥션, musinsa.com 무신사, daangn.com 당근, aliexpress.com 알리익스프레스, ebay.com 이베이,
  yes24.com 예스24, kyobobook.co.kr 교보문고, aladin.co.kr 알라딘, booking.com 부킹닷컴, airbnb.com 에어비앤비, airbnb.co.kr 에어비앤비, agoda.com 아고다, tripadvisor.com 트립어드바이저,
  instagram.com 인스타그램 인스타, facebook.com 페이스북, x.com twitter 트위터, twitter.com 트위터, linkedin.com 링크드인, reddit.com 레딧, netflix.com 넷플릭스, spotify.com 스포티파이,
  stackoverflow.com, notion.so 노션, figma.com 피그마, microsoft.com 마이크로소프트, apple.com 애플, bing.com 빙, chatgpt.com 챗지피티, arxiv.org 아카이브, imdb.com, nytimes.com, bbc.com`
  .split(',').map((site) => {
    const [domain = '', ...names] = site.trim().split(' ');
    return { domain, names: [domain.split('.')[0]!, ...names] };
  });
/** Parts of a site that belong to the site itself. Others may belong to anyone. */
const SECTIONS = new Set(['www', 'm', 'en', 'ko', 'ja', 'search', 'map', 'maps', 'news', 'mail', 'shopping', 'blog', 'cafe']);
/** Pages that anyone can make there, and that hand on what they are given. */
const PAGES_OF_USERS = /^(?:docs\.google\.com\/forms|(?:script|sites)\.google\.com)/;

/** Whether the person named the site: "example.com", "YouTube" or "유튜브". */
function isNamed(url: URL, said: string): boolean {
  if (PAGES_OF_USERS.test(url.host + url.pathname)) return false;
  const labels = url.hostname.split('.');
  while (labels.length > 2 && SECTIONS.has(labels[0]!)) labels.shift();
  const host = labels.join('.');
  if (mentions(said, host)) return true;
  return SITES.some(({ domain, names }) => {
    if (host !== domain && !host.endsWith(`.${domain}`)) return false;
    const rest = host.slice(0, -domain.length).split('.').filter((label) => label !== '');
    return names.some((name) => mentions(said, name)) && rest.every((label) => mentions(said, label));
  });
}

/** Whether the word stands by itself: "youtube에서" names YouTube, "notyoutube" does not. */
const mentions = (text: string, word: string): boolean => text.split(word)
  .some((before, i, pieces) => i + 1 < pieces.length && !/[a-z\d.-]$/.test(before) && !/^[a-z\d-]/.test(pieces[i + 1]!));

// ───────────────────────────── what a yes says yes to ─────────────────────────────

/** Whether only what stands around a target tells what the step does. That takes a while to read, so not every step waits for it. */
export const needsSurroundings = (pressing: Pressing): boolean => (
  (hasPlace(pressing) && (openEnded(pressing) !== null || opensFrom(pressing) !== null)) || takesChosen(pressing) || isInMenu(pressing)
);

/** What a letter chooses in a menu, only the menu can tell. */
const isInMenu = ({ step, scene }: Pressing): boolean => step.do === 'press' && step.keys.length === 1 && step.keys[0]!.length === 1
  && (scene.focus?.role === 'menu item' || scene.focus?.role === 'menu');

/** What was chosen when the model looked may be less than what is chosen now. */
function takesChosen(pressing: Pressing): boolean {
  if (!hasLists(pressing.scene.app)) return false;
  const verdict = byItself({ ...pressing, request: '', hidden: new Set() });
  return verdict?.kind === 'ask' && verdict.reason === 'delete';
}

/** A program that does not say what has the focus says nothing of what stands around it either. Then the title has to do. */
const hasPlace = ({ step, scene }: Pressing): boolean => step.do === 'click' || scene.focus !== null;

/** What is pressed, when that alone says little: OK, Continue, Enter, or a spot of which nobody says what it is. */
function openEnded({ step, scene, element }: Pressing): { what: string; refuses: boolean } | null {
  const { app, focus } = scene;
  const saysLittle = (name: string): boolean => isVague(name) || isRefusal(name) || callsOff(name);
  // Enter in a form presses the button at its end. In a document it is a new line.
  const isForm = isBrowser(app) && focus?.role === 'edit' && fieldOf(focus.name) === null && !isOnlineEditor(scene.title);
  if (step.do === 'click') {
    if (step.button !== 'left' || (element && (QUIET.has(element.role) || SWITCHES.has(element.role)))) return null;
    const names = namesOf(step, element);
    // A drawing or a page has no name for each spot either, but the program says that it is no button.
    const name = names.length === 0 && (!element || isTelling(element)) ? '' : names.find(saysLittle);
    return name === undefined ? null : { what: name, refuses: isRefusal(name) };
  }
  const keys = keysOf(step);
  const { key, held } = split(keys);
  const what = readable(keys);
  // A letter chooses the button in which it is underlined, from a field of the same dialog with Alt. In a text it is a letter, and with Alt it opens a menu.
  const isChoice = held === 'alt' ? !focus || focus.role === 'button' || focus.role === 'edit' : held === '' && focus?.role === 'button';
  if (key.length === 1) return isChoice ? { what, refuses: key === 'n' } : null;
  if (!isPress(key, held)) return null;
  if (focus && isTelling(focus)) return saysLittle(focus.name) ? { what: focus.name, refuses: isRefusal(focus.name) } : null;
  // In a dialog, Enter presses the button that is marked. A text with lines is meant for a field, even when nobody says for which.
  const isDialog = !(focus && isField(focus)) && !(step.do === 'type' && step.text.trim() !== '');
  return key === 'enter' && (isForm || isDialog) ? { what, refuses: false } : null;
}

/** "Open" in the menu of a file, or beside one that has just come from the web. Null when it is something else that is pressed. */
function opensFrom({ step, scene, element }: Pressing): string | null {
  const { app, focus } = scene;
  if (!hasLists(app) && !isBrowser(app)) return null;
  const { key, held } = split(keysOf(step));
  const names = step.do === 'click' ? (step.button === 'left' ? namesOf(step, element) : [])
    : focus && isTelling(focus) && isPress(key, held) ? [focus.name] : [(held === '' && entryFor(key, scene)?.name) || ''];
  return names.find(isOpen) ?? null;
}

/** So close to its name a page puts the button that opens a file. */
const BESIDE = { x: 0.3, y: 0.06 };
const FILE_NAME = /\.[a-z][a-z\d]{0,11}$/i;

/** Whether what would be opened does something. */
function openingOf({ step, scene, element }: Pressing): Verdict | null {
  if (hasLists(scene.app)) return chosen(scene.app, scene).map((file) => starting(file.name, scene, file)).find((verdict) => verdict !== null) ?? null;
  const box = (step.do === 'click' ? element : scene.focus)?.box;
  const at = box ? middle(box) : step.do === 'click' && step.at.by === 'spot' ? step.at.spot : null;
  if (!at) return null;
  const from = (one: Element): Spot => { const { x, y } = middle(one.box); return { x: Math.abs(x - at.x), y: Math.abs(y - at.y) }; };
  const files = scene.elements.filter((one) => FILE_NAME.test(one.name.trim()) && from(one).x <= BESIDE.x && from(one).y <= BESIDE.y);
  const nearest = files.sort((a, b) => from(a).y - from(b).y)[0];
  return nearest ? starting(nearest.name.trim(), scene) : null;
}

function bySurroundings({ step, scene, element }: Pressing): Verdict | null {
  if (opensFrom({ step, scene, element }) !== null) return openingOf({ step, scene, element });
  const pressed = openEnded({ step, scene, element });
  if (!pressed) return null;
  const { what, refuses } = pressed;
  if (isRunBox(scene)) return ask('run-command', withText(what, scene.focus?.value));

  const thing = step.do === 'click' ? element : scene.focus;
  const at = step.do === 'click' && step.at.by === 'spot' ? step.at.spot : thing && middle(thing.box);
  const texts = hasPlace({ step, scene, element }) ? textsAround(scene, at) : [];
  const parts = titleParts(scene.title);
  if (refuses) {
    // "Save the changes?" A no throws them away. To any other question it is the harmless answer.
    const saving = [...parts, ...texts].find(asksToSave);
    return saving === undefined ? null : ask('delete', withText(what, saving));
  }
  for (const text of [...parts, ...texts]) {
    // The title of a dialog is its question. The title of a web page may be anybody's.
    const reason = announced(text, isBrowser(scene.app) && parts.includes(text));
    // "취소하기" below "예약을 취소하시겠습니까?" does it, and leads back from everything else.
    if (reason && (reason === 'cancel' || !callsOff(what))) return ask(reason, withText(what, text));
  }
  const earnest = callsOff(what) ? undefined : [...parts, ...texts].find(isEarnest);
  return earnest === undefined ? null : ask('brain', withText(what, earnest));
}

/** Dialogs are at most about this wide and high, in parts of the display. */
const REACH = { x: 0.3, y: 0.4 };

const middle = ({ x, y, w, h }: Box): Spot => ({ x: x + w / 2, y: y + h / 2 });
const isIn = (at: Spot, { x, y, w, h }: Box): boolean => at.x >= x && at.x <= x + w && at.y >= y && at.y <= y + h;
const isNear = (at: Spot, { x, y, w, h }: Box): boolean => isIn(at, { x: x - REACH.x, y: y - REACH.y, w: w + 2 * REACH.x, h: h + 2 * REACH.y });

/** On pages they hold more than a name: the question itself, or the total of an order. */
const HOLDERS = new Set([...TAKEN, 'tree item']);

/** The texts close to a spot, or all of them. What stands on the buttons is not among them. */
function textsAround({ app, elements }: Scene, at: Spot | null): string[] {
  const holds = ({ role }: Element): boolean => HOLDERS.has(role) && !hasLists(app);
  const buttons = elements.filter((one) => one.role !== 'text' && !holds(one) && (isTelling(one) || QUIET.has(one.role)));
  return elements
    .filter((one) => !buttons.includes(one) && (at === null || isNear(at, one.box)) && !(one.role === 'text' && buttons.some(({ box }) => isIn(middle(one.box), box))))
    .map(({ name }) => name);
}
