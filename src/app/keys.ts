/** Which key goes to which server. */

import type { ServiceInfo } from '../brains/index.ts';
import { originOf } from '../core/addresses.ts';
import type { Store } from './store.ts';

export type Keyed = Pick<ServiceInfo, 'id' | 'baseUrl' | 'ownAddress' | 'variables'>;

/** Another address is another server. It never gets the key that was typed in for the one before. */
export const keyName = ({ id, baseUrl, ownAddress }: Keyed, address: string): string => (ownAddress ? `${id} ${originOf(address || baseUrl)}` : id);

/** The usual environment variable, when there is anything in it. */
export const variableOf = ({ variables }: Keyed): string | undefined => variables.find((name) => process.env[name]);

/** The key the person typed in, or else the one in the usual environment variable. */
export function keyFor(store: Pick<Store, 'key'>, service: Keyed, address = ''): string {
  const variable = variableOf(service);
  return store.key(keyName(service, address)) || (variable ? process.env[variable]! : '');
}

/**
 * The same, for a question that nobody has pressed a button for. A key out of the environment was put there for the
 * service, and not for whatever address is just being typed. So it only goes where it usually goes, or went before.
 */
export function keyUnasked(store: Pick<Store, 'key' | 'settings'>, service: Keyed, address = ''): string {
  const { brain } = store.settings;
  const known = [service.baseUrl, brain?.service === service.id ? brain.baseUrl ?? '' : ''].map(originOf);
  return known.includes(originOf(address || service.baseUrl)) ? keyFor(store, service, address) : store.key(keyName(service, address));
}
