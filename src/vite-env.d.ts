/// <reference types="vite/client" />

export type DesktopUpdateStatus = {
  status: 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error' | 'dev' | 'unavailable'
  detail?: string
}

export type DesktopReminderAction = {
  taskId: string
  action: 'done' | 'snooze' | 'open'
}

declare global {
  interface Window {
    nudgeDesktop?: {
      checkForUpdates: () => Promise<{ status: string; version?: string }>
      getVersion: () => Promise<string>
      onUpdateStatus: (listener: (payload: DesktopUpdateStatus) => void) => () => void
      showNotification?: (payload: { title: string; body: string; tag?: string; taskId?: string }) => Promise<void>
      onReminderAction?: (listener: (payload: DesktopReminderAction) => void) => () => void
      scheduleReminders?: (items: { id: string; title: string; body: string; at: number; taskId: string }[]) => void
    }
  }
}
