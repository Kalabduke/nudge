/// <reference types="vite/client" />

export type DesktopUpdateStatus = {
  status: 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error' | 'dev' | 'unavailable'
  detail?: string
}

declare global {
  interface Window {
    nudgeDesktop?: {
      checkForUpdates: () => Promise<{ status: string; version?: string }>
      getVersion: () => Promise<string>
      onUpdateStatus: (listener: (payload: DesktopUpdateStatus) => void) => () => void
    }
  }
}
