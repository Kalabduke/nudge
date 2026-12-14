import { Hono } from 'hono'

import { cleanReminders, deviceStatus, lastTick, publicKey, runTick, saveDevice, takeDue } from './push'
import { readShare, saveShare } from './shares'
import {
  createSession,
  deleteSession,
  ensureSchema,
  upsertUser,
  userForToken,
  verifyGoogle,
  verifyTelegram,
  type Env,
} from './auth'

const app = new Hono<{ Bindings: Env }>()

const PRIVATE = { 'cache-control': 'no-store' }
const MAX_DATA_BYTES = 1_500_000

/** The session token, from `Authorization: Bearer …`. */
function bearer(c: { req: { header: (name: string) => string | undefined } }): string | undefined {
  const header = c.req.header('authorization')
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined
}

function badRequest(c: { json: (body: unknown, status: number) => Response }, message: string, status = 400) {
  return c.json({ error: message }, status)
}

// The packaged apps have their own origin, so the API is usable from them.
// It is safe without cookie credentials: every request needs a bearer token.
app.use('/api/*', async (c, next) => {
  c.header('access-control-allow-origin', '*')
  c.header('access-control-allow-headers', 'authorization, content-type')
  c.header('access-control-allow-methods', 'GET, POST, PUT, OPTIONS')
  c.header('access-control-max-age', '86400')
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  await next()
})

app.get('/api/health', (c) => c.json({ ok: true }))
app.all('/api/health', (c) => c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD' }))

// ---- Desktop app updates ------------------------------------------------------
// Redirect feed: /api/update/latest{,-linux}.yml -> the same file on the
// matching GitHub Release. electron-updater follows the redirect either
// way, so the 138 MB installer never passes through this Worker.
// Publishing is automatic: `npm run release` builds, uploads the files to
// GitHub (Kalabduke/nudge), and points this feed at that release. See
// scripts/publish-update.mjs. Until the first release exists, these
// endpoints answer 404, which the updater reads as "no update yet".
const UPDATE_REPO_BASE = 'https://github.com/Kalabduke/nudge/releases/download'

function updateFeed(c: { req: { path: string }; redirect: (url: string, status?: 301 | 302 | 303 | 307 | 308) => Response }, kind: 'linux' | 'win') {
  const file = kind === 'linux' ? 'latest-linux.yml' : 'latest.yml'
  return c.redirect(`${UPDATE_REPO_BASE}/latest/${file}`, 302)
}

app.get('/api/update/latest-linux.yml', (c) => updateFeed(c, 'linux'))
app.get('/api/update/latest.yml', (c) => updateFeed(c, 'win'))
app.get('/api/update/:file', (c) => {
  const file = c.req.param('file')
  const match = /^Nudge-(?:Setup-)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:-x86_64\.AppImage|\.exe(?:\.blockmap)?)$/.exec(file)
  if (!match) return badRequest(c, 'Not found.', 404)
  return c.redirect(`${UPDATE_REPO_BASE}/v${match[1]}/${file}`, 302)
})

app.get('/api/config', (c) => {
  const telegramToken = c.env.TELEGRAM_BOT_TOKEN
  const telegramBot = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '') ?? null
  return c.json(
    {
      telegramBot: telegramToken && telegramBot ? telegramBot : null,
      googleClientId: c.env.GOOGLE_CLIENT_ID || null,
    },
    200,
    { 'cache-control': 'public, max-age=300' },
  )
})

app.post('/api/auth/telegram', async (c) => {
  if (!c.env.TELEGRAM_BOT_TOKEN) return badRequest(c, 'Telegram sign-in is not set up.', 503)

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return badRequest(c, 'Bad request.')
  }

  try {
    const profile = await verifyTelegram(body, c.env.TELEGRAM_BOT_TOKEN)
    await ensureSchema(c.env.DB)
    const userId = await upsertUser(c.env.DB, 'telegram', profile.id, profile)
    const token = await createSession(c.env.DB, userId)
    return c.json(
      {
        token,
        user: { provider: 'telegram', name: profile.name, username: profile.username, photo: profile.photo },
      },
      200,
      PRIVATE,
    )
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not sign in.', 401)
  }
})

app.post('/api/auth/google', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) return badRequest(c, 'Google sign-in is not set up.', 503)

  let credential = ''
  try {
    const body = (await c.req.json()) as { credential?: unknown }
    credential = typeof body.credential === 'string' ? body.credential : ''
  } catch {
    return badRequest(c, 'Bad request.')
  }
  if (!credential) return badRequest(c, 'No Google credential.')

  try {
    const profile = await verifyGoogle(credential, c.env.GOOGLE_CLIENT_ID)
    await ensureSchema(c.env.DB)
    const userId = await upsertUser(c.env.DB, 'google', profile.id, profile)
    const token = await createSession(c.env.DB, userId)
    return c.json(
      {
        token,
        user: { provider: 'google', name: profile.name, username: profile.username, photo: profile.photo },
      },
      200,
      PRIVATE,
    )
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not sign in.', 401)
  }
})

