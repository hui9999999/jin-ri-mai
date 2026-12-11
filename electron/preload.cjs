const { contextBridge, ipcRenderer } = require('electron');

// 前端保持纯 Web（nodeIntegration:false / contextIsolation:true / sandbox:true），
// 仅暴露这一条受控通道用于「一键打开离线扩展文件夹」。
contextBridge.exposeInMainWorld('plDesktop', {
  isDesktop: true,
  openExtensionFolder: () => ipcRenderer.invoke('pl:open-extension-folder'),
  getExtensionFolder: () => ipcRenderer.invoke('pl:get-extension-folder'),
  openExternal: (url) => ipcRenderer.invoke('pl:open-external', url),
  searchInBackground: (payload) => ipcRenderer.invoke('pl:search-in-background', payload),
  openPlatformLogin: (payload) => ipcRenderer.invoke('pl:open-platform-login', payload),
  platformLoginState: () => ipcRenderer.invoke('pl:platform-login-state'),
  collectOrders: (payload) => ipcRenderer.invoke('pl:collect-orders', payload),
  openOrderLogin: (payload) => ipcRenderer.invoke('pl:open-order-login', payload),
});
