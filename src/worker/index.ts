import { Hono } from 'hono'

import { cleanReminders, deviceStatus, lastTick, publicKey, runTick, saveDevice, syncUserPushReminders, takeDue, type PushReminder } from './push'
import { readShare, saveShare } from './shares'
import { deleteFile, deleteSpaceFiles, deleteUserFiles, ensureFilesSchema, getFileMeta, MAX_FILE_BYTES, readFileBytes, saveFile } from './files'
import { createMcpToken, createOAuthCode, ensureMcpSchema, ensureOAuthSchema, handleMcp, importDriveFile, oauthClient, registerOAuthClient, exchangeOAuthCode } from './mcp'
import { aiRateLimit } from './ratelimit'
import { exchangeOidcCode, oidcConfig, oidcDiscovery, pkceChallenge, verifyOidcToken } from './oidc'
import {
  createInvite,
  createSpace,
  deleteSpace,
  ensureSpacesSchema,
  getSpace,
  joinByCode,
  listMembers,
  listSpaces,
  memberRole,
  parseMemberRole,
  removeMember,
  setMemberRole,
  updateSpace,
} from './spaces'
import {
  claimAuthChallenge,
  completeAuthChallenge,
  createSession,
  deleteSession,
  randomToken,
  ensureSchema,
  isAuthChallengePending,
  startAuthChallenge,
  upsertUser,
  userForToken,
  verifyGoogle,
  verifyTelegram,
  type Env,
} from './auth'

const app = new Hono<{ Bindings: Env }>()

// Security headers for every answer. The HTML pages (login relay and the app
// shell) get a content security policy too. Keys never leave the Worker.
app.use('*', async (c, next) => {
  await next()
  const headers = new Headers(c.res.headers)
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  headers.set('x-frame-options', 'SAMEORIGIN')
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()')
  headers.set('cross-origin-opener-policy', 'same-origin-allow-popups')
  if (c.req.url.startsWith('https://')) headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  if ((headers.get('content-type') || '').includes('text/html')) {
    headers.set(
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com https://telegram.org; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src https://accounts.google.com https://oauth.telegram.org https://telegram.org; object-src 'none'; base-uri 'self'; form-action 'self'",
    )
  }
  c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers })
})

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
  c.header('access-control-allow-headers', 'authorization, content-type, x-device-secret, x-file-name, x-file-type')
  c.header('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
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
// GitHub (Kalabduke/nudge-tasks), and points this feed at that release. See
// scripts/publish-update.mjs. Until the first release exists, these
// endpoints answer 404, which the updater reads as "no update yet".
const UPDATE_REPO_BASE = 'https://github.com/Kalabduke/nudge-tasks/releases/download'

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
      oidcName: oidcConfig(c.env)?.name ?? null,
      ai: Boolean(c.env.AI_API_KEY),
    },
    200,
    { 'cache-control': 'public, max-age=300' },
  )
})

const AUTH_RELAY_ORIGIN = 'https://tasky-ovgbgk.freebuff.site'

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function authRelayShell(body: string): string {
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
  return authRelayShell(body)
}

function googleLoginHtml(clientId: string | null, state: string, pending: boolean, oauthState: string = ''): string {
  const safeStateJson = JSON.stringify(state).replace(/</g, '\\u003c')
  const safeClientIdJson = JSON.stringify(clientId ?? '').replace(/</g, '\\u003c')
  const body = !clientId
    ? '<p class="note err">Google sign-in is not set up on this site.</p>'
    : !pending
      ? '<p class="note err">This sign-in link has expired or was already used. Start again from Nudge.</p>'
      : `<p class="note" id="msg">Tap below to sign in to Nudge with Google.</p>
         <div class="widget" id="g-btn"></div>
         <script>
           var STATE = ${safeStateJson};
           var CLIENT_ID = ${safeClientIdJson};
           function initGoogle() {
             if (!window.google || !window.google.accounts) return;
             window.google.accounts.id.initialize({
               client_id: CLIENT_ID,
               locale: 'en',
               callback: function(response) {
                 var msg = document.getElementById('msg');
                 msg.className = 'note';
                 msg.textContent = 'Finishing sign-in...';
                 fetch('/api/auth/google/complete', {
                   method: 'POST',
                   headers: { 'content-type': 'application/json' },
                   body: JSON.stringify({ state: STATE, credential: response.credential })
                 }).then(function(r) {
                   return r.json().then(function(b) { return { ok: r.ok, body: b }; });
                 }).then(function(res) {
                   if (!res.ok) throw new Error((res.body && res.body.error) || 'Could not sign in.');
                   msg.className = 'note ok';
                   msg.textContent = 'Signed in! Redirecting...';
                   var w = document.getElementById('g-btn');
                   if (w) w.style.display = 'none';
                   if (${JSON.stringify(oauthState)}) {
                     window.location.href = '/oauth/callback?state=' + encodeURIComponent(${JSON.stringify(oauthState)});
                   }
                 }).catch(function(err) {
                   msg.className = 'note err';
                   msg.textContent = err && err.message ? err.message : 'Could not sign in.';
                 });
               }
             });
             window.google.accounts.id.renderButton(document.getElementById('g-btn'), {
               type: 'standard', theme: 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', width: '260'
             });
           }
         </script>
         <script src="https://accounts.google.com/gsi/client?hl=en" async defer onload="initGoogle()"></script>`
  return authRelayShell(body)
}

