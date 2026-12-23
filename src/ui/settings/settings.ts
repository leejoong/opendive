/** The settings. Whatever is changed counts at once. Only a model has to pass a test first. */

import type { Bridge } from '../../app/page.ts';
import type { Draft, FromSettings, Problem, ServiceView, SettingsView, ToSettings } from '../../app/settings.ts';
import type { Settings } from '../../app/store.ts';
import type { ModelInfo, TryOut } from '../../brains/index.ts';
import { isNamed, isNear, originOf, staysHere, withProtocol } from '../../core/addresses.ts';
import { languageFor, texts } from '../../core/i18n.ts';
import { keyName, MODIFIERS, readable } from '../../core/keys.ts';
import { WORDS } from './words.ts';

const bridge = (window as unknown as { bridge: Bridge<ToSettings, FromSettings> }).bridge;
const language = languageFor(new URLSearchParams(location.search).get('language'));
const w = WORDS[language];
const t = texts(language);
const root = document.querySelector<HTMLElement>('#settings')!;
document.documentElement.lang = language;

let view: SettingsView;
let draft: Draft = { service: '', model: '', baseUrl: '' };
/** The model in it is only our suggestion, and nobody has touched it. */
let isSuggested = false;
/** What the services have said about their models, each at its address. */
const lists = new Map<string, { models: ModelInfo[]; problem: Problem | null }>();
/** What the test of the draft has shown. */
let check: Extract<ToSettings, { do: 'checked' }> | 'running' | null = null;

type Child = Node | string | false | null;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, traits: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), traits);
  element.append(...children.filter((child): child is Node | string => child !== false && child !== null && child !== ''));
  return element;
}

const section = (title: string, ...rows: Child[]): HTMLElement => make('section', {}, make('h2', { textContent: title }), ...rows);

/** A name, and beside it what can be changed. */
function row(name: string, control: HTMLElement, ...below: Child[]): DocumentFragment {
  const both = document.createDocumentFragment();
  const label = control.matches('input, select') ? make('label', { htmlFor: control.id, textContent: name }) : make('span', { className: 'name', textContent: name });
  both.append(label, make('div', {}, control, ...below));
  return both;
}

const hint = (text: string): HTMLElement => make('p', { className: 'hint', textContent: text });

function select(id: string, value: string, options: Array<HTMLOptionElement | HTMLOptGroupElement>, onPick: (value: string) => void): HTMLSelectElement {
  const field = make('select', { id }, ...options);
  field.value = value;
  field.addEventListener('change', () => { pressing = false; onPick(field.value); });
  return field;
}

const option = (value: string, text: string): HTMLOptionElement => make('option', { value, textContent: text });

/** Whatever can have the focus has an id, so that it keeps it when everything is drawn anew. */
function button(id: string, text: string, onClick: () => void, className = ''): HTMLButtonElement {
  const element = make('button', { id, type: 'button', className, textContent: text });
  element.addEventListener('click', onClick);
  return element;
}

const change = (settings: Partial<Omit<Settings, 'brain'>>): void => bridge.send({ do: 'change', settings });

// ───────────────────────────── the model ─────────────────────────────

/** Services have names of their own. A server that nobody has named is called the same in the person's language. */
const nameOf = ({ group, name }: ServiceView): string => (group === 'other' ? w.groups.other : name);

/** Who is at the other end. The name of a program says nothing about whose computer it runs on. */
function receiver(service: ServiceView, address: string): string {
  const hasNoName = service.group === 'other' || service.group === 'here';
  return (hasNoName && URL.parse(address)?.host) || nameOf(service);
}

/** Whether OpenDive works with just this model. */
function isInUse(service: ServiceView): boolean {
  const { brain } = view.settings;
  return brain?.service === service.id && brain.model === draft.model && (brain.baseUrl ?? service.baseUrl) === draft.baseUrl;
}

const placeOf = ({ service, baseUrl }: Pick<Draft, 'service' | 'baseUrl'>): string => `${service} ${baseUrl}`;

/** Whether the program on this computer passes everything for this model on to another one. */
function isAway(service: ServiceView): boolean {
  const listed = lists.get(placeOf(draft))?.models.find(({ id }) => isNamed(id, draft.model));
  return listed?.away ?? (isInUse(service) && view.settings.brain!.away === true);
}

