const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('nudgeDesktop', {
  checkForUpdates: () => ipcRenderer.invoke('nudge:check-updates'),
  getVersion: () => ipcRenderer.invoke('nudge:version'),
  onUpdateStatus: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const wrapped = (_event, payload) => listener(payload)
    ipcRenderer.on('nudge:update-status', wrapped)
    return () => ipcRenderer.removeListener('nudge:update-status', wrapped)
  },
  showNotification: (payload) => ipcRenderer.invoke('nudge:notify', payload),
  onReminderAction: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const wrapped = (_event, payload) => listener(payload)
    ipcRenderer.on('nudge:reminder-action', wrapped)
    return () => ipcRenderer.removeListener('nudge:reminder-action', wrapped)
  },
})