async function handleRelayStart(c: { env: Env; json: (body: unknown, status: number, headers?: Record<string, string>) => Response }, provider: 'telegram' | 'google') {
  const ready =
    provider === 'telegram'
      ? Boolean(c.env.TELEGRAM_BOT_TOKEN && c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, ''))
      : Boolean(c.env.GOOGLE_CLIENT_ID)
  if (!ready) {
    return badRequest(c, `${provider === 'telegram' ? 'Telegram' : 'Google'} sign-in is not set up.`, 503)
  }
  try {
    await ensureSchema(c.env.DB)
    const { state, claimSecret, expiresAt } = await startAuthChallenge(c.env.DB, provider)
    return c.json(
      {
        state,
        claimSecret,
        expiresAt,
        loginUrl: `${AUTH_RELAY_ORIGIN}/api/auth/${provider}/login?state=${state}`,
      },
      200,
      PRIVATE,
    )
  } catch {
    return badRequest(c, `Could not start ${provider === 'telegram' ? 'Telegram' : 'Google'} sign-in.`, 500)
  }
}

async function handleRelayClaim(
  c: { env: Env; req: { json: () => Promise<unknown> }; json: (body: unknown, status: number, headers?: Record<string, string>) => Response },
  provider: 'telegram' | 'google' | 'oidc',
) {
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
    const result = await claimAuthChallenge(c.env.DB, provider, state, claimSecret)
    if (result === 'pending') return c.json({ status: 'pending' }, 200, PRIVATE)
    return c.json({ status: 'ok', token: result.token, user: result.user }, 200, PRIVATE)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not complete sign-in.', 401)
  }
}

app.post('/api/auth/telegram/start', (c) => handleRelayStart(c, 'telegram'))
app.post('/api/auth/google/start', (c) => handleRelayStart(c, 'google'))

app.get('/api/auth/telegram/login', async (c) => {
  const bot = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '') ?? null
  const state = c.req.query('state') ?? ''
  let pending = false
  if (c.env.TELEGRAM_BOT_TOKEN && bot && state) {
    try {
      await ensureSchema(c.env.DB)
      pending = await isAuthChallengePending(c.env.DB, 'telegram', state)
    } catch {
      pending = false
    }
  }
  return c.html(telegramLoginHtml(c.env.TELEGRAM_BOT_TOKEN ? bot : null, state, pending), 200, PRIVATE)
})

app.get('/api/auth/google/login', async (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID || null
  const state = c.req.query('state') ?? ''
  const oauthState = c.req.query('oauth') ?? ''
  let pending = false
  if (clientId && state) {
    try {
      await ensureSchema(c.env.DB)
      pending = await isAuthChallengePending(c.env.DB, 'google', state)
    } catch {
      pending = false
    }
  }
  return c.html(googleLoginHtml(clientId, state, pending, oauthState), 200, PRIVATE)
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
    await completeAuthChallenge(c.env.DB, 'telegram', state, () => verifyTelegram(data, c.env.TELEGRAM_BOT_TOKEN!))
    return c.json({ ok: true }, 200, PRIVATE)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not sign in.', 401)
  }
})

app.post('/api/auth/google/complete', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) return badRequest(c, 'Google sign-in is not set up.', 503)
  let state = ''
  let credential = ''
  try {
    const body = (await c.req.json()) as { state?: unknown; credential?: unknown }
    state = typeof body.state === 'string' ? body.state : ''
    credential = typeof body.credential === 'string' ? body.credential : ''
  } catch {
    return badRequest(c, 'Bad request.')
  }
  if (!credential) return badRequest(c, 'No Google credential.')
  try {
    await ensureSchema(c.env.DB)
    await completeAuthChallenge(c.env.DB, 'google', state, () => verifyGoogle(credential, c.env.GOOGLE_CLIENT_ID!))
    return c.json({ ok: true }, 200, PRIVATE)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'Could not sign in.', 401)
  }
})

app.post('/api/auth/telegram/claim', (c) => handleRelayClaim(c, 'telegram'))
app.post('/api/auth/google/claim', (c) => handleRelayClaim(c, 'google'))

