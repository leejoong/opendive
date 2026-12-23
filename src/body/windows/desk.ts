/** Which windows are on the desktop, front to back, and whose they are. */

import {
  CloseHandle, DwmGetWindowAttribute, FindWindowExW, GetAncestor, GetClassNameW, GetCurrentProcess, GetForegroundWindow,
  GetTokenInformation, GetTopWindow, GetWindow, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
  OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, WindowFromPoint, text16,
} from './native.ts';

const GW_HWNDNEXT = 2;
const GA_ROOT = 2;
const GA_ROOTOWNER = 3;
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const WS_EX_TRANSPARENT = 0x20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_LAYERED = 0x80000;
const WS_EX_NOREDIRECTIONBITMAP = 0x200000;
const WS_EX_NOACTIVATE = 0x8000000;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x0008;
const TOKEN_INTEGRITY_LEVEL = 25;
const HIGH_INTEGRITY = 0x3000;

/** Views of the task bar's program that show all windows in small: Task View, the switcher behind Alt+Tab, Snap Assist and the previews. */
const OVERVIEWS = /^(?:XamlExplorerHostIslandWindow|MultitaskingViewFrame|TaskListThumbnailWnd)/;
/** Windows Terminal can be as see-through as its owner likes, and does not say so. */
const GLASS = 'CASCADIA_HOSTING_WINDOW_CLASS';

export interface DeskWindow {
  handle: number;
  pid: number;
  app: string;
  title: string;
  className: string;
  /** Nothing behind it shines through, as far as Windows can tell. When in doubt, false. */
  opaque: boolean;
  /** Physical pixels, without the invisible border Windows adds for resizing. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface ProcessFacts {
  app: string;
  /** How trusted Windows thinks the program is. Input only travels level or downhill. */
  integrity: number;
}

const text = Buffer.alloc(2048);
const four = Buffer.alloc(4);
const eight = Buffer.alloc(8);
const rect = Buffer.alloc(16);

const processes = new Map<number, { facts: ProcessFacts; at: number }>();

function integrityOf(process: number): number | null {
  if (!OpenProcessToken(process, TOKEN_QUERY, eight)) return null;
  const token = eight.readBigInt64LE(0);
  try {
    const label = Buffer.alloc(128);
    if (!GetTokenInformation(token, TOKEN_INTEGRITY_LEVEL, label, label.length, four)) return null;
    // TOKEN_MANDATORY_LABEL: a pointer to the SID, attributes, then the SID itself.
    // The level is the last number of the SID.
    const sid = 16;
    const count = label.readUInt8(sid + 1);
    return label.readUInt32LE(sid + 8 + (count - 1) * 4);
  } finally {
    CloseHandle(token);
  }
}

let own: number | null = null;
export function ownIntegrity(): number {
  own ??= integrityOf(GetCurrentProcess() as number) ?? 0x2000;
  return own;
}

export function processFacts(pid: number): ProcessFacts {
  const known = processes.get(pid);
  // Windows reuses process numbers, so a fact is only trusted for a while.
  if (known && Date.now() - known.at < 10_000) return known.facts;
  const facts: ProcessFacts = { app: '', integrity: HIGH_INTEGRITY };
  const process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) as number;
  if (process) {
    four.writeUInt32LE(text.length / 2, 0);
    if (QueryFullProcessImageNameW(process, 0, text, four)) {
      facts.app = text16(text, four.readUInt32LE(0)).split('\\').pop()!.toLowerCase();
    }
    // A program we may not even ask is one we may not type into.
    facts.integrity = integrityOf(process) ?? HIGH_INTEGRITY;
    CloseHandle(process);
  }
  if (processes.size > 500) processes.clear();
  processes.set(pid, { facts, at: Date.now() });
  return facts;
}

/** Whose window it is. Store apps stand in a frame that belongs to Windows itself, so there it counts who is inside. */
export function pidOf(window: number): number {
  const inside = classOf(window) === 'ApplicationFrameWindow' ? FindWindowExW(window, 0, 'Windows.UI.Core.CoreWindow', null) as number : 0;
  four.writeUInt32LE(0, 0);
  GetWindowThreadProcessId(inside || window, four);
  return four.readUInt32LE(0);
}

