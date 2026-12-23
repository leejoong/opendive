/**
 * Reads server-sent events, the form in which every service streams its answer.
 *
 * The network cuts a stream wherever it likes: in the middle of a line, between
 * the two halves of a line end, inside a letter. An event is given out as soon
 * as its last byte is here, because someone is waiting for the first click.
 */

/** Gives the data of each event. Names, numbers and comments are left out: no service needs them to be understood. */
export async function* readEvents(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string, void, void> {
  const decoder = new TextDecoder();
  /** The line that is still arriving. */
  let open = '';
  /** The last line ended with \r. A \n right after it belongs to the same line end. */
  let halfEnd = false;
  let data: string[] = [];

  function* read(text: string): Generator<string, void, void> {
    if (text === '') return;
    const lines = (open + (halfEnd ? text.replace(/^\n/, '') : text)).split(/\r\n|\r|\n/);
    halfEnd = text.endsWith('\r');
    open = lines.pop()!;
    for (const line of lines) {
      if (line === '') {
        const event = data.join('\n');
        data = [];
        if (event !== '') yield event;
        continue;
      }
      // A comment is a line whose name is empty.
      const colon = line.indexOf(':');
      const name = colon < 0 ? line : line.slice(0, colon);
      if (name === 'data') data.push(colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, ''));
    }
  }

  for await (const chunk of bytes) yield* read(decoder.decode(chunk, { stream: true }));
  // Some servers hang up without the blank line after the last event.
  yield* read(`${decoder.decode()}\n\n`);
}

/** The same for a stream that holds one JSON object per line. */
export async function* readLines(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string, void, void> {
  const decoder = new TextDecoder();
  let open = '';
  for await (const chunk of bytes) {
    const lines = (open + decoder.decode(chunk, { stream: true })).split('\n');
    open = lines.pop()!;
    yield* lines.filter((line) => line.trim() !== '');
  }
  open += decoder.decode();
  if (open.trim() !== '') yield open;
}
