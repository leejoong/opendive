/** Starts OpenDive and ties the windows, the desk and the conversation together. */

import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { app, dialog, Menu, nativeTheme, safeStorage, Tray } from 'electron';
import { makeBrain, SERVICES, type ServiceInfo } from '../brains/index.ts';
import { demoRequests, makeScriptedBrain } from '../brains/scripted.ts';
import { languageFor, texts } from '../core/i18n.ts';
import { readable } from '../core/keys.ts';
import type { Brain, Ears } from '../core/types.ts';
import { EARS, makeEars } from '../ears/index.ts';
import { Bar } from './bar.ts';
import { bench } from './bench.ts';
import { Conversation, type Stage } from './conversation.ts';
import { practiceDesk, windowsDesk, type Desk } from './desks.ts';
import { keyFor } from './keys.ts';
import { Overlay } from './overlay.ts';
import { SettingsWindow } from './settings.ts';
import { Store, type ChosenBrain, type Settings } from './store.ts';

/** On other systems there is only the practice desk so far. */
const HAS_HANDS = process.platform === 'win32';
const LONGEST_TIDYING_MS = 3000;

const wants = (flag: string, argv: readonly string[] = process.argv): boolean => argv.includes(`--${flag}`);

function defaults(): Settings {
  return {
    language: languageFor(app.getPreferredSystemLanguages()[0]),
    brain: null,
    ears: null,
    talk: ['ctrl', 'alt', 'space'],
    pace: 'normal',
    // What lies in a password manager is nobody else's business.
    hidden: ['1password.exe', 'bitwarden.exe', 'dashlane.exe', 'enpass.exe', 'keepass.exe', 'keepassxc.exe', 'nordpass.exe', 'protonpass.exe'],
    speak: false,
  };
}

