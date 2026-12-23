/**
 * A Windows that exists only in memory. It has the names of
 * src/body/windows/native.ts and takes its place, so that the hands can be
 * tested on any machine and never move the mouse of this one.
 */

export interface FakeWindow {
  app: string;
  /** left, top, right, bottom */
  box: [number, number, number, number];
  title?: string;
  className?: string;
  elevated?: boolean;
  /** The window it was opened by. */
  owner?: number;
  /** One does not get there with Alt+Tab. */
  aside?: boolean;
  /** Stays over all others. */
  pinned?: boolean;
}

const SCREEN = { width: 1920, height: 1080 };
const RECORD = 40;
const KEYS: Record<number, string> = { 0x09: 'tab', 0x0d: 'enter', 0x10: 'shift', 0x11: 'ctrl', 0x12: 'alt', 0x41: 'a', 0x5b: 'win' };
const BUTTONS: Record<number, string> = { 0x2: 'left down', 0x4: 'left up', 0x8: 'right down', 0x10: 'right up', 0x20: 'middle down', 0x40: 'middle up' };

class FakeWindows {
  /** So that nobody has to guess whether this is the real one. */
  readonly isMakeBelieve = true;
  /** Front to back. */
  order: number[] = [];
  readonly all = new Map<number, FakeWindow>();
  front = 0;
  cursor = { x: 0, y: 0 };
  /** Keys the person holds, by their number. */
  readonly held = new Set<number>();
  swapped = false;
  /** While it shows a prompt of its own, Windows takes no input. */
  accepts = true;
  /** Whether any program may put its window in front. The next input ends that. */
  isOpenToAll = false;
  /** Messages by the window they went to. */
  readonly posted: Array<[window: number, message: number]> = [];
  /** All that arrived, in words. Letters stand for themselves. */
  readonly log: string[] = [];
  /** Letters by the window they went to. */
  readonly typed = new Map<number, string>();
  /** Runs after each parcel of input. */
  onInput: () => void = () => {};
  private last = 100;

  /** Opens a window in front of the others. */
  open(window: FakeWindow): number {
    const handle = ++this.last;
    this.all.set(handle, window);
    this.order.unshift(handle);
    this.front = handle;
    return handle;
  }

  reset(): void {
    this.order = [];
    this.all.clear();
    this.front = 0;
    this.cursor = { x: 5, y: 5 };
    this.held.clear();
    this.swapped = false;
    this.accepts = true;
    this.isOpenToAll = false;
    this.posted.length = 0;
    this.log.length = 0;
    this.typed.clear();
    this.onInput = () => {};
  }

  at(x: number, y: number): number {
    return this.order.find((handle) => {
      const [left, top, right, bottom] = this.all.get(handle)!.box;
      return x >= left && x < right && y >= top && y < bottom;
    }) ?? 0;
  }

  take(record: Buffer): void {
    if (record.readUInt32LE(0) === 1) return this.takeKey(record);
    const flags = record.readUInt32LE(20);
    if (flags & 0x8000) {
      this.cursor = { x: Math.floor((record.readInt32LE(8) * SCREEN.width) / 65536), y: Math.floor((record.readInt32LE(12) * SCREEN.height) / 65536) };
    } else if (flags & 0x1800) {
      this.log.push(`wheel ${record.readInt32LE(16)} over ${this.nameAt()}`);
    } else if (BUTTONS[flags]) {
      this.log.push(`${BUTTONS[flags]} on ${this.nameAt()} at ${this.cursor.x},${this.cursor.y}`);
    }
  }

  private takeKey(record: Buffer): void {
    const flags = record.readUInt32LE(12);
    const isDown = (flags & 2) === 0;
    const key = KEYS[record.readUInt16LE(8)];
    const letter = flags & 4 ? String.fromCharCode(record.readUInt16LE(10)) : key === 'enter' ? '⏎' : '';
    if (letter === '') { this.log.push(`${key} ${isDown ? 'down' : 'up'}`); return; }
    const chord = this.held.has(0x11) ? `[ctrl+${letter}]` : letter;
    if (isDown) this.typed.set(this.front, (this.typed.get(this.front) ?? '') + chord);
  }

  private nameAt(): string {
    return this.all.get(this.at(this.cursor.x, this.cursor.y))?.app ?? 'nothing';
  }
}

export const win = new FakeWindows();

// ───────────────────────────── the names of native.ts ─────────────────────────────

