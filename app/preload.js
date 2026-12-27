'use strict'
const {
  contextBridge,
  ipcRenderer
} = require('electron')
const allowed = new Set(['get', 'newChat', 'command', 'stop', 'pause', 'listen', 'silence', 'save', 'profile', 'discover','synthesize',
  'removeProfile', 'chooseProfile', 'testProfile', 'scan', 'register', 'removeApp', 'bindings', 'skill',
  'dropSkill', 'cancelTimer', 'forget', 'workspace', 'folder', 'hide', 'show', 'expand', 'move', 'speaking',
  'inputReady', 'testInput', 'stopInput', 'testWake', 'stopWakeTest', 'deviceChange', 'audio', 'audioError', 'openSource', 'trayIcon', 'liveKey', 'quit', 'smoke', 'clear', 'pin'
])
// Exactly one listener per channel, however often the UI re-registers:
// a second registration would deliver every event (commands, answers,
// captures) once per stale handler.
let viewCallback = null,
  fxCallback = null,
  viewBound = false,
  fxBound = false
contextBridge.exposeInMainWorld('arise', {
  call: (key, arg) => allowed.has(key) ? ipcRenderer.invoke('arise', key, arg) : Promise.reject(Error(
    'Invalid operation')),
  events: callback => {
    viewCallback = callback
    if (!viewBound) {
      viewBound = true
      ipcRenderer.on('view', (_e, name, data) => viewCallback?.(name, data))
    }
  },
  sendFx: (name, data) => {
    if (name === 'audioFx' || name === 'dragFx') ipcRenderer.send('arise-fx', name, data)
  },
  onFx: callback => {
    fxCallback = callback
    if (!fxBound) {
      fxBound = true
      ipcRenderer.on('fx', (_e, name, data) => fxCallback?.(name, data))
    }
  }
})
