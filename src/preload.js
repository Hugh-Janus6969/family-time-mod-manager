'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('fmm', {
  call,
  pathForFile: f => webUtils.getPathForFile(f),
  on: (ch, cb) => {
    if (!['progress', 'toast', 'imported'].includes(ch)) return;
    ipcRenderer.on(ch, (_e, data) => cb(data));
  },
});