// ---- OpenID Connect single sign-on -----------------------------------------

const OIDC_REDIRECT_URI = `${AUTH_RELAY_ORIGIN}/api/auth/oidc/callback`

app.post('/api/auth/oidc/start', async (c) => {
  const config = oidcConfig(c.env)
  if (!config) return badRequest(c, 'Single sign-on is not set up.', 503)
  try {
    await ensureSchema(c.env.DB)
    const { state, claimSecret, expiresAt } = await startAuthChallenge(c.env.DB, 'oidc')
    const verifier = randomToken() + randomToken()
    const nonce = randomToken()
    await c.env.DB.prepare('INSERT INTO oidc_states (state, verifier, nonce, expires_at) VALUES (?, ?, ?, ?)').bind(state, verifier, nonce, expiresAt).run()
    return c.json({ state, claimSecret, expiresAt, loginUrl: `${AUTH_RELAY_ORIGIN}/api/auth/oidc/login?state=${state}` }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not start single sign-on.', 500)
  }
})

app.get('/api/auth/oidc/login', async (c) => {
  const config = oidcConfig(c.env)
  if (!config) return badRequest(c, 'Single sign-on is not set up.', 503)
  const state = c.req.query('state') ?? ''
  if (!/^[0-9a-f]{64}$/.test(state)) return c.html(authRelayShell('<p class="note err">Invalid sign-in link.</p>'), 400, PRIVATE)
  try {
    await ensureSchema(c.env.DB)
    const pending = await isAuthChallengePending(c.env.DB, 'oidc', state)
    const row = await c.env.DB.prepare('SELECT verifier, nonce, expires_at FROM oidc_states WHERE state = ?')
      .bind(state)
      .first<{ verifier: string; nonce: string; expires_at: number }>()
    if (!pending || !row || row.expires_at <= Date.now()) {
      return c.html(authRelayShell('<p class="note err">This sign-in link has expired or was already used. Start again from Nudge.</p>'), 400, PRIVATE)
    }
    const discovery = await oidcDiscovery(config.issuer)
    const url = new URL(discovery.authorization_endpoint)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', config.clientId)
    url.searchParams.set('redirect_uri', OIDC_REDIRECT_URI)
    url.searchParams.set('scope', 'openid email profile')
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', row.nonce)
    url.searchParams.set('code_challenge', await pkceChallenge(row.verifier))
    url.searchParams.set('code_challenge_method', 'S256')
    return c.redirect(url.toString(), 302)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not start single sign-on.'
    return c.html(authRelayShell(`<p class="note err">${escapeHtml(message)}</p>`), 502, PRIVATE)
  }
})

app.get('/api/auth/oidc/callback', async (c) => {
  const config = oidcConfig(c.env)
  if (!config) return badRequest(c, 'Single sign-on is not set up.', 503)
  const state = c.req.query('state') ?? ''
  const code = c.req.query('code') ?? ''
  const fail = c.req.query('error_description') || c.req.query('error')
  if (fail) return c.html(authRelayShell(`<p class="note err">${escapeHtml(String(fail))}</p>`), 400, PRIVATE)
  if (!/^[0-9a-f]{64}$/.test(state) || !code) {
    return c.html(authRelayShell('<p class="note err">Invalid sign-in reply.</p>'), 400, PRIVATE)
  }
  try {
    await ensureSchema(c.env.DB)
    const row = await c.env.DB.prepare('SELECT verifier, nonce, expires_at FROM oidc_states WHERE state = ?')
      .bind(state)
      .first<{ verifier: string; nonce: string; expires_at: number }>()
    if (!row || row.expires_at <= Date.now()) {
      return c.html(authRelayShell('<p class="note err">This sign-in link has expired. Start again from Nudge.</p>'), 400, PRIVATE)
    }
    const discovery = await oidcDiscovery(config.issuer)
    const idToken = await exchangeOidcCode(discovery, config, code, OIDC_REDIRECT_URI, row.verifier)
    await completeAuthChallenge(c.env.DB, 'oidc', state, () =>
      verifyOidcToken(idToken, {
        issuer: config.issuer,
        clientId: config.clientId,
        nonce: row.nonce,
        jwksUri: discovery.jwks_uri,
        allowedDomains: c.env.OIDC_ALLOWED_EMAIL_DOMAINS,
      }),
    )
    await c.env.DB.prepare('DELETE FROM oidc_states WHERE state = ?').bind(state).run()
    return c.html(authRelayShell('<p class="note ok">Signed in! Return to Nudge — you can close this tab.</p>'), 200, PRIVATE)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not sign in.'
    return c.html(authRelayShell(`<p class="note err">${escapeHtml(message)}</p>`), 400, PRIVATE)
  }
})

app.post('/api/auth/oidc/claim', (c) => handleRelayClaim(c, 'oidc'))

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

const AI_PROMPTS: Record<string, string> = {
  summary: 'Summarize the task notes in one or two short sentences. Reply with plain text only.',
  subtasks: 'Suggest 3 to 5 short subtasks for this task. Reply with one subtask per line, no numbers or bullets.',
  rewrite: 'Rewrite the task title to be clear, short and direct. Reply with the title only, on one line.',
}

// AI helper: a small proxy so the API key never reaches the browser. Sign-in required.
app.post('/api/ai', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const limited = await aiRateLimit(c.env.DB, found.id)
    if (!limited.ok) {
      return c.json({ error: 'Too many AI requests. Try again later.' }, 429, { ...PRIVATE, 'retry-after': String(limited.retryAfter) })
    }
    const key = c.env.AI_API_KEY
    if (!key) return badRequest(c, 'AI is not set up. Add AI_API_KEY in Secrets, then redeploy.', 503)

    let body: { mode?: unknown; title?: unknown; notes?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const mode = typeof body.mode === 'string' ? body.mode : ''
    const prompt = AI_PROMPTS[mode]
    if (!prompt) return badRequest(c, 'Unknown AI action.')
    const title = typeof body.title === 'string' ? body.title.slice(0, 300) : ''
    const notes = typeof body.notes === 'string' ? body.notes.slice(0, 3000) : ''
    if (!title.trim() && !notes.trim()) return badRequest(c, 'Add a title or notes first.')

    const base = (c.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')
    if (!base.startsWith('https://')) return badRequest(c, 'AI_BASE_URL must use https.', 500)
    // AgentRouter and similar gateways only accept known coding-client names.
    const agentRouter = base.includes('agentrouter.org')
    const userAgent = c.env.AI_USER_AGENT?.trim() || (agentRouter ? 'claude-cli/1.0.60 (external, cli)' : '')
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        ...(userAgent ? { 'user-agent': userAgent } : {}),
      },
      body: JSON.stringify({
        model: c.env.AI_MODEL || 'gpt-4o-mini',
        temperature: 0.3,
        max_tokens: 400,
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: `Title: ${title}\nNotes: ${notes}` },
        ],
      }),
    })
    if (!res.ok) return badRequest(c, 'The AI service did not answer. Try again later.', 502)
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] }
    const raw = data?.choices?.[0]?.message?.content
    const text = typeof raw === 'string' ? raw.trim().slice(0, 4000) : ''
    if (!text) return badRequest(c, 'The AI service returned no text.', 502)
    return c.json({ text }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not reach the AI service.', 502)
  }
})

