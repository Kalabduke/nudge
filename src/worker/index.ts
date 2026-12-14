import { Hono } from 'hono'

import { cleanReminders, deviceStatus, lastTick, publicKey, runTick, saveDevice, takeDue } from './push'
import { readShare, saveShare } from './shares'
import {
  claimTelegramChallenge,
  completeTelegramChallenge,
  createSession,
  deleteSession,
  ensureSchema,
  isTelegramChallengePending,
  startTelegramChallenge,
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

const ALLOWED_ORIGINS = new Set([
  'https://tasky-ovgbgk.freebuff.site',
  'https://tasky-ovgbgk-preview.freebuff.site',
  'tasky://app',
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
])

// The packaged apps have their own origin, so the API is usable from them.
// It is safe without cookie credentials: every request needs a bearer token.
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin')
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    c.header('access-control-allow-origin', origin)
    c.header('vary', 'Origin')
  }
  c.header('access-control-allow-headers', 'authorization, content-type, x-device-secret')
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

const TELEGRAM_RELAY_ORIGIN = 'https://tasky-ovgbgk.freebuff.site'

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function telegramLoginHtml(bot: string | null, state: string, pending: boolean): string {
  const safeStateJson = JSON.stringify(state).replace(/</g, '\\u003c')
  const body = !bot
    ? '<p class="note err">Telegram sign-in is not set up on this site.</p>'
    : !pending
      ? '<p class="note err">This sign-in link has expired or was already used. Start again from Nudge.</p>'
      : `<p class="note" id="msg">Tap below to sign in to Nudge with Telegram.</p>
         <div class="widget">
           <script async src="https://telegram.org/js/telegram-widget.js?22"
             data-telegram-login="${escapeHtml(bot)}"
             data-size="large"
             data-radius="12"
             data-userpic="false"
             data-request-access="write"
             data-onauth="onNudgeTelegram(user)"></script>
         </div>
         <script>
           var STATE = ${safeStateJson};
           function onNudgeTelegram(user) {
             var msg = document.getElementById('msg');
             msg.className = 'note';
             msg.textContent = 'Finishing sign-in...';
             fetch('/api/auth/telegram/complete', {
               method: 'POST',
               headers: { 'content-type': 'application/json' },
               body: JSON.stringify(Object.assign({ state: STATE }, user))
             }).then(function(r) {
               return r.json().then(function(b) { return { ok: r.ok, body: b }; });
             }).then(function(res) {
               if (!res.ok) throw new Error((res.body && res.body.error) || 'Could not sign in.');
               msg.className = 'note ok';
               msg.textContent = 'Signed in! Return to Nudge — you can close this tab.';
               var w = document.querySelector('.widget');
               if (w) w.style.display = 'none';
             }).catch(function(err) {
               msg.className = 'note err';
               msg.textContent = err && err.message ? err.message : 'Could not sign in.';
             });
           }
         </script>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Sign in to Nudge</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#f2f6f9; color:#1c1d21; font:15px/1.5 system-ui,-apple-system,sans-serif; padding:24px; }
  main { width:100%; max-width:380px; background:#fff; border:1px solid #e4e8ee; border-radius:20px; padding:28px 24px; box-shadow:0 16px 40px rgba(15,23,42,.08); text-align:center; }
  h1 { margin:0 0 8px; font-size:20px; }
  .note { margin:0 0 20px; color:#5a6270; font-size:14px; }
  .note.ok { color:#15803d; font-weight:600; margin-bottom:0; }
  .note.err { color:#b91c1c; margin-bottom:0; }
  .widget { display:flex; justify-content:center; min-height:42px; }
</style>
</head>
<body>
<main>
  <h1>Nudge</h1>
  ${body}
</main>
</body>
</html>`
}

app.post('/api/auth/telegram/start', async (c) => {
  const bot = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '')
  if (!c.env.TELEGRAM_BOT_TOKEN || !bot) return badRequest(c, 'Telegram sign-in is not set up.', 503)
  try {
    await ensureSchema(c.env.DB)
    const { state, claimSecret, expiresAt } = await startTelegramChallenge(c.env.DB)
    return c.json(
      {
        state,
        claimSecret,
        expiresAt,
        loginUrl: `${TELEGRAM_RELAY_ORIGIN}/api/auth/telegram/login?state=${state}`,
      },
      200,
      PRIVATE,
    )
  } catch {
    return badRequest(c, 'Could not start Telegram sign-in.', 500)
  }
})

