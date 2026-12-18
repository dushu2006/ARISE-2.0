'use strict'
const {
  contextBridge,
  ipcRenderer
} = require('electron')
const allowed = new Set(['get', 'newChat', 'command', 'stop', 'pause', 'listen', 'silence', 'save', 'profile', 'discover','synthesize',
  'removeProfile', 'chooseProfile', 'testProfile', 'scan', 'register', 'removeApp', 'bindings', 'skill',
  'dropSkill', 'cancelTimer', 'forget', 'workspace', 'folder', 'hide', 'show', 'expand', 'move', 'speaking',
  'inputReady', 'testInput', 'stopInput', 'audio', 'audioError', 'openSource', 'trayIcon', 'liveKey', 'quit', 'smoke', 'clear', 'pin'
])
contextBridge.exposeInMainWorld('arise', {
  call: (key, arg) => allowed.has(key) ? ipcRenderer.invoke('arise', key, arg) : Promise.reject(Error(
    'Invalid operation')),
  events: callback => {
    ipcRenderer.on('view', (_e, name, data) => callback(name, data))
  }
})
