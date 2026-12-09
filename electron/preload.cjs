const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('copyitDesktop', {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('copyit:minimize'),
  maximizeToggle: () => ipcRenderer.invoke('copyit:maximize-toggle'),
  close: () => ipcRenderer.invoke('copyit:close'),
  isMaximized: () => ipcRenderer.invoke('copyit:is-maximized'),
  pickFolder: () => ipcRenderer.invoke('copyit:pick-folder'),
  notify: (payload) => ipcRenderer.invoke('copyit:notify', payload),
  getVersion: () => ipcRenderer.invoke('copyit:get-version'),
  onMaximizedChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, isMax) => callback(Boolean(isMax));
    ipcRenderer.on('copyit:maximized-changed', handler);
    return () => ipcRenderer.removeListener('copyit:maximized-changed', handler);
  }
});