/** Who gets to see the screen. */
function whoSees(service: ServiceView): string {
  const address = draft.baseUrl || service.baseUrl;
  // Whatever answers here as "another server" may pass everything on, and nobody can tell.
  if (staysHere(address, '') && service.group !== 'other') return staysHere(address, draft.model) && !isAway(service) ? w.stays : w.passesOn(nameOf(service));
  return (service.handsOn ? w.leavesTwice : w.leaves)(receiver(service, address)) + warning(address);
}

/** Everybody on the way can read along. */
const warning = (address: string): string => (/^http:/i.test(address) && !isNear(address) ? ` ${w.open}` : '');

/** The fields say something else now, and what the last test has shown was not about that. */
function setDraft(next: Partial<Draft>): void {
  draft = { ...draft, ...next };
  if (check === 'running') bridge.send({ do: 'leave-check' });
  check = null;
}

function pickService(id: string): void {
  const service = view.services.find((one) => one.id === id)!;
  setDraft({ service: id, model: service.models[0] ?? '', baseUrl: service.baseUrl });
  isSuggested = true;
  askForModels();
  draw();
}

/** Every address is a server of its own, with a key of its own. */
const keyAt = (service: ServiceView, address: string): 'kept' | ServiceView['key'] =>
  (service.keptFor.includes(originOf(address || service.baseUrl)) ? 'kept' : service.key);

function askForModels(): void {
  const service = view.services.find(({ id }) => id === draft.service);
  if (service && draft.baseUrl !== '' && keyAt(service, draft.baseUrl) !== 'missing') sendForModels();
}

const sendForModels = (): void => bridge.send({ do: 'models', service: draft.service, baseUrl: draft.baseUrl });

function keyRow(service: ServiceView, address: () => string): DocumentFragment {
  const field = make('input', {
    id: `key-${service.id}`, type: 'password', autocomplete: 'off', placeholder: service.keyPage ? w.pasteKey : w.keyIfAny,
    disabled: !view.canKeepKeys || originOf(address() || service.baseUrl) === '',
  });
  const keep = (key: string): void => {
    bridge.send({ do: 'key', service: service.id, baseUrl: address(), key });
    // The app will say so in a moment. Until then somebody may have pressed the next button already.
    if (key !== '') service.keptFor = [...service.keptFor, originOf(address() || service.baseUrl)];
    if (service.id !== draft.service) return;
    setDraft({});
    // What it said with the other key is no longer true. Without any it says nothing.
    lists.delete(placeOf(draft));
    if (key !== '') sendForModels();
  };
  const take = (): void => {
    const key = field.value.trim();
    field.value = '';
    if (key !== '') keep(key);
  };
  field.addEventListener('change', take);
  // Whoever pastes a key is done with it.
  field.addEventListener('input', (event) => { if (event instanceof InputEvent && event.inputType === 'insertFromPaste') take(); });
  const at = keyAt(service, address());
  const noLock = view.canKeepKeys ? '' : service.variable ? w.noLockBut(service.variable) : w.noLock;
  const state = at === 'kept' ? w.keptKey : typeof at === 'object' ? w.foundKey(at.variable) : noLock;
  const below = make('p', { className: 'hint' }, state, state ? ' ' : '');
  if (at === 'kept') below.append(button(`forget-${service.id}`, w.forget, () => keep(''), 'quiet'));
  if (at === 'missing') below.append(button(`get-${service.id}`, w.getKey, () => bridge.send({ do: 'key-page', service: service.id }), 'quiet'));
  return row(w.key, field, below);
}

/** The list arrives while somebody may be typing, so it slips in without redrawing anything. */
function fillModels(): void {
  const service = view.services.find(({ id }) => id === draft.service);
  const choices = document.getElementById('models');
  if (!service || !choices) return;
  const list = lists.get(placeOf(draft));
  const known = new Map((list?.models ?? []).filter(({ cramped }) => !cramped).map((model) => [model.id, model]));
  if (service.group === 'here' && isSuggested && check === null) suggest(service, known);
  choices.replaceChildren(...[...new Set([...service.models, ...known.keys()])].map((id) => {
    const choice = option(id, '');
    const traits = [known.get(id)?.sees === false && w.reads, known.get(id)?.away && w.elsewhere].filter((trait) => typeof trait === 'string');
    if (traits.length > 0) choice.label = `${id} (${traits.join(', ')})`;
    return choice;
  }));
  document.getElementById('who-sees')!.textContent = whoSees(service);
  const isEmpty = service.group === 'here' && list !== undefined && list.models.length === 0;
  const isCramped = list !== undefined && list.models.length > 0 && known.size === 0;
  document.getElementById('model-hint')!.textContent = list?.problem ? `${t.problem(list.problem.code)} ${list.problem.words}`
    : isCramped ? w.cramped : isEmpty ? w.noneYet(service.name) : '';
}

