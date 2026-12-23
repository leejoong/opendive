/**
 * The only thing our pages can reach outside themselves: one line to the app
 * and one back. Everything else of Electron stays out of their sight.
 */

const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

contextBridge.exposeInMainWorld('bridge', {
  send: (message: unknown) => ipcRenderer.send('bridge', message),
  listen: (handler: (message: unknown) => void) => {
    ipcRenderer.on('bridge', (_event, message) => handler(message));
  },
});
