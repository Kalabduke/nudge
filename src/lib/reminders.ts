// Task reminders. Each task can carry its own reminder moment, set inside the
// task details.
//
// The Android app also hands the reminders to AlarmManager through Capacitor's
// local notifications, so a reminder still arrives when the app is closed.
// In the browser and the desktop app a reminder shows while Nudge is open.

import type { Task } from '../app/store'
import { meName } from '../app/store'
import { shortLabel } from './dates'

export type PlannedReminder = {
  id: number
  taskId: string
  title: string
  body: string
  at: Date
}

const MAX_REMINDERS = 100

/** How long after the moment a reminder is set for: five minutes. */
export const DEFAULT_REMINDER_DELAY = 5 * 60 * 1000

// Always show AM/PM, so the time is clear on every device and locale.
const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })

/** A short label for a reminder moment, e.g. "Dec 12, 9:05 AM". */
export function reminderLabel(at: number): string {
  return when.format(new Date(at))
}

/** A stable Android notification id for a task id. */
export function reminderId(taskId: string): number {
  let hash = 0
  for (let i = 0; i < taskId.length; i++) hash = (hash * 31 + taskId.charCodeAt(i)) | 0
  return (Math.abs(hash) % 2_000_000_000) + 1
}

/** The one line a reminder says: the first note line, else the due date. */
export function reminderBody(task: Task): string {
  if (task.notes.trim()) return task.notes.trim().split('\n')[0].slice(0, 160)
  return task.due ? `Due ${shortLabel(task.due).toLowerCase()}` : 'Nudge reminder'
}

/** The soonest reminder still ahead, or null when there is none. */
export function nextReminderAt(tasks: Task[], now = Date.now()): number | null {
  const me = meName().toLowerCase()
  let next: number | null = null
  for (const task of tasks) {
    if (task.done) continue
    const at = task.remindAt ?? task.personalReminders?.[me] ?? null
    if (at === null || at <= now) continue
    if (next === null || at < next) next = at
  }
  return next
}

/** Every open task with a reminder in the future, soonest first. */
export function planReminders(tasks: Task[], now = new Date()): PlannedReminder[] {
  const me = meName().toLowerCase()
  return tasks
    .map((task) => {
      if (task.done) return null
      const at = task.remindAt ?? task.personalReminders?.[me] ?? null
      if (at === null || at <= now.getTime()) return null
      return {
        id: reminderId(task.id),
        taskId: task.id,
        title: task.title,
        body: reminderBody(task),
        at: new Date(at),
      }
    })
    .filter((r): r is PlannedReminder => r !== null)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, MAX_REMINDERS)
}

/** True in the Android app (Capacitor), false in the browser and on the desktop. */
export function isNativeApp(): boolean {
  const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return capacitor?.isNativePlatform?.() === true
}

/** Ask the browser for permission to show notifications, once. */
export function askNotificationPermission(): void {
  if (isNativeApp() || typeof Notification === 'undefined') return
  if (Notification.permission === 'default') void Notification.requestPermission()
}

/** True when this browser has allowed notifications for Nudge. */
export function canNotify(): boolean {
  return !isNativeApp() && typeof Notification !== 'undefined' && Notification.permission === 'granted'
}

/**
 * Show a reminder as a system notification. It goes through the service worker
 * when there is one, because Chrome on Android only accepts that route.
 */
export async function showWebNotification(title: string, body: string, tag: string, taskId?: string): Promise<void> {
  if (typeof window !== 'undefined' && window.nudgeDesktop?.showNotification) {
    try {
      await window.nudgeDesktop.showNotification({ title, body, tag, taskId })
      return
    } catch {
      /* fall through to browser notification */
    }
  }
  if (!canNotify()) return
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) {
      const options: NotificationOptions & { actions?: { action: string; title: string }[] } = {
        body,
        tag,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: { url: '/', taskId: taskId ?? null },
        ...(taskId
          ? {
              actions: [
                { action: 'done', title: 'Done' },
                { action: 'snooze', title: 'Snooze 10 min' },
              ],
            }
          : {}),
      }
      await registration.showNotification(title, options)
      return
    }
  } catch {
    /* fall through to the page notification */
  }
  try {
    const n = new Notification(title, { body, tag })
    n.onclick = () => {
      try {
        window.focus()
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* some browsers block the constructor */
  }
}

type LocalNotificationsModule = (typeof import('@capacitor/local-notifications'))['LocalNotifications']

async function loadPlugin(): Promise<LocalNotificationsModule | null> {
  if (!isNativeApp()) return null
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    return LocalNotifications
  } catch {
    return null
  }
}

/**
 * Replace the pending Android reminders with the ones the current tasks need.
 * Asks for the notification permission the first time a reminder is set.
 */
export async function syncReminders(tasks: Task[]): Promise<void> {
  const LocalNotifications = await loadPlugin()
  if (!LocalNotifications) return

  try {
    const pending = await LocalNotifications.getPending()
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications })

    const planned = planReminders(tasks)
    if (!planned.length) return

    let permission = await LocalNotifications.checkPermissions()
    if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions()
    if (permission.display !== 'granted') return

    await LocalNotifications.createChannel({
      id: 'reminders',
      name: 'Task reminders',
      description: 'One reminder at the time set inside each task',
      importance: 4,
      visibility: 1,
      vibration: true,
    })

    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: 'REMINDER_ACTIONS',
          actions: [
            { id: 'done', title: 'Done' },
            { id: 'snooze', title: 'Snooze 10 min' },
          ],
        },
      ],
    })

    await LocalNotifications.schedule({
      notifications: planned.map((reminder) => ({
        id: reminder.id,
        title: reminder.title,
        body: reminder.body,
        channelId: 'reminders',
        smallIcon: 'ic_stat_tasky',
        actionTypeId: 'REMINDER_ACTIONS',
        schedule: { at: reminder.at, allowWhileIdle: true },
        extra: { taskId: reminder.taskId },
      })),
    })
  } catch {
    // Reminders are a bonus: never break the app because of them.
  }
}

export type ReminderNotificationAction = { taskId: string; action: 'done' | 'snooze' | 'open' }

/** Listen for Android/Electron notification clicks and Done/Snooze actions. */
export function listenReminderNotifications(onAction: (item: ReminderNotificationAction) => void): () => void {
  const cleanups: (() => void)[] = []

  if (typeof window !== 'undefined' && window.nudgeDesktop?.onReminderAction) {
    cleanups.push(window.nudgeDesktop.onReminderAction(onAction))
  }

  let disposed = false
  let handle: { remove: () => Promise<void> } | null = null
  if (isNativeApp()) {
    void loadPlugin().then(async (LocalNotifications) => {
      if (!LocalNotifications || disposed) return
      try {
        handle = await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
          const taskId = event?.notification?.extra?.taskId
          if (typeof taskId !== 'string' || !taskId) return
          const actionId = event.actionId
          if (actionId === 'done' || actionId === 'snooze') onAction({ taskId, action: actionId })
          else onAction({ taskId, action: 'open' })
        })
      } catch {
        /* ignore if listener fails */
      }
    })
  }

  return () => {
    disposed = true
    for (const off of cleanups) off()
    void handle?.remove().catch(() => {})
  }
}