async function tokenHash(token: string | undefined): Promise<string | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

app.get('/api/sessions', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const current = await tokenHash(bearer(c))
    const rows = await c.env.DB.prepare('SELECT token, created_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC').bind(found.id).all<{ token: string; created_at: number }>()
    const sessions = (rows?.results ?? []).map((r) => ({ createdAt: r.created_at, current: r.token === current }))
    return c.json({ sessions }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not load sessions.', 500)
  }
})

app.post('/api/sessions/revoke-others', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const current = await tokenHash(bearer(c))
    if (!current) return badRequest(c, 'Sign in first.', 401)
    const result = await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').bind(found.id, current).run()
    return c.json({ ok: true, removed: Number(result?.meta?.changes ?? 0) }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not sign out other devices.', 500)
  }
})

// ---- Shared team spaces ---------------------------------------------------

app.get('/api/spaces', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    return c.json({ spaces: await listSpaces(c.env.DB, found.id) }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not load team spaces.', 500)
  }
})

app.post('/api/spaces', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    let body: { name?: unknown; json?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
    if (!name) return badRequest(c, 'Type a name for the team space.')
    const json = typeof body.json === 'string' && body.json.startsWith('{') ? body.json : '{"tasks":[],"lists":[]}'
    if (json.length > MAX_DATA_BYTES) return badRequest(c, 'Your data is too large to sync.', 413)
    const space = await createSpace(c.env.DB, name, found.id, json)
    return c.json({ space }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not create the team space.', 500)
  }
})

app.post('/api/spaces/join', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    let body: { code?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (!code) return badRequest(c, 'Type an invite code.')
    const joined = await joinByCode(c.env.DB, code, found.id)
    if (!joined) return badRequest(c, 'That invite code is not valid or has expired.', 404)
    return c.json({ space: { ...joined, already: undefined }, already: joined.already }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not join the team space.', 500)
  }
})

