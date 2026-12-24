// Sign-in and sync against the Tasky Worker. The server returns a bearer token
// that this device keeps in localStorage, so the same code works on the web,
// the installed PWA and the desktop app.

export type AccountUser = {
  name: string
  username: string | null
  photo: string | null
  provider: 'telegram' | 'google' | 'oidc'
}

export type ServerConfig = {
  /** The bot's username without @, or null when Telegram is not set up. */
  telegramBot: string | null
  googleClientId: string | null
  /** Display name of the single sign-on provider, or null when not set up. */
  oidcName?: string | null
}

export type RemoteData = {
  json: string
  updatedAt: number
  revision: number
}

const TOKEN_KEY = 'tasky:token'
const USER_KEY = 'tasky:user'
/** The packaged apps are not served by the Worker, so they call the live site. */
export const PRODUCTION_ORIGIN = 'https://tasky-ovgbgk.freebuff.site'

export function isProductionOrigin(): boolean {
  return typeof window !== 'undefined' && window.location.origin === PRODUCTION_ORIGIN
}

function nativeApp(): boolean {
  const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return capacitor?.isNativePlatform?.() === true
}

function apiBase(): string {
  const configured = import.meta.env?.VITE_API_BASE
  if (configured) return configured.replace(/\/$/, '')
  if (nativeApp() || location.protocol === 'tasky:') return PRODUCTION_ORIGIN
  return ''
}

/** The full URL for a server path, for code outside `request`. */
export function apiUrl(path: string): string {
  return `${apiBase()}${path}`
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage blocked: sign-in lasts this session only */
  }
}