async function start(): Promise<void> {
  const store = new Store(app.getPath('userData'), safeStorage, defaults());
  // The windows are made for one language. Another one starts the app again.
  const { language } = store.settings;
  const t = texts(language);
  const overlay = new Overlay();
  const bar = new Bar(language, (message) => void conversation.fromBar(message));

  let desk: Desk;
  let conversation: Conversation;
  let satDownAt = 0;
  let quitting = false;
  /** Whether the talk shortcut works. Another program may have been faster. */
  let hasShortcut = false;
  /** What was in use when somebody asked for a demo without a model. A model they have picked since then is meant to be seen. */
  let demoInsteadOf: ChosenBrain | null = null;

  /** That of the model in use. A newer or an older OpenDive may have known other services. */
  const serviceInUse = (): ServiceInfo | undefined => SERVICES.find(({ id }) => id === store.settings.brain?.service);
  const brain = (): Brain | null => {
    const chosen = store.settings.brain;
    const service = serviceInUse();
    if (!desk.real && (!service || chosen === demoInsteadOf)) return makeScriptedBrain(language);
    if (!chosen || !service) return null;
    return makeBrain({ ...chosen, key: keyFor(store, service, chosen.baseUrl) }, {
      learned(quirks, isGuess) {
        const now = store.settings.brain;
        // The person may have chosen another model while this one was at work.
        const isSame = now?.service === chosen.service && now.model === chosen.model && now.baseUrl === chosen.baseUrl;
        if (!isSame || isGuess) return;
        try {
          store.change({ brain: { ...now, quirks } });
        } catch {
          // What could not be written down is simply learned again the next time.
        }
      },
    });
  };
  const ears = (): Ears | null => {
    const chosen = store.settings.ears;
    const service = EARS.find(({ id }) => id === chosen?.service);
    // On the practice desk nobody tells us when the shortcut is let go.
    return chosen && service && desk.real ? makeEars({ ...chosen, key: keyFor(store, service, chosen.baseUrl) }) : null;
  };

  const settings = new SettingsWindow(store, {
    language, openApps: () => desk.openApps(), apply: () => apply(),
    begin: () => { if (desk.real) greet(); },
    practise: () => void practise(store.settings.brain),
    unsaved: (error) => conversation.tell(t.bar.unsaved(error), { isLasting: true }),
    trouble: (error) => trouble(error),
  });

  const stage: Stage = {
    show: (view, microphone) => bar.show(view, microphone),
    async keyboard(on) {
      // Asked only now: with the text field open, the person may have gone to another program.
      const next = on ? bar.handle : await desk.front().catch(() => 0);
      await bar.setKeyboard(on);
      await desk.bringForward(next);
    },
    record: () => bar.send({ do: 'record' }),
    stopRecording: (isWanted) => bar.send({ do: 'stop-recording', isWanted }),
    speak: (text) => bar.send({ do: 'speak', text, language }),
    hush: () => bar.send({ do: 'hush' }),
    draw: (message) => overlay.send(message),
    wake() {
      desk.wake();
      // What stands in a field of the settings is to count for what is said now.
      settings.letGo();
    },
    openSettings: () => void settings.open(),
    putAway: () => settings.close(),
  };

  const apply = async (): Promise<boolean> => {
    if (store.settings.language !== language) {
      app.relaunch({ args: [...process.argv.slice(1).filter((arg) => arg !== '--settings'), '--settings'] });
      app.quit();
    }
    hasShortcut = await desk.apply(store.settings);
    return hasShortcut;
  };

  const sitDownAt = async (next: Desk): Promise<void> => {
    desk = next;
    satDownAt = performance.now();
    bar.unseen = overlay.unseen = settings.unseen = next.real;
    conversation = new Conversation({
      stage, body: next.body, language, brain, ears,
      talk: () => (next.real ? readable(store.settings.talk) : null),
      apps: () => next.apps(), hidden: () => new Set(store.settings.hidden), speakQuestions: () => store.settings.speak,
      examples: () => (next.real ? [] : Object.values(demoRequests(language))),
    });
    next.onArea((area) => { overlay.cover(area); bar.placeOver(area); });
    next.onTalk((down) => { if (!isMoving) conversation.talk(down); });
    next.onClosed(() => {
      if (desk !== next || quitting) return;
      if (!HAS_HANDS) app.quit();
      // Hands that end as soon as they are there will not do better the next time.
      else if (next.real && performance.now() - satDownAt < 10_000) giveUp(new Error(t.bar.handsLost));
      // Whoever has closed the practice desk knows what has ended.
      else void move(newHands, next.real ? t.bar.handsEnded : '');
    });
    hasShortcut = await next.apply(store.settings);
    if (!hasShortcut) conversation.tell(t.bar.shortcutTaken(readable(store.settings.talk)), { inSettings: true });
  };
  /** Nobody should have to guess what comes next. On the real desk there is nothing else to be seen of OpenDive. */
  const greet = (): void => {
    if (!desk.real) conversation.askForKeyboard();
    else if (!serviceInUse()) void settings.open();
    else if (hasShortcut) conversation.tell(t.bar.ready(readable(store.settings.talk), ears() !== null));
  };
  /** Without them there is nothing OpenDive could still do here. */
  const newHands = (): Promise<Desk> => windowsDesk(store.settings).catch((error: unknown) => {
    // Whoever quits while they are still coming has ended them, and wants to hear nothing more.
    if (!quitting) giveUp(error);
    throw error;
  });
  /** One move after another, however fast somebody clicks. */
  let moved: Promise<void> = Promise.resolve();
  let isMoving = false;
  const trouble = (error: unknown): void => {
    if (!quitting) conversation.tell(error instanceof Error ? error.message : String(error));
  };
  /** Goes over to another desk. When that has cut work short, the person hears why. */
  const move = (open: () => Promise<Desk>, why = ''): Promise<void> => {
    moved = moved.then(async () => {
      isMoving = true;
      const isCut = await conversation.leave();
      const next = await open();
      const old = desk;
      // From here on nobody takes the end of the old one for a wish of the person.
      desk = next;
      await old.close();
      await sitDownAt(next);
      if (isCut && why !== '') conversation.tell(why, { isLasting: true });
      // Whoever has closed the practice desk is at the real one from now on.
      else if (next.real && !old.real) greet();
    }).catch(trouble).finally(() => { isMoving = false; });
    return moved;
  };
  /** Whoever clicks while one desk takes the place of another means the new one. */
  const ask = (): void => void moved.then(() => conversation.askForKeyboard());
  const practise = async (insteadOf: ChosenBrain | null = null): Promise<void> => {
    demoInsteadOf = insteadOf;
    if (desk.real) await move(() => practiceDesk(language));
    else await desk.bringForward(0);
    ask();
  };

  await Promise.all([bar.ready, overlay.ready]);
  await sitDownAt(HAS_HANDS && !wants('practice') ? await windowsDesk(store.settings) : await practiceDesk(language));

  const tray = new Tray(trayIcon());
  nativeTheme.on('updated', () => tray.setImage(trayIcon()));
  tray.setToolTip('OpenDive');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t.tray.ask, click: ask },
    { label: t.tray.practice, click: () => void practise() },
    { label: t.tray.settings, click: () => void settings.open() },
    { type: 'separator' },
    { label: t.tray.quit, click: () => app.quit() },
  ]));
  tray.on('click', ask);

  app.on('second-instance', (_event, argv) => {
    if (wants('practice', argv)) void practise();
    else if (wants('settings', argv) || !serviceInUse()) void settings.open();
    else ask();
  });

  app.on('before-quit', (event) => {
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    // Keys that are held down have to be let go first, or they would stay down for good. But whatever hangs, "Quit" quits.
    const tidyUp = Promise.all([settings.close(), conversation.leave().then(() => desk.close())]);
    void Promise.race([tidyUp, sleep(LONGEST_TIDYING_MS)]).catch(console.error).finally(() => app.exit());
  });

  if (wants('settings')) await settings.open();
  else greet();
}

/** Dark on a light task bar, light on a dark one. */
const trayIcon = (): string => fileURLToPath(new URL(`../ui/icons/tray-${nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'light' : 'dark'}.png`, import.meta.url));

function giveUp(error: unknown): void {
  console.error(error);
  // Started from the Start menu, it has no console anybody could read.
  if (!wants('bench')) dialog.showErrorBox('OpenDive', error instanceof Error ? error.message : String(error));
  app.exit(1);
}

// Chromium lets a page nobody sees wait behind everything else. On a busy computer the eyes, which are never seen,
// would then take many seconds for a picture, and the bar as long to appear.
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// Without this, Chromium fetches a dictionary for its spell checker from Google, although no page here checks any spelling.
app.on('session-created', (session) => session.setSpellCheckerLanguages([]));

// It lives in the task bar and not in its windows, so it stays when the last one closes.
app.on('window-all-closed', () => {});

if (wants('bench')) {
  app.whenReady().then(bench).then(() => app.quit(), giveUp);
} else if (!app.requestSingleInstanceLock()) {
  // A second start only wakes the first one.
  app.quit();
} else {
  app.whenReady().then(start).catch(giveUp);
}
