/** The settings window. The page shows and asks; keys, checks and files stay on this side. */

import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { nativeTheme, shell } from 'electron';
import {
  listModels, SERVICES, tryOut,
  type BrainSetup, type ModelInfo, type ServiceGroup, type ServiceInfo, type TryOut,
} from '../brains/index.ts';
import { isNamed, originOf } from '../core/addresses.ts';
import { texts } from '../core/i18n.ts';
import { ServiceError, type Language, type ServiceErrorCode } from '../core/types.ts';
import { EARS } from '../ears/index.ts';
import { keyFor, keyName, keyUnasked, variableOf, type Keyed } from './keys.ts';
import { openPage, type Page } from './page.ts';
import type { ChosenBrain, Settings, Store } from './store.ts';

/** One line of a list to choose from. */
export interface ServiceView {
  id: string;
  name: string;
  group: ServiceGroup;
  /** The addresses a key is kept for here. */
  keptFor: string[];
  /** What there is at any other address. A key can be in an environment variable, whose name is given. */
  key: 'not needed' | 'missing' | { variable: string };
  /** Where a key can be put on a computer that cannot lock it away. */
  variable: string | null;
  keyPage: boolean;
  baseUrl: string;
  /** Everybody reaches it at another address. */
  ownAddress: boolean;
  /** It hands each question on to another company. */
  handsOn: boolean;
  models: string[];
}

export interface SettingsView {
  settings: Settings;
  services: ServiceView[];
  ears: ServiceView[];
  /** Program names of what is open, to choose from. */
  openApps: string[];
  /** Null on a desk without a shortcut of its own. */
  talkFree: boolean | null;
  /** False where the system has no way to lock them away. */
  canKeepKeys: boolean;
}

/** A model as it stands in the fields. It is not in use before it was checked. */
export interface Draft {
  service: string;
  model: string;
  baseUrl: string;
}

/** The words are in the person's language, unless they came from the service. */
export type Problem = { code: ServiceErrorCode; words: string };

export type ToSettings =
  | { do: 'show'; view: SettingsView }
  | { do: 'models'; service: string; baseUrl: string; models: ModelInfo[]; problem: Problem | null }
  | { do: 'checked'; about: Draft; result: TryOut | null; problem: Problem | null }
  /** What stands in the field that has the focus is to count, although nobody has left the field. */
  | { do: 'let-go'; andClose: boolean };

export type FromSettings =
  | { do: 'change'; settings: Partial<Omit<Settings, 'brain'>> }
  /** An empty key forgets the one that is kept. */
  | { do: 'key'; service: string; baseUrl: string; key: string }
  | { do: 'key-page'; service: string }
  | { do: 'models'; service: string; baseUrl: string }
  /** Tries the model out and uses it from then on, when it can do the work. */
  | { do: 'check'; about: Draft }
  | { do: 'use-anyway'; about: Draft }
  /** The fields say something else now, so nobody waits for the result any more. */
  | { do: 'leave-check' }
  | { do: 'practice' }
  /** The page has said everything, and its window can close. */
  | { do: 'close' };

export interface SettingsHost {
  readonly language: Language;
  openApps(): Promise<string[]>;
  /** Something was changed. Resolves with false when the talk shortcut is taken. */
  apply(settings: Settings): Promise<boolean | null>;
  /** The first model of all was chosen. Whoever did that may not know yet how one asks for something. */
  begin(): void;
  practise(): void;
  /** What was changed counts, but only until OpenDive ends, because it could not be written to the disk. */
  unsaved(error: unknown): void;
  /** Something went wrong that the page has no place for. */
  trouble(error: unknown): void;
}

/** So long a page has to say what stood in its field when the window was closed. On a busy computer that takes a while. */
const LAST_WORDS_MS = 2500;

export class SettingsWindow {
  private readonly store: Store;
  private readonly host: SettingsHost;
  private page: Page<ToSettings, FromSettings> | null = null;
  /** Until the page has said its last words. The person sees no window any more by then. */
  private closing: Promise<unknown> | null = null;
  private talkFree: boolean | null = null;
  /** What the services have said about their models. */
  private readonly lists = new Map<string, ModelInfo[]>();
  /** The last model that was tried out and could not do everything. */
  private doubtful: { about: Draft; brain: ChosenBrain } | null = null;
  private checking: AbortController | null = null;
  private isUnseen = false;

  constructor(store: Store, host: SettingsHost) {
    this.store = store;
    this.host = host;
  }

  async open(): Promise<void> {
    await this.closing;
    if (this.page) {
      this.page.window.show();
      this.page.window.focus();
      return;
    }
    const page = openPage<ToSettings, FromSettings>(new URL('../ui/settings/index.html', import.meta.url), {
      language: this.host.language, show: false, width: 680, height: 760, minWidth: 420, minHeight: 420, title: 'OpenDive',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff', maximizable: false, fullscreenable: false,
      webPreferences: { partition: 'settings' },
    });
    this.page = page;
    page.window.on('close', (event) => {
      if (this.closing) return;
      this.closing = once(page.window, 'closed');
      event.preventDefault();
      page.window.hide();
      page.send({ do: 'let-go', andClose: true });
      setTimeout(() => { if (!page.window.isDestroyed()) page.window.destroy(); }, LAST_WORDS_MS);
    });
    page.window.on('closed', () => { this.page = this.closing = null; this.checking?.abort(); });
    page.listen((message) => { this.hear(message).catch((error: unknown) => this.host.trouble(error)); });
    page.onForgot(() => void this.show());
    await page.ready;
    await this.show();
    if (this.page !== page) return;
    page.window.show();
    page.window.setContentProtection(this.isUnseen);
  }

