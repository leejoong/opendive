/** Where an address leads. The settings tell the person, so it has to be right. */

/** Most people type "localhost:1234". Near means http, everywhere else is only asked in secret. */
export function withProtocol(typed: string): string {
  const address = typed.trim().replace(/\/+$/, '');
  if (address === '' || /^\w+:\/\//.test(address)) return address;
  return `${isNear(`http://${address}`) ? 'http' : 'https'}://${address}`;
}

/** The computer and the program on it, without the way to a page. Empty when it is no address. */
export const originOf = (address: string): string => URL.parse(address)?.origin ?? '';

/** Whether it belongs to this computer or to the network at home. */
export function isNear(address: string): boolean {
  const host = URL.parse(address)?.hostname ?? '';
  // Whatever way a number was written, the parser has made four parts of it.
  if (/^[\d.]+$/.test(host)) return /^(127|10)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
  if (host.startsWith('[')) return /^\[(::1\]|f[cd]|fe[89ab])/.test(host);
  return host !== '' && (!host.includes('.') || /\.(localhost|local|lan|home|internal|home\.arpa)$/.test(host));
}

/** Whether a typed name means this model of a list. Ollama lists "gemma4" as "gemma4:latest". */
export const isNamed = (listed: string, typed: string): boolean => listed === typed || listed === `${typed}:latest`;

/** Whether what a model there gets to see stays on this computer. */
export function staysHere(address: string, model: string): boolean {
  const host = URL.parse(address)?.hostname ?? '';
  // Ollama passes some models on to the computers of its makers. Their names say so.
  return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(host) && !/[:-]cloud$/.test(model);
}
