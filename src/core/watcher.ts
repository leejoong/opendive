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

/**
 * Caps Lock, Han/Eng, Hanja and their Japanese relatives. On many keyboards
 * they report a press and never a release, so nobody can tell whether they are
 * still held.
 */
const LATCHING = new Set([0x14, 0x15, 0x17, 0x19, 0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6]);

export interface WatcherOptions {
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
  /** Hands that were still for this long are done with what they were doing. */
  restMs?: number;
}

export class Watcher {
  private readonly nudge: number;
  private readonly nudgeWindowMs: number;
  private readonly doubleEscMs: number;
  private readonly restMs: number;
  private talk: Chord | null = null;

  private wanted = false;
  private armed = false;
  private travel: Array<{ at: number; distance: number }> = [];
  private travelled = 0;
  /** Last click, turn of the wheel or key of the person. */
  private lastPress = -Infinity;
  private readonly held = new Set<number>();
  private lastEsc = -Infinity;
  private talking = false;

  constructor(options: WatcherOptions = {}) {
    this.nudge = options.nudge ?? 40;
    this.nudgeWindowMs = options.nudgeWindowMs ?? 300;
    this.doubleEscMs = options.doubleEscMs ?? 1000;
    this.restMs = options.restMs ?? 250;
  }

  setTalk(chord: Chord | null): void {
    this.talk = chord;
    this.talking = false;
  }

  /**
   * Asks for a stretch of work to begin or end. It begins once the person's
   * hands are at rest: they just pressed Enter or clicked "go on" and may still
   * be moving, which is not an attempt to stop us. Waiting also keeps a key
   * they still hold, such as Ctrl, from turning our letters into shortcuts.
   */
  arm(on: boolean, at: number): boolean {
    this.wanted = on;
    this.armed = false;
    return this.settle(at);
  }

  /** Called with every heartbeat. True while the watcher is on duty. */
  settle(at: number): boolean {
    if (this.armed || !this.wanted) return this.armed;
    this.forgetTravel(at - this.restMs);
    if (this.held.size > 0 || at - this.lastPress < this.restMs || this.travelled >= this.nudge / 4) return false;
    this.armed = true;
    this.forgetTravel(at);
    return true;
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

  /**
   * The talk shortcut, when Windows reports it as a whole. Nothing comes of it
   * unless the person is seen holding its modifiers: they may still be on
   * their way, or the keys were pressed by us.
   */
  talkPressed(at: number): Signal[] {
    if (!this.talk || !this.modsHeld(this.talk.mods)) return [];
    return this.feed({ kind: 'key', vk: this.talk.vk, down: true, ours: false, at });
  }

  feed(event: RawEvent): Signal[] {
    if (event.ours) return [];
    if (event.kind !== 'move') this.lastPress = event.at;
    switch (event.kind) {
      case 'move': return this.onMove(event);
      case 'button': return event.down ? this.takeover('mouse') : [];
      case 'wheel': return this.takeover('wheel');
      case 'key': return this.onKey(event);
    }
  }

  private onMove(event: Extract<RawEvent, { kind: 'move' }>): Signal[] {
    const distance = Math.abs(event.dx) + Math.abs(event.dy);
    if (distance === 0) return [];
    this.travel.push({ at: event.at, distance });
    this.travelled += distance;
    this.forgetTravel(event.at - this.nudgeWindowMs);
    return this.travelled >= this.nudge ? this.takeover('mouse') : [];
  }

  private forgetTravel(before: number): void {
    while (this.travel.length > 0 && this.travel[0]!.at < before) this.travelled -= this.travel.shift()!.distance;
  }

  private onKey(event: Extract<RawEvent, { kind: 'key' }>): Signal[] {
    const { vk, down, at } = event;
    const signals: Signal[] = [];
    const repeat = down && this.held.has(vk);

    if (down && !LATCHING.has(vk)) this.held.add(vk);
    else this.held.delete(vk);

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
      // Whoever speaks up wants to be heard before anything else happens.
      this.armed = false;
      this.wanted = false;
      signals.push({ type: 'talk', down: true });
      return signals;
    }
    const released = this.releaseTalk(vk, down);
    if (released.length > 0) return [...signals, ...released];
    if (this.talking) return signals;

    // Ctrl, Alt and Shift do nothing by themselves and may be the start of the
    // talk shortcut, so they wait for the key that follows. The Windows key
    // opens the Start menu when it is let go. No other release counts: the
    // press already did.
    const mod = MODIFIER_OF[vk];
    const waits = mod !== undefined && (mod !== 'win' || this.talk?.mods.includes('win') === true);
    if (down ? !repeat && !waits : mod === 'win') signals.push(...this.takeover('keyboard'));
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
    this.wanted = false;
    return [{ type: 'takeover', by }];
  }
}
