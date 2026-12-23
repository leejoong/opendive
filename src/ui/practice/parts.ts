/** The few building blocks the apps of the practice desk are made of. */

export type Attributes = Record<string, string | boolean>;

export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K, attributes: Attributes = {}, ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false) element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children);
  return element;
}

export function button(words: string, press: () => void, attributes: Attributes = {}): HTMLButtonElement {
  const element = make('button', { type: 'button', ...attributes }, words);
  element.addEventListener('click', press);
  return element;
}

/** An input with its name next to it. */
export function field<T extends HTMLElement>(name: string, input: T): HTMLLabelElement {
  input.setAttribute('aria-label', name);
  return make('label', { class: 'field' }, make('span', {}, name), input);
}

// ───────────────────────────── lists ─────────────────────────────

export interface ListOptions<T> {
  name: string;
  /** Places to go to, like the folders at the side of a window, and not things one can take. */
  isTree?: boolean;
  /** Tells one item from another, also after the list was drawn again. */
  id(item: T): string;
  /** What a screen reader calls the row. */
  label(item: T): string;
  row(item: T): Array<Node | string>;
  choose(item: T): void;
  open?(item: T): void;
}

/** Rows of which one is chosen, with the mouse or the arrow keys. */
export class List<T> {
  readonly root: HTMLElement;
  private readonly options: ListOptions<T>;
  private readonly items = new Map<string, T>();

  constructor(options: ListOptions<T>) {
    this.options = options;
    this.root = make('div', { class: 'list', role: options.isTree ? 'tree' : 'listbox', 'aria-label': options.name });
    this.root.addEventListener('click', (event) => {
      const item = this.itemAt(event.target);
      if (item) this.choose(item);
    });
    this.root.addEventListener('dblclick', (event) => {
      const item = this.itemAt(event.target);
      if (item) options.open?.(item);
    });
    this.root.addEventListener('keydown', (event) => this.onKey(event));
  }

  draw(items: readonly T[], chosen: string | null): void {
    const { id, label, row, isTree } = this.options;
    const hadFocus = this.root.contains(document.activeElement);
    this.items.clear();
    for (const item of items) this.items.set(id(item), item);
    this.root.replaceChildren(...items.map((item) =>
      make('div', { role: isTree ? 'treeitem' : 'option', 'data-id': id(item), 'aria-label': label(item) }, ...row(item))));
    this.mark(chosen);
    if (hadFocus) this.rows().find((element) => element.tabIndex === 0)?.focus();
  }

  mark(chosen: string | null): void {
    const rows = this.rows();
    for (const row of rows) {
      const isChosen = row.dataset.id === chosen;
      row.setAttribute('aria-selected', String(isChosen));
      row.tabIndex = isChosen ? 0 : -1;
    }
    // With nothing chosen, Tab still has to lead into the list.
    if (rows[0] && !rows.some((row) => row.tabIndex === 0)) rows[0].tabIndex = 0;
  }

  /** Shows where a dragged thing would land. */
  aimAt(target: Element | null): void {
    for (const row of this.rows()) row.classList.toggle('aimed', row.contains(target));
  }

  itemAt(target: EventTarget | null): T | undefined {
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-id]') : null;
    return row?.dataset.id === undefined ? undefined : this.items.get(row.dataset.id);
  }

  private choose(item: T): void {
    this.mark(this.options.id(item));
    this.options.choose(item);
  }

  private rows(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('[data-id]')];
  }

  private onKey(event: KeyboardEvent): void {
    const rows = this.rows();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const item = this.itemAt(event.target);
    if (at < 0 || !item || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter') {
      // What is opened may take the focus, and the Enter would end up in its text.
      event.preventDefault();
      this.options.open?.(item);
      return;
    }
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    const row = to === undefined ? undefined : rows[to];
    if (!row) return;
    event.preventDefault();
    this.choose(this.itemAt(row)!);
    row.focus();
  }
}

// ───────────────────────────── menus ─────────────────────────────

export interface Command {
  name: string;
  /** The shortcut that does the same, as it is written next to the name. */
  keys?: string;
  run(): void;
}

/** Opens a menu at a place. Esc, a click elsewhere or a choice closes it, and the focus goes back to where it was. */
export function showMenu(name: string, commands: Command[], x: number, y: number): void {
  const menu = make('div', { class: 'menu', role: 'menu', popover: 'auto', tabindex: '-1', 'aria-label': name });
  const items = commands.map((command) => {
    const item = button(command.name, () => { menu.hidePopover(); command.run(); }, { role: 'menuitem', tabindex: '-1', 'aria-label': command.name });
    if (command.keys) item.append(make('kbd', {}, command.keys));
    return item;
  });
  menu.append(...items);
  menu.addEventListener('toggle', (event) => { if (event.newState === 'closed') menu.remove(); });
  menu.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at < 0 && step < 0 ? items.length - 1 : at + step + items.length) % items.length]!.focus();
  });
  document.body.append(menu);
  menu.showPopover();
  menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`;
  menu.focus();
}

// ───────────────────────────── questions ─────────────────────────────

export interface Choice {
  name: string;
  /** Gets what was written. Giving words back keeps the question open and shows them. */
  run(written: string): string | void;
}

/** Puts a question over a window. Enter takes the first choice, Esc leaves everything as it was. */
export function ask(over: HTMLElement, title: string, choices: Choice[], input?: { name: string; value: string }): void {
  const before = document.activeElement as HTMLElement | null;
  const written = make('input', { type: 'text', value: input?.value ?? '', spellcheck: 'false', autocomplete: 'off' });
  const problem = make('p', { role: 'alert' });

  const decide = (choice: Choice): void => {
    const objection = choice.run(written.value.trim());
    if (objection) {
      problem.textContent = objection;
      written.focus();
      written.select();
      return;
    }
    // The choice may have led somewhere else already.
    if (veil.contains(document.activeElement)) leave();
    else veil.remove();
  };
  const leave = (): void => {
    veil.remove();
    (before?.isConnected ? before : over).focus();
  };

  const buttons = choices.map((choice, i) => (i === 0
    ? make('button', { type: 'submit', class: 'main' }, choice.name)
    : button(choice.name, () => decide(choice))));
  const form = make('form', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    make('h2', {}, title), ...(input ? [field(input.name, written)] : []), problem, make('footer', {}, ...buttons));
  const veil = make('div', { class: 'veil' }, form);

  form.addEventListener('submit', (event) => { event.preventDefault(); decide(choices[0]!); });
  form.addEventListener('keydown', (event) => { if (event.key === 'Escape') leave(); });
  over.append(veil);
  if (input) { written.focus(); written.select(); } else buttons[0]!.focus();
}
