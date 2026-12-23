/**
 * Decides, from the raw stream of mouse and keyboard events, when the person
 * has taken the computer back. Pure logic: no Windows calls, so every rule
 * below can be tested on any machine.
 *
 * The one idea behind it: OpenDive stamps every event it sends. Anything
 * without the stamp is the person, whichever device or program it came from.
 */

export type RawEvent =
  | { kind: 'move'; dx: number; dy: number; ours: boolean; at: number }
  | { kind: 'button'; down: boolean; ours: boolean; at: number }
  | { kind: 'wheel'; ours: boolean; at: number }
  | { kind: 'key'; vk: number; down: boolean; ours: boolean; at: number };

export type Signal =
  | { type: 'takeover'; by: 'mouse' | 'wheel' | 'keyboard' }
  | { type: 'stop' }
  | { type: 'talk'; down: boolean };

export interface Chord {
  /** Modifiers that have to be held: any of 'ctrl' | 'alt' | 'shift' | 'win'. */
  mods: ReadonlyArray<Modifier>;
  /** Virtual key code of the main key. */
  vk: number;
}

export type Modifier = 'ctrl' | 'alt' | 'shift' | 'win';

const ESC = 0x1b;

const MODIFIER_OF: Readonly<Record<number, Modifier>> = {
  0x10: 'shift', 0xa0: 'shift', 0xa1: 'shift',
  0x11: 'ctrl', 0xa2: 'ctrl', 0xa3: 'ctrl',
  0x12: 'alt', 0xa4: 'alt', 0xa5: 'alt',
  0x5b: 'win', 0x5c: 'win',
};

export interface WatcherOptions {
  talk: Chord | null;
  /**
   * Mouse travel that counts as a hand on the mouse, in mouse counts. About a
   * millimetre: more than a bumped desk, far less than a person reaching for
   * the mouse makes in a tenth of a second.
   */
  nudge?: number;
  /** Travel is summed over this window, so a slow drift does not add up for ever. */
  nudgeWindowMs?: number;
  /** Two presses of Esc within this time stop everything. */
  doubleEscMs?: number;
}

export class Watcher {
  private readonly nudge: number;
  private readonly nudgeWindowMs: number;
  private readonly doubleEscMs: number;
  private talk: Chord | null;

  private armed = false;
  private travel: Array<{ at: number; distance: number }> = [];
  /** Keys the person is holding. Kept while disarmed too: see arm(). */
  private readonly held = new Set<number>();
  /** Keys that were already down when the run began; their repeats and release mean nothing. */
  private readonly stale = new Set<number>();
  private lastEsc = -Infinity;
  private talking = false;

  constructor(options: WatcherOptions) {
    this.talk = options.talk;
    this.nudge = options.nudge ?? 40;
    this.nudgeWindowMs = options.nudgeWindowMs ?? 300;
    this.doubleEscMs = options.doubleEscMs ?? 1000;
  }

  setTalk(chord: Chord | null): void {
    this.talk = chord;
    this.talking = false;
  }

  /**
   * Start or stop looking for a takeover. The keys held at this moment are the
   * tail of the person's last command (Enter in the bar, the talk key), not an
   * attempt to stop us.
   */
  arm(on: boolean): void {
    this.armed = on;
    this.travel = [];
    this.stale.clear();
    if (on) for (const vk of this.held) this.stale.add(vk);
  }

  get isArmed(): boolean {
    return this.armed;
  }

  /**
   * Keys believed to be down. A release can get lost (the lock screen, a prompt
   * of Windows itself), so the guard compares this with the real keyboard now
   * and then and feeds the missing release.
   */
  holding(): number[] {
    return [...this.held];
  }

  feed(event: RawEvent): Signal[] {
    if (event.ours) return [];
    switch (event.kind) {
      case 'move': return this.onMove(event);
      case 'button': return event.down ? this.takeover('mouse') : [];
      case 'wheel': return this.takeover('wheel');
      case 'key': return this.onKey(event);
    }
  }

  private onMove(event: Extract<RawEvent, { kind: 'move' }>): Signal[] {
    if (!this.armed) return [];
    const distance = Math.abs(event.dx) + Math.abs(event.dy);
    if (distance === 0) return [];
    this.travel.push({ at: event.at, distance });
    const from = event.at - this.nudgeWindowMs;
    while (this.travel.length > 0 && this.travel[0]!.at < from) this.travel.shift();
    const sum = this.travel.reduce((total, step) => total + step.distance, 0);
    return sum >= this.nudge ? this.takeover('mouse') : [];
  }

  private onKey(event: Extract<RawEvent, { kind: 'key' }>): Signal[] {
    const { vk, down, at } = event;
    const signals: Signal[] = [];
    const repeat = down && this.held.has(vk);

    if (down) this.held.add(vk);
    else this.held.delete(vk);

    if (this.stale.has(vk)) {
      if (!down) this.stale.delete(vk);
      return this.releaseTalk(vk, down);
    }

    if (vk === ESC && down && !repeat) {
      if (at - this.lastEsc <= this.doubleEscMs) {
        this.lastEsc = -Infinity;
        signals.push({ type: 'stop' });
      } else {
        this.lastEsc = at;
      }
    }

    if (this.talk && vk === this.talk.vk && down && !repeat && this.modsHeld(this.talk.mods)) {
      this.talking = true;
      signals.push({ type: 'talk', down: true });
      return signals;
    }
    const released = this.releaseTalk(vk, down);
    if (released.length > 0) return [...signals, ...released];
    if (this.talking) return signals;

    // A modifier alone may be the start of the talk shortcut, so it waits for
    // the key that follows. Releases never count: the press already did.
    if (down && !repeat && MODIFIER_OF[vk] === undefined) signals.push(...this.takeover('keyboard'));
    return signals;
  }

  /** Letting go of any part of the talk shortcut ends the talking. */
  private releaseTalk(vk: number, down: boolean): Signal[] {
    if (!this.talking || down || !this.talk) return [];
    const mod = MODIFIER_OF[vk];
    const partOfChord = vk === this.talk.vk || (mod !== undefined && this.talk.mods.includes(mod));
    if (!partOfChord) return [];
    this.talking = false;
    return [{ type: 'talk', down: false }];
  }

  private modsHeld(mods: ReadonlyArray<Modifier>): boolean {
    const now = new Set<Modifier>();
    for (const vk of this.held) {
      const mod = MODIFIER_OF[vk];
      if (mod) now.add(mod);
    }
    return now.size === mods.length && mods.every((mod) => now.has(mod));
  }

  private takeover(by: 'mouse' | 'wheel' | 'keyboard'): Signal[] {
    if (!this.armed) return [];
    this.armed = false;
    this.travel = [];
    return [{ type: 'takeover', by }];
  }
}
