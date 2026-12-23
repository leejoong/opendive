/**
 * Keeps hidden apps out of every picture: finds out where they can be seen, so
 * that these places are painted over before the picture goes anywhere.
 *
 * A picture is a little older than the question for it, and Windows lets a
 * closed window fade away. So it does not only count where hidden apps are,
 * but also where they were a moment ago.
 */

import { visibleParts, type PixelBox } from '../../core/masks.ts';
import type { Box } from '../../core/types.ts';
import { toBox, type PixelRect } from './places.ts';

/** How long the picture may still show what is no longer there. */
const LINGERS_MS = 400;
/** How often somebody looks where hidden apps are, while pictures can be taken. */
const PATROL_MS = 150;
/** A window on the move is seen at places nobody knows of. So hidden apps have to stand still this long. */
const STAND_STILL_MS = 80;
const TRIES = 6;

/** A window on the desktop, and which hidden apps can be seen in it. */
type Window = PixelBox & { opaque: boolean; shows: readonly string[] };

export interface CurtainOptions {
  /** All windows, front to back. */
  windows(): Promise<Window[]>;
  /** The display that is looked at. */
  area(): PixelRect;
}

/** Where hidden apps can be seen, and which. The key is the same when nothing has moved. */
interface Seen {
  boxes: Box[];
  apps: string[];
  key: string;
}

export class Curtain {
  /** Without a hidden app there is nothing to do. */
  needed = false;
  private readonly options: CurtainOptions;
  private patrol: ReturnType<typeof setInterval> | undefined;
  private lately: Array<{ at: number; boxes: Box[] }> = [];

  constructor(options: CurtainOptions) {
    this.options = options;
  }

  /** Has to be up for a moment before the first picture. Opening the eyes takes longer than that. */
  up(): void {
    this.patrol ??= setInterval(() => void this.look().catch(() => {}), PATROL_MS);
  }

  down(): void {
    clearInterval(this.patrol);
    this.patrol = undefined;
    this.lately = [];
  }

  private async look(): Promise<Seen> {
    if (!this.needed) return { boxes: [], apps: [], key: '' };
    const windows = await this.options.windows();
    const area = this.options.area();
    const display = { left: area.left, top: area.top, right: area.left + area.width, bottom: area.top + area.height };
    // What can be seen through does not hide what lies behind it.
    const solid = windows.filter(({ opaque, shows }) => opaque || shows.length > 0);
    const seen = (isMeant: (window: Window) => boolean): PixelBox[] =>
      visibleParts(solid.map((window) => ({ ...window, hidden: isMeant(window) })), display);
    const parts = seen(({ shows }) => shows.length > 0);
    const boxes = parts.map((part) => toBox(part, area));
    const now = performance.now();
    this.lately = [...this.lately.filter(({ at }) => now - at < LINGERS_MS), ...(boxes.length > 0 ? [{ at: now, boxes }] : [])];
    const apps = [...new Set(solid.flatMap(({ shows }) => shows))];
    return {
      boxes,
      apps: apps.filter((app) => seen(({ shows }) => shows.includes(app)).length > 0),
      key: JSON.stringify([area, parts]),
    };
  }

  /** Takes a picture with everything covered that has to be. */
  async take<T>(picture: (cover: Box[]) => Promise<T>): Promise<{ taken: T; covered: string[] }> {
    let before = await this.look();
    for (let tries = 0; tries < TRIES; tries++) {
      if (before.boxes.length > 0) await new Promise((resolve) => setTimeout(resolve, STAND_STILL_MS));
      const taken = await picture(this.lately.flatMap(({ boxes }) => boxes));
      const after = await this.look();
      if (after.key === before.key) return { taken, covered: after.apps };
      before = after;
    }
    // Something hidden will not stand still. Then nothing at all is shown.
    return { taken: await picture([{ x: 0, y: 0, w: 1, h: 1 }]), covered: before.apps };
  }
}
