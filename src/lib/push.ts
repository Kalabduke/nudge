// Web push for reminders. The browser subscription and the reminder list go to
// Nudge's Worker, which wakes this device when a reminder is due. The service
// worker then shows it, so a reminder arrives with the app closed.

import type { Task } from '../app/store'
import { apiUrl, getToken } from './account'
import { isNativeApp } from './reminders'

const DEVICE_KEY = 'nudge:push-device'
const SECRET_KEY = 'nudge:push-secret'
/** The service worker reads the device id and secret from here. */
const HANDOFF = 'nudge-push'
const MAX_PUSH_REMINDERS = 50

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    !isNativeApp() &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  )
}

function deviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY)
    if (saved) return saved
  } catch {
    /* storage blocked: use a fresh id each time */
  }
  const id = crypto.randomUUID()
  try {
    localStorage.setItem(DEVICE_KEY, id)
  } catch {
    /* ignore */
  }
  return id
}

function deviceSecret(): string {
  try {
    const saved = localStorage.getItem(SECRET_KEY)
    if (saved && /^[0-9a-f]{64}$/i.test(saved)) return saved
  } catch {
    /* storage blocked */
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const secret = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  try {
    localStorage.setItem(SECRET_KEY, secret)
  } catch {
    /* ignore */
  }
  return secret
}

/** Hand the device id and secret to the service worker, which needs them while closed. */
async function handoff(id: string, secret: string): Promise<void> {
  try {
    const cache = await caches.open(HANDOFF)
    await cache.put('/device', new Response(JSON.stringify({ id, secret })))
  } catch {
    /* the worker falls back to its own id */
  }
}

function applicationKey(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function siteKey(): Promise<string | null> {
  try {
    const response = await fetch(apiUrl('/api/push/key'))
    const body = (await response.json()) as { key?: string | null }
    return typeof body.key === 'string' && body.key ? body.key : null
  } catch {
    return null
  }
}

async function worker(): Promise<ServiceWorkerRegistration | null> {
  try {
    const ready = await navigator.serviceWorker.getRegistration()
    if (ready) return ready
    await navigator.serviceWorker.register('/sw.js')
    return await navigator.serviceWorker.ready
  } catch {
    return null
  }
}

/** Turn on closed-app reminders: permission, a push subscription, a device id. */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported()) return false
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') return false

  const registration = await worker()
  if (!registration) return false

  try {
    let subscription = await registration.pushManager.getSubscription()
    if (!subscription) {
      const key = await siteKey()
      if (!key) return false
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationKey(key),
      })
    }
    const id = deviceId()
    const secret = deviceSecret()
    await handoff(id, secret)
    await send(id, secret, subscription.endpoint, [])
    return true
  } catch {
    return false
  }
}

type PushReminderPayload = { key: string; id?: string; at: number; title: string; body: string }

async function send(device: string, secret: string, endpoint: string, reminders: PushReminderPayload[]): Promise<void> {
  const token = getToken()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  await fetch(apiUrl('/api/push/subscribe'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ device, secret, endpoint, reminders }),
  })
}

/** Send the current reminders to the server; does nothing when push is off. */
export async function publishPushReminders(tasks: Task[], fired: string[] = []): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    if (!subscription) return
    const id = deviceId()
    const secret = deviceSecret()
    await handoff(id, secret)
    const now = Date.now()
    const firedSet = new Set(fired)
    const reminders = tasks
      .filter((task) => !task.done && task.remindAt !== null && task.remindAt > now - 24 * 60 * 60 * 1000 && !firedSet.has(`${task.id}:${task.remindAt}`))
      .sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0))
      .slice(0, MAX_PUSH_REMINDERS)
      .map((task) => ({
        key: `${task.id}:${task.remindAt}`,
        id: task.id,
        at: task.remindAt!,
        title: task.title,
        body: task.notes.trim() ? task.notes.trim().split('\n')[0].slice(0, 160) : 'Nudge reminder',
      }))
    await send(id, secret, subscription.endpoint, reminders)
  } catch {
    /* reminders on the server are a bonus: never break the app */
  }
}

/**
 * While Nudge is open, ask the server to check for due reminders once a minute.
 * This delivers reminders to devices whose app is closed, even before an
 * outside timer is set up.
 */
export function startReminderTicker(): () => void {
  if (!pushSupported()) return () => {}
  const ping = () => {
    if (document.visibilityState !== 'visible') return
    void fetch(apiUrl('/api/push/tick'), { cache: 'no-store' }).catch(() => {})
  }
  ping()
  const timer = window.setInterval(ping, 60_000)
  return () => window.clearInterval(timer)
}

/** True when this device already gets closed-app reminders. */
export async function pushReady(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    return !!(await registration?.pushManager.getSubscription())
  } catch {
    return false
  }
}
