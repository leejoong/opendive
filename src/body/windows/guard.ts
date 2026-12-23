/**
 * The guard. It runs on a thread of its own, listens to the real mouse and
 * keyboard, and raises a flag the moment the person takes over.
 *
 * It uses raw input and not a low-level hook, for two reasons. A hook sits in
 * the path of every mouse movement on the computer, so a slow moment of ours
 * would be felt as a sluggish mouse. And Windows silently removes a hook that
 * was slow once. Raw input is a copy: it can neither delay the person nor stop
 * working without notice.
 *
 * The flag lives in shared memory, so the hands see it between two key strokes
 * without waiting for any message. If the guard's heartbeat stops, the hands
 * stop too: no guard, no hands.
 *
 * The talk shortcut is registered with Windows on top of that. Otherwise the
 * program in front would act on it as well.
 */

import { parentPort, workerData } from 'node:worker_threads';
import { Watcher, type Chord, type RawEvent, type Signal } from '../../core/watcher.ts';
import { STAMP } from './input.ts';
import {
  CreateWindowExW, DispatchMessageW, GetAsyncKeyState, GetCurrentThread, GetCurrentThreadId, GetMessageW,
  GetRawInputData, GetSystemMetrics, RegisterHotKey, RegisterRawInputDevices, SetThreadPriority, SetTimer,
  UnregisterHotKey,
} from './native.ts';
import { ARM_MESSAGE, SHARED, TALK_MESSAGE, endsWork, type GuardData, type GuardNews } from './shared.ts';

const WM_INPUT = 0x00ff;
const WM_TIMER = 0x0113;
const WM_HOTKEY = 0x0312;
const HWND_MESSAGE = -3;
const RID_INPUT = 0x10000003;
const RIDEV_INPUTSINK = 0x00000100;
const HEADER = 24;
const BEAT_MS = 50;
const TALK_KEY = 1;
const MOD_NOREPEAT = 0x4000;
const MOD_BITS = { alt: 1, ctrl: 2, shift: 4, win: 8 } as const;

const RI_MOUSE_BUTTON_DOWN = 0x0001 | 0x0004 | 0x0010 | 0x0040 | 0x0100;
const RI_MOUSE_WHEELS = 0x0400 | 0x0800;
const MOUSE_MOVE_ABSOLUTE = 0x01;
const MOUSE_VIRTUAL_DESKTOP = 0x02;
const RI_KEY_BREAK = 0x01;

const GENERIC = 0x01;
const DIGITIZER = 0x0d;
/** What Windows is asked to report: the kind of device and the device. */
const MOUSE_AND_KEYBOARD = [[GENERIC, 0x02], [GENERIC, 0x06]] as const;
/** Programs that understand touch get it as touch, and no mouse is reported at all. */
const FINGERS_AND_PENS = [[DIGITIZER, 0x04], [DIGITIZER, 0x02], [DIGITIZER, 0x01]] as const;

const { shared: memory } = workerData as GuardData;
const shared = new Int32Array(memory);
const news = (message: GuardNews): void => parentPort!.postMessage(message);

const watcher = new Watcher();
/** Heartbeats left in which the modifiers of a pressed talk shortcut may still arrive. */
let talkWaits = 0;

/** Where each absolute device last was: tablets and remote desktops send places, not distances. */
const lastPlace = new Map<string, { x: number; y: number }>();

function absoluteToDistance(device: string, x: number, y: number, wholeDesktop: boolean): { dx: number; dy: number } {
  const width = GetSystemMetrics(wholeDesktop ? 78 : 0);
  const height = GetSystemMetrics(wholeDesktop ? 79 : 1);
  const place = { x: (x * width) / 65536, y: (y * height) / 65536 };
  const before = lastPlace.get(device);
  lastPlace.set(device, place);
  return before ? { dx: place.x - before.x, dy: place.y - before.y } : { dx: 0, dy: 0 };
}

const packet = Buffer.alloc(1024);
const packetSize = Buffer.alloc(4);

function readPacket(handle: number | bigint): RawEvent[] {
  packetSize.writeUInt32LE(packet.length, 0);
  const got = GetRawInputData(handle, RID_INPUT, packet, packetSize, HEADER) as number;
  const at = performance.now();
  // Only what a touch screen says about ten fingers is ever longer than the packet.
  const type = got === 0xffffffff ? 2 : packet.readUInt32LE(0);
  if (type === 2) return [{ kind: 'button', down: true, ours: false, at }];
  if (got < HEADER) return [];

  if (type === 0) {
    const flags = packet.readUInt16LE(HEADER);
    const buttons = packet.readUInt16LE(HEADER + 4);
    const x = packet.readInt32LE(HEADER + 12);
    const y = packet.readInt32LE(HEADER + 16);
    const ours = packet.readUInt32LE(HEADER + 20) === STAMP;
    const events: RawEvent[] = [];
    if (flags & MOUSE_MOVE_ABSOLUTE) {
      const device = packet.readBigUInt64LE(8).toString();
      const { dx, dy } = absoluteToDistance(`${device}:${ours}`, x, y, (flags & MOUSE_VIRTUAL_DESKTOP) !== 0);
      if (dx !== 0 || dy !== 0) events.push({ kind: 'move', dx, dy, ours, at });
    } else if (x !== 0 || y !== 0) {
      events.push({ kind: 'move', dx: x, dy: y, ours, at });
    }
    if (buttons & RI_MOUSE_BUTTON_DOWN) events.push({ kind: 'button', down: true, ours, at });
    if (buttons & RI_MOUSE_WHEELS) events.push({ kind: 'wheel', ours, at });
    return events;
  }

  if (type === 1) {
    const flags = packet.readUInt16LE(HEADER + 2);
    const vk = packet.readUInt16LE(HEADER + 6);
    const ours = packet.readUInt32LE(HEADER + 12) === STAMP;
    // 0xff is the filler Windows puts in front of some keys, not a key.
    if (vk === 0xff || vk === 0) return [];
    return [{ kind: 'key', vk, down: (flags & RI_KEY_BREAK) === 0, ours, at }];
  }
  return [];
}

