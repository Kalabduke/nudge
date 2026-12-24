import { useEffect, useMemo, useReducer } from 'react'

import {
  LEGACY_STORAGE_KEY,
  LIST_ICON_IDS,
  LIST_TONES,
  SCENES,
  SEED_TASKS,
  STORAGE_KEY,
  type ListIconId,
  type Priority,
  type SceneId,
  type SmartListId,
  type Tone,
} from '../data'
import { addDays, addInterval, bucketOf, daysFromToday, toKey, todayKey, type RepeatUnit } from '../lib/dates'

export type Subtask = { id: string; title: string; done: boolean }
export type TaskComment = { id: string; text: string; at: number }
export type TaskAttachment = { id: string; name: string; type: string; data: string; size: number; remote?: boolean }
/** One line in a task's history: what changed and when. */
export type TaskActivity = { id: string; text: string; at: number }
/** One entry in the workspace audit log. */
export type AuditEntry = { id: string; text: string; at: number }
/** Optional app lock: SHA-256 hex of the PIN, or null when no PIN is set. */
export type Security = { pinHash: string | null }
/** A named set of filter values: date, tags and search text. */
export type SavedFilter = { id: string; name: string; date: string | null; tags: string[]; query: string }
export const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024
export type CustomFieldType = 'text' | 'number' | 'date' | 'checkbox'
export type CustomField = { id: string; name: string; type: CustomFieldType }
export type CustomValue = string | number | boolean
export type RuleTrigger = 'create' | 'complete' | 'move'
export type RuleAction = 'addTag' | 'moveList' | 'star' | 'archive' | 'dueToday' | 'dueTomorrow'
/** A simple automation: when a task is created or completed, change it. */
export type Rule = { id: string; trigger: RuleTrigger; action: RuleAction; value: string }
const FIELD_TYPES: CustomFieldType[] = ['text', 'number', 'date', 'checkbox']
const DATA_URL_RE = /^data:[\w.+-]+\/[\w.+-]+(;[\w=.-]+)*,/i

/** Repeat every `every` days, weeks or months. Daily = { 1, 'day' }. */
export type Repeat = { every: number; unit: RepeatUnit }

export type Task = {
  id: string
  title: string
  notes: string
  done: boolean
  starred: boolean
  /** Local calendar day `YYYY-MM-DD`, or null for no date. */
  due: string | null
  /** User list id, or null for the Inbox. */
  listId: string | null
  priority: Priority
  /** Tag ids. */
  tags: string[]
  subtasks: Subtask[]
  repeat: Repeat | null
  /** When to remind, as epoch milliseconds, or null for no reminder. */
  remindAt: number | null
  /** Per-user reminders: user name -> epoch ms. Used when a non-owner sets a reminder. */
  personalReminders: Record<string, number>
  /** Manual sort key inside a date group (drag to reorder). */
  order: number
  /** For a completed repeating task: the id of the next occurrence it created. */
  nextId: string | null
  /** Task ids that must finish before this one can be completed. */
  blockedBy: string[]
  /** Links attached to the task. */
  links: string[]
  /** Comments left on the task. */
  comments: TaskComment[]
  /** Hidden from normal views until restored. */
  archived: boolean
  /** Files attached to the task, stored as data URLs. */
  attachments: TaskAttachment[]
  /** Values for custom fields, keyed by field id. */
  custom: Record<string, CustomValue>
  /** Team space that can see this task, or null for a private task. */
  teamId: string | null
  /** Names of people assigned to the task. */
  assignees: string[]
  /** Names of people this task is shared with (individual sharing). */
  sharedWith: string[]
  /** Edits suggested by editors, waiting for the owner's approval. */
  suggestions: { id: string; author: string; title?: string; notes?: string; priority?: number; due?: string | null; repeat?: Repeat | null; teamId?: string | null; assignees?: string[]; sharedWith?: string[]; createdAt: number }[]
  /** Recent changes to the task, newest last. */
  activity: TaskActivity[]
  createdAt: number
  completedAt: number | null
}

export type TaskList = { id: string; name: string; tone: Tone; icon: ListIconId; pinned: boolean }
export type Tag = { id: string; name: string; tone: Tone }
/** A reusable task shape: title, notes, priority, tags and subtasks. */
export type Template = { id: string; name: string; title: string; notes: string; priority: Priority; tags: string[]; subtasks: Subtask[] }
export type FontChoice = 'nunito' | 'inter' | 'lora' | 'manrope' | 'dm' | 'poppins' | 'grotesk' | 'fraunces'
export type AccentChoice =
  | 'blue'
  | 'violet'
  | 'indigo'
  | 'sky'
  | 'teal'
  | 'mint'
  | 'green'
  | 'lime'
  | 'amber'
  | 'orange'
  | 'rose'
  | 'plum'
export type CalendarChoice = 'gregory' | 'ethiopic'
export type ThemeChoice = 'light' | 'dark' | 'system'
export type TaskSort = 'smart' | 'priority' | 'title'
export type TaskLayout = 'list' | 'board' | 'calendar' | 'timeline'

export type Prefs = {
  scene: SceneId
  font: FontChoice
  accent: AccentChoice
  calendar: CalendarChoice
  /** `photo` shows the picture saved on this device instead of a scene. */
  background: 'scene' | 'photo'
  /** Light or dark surfaces; `system` follows the device setting. */
  theme: ThemeChoice
  /** How open tasks are ordered inside their date groups. */
  sort: TaskSort
  /** How the main area shows tasks. */
  layout: TaskLayout
  /** Completed tasks older than this many days can be cleaned up; 0 means keep forever. */
  retentionDays: number
}

