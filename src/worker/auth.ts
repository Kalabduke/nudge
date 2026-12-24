// Account helpers for the Tasky Worker: Telegram and Google sign-in, sessions
// and per-user sync data in D1. No passwords are stored.

export type Env = {
  ASSETS: Fetcher
  DB: D1Database
  /** From @BotFather: `123456:ABC...`. Keep it in Sites → Secrets. */
  TELEGRAM_BOT_TOKEN?: string
  /** The bot's username without @: the login widget needs it in public. */
  TELEGRAM_BOT_USERNAME?: string
  /** Google OAuth "Web application" client id. Public by design. */
  GOOGLE_CLIENT_ID?: string
  /** API key for the AI helper (OpenAI-compatible). Keep it in Sites → Secrets. */
  AI_API_KEY?: string
  /** Optional model name; defaults to gpt-4o-mini. */
  AI_MODEL?: string
  /** Optional API base; defaults to https://api.openai.com/v1. */
  AI_BASE_URL?: string
  /** Optional User-Agent for providers that require a client name (e.g. AgentRouter). */
  AI_USER_AGENT?: string
  /** OpenID Connect single sign-on. */
  OIDC_ISSUER?: string
  OIDC_CLIENT_ID?: string
  OIDC_CLIENT_SECRET?: string
  OIDC_NAME?: string
  /** Comma separated email domains allowed to sign in with SSO. */
  OIDC_ALLOWED_EMAIL_DOMAINS?: string
}

export type AccountUser = {
  name: string
  username: string | null
  photo: string | null
  provider: 'telegram' | 'google' | 'oidc'
}

