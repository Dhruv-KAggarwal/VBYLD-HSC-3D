/**
 * The only bridge between the renderer and the machine.
 *
 * Deliberately four functions wide. The console itself talks to the local HTTP
 * API like it does in a browser; nothing here exposes the file system, the
 * shell or Node to page code.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('skyforge', {
  /** Where things live, which port the service is on, and whether setup is done. */
  paths: () => ipcRenderer.invoke('skyforge:paths'),
  /** Leave the setup screen for the reconstruction console. */
  openConsole: () => ipcRenderer.invoke('skyforge:open-console'),
  /** Show the engines or runtime folder in Explorer. */
  reveal: (target) => ipcRenderer.invoke('skyforge:reveal', target),
  /** Download and verify the engines; progress arrives on the callback. */
  install: (onProgress) => {
    const channel = 'skyforge:install-progress';
    const listener = (_event, payload) => onProgress(payload);
    ipcRenderer.on(channel, listener);
    return ipcRenderer.invoke('skyforge:install').finally(() => {
      ipcRenderer.removeListener(channel, listener);
    });
  },
});
