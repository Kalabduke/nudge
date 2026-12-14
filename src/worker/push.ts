// Web push for reminders, kept in D1. The site has no timer of its own, so a
// small outside scheduler calls /api/push/tick once a minute. That call sends a
// silent push to each device with a reminder that is due. The service worker
// then asks /api/push/due what to show and shows it. This works with the app
// closed.
//
// The keys are made once and kept in D1, so nothing must be set up by hand.

type Keys = { publicKey: string; privateJwk: string }

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_keys (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_jwk TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS push_devices (
    device TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    reminders TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    last_push INTEGER NOT NULL DEFAULT 0,
    secret_hash TEXT NOT NULL DEFAULT '',
    user_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS push_sent (
    device TEXT NOT NULL,
    reminder_key TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (device, reminder_key)
  )`,
  `CREATE TABLE IF NOT EXISTS push_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_tick INTEGER NOT NULL DEFAULT 0
  )`,
]

const ready = new WeakMap<D1Database, Promise<void>>()

export function ensurePushSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      for (const sql of SCHEMA) await db.prepare(sql).run()
      try {
        await db.prepare("ALTER TABLE push_devices ADD COLUMN secret_hash TEXT NOT NULL DEFAULT ''").run()
      } catch {
        /* column already exists */
      }
      try {
        await db.prepare('ALTER TABLE push_devices ADD COLUMN user_id TEXT').run()
      } catch {
        /* column already exists */
      }
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

const encoder = new TextEncoder()
const DEVICE_SECRET_RE = /^[0-9a-f]{32,128}$/i
const PUSH_HOST_EXACT = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
])
const PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsungosp.com',
  '.webpush.opera.com',
]

export function isAllowedPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 512) return false
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    const host = url.hostname.toLowerCase()
    if (PUSH_HOST_EXACT.has(host)) return true
    return PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)
  } catch {
    return false
  }
}

function sameHex(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** The site's push key pair, made on first use. */
async function keys(db: D1Database): Promise<Keys> {
  await ensurePushSchema(db)
  const row = await db.prepare('SELECT public_key, private_jwk FROM push_keys WHERE id = 1').first<{ public_key: string; private_jwk: string }>()
  if (row) return { publicKey: row.public_key, privateJwk: row.private_jwk }

  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const privateJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey))
  await db
    .prepare('INSERT INTO push_keys (id, public_key, private_jwk, created_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(publicKey, privateJwk, Date.now())
    .run()
  return { publicKey, privateJwk }
}

export async function publicKey(db: D1Database): Promise<string> {
  return (await keys(db)).publicKey
}

/** A signed VAPID token for one push service. */
async function vapidToken(privateJwk: string, audience: string): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(privateJwk), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const header = toBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const body = toBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 6 * 60 * 60,
        sub: 'mailto:nudge@freebuff.site',
      }),
    ),
  )
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(`${header}.${body}`))
  return `${header}.${body}.${toBase64Url(new Uint8Array(signature))}`
}

/** Wake one device: an empty push, so no message encryption is needed. */
async function wake(endpoint: string, siteKeys: Keys): Promise<boolean> {
  const audience = new URL(endpoint).origin
  const token = await vapidToken(siteKeys.privateJwk, audience)
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${token}, k=${siteKeys.publicKey}`,
      TTL: '120',
      'content-length': '0',
    },
  })
  // 404 and 410 mean the browser dropped this subscription.
  return response.ok || response.status === 201
}

export type PushReminder = { key: string; id: string; at: number; title: string; body: string }

const MAX_REMINDERS = 60
const KEEP_MS = 24 * 60 * 60 * 1000

export function cleanReminders(raw: unknown): PushReminder[] {
  if (!Array.isArray(raw)) return []
  const list: PushReminder[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const at = typeof r.at === 'number' ? r.at : 0
    const key = typeof r.key === 'string' ? r.key.slice(0, 120) : ''
    if (!key || !Number.isFinite(at) || at <= 0) continue
    list.push({
      key,
      id: typeof r.id === 'string' ? r.id.slice(0, 60) : '',
      at,
      title: typeof r.title === 'string' ? r.title.slice(0, 120) : 'Nudge',
      body: typeof r.body === 'string' ? r.body.slice(0, 200) : 'A task is due.',
    })
    if (list.length >= MAX_REMINDERS) break
  }
  return list
}

/** Save this device's push endpoint and the reminders it wants. */
export async function saveDevice(
  db: D1Database,
  device: string,
  secret: string,
  endpoint: string,
  reminders: PushReminder[],
  userId: string | null = null,
): Promise<void> {
  if (!isAllowedPushEndpoint(endpoint)) throw new Error('Invalid push endpoint.')
  if (!DEVICE_SECRET_RE.test(secret)) throw new Error('Invalid device secret.')
  await ensurePushSchema(db)
  const secretHash = await sha256Hex(secret)
  const existing = await db.prepare('SELECT secret_hash FROM push_devices WHERE device = ?').bind(device).first<{ secret_hash: string }>()
  if (existing && existing.secret_hash && !sameHex(existing.secret_hash, secretHash)) {
    throw new Error('Unauthorized device.')
  }
  await db
    .prepare(
      `INSERT INTO push_devices (device, endpoint, reminders, updated_at, last_push, secret_hash, user_id) VALUES (?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(device) DO UPDATE SET endpoint = excluded.endpoint, reminders = excluded.reminders, updated_at = excluded.updated_at, secret_hash = excluded.secret_hash, user_id = excluded.user_id`,
    )
    .bind(device, endpoint, JSON.stringify(reminders), Date.now(), secretHash, userId)
    .run()
  await db.prepare('DELETE FROM push_sent WHERE at < ?').bind(Date.now() - KEEP_MS).run()
}

