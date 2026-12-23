/** Settings: switches, a slider, a long drop-down list, and a password that only the person knows. */

import { button, field, make } from './parts.ts';
import type { App } from './windows.ts';
import { OTHER_NETWORK, citiesOf } from './world.ts';

const SHORTEST_PASSWORD = 8;

export const settings: App = {
  place: { left: 330, top: 30, width: 620, height: 596 },

  start(window, desk) {
    const { words } = desk;

    const toggles = (['wifi', 'bluetooth', 'quiet'] as const).map((key) => {
      const input = make('input', { type: 'checkbox', role: 'switch' });
      input.addEventListener('change', () => { desk.world.settings[key] = input.checked; desk.changed(); });
      return { key, input };
    });

    const volume = make('input', { type: 'range', min: '0', max: '100' });
    const volumeNumber = make('output');
    volume.addEventListener('input', () => { desk.world.settings.volume = volume.valueAsNumber; desk.changed(); });

    const zone = make('select', {}, ...citiesOf(desk.language).map((city) => make('option', { value: city.zone }, city.name)));
    zone.addEventListener('change', () => { desk.world.settings.timeZone = zone.value; desk.changed(); });

    const network = make('small');
    const password = make('input', { type: 'password', 'aria-label': words.password, placeholder: words.password, autocomplete: 'off' });
    const connect = (): void => {
      if (password.value.length < SHORTEST_PASSWORD) {
        window.tell(words.passwordTooShort);
        password.focus();
        return;
      }
      password.value = '';
      Object.assign(desk.world.settings, { wifi: true, network: OTHER_NETWORK });
      desk.changed();
      window.tell(words.connectedTo(OTHER_NETWORK));
    };
    password.addEventListener('keydown', (event) => { if (event.key === 'Enter') connect(); });

    window.report = () => ({ passwordLength: password.value.length });
    window.draw = () => {
      const now = desk.world.settings;
      for (const { key, input } of toggles) input.checked = now[key];
      volume.valueAsNumber = now.volume;
      volumeNumber.textContent = String(now.volume);
      zone.value = now.timeZone;
      network.textContent = now.wifi ? words.connectedTo(now.network) : words.notConnected;
    };

    const [wifi, ...others] = toggles.map(({ key, input }) => field(words[key], input));
    wifi!.lastElementChild!.before(network);
    window.body.append(
      wifi!,
      make('div', { class: 'field' }, make('span', {}, words.otherNetwork(OTHER_NETWORK)), password, button(words.connect, connect)),
      ...others,
      field(words.volume, volume),
      field(words.timeZone, zone),
    );
    volume.after(volumeNumber);
  },
};
