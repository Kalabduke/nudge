import { apiUrl } from './account'

export type SharedTask = {
  title: string
  notes: string
  due: string | null
  priority: number
  subtasks: string[]
}

export type SharedList = { name: string; tasks: SharedTask[]; count: number }

/** Put a copy of a list on the server and return the link to send. */
export async function shareList(name: string, tasks: SharedTask[]): Promise<string> {
  const response = await fetch(apiUrl('/api/share'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, tasks }),
  })
  if (!response.ok) throw new Error('Could not share this list')
  const body = (await response.json()) as { code?: string }
  if (!body.code) throw new Error('Could not share this list')
  // Use the current site so local and preview links open the same server that stored the copy.
  const origin =
    typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')
      ? location.origin
      : 'https://tasky-ovgbgk.freebuff.site'
  return `${origin}/s/${body.code}`
}

/** Read a shared list from its code. */
export async function readShared(code: string): Promise<SharedList | null> {
  try {
    const response = await fetch(apiUrl(`/api/share/${encodeURIComponent(code)}`))
    if (!response.ok) return null
    const body = (await response.json()) as SharedList
    return Array.isArray(body.tasks) ? body : null
  } catch {
    return null
  }
}

/** The code in `/s/<code>`, or null when the app is on a normal page. */
export function sharedCodeFromPath(): string | null {
  const match = /^\/s\/([A-Za-z0-9]{4,20})\/?$/.exec(location.pathname)
  return match ? match[1] : null
}

/** Share the link with the system sheet, or copy it. False means show the link. */
export async function sendLink(url: string, title: string): Promise<boolean> {
  try {
    if (navigator.share) {
      await navigator.share({ title, url })
      return true
    }
    await navigator.clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}

/** Web link that joins a team space. The code is inside the link. */
export function inviteLink(code: string): string {
  return `https://tasky-ovgbgk.freebuff.site/join/${code}`
}

/** The invite code in `/join/<code>`, or null on a normal page. */
export function inviteCodeFromPath(): string | null {
  const match = /^\/join\/([0-9a-f]{12})\/?$/i.exec(location.pathname)
  return match ? match[1] : null
}

export type DownloadLink = { id: 'windows' | 'linux' | 'android'; label: string; file: string; url: string }

/** Installer download links on the latest GitHub release for this app version. */
export function downloadLinks(version: string): DownloadLink[] {
  const v = version.trim().replace(/^v/, '')
  const base = `https://github.com/Kalabduke/nudge-tasks/releases/download/v${v}`
  return [
    { id: 'windows', label: 'Download for Windows (.exe)', file: `Nudge-Setup-${v}.exe`, url: `${base}/Nudge-Setup-${v}.exe` },
    { id: 'linux', label: 'Download for Linux (AppImage)', file: `Nudge-${v}-x86_64.AppImage`, url: `${base}/Nudge-${v}-x86_64.AppImage` },
    { id: 'android', label: 'Download for Android (.apk)', file: `Nudge-${v}-android.apk`, url: `${base}/Nudge-${v}-android.apk` },
  ]
}

/** True when this page runs inside the installed desktop, Android or home-screen app. */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as Window & { nudgeDesktop?: unknown; Capacitor?: { isNativePlatform?: () => boolean }; navigator?: Navigator & { standalone?: boolean } }
  if (w.nudgeDesktop) return true
  if (w.Capacitor?.isNativePlatform?.() === true) return true
  if (w.navigator?.standalone === true) return true
  return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
}
