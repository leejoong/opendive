/**
 * Plays the model services on this computer. Every request is noted down and
 * gets the next answer that the test has prepared.
 */

import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

/** From here on not a word, but the line stays open. */
export const HOLD = Symbol('hold');
/** The line breaks. */
export const CUT = Symbol('cut');

export interface Reply {
  status?: number;
  headers?: Record<string, string>;
  /** Sent one by one. A number is a wait in milliseconds. */
  parts: ReadonlyArray<string | Uint8Array | number | typeof HOLD | typeof CUT>;
}

export interface Asked {
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  /** When it came, in milliseconds. */
  at: number;
  /** The same number for every request that came over the same line. */
  line: number;
  /** Settles when the line is closed. True when that was before the end of the answer. */
  hungUp: Promise<boolean>;
}

export class FakeService {
  asked: Asked[] = [];
  /** The answers still to be given. */
  replies: Reply[] = [];
  /** Decides on an answer when none is prepared, like a server with a mind of its own. */
  rule: ((asked: Asked) => Reply | Promise<Reply>) | null = null;
  private readonly server = createServer((request, response) => { void this.answer(request, response); });

  async start(): Promise<void> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
  }

  stop(): void {
    this.server.close();
    this.server.closeAllConnections();
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const at = performance.now();
    const hungUp = once(response, 'close').then(() => !response.writableFinished);
    const body = Buffer.concat(await request.toArray());
    const asked: Asked = { path: request.url!, headers: request.headers, body, at, line: request.socket.remotePort!, hungUp };
    this.asked.push(asked);

    const reply = this.replies.shift() ?? await this.rule?.(asked) ?? { status: 400, parts: ['no answer was prepared for this request'] };
    response.writeHead(reply.status ?? 200, { 'content-type': 'text/event-stream', ...reply.headers });
    for (const part of reply.parts) {
      if (part === HOLD) return;
      if (part === CUT) { response.destroy(); return; }
      if (typeof part === 'number') await sleep(part);
      else await new Promise<void>((sent) => { response.write(part, () => sent()); });
    }
    response.end();
  }
}

/** A complaint in JSON, with its status. */
export const complaint = (status: number, body: unknown, headers: Record<string, string> = {}): Reply => ({
  status, headers: { 'content-type': 'application/json', ...headers }, parts: [JSON.stringify(body)],
});

/** Every byte on its own. */
export const byteByByte = (text: string): Uint8Array[] => Array.from(Buffer.from(text), (byte) => Uint8Array.of(byte));