app.get('/api/spaces/:id', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
    const space = await getSpace(c.env.DB, id)
    if (!space) return badRequest(c, 'Team space not found.', 404)
    return c.json(
      { space: { id: space.id, name: space.name, role, json: space.json, updatedAt: space.updated_at, revision: space.revision } },
      200,
      PRIVATE,
    )
  } catch {
    return badRequest(c, 'Could not load the team space.', 500)
  }
})

app.put('/api/spaces/:id', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
    if (role !== 'owner' && role !== 'editor') return badRequest(c, 'You cannot edit tasks in this team space.', 403)
    let json = ''
    try {
      const body = (await c.req.json()) as { json?: unknown }
      json = typeof body.json === 'string' ? body.json : ''
    } catch {
      return badRequest(c, 'Bad request.')
    }
    if (!json.startsWith('{')) return badRequest(c, 'That is not Nudge data.')
    if (json.length > MAX_DATA_BYTES) return badRequest(c, 'Your data is too large to sync.', 413)
    const saved = await updateSpace(c.env.DB, id, json)
    return c.json({ ok: true, updatedAt: saved.updatedAt, revision: saved.revision }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not save the team space.', 500)
  }
})

app.post('/api/spaces/:id/invite', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (role !== 'owner') return badRequest(c, 'Only the owner can invite people.', 403)
    let body: { role?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const inviteRole = parseMemberRole(body.role) ?? 'editor'
    return c.json({ invite: await createInvite(c.env.DB, id, inviteRole, found.id) }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not create an invite.', 500)
  }
})

app.get('/api/spaces/:id/members', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
    return c.json({ members: await listMembers(c.env.DB, id), role }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not load members.', 500)
  }
})

app.patch('/api/spaces/:id/members/:userId', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (role !== 'owner') return badRequest(c, 'Only the owner can change roles.', 403)
    let body: { role?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const nextRole = parseMemberRole(body.role)
    if (!nextRole) return badRequest(c, 'Role must be editor, uploader or viewer.')
    const changed = await setMemberRole(c.env.DB, id, c.req.param('userId'), nextRole)
    if (!changed) return badRequest(c, 'Member not found, or the owner role cannot change.', 404)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not change the role.', 500)
  }
})

app.post('/api/spaces/:id/leave', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
    if (role === 'owner') return badRequest(c, 'The owner cannot leave. Delete the team space instead.', 403)
    await removeMember(c.env.DB, id, found.id)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not leave the team space.', 500)
  }
})

app.delete('/api/spaces/:id/members/:userId', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
    const target = c.req.param('userId')
    if (target !== found.id && role !== 'owner') return badRequest(c, 'Only the owner can remove members.', 403)
    const removed = await removeMember(c.env.DB, id, target)
    if (!removed) return badRequest(c, 'Member not found, or the owner cannot leave.', 404)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not remove the member.', 500)
  }
})

app.delete('/api/spaces/:id', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await ensureSpacesSchema(c.env.DB)
    const id = c.req.param('id')
    const role = await memberRole(c.env.DB, id, found.id)
    if (role !== 'owner') return badRequest(c, 'Only the owner can delete a team space.', 403)
    await ensureFilesSchema(c.env.DB).catch(() => undefined)
    await deleteSpace(c.env.DB, id)
    await deleteSpaceFiles(c.env.DB, id).catch(() => undefined)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not delete the team space.', 500)
  }
})

