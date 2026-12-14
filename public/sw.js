// Nudge's service worker. It precaches the full app shell and lazy chunks so
// the installed Home Screen app opens and edits offline, then syncs when online.
const CACHE = 'tasky-shell-v11'
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => Promise.allSettled(SHELL.map((url) => cache.add(url)))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== 'nudge-push').map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/version.json') return

  // Pages: try the network with a fast timeout so offline / flaky cellular opens the cached Home Screen shell at once.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cached = (await caches.match('/')) || (await caches.match(request))
        const netPromise = fetch(request)
          .then(async (response) => {
            if (response && response.ok) {
              const cache = await caches.open(CACHE)
              await cache.put('/', response.clone())
            }
            return response
          })
          .catch(() => null)
        if (!cached) {
          const net = await netPromise
          return net || Response.error()
        }
        const quick = await Promise.race([
          netPromise,
          new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
        ])
        return quick || cached
      })(),
    )
    return
  }

  // Assets: cache first (built file names are hashed), then network + backfill cache.
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit
      return fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })
    }),
  )
})

// ---- Reminders -----------------------------------------------------------------

/** The id and secret the page gave us, kept in a cache so they survive a restart. */
async function deviceInfo() {
  try {
    const cache = await caches.open('nudge-push')
    const saved = await cache.match('/device')
    if (saved) {
      const data = await saved.json()
      if (data && typeof data.id === 'string') {
        return { id: data.id, secret: typeof data.secret === 'string' ? data.secret : '' }
      }
    }
  } catch {
    /* fall through */
  }
  return null
}

function show(entry) {
  return self.registration.showNotification(entry.title || 'Nudge', {
    body: entry.body || 'A task is due.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: entry.key || entry.tag,
    vibrate: [120, 60, 120],
    actions: [
      { action: 'done', title: 'Done' },
      { action: 'snooze', title: 'Snooze 10 min' },
    ],
    data: { url: entry.url || '/', taskId: entry.id || entry.taskId || null, key: entry.key || null },
  })
}

/** Leave a pressed action for the app, which carries it out on its next open. */
async function queueAction(taskId, action) {
  const cache = await caches.open('nudge-push')
  const saved = await cache.match('/actions')
  let list = []
  if (saved) {
    try {
      const parsed = await saved.json()
      if (Array.isArray(parsed)) list = parsed
    } catch {
      list = []
    }
  }
  list.push({ taskId, action, at: Date.now() })
  await cache.put('/actions', new Response(JSON.stringify(list.slice(-50))))
}

/** A push woke us: ask the server what is due and show it. */
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const due = []
      const info = await deviceInfo()
      if (info && info.id) {
        try {
          const response = await fetch(`/api/push/due?device=${encodeURIComponent(info.id)}`, {
            cache: 'no-store',
            headers: info.secret ? { 'x-device-secret': info.secret } : {},
          })
          const data = await response.json()
          for (const reminder of data.reminders || []) due.push(reminder)
        } catch {
          /* offline: show a plain reminder below */
        }
      }
      if (due.length) {
        for (const reminder of due) await show(reminder)
        return
      }
      // Nothing is due: stay quiet. A wake with no reminder must never
      // become a "A task is due." popup, or it repeats every minute.
      let payload = null
      try {
        payload = event.data ? event.data.json() : null
      } catch {
        payload = null
      }
      if (payload && payload.title) await show(payload)
    })(),
  )
})

/**
 * Tapping a reminder opens Nudge. The Done and Snooze buttons leave a queued
 * action and open the app, which then applies it.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const url = data.url || '/'
  const action = event.action
  event.waitUntil(
    (async () => {
      if ((action === 'done' || action === 'snooze') && data.taskId) {
        try {
          await queueAction(data.taskId, action)
        } catch {
          /* the app can still be opened */
        }
      }
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of list) {
        if ('focus' in client) {
          try {
            await client.focus()
            if (client.postMessage) client.postMessage({ type: 'reminder-action' })
          } catch {
            /* ignore */
          }
          return
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
