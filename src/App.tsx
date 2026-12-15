import {
  CalendarRange,
  CircleCheckBig,
  Download,
  Hash,
  Image,
  ListPlus,
  ListTodo,
  PanelLeft,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { AddTaskBar } from './app/AddTaskBar'
import type { BackgroundProps } from './app/BackgroundPicker'
import type { Command } from './app/CommandPalette'
import { CompletedView } from './app/CompletedView'
import { SIDEBAR_WIDTH, SMART_ICONS, Sidebar } from './app/Sidebar'
import { TagFilter } from './app/TagFilter'
import { TaskView, groupOpen, type Empty } from './app/TaskView'
import { DragProvider, type DropTarget } from './app/dnd'
import { LIST_ICONS } from './app/listIcons'
import { bucketOf, defaultsFor, dropPatch, inView, nextDue, taskScheduleKey, uid, useTasky, type State, type Task, type TaskList, type View } from './app/store'
import { IconButton } from './components/IconButton'
import { IconChip } from './components/IconChip'
import { ProgressRing } from './components/ProgressRing'
import { Scenery } from './components/Scenery'
import { SegmentedControl } from './components/SegmentedControl'
import { Toast, type ToastData } from './components/Toast'
import { UpdateBar } from './components/UpdateBar'
import { isOverlayOpen } from './components/useOverlay'
import { BACKGROUND_PHOTO, COPY, DATE_FILTERS, LIST_EMPTY, SCENES, SMART_LISTS, type SceneId, type Tone } from './data'
import { checkMe, fetchConfig, fetchRemote, isNetworkError, loadCachedUser, pushRemote, signOut as signOutAccount, type AccountUser, type ServerConfig } from './lib/account'
import { clearBackground, loadBackground, saveBackground } from './lib/background'
import { shortLabel, todayKey, type DateBucket } from './lib/dates'

const CommandPalette = lazy(() => import('./app/CommandPalette').then((m) => ({ default: m.CommandPalette })))
const SettingsSheet = lazy(() => import('./app/SettingsSheet').then((m) => ({ default: m.SettingsSheet })))
const TaskDrawer = lazy(() => import('./app/TaskDrawer').then((m) => ({ default: m.TaskDrawer })))
import { exportJson, parseImport, saveExport } from './lib/io'
import { EASE_OUT } from './lib/motion'
import { PrefsContext } from './app/prefs'
import { publishPushReminders, startReminderTicker } from './lib/push'
import { parseQuickAdd } from './lib/quickAdd'
import { listenReminderNotifications, nextReminderAt, reminderBody, showWebNotification, syncReminders } from './lib/reminders'
import { readReminderActions } from './lib/reminderActions'
import { readShared, sendLink, shareList, sharedCodeFromPath } from './lib/share'
import { searchTasks } from './lib/search'
import { loadSyncSnapshot, mergeStates, saveSyncSnapshot, syncKey, type SyncSnapshot } from './lib/sync'
import { useNewVersion } from './lib/version'
import { syncWidget } from './lib/widget'
import { applyTheme } from './lib/theme'

type DateFilter = (typeof DATE_FILTERS)[number]['id']

const COMPLETE_DELAY = 650
const TOAST_MS = 4500
const SYNC_POLL_MS = 8000

const FIRED_KEY = 'tasky:fired'

/** Reminder keys already shown on this device, so none shows twice. */
function loadFired(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((key): key is string => typeof key === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveFired(keys: Set<string>): void {
  try {
    // Keep the newest few hundred; old reminders never come back.
    localStorage.setItem(FIRED_KEY, JSON.stringify([...keys].slice(-300)))
  } catch {
    /* storage blocked: this session still shows each reminder once */
  }
}

/** A short, plain reason for a failed request. */
function syncReason(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Check your connection.'
}

function useIsNarrow() {
  const query = '(max-width: 767px)'
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

/** Left to right order of the sidebar entries, so a view change can slide the right way. */
function viewRank(view: View, lists: TaskList[]): number {
  if (view.kind === 'list') return 10 + lists.findIndex((l) => l.id === view.id)
  return ['inbox', 'today', 'upcoming', 'starred', 'completed'].indexOf(view.id)
}

function matchesFilter(due: string | null, filter: DateFilter | null): boolean {
  if (!filter) return true
  const b: DateBucket = bucketOf(due)
  return filter === 'today' ? b === 'today' || b === 'overdue' : b === filter
}

export function App() {
  const { state, actions } = useTasky()
  const narrow = useIsNarrow()
  const [view, setView] = useState<View>({ kind: 'smart', id: 'inbox' })
  const [query, setQuery] = useState('')
  const [dateFilter, setDateFilter] = useState<DateFilter | null>(null)
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [dayKey, setDayKey] = useState(() => todayKey())
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [addingList, setAddingList] = useState(false)
  const [completing, setCompleting] = useState<Set<string>>(() => new Set())
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const lastSelectedId = useRef<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [arrivedId, setArrivedId] = useState<string | null>(null)
  const markArrived = useCallback((id: string) => {
    setArrivedId(id)
    window.setTimeout(() => setArrivedId((current) => (current === id ? null : current)), 1200)
  }, [])
  const [slide, setSlide] = useState(1)
  const [toast, setToast] = useState<ToastData | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [account, setAccount] = useState<AccountUser | null>(() => loadCachedUser())
  const [accountConfig, setAccountConfig] = useState<ServerConfig | null>(null)
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error' | 'offline'>(() =>
    loadCachedUser() && typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'idle',
  )
  const [syncError, setSyncError] = useState<string | null>(null)
  const accountRef = useRef(account)
  accountRef.current = account
  const sessionVerified = useRef(false)
  const syncBase = useRef<SyncSnapshot | null | undefined>(undefined)
  if (syncBase.current === undefined) syncBase.current = loadSyncSnapshot()
  const stateRef = useRef(state)
  stateRef.current = state
  const lastPullAt = useRef(0)
  const syncQueue = useRef<Promise<unknown>>(Promise.resolve())
  const searchRef = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLInputElement>(null)
  const timers = useRef(new Map<string, number>())

  const sidebarOpen = narrow ? mobileOpen : !collapsed
  const searching = query.trim().length > 0
  const isCompletedView = !searching && view.kind === 'smart' && view.id === 'completed'

  const notify = useCallback(
    (
      message: ToastData['message'],
      action?: ToastData['action'],
      tone?: ToastData['tone'],
      extraActions?: ToastData['extraActions'],
    ) => {
      setToast({ key: Date.now(), message, action, tone, extraActions })
    },
    [],
  )

  const newVersion = useNewVersion()

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(t)
  }, [toast])

  // The custom background lives in IndexedDB.
  useEffect(() => {
    void loadBackground().then(setPhoto)
  }, [])

  // Font, accent and light or dark are CSS variables on <html>.
  useEffect(() => {
    applyTheme(state.prefs)
  }, [state.prefs.font, state.prefs.accent, state.prefs.theme])

  // On `system`, follow the device when it switches to dark while Nudge is open.
  useEffect(() => {
    if (state.prefs.theme !== 'system') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => applyTheme(state.prefs)
    query.addEventListener('change', on)
    return () => query.removeEventListener('change', on)
  }, [state.prefs])

  // Keep Android/push reminders in sync with tasks, completions, fired keys, and sign-in state.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncReminders(state.tasks)
      void publishPushReminders(state.tasks, state.fired ?? [])
      void syncWidget(state.tasks)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [state.tasks, state.fired, account])

  // Reminders that come due while Nudge is open: a toast, and a system
  // notification when the browser allows it. Synced `state.fired` stops other
  // devices from re-showing the same reminder.
  const firedReminders = useRef<Set<string> | null>(null)
  if (firedReminders.current === null) firedReminders.current = loadFired()
  useEffect(() => {
    const fired = firedReminders.current!
    for (const k of state.fired ?? []) fired.add(k)
    const check = () => {
      const now = Date.now()
      // Only a reminder that just came due shows now. One from hours ago is
      // old news, and a second popup for it is noise.
      const stale = now - 3 * 60 * 1000
      const newlyFired: string[] = []
      for (const task of state.tasks) {
        const at = task.remindAt
        if (task.done || at === null || at > now || at < stale) continue
        const key = `${task.id}:${at}`
        if (fired.has(key)) continue
        fired.add(key)
        newlyFired.push(key)
        notify(
          <>
            Reminder: <span className="font-semibold">{task.title}</span>
          </>,
          { label: 'Open', run: () => setOpenId(task.id) },
          undefined,
          [
            { label: 'Done', run: () => actions.toggleTask(task.id) },
            { label: 'Snooze 10 min', run: () => actions.updateTask(task.id, { remindAt: Date.now() + 10 * 60 * 1000 }) },
          ],
        )
        // One reminder is enough: a system popup only when Nudge is hidden.
        if (document.visibilityState !== 'visible') void showWebNotification(task.title, reminderBody(task), key, task.id)
        setFlashId(task.id)
        window.setTimeout(() => setFlashId((id) => (id === task.id ? null : id)), 2600)
      }
      if (newlyFired.length) {
        saveFired(fired)
        actions.markFired(newlyFired)
      }
    }
    // One timer that sleeps until the next reminder, and never longer than a
    // minute. No busy loop, and a reminder shows within a moment of its time.
    let timer = 0
    const tick = () => {
      check()
      const next = nextReminderAt(state.tasks)
      timer = window.setTimeout(tick, next === null ? 60_000 : Math.min(Math.max(next - Date.now(), 250), 60_000))
    }
    tick()
    // Coming back to the app checks at once, in case a timer slept while hidden.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      window.clearTimeout(timer)
      tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state.tasks, state.fired, notify, actions])

  // Done, Snooze, or Open pressed on a system notification (Web Push, Android, or Desktop):
  // waits for any in-flight cloud pull so actions never race against startup sync.
  useEffect(() => {
    let busy = false
    const handleNotificationItems = async (items: { taskId: string; action: 'done' | 'snooze' | 'open' }[]) => {
      if (!items.length) return
      await syncQueue.current.catch(() => {})
      const tasks = stateRef.current.tasks
      let changed = 0
      for (const item of items) {
        const task = tasks.find((t) => t.id === item.taskId)
        if (!task) continue
        if (item.action === 'open') {
          setOpenId(task.id)
          continue
        }
        if (item.action === 'done') {
          if (task.done) continue
          actions.toggleTask(task.id)
        } else {
          actions.updateTask(task.id, { remindAt: Date.now() + 10 * 60 * 1000 })
        }
        changed++
      }
      if (changed) notify('Reminder updated from the notification.')
    }
    const apply = async () => {
      if (busy) return
      busy = true
      try {
        const queued = await readReminderActions()
        await handleNotificationItems(queued)
      } finally {
        busy = false
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void apply()
    }
    void apply()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'reminder-action') void apply()
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    const offNative = listenReminderNotifications((item) => {
      void handleNotificationItems([item])
    })
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
      offNative()
    }
  }, [actions, notify])

  // While the app is open, keep the reminder timer moving for closed devices.
  useEffect(() => startReminderTicker(), [])

  // A deleted list can't stay selected.
  useEffect(() => {
    if (view.kind === 'list' && !state.lists.some((l) => l.id === view.id)) setView({ kind: 'smart', id: 'inbox' })
  }, [state.lists, view])

  // Tags that disappear drop out of the filter.
  useEffect(() => {
    setTagFilter((f) => (f.every((id) => state.tags.some((t) => t.id === id)) ? f : f.filter((id) => state.tags.some((t) => t.id === id))))
  }, [state.tags])

  const showSidebar = useCallback(
    (open: boolean) => {
      if (narrow) setMobileOpen(open)
      else setCollapsed(!open)
    },
    [narrow],
  )

  const selectView = useCallback(
    (v: View) => {
      setSlide(viewRank(v, state.lists) >= viewRank(view, state.lists) ? 1 : -1)
      setView(v)
      setQuery('')
      setDateFilter(null)
      setTagFilter([])
      setSelectedIds(new Set())
      lastSelectedId.current = null
      if (narrow) setMobileOpen(false)
    },
    [narrow, state.lists, view],
  )

  // Refresh date-dependent smart views (`Today`, `Upcoming`, `Overdue`) cleanly across midnight.
  useEffect(() => {
    const syncDay = () => {
      const next = todayKey()
      setDayKey((prev) => (prev === next ? prev : next))
    }
    const timer = window.setInterval(syncDay, 60_000)
    window.addEventListener('focus', syncDay)
    window.addEventListener('pageshow', syncDay)
    document.addEventListener('visibilitychange', syncDay)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', syncDay)
      window.removeEventListener('pageshow', syncDay)
      document.removeEventListener('visibilitychange', syncDay)
    }
  }, [])

  // ---- What the main column shows -------------------------------------------------
  const { base, open, done, viewTags } = useMemo(() => {
    const q = query.trim()
    const base = q ? searchTasks(state.tasks, q) : state.tasks.filter((t) => inView(t, view))
    const usedTags = new Set(base.flatMap((t) => t.tags))
    const filtered = base.filter((t) => matchesFilter(taskScheduleKey(t), dateFilter) && (tagFilter.length === 0 || t.tags.some((id) => tagFilter.includes(id))))
    return {
      base,
      open: filtered.filter((t) => !t.done),
      done: filtered.filter((t) => t.done),
      viewTags: state.tags.filter((t) => usedTags.has(t.id)),
    }
  }, [state.tasks, state.tags, view, query, dateFilter, tagFilter, dayKey])

  const current = useMemo(() => {
    if (searching) return { title: COPY.searchTitle, icon: Search, tone: 'slate' as Tone, filled: false }
    if (view.kind === 'list') {
      const l = state.lists.find((x) => x.id === view.id)
      return { title: l?.name ?? '', icon: l ? LIST_ICONS[l.icon].icon : ListTodo, tone: l?.tone ?? ('slate' as Tone), filled: false }
    }
    const s = SMART_LISTS.find((x) => x.id === view.id)!
    return { title: s.name, icon: SMART_ICONS[s.id], tone: s.tone, filled: s.id === 'starred' }
  }, [searching, view, state.lists])

  const empty: Empty = useMemo(() => {
    if (searching) return { title: 'No matches', body: `${COPY.noResults} “${query.trim()}”.`, tone: 'slate', done: false }
    if (dateFilter || tagFilter.length)
      return { title: 'Nothing here', body: 'No open tasks match this filter. Clear it to see everything.', tone: current.tone, done: false }
    const copy = view.kind === 'list' ? LIST_EMPTY : SMART_LISTS.find((s) => s.id === view.id)!.empty
    const allDone = base.some((t) => t.done)
    return { title: allDone ? copy.doneTitle : copy.title, body: allDone ? copy.doneBody : copy.body, tone: current.tone, done: allDone }
  }, [searching, query, dateFilter, tagFilter, view, base, current.tone])

  // ---- Completing ------------------------------------------------------------------
  const finishToggle = useCallback(
    (task: Task) => {
      actions.toggleTask(task.id)
      const isTodayView = !searching && view.kind === 'smart' && view.id === 'today'
      const remainingToday = state.tasks.filter((t) => !t.done && t.id !== task.id && inView(t, { kind: 'smart', id: 'today' })).length
      if (isTodayView && !task.done && remainingToday === 0 && !task.repeat) {
        notify('All done for today!', { label: 'Undo', run: () => actions.toggleTask(task.id) })
        return
      }
      const next = task.repeat ? ` · next ${shortLabel(nextDue(task))}` : ''
      notify(
        <>
          Completed <span className="font-semibold">{task.title}</span>
          {next}
        </>,
        { label: 'Undo', run: () => actions.toggleTask(task.id) },
      )
    },
    [actions, notify, searching, view, state.tasks],
  )

  const toggle = useCallback(
    (task: Task) => {
      // Un-completing is immediate.
      if (task.done) {
        actions.toggleTask(task.id)
        notify(
          <>
            Restored <span className="font-semibold">{task.title}</span>
          </>,
        )
        return
      }
      // Completing plays the tick and strike first, then the row moves.
      if (completing.has(task.id)) {
        window.clearTimeout(timers.current.get(task.id))
        timers.current.delete(task.id)
        setCompleting((s) => {
          const n = new Set(s)
          n.delete(task.id)
          return n
        })
        return
      }
      setCompleting((s) => new Set(s).add(task.id))
      const timer = window.setTimeout(() => {
        timers.current.delete(task.id)
        setCompleting((s) => {
          const n = new Set(s)
          n.delete(task.id)
          return n
        })
        finishToggle(task)
      }, COMPLETE_DELAY)
      timers.current.set(task.id, timer)
    },
    [actions, completing, finishToggle, notify],
  )

  // ---- Reordering and drag and drop --------------------------------------------------
  const visibleOpen = open

  const placeNear = useCallback(
    (task: Task, anchor: Task, place: 'before' | 'after') => {
      const group = groupOpen(visibleOpen).find((g) => g.tasks.some((t) => t.id === anchor.id))
      const siblings = (group?.tasks ?? []).filter((t) => t.id !== task.id && t.due === anchor.due)
      const i = siblings.findIndex((t) => t.id === anchor.id) + (place === 'after' ? 1 : 0)
      const prev = siblings[i - 1]
      const next = siblings[i]
      const order = prev && next ? (prev.order + next.order) / 2 : prev ? prev.order + 1 : next ? next.order - 1 : Date.now()
      actions.updateTask(task.id, { order, due: anchor.due })
      markArrived(task.id)
    },
    [actions, visibleOpen, markArrived],
  )

  const onDrop = useCallback(
    (task: Task, target: DropTarget) => {
      if (target.kind === 'row') {
        const anchor = state.tasks.find((t) => t.id === target.id)
        if (anchor) placeNear(task, anchor, target.place)
        return
      }
      const patch = dropPatch(task, target.view)
      const name =
        target.view.kind === 'list'
          ? state.lists.find((l) => l.id === target.view.id)?.name
          : SMART_LISTS.find((s) => s.id === target.view.id)?.name
      if (patch === null) {
        notify(`Already in ${name}`)
        return
      }
      if (patch === 'complete') {
        finishToggle(task)
        return
      }
      const before: Partial<Task> = Object.fromEntries(Object.keys(patch).map((k) => [k, task[k as keyof Task]]))
      actions.updateTask(task.id, patch)
      markArrived(task.id)
      notify(
        <>
          Moved <span className="font-semibold">{task.title}</span> to {name}
        </>,
        { label: 'Undo', run: () => actions.updateTask(task.id, before) },
      )
    },
    [state.tasks, state.lists, placeNear, actions, notify, finishToggle, markArrived],
  )

  const onMove = useCallback(
    (task: Task, dir: -1 | 1, siblings: Task[]) => {
      const i = siblings.findIndex((t) => t.id === task.id)
      const neighbor = siblings[i + dir]
      if (!neighbor) return
      if (neighbor.due === task.due) {
        actions.updateTask(task.id, { order: neighbor.order })
        actions.updateTask(neighbor.id, { order: task.order })
      } else {
        actions.updateTask(task.id, { due: neighbor.due, order: neighbor.order + dir * 0.5 })
      }
    },
    [actions],
  )

  // ---- Background -----------------------------------------------------------------
  const setScene = useCallback((scene: SceneId) => actions.setPrefs({ scene, background: 'scene' }), [actions])

  const choosePhoto = useCallback(
    (dataUrl: string) => {
      setPhoto(dataUrl)
      void saveBackground(dataUrl)
      actions.setPrefs({ background: 'photo' })
    },
    [actions],
  )

  const removePhoto = useCallback(() => {
    setPhoto(null)
    void clearBackground()
    actions.setPrefs({ background: 'scene' })
  }, [actions])

  const imported = useCallback(
    (next: State, nextPhoto: string | null) => {
      actions.replace(next)
      setPhoto(nextPhoto)
      if (nextPhoto) void saveBackground(nextPhoto)
      else void clearBackground()
    },
    [actions],
  )

  const background: BackgroundProps = {
    scene: state.prefs.scene,
    photo,
    usingPhoto: state.prefs.background === 'photo' && photo !== null,
    onScene: setScene,
    onPhoto: choosePhoto,
    onRemovePhoto: removePhoto,
  }

  // ---- Account and sync -------------------------------------------------------------
  // The account holds tasks, lists, tags and settings. The background picture
  // stays on the device that has it, so a sync never replaces it.
  const runSync = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = syncQueue.current.then(task, task)
    syncQueue.current = next.catch(() => {})
    return next
  }, [])

  const recordSnapshot = useCallback((syncedState: State, updatedAt: number, revision: number) => {
    const snap: SyncSnapshot = { key: syncKey(syncedState), updatedAt, revision, state: syncedState }
    syncBase.current = snap
    saveSyncSnapshot(snap)
    lastPullAt.current = Date.now()
  }, [])

  const ensureSession = useCallback(async (): Promise<boolean> => {
    const res = await checkMe()
    if (res.status === 'signed_out') {
      sessionVerified.current = true
      syncBase.current = null
      saveSyncSnapshot(null)
      lastPullAt.current = 0
      setAccount(null)
      setSyncError(null)
      setSyncStatus('idle')
      return false
    }
    if (res.status === 'offline') {
      if (accountRef.current) {
        setSyncError(null)
        setSyncStatus('offline')
      }
      return false
    }
    sessionVerified.current = true
    setAccount(res.user)
    return true
  }, [])

  const pullFromServer = useCallback(
    async (_quiet: boolean): Promise<'pulled' | 'merged' | 'noop' | 'pushed' | 'offline'> => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSyncError(null)
        setSyncStatus('offline')
        return 'offline'
      }
      const remote = await fetchRemote()
      lastPullAt.current = Date.now()
      const local = stateRef.current
      const base = syncBase.current ?? null

      if (!remote) {
        const saved = await pushRemote(exportJson(local, null))
        recordSnapshot(local, saved.updatedAt, saved.revision)
        setSyncError(null)
        setSyncStatus('synced')
        return 'pushed'
      }

      const serverChanged = !base || remote.revision !== base.revision || remote.updatedAt > base.updatedAt
      const localDirty = base !== null && syncKey(local) !== base.key

      if (!serverChanged && !localDirty) {
        setSyncError(null)
        setSyncStatus('synced')
        return 'noop'
      }

      if (!serverChanged && localDirty) {
        const saved = await pushRemote(exportJson(local, null))
        recordSnapshot(local, saved.updatedAt, saved.revision)
        setSyncError(null)
        setSyncStatus('synced')
        return 'pushed'
      }

      const remoteState = parseImport(remote.json).state
      if (!localDirty) {
        actions.replace(remoteState)
        recordSnapshot(remoteState, remote.updatedAt, remote.revision)
        setSyncError(null)
        setSyncStatus('synced')
        return 'pulled'
      }

      const merged = mergeStates(base.state, local, remoteState)
      actions.replace(merged)
      if (syncKey(merged) === syncKey(remoteState)) {
        recordSnapshot(remoteState, remote.updatedAt, remote.revision)
        setSyncError(null)
        setSyncStatus('synced')
        return 'merged'
      }
      const saved = await pushRemote(exportJson(merged, null))
      recordSnapshot(merged, saved.updatedAt, saved.revision)
      setSyncError(null)
      setSyncStatus('synced')
      return 'merged'
    },
    [actions, recordSnapshot],
  )

  const signedIn = useCallback(
    async (user: AccountUser) => {
      sessionVerified.current = true
      setAccount(user)
      setSyncStatus('syncing')
      setSyncError(null)
      try {
        await runSync(async () => {
          const remote = await fetchRemote()
          lastPullAt.current = Date.now()
          if (remote) {
            const remoteState = parseImport(remote.json).state
            actions.replace(remoteState)
            recordSnapshot(remoteState, remote.updatedAt, remote.revision)
            notify(
              <>
                Signed in as <span className="font-semibold">{user.name}</span>. Your tasks are loaded.
              </>,
            )
          } else {
            const local = stateRef.current
            const saved = await pushRemote(exportJson(local, null))
            recordSnapshot(local, saved.updatedAt, saved.revision)
            notify(
              <>
                Signed in as <span className="font-semibold">{user.name}</span>. This device's tasks are saved.
              </>,
            )
          }
          setSyncStatus('synced')
        })
      } catch (error) {
        if (isNetworkError(error)) {
          setSyncStatus('offline')
          setSyncError(null)
        } else {
          setSyncStatus('error')
          setSyncError(syncReason(error))
        }
        notify('Signed in, but your tasks did not sync.')
      }
    },
    [actions, notify, recordSnapshot, runSync],
  )

  const doSignOut = useCallback(async () => {
    try {
      await signOutAccount()
    } catch {
      /* the cookie may already be gone */
    }
    sessionVerified.current = false
    syncBase.current = null
    saveSyncSnapshot(null)
    lastPullAt.current = 0
    setAccount(null)
    setSyncStatus('idle')
    notify('Signed out. Your tasks stay on this device.')
  }, [notify])

  const syncNow = useCallback(async () => {
    if (!account) return
    setSyncStatus('syncing')
    setSyncError(null)
    try {
      const outcome = await runSync(async () => {
        if (!sessionVerified.current) {
          const ok = await ensureSession()
          if (!ok) return 'offline' as const
        }
        return await pullFromServer(false)
      })
      if (outcome === 'offline') notify("You're offline. Changes stay on this device and will sync automatically when online.")
      else if (outcome === 'pulled') notify('Loaded the newest tasks from your account.')
      else if (outcome === 'merged') notify('Merged changes from both devices.')
      else notify('Your tasks are saved to your account.')
    } catch (error) {
      if (isNetworkError(error)) {
        setSyncStatus('offline')
        setSyncError(null)
        notify("You're offline. Changes stay on this device and will sync automatically when online.")
      } else {
        setSyncStatus('error')
        setSyncError(syncReason(error))
        notify(`Could not sync. ${syncReason(error)}`)
      }
    }
  }, [account, ensureSession, notify, pullFromServer, runSync])

  // Verify the cached session on start and fetch the account's newest tasks.
  // If offline on launch, keep the cached account so edits queue and sync once online.
  useEffect(() => {
    void fetchConfig().then((cfg) => {
      if (cfg) setAccountConfig(cfg)
    })
    void runSync(async () => {
      try {
        const ok = await ensureSession()
        if (ok) await pullFromServer(true)
      } catch (error) {
        if (accountRef.current && isNetworkError(error)) {
          setSyncError(null)
          setSyncStatus('offline')
        }
      }
    })
  }, [ensureSession, pullFromServer, runSync])

  // Push changes after a short pause, checking remote first if needed so another device's task is never overwritten.
  const currentSyncKey = syncKey(state)
  useEffect(() => {
    if (!account) return
    if (syncBase.current && currentSyncKey === syncBase.current.key) {
      setSyncStatus((status) => (status === 'syncing' ? 'synced' : status))
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncError(null)
      setSyncStatus('offline')
      return
    }
    let cancelled = false
    setSyncStatus('syncing')
    const timer = window.setTimeout(() => {
      void runSync(async () => {
        if (cancelled) return
        try {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setSyncError(null)
            setSyncStatus('offline')
            return
          }
          if (!sessionVerified.current) {
            const ok = await ensureSession()
            if (!ok) return
          }
          const latest = stateRef.current
          const base = syncBase.current ?? null
          if (base && syncKey(latest) === base.key) {
            setSyncStatus('synced')
            return
          }
          if (!base || Date.now() - lastPullAt.current > 3500) {
            await pullFromServer(true)
            return
          }
          const saved = await pushRemote(exportJson(latest, null))
          recordSnapshot(latest, saved.updatedAt, saved.revision)
          setSyncError(null)
          setSyncStatus('synced')
        } catch (error) {
          if (cancelled) return
          if (isNetworkError(error)) {
            setSyncError(null)
            setSyncStatus('offline')
          } else {
            setSyncStatus('error')
            setSyncError(syncReason(error))
          }
        }
      })
    }, 1200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [account, currentSyncKey, ensureSession, pullFromServer, recordSnapshot, runSync])

  // Auto-sync across devices: poll while visible/online, reflect offline immediately,
  // and verify + sync automatically on reconnect or iOS Home Screen PWA resume.
  useEffect(() => {
    if (!account) return
    const pullQuiet = (allowHidden = false) => {
      if (!allowHidden && typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSyncError(null)
        setSyncStatus('offline')
        return
      }
      if (!accountConfig) {
        void fetchConfig().then((cfg) => {
          if (cfg) setAccountConfig(cfg)
        })
      }
      void runSync(async () => {
        try {
          if (!sessionVerified.current) {
            const ok = await ensureSession()
            if (!ok) return
          }
          await pullFromServer(true)
        } catch (error) {
          if (isNetworkError(error)) {
            setSyncError(null)
            setSyncStatus('offline')
          }
        }
      })
    }
    const onOnline = () => pullQuiet(true)
    const onOffline = () => {
      if (!accountRef.current) return
      setSyncError(null)
      setSyncStatus('offline')
    }
    const onWake = () => pullQuiet(false)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onWake)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onWake)
    document.addEventListener('resume', onWake)
    const timer = window.setInterval(() => pullQuiet(false), SYNC_POLL_MS)
    return () => {
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onWake)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onWake)
      document.removeEventListener('resume', onWake)
      window.clearInterval(timer)
    }
  }, [account, accountConfig, ensureSession, pullFromServer, runSync])

  // A shared list link adds a copy of that list, once.
  const sharedDone = useRef(false)
  useEffect(() => {
    const code = sharedCodeFromPath()
    if (!code || sharedDone.current) return
    sharedDone.current = true
    void readShared(code).then((shared) => {
      history.replaceState(null, '', '/')
      if (!shared || !shared.tasks.length) {
        notify('This shared link has nothing in it.')
        return
      }
      const list = actions.addList(shared.name, state.lists.length)
      for (const item of shared.tasks) {
        actions.addTask(item.title, {
          notes: item.notes,
          due: item.due,
          priority: item.priority === 1 || item.priority === 2 || item.priority === 3 ? item.priority : 0,
          listId: list.id,
          subtasks: item.subtasks.map((title) => ({ id: uid(), title, done: false })),
        })
      }
      selectView({ kind: 'list', id: list.id })
      notify(
        <>
          Added <span className="font-semibold">{shared.name}</span> with {shared.tasks.length} tasks.
        </>,
      )
    })
  }, [actions, notify, selectView, state.lists.length])

  // ---- Commands --------------------------------------------------------------------

  const focusAdd = useCallback(() => {
    if (isCompletedView) selectView({ kind: 'smart', id: 'inbox' })
    requestAnimationFrame(() => addRef.current?.focus())
  }, [isCompletedView, selectView])

  const focusSearch = useCallback(() => {
    showSidebar(true)
    requestAnimationFrame(() => requestAnimationFrame(() => searchRef.current?.focus()))
  }, [showSidebar])

  const clearCompleted = useCallback(() => {
    const doneTasks = state.tasks.filter((t) => t.done)
    if (!doneTasks.length) return
    actions.removeTasks(doneTasks.map((t) => t.id))
    notify(`Cleared ${doneTasks.length} completed ${doneTasks.length === 1 ? 'task' : 'tasks'}`, {
      label: 'Undo',
      run: () => actions.restoreTasks(doneTasks),
    })
  }, [state.tasks, actions, notify])

  const removeTaskWithUndo = useCallback(
    (t: Task) => {
      actions.removeTask(t.id)
      setSelectedIds((prev) => {
        if (!prev.has(t.id)) return prev
        const next = new Set(prev)
        next.delete(t.id)
        return next
      })
      notify(
        <>
          Deleted <span className="font-semibold">{t.title}</span>
        </>,
        { label: 'Undo', run: () => actions.restoreTasks([t]) },
      )
    },
    [actions, notify],
  )

  const rescheduleOverdue = useCallback(() => {
    const overdue = open.filter((t) => bucketOf(t.due) === 'overdue')
    if (!overdue.length) return
    const prev = overdue.map((t) => ({ id: t.id, due: t.due }))
    const today = todayKey()
    for (const t of overdue) actions.updateTask(t.id, { due: today })
    notify(`Moved ${overdue.length} overdue ${overdue.length === 1 ? 'task' : 'tasks'} to Today`, {
      label: 'Undo',
      run: () => prev.forEach((p) => actions.updateTask(p.id, { due: p.due })),
    })
  }, [open, actions, notify])

  const selectTask = useCallback(
    (task: Task, shiftKey: boolean) => {
      const ordered = [...groupOpen(open).flatMap((g) => g.tasks), ...done]
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (shiftKey && lastSelectedId.current) {
          const a = ordered.findIndex((t) => t.id === lastSelectedId.current)
          const b = ordered.findIndex((t) => t.id === task.id)
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a]
            for (let i = lo; i <= hi; i++) next.add(ordered[i].id)
            return next
          }
        }
        if (next.has(task.id)) next.delete(task.id)
        else next.add(task.id)
        lastSelectedId.current = task.id
        return next
      })
    },
    [open, done],
  )

  const bulkComplete = useCallback(() => {
    const targets = state.tasks.filter((t) => selectedIds.has(t.id) && !t.done)
    for (const t of targets) actions.toggleTask(t.id)
    setSelectedIds(new Set())
    if (targets.length) notify(`Completed ${targets.length} ${targets.length === 1 ? 'task' : 'tasks'}`)
  }, [state.tasks, selectedIds, actions, notify])

  const bulkToday = useCallback(() => {
    const targets = state.tasks.filter((t) => selectedIds.has(t.id) && !t.done)
    if (!targets.length) return
    const prev = targets.map((t) => ({ id: t.id, due: t.due }))
    const today = todayKey()
    for (const t of targets) actions.updateTask(t.id, { due: today })
    setSelectedIds(new Set())
    notify(`Moved ${targets.length} ${targets.length === 1 ? 'task' : 'tasks'} to Today`, {
      label: 'Undo',
      run: () => prev.forEach((p) => actions.updateTask(p.id, { due: p.due })),
    })
  }, [state.tasks, selectedIds, actions, notify])

  const bulkDelete = useCallback(() => {
    const targets = state.tasks.filter((t) => selectedIds.has(t.id))
    if (!targets.length) return
    actions.removeTasks(targets.map((t) => t.id))
    setSelectedIds(new Set())
    notify(`Deleted ${targets.length} ${targets.length === 1 ? 'task' : 'tasks'}`, {
      label: 'Undo',
      run: () => actions.restoreTasks(targets),
    })
  }, [state.tasks, selectedIds, actions, notify])

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      { id: 'new-task', group: 'Actions', label: 'New task', icon: Plus, hint: 'N', run: focusAdd },
      {
        id: 'new-list',
        group: 'Actions',
        label: 'New list',
        icon: ListPlus,
        run: () => {
          showSidebar(true)
          setAddingList(true)
        },
      },
      { id: 'search', group: 'Actions', label: 'Search tasks', icon: Search, hint: '/', run: focusSearch },
      { id: 'sidebar', group: 'Actions', label: sidebarOpen ? 'Hide sidebar' : 'Show sidebar', icon: PanelLeft, hint: '[', run: () => showSidebar(!sidebarOpen) },
      { id: 'settings', group: 'Actions', label: 'Open settings', icon: Settings, run: () => setSettingsOpen(true) },
      { id: 'clear-done', group: 'Actions', label: 'Clear completed tasks', keywords: 'delete done', icon: Trash2, run: clearCompleted },
      { id: 'export', group: 'Actions', label: 'Export JSON', keywords: 'backup download', icon: Download, run: () => void saveExport(state, photo) },
      { id: 'import', group: 'Actions', label: 'Import JSON…', keywords: 'restore upload', icon: Upload, run: () => setSettingsOpen(true) },
      ...SMART_LISTS.map((s) => ({
        id: `go-${s.id}`,
        group: 'Go to',
        label: s.name,
        leading: <IconChip icon={SMART_ICONS[s.id]} tone={s.tone} size={22} filled={s.id === 'starred'} />,
        run: () => selectView({ kind: 'smart', id: s.id }),
      })),
      ...state.lists.map((l) => ({
        id: `go-list-${l.id}`,
        group: 'Go to',
        label: l.name,
        keywords: 'list',
        leading: <IconChip icon={LIST_ICONS[l.icon].icon} tone={l.tone} size={22} />,
        run: () => selectView({ kind: 'list', id: l.id }),
      })),
      ...SCENES.map((s) => ({
        id: `scene-${s.id}`,
        group: 'Background',
        label: `${s.name} background`,
        keywords: 'scene theme wallpaper',
        icon: Image,
        hint: state.prefs.scene === s.id ? 'Current' : undefined,
        run: () => setScene(s.id),
      })),
      ...DATE_FILTERS.map((f) => ({
        id: `date-${f.id}`,
        group: 'Filter',
        label: `Show ${f.label}`,
        keywords: 'date filter',
        icon: CalendarRange,
        run: () => {
          if (isCompletedView) setView({ kind: 'smart', id: 'inbox' })
          setDateFilter(f.id)
        },
      })),
      ...state.tags.map((t) => ({
        id: `tag-${t.id}`,
        group: 'Filter',
        label: `Tagged #${t.name}`,
        keywords: 'tag filter',
        icon: Hash,
        run: () => {
          setQuery('')
          setView({ kind: 'smart', id: 'inbox' })
          setTagFilter([t.id])
          const inInbox = state.tasks.some((x) => x.listId === null && x.tags.includes(t.id))
          if (!inInbox) {
            const any = state.tasks.find((x) => x.tags.includes(t.id))
            if (any?.listId) setView({ kind: 'list', id: any.listId })
          }
        },
      })),
      ...state.tasks.map((t) => ({
        id: `task-${t.id}`,
        group: 'Tasks',
        label: t.title,
        keywords: t.notes.slice(0, 200),
        icon: t.done ? CircleCheckBig : ListTodo,
        hint: t.due ? shortLabel(t.due) : undefined,
        run: () => setOpenId(t.id),
      })),
    ]
    return list
  }, [state, photo, sidebarOpen, isCompletedView, focusAdd, focusSearch, showSidebar, clearCompleted, selectView, setScene])

  // ---- Keyboard ----------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
        return
      }
      if (e.key === 'Escape' && selectedIds.size > 0 && !isOverlayOpen()) {
        setSelectedIds(new Set())
        return
      }
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || isOverlayOpen() || el.closest('input, textarea, [contenteditable="true"]')) return
      if (e.key === '/') {
        e.preventDefault()
        focusSearch()
      } else if (e.key === 'n') {
        e.preventDefault()
        focusAdd()
      } else if (e.key === '[') {
        showSidebar(!sidebarOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusAdd, focusSearch, showSidebar, sidebarOpen, selectedIds.size])

  // Keyboard height from visualViewport so panels stay above the keyboard.
  // On phones the layout viewport stays full height but visual viewport shrinks.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const setKeyboard = () => {
      const k = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      document.documentElement.style.setProperty('--keyboard-height', `${k}px`)
    }
    setKeyboard()
    vv.addEventListener('resize', setKeyboard)
    vv.addEventListener('scroll', setKeyboard)
    return () => {
      vv.removeEventListener('resize', setKeyboard)
      vv.removeEventListener('scroll', setKeyboard)
    }
  }, [])

  const defaults = defaultsFor(view)
  const openTask = state.tasks.find((t) => t.id === openId) ?? null

  const sidebar = (
    <Sidebar
      view={view}
      onSelect={selectView}
      tasks={state.tasks}
      lists={state.lists}
      query={query}
      onQuery={setQuery}
      searchRef={searchRef}
      onCollapse={() => showSidebar(false)}
      adding={addingList}
      onAdding={setAddingList}
      onAddList={(name) => {
        const l = actions.addList(name, state.lists.length)
        selectView({ kind: 'list', id: l.id })
      }}
      onUpdateList={actions.updateList}
      onRemoveList={actions.removeList}
      onShareList={(list) => {
        const items = state.tasks
          .filter((t) => t.listId === list.id && !t.done)
          .map((t) => ({ title: t.title, notes: t.notes, due: t.due, priority: t.priority, subtasks: t.subtasks.map((s) => s.title) }))
        if (!items.length) {
          notify('This list has no open tasks to share.')
          return
        }
        void shareList(list.name, items)
          .then(async (url) => {
            const sent = await sendLink(url, `${list.name} — Nudge`)
            notify(sent ? 'Link ready to send.' : `Copy this link: ${url}`)
          })
          .catch(() => notify('Could not share this list.'))
      }}
      background={background}
      onOpenSettings={() => setSettingsOpen(true)}
      onOpenPalette={() => setPaletteOpen(true)}
    />
  )

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
      <PrefsContext.Provider value={state.prefs}>
        <DragProvider onDrop={onDrop}>
        <div className="relative h-dvh overflow-hidden">
          <Scenery scene={state.prefs.scene} photo={state.prefs.background === 'photo' ? photo : BACKGROUND_PHOTO} />

          <div className="relative z-10 flex h-full">
            {/* Sidebar: pushes the content on desktop, slides over it on phones. */}
            {narrow ? (
              <AnimatePresence>
                {mobileOpen && (
                  <>
                    <motion.div
                      key="scrim"
                      className="fixed inset-0 z-30 bg-[#0b1d24]/25"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      onClick={() => setMobileOpen(false)}
                    />
                    <motion.aside
                      key="sheet"
                      aria-label="Sidebar"
                      className="glass-panel fixed inset-y-0 left-0 z-40 overflow-hidden rounded-r-[18px]"
                      initial={{ x: -SIDEBAR_WIDTH - 20 }}
                      animate={{ x: 0 }}
                      exit={{ x: -SIDEBAR_WIDTH - 20 }}
                      transition={{ type: 'spring', stiffness: 380, damping: 38 }}
                    >
                      {sidebar}
                    </motion.aside>
                  </>
                )}
              </AnimatePresence>
            ) : (
              <motion.aside
                aria-label="Sidebar"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: sidebarOpen ? SIDEBAR_WIDTH : 0, opacity: sidebarOpen ? 1 : 0 }}
                transition={{ type: 'spring', stiffness: 320, damping: 36, opacity: { duration: 0.2 } }}
                className="glass-panel relative z-20 mt-[12px] shrink-0 overflow-hidden rounded-tr-[18px]"
                aria-hidden={!sidebarOpen}
                inert={!sidebarOpen}
              >
                {sidebar}
              </motion.aside>
            )}

            <main data-drag-scroll className="relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
              <AnimatePresence>
                {!sidebarOpen && !narrow && (
                  <motion.div
                    className="absolute top-[14px] left-[14px] z-10"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                  >
                    <IconButton variant="glass" label="Show sidebar" onClick={() => showSidebar(true)} className="frost !size-9 !rounded-full">
                      <PanelLeftOpen size={18} strokeWidth={1.8} />
                    </IconButton>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* The top and bottom padding keeps clear of a phone's status bar
                  and home bar, which sit over the page when Nudge is installed. */}
              <div className="app-enter mx-auto w-full max-w-[716px] px-4 pt-[max(20px,env(safe-area-inset-top))] pb-[calc(7rem+env(safe-area-inset-bottom))] md:pt-[37px] md:pb-28">
                {/* CSS animations, not motion: a page that opens in a hidden
                    tab must still show its content when it is first drawn. */}
                <header key={`${current.title}-${searching}`} className="app-enter flex h-[36px] items-center gap-[10px]">
                  {narrow && (
                    <IconButton variant="glass" label="Show sidebar" onClick={() => setMobileOpen(true)} className="frost -ml-1 !size-10 !rounded-full">
                      <PanelLeftOpen size={18} strokeWidth={1.8} />
                    </IconButton>
                  )}
                  <span className="chip-glint">
                    <IconChip icon={current.icon} tone={current.tone} size={32} filled={current.filled} />
                  </span>
                  <h1 className="text-photo min-w-0 truncate text-[30px] leading-none font-semibold tracking-[-0.01em]">{current.title}</h1>
                  {!searching && view.kind === 'smart' && view.id === 'today' && base.length > 0 && (
                    <span className="frost ml-auto inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1 text-[12.5px] font-semibold text-ink-2 tabular-nums">
                      <ProgressRing done={done.length} total={base.length} />
                      {done.length}/{base.length}
                    </span>
                  )}
                </header>

                {isCompletedView ? (
                  <div className="app-enter mt-[18px]">
                    <CompletedView
                      tasks={done}
                      lists={state.lists}
                      tags={state.tags}
                      empty={SMART_LISTS.find((s) => s.id === 'completed')!.empty}
                      onToggle={toggle}
                      onStar={(t) => actions.updateTask(t.id, { starred: !t.starred })}
                      onDue={(t, due) => actions.updateTask(t.id, { due })}
                      onOpen={(t) => setOpenId(t.id)}
                      onClearAll={clearCompleted}
                    />
                  </div>
                ) : (
                  <>
                    <div className="app-enter mt-[18px]" style={{ animationDelay: '60ms' }}>
                      <AddTaskBar
                        inputRef={addRef}
                        defaultDue={defaults.due ?? null}
                        defaultStarred={defaults.starred ?? false}
                        onAdd={(raw, due, starred) => {
                          const parsed = parseQuickAdd(raw)
                          const title = parsed.title || raw
                          const tagIds = parsed.tags.map((name, i) => {
                            const found = state.tags.find((t) => t.name.toLowerCase() === name.toLowerCase())
                            return found ? found.id : actions.addTag(name, state.tags.length + i).id
                          })
                          const listId = view.kind === 'list' && !searching ? view.id : null
                          actions.addTask(title, {
                            due: parsed.due ?? due,
                            remindAt: parsed.remindAt,
                            starred,
                            listId,
                            tags: tagIds,
                            priority: parsed.priority ?? 0,
                          })
                          if (searching) setQuery('')
                        }}
                      />
                    </div>

                    <div className="app-enter mt-[13px]" style={{ animationDelay: '110ms' }}>
                      <SegmentedControl
                        label="Filter by date"
                        options={(!searching && view.kind === 'smart' && view.id === 'upcoming'
                          ? DATE_FILTERS.filter((f) => f.id === 'tomorrow' || f.id === 'week' || f.id === 'later')
                          : DATE_FILTERS
                        ).map((f) => ({ id: f.id, label: f.label }))}
                        value={dateFilter}
                        onChange={setDateFilter}
                      />
                      <AnimatePresence initial={false}>
                        {viewTags.length > 0 && <TagFilter key="tags" tags={viewTags} selected={tagFilter} onChange={setTagFilter} />}
                      </AnimatePresence>
                    </div>

                    <motion.div
                      key={query ? 'search' : `${view.kind}-${view.id}`}
                      initial={{ x: 14 * slide }}
                      animate={{ x: 0 }}
                      transition={{ duration: 0.3, ease: EASE_OUT }}
                      className="mt-[8px]"
                    >
                      <TaskView
                        flashId={flashId}
                        arrivedId={arrivedId}
                        open={open}
                        done={done}
                        completing={completing}
                        selectedIds={selectedIds}
                        lists={state.lists}
                        tags={state.tags}
                        showList={searching || view.kind === 'smart'}
                        empty={empty}
                        onToggle={toggle}
                        onStar={(t) => actions.updateTask(t.id, { starred: !t.starred })}
                        onDue={(t, due) => actions.updateTask(t.id, { due })}
                        onOpen={(t) => setOpenId(t.id)}
                        onSelect={selectTask}
                        onRemove={removeTaskWithUndo}
                        onMove={onMove}
                        onRescheduleOverdue={rescheduleOverdue}
                      />
                    </motion.div>
                  </>
                )}
              </div>
            </main>
          </div>

          <Suspense fallback={null}>
            <TaskDrawer
              task={openTask}
              lists={state.lists}
              tags={state.tags}
              onClose={() => setOpenId(null)}
              onUpdate={actions.updateTask}
              onToggle={(id) => {
                const t = state.tasks.find((x) => x.id === id)
                if (!t) return
                if (t.done) actions.toggleTask(id)
                else finishToggle(t)
              }}
              onRemove={(id) => {
                const t = state.tasks.find((x) => x.id === id)
                setOpenId(null)
                if (t) removeTaskWithUndo(t)
                else actions.removeTask(id)
              }}
              onCreateTag={(name) => actions.addTag(name, state.tags.length)}
            />

            <SettingsSheet
              open={settingsOpen}
              onClose={() => setSettingsOpen(false)}
              state={state}
              actions={actions}
              background={background}
              onImported={imported}
              account={account}
              accountConfig={accountConfig}
              syncStatus={syncStatus}
              syncError={syncError}
              onSignedIn={(user) => void signedIn(user)}
              onSignOut={() => void doSignOut()}
              onSyncNow={() => void syncNow()}
              onNotice={(message, undo) => notify(message, undo ? { label: 'Undo', run: undo } : undefined)}
            />

            <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
          </Suspense>

          <AnimatePresence>
            {selectedIds.size > 0 && (
              <motion.div
                initial={{ opacity: 0, transform: 'translateY(16px)' }}
                animate={{ opacity: 1, transform: 'translateY(0px)' }}
                exit={{ opacity: 0, transform: 'translateY(12px)' }}
                className="fixed inset-x-0 bottom-5 z-[75] flex justify-center px-4 pointer-events-none"
              >
                <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full bg-[#1c1d21]/92 py-2 pr-2 pl-4 text-[13.5px] text-white shadow-[var(--shadow-pop)] backdrop-blur-md">
                  <span className="font-semibold tabular-nums">{selectedIds.size} selected</span>
                  <button type="button" onClick={bulkComplete} className="rounded-full bg-white/15 px-3 py-1 font-semibold hover:bg-white/25">
                    Complete
                  </button>
                  <button type="button" onClick={bulkToday} className="rounded-full bg-white/15 px-3 py-1 font-semibold hover:bg-white/25">
                    Today
                  </button>
                  <button type="button" onClick={bulkDelete} className="rounded-full bg-danger/80 px-3 py-1 font-semibold hover:bg-danger">
                    Delete
                  </button>
                  <button type="button" onClick={() => setSelectedIds(new Set())} className="rounded-full px-2.5 py-1 text-white/75 hover:text-white">
                    Cancel
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <UpdateBar show={newVersion} />
          <Toast toast={toast} onDismiss={() => setToast(null)} />
        </div>
        </DragProvider>
      </PrefsContext.Provider>
    </MotionConfig>
  )
}
