/** Key names. Models and people write the same key in many ways; inside there is one name each. */

const NAMED = [
  'enter', 'tab', 'esc', 'space', 'backspace', 'delete', 'insert', 'home', 'end', 'pageup', 'pagedown',
  'up', 'down', 'left', 'right', 'ctrl', 'alt', 'shift', 'win', 'menu', 'capslock', 'numlock', 'scrolllock',
  'printscreen', 'pause', 'hangul', 'hanja',
  ';', '=', ',', '-', '.', '/', '`', '[', '\\', ']', "'",
];

export const KEYS: ReadonlySet<string> = new Set([
  ...NAMED,
  ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)),
  ...Array.from({ length: 10 }, (_, i) => String(i)),
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
]);

export const MODIFIERS: ReadonlySet<string> = new Set(['ctrl', 'alt', 'shift', 'win']);

/** ['ctrl', 'alt', 'space'] as people read it: Ctrl+Alt+Space. */
export const readable = (keys: readonly string[]): string => keys.map((key) => key.charAt(0).toUpperCase() + key.slice(1)).join('+');

/** Keys that do their work without showing anything. */
const QUIET: ReadonlySet<string> = new Set(['ctrl+c', 'ctrl+insert', 'ctrl+x', 'ctrl+s', 'ctrl', 'shift', 'alt', 'printscreen', 'win+printscreen']);

export const isQuiet = (keys: readonly string[]): boolean => QUIET.has(keys.join('+'));

/** A file without a name is not saved in silence. A dialog comes up, and the letters that follow are meant for it. */
export const mayAsk = (keys: readonly string[]): boolean => keys.join('+') === 'ctrl+s';

const OTHER_NAMES: Readonly<Record<string, string>> = {
  return: 'enter', escape: 'esc', control: 'ctrl', ctl: 'ctrl', option: 'alt', opt: 'alt',
  cmd: 'win', command: 'win', super: 'win', meta: 'win', windows: 'win', winkey: 'win',
  del: 'delete', ins: 'insert', pgup: 'pageup', pgdn: 'pagedown', pgdown: 'pagedown',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right',
  uparrow: 'up', downarrow: 'down', leftarrow: 'left', rightarrow: 'right',
  spacebar: 'space', apps: 'menu', contextmenu: 'menu', prtsc: 'printscreen', prtscn: 'printscreen',
  caps: 'capslock', comma: ',', period: '.', dot: '.', slash: '/', backslash: '\\', minus: '-', hyphen: '-',
  equals: '=', equal: '=', semicolon: ';', quote: "'", apostrophe: "'", backquote: '`', grave: '`',
};

/** The one name of a key, or null when there is no such key. */
export function keyName(written: string): string | null {
  const plain = written.trim().toLowerCase();
  if (KEYS.has(plain)) return plain;
  const joined = plain.replace(/[\s_-]+/g, '').replace(/key$/, '');
  if (KEYS.has(joined)) return joined;
  return OTHER_NAMES[joined] ?? null;
}

/**
 * 'Ctrl + Shift+s' to ['ctrl', 'shift', 's'], modifiers first. Null when a part
 * is no key, or when there is more than one key that is not a modifier.
 */
export function chord(written: string): string[] | null {
  const text = written.trim();
  if (text === '') return null;
  // A plus that stands for itself: 'ctrl++' and 'ctrl+plus' both mean ctrl, shift and the = key.
  const parts = text.replace(/\+\s*\+$/, '+plus')
    .replace(/^((?:ctrl|control|alt|shift|win|cmd)-)+(?=\S)/i, (mods) => mods.replaceAll('-', '+'))
    .split('+').map((part) => part.trim());
  const keys: string[] = [];
  for (const part of parts) {
    if (part.toLowerCase() === 'plus') { keys.push('shift', '='); continue; }
    const key = keyName(part);
    if (key === null) return null;
    keys.push(key);
  }
  const unique = [...new Set(keys)];
  const mods = unique.filter((key) => MODIFIERS.has(key));
  const rest = unique.filter((key) => !MODIFIERS.has(key));
  if (rest.length > 1) return null;
  return [...mods, ...rest];
}