/** What is on this computer already does better than a suggestion that would have to be fetched first. */
function suggest(service: ServiceView, known: ReadonlyMap<string, ModelInfo>): void {
  if ([...known.keys()].some((id) => isNamed(id, draft.model))) return;
  const here = [...known.values()].filter(({ away }) => !away);
  const model = service.models.find((id) => known.has(id)) ?? (here.find(({ sees }) => sees) ?? here[0])?.id;
  if (model === undefined) return;
  setDraft({ model });
  const field = document.getElementById('model') as HTMLInputElement;
  field.placeholder = model;
  if (field !== document.activeElement) field.value = model;
  drawCheck();
}

function modelField(service: ServiceView): HTMLElement {
  const field = make('input', { id: 'model', value: draft.model, placeholder: w.modelName, spellcheck: false, autocomplete: 'off' });
  field.setAttribute('list', 'models');
  // The list only offers what matches the text in the field, so the field is emptied while somebody chooses.
  field.addEventListener('focus', () => {
    field.placeholder = draft.model || w.modelName;
    field.value = '';
    // Nobody is asked anything before the person has something to do with them.
    if (!lists.has(placeOf(draft))) askForModels();
  });
  field.addEventListener('input', () => {
    const model = field.value.trim();
    if (model === '' || model === draft.model) return;
    setDraft({ model });
    isSuggested = false;
    document.getElementById('who-sees')!.textContent = whoSees(service);
    drawCheck();
  });
  field.addEventListener('blur', () => { field.value = draft.model; });
  return field;
}

function modelSection(): HTMLElement {
  const service = view.services.find(({ id }) => id === draft.service);
  const groups = (['commercial', 'hosts', 'here', 'china', 'other'] as const).map((group) =>
    make('optgroup', { label: w.groups[group] }, ...view.services.filter((one) => one.group === group).map((one) => option(one.id, nameOf(one)))));
  const services = select('service', draft.service, [
    ...(service ? [] : [Object.assign(option('', w.choose), { disabled: true })]), ...groups,
  ], pickService);

  const rows: Child[] = [!view.settings.brain && make('p', { className: 'whole', textContent: w.intro }), row(w.service, services, service ? Object.assign(hint(whoSees(service)), { id: 'who-sees' }) : null)];
  if (service) {
    if (service.ownAddress) {
      const address = make('input', { id: 'address', value: draft.baseUrl, placeholder: service.baseUrl || 'https://', spellcheck: false });
      address.addEventListener('change', () => { setDraft({ baseUrl: withProtocol(address.value) }); askForModels(); draw(); });
      // A key belongs to an address. The next press of Tab should already find the field for it open.
      address.addEventListener('input', () => {
        const key = document.getElementById(`key-${service.id}`) as HTMLInputElement | null;
        if (key) key.disabled = !view.canKeepKeys || originOf(withProtocol(address.value)) === '';
      });
      rows.push(row(w.address, address));
    }
    if (service.key !== 'not needed' || service.group === 'other') rows.push(keyRow(service, () => draft.baseUrl));
    rows.push(row(w.name, modelField(service), make('datalist', { id: 'models' }), Object.assign(hint(''), { id: 'model-hint' })));
  }
  rows.push(make('ol', { id: 'result', className: 'line open under' }), make('div', { id: 'end', className: 'whole end' }));
  return section(w.model, ...rows);
}

function startCheck(): void {
  if (check === 'running') return;
  const service = view.services.find(({ id }) => id === draft.service)!;
  const missing = draft.baseUrl === '' ? 'address' : keyAt(service, draft.baseUrl) === 'missing' ? `key-${service.id}` : draft.model === '' ? 'model' : null;
  if (missing) { document.getElementById(missing)?.focus(); return; }
  check = 'running';
  bridge.send({ do: 'check', about: draft });
  draw();
}

/** What the test has shown, and what can be done now. */
function drawCheck(): void {
  const service = view.services.find(({ id }) => id === draft.service);
  const inUse = service !== undefined && isInUse(service);
  const isRunning = check === 'running';
  const isDoubtful = check !== null && check !== 'running' && check.result !== null && !inUse;
  const result = document.getElementById('result')!;
  result.hidden = check === null;
  result.replaceChildren(...knots());
  const start = service ? button('check', isRunning ? w.checking : inUse ? w.checkAgain : w.check, startCheck, inUse ? '' : 'strong') : null;
  // Switched off, it would lose the focus.
  if (start) start.ariaDisabled = String(isRunning);
  document.getElementById('end')!.replaceChildren(...[
    make('span', { className: 'soft' }, inUse ? w.inUse : button('demo', w.demo, () => bridge.send({ do: 'practice' }), 'quiet')),
    isDoubtful ? button('anyway', w.anyway, () => bridge.send({ do: 'use-anyway', about: draft })) : null,
    start,
  ].filter((child) => child !== null));
}

