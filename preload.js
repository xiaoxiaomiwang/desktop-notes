// 安全桥：以白名单固定方法暴露能力给渲染进程，参数做基础类型校验
// @CfSecAICode 遵循消费金融安全编码 SEC-INPUT-001: 渲染进程输入经类型校验后才放行 IPC
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notes', {
  loadData: () => ipcRenderer.invoke('notes:load'),
  saveData: (data) => (data && typeof data === 'object') ? ipcRenderer.invoke('notes:save', data) : Promise.resolve({ ok: false }),
  notify: (title, body) => ipcRenderer.invoke('notes:notify', String(title).slice(0, 120), String(body).slice(0, 300)),
  getPinned: () => ipcRenderer.invoke('notes:get-pinned'),
  setPinned: (v) => ipcRenderer.invoke('notes:set-pinned', !!v),
  setOpacity: (v) => ipcRenderer.invoke('notes:set-opacity', Number(v)),
  resizeBy: (dx, dy) => ipcRenderer.invoke('notes:resize-by', Number(dx), Number(dy)),
  hideWindow: () => ipcRenderer.send('notes:hide'),
  minimizeWindow: () => ipcRenderer.send('notes:minimize'),
  quitApp: () => ipcRenderer.send('notes:quit'),
  exportData: (json) => ipcRenderer.invoke('notes:export', String(json)),
  importData: () => ipcRenderer.invoke('notes:import'),
});