app.delete('/api/account', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(found.id).run()
    await c.env.DB.prepare('DELETE FROM sync_data WHERE user_id = ?').bind(found.id).run()
    await ensureFilesSchema(c.env.DB).catch(() => undefined)
    await deleteUserFiles(c.env.DB, found.id).catch(() => undefined)
    try {
      await c.env.DB.prepare('DELETE FROM push_devices WHERE user_id = ?').bind(found.id).run()
    } catch {
      /* push tables may not exist on an old database */
    }
    await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(found.id).run()
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not delete the account.', 500)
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
    try {
      const parsed = JSON.parse(json) as { tasks?: unknown[]; fired?: unknown[] }
      if (Array.isArray(parsed?.tasks)) {
        const firedSet = new Set(Array.isArray(parsed.fired) ? parsed.fired.filter((k): k is string => typeof k === 'string') : [])
        const active: PushReminder[] = cleanReminders(
          parsed.tasks
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .filter((t) => t.done !== true && typeof t.remindAt === 'number' && t.remindAt > now - 24 * 60 * 60 * 1000 && !firedSet.has(`${String(t.id ?? '')}:${t.remindAt}`))
            .sort((a, b) => Number(a.remindAt) - Number(b.remindAt))
            .map((t) => ({
              key: `${String(t.id ?? '')}:${t.remindAt}`,
              id: String(t.id ?? ''),
              at: Number(t.remindAt),
              title: typeof t.title === 'string' && t.title.trim() ? t.title.trim() : 'Nudge',
              body: typeof t.notes === 'string' && t.notes.trim() ? t.notes.trim().split('\n')[0] : 'Nudge reminder',
            })),
        )
        await syncUserPushReminders(c.env.DB, found.id, active)
      }
    } catch {
      /* never fail task sync if push pruning sees unusual JSON */
    }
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
    const token = bearer(c)
    const found = token ? await userForToken(c.env.DB, token).catch(() => null) : null
    await saveDevice(c.env.DB, device, secret, endpoint, cleanReminders(body.reminders), found?.id ?? null)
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

// ---- Files for attachments -----------------------------------------------------------
// Binary uploads live in D1 in chunks. Personal files are visible to the owner;
// team-space files are visible to all members, and editors/owners can change them.

async function fileRole(c: { env: { DB: D1Database } }, spaceId: string, userId: string) {
  await ensureSpacesSchema(c.env.DB)
  return await memberRole(c.env.DB, spaceId, userId)
}

app.post('/api/files', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    await ensureFilesSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const spaceIdRaw = c.req.query('spaceId') ?? ''
    let spaceId: string | null = null
    if (spaceIdRaw) {
      const role = await fileRole(c, spaceIdRaw, found.id)
      if (!role) return badRequest(c, 'You are not a member of this team space.', 403)
      if (role === 'viewer') return badRequest(c, 'View only: you cannot add files in this team space.', 403)
      spaceId = spaceIdRaw
    }
    let rawName = ''
    const headerName = c.req.header('x-file-name') ?? ''
    try {
      rawName = decodeURIComponent(headerName)
    } catch {
      rawName = headerName
    }
    const name = rawName.trim().slice(0, 120) || 'File'
    const type = (c.req.header('x-file-type') || 'application/octet-stream').slice(0, 100)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length === 0) return badRequest(c, 'That file is empty.')
    if (bytes.length > MAX_FILE_BYTES) return badRequest(c, 'File is larger than 30 MB.', 413)
    const saved = await saveFile(c.env.DB, found.id, spaceId, name, type, bytes)
    return c.json({ file: { id: saved.id, name: saved.name, type: saved.type, size: saved.size } }, 201, PRIVATE)
  } catch {
    return badRequest(c, 'Could not upload the file.', 500)
  }
})

app.get('/api/files/:id', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    await ensureFilesSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const id = c.req.param('id')
    if (!/^[0-9a-f]{16}$/.test(id)) return badRequest(c, 'File not found.', 404)
    const meta = await getFileMeta(c.env.DB, id)
    if (!meta) return badRequest(c, 'File not found.', 404)
    const allowed = meta.ownerId === found.id || (meta.spaceId ? Boolean(await fileRole(c, meta.spaceId, found.id)) : false)
    if (!allowed) return badRequest(c, 'You cannot open this file.', 403)
    const bytes = await readFileBytes(c.env.DB, id, meta.encoding)
    if (!bytes) return badRequest(c, 'File not found.', 404)
    return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
      status: 200,
      headers: {
        'content-type': meta.type,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
        'content-length': String(bytes.length),
        'cache-control': 'private, no-store',
      },
    })
  } catch {
    return badRequest(c, 'Could not load the file.', 500)
  }
})

app.delete('/api/files/:id', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    await ensureFilesSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const id = c.req.param('id')
    if (!/^[0-9a-f]{16}$/.test(id)) return badRequest(c, 'File not found.', 404)
    const meta = await getFileMeta(c.env.DB, id)
    if (!meta) return c.json({ ok: true }, 200, PRIVATE)
    let allowed = meta.ownerId === found.id
    if (!allowed && meta.spaceId) {
      const role = await fileRole(c, meta.spaceId, found.id)
      allowed = role === 'owner' || role === 'editor' || role === 'uploader'
    }
    if (!allowed) return badRequest(c, 'You cannot remove this file.', 403)
    await deleteFile(c.env.DB, id)
    return c.json({ ok: true }, 200, PRIVATE)
  } catch {
    return badRequest(c, 'Could not remove the file.', 500)
  }
})

// ---- MCP and Google Drive import -----------------------------------------------------

app.post('/api/mcp-token', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    const token = await createMcpToken(c.env.DB, found.id, 'MCP client')
    return c.json({ token, url: 'https://tasky-ovgbgk.freebuff.site/api/mcp' }, 201, PRIVATE)
  } catch {
    return badRequest(c, 'Could not create an MCP token.', 500)
  }
})

// ---- OAuth discovery (for Gemini MCP connection) ----
app.get('/.well-known/oauth-protected-resource', (c) => {
  const origin = 'https://tasky-ovgbgk.freebuff.site'
  return c.json({
    resource: origin + '/api/mcp',
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'email', 'profile'],
  })
})

