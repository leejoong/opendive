import { app, BrowserWindow, desktopCapturer, ipcMain, screen, session, utilityProcess } from 'electron';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const log = (...a) => console.log('[eyes]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { log('TIMEOUT'); app.exit(3); }, 60000);
app.whenReady().then(async () => {
  try {
    log('electron', process.versions.electron, 'node', process.versions.node, 'ts', process.features.typescript);
    log('displays', JSON.stringify(screen.getAllDisplays().map((d) => ({ id: d.id, b: d.bounds, s: d.scaleFactor, phys: screen.dipToScreenRect(null, d.bounds) }))));
    const color = (c) => 'data:text/html,' + encodeURIComponent(`<body style="margin:0;background:${c}"><div id=a style="width:60px;height:60px;background:#fff"></div><script>let x=0;setInterval(()=>{x=(x+7)%200;a.style.marginLeft=x+'px'},50)</script>`);
    const plain = new BrowserWindow({ x: 100, y: 100, width: 260, height: 200, frame: false, alwaysOnTop: true, show: false });
    await plain.loadURL(color('#00ff00')); plain.showInactive();
    const secret = new BrowserWindow({ x: 500, y: 100, width: 260, height: 200, frame: false, alwaysOnTop: true, show: false, focusable: false });
    secret.setContentProtection(true);
    await secret.loadURL(color('#ff0000')); secret.showInactive();
    session.defaultSession.setPermissionRequestHandler((wc, p, cb) => { log('permission', p); cb(p === 'media' || p === 'display-capture'); });
    session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
      const t = performance.now();
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      log('sources', JSON.stringify(sources.map((s) => ({ id: s.id, d: s.display_id }))), (performance.now() - t).toFixed(0), 'ms');
      cb({ video: sources[0] });
    });
    const eyes = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, contextIsolation: false, nodeIntegration: true } });
    eyes.webContents.on('console-message', (e) => log('page:', e.message));
    const done = new Promise((r) => ipcMain.once('result', (e, x) => r(x)));
    await eyes.loadFile(path.join(here, 'page.html'));
    await eyes.webContents.executeJavaScript('begin()', true);
    const result = await done;
    const { png, ...facts } = result;
    log('result', JSON.stringify(facts));
    mkdirSync('spike/out', { recursive: true });
    if (png) writeFileSync('spike/out/eyes.jpg', Buffer.from(png));
    if (process.platform === 'win32') {
      const host = utilityProcess.fork(path.join(here, '../../dist/body/windows/host.js'), [], { stdio: 'pipe' });
      host.stderr?.on('data', (d) => log('host err', String(d)));
      host.stdout?.on('data', (d) => log('host out', String(d)));
      const call = (id, name, ...args) => new Promise((r) => {
        const on = (m) => { if (m.id === id) { host.off('message', on); r(m); } };
        host.on('message', on); host.postMessage({ id, call: name, args });
      });
      const t = performance.now();
      const started = await Promise.race([call(1, 'start', { talk: null, ourselves: [process.pid] }), sleep(8000).then(() => 'no answer')]);
      log('hands in utility process', JSON.stringify(started), (performance.now() - t).toFixed(0), 'ms');
      log('front', JSON.stringify(await call(2, 'front', 500)));
      log('arm', JSON.stringify(await call(3, 'arm', true)));
      log('click on ourselves', JSON.stringify(await call(4, 'act', { do: 'click', at: { x: 200 / 1024, y: 180 / 768 }, button: 'left', count: 1, mods: [] })));
      host.kill();
    }
    app.exit(0);
  } catch (error) { log('ERROR', error?.stack ?? error); app.exit(1); }
});
