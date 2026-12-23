/**
 * What a text in quotes says. A backslash means two things to a model: the
 * beginning of \n for Enter, and a part of C:\new. Most write such a path as it
 * looks, although it would have to be C:\\new, and reading that as "C:", Enter,
 * "ew" would run half a command in a terminal.
 */

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\', '/': '/' };

/** C:\, %TEMP%\ or \\server\, each with a single backslash at its end. "Q:\nWho?" is no drive. */
const START = String.raw`(?:[c-h]:\\(?!\\)|[i-z]:\\(?![\\nrt])|%\w+%\\(?!\\)|(?<![:%])\\\\(?=[\w.-]+\\(?!\\)))`;
/** The end of a file name, when nothing of a path follows it. */
const EXTENSION = String.raw`\.(?=\w*[a-z])\w{1,5}(?=\s|\\[nrt"]|$)`;

const BARE_PATHS = new RegExp([
  // Alone or in quotes, a path may have blanks in it.
  String.raw`(?:^|(?<="))${START}(?:(?!${EXTENSION})[^"])*(?:${EXTENSION})?`,
  String.raw`(?<=^|[^\w\\]|\\[nrt])${START}(?:Program Files(?: \(x86\))?|[^\s"])*`,
].join('|'), 'gi');

/** The escapes of JSON and Python. Bare paths and stray backslashes stay what they are. */
export function unescape(text: string): string {
  const paths = [...text.matchAll(BARE_PATHS)].map(({ 0: path, index }) => ({ from: index, to: index + path.length }));
  return text.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (whole, code: string | undefined, sign: string | undefined, at: number) => {
    const path = paths.find(({ from, to }) => at >= from && at < to);
    if (path && (at === path.from || isPart(whole, text, at))) return whole;
    // The first new line ends it.
    if (path && /[nrt]/.test(whole[1]!)) path.to = at;
    if (code !== undefined) return String.fromCharCode(parseInt(code, 16));
    return ESCAPES[sign!] ?? whole;
  });
}

/** In a path, \new is a folder. But nothing comes after the last Enter, and behind a file or before a capital, a number like "1." or a dash a new line begins. */
function isPart(whole: string, text: string, at: number): boolean {
  const next = text.slice(at + 2);
  return /[nrtu]/.test(whole[1]!) && next !== '' && !/\.\w{2,5}$/.test(text.slice(0, at)) && !/^(?:[\s"\p{Lu}\p{Lo}]|\d+[.)]\s|[-*•]\s|\\[nrt])/u.test(next);
}

/** For what is opened. In the name of an app, an address or a path, a key has no place. */
export function unescapePath(text: string): string {
  return text.replace(/^\\\\(?=[\w.-]+\\(?!\\))|\\([\\"'/])/g, (whole, sign: string | undefined) => sign ?? whole);
}