app.get('/.well-known/oauth-authorization-server', (c) => {
  const origin = 'https://tasky-ovgbgk.freebuff.site'
  return c.json({
    issuer: origin,
    authorization_endpoint: origin + '/oauth/authorize',
    token_endpoint: origin + '/oauth/token',
    registration_endpoint: origin + '/oauth/register',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256', 'plain'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_basic'],
    scopes_supported: ['openid', 'email', 'profile'],
  })
})

app.post('/oauth/register', async (c) => {
  try {
    await ensureOAuthSchema(c.env.DB)
    const body = await c.req.json() as { client_name?: string; redirect_uris?: string[] }
    const name = typeof body.client_name === 'string' ? body.client_name : 'MCP client'
    const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === 'string') : []
    if (redirectUris.length === 0) return c.json({ error: 'redirect_uris required' }, 400)
    const result = await registerOAuthClient(c.env.DB, name, redirectUris)
    return c.json({ client_id: result.clientId, client_secret: result.clientSecret, client_name: name, redirect_uris: redirectUris }, 201)
  } catch {
    return c.json({ error: 'Registration failed' }, 500)
  }
})

// OAuth 2.0 Authorization endpoint
app.get('/oauth/authorize', async (c) => {
  const origin = 'https://tasky-ovgbgk.freebuff.site'
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries())
  const clientId = params.client_id
  const redirectUri = params.redirect_uri
  const responseType = params.response_type
  const codeChallenge = params.code_challenge
  const codeChallengeMethod = params.code_challenge_method || 'S256'
  const state = params.state || randomToken().slice(0, 32)

  if (!clientId || !redirectUri || !responseType || (codeChallengeMethod !== 'S256' && codeChallengeMethod !== 'plain')) {
    return c.json({ error: 'invalid_request' }, 400)
  }

  // Verify client exists
  const client = await oauthClient(c.env.DB, clientId)
  if (!client) return c.json({ error: 'invalid_client' }, 400)
  if (!client.redirectUris.includes(redirectUri)) return c.json({ error: 'invalid_redirect_uri' }, 400)

  // Store state and verifier for callback
  const codeVerifier = randomToken().slice(0, 128)
  await c.env.DB.prepare('DELETE FROM oauth_state WHERE state = ?').bind(state).run()
  await c.env.DB.prepare('INSERT INTO oauth_state (state, client_id, code, code_verifier, redirect_uri, code_challenge) VALUES (?, ?, ?, ?, ?, ?)').bind(state, clientId, '', codeVerifier, redirectUri, codeChallenge).run()

  // Start Google sign-in
  const challenge = await startAuthChallenge(c.env.DB, 'google')
  // Store the mapping between Google challenge state and OAuth state
  await c.env.DB.prepare('UPDATE oauth_state SET code = ? WHERE state = ?').bind(challenge.state, state).run()

  // Redirect to Google login with oauth state param
  const loginUrl = `${origin}/api/auth/google/login?state=${challenge.state}&oauth=${state}`

  // Redirect to Google login, then callback will create code
  return c.redirect(loginUrl, 302)
})

// OAuth 2.0 Token endpoint
app.post('/oauth/token', async (c) => {
  try {
    const body = await c.req.json() as { grant_type?: string; code?: string; redirect_uri?: string; client_id?: string; client_secret?: string; code_verifier?: string }
    const grantType = body.grant_type
    const code = body.code
    const redirectUri = body.redirect_uri
    const clientId = body.client_id
    const clientSecret = body.client_secret
    const codeVerifier = body.code_verifier

    if (grantType !== 'authorization_code' || !code || !redirectUri || !clientId) {
      return c.json({ error: 'invalid_request', error_description: 'authorization_code, code, redirect_uri, client_id required' }, 400)
    }

    // Verify client
    const client = await oauthClient(c.env.DB, clientId)
    if (!client) return c.json({ error: 'invalid_client' }, 400)

    // Verify client secret if using client_secret_basic
    if (clientSecret !== client.clientSecret) return c.json({ error: 'invalid_client' }, 400)

    // Exchange code for token
    const userId = await exchangeOAuthCode(c.env.DB, code, clientId, redirectUri as string, codeVerifier as string)
    if (!userId) return c.json({ error: 'invalid_grant' }, 400)

    // Create session token
    const token = await createMcpToken(c.env.DB, userId, 'Gemini OAuth')
    const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000 // 30 days

    return c.json({
      access_token: token,
      token_type: 'Bearer',
      expires_in: 30 * 24 * 60 * 60,
      expires_at: new Date(expiresAt).toISOString(),
      scope: 'openid email profile'
    })
  } catch {
    return c.json({ error: 'server_error' }, 500)
  }
})