/** What the test has shown, as knots on the line. */
function knots(): HTMLLIElement[] {
  const knot = (level: string, text: string, more = ''): HTMLLIElement => make('li', { className: level }, text, more !== '' && make('small', { textContent: more }));
  if (check === null) return [];
  if (check === 'running') return [knot('running', w.checking)];
  if (check.problem) return [knot('failed', t.problem(check.problem.code), check.problem.words)];
  const { firstWordMs, follows, blind, hits, tries, hasty }: TryOut = check.result!;
  const list = [
    knot('shown', w.result.answers, firstWordMs === null ? '' : w.result.firstWord((firstWordMs / 1000).toFixed(1))),
    follows ? knot('shown', w.result.follows) : knot('failed', w.result.strays, w.result.straysMore),
    blind ? knot('reacted', blind === 'misses' ? w.result.lost : w.result.blind, w.result.asText) : knot('shown', w.result.sees),
  ];
  if (follows) list.push(knot(hits === tries ? 'shown' : 'failed', hits === tries ? w.result.hits : w.result.misses, w.result.tries(hits, tries)));
  if (hasty) list.push(knot('reacted', w.result.hasty, w.result.looksAgain));
  return list;
}

// ───────────────────────────── the rest ─────────────────────────────

function talkingSection(): HTMLElement {
  const { settings, talkFree } = view;
  const ear = view.ears.find(({ id }) => id === settings.ears?.service);
  const ears = select('ears', ear?.id ?? '', [option('', w.off), ...view.ears.map((one) => option(one.id, nameOf(one)))],
    (id) => change({ ears: id === '' ? null : { service: id } }));
  const address = settings.ears?.baseUrl || ear?.baseUrl || '';
  /** A server of one's own needs an address, and the name of what runs there. */
  const own = (id: 'baseUrl' | 'model', name: string): Child => {
    if (!ear?.ownAddress) return null;
    const field = make('input', { id: `ears-${id}`, value: settings.ears?.[id] ?? (id === 'model' ? ear.models[0] ?? '' : ear.baseUrl), spellcheck: false });
    field.addEventListener('change', () => {
      const typed = id === 'model' ? field.value.trim() : withProtocol(field.value);
      change({ ears: { ...settings.ears, service: ear.id, [id]: typed } });
    });
    return row(name, field);
  };
  return section(w.talking,
    row(w.hearing, ears, ear ? hint(w.recordings(receiver(ear, address)) + warning(address)) : null),
    own('baseUrl', w.address), own('model', w.name),
    ear && ear.id !== draft.service && (ear.key !== 'not needed' || ear.ownAddress) ? keyRow(ear, () => view.settings.ears?.baseUrl ?? '') : null,
    row(w.shortcut, shortcutButton(), talkFree === false ? hint(w.taken) : null),
    row(w.aloud, make('label', {}, tick('speak', settings.speak, (speak) => change({ speak })), ` ${w.readAloud}`)));
}

