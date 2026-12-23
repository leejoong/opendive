/**
 * Runs inside Electron, started by practice.ts next to it. Opens the desk in
 * windows that are never shown and does what the test process asks for.
 */

import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, screen, type Rectangle } from 'electron';
import { runBench } from '../../src/bench/run.ts';
import { openPractice, type PracticeBody } from '../../src/body/practice.ts';
import { makeScriptedBrain } from '../../src/brains/scripted.ts';
import { ServiceError, type Brain } from '../../src/core/types.ts';
import { pack, unpack } from './messages.ts';
import type { BenchCall, Question } from './practice.ts';

app.setPath('userData', path.join(import.meta.dirname, '../../.dev/electron', process.argv.at(-1)!));
// As in the app: a page that nobody sees would otherwise wait behind everything else on a busy computer.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// On Linux, a page that is made to crash would otherwise spend minutes on saying where.
app.commandLine.appendSwitch('disable-in-process-stack-traces');
app.on('window-all-closed', () => {});
// The window for people is tested too, but nothing may appear while somebody works at this computer.
const shown: Rectangle[] = [];
BrowserWindow.prototype.show = function show() { shown.push(this.getBounds()); };
// Without the test process nobody would ever end this one.
process.on('disconnect', () => app.exit());
app.on('session-created', (session) => session.protocol.handle('file', servePage));
// Electron gets ready only after this file has been read to its end, so waiting for it here would take for ever.
void app.whenReady().then(() => {
  // On a screen as small as this one, the window for people has to be smaller than the desk.
  screen.getPrimaryDisplay = () => ({ workAreaSize: { width: 1024, height: 728 }, workArea: { x: 0, y: 0, width: 1024, height: 728 } }) as Electron.Display;
  process.send!('ready');
});

const MIME: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.ts': 'text/javascript' };

/** The page is written in TypeScript. The app gets it compiled; here the types are taken out while it loads. */
async function servePage(request: Request): Promise<Response> {
  const file = fileURLToPath(request.url.replace(/\?.*$/, '')).replace(/\.js$/, '.ts');
  const text = await readFile(file, 'utf8');
  return new Response(file.endsWith('.ts') ? stripTypeScriptTypes(text) : text, { headers: { 'content-type': MIME[path.extname(file)]! } });
}

/** Gives the next of these answers in every turn. `click button "Send"` gets the number that the button has in the list. */
function recite(script: string[]): Brain['think'] {
  return async function* ({ text }) {
    const line = script.shift() ?? 'stuck "That was all"';
    const numbered = line.replace(/(?:button|edit|combo box|list item|tree item) (".*")/g, (thing, name: string) => {
      const row = text.split('\n').find((one) => one.startsWith('#') && one.includes(` ${thing}`));
      return `${row?.split(' ')[0] ?? thing} ${name}`;
    });
    yield `${numbered}\nlook\n`;
    return { inputTokens: 0, outputTokens: 0 };
  };
}

const desks = new Map<string, Promise<PracticeBody>>();

async function answer({ id, language, visible, call, args }: Question): Promise<unknown> {
  if (call === 'bench') {
    const printed: string[] = [];
    const { script, isHasty, isBroken, ...options } = args[0] as BenchCall;
    const brain: Brain = {
      ...makeScriptedBrain(language),
      ...(script && { label: 'Recited', think: recite(script) }),
      ...(isHasty && { hasty: true }),
      ...(isBroken && { label: 'Broken', think: () => { throw new ServiceError('key', 'this key is not valid'); } }),
    };
    // The file is named after the second and the brain, and two tests that begin together have both in common.
    const folder = path.join(app.getPath('userData'), `bench-${id}`);
    const { file, ...result } = await runBench({ brain, language, folder, print: (text) => printed.push(text), ...options });
    const written = await readFile(file, 'utf8');
    await rm(folder, { recursive: true });
    return { ...result, written, printed: printed.join('\n') };
  }
  if (call === 'crash' && args[0] === 'loading') {
    app.once('web-contents-created', (_event, page) => page.once('did-start-navigation', () => setImmediate(() => page.forcefullyCrashRenderer())));
    return undefined;
  }
  const key = `${language} ${visible}`;
  if (!desks.has(key)) desks.set(key, openPractice({ visible, language }));
  const desk = await desks.get(key)!;
  if (call === 'page') return desk.window.webContents.executeJavaScript(args[0] as string);
  if (call === 'crash') {
    const page = desk.window.webContents;
    // On a busy computer it takes a moment until the process is gone, and until then the page still answers.
    const gone = once(page, 'render-process-gone');
    page.forcefullyCrashRenderer();
    await gone;
    return undefined;
  }
  if (call === 'command') return desk.window.webContents.debugger.sendCommand(args[0] as string, args[1]);
  if (call === 'shownAt') return [...shown, ...BrowserWindow.getAllWindows().filter((window) => window.isVisible()).map((window) => window.getBounds())];
  if (call === 'failToDraw') {
    const page = desk.window.webContents;
    const capturePage = page.capturePage.bind(page);
    let left = args[0] as number;
    page.capturePage = () => (left-- > 0 ? Promise.reject(new Error('UnknownVizError')) : capturePage());
    return undefined;
  }
  return (desk[call] as (...args: unknown[]) => unknown)(...args);
}

process.on('message', async (text: string) => {
  const question: Question = unpack(text);
  try {
    process.send!(pack({ id: question.id, value: await answer(question) }));
  } catch (error) {
    const { message, code } = error as Error & { code?: string };
    process.send!(pack({ id: question.id, error: { message, code } }));
  }
});
