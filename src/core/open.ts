/**
 * What an `open` step may open. The words can come from a brain that was fooled
 * by a page, so this names what is allowed and refuses everything else.
 */

export type Opening =
  | { kind: 'address'; url: string }
  /** A folder, or a document that only gets shown. */
  | { kind: 'path'; path: string }
  /** An installed app by its name; the address is the next guess when there is none. */
  | { kind: 'app'; name: string; address: string | null }
  | { kind: 'refused'; why: string };

/** Files that are shown when they are opened. Anything else could be a program. */
const DOCUMENTS = new Set([
  'txt', 'md', 'csv', 'pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'hwp', 'hwpx',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'mp3', 'm4a', 'wav', 'mp4', 'mov',
]);

/** These start something, so they are not taken for a web address either. */
const STARTERS = new Set(['msi', 'bat', 'cmd', 'ps1', 'vbs', 'jar', 'lnk', 'reg', 'scr']);

const DRIVE = /^[a-z]:(?:$|[\\/])/i;
const HOST = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u;

export function opening(text: string): Opening {
  const what = text.trim();
  if (DRIVE.test(what)) return what.includes(':', 2)
    ? { kind: 'refused', why: 'that is not the path of a file' }
    : { kind: 'path', path: what.length === 2 ? `${what}\\` : what };
  // Merely looking at \\server\folder would sign the person in on that server.
  if (/^[\\/]{2}/.test(what)) return { kind: 'refused', why: 'folders of other computers are not opened' };
  if (/^https?:\/\//i.test(what)) {
    const url = URL.parse(what);
    return url ? { kind: 'address', url: url.href } : { kind: 'refused', why: 'that is not a web address' };
  }
  // The pages of the Settings app of Windows.
  if (/^ms-settings:[a-z0-9-]*$/i.test(what)) return { kind: 'address', url: what };
  if (/^[a-z][a-z0-9+.-]*:/i.test(what) && !HOST.test(what)) {
    return { kind: 'refused', why: 'only web addresses that start with http or https are opened' };
  }
  if (what === '') return { kind: 'refused', why: 'nothing was named' };
  // report.docx looks like a web address, and a page that says it cannot be found would look like the file.
  if (!/[/?#]/.test(what) && (isDocument(what) || STARTERS.has(endingOf(what)))) {
    return { kind: 'refused', why: 'this is the name of a file. Give its whole path, or open its folder and double-click it' };
  }
  const name = what.replace(/\.exe$/i, '');
  return { kind: 'app', name, address: name === what && HOST.test(what) ? `https://${what}` : null };
}

const endingOf = (path: string): string => /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

/** Whether opening this file shows something and starts nothing. */
export const isDocument = (path: string): boolean => DOCUMENTS.has(endingOf(path));
