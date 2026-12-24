// Remote MCP server (Streamable HTTP, JSON-RPC) so AI tools can read and change
// Nudge tasks with a personal token. Also the Google Drive link importer.

import { ensureSchema, randomToken, userForToken } from './auth'
import { ensureFilesSchema, MAX_FILE_BYTES, saveFile } from './files'
import { ensureSpacesSchema, getSpace, listSpaces, memberRole, updateSpace, type SpaceRole } from './spaces'

const SCHEMA = `CREATE TABLE IF NOT EXISTS mcp_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureMcpSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db.prepare(SCHEMA).run().then(() => undefined).catch((e) => {
      ready.delete(db)
      throw e
    })
    ready.set(db, pending)
  }
  return pending
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function createMcpToken(db: D1Database, userId: string, name = 'AI client'): Promise<string> {
  await ensureMcpSchema(db)
  const token = `mcp_${randomToken()}`
  await db
    .prepare('INSERT INTO mcp_tokens (token_hash, user_id, name, created_at) VALUES (?, ?, ?, ?)')
    .bind(await hashToken(token), userId, name.slice(0, 60), Date.now())
    .run()
  return token
}

/** Resolve an MCP bearer token: a personal mcp_ token or a normal session token. */
export async function mcpUser(db: D1Database, token: string | undefined): Promise<string | null> {
  if (!token) return null
  if (token.startsWith('mcp_')) {
    await ensureMcpSchema(db)
    const row = await db.prepare('SELECT user_id FROM mcp_tokens WHERE token_hash = ?').bind(await hashToken(token)).first<{ user_id: string }>()
    return row?.user_id ?? null
  }
  const found = await userForToken(db, token)
  return found?.id ?? null
}

type Json = Record<string, unknown>

async function loadTarget(db: D1Database, userId: string, spaceId?: string): Promise<{ data: Json; save: (data: Json) => Promise<void>; role: SpaceRole | 'personal' }> {
  if (spaceId) {
    await ensureSpacesSchema(db)
    const role = await memberRole(db, spaceId, userId)
    if (!role) throw new Error('You are not a member of this team space.')
    const space = await getSpace(db, spaceId)
    if (!space) throw new Error('Team space not found.')
    let data: Json = {}
    try {
      data = JSON.parse(space.json) as Json
    } catch {
      data = {}
    }
    if (!Array.isArray(data.tasks)) data.tasks = []
    if (!Array.isArray(data.lists)) data.lists = []
    return { data, role, save: async (next) => void (await updateSpace(db, spaceId, JSON.stringify(next))) }
  }
  await ensureSchema(db)
  const row = await db.prepare('SELECT json FROM sync_data WHERE user_id = ?').bind(userId).first<{ json: string }>()
  let data: Json = {}
  if (row) {
    try {
      data = JSON.parse(row.json) as Json
    } catch {
      data = {}
    }
  }
  if (!Array.isArray(data.tasks)) data.tasks = []
  if (!Array.isArray(data.lists)) data.lists = []
  if (!data.prefs) data.prefs = {}
  return {
    data,
    role: 'personal',
    save: async (next) => {
      const now = Date.now()
      await db
        .prepare(
          `INSERT INTO sync_data (user_id, json, updated_at, revision) VALUES (?, ?, ?, 1)
           ON CONFLICT(user_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, revision = sync_data.revision + 1`,
        )
        .bind(userId, JSON.stringify(next), now)
        .run()
    },
  }
}

const canWrite = (role: SpaceRole | 'personal') => role === 'personal' || role === 'owner' || role === 'editor'

const TOOLS = [
  {
    name: 'list_tasks',
    description: 'List tasks. Optional filters: done (true/false), listId, spaceId, query, limit.',
    inputSchema: { type: 'object', properties: { done: { type: 'boolean' }, listId: { type: 'string' }, spaceId: { type: 'string' }, query: { type: 'string' }, limit: { type: 'number' } } },
  },
  {
    name: 'get_task',
    description: 'Get one task with full details by id. Optional spaceId.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, spaceId: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'create_task',
    description: 'Create a task. Fields: title (required), notes, due (YYYY-MM-DD), priority (0-3), listId, assignees, tags. Optional spaceId.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, notes: { type: 'string' }, due: { type: 'string' }, priority: { type: 'number' }, listId: { type: 'string' }, assignees: { type: 'array', items: { type: 'string' } }, spaceId: { type: 'string' } }, required: ['title'] },
  },
  {
    name: 'update_task',
    description: 'Update a task by id. Any of: title, notes, due, priority, listId, starred, archived, assignees. Optional spaceId.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, notes: { type: 'string' }, due: { type: ['string', 'null'] }, priority: { type: 'number' }, listId: { type: ['string', 'null'] }, starred: { type: 'boolean' }, archived: { type: 'boolean' }, assignees: { type: 'array', items: { type: 'string' } }, spaceId: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'complete_task',
    description: 'Mark a task as done by id. Optional spaceId.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, spaceId: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'delete_task',
    description: 'Delete a task by id. Optional spaceId.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, spaceId: { type: 'string' } }, required: ['id'] },
  },
  { name: 'list_lists', description: 'List task lists (name and id). Optional spaceId.', inputSchema: { type: 'object', properties: { spaceId: { type: 'string' } } } },
  { name: 'list_spaces', description: 'List team spaces you are a member of.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'import_drive_file',
    description: 'Attach a public Google Drive file (anyone with the link can view) to a task. Fields: taskId, url, spaceId.',
    inputSchema: { type: 'object', properties: { taskId: { type: 'string' }, url: { type: 'string' }, spaceId: { type: 'string' } }, required: ['taskId', 'url'] },
  },
]

type TaskLike = Json & { id: string; title: string; done: boolean; archived?: boolean; assignees?: string[]; tags?: string[] }

function publicTask(t: TaskLike) {
  return {
    id: t.id,
    title: t.title,
    done: t.done === true,
    due: t.due ?? null,
    priority: t.priority ?? 0,
    listId: t.listId ?? null,
    starred: t.starred === true,
    archived: t.archived === true,
    assignees: Array.isArray(t.assignees) ? t.assignees : [],
    tags: Array.isArray(t.tags) ? t.tags : [],
    notes: typeof t.notes === 'string' ? t.notes.slice(0, 2000) : '',
  }
}

function cleanNameList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 10)
}

function newTaskJson(args: Json, lists: Json[]): TaskLike {
  const now = Date.now()
  const due = typeof args.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.due) ? args.due : null
  const listId = typeof args.listId === 'string' && lists.some((l) => l.id === args.listId) ? args.listId : null
  const priority = typeof args.priority === 'number' && [0, 1, 2, 3].includes(args.priority) ? args.priority : 0
  return {
    id: randomToken().slice(0, 12),
    title: String(args.title ?? '').trim().slice(0, 200),
    notes: typeof args.notes === 'string' ? args.notes.slice(0, 20000) : '',
    done: false,
    starred: false,
    due,
    listId,
    priority,
    tags: [],
    subtasks: [],
    repeat: null,
    remindAt: null,
    order: now,
    nextId: null,
    blockedBy: [],
    links: [],
    comments: [],
    archived: false,
    attachments: [],
    custom: {},
    assignees: cleanNameList(args.assignees) ?? [],
    votes: [],
    activity: [],
    createdAt: now,
    completedAt: null,
  }
}

export async function callTool(db: D1Database, userId: string, name: string, args: Json): Promise<unknown> {
  if (name === 'list_spaces') return await listSpaces(db, userId)
  const spaceId = typeof args.spaceId === 'string' && args.spaceId ? args.spaceId : undefined
  if (name === 'import_drive_file') {
    const taskId = String(args.taskId ?? '')
    const url = String(args.url ?? '')
    const target = await loadTarget(db, userId, spaceId)
    if (!canWrite(target.role)) throw new Error('You cannot change tasks in this team space.')
    const file = await importDriveFile(db, userId, url, spaceId)
    const tasks = target.data.tasks as TaskLike[]
    const task = tasks.find((t) => t.id === taskId)
    if (!task) throw new Error('Task not found.')
    const list = Array.isArray(task.attachments) ? (task.attachments as Json[]) : []
    list.push({ id: file.id, name: file.name, type: file.type, data: '', size: file.size, remote: true })
    task.attachments = list.slice(0, 5)
    await target.save(target.data)
    return { taskId, attachment: file }
  }
  const target = await loadTarget(db, userId, spaceId)
  const tasks = target.data.tasks as TaskLike[]
  const lists = target.data.lists as Json[]
  const write = () => {
    if (!canWrite(target.role)) throw new Error('You can only read this team space.')
  }
  switch (name) {
    case 'list_tasks': {
      const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50))
      const items = tasks
        .filter((t) => (t.archived === true) === false)
        .filter((t) => (typeof args.done === 'boolean' ? (t.done === true) === args.done : true))
        .filter((t) => (typeof args.listId === 'string' ? (args.listId === 'inbox' ? t.listId == null : t.listId === args.listId) : true))
        .filter((t) => (!q ? true : `${t.title} ${typeof t.notes === 'string' ? t.notes : ''}`.toLowerCase().includes(q)))
        .slice(0, limit)
      return items.map(publicTask)
    }
    case 'get_task': {
      const t = tasks.find((x) => x.id === String(args.id ?? ''))
      if (!t) throw new Error('Task not found.')
      return t
    }
    case 'create_task': {
      write()
      const task = newTaskJson(args, lists)
      if (!task.title) throw new Error('Title is required.')
      tasks.push(task)
      await target.save(target.data)
      return publicTask(task)
    }
    case 'update_task': {
      write()
      const t = tasks.find((x) => x.id === String(args.id ?? ''))
      if (!t) throw new Error('Task not found.')
      if (typeof args.title === 'string' && args.title.trim()) t.title = args.title.trim().slice(0, 200)
      if (typeof args.notes === 'string') t.notes = args.notes.slice(0, 20000)
      if (args.due === null || (typeof args.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.due))) t.due = args.due
      if (typeof args.priority === 'number' && [0, 1, 2, 3].includes(args.priority)) t.priority = args.priority
      if (args.listId === null || (typeof args.listId === 'string' && lists.some((l) => l.id === args.listId))) t.listId = args.listId
      if (typeof args.starred === 'boolean') t.starred = args.starred
      if (typeof args.archived === 'boolean') t.archived = args.archived
      const assignees = cleanNameList(args.assignees)
      if (assignees) t.assignees = assignees
      await target.save(target.data)
      return publicTask(t)
    }
    case 'complete_task': {
      write()
      const t = tasks.find((x) => x.id === String(args.id ?? ''))
      if (!t) throw new Error('Task not found.')
      t.done = true
      t.completedAt = Date.now()
      await target.save(target.data)
      return publicTask(t)
    }
    case 'delete_task': {
      write()
      const idx = tasks.findIndex((x) => x.id === String(args.id ?? ''))
      if (idx < 0) throw new Error('Task not found.')
      tasks.splice(idx, 1)
      await target.save(target.data)
      return { ok: true }
    }
    case 'list_lists':
      return lists.map((l) => ({ id: l.id, name: l.name }))
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}

export async function handleMcp(db: D1Database, token: string | undefined, body: Json): Promise<{ status: number; payload?: Json }> {
  const userId = await mcpUser(db, token)
  if (!userId) return { status: 401, payload: { error: 'Unauthorized. Use an MCP token from Nudge Settings.' } }
  const id = body.id
  const method = typeof body.method === 'string' ? body.method : ''
  const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Json
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) return { status: 202 }
  if (method === 'initialize') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'nudge', version: '0.3.10' },
        },
      },
    }
  }
  if (method === 'tools/list') return { status: 200, payload: { jsonrpc: '2.0', id, result: { tools: TOOLS } } }
  if (method === 'tools/call') {
    const name = typeof params.name === 'string' ? params.name : ''
    const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Json
    try {
      const out = await callTool(db, userId, name, args)
      return { status: 200, payload: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } } }
    } catch (e) {
      return {
        status: 200,
        payload: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: e instanceof Error ? e.message : 'Tool failed.' }], isError: true } },
      }
    }
  }
  return { status: 200, payload: { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } } }
}

/** Parse a Google Drive link and return the file id. */
export function driveFileId(url: string): string | null {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  if (!/(^|\.)(drive|docs)\.google\.com$/i.test(u.hostname)) return null
  const m = /\/(?:file\/)?d\/([A-Za-z0-9_-]{10,})/.exec(u.pathname) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(u.search)
  return m ? m[1] : null
}

export async function importDriveFile(
  db: D1Database,
  userId: string,
  url: string,
  spaceId?: string,
): Promise<{ id: string; name: string; type: string; size: number }> {
  const id = driveFileId(url)
  if (!id) throw new Error('Paste a Google Drive file link.')
  if (spaceId) {
    await ensureSpacesSchema(db)
    const role = await memberRole(db, spaceId, userId)
    if (!role || role === 'viewer') throw new Error('You cannot add files in this team space.')
  }
  const res = await fetch(`https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`, {
    redirect: 'follow',
  })
  if (!res.ok) throw new Error('Could not open that Drive file. Make it viewable by anyone with the link.')
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim()
  if (/text\/html/i.test(type)) throw new Error('That Drive file is private. Set sharing to "Anyone with the link".')
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length === 0) throw new Error('That Drive file is empty.')
  if (bytes.length > MAX_FILE_BYTES) throw new Error('File is larger than 30 MB.')
  const cd = res.headers.get('content-disposition') ?? ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)
  const plain = /filename="?([^";]+)"?/i.exec(cd)
  let name = `drive-${id.slice(0, 8)}`
  try {
    if (star) name = decodeURIComponent(star[1])
    else if (plain) name = plain[1]
  } catch {
    /* keep default name */
  }
  await ensureFilesSchema(db)
  const saved = await saveFile(db, userId, spaceId ?? null, name.slice(0, 120), type || 'application/octet-stream', bytes)
  return { id: saved.id, name: saved.name, type: saved.type, size: saved.size }
}
