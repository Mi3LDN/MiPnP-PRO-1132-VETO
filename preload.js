'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const subscribe = (event, cb) => { if (typeof cb !== 'function') return () => {}; const fn = (_, data) => cb(data); ipcRenderer.on('veto:' + event, fn); return () => ipcRenderer.removeListener('veto:' + event, fn); };
contextBridge.exposeInMainWorld('veto', Object.freeze({
  bootstrap: () => ipcRenderer.invoke('bootstrap'),
  start: consent => ipcRenderer.invoke('run:start', consent),
  cancel: () => ipcRenderer.invoke('run:cancel'),
  current: () => ipcRenderer.invoke('run:current'),
  list: () => ipcRenderer.invoke('run:list'),
  detail: id => ipcRenderer.invoke('run:detail', id),
  export: (id, format) => ipcRenderer.invoke('run:export', id, format),
  openReport: (id, format) => ipcRenderer.invoke('run:open', id, format),
  preview: action => ipcRenderer.invoke('repair:preview', action),
  repair: action => ipcRenderer.invoke('repair:apply', action),
  restore: id => ipcRenderer.invoke('repair:restore', id),
  settings: () => ipcRenderer.invoke('store:read'),
  saveSettings: data => ipcRenderer.invoke('store:update', data),
  zoomUpdate: () => ipcRenderer.invoke('zoom:update'),
  openZoom: () => ipcRenderer.invoke('zoom:launch'),
  openLink: id => ipcRenderer.invoke('open:link', id),
  meetingStatus: () => ipcRenderer.invoke('zoom:meeting'),
  recordDeviceTest: (device, status, detail) => ipcRenderer.invoke('device:record', device, status, detail),
  checkAppUpdate: () => ipcRenderer.invoke('app:update-check'),
  openExtensionFolder: () => ipcRenderer.invoke('extension:open'),
  openAppUpdate: () => ipcRenderer.invoke('app:update-open'),
  onAppUpdate: cb => subscribe('app-update', cb),
  onTask: cb => subscribe('task', cb),
  onCheck: cb => subscribe('check', cb),
  onStart: cb => subscribe('start', cb),
  onComplete: cb => subscribe('complete', cb),
  onToast: cb => subscribe('toast', cb),
  onUpdate: cb => subscribe('update', cb),
  onManual: cb => subscribe('manual', cb)
}));