/** Propagate synced reminder changes (completions/snoozes/edits) across all Web Push devices signed into this user. */
export async function syncUserPushReminders(db: D1Database, userId: string, reminders: PushReminder[]): Promise<void> {
  if (!userId) return
  await ensurePushSchema(db)
  await db
    .prepare('UPDATE push_devices SET reminders = ?, updated_at = ? WHERE user_id = ?')
    .bind(JSON.stringify(reminders.slice(0, MAX_REMINDERS)), Date.now(), userId)
    .run()
}

/** The reminders that are due now and not shown yet; marks them as shown. */
export async function takeDue(db: D1Database, device: string, secret: string): Promise<PushReminder[]> {
  if (!DEVICE_SECRET_RE.test(secret)) return []
  await ensurePushSchema(db)
  const row = await db
    .prepare('SELECT reminders, secret_hash FROM push_devices WHERE device = ?')
    .bind(device)
    .first<{ reminders: string; secret_hash: string }>()
  if (!row || !row.secret_hash) return []
  if (!sameHex(await sha256Hex(secret), row.secret_hash)) return []
  let reminders: PushReminder[] = []
  try {
    reminders = cleanReminders(JSON.parse(row.reminders))
  } catch {
    return []
  }
  const now = Date.now()
  const due = reminders.filter((r) => r.at <= now && r.at > now - KEEP_MS)
  if (!due.length) return []

  const shown = await db.prepare('SELECT reminder_key FROM push_sent WHERE device = ?').bind(device).all<{ reminder_key: string }>()
  const seen = new Set(shown.results.map((r) => r.reminder_key))
  const fresh = due.filter((r) => !seen.has(r.key))
  for (const reminder of fresh) {
    await db.prepare('INSERT OR IGNORE INTO push_sent (device, reminder_key, at) VALUES (?, ?, ?)').bind(device, reminder.key, now).run()
  }
  return fresh
}

const TICK_COOLDOWN_MS = 45_000

/**
 * One minute's work: wake every device that has a reminder due and not shown.
 * Safe to call more often than once a minute; it never sends twice.
 */
export async function runTick(db: D1Database, enforceCooldown = false): Promise<number> {
  await ensurePushSchema(db)
  const now = Date.now()
  if (enforceCooldown) {
    const prev = await db.prepare('SELECT last_tick FROM push_state WHERE id = 1').first<{ last_tick: number }>()
    if (prev && now - prev.last_tick < TICK_COOLDOWN_MS) return 0
  }
  await db
    .prepare('INSERT INTO push_state (id, last_tick) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET last_tick = excluded.last_tick')
    .bind(now)
    .run()

  const siteKeys = await keys(db)
  const devices = await db.prepare('SELECT device, endpoint, reminders, last_push FROM push_devices').all<{
    device: string
    endpoint: string
    reminders: string
    last_push: number
  }>()

  let sent = 0
  for (const row of devices.results) {
    if (!isAllowedPushEndpoint(row.endpoint)) continue
    let reminders: PushReminder[] = []
    try {
      reminders = cleanReminders(JSON.parse(row.reminders))
    } catch {
      continue
    }
    const due = reminders.filter((r) => r.at <= now && r.at > now - KEEP_MS)
    // One wake per reminder: if one was already sent to this device and the
    // service worker has not marked it yet, wait five minutes before a retry.
    if (!due.length || now - row.last_push < (row.last_push === 0 ? 45_000 : 300_000)) continue

    const shown = await db.prepare('SELECT reminder_key FROM push_sent WHERE device = ?').bind(row.device).all<{ reminder_key: string }>()
    const seen = new Set(shown.results.map((r) => r.reminder_key))
    if (due.every((r) => seen.has(r.key))) continue

    try {
      if (await wake(row.endpoint, siteKeys)) {
        sent++
        await db.prepare('UPDATE push_devices SET last_push = ? WHERE device = ?').bind(now, row.device).run()
      }
    } catch {
      /* a dead endpoint is not an error for the whole tick */
    }
  }
  return sent
}

/** What a device has on the server and how much was delivered, for checks. */
export async function deviceStatus(db: D1Database, device: string, secret: string) {
  if (!DEVICE_SECRET_RE.test(secret)) return null
  await ensurePushSchema(db)
  const row = await db
    .prepare('SELECT endpoint, reminders, updated_at, last_push, secret_hash FROM push_devices WHERE device = ?')
    .bind(device)
    .first<{ endpoint: string; reminders: string; updated_at: number; last_push: number; secret_hash: string }>()
  if (!row || !row.secret_hash) return null
  if (!sameHex(await sha256Hex(secret), row.secret_hash)) return null
  let reminders: PushReminder[] = []
  try {
    reminders = cleanReminders(JSON.parse(row.reminders))
  } catch {
    reminders = []
  }
  const sent = await db.prepare('SELECT COUNT(*) AS n FROM push_sent WHERE device = ?').bind(device).first<{ n: number }>()
  return {
    endpoint: row.endpoint.slice(0, 60),
    reminders: reminders.length,
    due: reminders.filter((r) => r.at <= Date.now()).length,
    delivered: sent?.n ?? 0,
    lastPush: row.last_push,
    updatedAt: row.updated_at,
    lastTick: await lastTick(db),
  }
}

/** When the last tick ran, for checking that the timer works. */
export async function lastTick(db: D1Database): Promise<number> {
  await ensurePushSchema(db)
  const row = await db.prepare('SELECT last_tick FROM push_state WHERE id = 1').first<{ last_tick: number }>()
  return row?.last_tick ?? 0
}