  /** Whether pictures of the screen are to be without it, as with the bar. */
  set unseen(unseen: boolean) {
    this.isUnseen = unseen;
    this.page?.window.setContentProtection(unseen);
  }

  /** Resolves when it is closed. */
  async close(): Promise<void> {
    if (!this.closing) this.page?.window.close();
    await this.closing;
  }

  letGo(): void {
    this.page?.send({ do: 'let-go', andClose: false });
  }

  private async show(): Promise<void> {
    // A desk whose hands have just ended cannot tell what is open.
    const openApps = await this.host.openApps().catch(() => []);
    const { kept, settings, canKeepKeys } = this.store;
    this.page?.send({ do: 'show', view: {
      settings, openApps, canKeepKeys,
      services: SERVICES.map((service) => describe(service, kept)),
      ears: EARS.map((service) => describe(service, kept)),
      talkFree: this.talkFree,
    } });
  }

  private async hear(message: FromSettings): Promise<void> {
    switch (message.do) {
      case 'change':
        this.save(() => this.store.change(message.settings));
        this.talkFree = await this.host.apply(this.store.settings);
        return this.show();
      case 'key': {
        const service = [...SERVICES, ...EARS].find(({ id }) => id === message.service);
        if (service && (this.store.canKeepKeys || message.key === '')) this.save(() => this.store.setKey(keyName(service, message.baseUrl), message.key.trim()));
        return this.show();
      }
      case 'key-page': {
        const page = [...SERVICES, ...EARS].find(({ id }) => id === message.service)?.keyPage;
        if (page) await shell.openExternal(page);
        return;
      }
      case 'models': {
        const { service, baseUrl } = message;
        const setup = this.setup({ service, model: '', baseUrl }, keyUnasked);
        try {
          this.page?.send({ do: 'models', service, baseUrl, models: await this.list(setup), problem: null });
        } catch (error) {
          const problem = this.problemOf(error);
          // It got no key, although there is one. Whether it takes that one shows when the person presses the button.
          if (problem.code === 'key' && setup.key === '') return;
          this.page?.send({ do: 'models', service, baseUrl, models: [], problem });
        }
        return;
      }
      case 'check': return this.check(message.about);
      case 'use-anyway':
        if (this.doubtful && isDeepStrictEqual(this.doubtful.about, message.about)) this.use(this.doubtful.brain);
        return this.show();
      case 'leave-check': this.checking?.abort(); return;
      case 'practice': return this.host.practise();
      case 'close': this.page?.window.close(); return;
    }
  }

  /** The store knows what is new before it writes it to the disk. */
  private save(change: () => void): void {
    try {
      change();
    } catch (error) {
      this.host.unsaved(error);
    }
  }

  private setup({ service: id, model, baseUrl }: Draft, key: typeof keyUnasked): BrainSetup {
    const service = SERVICES.find((one) => one.id === id)!;
    return { service: id, model, key: key(this.store, service, baseUrl), ...(baseUrl && baseUrl !== service.baseUrl ? { baseUrl } : {}) };
  }

  private async list(setup: BrainSetup): Promise<ModelInfo[]> {
    const place = `${setup.service} ${setup.baseUrl ?? ''}`;
    this.lists.delete(place);
    const models = await listModels(setup, AbortSignal.timeout(15_000));
    this.lists.set(place, models);
    return models;
  }

  private async check(about: Draft): Promise<void> {
    this.checking?.abort();
    const checking = new AbortController();
    this.checking = checking;
    this.doubtful = null;
    const { key, ...setup } = this.setup(about, keyFor);
    try {
      const models = this.lists.get(`${setup.service} ${setup.baseUrl ?? ''}`) ?? await this.list({ ...setup, key }).catch(() => []);
      const told = models.find(({ id }) => isNamed(id, setup.model));
      const result = await tryOut({ ...setup, key, ...(typeof told?.sees === 'boolean' && { sees: told.sees }) }, checking.signal);
      if (checking.signal.aborted) return;
      const { sees, measure, hasty, quirks } = result;
      const chosen: ChosenBrain = { ...setup, sees, measure, hasty, quirks, ...(told?.price && { price: told.price }), ...(told?.away && { away: true }) };
      if (result.follows && result.hits === result.tries) this.use(chosen);
      else this.doubtful = { about, brain: chosen };
      await this.show();
      this.page?.send({ do: 'checked', about, result, problem: null });
    } catch (error) {
      if (!checking.signal.aborted) this.page?.send({ do: 'checked', about, result: null, problem: this.problemOf(error) });
    }
  }

  private problemOf(error: unknown): Problem {
    return { code: error instanceof ServiceError ? error.code : 'network', words: texts(this.host.language).details(error) };
  }

  private use(brain: ChosenBrain): void {
    const isFirst = this.store.settings.brain === null;
    this.doubtful = null;
    this.save(() => this.store.change({ brain }));
    if (isFirst) this.host.begin();
  }
}

function describe(service: Keyed & Pick<ServiceInfo, 'name' | 'group' | 'keyPage' | 'handsOn'> & { models: ReadonlyArray<{ id: string }> }, kept: readonly string[]): ServiceView {
  const { id, name, group, baseUrl, ownAddress = false, handsOn = false } = service;
  const found = variableOf(service);
  return {
    id, name, group, baseUrl, ownAddress, handsOn, models: service.models.map((model) => model.id),
    keptFor: ownAddress ? kept.filter((one) => one.startsWith(`${id} `)).map((one) => one.slice(id.length + 1)) : kept.includes(id) ? [originOf(baseUrl)] : [],
    key: found ? { variable: found } : service.keyPage ? 'missing' : 'not needed',
    variable: service.variables[0] ?? null, keyPage: service.keyPage !== null,
  };
}

