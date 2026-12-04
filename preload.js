const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('planner', {
  list: type => ipcRenderer.invoke('entries:list', type),
  all: () => ipcRenderer.invoke('entries:all'),
  save: item => ipcRenderer.invoke('entries:save', item),
  remove: id => ipcRenderer.invoke('entries:delete', id),
  getSetting: key => ipcRenderer.invoke('settings:get', key),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value)
});