export const SESSION_COOKIE = 'tasky_session'
const SESSION_DAYS = 30
const SESSION_TTL_MS = SESSION_DAYS * 24 * 60 * 60 * 1000

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    name TEXT NOT NULL,
    username TEXT,
    photo TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_provider ON users (provider, provider_id)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_data (
    user_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    revision INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_challenges (
    state TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    profile_json TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oidc_states (
    state TEXT PRIMARY KEY,
    verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
]

const ready = new WeakMap<D1Database, Promise<void>>()

/** Create the tables on first use; safe to call on every request. */
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      for (const sql of SCHEMA) await db.prepare(sql).run()
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

const encoder = new TextEncoder()

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time-ish string compare for signatures. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function upsertUser(
  db: D1Database,
  provider: AccountUser['provider'],
  providerId: string,
  profile: { name: string; username: string | null; photo: string | null },
): Promise<string> {
  const existing = await db.prepare('SELECT id FROM users WHERE provider = ? AND provider_id = ?').bind(provider, providerId).first<{ id: string }>()
  if (existing) {
    await db
      .prepare('UPDATE users SET name = ?, username = ?, photo = ? WHERE id = ?')
      .bind(profile.name, profile.username, profile.photo, existing.id)
      .run()
    return existing.id
  }
  const id = crypto.randomUUID()
  await db
    .prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, provider, providerId, profile.name, profile.username, profile.photo, Date.now())
    .run()
  return id
}

export async function createSession(db: D1Database, userId: string): Promise<string> {
  const now = Date.now()
  await db.prepare('DELETE FROM sessions WHERE created_at <= ?').bind(now - SESSION_TTL_MS).run()
  const token = randomToken()
  const tokenHash = await sha256Hex(token)
  await db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').bind(tokenHash, userId, now).run()
  return token
}

export async function userForToken(db: D1Database, token: string | undefined): Promise<{ user: AccountUser; id: string } | null> {
  if (!token || !HEX_64.test(token)) return null
  const tokenHash = await sha256Hex(token)
  const row = await db
    .prepare(
      `SELECT u.id, u.provider, u.name, u.username, u.photo, s.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .bind(tokenHash)
    .first<{ id: string; provider: 'telegram' | 'google' | 'oidc'; name: string; username: string | null; photo: string | null; created_at: number }>()
  if (!row) return null
  if (Date.now() - row.created_at > SESSION_TTL_MS) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(tokenHash).run()
    return null
  }
  return { id: row.id, user: { provider: row.provider, name: row.name, username: row.username, photo: row.photo } }
}

export async function deleteSession(db: D1Database, token: string | undefined): Promise<void> {
  if (!token || !HEX_64.test(token)) return
  const tokenHash = await sha256Hex(token)
  await db.prepare('DELETE FROM sessions WHERE token = ?').bind(tokenHash).run()
}

export function sessionCookie(token: string, secure: boolean): string {
  const maxAge = SESSION_DAYS * 24 * 60 * 60
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

export function clearedCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}

function safePhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 512) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Telegram Login Widget data, checked with the bot token. */
export async function verifyTelegram(data: Record<string, unknown>, botToken: string): Promise<{ id: string; name: string; username: string | null; photo: string | null }> {
  const hash = typeof data.hash === 'string' ? data.hash : ''
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error('Bad Telegram signature.')

  const fields = Object.keys(data)
    .filter((key) => key !== 'hash' && key !== 'hash_algorithm' && data[key] !== undefined)
    .sort()
    .map((key) => `${key}=${String(data[key])}`)
    .join('\n')

  const secret = await crypto.subtle.digest('SHA-256', encoder.encode(botToken))
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(fields)))
  if (!same(signature, hash.toLowerCase())) throw new Error('Bad Telegram signature.')

  const authDate = Number(data.auth_date)
  if (!Number.isFinite(authDate) || Math.abs(Date.now() / 1000 - authDate) > 86_400) throw new Error('Telegram login expired.')
  if (!data.id) throw new Error('Telegram did not send an id.')

  const name = [data.first_name, data.last_name].filter((x) => typeof x === 'string' && x).join(' ') || 'Telegram user'
  return {
    id: String(data.id),
    name,
    username: typeof data.username === 'string' ? data.username : null,
    photo: safePhotoUrl(data.photo_url),
  }
}

// ---- System-browser auth relay (for desktop / Android / non-production origins) ----

const CHALLENGE_TTL_MS = 5 * 60 * 1000
const HEX_64 = /^[0-9a-f]{64}$/

async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

export async function startAuthChallenge(
  db: D1Database,
  provider: AccountUser['provider'],
): Promise<{ state: string; claimSecret: string; expiresAt: number }> {
  const now = Date.now()
  await db.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?').bind(now).run()
  const state = randomToken()
  const claimSecret = randomToken()
  const secretHash = await sha256Hex(claimSecret)
  const expiresAt = now + CHALLENGE_TTL_MS
  await db
    .prepare('INSERT INTO auth_challenges (state, provider, secret_hash, profile_json, expires_at, created_at) VALUES (?, ?, ?, NULL, ?, ?)')
    .bind(state, provider, secretHash, expiresAt, now)
    .run()
  return { state, claimSecret, expiresAt }
}

export async function isAuthChallengePending(db: D1Database, provider: AccountUser['provider'], state: string): Promise<boolean> {
  if (!HEX_64.test(state)) return false
  const row = await db
    .prepare('SELECT provider, expires_at, profile_json FROM auth_challenges WHERE state = ?')
    .bind(state)
    .first<{ provider: string; expires_at: number; profile_json: string | null }>()
  return Boolean(row && row.provider === provider && row.expires_at > Date.now() && row.profile_json === null)
}

export async function completeAuthChallenge(
  db: D1Database,
  provider: AccountUser['provider'],
  state: string,
  verify: () => Promise<{ id: string; name: string; username: string | null; photo: string | null }>,
): Promise<void> {
  if (!HEX_64.test(state)) throw new Error('Invalid sign-in link.')
  const now = Date.now()
  const row = await db
    .prepare('SELECT provider, expires_at, profile_json FROM auth_challenges WHERE state = ?')
    .bind(state)
    .first<{ provider: string; expires_at: number; profile_json: string | null }>()
  if (!row || row.provider !== provider || row.expires_at <= now) {
    throw new Error('This sign-in link has expired. Start again from Nudge.')
  }
  if (row.profile_json !== null) throw new Error('This sign-in link has already been used.')

  const profile = await verify()
  const updated = await db
    .prepare('UPDATE auth_challenges SET profile_json = ? WHERE state = ? AND provider = ? AND profile_json IS NULL AND expires_at > ?')
    .bind(JSON.stringify(profile), state, provider, now)
    .run()
  if ((updated.meta?.changes ?? 0) < 1) {
    throw new Error('This sign-in link has expired or was already used.')
  }
}

export async function claimAuthChallenge(
  db: D1Database,
  provider: AccountUser['provider'],
  state: string,
  claimSecret: string,
): Promise<'pending' | { token: string; user: AccountUser }> {
  if (!HEX_64.test(state) || !HEX_64.test(claimSecret)) {
    throw new Error('Invalid sign-in session.')
  }
  const now = Date.now()
  const row = await db
    .prepare('SELECT provider, secret_hash, profile_json, expires_at FROM auth_challenges WHERE state = ?')
    .bind(state)
    .first<{ provider: string; secret_hash: string; profile_json: string | null; expires_at: number }>()
  if (!row || row.provider !== provider || row.expires_at <= now) {
    if (row && row.expires_at <= now) await db.prepare('DELETE FROM auth_challenges WHERE state = ?').bind(state).run()
    throw new Error('Sign-in expired. Please try again.')
  }
  const secretHash = await sha256Hex(claimSecret)
  if (!same(secretHash, row.secret_hash)) {
    throw new Error('Invalid sign-in session.')
  }
  if (row.profile_json === null) return 'pending'

  const consumed = await db
    .prepare('DELETE FROM auth_challenges WHERE state = ? AND provider = ? AND secret_hash = ? AND profile_json IS NOT NULL')
    .bind(state, provider, secretHash)
    .run()
  if ((consumed.meta?.changes ?? 0) < 1) {
    throw new Error('Sign-in was already claimed.')
  }

  const profile = JSON.parse(row.profile_json) as { id: string; name: string; username: string | null; photo: string | null }
  const userId = await upsertUser(db, provider, profile.id, profile)
  const token = await createSession(db, userId)
  return {
    token,
    user: { provider, name: profile.name, username: profile.username, photo: profile.photo },
  }
}

// ---- Google ID token -------------------------------------------------------------

type Jwk = JsonWebKey & { kid?: string }
let jwks: { keys: Jwk[]; at: number } | null = null

async function googleKeys(): Promise<Jwk[]> {
  if (jwks && Date.now() - jwks.at < 60 * 60 * 1000) return jwks.keys
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs')
  if (!response.ok) throw new Error('Could not reach Google.')
  const body = (await response.json()) as { keys: Jwk[] }
  jwks = { keys: body.keys, at: Date.now() }
  return body.keys
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function decodeJson(value: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)))
}

/** Check a Google ID token (JWT) and return the profile. */
export async function verifyGoogle(credential: string, clientId: string): Promise<{ id: string; name: string; username: string | null; photo: string | null }> {
  const parts = credential.split('.')
  if (parts.length !== 3) throw new Error('Bad Google token.')
  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = decodeJson(parts[0])
    payload = decodeJson(parts[1])
  } catch {
    throw new Error('Bad Google token.')
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Bad Google token.')

  const key = (await googleKeys()).find((candidate) => candidate.kid === header.kid)
  if (!key) throw new Error('Unknown Google signing key.')

  const imported = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', imported, decodeBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`))
  if (!valid) throw new Error('Bad Google signature.')

  if (payload.aud !== clientId) throw new Error('Google token is for another app.')
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') throw new Error('Google token has a bad issuer.')
  if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) throw new Error('Google token expired.')
  if (typeof payload.sub !== 'string') throw new Error('Google did not send an id.')

  return {
    id: payload.sub,
    name: (typeof payload.name === 'string' && payload.name) || (typeof payload.email === 'string' && payload.email) || 'Google user',
    username: typeof payload.email === 'string' ? payload.email : null,
    photo: safePhotoUrl(payload.picture),
  }
}