const nothing = (..._: unknown[]): number => 0;
const write = (text: string, to: Buffer): number => { to.write(text, 0, 'utf16le'); return text.length; };
/** Every window has a program of its own. */
const PROCESS = 1000;
const windowOf = (process: number): FakeWindow | undefined => win.all.get(process - PROCESS);

export const POINT = {};

export function SendInput(count: number, records: Buffer): number {
  if (!win.accepts) return 0;
  win.isOpenToAll = false;
  for (let i = 0; i < count; i++) win.take(records.subarray(i * RECORD, (i + 1) * RECORD));
  win.onInput();
  return count;
}
export const GetAsyncKeyState = (vk: number): number => (win.held.has(vk) ? -0x8000 : 0);
export function GetCursorPos(to: Buffer): number {
  to.writeInt32LE(win.cursor.x, 0);
  to.writeInt32LE(win.cursor.y, 4);
  return 1;
}
export const GetSystemMetrics = (what: number): number =>
  ({ 0: SCREEN.width, 1: SCREEN.height, 23: Number(win.swapped), 78: SCREEN.width, 79: SCREEN.height })[what] ?? 0;

export const GetForegroundWindow = (): number => win.front;
export function SetForegroundWindow(handle: number): number { win.front = handle; return 1; }
export function PostMessageW(handle: number, message: number): number { win.posted.push([handle, message]); return 1; }
export function AllowSetForegroundWindow(process: number): number { win.isOpenToAll = process === 0xffffffff; return 1; }
export const GetWindowTextW = (handle: number, to: Buffer): number => write(win.all.get(handle)?.title ?? '', to);
export const GetClassNameW = (handle: number, to: Buffer): number => write(win.all.get(handle)?.className ?? 'Window', to);
export function GetWindowThreadProcessId(handle: number, to: Buffer): number { to.writeUInt32LE(PROCESS + handle, 0); return 1; }
export const GetTopWindow = (): number => win.order[0] ?? 0;
export const GetWindow = (handle: number): number => win.order[win.order.indexOf(handle) + 1] ?? 0;
export const GetAncestor = (handle: number, kind: number): number => (kind === 3 ? (win.all.get(handle)?.owner ?? handle) : handle);
export const IsWindowVisible = (): number => 1;
export const WindowFromPoint = ({ x, y }: { x: number; y: number }): number => win.at(x, y);
export function DwmGetWindowAttribute(handle: number, what: number, to: Buffer): number {
  const window = win.all.get(handle);
  if (!window) return -1;
  if (what === 9) window.box.forEach((value, i) => to.writeInt32LE(value, i * 4));
  else to.writeUInt32LE(0, 0);
  return 0;
}

export const GetCurrentProcess = (): number => 1;
export const OpenProcess = (_access: number, _inherit: number, process: number): number => process;
export function QueryFullProcessImageNameW(process: number, _flags: number, to: Buffer, length: Buffer): number {
  length.writeUInt32LE(write(`C:\\Programs\\${windowOf(process)?.app ?? 'nobody.exe'}`, to), 0);
  return 1;
}
export function OpenProcessToken(process: number, _access: number, to: Buffer): number { to.writeBigInt64LE(BigInt(process), 0); return 1; }
export function GetTokenInformation(token: bigint, _what: number, to: Buffer): number {
  to.writeUInt8(1, 17);
  to.writeUInt32LE(windowOf(Number(token))?.elevated ? 0x3000 : 0x2000, 24);
  return 1;
}

export const MapVirtualKeyW = nothing;
export const SetProcessDpiAwarenessContext = nothing;
export const FindWindowExW = nothing;
export const GetWindowLongW = (handle: number): number => (win.all.get(handle)?.aside ? 0x80 : 0) | (win.all.get(handle)?.pinned ? 0x8 : 0);
export const IsIconic = nothing;
export const CreateWindowExW = nothing;
export const GetMessageW = nothing;
export const DispatchMessageW = nothing;
export const PostThreadMessageW = nothing;
export const SetTimer = nothing;
export const RegisterRawInputDevices = nothing;
export const RegisterHotKey = nothing;
export const UnregisterHotKey = nothing;
export const GetRawInputData = nothing;
export const GetCurrentThreadId = nothing;
export const GetCurrentThread = nothing;
export const SetThreadPriority = nothing;
export const CloseHandle = nothing;
export const text16 = (buffer: Buffer, units: number): string => buffer.toString('utf16le', 0, units * 2);
export const useRealPixels = (): void => {};
