const { contextBridge, ipcRenderer } = require('electron');

// 前端保持纯 Web（nodeIntegration:false / contextIsolation:true / sandbox:true），
// 仅暴露受控的桌面端 IPC 能力给渲染进程。
contextBridge.exposeInMainWorld('plDesktop', {
  isDesktop: true,
  openExternal: (url) => ipcRenderer.invoke('pl:open-external', url),
  searchInBackground: (payload) => ipcRenderer.invoke('pl:search-in-background', payload),
  openPlatformLogin: (payload) => ipcRenderer.invoke('pl:open-platform-login', payload),
  platformLoginState: () => ipcRenderer.invoke('pl:platform-login-state'),
  clearPlatformCookies: (payload) => ipcRenderer.invoke('pl:clear-platform-cookies', payload),
  collectOrders: (payload) => ipcRenderer.invoke('pl:collect-orders', payload),
  openOrderLogin: (payload) => ipcRenderer.invoke('pl:open-order-login', payload),
  fetchDetail: (payload) => ipcRenderer.invoke('pl:fetch-detail', payload),
  fetchSkus: (payload) => ipcRenderer.invoke('pl:fetch-skus', payload),
  selectSku: (payload) => ipcRenderer.invoke('pl:select-sku', payload),
  testNotification: () => ipcRenderer.invoke('pl:test-notification'),
  setTitleBarTheme: (payload) => ipcRenderer.invoke('pl:set-titlebar-theme', payload),
  onNavigateGroup: (cb) => {
    const fn = (_e, p) => cb(String(p?.groupId || ''));
    ipcRenderer.on('pl:navigate-group', fn);
    return () => ipcRenderer.removeListener('pl:navigate-group', fn);
  },
  onCommerceIngested: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('pl:commerce-ingested', fn);
    return () => ipcRenderer.removeListener('pl:commerce-ingested', fn);
  },
});
