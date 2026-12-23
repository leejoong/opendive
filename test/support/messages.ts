/**
 * What the tests and Electron say to each other. Node could send it as it is, but its format
 * changes with the engine, and Electron's engine is newer than that of any Node. JSON is always
 * understood, and only has to be told what bytes are.
 */

export const pack = (message: unknown): string => JSON.stringify(message, function (this: Record<string, unknown>, key, value) {
  // By now a Buffer has already turned itself into something else.
  const itself = this[key];
  return itself instanceof Uint8Array ? { bytes: Buffer.from(itself).toString('base64') } : value;
});

export const unpack = (text: string): any =>
  JSON.parse(text, (_key, value) => (typeof value?.bytes === 'string' ? Uint8Array.from(Buffer.from(value.bytes, 'base64')) : value));
