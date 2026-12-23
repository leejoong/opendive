/** Draws where OpenDive presses, and where it points. Lies over the whole display and lets every click through. */

import type { Bridge } from '../../app/page.ts';
import type { ToOverlay } from '../../app/views.ts';

const bridge = (window as unknown as { bridge: Bridge<ToOverlay, never> }).bridge;
const ring = document.querySelector<HTMLElement>('#ring')!;
const point = document.querySelector<HTMLElement>('#point')!;
const dot = point.querySelector('i')!;
const label = point.querySelector('p')!;

function put(element: HTMLElement, x: number, y: number): void {
  element.style.left = `${x * innerWidth}px`;
  element.style.top = `${y * innerHeight}px`;
}

bridge.listen((message) => {
  switch (message.do) {
    case 'aim':
      point.hidden = true;
      ring.className = '';
      put(ring, message.x, message.y);
      ring.hidden = false;
      // Reading a size makes the browser notice the class was gone, so the ring closes in anew each time.
      void ring.offsetWidth;
      ring.className = 'aim';
      return;
    case 'proof':
      ring.className = message.level;
      return;
    case 'point': {
      put(dot, message.x, message.y);
      label.textContent = message.text;
      label.hidden = message.text === '';
      point.hidden = false;
      // The words stand below the spot, or above it when there is no room, and never leave the display.
      const { width, height } = label.getBoundingClientRect();
      const [x, y] = [message.x * innerWidth, message.y * innerHeight];
      label.style.left = `${Math.min(innerWidth - width - 12, Math.max(12, x - width / 2))}px`;
      label.style.top = `${y + 34 + height > innerHeight ? y - 34 - height : y + 34}px`;
      return;
    }
    case 'clear':
      ring.hidden = true;
      point.hidden = true;
      return;
  }
});
