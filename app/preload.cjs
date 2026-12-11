// What the hub (hub.html) may ask the app (main.mjs), and nothing else. The editor's pages,
// served from localhost and running a game's code, never get it.

const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'file:') contextBridge.exposeInMainWorld('hub', {
  state: () => ipcRenderer.invoke('hub:state'),
  open: (dir) => ipcRenderer.invoke('hub:open', dir),
  choose: () => ipcRenderer.invoke('hub:choose'),
  reveal: (dir) => ipcRenderer.invoke('hub:reveal', dir),
  create: (name) => ipcRenderer.invoke('hub:create', name),
  updateCheck: () => ipcRenderer.invoke('hub:update-check'),
  update: () => ipcRenderer.invoke('hub:update'),
  /** Calls `fn` with the share of the update downloaded so far, 0 to 1. */
  onProgress: (fn) => ipcRenderer.on('hub:progress', (_e, done) => fn(done)),
})
