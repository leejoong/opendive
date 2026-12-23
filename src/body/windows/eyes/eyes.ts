/** The app's side of the eyes: opens the hidden page and asks it for pictures. */

import { desktopCapturer, screen, session, type DesktopCapturerSource, type Display } from 'electron';
import { openPage, type Page } from '../../../app/page.ts';
import { BodyError, type Box, type Fingerprint, type Picture } from '../../../core/types.ts';

export type EyesCall = { id: number } & (
  | { do: 'open' }
  | { do: 'close' }
  | { do: 'glance' }
  /** Paints the given boxes over before the picture leaves the page. */
  | { do: 'take'; cover: Box[] }
);

export interface Taken {
  picture: Picture;
  print: Fingerprint;
}

export interface EyesReply {
  id: number;
  value: Taken | Fingerprint | null;
  error?: string;
}

/** Longer than the page waits for its first picture. Whoever has not answered by then hangs. */
const LATE_MS = 15_000;
/** A computer that is put on its dock tells of its displays one after the other. */
const SETTLED_MS = 10_000;

type Ask = EyesCall extends infer C ? (C extends { id: number } ? Omit<C, 'id'> : never) : never;

export class Eyes {
  private readonly page: Page<EyesCall, EyesReply>;
  private readonly calls = new Map<number, (reply: EyesReply) => void>();
  private next = 1;
  /** Everybody who waits for the page, to be told when it ends. */
  private readonly waiting = new Set<(error: Error) => void>();
  /** The display the capture shows, or should show once it has started. */
  private display: Display | null = null;
  private opening: Promise<void> | null = null;
  /** Listing the displays takes Chromium longer than anything else here, so the list is kept until it changes. */
  private sources: Promise<DesktopCapturerSource[]> | null = null;
  /** How often the displays have changed. */
  private changes = 0;

  constructor() {
    // A session of its own: no other page of ours can ask for the screen.
    const own = session.fromPartition('eyes');
    own.setPermissionRequestHandler((_page, permission, decide) => decide(permission === 'display-capture'));
    own.setDisplayMediaRequestHandler(async (_request, decide) => {
      const wanted = await this.source();
      decide(wanted ? { video: wanted } : {});
    });
    this.page = openPage(new URL('./page.html', import.meta.url), {
      show: false, width: 100, height: 100, skipTaskbar: true,
      webPreferences: { session: own, backgroundThrottling: false },
    });
    this.page.listen((reply) => this.calls.get(reply.id)?.(reply));
    this.page.window.webContents.on('render-process-gone', () => this.fail('the eyes ended'));
    this.page.window.on('closed', () => {
      screen.off('display-added', this.forget).off('display-removed', this.forget).off('display-metrics-changed', this.forget);
      this.fail('the eyes were closed');
    });
    screen.on('display-added', this.forget).on('display-removed', this.forget).on('display-metrics-changed', this.forget);
    void this.list();
  }

  private list(): Promise<DesktopCapturerSource[]> {
    this.sources ??= desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .catch(() => { this.sources = null; return []; });
    return this.sources;
  }

  /** The screen that belongs to the display. Windows does not always say which one that is, and with several of them a guess could show the wrong one. */
  private async source(): Promise<DesktopCapturerSource | undefined> {
    const sources = await this.list();
    return sources.find((source) => source.display_id === String(this.display?.id)) ?? (sources.length === 1 ? sources[0] : undefined);
  }

  /** The displays changed: neither the list nor a running capture can be trusted. */
  private readonly forget = (): void => {
    this.changes++;
    this.sources = null;
    void this.rest();
  };

  private fail(why: string): void {
    for (const reject of this.waiting) reject(new Error(why));
    this.opening = null;
  }

  private ask<T extends EyesReply['value']>(call: Ask): Promise<T> {
    const id = this.next++;
    const answer = new Promise<T>((resolve, reject) => {
      this.calls.set(id, ({ value, error }) => (error === undefined ? resolve(value as T) : reject(new Error(error))));
    });
    this.page.send({ ...call, id } as EyesCall);
    return this.inTime(answer).finally(() => this.calls.delete(id));
  }

  /**
   * A page that hangs is ended, which everybody who waits hears of. It is loaded
   * afresh, and what it hung on is gone. With it go the time limits of all who
   * have waited, or the next one of them would end the new page.
   */
  private inTime<T>(answer: Promise<T>): Promise<T> {
    const { window } = this.page;
    let settled = (): void => {};
    return new Promise<T>((resolve, reject) => {
      const late = setTimeout(() => { if (!window.isDestroyed()) window.webContents.forcefullyCrashRenderer(); }, LATE_MS);
      this.waiting.add(reject);
      settled = () => { clearTimeout(late); this.waiting.delete(reject); };
      answer.then(resolve, reject);
    }).finally(() => settled());
  }

  /** Points the eyes at a display. Does nothing when they are there already. What fails is tried twice. */
  async watch(display: Display): Promise<void> {
    const began = performance.now();
    for (let failures = 0; ;) {
      const { changes } = this;
      try {
        return await this.open(display);
      } catch (error) {
        // A change of the displays calls it off in the middle, and is no failure of its own.
        if (changes === this.changes || performance.now() - began > SETTLED_MS) failures++;
        if (failures > 1 || this.page.window.isDestroyed()) throw error;
      }
    }
  }

  private open(display: Display): Promise<void> {
    if (this.opening && this.display?.id === display.id) return this.opening;
    this.display = display;
    const opening: Promise<void> = this.start(() => this.opening === opening).catch((error: unknown) => {
      if (this.opening === opening) this.opening = null;
      throw error;
    });
    this.opening = opening;
    return opening;
  }

  private async start(isWanted: () => boolean): Promise<void> {
    await this.page.ready;
    // Chromium only lets a page ask for the screen after a click; this stands in for it.
    await this.inTime(this.page.window.webContents.executeJavaScript('0', true));
    if (!isWanted()) throw new Error('the displays have changed');
    if (!await this.source()) throw new BodyError('blocked', 'Windows does not say which screen belongs to which display. With a single display connected it works');
    await this.ask({ do: 'open' });
  }

  /** A capture can end by itself, for instance when the graphics driver starts again. Then it is opened once more. */
  private async see<T extends EyesReply['value']>(display: Display, call: Ask): Promise<T> {
    await this.watch(display);
    try {
      return await this.ask<T>(call);
    } catch {
      this.opening = null;
      await this.watch(display);
      return this.ask<T>(call);
    }
  }

  take(display: Display, cover: Box[]): Promise<Taken> {
    return this.see(display, { do: 'take', cover });
  }

  glance(display: Display): Promise<Fingerprint> {
    return this.see(display, { do: 'glance' });
  }

  /** Stops looking. The next watch() starts again. */
  async rest(): Promise<void> {
    if (!this.opening) return;
    this.opening = null;
    await this.ask({ do: 'close' }).catch(() => {});
  }

  close(): void {
    if (!this.page.window.isDestroyed()) this.page.window.destroy();
  }
}
