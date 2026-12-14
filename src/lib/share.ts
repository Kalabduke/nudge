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
  return `https://tasky-ovgbgk.freebuff.site/s/${body.code}`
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