app.get('/api/auth/telegram/login', async (c) => {
  const bot = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '') ?? null
  const state = c.req.query('state') ?? ''
  let pending = false
  if (c.env.TELEGRAM_BOT_TOKEN && bot && state) {
    try {
      await ensureSchema(c.env.DB)
      pending = await isTelegramChallengePending(c.env.DB, state)
    } catch {
      pending = false
    }
  }
  return c.html(telegramLoginHtml(c.env.TELEGRAM_BOT_TOKEN ? bot : null, state, pending), 200, PRIVATE)
})

app.post('/api/auth/telegram/complete', async (c) => {
  if (!c.env.TELEGRAM_BOT_TOKEN) return badRequest(c, 'Telegram sign-in is not set up.', 503)
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return badRequest(c, 'Bad request.')
  }
  const state = typeof body.state === 'string' ? body.state : ''
  const data = { ...body }
  delete data.state
  try {
    await ensureSchema(c.env.DB)
    await completeTelegramChallenge(c.env.DB, state, data, c.env.TELEGRAM_BOT_TOKEN)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not sign in.', 401)
  }
})

app.post('/api/auth/telegram/claim', async (c) => {
  let body: { state?: unknown; claimSecret?: unknown }
  try {
    body = (await c.req.json()) as typeof body
  } catch {
    return badRequest(c, 'Bad request.')
  }
  const state = typeof body.state === 'string' ? body.state : ''
  const claimSecret = typeof body.claimSecret === 'string' ? body.claimSecret : ''
  try {
    await ensureSchema(c.env.DB)
    const result = await claimTelegramChallenge(c.env.DB, state, claimSecret)
    if (result === 'pending') return c.json({ status: 'pending' }, 200, PRIVATE)
    return c.json({ status: 'ok', token: result.token, user: result.user }, 200, PRIVATE)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not complete Telegram sign-in.', 401)
  }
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
  let body: { device?: unknown; secret?: unknown; endpoint?: unknown; reminders?: unknown }
  try {
    body = (await c.req.json()) as typeof body
  } catch {
    return badRequest(c, 'Bad request.')
  }
  const device = typeof body.device === 'string' ? body.device.slice(0, 80) : ''
  const secret = typeof body.secret === 'string' ? body.secret : (c.req.header('x-device-secret') ?? '')
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
  if (!device || !secret || !/^https:\/\//.test(endpoint)) return badRequest(c, 'Bad request.')

  try {
    await saveDevice(c.env.DB, device, secret, endpoint, cleanReminders(body.reminders))
    return c.json({ ok: true }, 200, PRIVATE)
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not save the reminder.'
    const status = msg === 'Unauthorized device.' ? 401 : 400
    return badRequest(c, msg, status)
  }
})

app.get('/api/push/due', async (c) => {
  const device = c.req.query('device') ?? ''
  const secret = c.req.header('x-device-secret') ?? ''
  if (!device || !secret) return c.json({ reminders: [] }, 200, PRIVATE)
  try {
    return c.json({ reminders: await takeDue(c.env.DB, device, secret) }, 200, PRIVATE)
  } catch {
    return c.json({ reminders: [] }, 200, PRIVATE)
  }
})

// What one device has on the server; only useful for checks.
app.get('/api/push/status', async (c) => {
  const device = c.req.query('device') ?? ''
  const secret = c.req.header('x-device-secret') ?? ''
  if (!device || !secret) return c.json({ status: null }, 200, PRIVATE)
  try {
    return c.json({ status: await deviceStatus(c.env.DB, device, secret) }, 200, PRIVATE)
  } catch {
    return c.json({ status: null }, 200, PRIVATE)
  }
})

// Called once a minute by an outside timer; cooldown-gated against spam.
app.get('/api/push/tick', async (c) => {
  try {
    return c.json({ sent: await runTick(c.env.DB, true), at: await lastTick(c.env.DB) }, 200, PRIVATE)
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