export function loadCachedUser(): AccountUser | null {
  if (!getToken()) return null
  try {
    const raw = localStorage.getItem(USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AccountUser>
    if (typeof parsed?.name === 'string' && (parsed.provider === 'google' || parsed.provider === 'telegram' || parsed.provider === 'oidc')) {
      return {
        name: parsed.name,
        username: typeof parsed.username === 'string' ? parsed.username : null,
        photo: typeof parsed.photo === 'string' ? parsed.photo : null,
        provider: parsed.provider,
      }
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null
}

export function saveCachedUser(user: AccountUser | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch {
    /* storage blocked */
  }
}

export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (error && typeof error === 'object' && typeof (error as { status?: number }).status === 'number') {
    const status = (error as { status: number }).status
    return status >= 500
  }
  return error instanceof TypeError || (error instanceof Error && /network|fetch|offline|load failed/i.test(error.message))
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) }
  if (init?.body) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`

  const response = await fetch(`${apiBase()}${path}`, { cache: 'no-store', ...init, headers })
  let body: { error?: string } & Record<string, unknown> = {}
  try {
    body = await response.json()
  } catch {
    /* empty body */
  }
  if (!response.ok) {
    const error = new Error(typeof body.error === 'string' ? body.error : 'Something went wrong.') as Error & { status?: number }
    error.status = response.status
    throw error
  }
  return body as T
}

/** Which sign-in buttons the server can offer. Null when offline or old. */
export async function fetchConfig(): Promise<ServerConfig | null> {
  try {
    return await request<ServerConfig>('/api/config')
  } catch {
    return null
  }
}

export type MeCheck = { status: 'ok'; user: AccountUser } | { status: 'signed_out' } | { status: 'offline' }

/** Verify the saved session against /api/me while preserving signed-in state when offline. */
export async function checkMe(): Promise<MeCheck> {
  if (!getToken()) {
    saveCachedUser(null)
    return { status: 'signed_out' }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' }
  try {
    const res = await request<{ user: AccountUser | null }>('/api/me')
    if (res.user) {
      saveCachedUser(res.user)
      return { status: 'ok', user: res.user }
    }
    setToken(null)
    saveCachedUser(null)
    return { status: 'signed_out' }
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 401 || status === 403) {
      setToken(null)
      saveCachedUser(null)
      return { status: 'signed_out' }
    }
    return { status: 'offline' }
  }
}

export async function fetchMe(): Promise<AccountUser | null> {
  const res = await checkMe()
  return res.status === 'ok' ? res.user : null
}

export async function signInWithTelegram(data: Record<string, unknown>): Promise<AccountUser> {
  const answer = await request<{ user: AccountUser; token: string }>('/api/auth/telegram', { method: 'POST', body: JSON.stringify(data) })
  setToken(answer.token)
  saveCachedUser(answer.user)
  return answer.user
}

export type AuthRelayChallenge = {
  provider: AccountUser['provider']
  state: string
  claimSecret: string
  loginUrl: string
  expiresAt: number
}

export async function startBrowserLogin(provider: AccountUser['provider']): Promise<AuthRelayChallenge> {
  try {
    const res = await request<Omit<AuthRelayChallenge, 'provider'>>(`/api/auth/${provider}/start`, { method: 'POST' })
    return { provider, ...res }
  } catch (error) {
    if ((error as { status?: number }).status === 404) {
      throw new Error('Redeploy tasky-ovgbgk.freebuff.site first, or sign in there in your browser.')
    }
    throw error
  }
}

export async function claimBrowserLogin(
  provider: AccountUser['provider'],
  state: string,
  claimSecret: string,
): Promise<{ status: 'pending' } | { status: 'ok'; user: AccountUser }> {
  const answer = await request<{ status: 'pending' } | { status: 'ok'; token: string; user: AccountUser }>(`/api/auth/${provider}/claim`, {
    method: 'POST',
    body: JSON.stringify({ state, claimSecret }),
  })
  if (answer.status === 'ok') {
    setToken(answer.token)
    saveCachedUser(answer.user)
    return { status: 'ok', user: answer.user }
  }
  return { status: 'pending' }
}

export async function signInWithGoogle(credential: string): Promise<AccountUser> {
  const answer = await request<{ user: AccountUser; token: string }>('/api/auth/google', { method: 'POST', body: JSON.stringify({ credential }) })
  setToken(answer.token)
  saveCachedUser(answer.user)
  return answer.user
}

export async function signOut(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST' })
  } finally {
    setToken(null)
    saveCachedUser(null)
  }
}

export async function fetchRemote(spaceId?: string | null): Promise<RemoteData | null> {
  if (spaceId) {
    const res = await request<{ space: { json: string; updatedAt: number; revision: number } }>(`/api/spaces/${spaceId}`)
    return { json: res.space.json, updatedAt: res.space.updatedAt, revision: res.space.revision }
  }
  return (await request<{ data: RemoteData | null }>('/api/data')).data
}

export async function pushRemote(json: string, spaceId?: string | null): Promise<{ updatedAt: number; revision: number }> {
  if (spaceId) {
    return await request<{ updatedAt: number; revision: number }>(`/api/spaces/${spaceId}`, { method: 'PUT', body: JSON.stringify({ json }) })
  }
  return await request<{ updatedAt: number; revision: number }>('/api/data', { method: 'PUT', body: JSON.stringify({ json }) })
}

export type SessionInfo = { createdAt: number; current: boolean }

/** Sign-in sessions on this account, newest first. */
export async function fetchSessions(): Promise<SessionInfo[]> {
  return (await request<{ sessions: SessionInfo[] }>('/api/sessions')).sessions
}

/** Sign out every other device; this one stays signed in. Returns how many were removed. */
export async function revokeOtherSessions(): Promise<number> {
  return (await request<{ removed: number }>('/api/sessions/revoke-others', { method: 'POST' })).removed
}

/** Delete the account and its cloud data. The local copy on this device stays. */
export async function deleteAccount(): Promise<void> {
  await request('/api/account', { method: 'DELETE' })
  setToken(null)
  saveCachedUser(null)
}

export type SpaceRole = 'owner' | 'editor' | 'uploader' | 'viewer'
export type MemberRole = 'editor' | 'uploader' | 'viewer'
export type SpaceInfo = { id: string; name: string; role: SpaceRole; updatedAt?: number; revision?: number }
export type SpaceMember = { userId: string; name: string; role: SpaceRole; joinedAt: number }

/** Team spaces this account belongs to. */
export async function fetchSpaces(): Promise<SpaceInfo[]> {
  return (await request<{ spaces: SpaceInfo[] }>('/api/spaces')).spaces
}

/** Create a team space, starting from the given JSON copy of tasks. */
export async function createSpace(name: string, json: string): Promise<SpaceInfo> {
  return (await request<{ space: SpaceInfo }>('/api/spaces', { method: 'POST', body: JSON.stringify({ name, json }) })).space
}

/** Make an invite code for a space (owner only). */
export async function inviteToSpace(spaceId: string, role: MemberRole): Promise<{ code: string; expiresAt: number }> {
  return (
    await request<{ invite: { code: string; expiresAt: number } }>(`/api/spaces/${spaceId}/invite`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    })
  ).invite
}

/** Join a team space with an invite code. */
export async function joinSpace(code: string): Promise<{ space: SpaceInfo; already: boolean }> {
  return await request<{ space: SpaceInfo; already: boolean }>('/api/spaces/join', { method: 'POST', body: JSON.stringify({ code }) })
}

export async function fetchSpaceMembers(spaceId: string): Promise<SpaceMember[]> {
  return (await request<{ members: SpaceMember[] }>(`/api/spaces/${spaceId}/members`)).members
}

export async function setSpaceMemberRole(spaceId: string, userId: string, role: MemberRole): Promise<void> {
  await request(`/api/spaces/${spaceId}/members/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ role }) })
}

/** Remove a member (owner) or leave the space (anyone but the owner). */
export async function removeSpaceMember(spaceId: string, userId: string): Promise<void> {
  await request(`/api/spaces/${spaceId}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' })
}

/** Delete a team space and its data (owner only). */
export async function deleteTeamSpace(spaceId: string): Promise<void> {
  await request(`/api/spaces/${spaceId}`, { method: 'DELETE' })
}

/** Leave a team space (not the owner). */
export async function leaveSpace(spaceId: string): Promise<void> {
  await request(`/api/spaces/${spaceId}/leave`, { method: 'POST' })
}

/** Create a personal MCP token for AI tools. Shown once. */
export async function createMcpToken(): Promise<{ token: string; url: string }> {
  return await request<{ token: string; url: string }>('/api/mcp-token', { method: 'POST' })
}
