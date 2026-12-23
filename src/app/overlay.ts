/** The window that lies over a whole display and shows where OpenDive presses. Every click goes through it. */

import { screen, type Rectangle } from 'electron';
import { openPage, type Page } from './page.ts';
import type { ToOverlay } from './views.ts';

export class Overlay {
  private readonly page: Page<ToOverlay, never>;
  private area: Rectangle = screen.getPrimaryDisplay().bounds;
  /** Whether pictures of the screen are to be without it, as with the bar. */
  unseen = true;

  constructor() {
    this.page = openPage(new URL('../ui/overlay/index.html', import.meta.url), {
      show: false, frame: false, transparent: true, hasShadow: false, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, focusable: false, title: 'OpenDive', ...this.area,
      webPreferences: { partition: 'overlay', backgroundThrottling: false },
    });
    this.page.window.setAlwaysOnTop(true, 'screen-saver');
    this.page.window.setIgnoreMouseEvents(true);
  }

  get ready(): Promise<void> {
    return this.page.ready;
  }

  cover(area: Rectangle): void {
    this.area = area;
    this.page.window.setBounds(area);
  }

  send(message: ToOverlay): void {
    this.page.send(message);
    if (message.do === 'clear') {
      this.page.window.hide();
    } else if (!this.page.window.isVisible()) {
      this.page.window.showInactive();
      // Has to be said again each time the window appears.
      this.page.window.setContentProtection(this.unseen);
    }
  }
}