/** What the main area shows: a smart list or one of the user's lists. */
export type View = { kind: 'smart'; id: SmartListId } | { kind: 'list'; id: string }

export type State = { tasks: Task[]; lists: TaskList[]; tags: Tag[]; templates?: Template[]; savedFilters?: SavedFilter[]; fields?: CustomField[]; rules?: Rule[]; security?: Security; audit?: AuditEntry[]; prefs: Prefs; fired?: string[] }

type Action =
  | { type: 'add'; task: Task }
  | { type: 'update'; id: string; patch: Partial<Task> }
  | { type: 'toggle'; id: string }
  | { type: 'remove'; id: string }
  | { type: 'removeMany'; ids: string[] }
  | { type: 'restore'; tasks: Task[] }
  | { type: 'addList'; list: TaskList }
  | { type: 'updateList'; id: string; patch: Partial<TaskList> }
  | { type: 'removeList'; id: string }
  | { type: 'addTag'; tag: Tag }
  | { type: 'updateTag'; id: string; patch: Partial<Tag> }
  | { type: 'removeTag'; id: string }
  | { type: 'addTemplate'; template: Template }
  | { type: 'removeTemplate'; id: string }
  | { type: 'addSavedFilter'; filter: SavedFilter }
  | { type: 'removeSavedFilter'; id: string }
  | { type: 'addField'; field: CustomField }
  | { type: 'removeField'; id: string }
  | { type: 'addRule'; rule: Rule }
  | { type: 'removeRule'; id: string }
  | { type: 'setPin'; pinHash: string | null }
  | { type: 'clearAudit' }
  | { type: 'prefs'; patch: Partial<Prefs> }
  | { type: 'markFired'; keys: string[] }
  | { type: 'replace'; state: State }

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export const DEFAULT_PREFS: Prefs = {
  scene: SCENES[0].id,
  background: 'scene',
  font: 'nunito',
  accent: 'blue',
  calendar: 'gregory',
  theme: 'system',
  sort: 'smart',
  layout: 'list',
  retentionDays: 0,
}

const FONT_SET = new Set<FontChoice>(['nunito', 'inter', 'lora', 'manrope', 'dm', 'poppins', 'grotesk', 'fraunces'])
const ACCENT_SET = new Set<AccentChoice>([
  'blue',
  'violet',
  'indigo',
  'sky',
  'teal',
  'mint',
  'green',
  'lime',
  'amber',
  'orange',
  'rose',
  'plum',
])

const TONE_SET = new Set<Tone>(['inbox', 'today', 'upcoming', 'starred', 'teal', 'rose', 'green', 'slate'])
const SCENE_SET = new Set<SceneId>(SCENES.map((s) => s.id))
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function newTask(title: string, defaults: Partial<Task> = {}): Task {
  const now = Date.now()
  return {
    id: uid(),
    title,
    notes: '',
    done: false,
    starred: false,
    due: null,
    listId: null,
    priority: 0,
    tags: [],
    subtasks: [],
    repeat: null,
    remindAt: null,
    personalReminders: {},
    order: now,
    nextId: null,
    blockedBy: [],
    links: [],
    comments: [],
    archived: false,
    attachments: [],
    custom: {},
    teamId: null,
    assignees: [],
    sharedWith: [],
    suggestions: [],
    activity: [],
    createdAt: now,
    completedAt: null,
    ...defaults,
  }
}

