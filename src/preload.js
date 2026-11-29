'use strict';
// Мост между окном и главным процессом. Работает в обоих окнах: оверлей снега и настройки.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flake', {
  isOverlay: true,
  getSettings: () => ipcRenderer.invoke('flake:getSettings'),
  set: (patch) => ipcRenderer.send('flake:set', patch),
  reset: () => ipcRenderer.send('flake:reset'),
  openPanel: () => ipcRenderer.send('flake:openPanel'),
  quit: () => ipcRenderer.send('flake:quit'),
  displayInfo: () => ipcRenderer.invoke('flake:displays'),
  setDragging: (dragging, offset) => ipcRenderer.send('flake:dragging', dragging, offset),
  onSettings: (cb) => ipcRenderer.on('flake:settings', (_e, s) => cb(s)),
  onPaused: (cb) => ipcRenderer.on('flake:paused', (_e, p) => cb(p)),
  onClear: (cb) => ipcRenderer.on('flake:clear', () => cb()),
  onInteractive: (cb) => ipcRenderer.on('flake:interactive', (_e, on) => cb(on)),
  onLowPower: (cb) => ipcRenderer.on('flake:lowpower', (_e, on) => cb(on)),
  onBurst: (cb) => ipcRenderer.on('flake:burst', (_e, n) => cb(n)),
  setInteractive: (on) => ipcRenderer.send('flake:interactive', on),
});
