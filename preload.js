const { contextBridge, ipcRenderer } = require('electron');

// Безопасно предоставляем доступ к API Electron в вашем рендерер-процессе (main.js).
contextBridge.exposeInMainWorld('electronAPI', {
  // Отправка данных из рендерера в главный процесс
  send: (channel, data) => ipcRenderer.send(channel, data),
  // Получение данных от главного процесса в рендерере
  on: (channel, func) => 
    ipcRenderer.on(channel, (event, ...args) => func(...args)),
});