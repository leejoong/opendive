// Stands between OpenDive and the model on this computer and writes down what is asked and answered.
import http from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';
const [, , target = 'http://127.0.0.1:18093', port = '18094', file = '.dev/tap.jsonl'] = process.argv;
writeFileSync(file, '');
http.createServer((question, answer) => {
  const parts = [];
  question.on('data', (part) => parts.push(part));
  question.on('end', () => {
    const asked = Buffer.concat(parts);
    const t0 = performance.now();
    let first = null;
    const said = [];
    const to = http.request(new URL(question.url, target), { method: question.method, headers: { ...question.headers, host: new URL(target).host } }, (reply) => {
      answer.writeHead(reply.statusCode, reply.headers);
      reply.on('data', (part) => { first ??= performance.now() - t0; said.push(part); answer.write(part); });
      reply.on('end', () => { answer.end(); note(false, reply.statusCode); });
    });
    const note = (cut, status) => appendFileSync(file, JSON.stringify({
      at: new Date().toISOString().slice(11, 19), url: question.url, status, cut, firstMs: first && Math.round(first), ms: Math.round(performance.now() - t0),
      asked: asked.toString('utf8'), said: Buffer.concat(said).toString('utf8'),
    }) + '\n');
    to.on('error', (error) => { if (!answer.headersSent) answer.writeHead(502); answer.end(String(error)); note(true, 0); });
    answer.on('close', () => { if (!answer.writableEnded) { note(true, -1); to.destroy(); } });
    to.end(asked);
  });
}).listen(Number(port), '127.0.0.1', () => console.log('listening on', port));