function report(signals: Signal[]): void {
  for (const signal of signals) {
    if (endsWork(signal)) {
      Atomics.store(shared, SHARED.taken, 1);
      Atomics.store(shared, SHARED.armed, 0);
    }
    news({ type: 'signal', signal });
  }
}

/**
 * Asks Windows for the shortcut. From then on its press arrives as a message
 * of its own, not as raw input; the release still does.
 */
function claimTalk(chord: Chord | null): void {
  UnregisterHotKey(0, TALK_KEY);
  const mods = (chord?.mods ?? []).reduce((sum, mod) => sum | MOD_BITS[mod], MOD_NOREPEAT);
  const ours = !chord || RegisterHotKey(0, TALK_KEY, mods, chord.vk) !== 0;
  watcher.setTalk(chord);
  talkWaits = 0;
  Atomics.store(shared, SHARED.talk, ours ? 1 : 2);
}

function beat(): void {
  Atomics.store(shared, SHARED.beat, Date.now() & 0x7fffffff);
  if (talkWaits > 0) talkWaits--;
  // A release can get lost, for example when Windows shows a prompt of its own.
  for (const vk of watcher.holding()) {
    if ((GetAsyncKeyState(vk) & 0x8000) === 0) {
      report(watcher.feed({ kind: 'key', vk, down: false, ours: false, at: performance.now() }));
    }
  }
  if (watcher.settle(performance.now())) Atomics.store(shared, SHARED.armed, 1);
}

function listen(window: number, to: ReadonlyArray<readonly [number, number]>): boolean {
  const devices = Buffer.alloc(16 * to.length);
  for (const [i, [page, usage]] of to.entries()) {
    devices.writeUInt16LE(page, i * 16);
    devices.writeUInt16LE(usage, i * 16 + 2);
    devices.writeUInt32LE(RIDEV_INPUTSINK, i * 16 + 4);
    devices.writeBigInt64LE(BigInt(window), i * 16 + 8);
  }
  return RegisterRawInputDevices(devices, to.length, 16) !== 0;
}

function run(): void {
  SetThreadPriority(GetCurrentThread(), 1);
  const window = CreateWindowExW(0, 'STATIC', 'guard', 0, 0, 0, 0, 0, HWND_MESSAGE, 0, 0, null) as number;
  if (!window || !listen(window, MOUSE_AND_KEYBOARD) || !listen(window, FINGERS_AND_PENS)) {
    news({ type: 'broken', why: 'Windows refused the raw input registration' });
    return;
  }
  SetTimer(window, 1, BEAT_MS, null);
  Atomics.store(shared, SHARED.thread, GetCurrentThreadId() as number);
  beat();
  news({ type: 'ready' });

  const message = Buffer.alloc(48);
  while (Atomics.load(shared, SHARED.quit) === 0) {
    if ((GetMessageW(message, 0, 0, 0) as number) <= 0) break;
    const id = message.readUInt32LE(8);
    if (id === WM_INPUT) {
      for (const event of readPacket(message.readBigInt64LE(24))) report(watcher.feed(event));
    } else if (id === WM_TIMER) {
      beat();
    } else if (id === ARM_MESSAGE) {
      const wish = Number(message.readBigUInt64LE(16));
      const on = (wish & 1) === 1;
      if (on) Atomics.store(shared, SHARED.taken, 0);
      Atomics.store(shared, SHARED.armed, watcher.arm(on, performance.now()) ? 1 : 0);
      Atomics.store(shared, SHARED.wish, wish);
    } else if (id === TALK_MESSAGE) {
      claimTalk(unpackChord(message.readBigUInt64LE(16)));
    } else if (id === WM_HOTKEY) {
      talkWaits = 3;
    }
    if (talkWaits > 0) {
      const signals = watcher.talkPressed(performance.now());
      if (signals.length > 0) talkWaits = 0;
      report(signals);
    }
    DispatchMessageW(message);
  }
}

function unpackChord(packed: bigint): Chord | null {
  const value = Number(packed);
  if (value === 0) return null;
  const mods = (['ctrl', 'alt', 'shift', 'win'] as const).filter((_, bit) => value & (0x100 << bit));
  return { vk: value & 0xff, mods };
}

run();