function tick(id: string, checked: boolean, onChange: (checked: boolean) => void): HTMLInputElement {
  const box = make('input', { id, type: 'checkbox', checked });
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

function shortcutButton(): HTMLElement {
  const field = button('talk', readable(view.settings.talk), () => {
    field.textContent = w.pressKeys;
    field.classList.add('waiting');
  }, 'keys');
  const rest = (): void => { field.textContent = readable(view.settings.talk); field.classList.remove('waiting'); drawIfStale(); };
  field.addEventListener('blur', rest);
  field.addEventListener('keydown', (event) => {
    if (!field.classList.contains('waiting') || event.key === 'Tab') return;
    event.preventDefault();
    if (event.key === 'Escape') { rest(); return; }
    const key = keyName(event.code.replace(/^(Key|Digit)/, ''));
    if (!key || MODIFIERS.has(key) || /^(Control|Alt|Shift|Meta)/.test(event.code)) return;
    const mods = [event.ctrlKey && 'ctrl', event.altKey && 'alt', event.shiftKey && 'shift', event.metaKey && 'win'].filter((mod) => mod !== false);
    // A letter alone, or with shift, is needed for writing.
    if (!/^f\d/.test(key) && !mods.some((mod) => mod !== 'shift')) return;
    rest();
    change({ talk: [...mods, key] });
  });
  return field;
}

function hiddenSection(): HTMLElement {
  const { hidden } = view.settings;
  const bare = (app: string): string => app.replace(/\.exe$/, '');
  const chips = hidden.map((app) => {
    const chip = button(`show-${app}`, `${bare(app)}  ×`, () => change({ hidden: hidden.filter((one) => one !== app) }));
    chip.title = w.show(bare(app));
    chip.ariaLabel = w.show(bare(app));
    return chip;
  });
  const open = view.openApps.filter((app) => !hidden.includes(app));
  const more = select('hide', '', [Object.assign(option('', w.hide), { disabled: true }), ...open.map((app) => option(app, bare(app)))],
    (app) => change({ hidden: [...hidden, app] }));
  return section(w.hidden,
    make('p', { className: 'whole soft', textContent: w.hiddenMore }),
    chips.length > 0 && make('div', { className: 'whole choices' }, ...chips),
    make('div', { className: 'whole' }, more));
}

function choice<T extends string>(name: string, value: T, texts: Record<T, string>, onPick: (value: T) => void, more = ''): DocumentFragment {
  const choices = make('div', { className: 'choices' }, ...(Object.keys(texts) as T[]).map((one) => {
    const element = button(`pick-${one}`, texts[one], () => onPick(one));
    element.ariaPressed = String(one === value);
    return element;
  }));
  return row(name, choices, more ? hint(more) : null);
}

// ───────────────────────────── drawing ─────────────────────────────

/** Everything anew. Whoever is typing just then keeps the field, the text and the place in it. */
function render(): void {
  const held = document.activeElement;
  // Taking a field away can empty it, so this has to be noted first.
  const typed = held instanceof HTMLInputElement && held.type !== 'checkbox' ? { text: held.value, from: held.selectionStart, to: held.selectionEnd } : null;
  const { settings } = view;
  root.replaceChildren(
    modelSection(),
    talkingSection(),
    hiddenSection(),
    make('section', {},
      choice(w.moving, settings.pace, w.paces, (pace) => change({ pace }), w.pacesMore),
      choice(w.language, settings.language, { ko: '한국어', en: 'English' }, (picked) => change({ language: picked }))),
  );
  fillModels();
  drawCheck();
  const again = held?.id ? document.getElementById(held.id) : null;
  again?.focus();
  if (!typed || !(again instanceof HTMLInputElement) || again.value === typed.text) return;
  again.value = typed.text;
  again.setSelectionRange(typed.from, typed.to);
  // The browser tells of a change only when a person has made it in this very field.
  again.addEventListener('blur', () => again.dispatchEvent(new Event('change')), { once: true });
}

/** A finger or a button of the mouse is down. */
let pressing = false;
/** There is something new to show. */
let stale = false;

/** Under a finger that is just pressing, drawing would swallow the click. In the middle of an event it would swallow the focus. */
function draw(): void {
  stale = true;
  setTimeout(drawIfStale);
}

function drawIfStale(): void {
  if (!stale || pressing || root.querySelector('.waiting')) return;
  stale = false;
  render();
}

for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
  document.addEventListener(type, ({ buttons }) => {
    pressing = buttons !== 0;
    if (stale && !pressing) setTimeout(drawIfStale);
  }, true);
}

bridge.listen((message) => {
  switch (message.do) {
    case 'show': {
      const first = view === undefined;
      view = message.view;
      if (first) {
        const { brain } = view.settings;
        const ready = view.services.find(({ key }) => typeof key === 'object');
        if (brain) draft = { service: brain.service, model: brain.model, baseUrl: brain.baseUrl ?? view.services.find(({ id }) => id === brain.service)?.baseUrl ?? '' };
        else if (ready) draft = { service: ready.id, model: ready.models[0] ?? '', baseUrl: ready.baseUrl };
      }
      break;
    }
    case 'models':
      lists.set(placeOf(message), message);
      fillModels();
      return;
    case 'checked':
      // It may have been on its way while the person has changed a field.
      if (placeOf(message.about) !== placeOf(draft) || message.about.model !== draft.model) return;
      check = message;
      break;
    case 'let-go':
      (document.activeElement as HTMLElement | null)?.blur();
      if (message.andClose) bridge.send({ do: 'close' });
      return;
  }
  draw();
});
