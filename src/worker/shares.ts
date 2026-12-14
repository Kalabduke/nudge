// Shared lists: a link holds a copy of one list, so another person can add it
// to their own Nudge. Nothing is live: the copy is made when the link is made.

const MAX_TASKS = 100
const SHARE_TTL_MS = 90 * 24 * 60 * 60 * 1000

const SCHEMA = `CREATE TABLE IF NOT EXISTS shared_lists (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`

const ready = new WeakMap<D1Database, Promise<void>>()

function ensure(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db
      .prepare(SCHEMA)
      .run()
      .then(() => undefined)
      .catch((error) => {
        ready.delete(db)
        throw error
      })
    ready.set(db, pending)
  }
  return pending
}

export type SharedTask = {
  title: string
  notes: string
  due: string | null
  priority: number
  subtasks: string[]
}

function cleanTasks(raw: unknown): SharedTask[] {
  if (!Array.isArray(raw)) return []
  const list: SharedTask[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const title = typeof row.title === 'string' ? row.title.trim().slice(0, 200) : ''
    if (!title) continue
    const due = typeof row.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.due) ? row.due : null
    list.push({
      title,
      notes: typeof row.notes === 'string' ? row.notes.slice(0, 2000) : '',
      due,
      priority: typeof row.priority === 'number' && row.priority >= 0 && row.priority <= 3 ? row.priority : 0,
      subtasks: Array.isArray(row.subtasks)
        ? row.subtasks.filter((s): s is string => typeof s === 'string').slice(0, 30).map((s) => s.slice(0, 200))
        : [],
    })
    if (list.length >= MAX_TASKS) break
  }
  return list
}

function newCode(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'
  let code = ''
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  for (const byte of bytes) code += alphabet[byte % alphabet.length]
  return code
}

export async function saveShare(db: D1Database, name: string, tasks: unknown): Promise<string | null> {
  await ensure(db)
  const list = cleanTasks(tasks)
  if (!list.length) return null
  const now = Date.now()
  await db.prepare('DELETE FROM shared_lists WHERE created_at <= ?').bind(now - SHARE_TTL_MS).run()
  const code = newCode()
  await db
    .prepare('INSERT INTO shared_lists (code, name, json, created_at) VALUES (?, ?, ?, ?)')
    .bind(code, (name || 'Shared list').slice(0, 80), JSON.stringify(list), now)
    .run()
  return code
}

export async function readShare(
  db: D1Database,
  code: string,
): Promise<{ name: string; tasks: SharedTask[]; count: number } | null> {
  await ensure(db)
  const row = await db
    .prepare('SELECT name, json, created_at FROM shared_lists WHERE code = ?')
    .bind(code)
    .first<{ name: string; json: string; created_at: number }>()
  if (!row) return null
  if (Date.now() - row.created_at > SHARE_TTL_MS) {
    await db.prepare('DELETE FROM shared_lists WHERE code = ?').bind(code).run()
    return null
  }
  let tasks: SharedTask[] = []
  try {
    tasks = cleanTasks(JSON.parse(row.json))
  } catch {
    tasks = []
  }
  return { name: row.name, tasks, count: tasks.length }
}