app.post('/api/auth/logout', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    await deleteSession(c.env.DB, bearer(c))
  } catch {
    /* the client drops its token anyway */
  }
  return c.json({ ok: true }, 200, PRIVATE)
})

app.get('/api/me', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    return c.json({ user: found?.user ?? null }, 200, PRIVATE)
  } catch {
    return c.json({ user: null }, 200, PRIVATE)
  }
})

app.get('/api/data', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const row = await c.env.DB.prepare('SELECT json, updated_at, revision FROM sync_data WHERE user_id = ?').bind(found.id).first<{
      json: string
      updated_at: number
      revision: number
    }>()
    return c.json({ data: row ? { json: row.json, updatedAt: row.updated_at, revision: row.revision } : null }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not load your tasks.', 500)
  }
})

app.put('/api/data', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)

    let json = ''
    try {
      const body = (await c.req.json()) as { json?: unknown }
      json = typeof body.json === 'string' ? body.json : ''
    } catch {
      return badRequest(c, 'Bad request.')
    }
    if (!json.startsWith('{')) return badRequest(c, 'That is not Nudge data.')
    if (json.length > MAX_DATA_BYTES) return badRequest(c, 'Your data is too large to sync.', 413)

    const now = Date.now()
    await c.env.DB.prepare(
      `INSERT INTO sync_data (user_id, json, updated_at, revision) VALUES (?, ?, ?, 1)
       ON CONFLICT(user_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, revision = sync_data.revision + 1`,
    )
      .bind(found.id, json, now)
      .run()

    const row = await c.env.DB.prepare('SELECT revision FROM sync_data WHERE user_id = ?').bind(found.id).first<{ revision: number }>()
    return c.json({ ok: true, updatedAt: now, revision: row?.revision ?? 1 }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not save your tasks.', 500)
  }
})

// ---- Reminder push ---------------------------------------------------------------

app.get('/api/push/key', async (c) => {
  try {
    return c.json({ key: await publicKey(c.env.DB) }, 200, { 'cache-control': 'public, max-age=3600' })
  } catch {
    return c.json({ key: null }, 200, PRIVATE)
  }
})

app.post('/api/push/subscribe', async (c) => {
  let body: { device?: unknown; endpoint?: unknown; reminders?: unknown }
  try {
    body = (await c.req.json()) as typeof body
  } catch {
    return badRequest(c, 'Bad request.')
  }
  const device = typeof body.device === 'string' ? body.device.slice(0, 80) : ''
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
  if (!device || !/^https:\/\//.test(endpoint)) return badRequest(c, 'Bad request.')

  try {
    await saveDevice(c.env.DB, device, endpoint, cleanReminders(body.reminders))
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not save the reminder.')
  }
})

app.get('/api/push/due', async (c) => {
  const device = c.req.query('device') ?? ''
  if (!device) return c.json({ reminders: [] }, 200, PRIVATE)
  try {
    return c.json({ reminders: await takeDue(c.env.DB, device) }, 200, PRIVATE)
  } catch {
    return c.json({ reminders: [] }, 200, PRIVATE)
  }
})

// What one device has on the server; only useful for checks.
app.get('/api/push/status', async (c) => {
  const device = c.req.query('device') ?? ''
  if (!device) return c.json({ status: null }, 200, PRIVATE)
  try {
    return c.json({ status: await deviceStatus(c.env.DB, device) }, 200, PRIVATE)
  } catch {
    return c.json({ status: null }, 200, PRIVATE)
  }
})

// Called once a minute by an outside timer. Safe to call at any time.
app.get('/api/push/tick', async (c) => {
  try {
    return c.json({ sent: await runTick(c.env.DB), at: await lastTick(c.env.DB) }, 200, PRIVATE)
  } catch {
    return c.json({ sent: 0 }, 200, PRIVATE)
  }
})

// ---- Shared lists -----------------------------------------------------------------

app.post('/api/share', async (c) => {
  let body: { name?: unknown; tasks?: unknown }
  try {
    body = (await c.req.json()) as typeof body
  } catch {
    return badRequest(c, 'Bad request.')
  }
  try {
    const code = await saveShare(c.env.DB, typeof body.name === 'string' ? body.name : 'Shared list', body.tasks)
    if (!code) return badRequest(c, 'There is nothing to share in this list.')
    return c.json({ code }, 201, PRIVATE)
  } catch {
    return badRequest(c, 'Could not share this list.', 500)
  }
})

app.get('/api/share/:code', async (c) => {
  const code = c.req.param('code')
  if (!/^[a-z0-9]{4,20}$/.test(code)) return badRequest(c, 'Not found.', 404)
  try {
    const shared = await readShare(c.env.DB, code)
    if (!shared) return badRequest(c, 'Not found.', 404)
    return c.json(shared, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Not found.', 404)
  }
})

// Unknown API paths are a JSON 404, never the SPA's index.html.
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default {
  fetch: app.fetch,
  // The platform timer, when the host runs one for this site.
  scheduled: (_event: unknown, env: Env, ctx: { waitUntil: (task: Promise<unknown>) => void }) => {
    ctx.waitUntil(runTick(env.DB))
  },
}