export function seedState(): State {
  const now = Date.now()
  return {
    lists: [],
    tags: [],
    prefs: { ...DEFAULT_PREFS },
    tasks: SEED_TASKS.map((t, i) =>
      newTask(t.title, { notes: t.notes, starred: t.starred, createdAt: now + i, order: now + i }),
    ),
  }
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

function normalizeTask(raw: unknown, i: number): Task | null {
  const t = obj(raw)
  const title = str(t.title).trim()
  if (!title) return null
  const createdAt = num(t.createdAt, Date.now() + i)
  const repeat = obj(t.repeat)
  const unit = repeat.unit
  return {
    id: str(t.id) || uid(),
    title: title.slice(0, 200),
    notes: str(t.notes),
    done: t.done === true,
    starred: t.starred === true,
    due: typeof t.due === 'string' && DATE_RE.test(t.due) ? t.due : null,
    listId: typeof t.listId === 'string' ? t.listId : null,
    priority: ([0, 1, 2, 3].includes(t.priority as number) ? t.priority : 0) as Priority,
    tags: Array.isArray(t.tags) ? t.tags.filter((x): x is string => typeof x === 'string') : [],
    subtasks: Array.isArray(t.subtasks)
      ? t.subtasks
          .map((s) => obj(s))
          .filter((s) => str(s.title).trim())
          .map((s) => ({ id: str(s.id) || uid(), title: str(s.title).trim(), done: s.done === true }))
      : [],
    repeat:
      unit === 'day' || unit === 'week' || unit === 'month'
        ? { unit, every: Math.min(365, Math.max(1, Math.round(num(repeat.every, 1)))) }
        : null,
    remindAt: typeof t.remindAt === 'number' && Number.isFinite(t.remindAt) ? t.remindAt : null,
    personalReminders: t.personalReminders && typeof t.personalReminders === 'object' && !Array.isArray(t.personalReminders) ? (t.personalReminders as Record<string, number>) : {},
    order: num(t.order, createdAt),
    nextId: typeof t.nextId === 'string' ? t.nextId : null,
    blockedBy: Array.isArray(t.blockedBy) ? [...new Set(t.blockedBy.filter((x): x is string => typeof x === 'string'))] : [],
    links: Array.isArray(t.links)
      ? [...new Set(t.links.filter((x): x is string => typeof x === 'string' && /^https?:\/\//i.test(x)).map((x) => x.slice(0, 1000)))]
      : [],
    comments: Array.isArray(t.comments)
      ? t.comments
          .map((x) => obj(x))
          .filter((x) => str(x.text).trim())
          .map((x) => ({ id: str(x.id) || uid(), text: str(x.text).trim().slice(0, 500), at: num(x.at, Date.now()) }))
      : [],
    archived: t.archived === true,
    teamId: typeof t.teamId === 'string' && t.teamId ? t.teamId : null,
    assignees: Array.isArray(t.assignees) ? [...new Set(t.assignees.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 10) : [],
    sharedWith: Array.isArray(t.sharedWith) ? [...new Set(t.sharedWith.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 50) : [],
    suggestions: Array.isArray(t.suggestions)
      ? t.suggestions
          .filter((x): x is { id: string; author: string; title: string; notes: string; createdAt: number } => !!x && typeof x.id === 'string')
          .slice(0, 20)
      : [],
    custom: t.custom && typeof t.custom === 'object' && !Array.isArray(t.custom) ? (t.custom as Record<string, CustomValue>) : {},
    activity: Array.isArray(t.activity)
      ? t.activity
          .map((x) => obj(x))
          .filter((x) => str(x.text).trim())
          .map((x) => ({ id: str(x.id) || uid(), text: str(x.text).trim().slice(0, 200), at: num(x.at, Date.now()) }))
          .slice(-50)
      : [],
    attachments: Array.isArray(t.attachments)
      ? t.attachments
          .map((x) => obj(x))
          .filter((x) => str(x.name).trim() && typeof x.data === 'string' && (x.data === '' || (DATA_URL_RE.test(x.data) && x.data.length <= 3_000_000)))
          .slice(0, 5)
          .map((x) => ({
            id: str(x.id) || uid(),
            name: str(x.name).trim().slice(0, 120),
            type: str(x.type, 'application/octet-stream').slice(0, 100),
            data: str(x.data),
            size: Math.max(0, Math.round(num(x.size, 0))),
            ...(x.remote === true ? { remote: true } : {}),
          }))
      : [],
    createdAt,
    completedAt: t.done === true ? num(t.completedAt, Date.now()) : null,
  }
}

/**
 * Turn anything (a saved state, an older version, an imported file) into a
 * valid State. Throws when it does not look like Nudge data at all.
 */
export function normalizeState(raw: unknown): State {
  const s = obj(raw)
  if (!Array.isArray(s.tasks) || !Array.isArray(s.lists)) throw new Error('Not a Nudge export: missing tasks or lists.')
  const lists: TaskList[] = s.lists
    .map((x) => obj(x))
    .filter((l) => str(l.id) && str(l.name).trim())
    .map((l, i) => ({
      id: str(l.id),
      name: str(l.name).trim().slice(0, 40),
      tone: TONE_SET.has(l.tone as Tone) ? (l.tone as Tone) : LIST_TONES[i % LIST_TONES.length],
      icon: (LIST_ICON_IDS as readonly string[]).includes(l.icon as string) ? (l.icon as ListIconId) : 'list',
      pinned: l.pinned === true,
    }))
  const tags: Tag[] = (Array.isArray(s.tags) ? s.tags : [])
    .map((x) => obj(x))
    .filter((t) => str(t.id) && str(t.name).trim())
    .map((t, i) => ({
      id: str(t.id),
      name: str(t.name).trim().slice(0, 24),
      tone: TONE_SET.has(t.tone as Tone) ? (t.tone as Tone) : LIST_TONES[i % LIST_TONES.length],
    }))
  const listIds = new Set(lists.map((l) => l.id))
  const tagIds = new Set(tags.map((t) => t.id))
  const fields: CustomField[] = (Array.isArray(s.fields) ? s.fields : [])
    .map((x) => obj(x))
    .filter((f) => str(f.id) && str(f.name).trim())
    .map((f) => ({
      id: str(f.id),
      name: str(f.name).trim().slice(0, 30),
      type: FIELD_TYPES.includes(f.type as CustomFieldType) ? (f.type as CustomFieldType) : 'text',
    }))
    .slice(0, 20)
  const fieldIds = new Set(fields.map((f) => f.id))
  const parsedTasks = s.tasks.map(normalizeTask).filter((t): t is Task => t !== null)
  const taskIds = new Set(parsedTasks.map((t) => t.id))
  const tasks = parsedTasks.map((t) => ({
    ...t,
    // Older builds shipped a long how-to inside the welcome task's notes.
    notes: t.notes.startsWith('This is the task drawer.') ? '' : t.notes,
    listId: t.listId && listIds.has(t.listId) ? t.listId : null,
    tags: t.tags.filter((id) => tagIds.has(id)),
    blockedBy: t.blockedBy.filter((id) => id !== t.id && taskIds.has(id)),
    custom: Object.fromEntries(
      Object.entries(t.custom).filter(([id, v]) => {
        if (!fieldIds.has(id)) return false
        const type = fields.find((f) => f.id === id)!.type
        if (type === 'checkbox') return typeof v === 'boolean'
        if (type === 'number') return typeof v === 'number' && Number.isFinite(v)
        if (type === 'date') return typeof v === 'string' && DATE_RE.test(v)
        return typeof v === 'string' && v.length <= 500
      }),
    ),
  }))
  const templates: Template[] = (Array.isArray(s.templates) ? s.templates : [])
    .map((x) => obj(x))
    .map((t) => ({
      id: str(t.id) || uid(),
      name: str(t.name).trim().slice(0, 60),
      title: str(t.title).trim().slice(0, 200),
      notes: str(t.notes),
      priority: ([0, 1, 2, 3].includes(t.priority as number) ? t.priority : 0) as Priority,
      tags: Array.isArray(t.tags) ? t.tags.filter((x): x is string => typeof x === 'string' && tagIds.has(x)) : [],
      subtasks: Array.isArray(t.subtasks)
        ? t.subtasks
            .map((x) => obj(x))
            .filter((x) => str(x.title).trim())
            .map((x) => ({ id: str(x.id) || uid(), title: str(x.title).trim(), done: false }))
        : [],
    }))
    .filter((t) => t.title)
  const savedFilters: SavedFilter[] = (Array.isArray(s.savedFilters) ? s.savedFilters : [])
    .map((x) => obj(x))
    .map((f) => ({
      id: str(f.id) || uid(),
      name: str(f.name).trim().slice(0, 40),
      date: typeof f.date === 'string' && ['today', 'tomorrow', 'week', 'later', 'none'].includes(f.date) ? f.date : null,
      tags: Array.isArray(f.tags) ? f.tags.filter((x): x is string => typeof x === 'string' && tagIds.has(x)) : [],
      query: str(f.query).slice(0, 100),
    }))
    .filter((f) => f.name && (f.date || f.tags.length || f.query))
    .slice(0, 30)
  const rules: Rule[] = (Array.isArray(s.rules) ? s.rules : [])
    .map((x) => obj(x))
    .filter((r) => r.trigger === 'create' || r.trigger === 'complete')
    .map((r) => {
      const trigger = r.trigger as RuleTrigger
      const action: RuleAction = r.action === 'moveList' || r.action === 'star' || r.action === 'archive' ? r.action : 'addTag'
      const raw = str(r.value)
      const value = action === 'addTag' ? (tagIds.has(raw) ? raw : '') : action === 'moveList' ? (raw === '' || listIds.has(raw) ? raw : '') : ''
      return { id: str(r.id) || uid(), trigger, action, value }
    })
    .filter((r) => (r.action !== 'addTag' || r.value !== '') && (r.action !== 'moveList' || r.value === '' || listIds.has(r.value)))
    .slice(0, 30)
  const prefs = obj(s.prefs)
  const securityRaw = obj(s.security)
  const pinHash = typeof securityRaw.pinHash === 'string' && /^[0-9a-f]{64}$/.test(securityRaw.pinHash) ? securityRaw.pinHash : null
  const audit: AuditEntry[] = (Array.isArray(s.audit) ? s.audit : [])
    .map((x) => obj(x))
    .filter((x) => str(x.text).trim())
    .map((x) => ({ id: str(x.id) || uid(), text: str(x.text).trim().slice(0, 200), at: num(x.at, Date.now()) }))
    .slice(-200)
  const fired = Array.isArray(s.fired)
    ? [...new Set(s.fired.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 120))].slice(-200)
    : []
  return {
    tasks,
    lists,
    tags,
    ...(templates.length ? { templates } : {}),
    ...(savedFilters.length ? { savedFilters } : {}),
    ...(fields.length ? { fields } : {}),
    ...(rules.length ? { rules } : {}),
    ...(pinHash ? { security: { pinHash } } : {}),
    ...(audit.length ? { audit } : {}),
    prefs: {
      scene: SCENE_SET.has(prefs.scene as SceneId) ? (prefs.scene as SceneId) : SCENES[0].id,
      background: prefs.background === 'photo' ? 'photo' : 'scene',
      font: FONT_SET.has(prefs.font as FontChoice) ? (prefs.font as FontChoice) : 'nunito',
      accent: ACCENT_SET.has(prefs.accent as AccentChoice) ? (prefs.accent as AccentChoice) : 'blue',
      calendar: prefs.calendar === 'ethiopic' ? 'ethiopic' : 'gregory',
      theme: prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system',
      sort: prefs.sort === 'priority' || prefs.sort === 'title' ? prefs.sort : 'smart',
      layout: prefs.layout === 'board' || prefs.layout === 'calendar' || prefs.layout === 'timeline' ? prefs.layout : 'list',
      retentionDays: prefs.retentionDays === 7 || prefs.retentionDays === 30 || prefs.retentionDays === 90 ? prefs.retentionDays : 0,
    },
    ...(fired.length ? { fired } : {}),
  }
}

function load(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY)
    if (!raw) return seedState()
    return normalizeState(JSON.parse(raw))
  } catch {
    return seedState()
  }
}

/** The due date of the next occurrence: one step on, then onwards until it is in the future. */
export function nextDue(task: Task): string {
  const r = task.repeat!
  let next = addInterval(task.due ?? todayKey(), r.every, r.unit)
  let guard = 0
  while (daysFromToday(next) <= 0 && guard++ < 1000) next = addInterval(next, r.every, r.unit)
  return next
}

/**
 * The reminder of the next occurrence. It keeps the same distance from the due
 * day, so "the day before at 18:00" stays the day before at 18:00.
 */
function carryReminder(task: Task, nextDay: string): number | null {
  if (task.remindAt === null || !task.due) return null
  const dueAt = new Date(`${task.due}T00:00:00`).getTime()
  const offset = task.remindAt - dueAt
  return new Date(`${nextDay}T00:00:00`).getTime() + offset
}

/** Apply the matching automation rules to one task. Unknown targets are skipped. */
export function applyRules(rules: Rule[], task: Task, trigger: RuleTrigger, state: Pick<State, 'tags' | 'lists'>): Task {
  let out = task
  for (const r of rules) {
    if (r.trigger !== trigger) continue
    if (r.action === 'addTag' && state.tags.some((t) => t.id === r.value) && !out.tags.includes(r.value)) {
      out = { ...out, tags: [...out.tags, r.value] }
    } else if (r.action === 'moveList' && (r.value === '' || state.lists.some((l) => l.id === r.value))) {
      out = { ...out, listId: r.value || null }
    } else if (r.action === 'star') {
      out = { ...out, starred: true }
    } else if (r.action === 'archive') {
      out = { ...out, archived: true }
    } else if (r.action === 'dueToday') {
      out = { ...out, due: todayKey() }
    } else if (r.action === 'dueTomorrow') {
      out = { ...out, due: addDays(todayKey(), 1) }
    }
  }
  return out
}

/** Short history line for a task change, or null when the change is not worth a line. */
function activityText(task: Task, patch: Partial<Task>): string | null {
  if (patch.done !== undefined && patch.done !== task.done) return patch.done ? 'Completed' : 'Reopened'
  if (patch.archived !== undefined && patch.archived !== task.archived) return patch.archived ? 'Archived' : 'Restored from archive'
  if (patch.due !== undefined && patch.due !== task.due) return patch.due ? `Due date set to ${patch.due}` : 'Due date cleared'
  if (patch.listId !== undefined && patch.listId !== task.listId) return patch.listId ? 'Moved to another list' : 'Moved to Inbox'
  if (patch.priority !== undefined && patch.priority !== task.priority) return `Priority set to ${patch.priority}`
  if (patch.starred !== undefined && patch.starred !== task.starred) return patch.starred ? 'Starred' : 'Unstarred'
  if (patch.title !== undefined && patch.title !== task.title) return 'Title changed'
  return null
}

/** SHA-256 hex of a PIN, for the app lock. */
export async function hashPin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`nudge-pin:${pin}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function appendAudit(state: State, text: string): State {
  return { ...state, audit: [...(state.audit ?? []), { id: uid(), text, at: Date.now() }].slice(-200) }
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'add': {
      const base = applyRules(state.rules ?? [], action.task, 'create', state)
      const task: Task = { ...base, activity: [...base.activity, { id: uid(), text: 'Created', at: Date.now() }].slice(-50) }
      return appendAudit({ ...state, tasks: [...state.tasks, task] }, `Added task “${task.title}”`)
    }
    case 'update':
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id !== action.id) return t
          const text = activityText(t, action.patch)
          let next = { ...t, ...action.patch }
          if (action.patch.listId !== undefined && action.patch.listId !== t.listId) {
            next = applyRules(state.rules ?? [], next, 'move', state)
          }
          if (!text) return next
          return { ...next, activity: [...t.activity, { id: uid(), text, at: Date.now() }].slice(-50) }
        }),
      }
    case 'toggle': {
      const task = state.tasks.find((t) => t.id === action.id)
      if (!task) return state
      if (task.done) {
        // Un-completing a repeating task takes back the occurrence it spawned (if untouched).
        const spawned = task.nextId ? state.tasks.find((t) => t.id === task.nextId) : null
        const drop = spawned && !spawned.done ? spawned.id : null
        const reopened: State = {
          ...state,
          tasks: state.tasks
            .filter((t) => t.id !== drop)
            .map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    done: false,
                    completedAt: null,
                    nextId: null,
                    activity: [...t.activity, { id: uid(), text: 'Reopened', at: Date.now() }].slice(-50),
                  }
                : t,
            ),
        }
        return appendAudit(reopened, `Reopened “${task.title}”`)
      }
      const now = Date.now()
      if (task.repeat) {
        const nextDay = nextDue(task)
        const next = newTask(task.title, {
          notes: task.notes,
          starred: task.starred,
          listId: task.listId,
          priority: task.priority,
          tags: task.tags,
          repeat: task.repeat,
          subtasks: task.subtasks.map((s) => ({ ...s, id: uid(), done: false })),
          due: nextDay,
          remindAt: carryReminder(task, nextDay),
          links: task.links,
          order: task.order,
        })
        const doneBase = applyRules(
          state.rules ?? [],
          { ...task, done: true, completedAt: now, nextId: next.id, remindAt: null },
          'complete',
          state,
        )
        const doneTask: Task = {
          ...doneBase,
          activity: [...doneBase.activity, { id: uid(), text: 'Completed', at: now }].slice(-50),
        }
        return appendAudit(
          { ...state, tasks: [...state.tasks.map((t) => (t.id === task.id ? doneTask : t)), next] },
          `Completed “${task.title}”`,
        )
      }
      const doneBase = applyRules(state.rules ?? [], { ...task, done: true, completedAt: now }, 'complete', state)
      const doneTask: Task = {
        ...doneBase,
        activity: [...doneBase.activity, { id: uid(), text: 'Completed', at: now }].slice(-50),
      }
      return appendAudit(
        { ...state, tasks: state.tasks.map((t) => (t.id === task.id ? doneTask : t)) },
        `Completed “${task.title}”`,
      )
    }
    case 'remove': {
      const drop = new Set([action.id])
      const title = state.tasks.find((t) => t.id === action.id)?.title ?? ''
      return appendAudit(
        {
          ...state,
          tasks: state.tasks
            .filter((t) => !drop.has(t.id))
            .map((t) => (t.blockedBy.some((x) => drop.has(x)) ? { ...t, blockedBy: t.blockedBy.filter((x) => !drop.has(x)) } : t)),
        },
        `Deleted task “${title}”`,
      )
    }
    case 'removeMany': {
      const ids = new Set(action.ids)
      return appendAudit(
        {
          ...state,
          tasks: state.tasks
            .filter((t) => !ids.has(t.id))
            .map((t) => (t.blockedBy.some((x) => ids.has(x)) ? { ...t, blockedBy: t.blockedBy.filter((x) => !ids.has(x)) } : t)),
        },
        `Deleted ${action.ids.length} ${action.ids.length === 1 ? 'task' : 'tasks'}`,
      )
    }
    case 'restore': {
      const have = new Set(state.tasks.map((t) => t.id))
      return { ...state, tasks: [...state.tasks, ...action.tasks.filter((t) => !have.has(t.id))] }
    }
    case 'addList':
      return appendAudit({ ...state, lists: [...state.lists, action.list] }, `Added list “${action.list.name}”`)
    case 'updateList':
      return {
        ...state,
        lists: state.lists.map((l) => (l.id === action.id ? { ...l, ...action.patch } : l)),
      }
    case 'removeList':
      return {
        ...state,
        lists: state.lists.filter((l) => l.id !== action.id),
        tasks: state.tasks.map((t) => (t.listId === action.id ? { ...t, listId: null } : t)),
      }
    case 'addTag':
      return { ...state, tags: [...state.tags, action.tag] }
    case 'updateTag':
      return { ...state, tags: state.tags.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)) }
    case 'removeTag':
      return {
        ...state,
        tags: state.tags.filter((t) => t.id !== action.id),
        tasks: state.tasks.map((t) => (t.tags.includes(action.id) ? { ...t, tags: t.tags.filter((x) => x !== action.id) } : t)),
      }
    case 'addTemplate':
      return appendAudit({ ...state, templates: [...(state.templates ?? []), action.template] }, `Saved template “${action.template.name}”`)
    case 'removeTemplate':
      return { ...state, templates: (state.templates ?? []).filter((t) => t.id !== action.id) }
    case 'addSavedFilter':
      return { ...state, savedFilters: [...(state.savedFilters ?? []), action.filter].slice(-30) }
    case 'removeSavedFilter':
      return { ...state, savedFilters: (state.savedFilters ?? []).filter((f) => f.id !== action.id) }
    case 'addField':
      return { ...state, fields: [...(state.fields ?? []), action.field].slice(0, 20) }
    case 'removeField':
      return {
        ...state,
        fields: (state.fields ?? []).filter((f) => f.id !== action.id),
        tasks: state.tasks.map((t) => {
          if (!(action.id in t.custom)) return t
          const custom = { ...t.custom }
          delete custom[action.id]
          return { ...t, custom }
        }),
      }
    case 'addRule':
      return { ...state, rules: [...(state.rules ?? []), action.rule].slice(0, 30) }
    case 'removeRule':
      return { ...state, rules: (state.rules ?? []).filter((r) => r.id !== action.id) }
    case 'prefs':
      return { ...state, prefs: { ...state.prefs, ...action.patch } }
    case 'markFired': {
      const prev = state.fired ?? []
      const seen = new Set(prev)
      const added = action.keys.filter((k) => k && k.length <= 120 && !seen.has(k))
      if (!added.length) return state
      return { ...state, fired: [...prev, ...added].slice(-200) }
    }
    case 'setPin':
      return appendAudit(
        action.pinHash ? { ...state, security: { pinHash: action.pinHash } } : { ...state, security: undefined },
        action.pinHash ? 'App lock turned on' : 'App lock turned off',
      )
    case 'clearAudit':
      return { ...state, audit: [] }
    case 'replace':
      return action.state
  }
}

/** Effective schedule calendar day (`due` first, falling back to `remindAt` date). */
export function taskScheduleKey(task: Pick<Task, 'due' | 'remindAt'>): string | null {
  return task.due ?? (task.remindAt !== null ? toKey(new Date(task.remindAt)) : null)
}

/** Name used for "my" views when the user is not signed in. */
export let currentUserName = ''
export function setCurrentUserName(name: string): void {
  currentUserName = name.trim()
}
export function meName(): string {
  return currentUserName || 'Me'
}

/** True when the current user may see this task (assignee/shared rules). */
export function canSeeTask(task: Task): boolean {
  const me = meName().toLowerCase()
  if (task.assignees.length === 0 && task.sharedWith.length === 0) return true
  return task.assignees.some((a) => a.toLowerCase() === me) || task.sharedWith.some((a) => a.toLowerCase() === me)
}

/** Does `task` belong in `view`, ignoring completion? */
export function inView(task: Task, view: View): boolean {
  const isArchiveView = view.kind === 'smart' && view.id === 'archived'
  if (task.archived && !isArchiveView) return false
  if (isArchiveView) return task.archived
  if (view.kind === 'list') return task.listId === view.id
  const due = taskScheduleKey(task)
  switch (view.id) {
    case 'inbox':
      return task.listId === null
    case 'today':
      return due !== null && daysFromToday(due) <= 0
    case 'upcoming':
      return due !== null && daysFromToday(due) >= 0
    case 'starred':
      return task.starred
    case 'mine':
      return task.assignees.some((a) => a.toLowerCase() === meName().toLowerCase())
    case 'shared':
      return task.sharedWith.some((a) => a.toLowerCase() === meName().toLowerCase())
    case 'completed':
      return task.done
    case 'archived':
      return task.archived
  }
}

export function useTasky() {
  const [state, dispatch] = useReducer(reducer, undefined, load)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      /* storage full or blocked: keep working in memory */
    }
  }, [state])

  const actions = useMemo(
    () => ({
      addTask(title: string, defaults: Partial<Task>) {
        const task = newTask(title, defaults)
        dispatch({ type: 'add', task })
        return task
      },
      updateTask: (id: string, patch: Partial<Task>) => dispatch({ type: 'update', id, patch }),
      toggleTask: (id: string) => dispatch({ type: 'toggle', id }),
      removeTask: (id: string) => dispatch({ type: 'remove', id }),
      removeTasks: (ids: string[]) => dispatch({ type: 'removeMany', ids }),
      restoreTasks: (tasks: Task[]) => dispatch({ type: 'restore', tasks }),
      addList(name: string, index: number) {
        const list: TaskList = { id: uid(), name, tone: LIST_TONES[index % LIST_TONES.length], icon: 'list', pinned: false }
        dispatch({ type: 'addList', list })
        return list
      },
      updateList: (id: string, patch: Partial<TaskList>) => dispatch({ type: 'updateList', id, patch }),
      removeList: (id: string) => dispatch({ type: 'removeList', id }),
      addTag(name: string, index: number) {
        const tag: Tag = { id: uid(), name, tone: LIST_TONES[index % LIST_TONES.length] }
        dispatch({ type: 'addTag', tag })
        return tag
      },
      updateTag: (id: string, patch: Partial<Tag>) => dispatch({ type: 'updateTag', id, patch }),
      removeTag: (id: string) => dispatch({ type: 'removeTag', id }),
      addTemplate: (template: Template) => dispatch({ type: 'addTemplate', template }),
      removeTemplate: (id: string) => dispatch({ type: 'removeTemplate', id }),
      addSavedFilter: (filter: SavedFilter) => dispatch({ type: 'addSavedFilter', filter }),
      removeSavedFilter: (id: string) => dispatch({ type: 'removeSavedFilter', id }),
      addField(field: Omit<CustomField, 'id'>) {
        const full: CustomField = { ...field, id: uid() }
        dispatch({ type: 'addField', field: full })
        return full
      },
      removeField: (id: string) => dispatch({ type: 'removeField', id }),
      addRule(rule: Omit<Rule, 'id'>) {
        const full: Rule = { ...rule, id: uid() }
        dispatch({ type: 'addRule', rule: full })
        return full
      },
      removeRule: (id: string) => dispatch({ type: 'removeRule', id }),
      setPin: (pinHash: string | null) => dispatch({ type: 'setPin', pinHash }),
      clearAudit: () => dispatch({ type: 'clearAudit' }),
      setPrefs: (patch: Partial<Prefs>) => dispatch({ type: 'prefs', patch }),
      markFired: (keys: string[]) => dispatch({ type: 'markFired', keys }),
      replace: (state: State) => dispatch({ type: 'replace', state }),
      /** Back to the three sample tasks, keeping the chosen background. */
      reset: () => dispatch({ type: 'replace', state: { ...seedState(), prefs: load().prefs } }),
    }),
    [],
  )

  return { state, actions }
}

export type Actions = ReturnType<typeof useTasky>['actions']

/** Defaults a new task picks up from the view it was added in. */
export function defaultsFor(view: View): Partial<Task> {
  if (view.kind === 'list') return { listId: view.id }
  if (view.id === 'today') return { due: todayKey() }
  if (view.id === 'upcoming') return { due: addDays(todayKey(), 1) }
  if (view.id === 'starred') return { starred: true }
  return {}
}

/** What dropping a task on a sidebar entry does to it. */
export function dropPatch(task: Task, view: View): Partial<Task> | 'complete' | null {
  if (view.kind === 'list') return task.listId === view.id ? null : { listId: view.id }
  switch (view.id) {
    case 'inbox':
      return task.listId === null ? null : { listId: null }
    case 'today':
      return { due: todayKey() }
    case 'upcoming':
      return task.due && daysFromToday(task.due) > 0 ? null : { due: addDays(todayKey(), 1) }
    case 'starred':
      return task.starred ? null : { starred: true }
    case 'mine':
      return null
    case 'completed':
      return task.done ? null : 'complete'
    case 'archived':
      return task.archived ? null : { archived: true }
    default:
      return null
  }
}

export function countOpen(tasks: Task[], view: View): number {
  if (view.kind === 'smart' && view.id === 'completed') return 0
  return tasks.reduce((n, t) => (!t.done && inView(t, view) ? n + 1 : n), 0)
}

/** Sort inside a date group: by due/reminder date, then the manual order. */
export function byDueThenOrder(a: Task, b: Task): number {
  return (taskScheduleKey(a) ?? '').localeCompare(taskScheduleKey(b) ?? '') || a.order - b.order || a.createdAt - b.createdAt
}

/** Sort open tasks inside a date group. */
export function sortTasks(tasks: Task[], sort: TaskSort): Task[] {
  if (sort === 'priority') return [...tasks].sort((a, b) => b.priority - a.priority || byDueThenOrder(a, b))
  if (sort === 'title') return [...tasks].sort((a, b) => a.title.localeCompare(b.title) || byDueThenOrder(a, b))
  return [...tasks].sort(byDueThenOrder)
}

/** Short numbers for the dashboard: open, done, overdue and done in the last 7 days. */
export function taskStats(tasks: Task[]): { total: number; open: number; done: number; overdue: number; doneWeek: number } {
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
  const open = tasks.filter((t) => !t.done && !t.archived)
  const done = tasks.filter((t) => t.done)
  return {
    total: tasks.length,
    open: open.length,
    done: done.length,
    overdue: open.filter((t) => t.due !== null && daysFromToday(t.due) < 0).length,
    doneWeek: done.filter((t) => t.completedAt !== null && t.completedAt >= weekAgo).length,
  }
}

/** Completed tasks per day for the last `days` days, oldest first, with a short weekday label. */
export function completionByDay(tasks: Task[], days = 7): { key: string; label: string; count: number }[] {
  const today = todayKey()
  const out: { key: string; label: string; count: number }[] = []
  for (let i = days - 1; i >= 0; i--) {
    const key = addDays(today, -i)
    const [y, m, d] = key.split('-').map(Number)
    out.push({ key, label: new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short' }), count: 0 })
  }
  const byKey = new Map(out.map((o) => [o.key, o]))
  for (const t of tasks) {
    if (!t.done || t.completedAt === null) continue
    const entry = byKey.get(toKey(new Date(t.completedAt)))
    if (entry) entry.count++
  }
  return out
}

/** Completed tasks older than `days` days (uses completedAt). `days <= 0` means none. */
export function staleCompleted(tasks: Task[], days: number, now = Date.now()): Task[] {
  if (days <= 0) return []
  const cutoff = now - days * 24 * 60 * 60 * 1000
  return tasks.filter((t) => t.done && t.completedAt !== null && t.completedAt < cutoff)
}

/** Counts and sizes for the privacy and storage panel. */
export function storageSummary(state: State): { tasks: number; lists: number; tags: number; templates: number; attachments: number; bytes: number } {
  const attachmentBytes = state.tasks.reduce((n, t) => n + (t.attachments ?? []).reduce((m, a) => m + (a.data?.length ?? 0), 0), 0)
  return {
    tasks: state.tasks.length,
    lists: state.lists.length,
    tags: state.tags.length,
    templates: (state.templates ?? []).length,
    attachments: attachmentBytes,
    bytes: JSON.stringify(state).length,
  }
}

/** Pinned lists come first, keeping their order inside each group. */
export function pinFirst(lists: TaskList[]): TaskList[] {
  return [...lists].sort((a, b) => Number(b.pinned) - Number(a.pinned))
}

/** Defaults for a copy of an existing task: fresh subtask ids, no comments, not archived. */
export function duplicateTask(task: Task): Partial<Task> {
  return {
    title: task.title,
    notes: task.notes,
    starred: task.starred,
    due: task.due,
    listId: task.listId,
    priority: task.priority,
    tags: [...task.tags],
    subtasks: task.subtasks.map((s) => ({ ...s, id: uid(), done: false })),
    repeat: task.repeat ? { ...task.repeat } : null,
    remindAt: task.remindAt,
    links: [...task.links],
    blockedBy: [...task.blockedBy],
    custom: { ...task.custom },
    teamId: task.teamId,
    assignees: [...task.assignees],
    sharedWith: [...task.sharedWith],
    suggestions: [],
    archived: false,
  }
}

/** True when any task that blocks this one is still open. */
export function isBlocked(task: Pick<Task, 'blockedBy'>, tasks: Task[]): boolean {
  if (!task.blockedBy?.length) return false
  const open = new Set(tasks.filter((t) => !t.done).map((t) => t.id))
  return task.blockedBy.some((id) => open.has(id))
}

/** Build a reusable template from an existing task. */
export function templateFromTask(task: Task, name: string): Template {
  return {
    id: uid(),
    name: (name.trim() || task.title).slice(0, 60),
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    tags: [...task.tags],
    subtasks: task.subtasks.map((s) => ({ id: uid(), title: s.title, done: false })),
  }
}

/** Defaults for a new task made from a template. */
export function taskFromTemplate(template: Template, defaults: Partial<Task> = {}): Partial<Task> {
  return {
    title: template.title,
    notes: template.notes,
    priority: template.priority,
    tags: [...template.tags],
    subtasks: template.subtasks.map((s) => ({ id: uid(), title: s.title, done: false })),
    ...defaults,
  }
}

export { bucketOf }
