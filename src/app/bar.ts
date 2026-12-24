/** The window of the bar: at the top of the display, and as high as what it shows. */

import { once } from 'node:events';
import { nativeTheme, screen, session, type Rectangle } from 'electron';
import type { Language } from '../core/types.ts';
import { openPage, type Page } from './page.ts';
import { TWICE_MS, type BarView, type FromBar, type ToBar } from './views.ts';

const WIDTH = 520;
const TOP = 12;

export class Bar {
  private readonly page: Page<ToBar, FromBar>;
  /** Where the work happens. The bar hangs over the middle of it. */
  private area: Rectangle = screen.getPrimaryDisplay().bounds;
  private height = 1;
  private showing = false;
  private keyboard = false;
  private shown: Extract<ToBar, { do: 'show' }> | null = null;
  /** Clicks go through it to what lies under it, or soon will. */
  private isThrough = false;
  private opening: ReturnType<typeof setTimeout> | undefined;
  /** Whether pictures of the screen are to be without it. On the practice desk nobody takes any, and a person may want to film it. */
  unseen = true;

  constructor(language: Language, onMessage: (message: FromBar) => void) {
    // A session of its own: no other page of ours can open the microphone.
    const own = session.fromPartition('bar');
    own.setPermissionRequestHandler((_page, permission, decide, details) => {
      decide(permission === 'media' && 'mediaTypes' in details && details.mediaTypes?.every((type) => type === 'audio') === true);
    });
    this.page = openPage(new URL('../ui/bar/index.html', import.meta.url), {
      language, show: false, width: WIDTH, height: 1, frame: false, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, focusable: false, title: 'OpenDive',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff',
      webPreferences: { session: own, backgroundThrottling: false },
    });
    this.page.window.setAlwaysOnTop(true, 'screen-saver');
    this.page.listen((message) => {
      if (message.do !== 'height') onMessage(message);
      else if (message.pixels > 0) this.fit(message.pixels);
    });
    this.page.onForgot(() => { if (this.shown) this.page.send(this.shown); });
    // Alt+F4 does what Escape does. The window is needed again.
    this.page.window.on('close', (event) => { event.preventDefault(); onMessage({ do: 'close' }); });
  }

  get ready(): Promise<void> {
    return this.page.ready;
  }

  /** Windows' number of this window, to bring it to the front. */
  get handle(): number {
    const bytes = this.page.window.getNativeWindowHandle();
    return bytes.length < 8 ? bytes.readUInt32LE(0) : Number(bytes.readBigUInt64LE(0));
  }

  send(message: Exclude<ToBar, { do: 'show' }>): void {
    this.page.send(message);
  }

  show(view: BarView, microphone: boolean): void {
    this.showing = view.show !== 'nothing';
    // The page answers with its height, and only then does the window appear.
    this.shown = { do: 'show', view, microphone };
    this.page.send(this.shown);
    if (!this.showing) this.page.window.hide();
    this.letThrough(view.show === 'working');
  }

  /** While OpenDive works, what lies under the bar can be clicked through it. But the second click of somebody who always clicks twice was meant for the bar. */
  private letThrough(on: boolean): void {
    if (on === this.isThrough) return;
    this.isThrough = on;
    clearTimeout(this.opening);
    const { window } = this.page;
    if (on) this.opening = setTimeout(() => { if (!window.isDestroyed()) window.setIgnoreMouseEvents(true); }, TWICE_MS);
    else window.setIgnoreMouseEvents(false);
  }

  private fit(height: number): void {
    this.height = height;
    this.place();
    if (!this.showing || this.page.window.isVisible()) return;
    this.page.window.showInactive();
    // Has to be said again each time the window appears.
    this.page.window.setContentProtection(this.unseen);
  }

  placeOver(area: Rectangle): void {
    this.area = area;
    this.place();
  }

  private place(): void {
    const { x, width } = this.area;
    const { y } = screen.getDisplayMatching(this.area).workArea;
    this.page.window.setBounds({ x: Math.round(x + (width - WIDTH) / 2), y: y + TOP, width: WIDTH, height: this.height });
  }

  /**
   * With the keyboard, the bar can be typed into. Without it, a click on the
   * bar leaves the program in front where it is. Giving the keyboard up puts
   * some other window in front, so the caller names the right one afterwards.
   */
  async setKeyboard(on: boolean): Promise<void> {
    const { window } = this.page;
    if (on !== this.keyboard) {
      this.keyboard = on;
      // Who gives the keyboard up hands it to the next window below. Below one that is always on top, that is the task bar.
      if (!on) window.setAlwaysOnTop(false);
      window.setFocusable(on);
      window.setSkipTaskbar(true);
      if (!on) window.setAlwaysOnTop(true, 'screen-saver');
    }
    if (!on) return;
    // A window takes no keyboard before it is there, and this one waits for its page to know how high it is.
    if (!window.isVisible()) await once(window, 'show', { signal: AbortSignal.timeout(2000) }).catch(() => {});
    window.focus();
  }
}