/** The program a window belongs to. A console names whatever was started in it, but it is always a place for commands. */
export function appOf(window: number): string {
  return classOf(window) === 'ConsoleWindowClass' ? 'conhost.exe' : processFacts(pidOf(window)).app;
}

export function titleOf(window: number): string {
  return text16(text, GetWindowTextW(window, text, text.length / 2) as number);
}

export function classOf(window: number): string {
  return text16(text, GetClassNameW(window, text, text.length / 2) as number);
}

/** Overlays of other programs lie over everything and hide nothing. */
function isOpaque(window: number): boolean {
  const style = GetWindowLongW(window, GWL_EXSTYLE) as number;
  if (style & (WS_EX_LAYERED | WS_EX_TRANSPARENT) || classOf(window) === GLASS) return false;
  return !(style & WS_EX_TOPMOST && style & WS_EX_NOREDIRECTIONBITMAP);
}

/** Whether one gets there with Alt+Tab. All others have the keyboard for a moment at most. */
export function isPlaceToWork(window: number): boolean {
  return ((GetWindowLongW(window, GWL_EXSTYLE) as number) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) === 0;
}

/** Pinned over all others. In the order of windows it comes first, wherever the person works. */
export const isPinned = (window: number): boolean => ((GetWindowLongW(window, GWL_EXSTYLE) as number) & WS_EX_TOPMOST) !== 0;

export function describeWindow(window: number): DeskWindow | null {
  if (DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0) return null;
  const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => rect.readInt32LE(at)) as [number, number, number, number];
  return {
    handle: window, pid: pidOf(window), app: appOf(window), title: titleOf(window), className: classOf(window), opaque: isOpaque(window),
    left, top, right, bottom,
  };
}

/** All windows that are not switched off, front first. Some of them are minimised, or kept out of sight by Windows. */
function* shownWindows(): Generator<number> {
  let window = GetTopWindow(0) as number;
  for (let guard = 0; window && guard < 5000; guard++) {
    if (IsWindowVisible(window)) yield window;
    window = GetWindow(window, GW_HWNDNEXT) as number;
  }
}

/** Every window a person can see some part of, or that hides something, front first. */
export function windowsFrontToBack(): DeskWindow[] {
  const list: DeskWindow[] = [];
  for (const window of shownWindows()) {
    if (IsIconic(window)) continue;
    four.writeUInt32LE(0, 0);
    const cloaked = DwmGetWindowAttribute(window, DWMWA_CLOAKED, four, 4) === 0 && four.readUInt32LE(0) !== 0;
    const found = cloaked ? null : describeWindow(window);
    if (found && found.right > found.left && found.bottom > found.top) list.push(found);
  }
  return list;
}

/** Which of these apps can be seen in a window: the one it belongs to, and in a view of all windows every one that has a window. */
export function shownIn(apps: ReadonlySet<string>, { app, className }: Pick<DeskWindow, 'app' | 'className'>): string[] {
  if (apps.has(app)) return [app];
  if (app !== 'explorer.exe' || !OVERVIEWS.test(className)) return [];
  const open = new Set<string>();
  for (const window of shownWindows()) open.add(appOf(window));
  return [...apps].filter((one) => open.has(one));
}

export function windowInFront(): number {
  return GetForegroundWindow() as number;
}

/** Menus and lists that open belong to the window they came from, even when another program draws them. */
export function openedBy(window: number): number {
  return GetAncestor(window, GA_ROOTOWNER) as number;
}

export function windowAt(x: number, y: number): number {
  const window = WindowFromPoint({ x, y }) as number;
  return window ? (GetAncestor(window, GA_ROOT) as number) : 0;
}

/** Windows drops input that would go from a less trusted program to a more trusted one. */
export function isOutOfReach(pid: number): boolean {
  return processFacts(pid).integrity > ownIntegrity();
}