// OAuth 2.0 Callback endpoint
app.post('/oauth/callback', async (c) => {
  try {
    const body = await c.req.json() as { state?: string; code?: string }
    const state = typeof body.state === 'string' ? body.state : ''
    const code = typeof body.code === 'string' ? body.code : ''

    if (!state || !code) {
      return c.json({ error: 'invalid_request' }, 400)
    }

    // Exchange code for MCP token
    const userId = await exchangeOAuthCode(c.env.DB, code, '', '', '')
    if (!userId) return c.json({ error: 'invalid_grant' }, 400)

    // Create session token
    const token = await createMcpToken(c.env.DB, userId, 'Gemini OAuth')
    const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000

    return c.json({
      access_token: token,
      token_type: 'Bearer',
      expires_in: 30 * 24 * 60 * 60,
      expires_at: new Date(expiresAt).toISOString(),
      scope: 'openid email profile'
    })
  } catch {
    return c.json({ error: 'server_error' }, 500)
  }
})

app.get('/oauth/callback', async (c) => {
  const origin = 'https://tasky-ovgbgk.freebuff.site'
  const oauthState = c.req.query('state') ?? ''
  if (!oauthState) return c.json({ error: 'invalid_request' }, 400)

  // Look up OAuth state
  const row = await c.env.DB.prepare('SELECT client_id, code, code_verifier, redirect_uri, code_challenge FROM oauth_state WHERE state = ?').bind(oauthState).first<{ client_id: string; code: string; code_verifier: string; redirect_uri: string; code_challenge: string }>()
  if (!row) return c.json({ error: 'invalid_state' }, 400)

  const googleState = row.code
  if (!googleState) return c.json({ error: 'invalid_state' }, 400)

  // Claim the Google auth challenge to get the user ID
  let userId: string | null = null
  try {
    await ensureSchema(c.env.DB)
    const result = await claimAuthChallenge(c.env.DB, 'google', googleState, '')
    if (result !== 'pending' && result && typeof result === 'object' && 'token' in result) {
      // result has user info
      const user = (result as { user?: { id?: string } }).user
      userId = user?.id ?? null
    }
  } catch {
    // Try to get user from the challenge
  }

  // If we couldn't get userId from claim, try to get it from the challenge directly
  if (!userId) {
    try {
      const challengeRow = await c.env.DB.prepare('SELECT profile_json FROM auth_challenges WHERE state = ?').bind(googleState).first<{ profile_json: string | null }>()
      if (challengeRow?.profile_json) {
        const profile = JSON.parse(challengeRow.profile_json)
        userId = profile?.id ?? profile?.sub ?? null
      }
    } catch {
      // ignore
    }
  }

  if (!userId) return c.json({ error: 'authentication_failed' }, 400)

  // Create OAuth code with real user ID
  const code = await createOAuthCode(c.env.DB, row.client_id, userId, row.redirect_uri, row.code_challenge, 'S256')

  // Clean up OAuth state
  await c.env.DB.prepare('DELETE FROM oauth_state WHERE state = ?').bind(oauthState).run()

  // Redirect to client's redirect_uri with code
  const redirectUrl = new URL(row.redirect_uri)
  redirectUrl.searchParams.set('code', code)
  redirectUrl.searchParams.set('state', oauthState)
  return c.redirect(redirectUrl.toString(), 302)
})

app.post('/api/mcp', async (c) => {
  let body: Record<string, unknown>
  try {
    body = (await c.req.json()) as Record<string, unknown>
  } catch {
    return badRequest(c, 'Bad request.')
  }
  try {
    await ensureMcpSchema(c.env.DB)
    const out = await handleMcp(c.env.DB, bearer(c), body)
    if (out.status === 202) return c.body(null, 202)
    return c.json(out.payload ?? {}, out.status as 200 | 401, PRIVATE)
  } catch {
    return badRequest(c, 'MCP request failed.', 500)
  }
})

app.post('/api/drive/import', async (c) => {
  try {
    await ensureSchema(c.env.DB)
    const found = await userForToken(c.env.DB, bearer(c))
    if (!found) return badRequest(c, 'Sign in first.', 401)
    let body: { url?: unknown; spaceId?: unknown }
    try {
      body = (await c.req.json()) as typeof body
    } catch {
      return badRequest(c, 'Bad request.')
    }
    const url = typeof body.url === 'string' ? body.url : ''
    const spaceId = typeof body.spaceId === 'string' && body.spaceId ? body.spaceId : undefined
    try {
      const file = await importDriveFile(c.env.DB, found.id, url, spaceId)
      return c.json({ file }, 201, PRIVATE)
    } catch (e) {
      return badRequest(c, e instanceof Error ? e.message : 'Could not import that Drive file.')
    }
  } catch {
    return badRequest(c, 'Could not import that Drive file.', 500)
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
