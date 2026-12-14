// Reminder actions pressed on a system notification. The service worker cannot
// read the app's tasks, so it leaves the pressed action in a cache and the app
// carries it out the next time it opens.

const CACHE = 'nudge-push'
const KEY = '/actions'

export type QueuedAction = { taskId: string; action: 'done' | 'snooze'; at: number }

/** Take every queued action and empty the queue. */
export async function readReminderActions(): Promise<QueuedAction[]> {
  try {
    const cache = await caches.open(CACHE)
    const saved = await cache.match(KEY)
    if (!saved) return []
    await cache.delete(KEY)
    const list = (await saved.json()) as QueuedAction[]
    if (!Array.isArray(list)) return []
    return list.filter((row) => row && typeof row.taskId === 'string' && (row.action === 'done' || row.action === 'snooze'))
  } catch {
    return []
  }
}
