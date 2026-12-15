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
  /** Manual sort key inside a date group (drag to reorder). */
  order: number
  /** For a completed repeating task: the id of the next occurrence it created. */
  nextId: string | null
  createdAt: number
  completedAt: number | null
}

export type TaskList = { id: string; name: string; tone: Tone; icon: ListIconId }
export type Tag = { id: string; name: string; tone: Tone }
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

export type Prefs = {
  scene: SceneId
  font: FontChoice
  accent: AccentChoice
  calendar: CalendarChoice
  /** `photo` shows the picture saved on this device instead of a scene. */
  background: 'scene' | 'photo'
  /** Light or dark surfaces; `system` follows the device setting. */
  theme: ThemeChoice
}

/** What the main area shows: a smart list or one of the user's lists. */
export type View = { kind: 'smart'; id: SmartListId } | { kind: 'list'; id: string }

export type State = { tasks: Task[]; lists: TaskList[]; tags: Tag[]; prefs: Prefs; fired?: string[] }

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
    order: now,
    nextId: null,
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
    order: num(t.order, createdAt),
    nextId: typeof t.nextId === 'string' ? t.nextId : null,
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
  const tasks = s.tasks
    .map(normalizeTask)
    .filter((t): t is Task => t !== null)
    .map((t) => ({
      ...t,
      // Older builds shipped a long how-to inside the welcome task's notes.
      notes: t.notes.startsWith('This is the task drawer.') ? '' : t.notes,
      listId: t.listId && listIds.has(t.listId) ? t.listId : null,
      tags: t.tags.filter((id) => tagIds.has(id)),
    }))
  const prefs = obj(s.prefs)
  const fired = Array.isArray(s.fired)
    ? [...new Set(s.fired.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 120))].slice(-200)
    : []
  return {
    tasks,
    lists,
    tags,
    prefs: {
      scene: SCENE_SET.has(prefs.scene as SceneId) ? (prefs.scene as SceneId) : SCENES[0].id,
      background: prefs.background === 'photo' ? 'photo' : 'scene',
      font: FONT_SET.has(prefs.font as FontChoice) ? (prefs.font as FontChoice) : 'nunito',
      accent: ACCENT_SET.has(prefs.accent as AccentChoice) ? (prefs.accent as AccentChoice) : 'blue',
      calendar: prefs.calendar === 'ethiopic' ? 'ethiopic' : 'gregory',
      theme: prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system',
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

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'add':
      return { ...state, tasks: [...state.tasks, action.task] }
    case 'update':
      return {
        ...state,
        tasks: state.tasks.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)),
      }
    case 'toggle': {
      const task = state.tasks.find((t) => t.id === action.id)
      if (!task) return state
      if (task.done) {
        // Un-completing a repeating task takes back the occurrence it spawned (if untouched).
        const spawned = task.nextId ? state.tasks.find((t) => t.id === task.nextId) : null
        const drop = spawned && !spawned.done ? spawned.id : null
        return {
          ...state,
          tasks: state.tasks
            .filter((t) => t.id !== drop)
            .map((t) => (t.id === task.id ? { ...t, done: false, completedAt: null, nextId: null } : t)),
        }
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
          order: task.order,
        })
        return {
          ...state,
          tasks: [
            ...state.tasks.map((t) => (t.id === task.id ? { ...t, done: true, completedAt: now, nextId: next.id, remindAt: null } : t)),
            next,
          ],
        }
      }
      return {
        ...state,
        tasks: state.tasks.map((t) => (t.id === task.id ? { ...t, done: true, completedAt: now } : t)),
      }
    }
    case 'remove':
      return { ...state, tasks: state.tasks.filter((t) => t.id !== action.id) }
    case 'removeMany': {
      const ids = new Set(action.ids)
      return { ...state, tasks: state.tasks.filter((t) => !ids.has(t.id)) }
    }
    case 'restore': {
      const have = new Set(state.tasks.map((t) => t.id))
      return { ...state, tasks: [...state.tasks, ...action.tasks.filter((t) => !have.has(t.id))] }
    }
    case 'addList':
      return { ...state, lists: [...state.lists, action.list] }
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
    case 'prefs':
      return { ...state, prefs: { ...state.prefs, ...action.patch } }
    case 'markFired': {
      const prev = state.fired ?? []
      const seen = new Set(prev)
      const added = action.keys.filter((k) => k && k.length <= 120 && !seen.has(k))
      if (!added.length) return state
      return { ...state, fired: [...prev, ...added].slice(-200) }
    }
    case 'replace':
      return action.state
  }
}

/** Effective schedule calendar day (`due` first, falling back to `remindAt` date). */
export function taskScheduleKey(task: Pick<Task, 'due' | 'remindAt'>): string | null {
  return task.due ?? (task.remindAt !== null ? toKey(new Date(task.remindAt)) : null)
}

/** Does `task` belong in `view`, ignoring completion? */
export function inView(task: Task, view: View): boolean {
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
    case 'completed':
      return task.done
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
        const list: TaskList = { id: uid(), name, tone: LIST_TONES[index % LIST_TONES.length], icon: 'list' }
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
    case 'completed':
      return task.done ? null : 'complete'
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

export { bucketOf }
