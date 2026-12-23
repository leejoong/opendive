/** Which windows are on the desktop, front to back, and whose they are. */

import type { Box } from '../../core/types.ts';
import {
  CloseHandle, DwmGetWindowAttribute, GetAncestor, GetClassNameW, GetCurrentProcess, GetForegroundWindow,
  GetTokenInformation, GetTopWindow, GetWindow, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
  OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, WindowFromPoint, text16,
} from './native.ts';

const GW_HWNDNEXT = 2;
const GA_ROOT = 2;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x0008;
const TOKEN_INTEGRITY_LEVEL = 25;
const HIGH_INTEGRITY = 0x3000;

export interface DeskWindow {
  handle: number;
  pid: number;
  app: string;
  title: string;
  className: string;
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

export function pidOf(window: number): number {
  four.writeUInt32LE(0, 0);
  GetWindowThreadProcessId(window, four);
  return four.readUInt32LE(0);
}

export function titleOf(window: number): string {
  return text16(text, GetWindowTextW(window, text, text.length / 2) as number);
}

function classOf(window: number): string {
  return text16(text, GetClassNameW(window, text, text.length / 2) as number);
}

export function describeWindow(window: number): DeskWindow | null {
  if (DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0) return null;
  const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => rect.readInt32LE(at)) as [number, number, number, number];
  const pid = pidOf(window);
  return { handle: window, pid, app: processFacts(pid).app, title: titleOf(window), className: classOf(window), left, top, right, bottom };
}

/** Every window a person can see some part of, or that hides something, front first. */
export function windowsFrontToBack(): DeskWindow[] {
  const list: DeskWindow[] = [];
  let window = GetTopWindow(0) as number;
  for (let guard = 0; window && guard < 5000; guard++) {
    if (IsWindowVisible(window) && !IsIconic(window)) {
      four.writeUInt32LE(0, 0);
      const cloaked = DwmGetWindowAttribute(window, DWMWA_CLOAKED, four, 4) === 0 && four.readUInt32LE(0) !== 0;
      const found = cloaked ? null : describeWindow(window);
      if (found && found.right > found.left && found.bottom > found.top) list.push(found);
    }
    window = GetWindow(window, GW_HWNDNEXT) as number;
  }
  return list;
}

export function windowInFront(): number {
  return GetForegroundWindow() as number;
}

export function windowAt(x: number, y: number): number {
  const window = WindowFromPoint({ x, y }) as number;
  return window ? (GetAncestor(window, GA_ROOT) as number) : 0;
}

/** Windows drops input that would go from a less trusted program to a more trusted one. */
export function isOutOfReach(pid: number): boolean {
  return processFacts(pid).integrity > ownIntegrity();
}

/** Physical pixels to the 0 to 1 measure of one display. */
export function toBox(r: { left: number; top: number; right: number; bottom: number }, display: { left: number; top: number; width: number; height: number }): Box {
  return {
    x: (r.left - display.left) / display.width,
    y: (r.top - display.top) / display.height,
    w: (r.right - r.left) / display.width,
    h: (r.bottom - r.top) / display.height,
  };
}
