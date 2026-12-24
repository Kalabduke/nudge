// OpenID Connect single sign-on helpers: discovery, PKCE and ID token checks.

export type OidcConfig = { issuer: string; clientId: string; clientSecret: string; name: string }

type OidcEnv = {
  OIDC_ISSUER?: string
  OIDC_CLIENT_ID?: string
  OIDC_CLIENT_SECRET?: string
  OIDC_NAME?: string
  OIDC_ALLOWED_EMAIL_DOMAINS?: string
}

export function oidcConfig(env: OidcEnv): OidcConfig | null {
  const issuer = (env.OIDC_ISSUER || '').trim().replace(/\/$/, '')
  const clientId = (env.OIDC_CLIENT_ID || '').trim()
  const clientSecret = (env.OIDC_CLIENT_SECRET || '').trim()
  if (!issuer || !clientId || !clientSecret) return null
  if (!/^https:\/\//i.test(issuer)) return null
  return { issuer, clientId, clientSecret, name: (env.OIDC_NAME || 'Single sign-on').trim().slice(0, 40) }
}

export type OidcDiscovery = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
}

const cache = new Map<string, { value: OidcDiscovery; at: number }>()

export async function oidcDiscovery(issuer: string): Promise<OidcDiscovery> {
  const hit = cache.get(issuer)
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.value
  const res = await fetch(`${issuer}/.well-known/openid-configuration`)
  if (!res.ok) throw new Error('Could not reach the identity provider.')
  const body = (await res.json()) as Partial<OidcDiscovery>
  if (
    typeof body.authorization_endpoint !== 'string' ||
    typeof body.token_endpoint !== 'string' ||
    typeof body.jwks_uri !== 'string' ||
    !/^https:\/\//i.test(body.authorization_endpoint) ||
    !/^https:\/\//i.test(body.token_endpoint) ||
    !/^https:\/\//i.test(body.jwks_uri)
  ) {
    throw new Error('The identity provider sent bad sign-in settings.')
  }
  const value: OidcDiscovery = {
    issuer: typeof body.issuer === 'string' ? body.issuer : issuer,
    authorization_endpoint: body.authorization_endpoint,
    token_endpoint: body.token_endpoint,
    jwks_uri: body.jwks_uri,
  }
  cache.set(issuer, { value, at: Date.now() })
  return value
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** S256 PKCE challenge for a verifier string. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return toBase64Url(new Uint8Array(digest))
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

type Jwk = JsonWebKey & { kid?: string }
const keyCache = new Map<string, { keys: Jwk[]; at: number }>()

async function fetchJwks(url: string): Promise<Jwk[]> {
  const hit = keyCache.get(url)
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.keys
  const res = await fetch(url)
  if (!res.ok) throw new Error('Could not reach the identity provider keys.')
  const body = (await res.json()) as { keys?: Jwk[] }
  const keys = Array.isArray(body.keys) ? body.keys : []
  keyCache.set(url, { keys, at: Date.now() })
  return keys
}

const norm = (value: unknown) => (typeof value === 'string' ? value.replace(/\/$/, '') : '')

/** Verify an OIDC ID token (RS256) and return the profile for Nudge. */
export async function verifyOidcToken(
  token: string,
  opts: { issuer: string; clientId: string; nonce: string; jwksUri: string; allowedDomains?: string },
): Promise<{ id: string; name: string; username: string | null; photo: string | null }> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('Bad single sign-on token.')
  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = decodeJson(parts[0])
    payload = decodeJson(parts[1])
  } catch {
    throw new Error('Bad single sign-on token.')
  }
  if (header.alg !== 'RS256') throw new Error('Bad single sign-on token.')
  const keys = await fetchJwks(opts.jwksUri)
  const key = header.kid ? keys.find((k) => k.kid === header.kid) : keys[0]
  if (!key) throw new Error('Unknown single sign-on signing key.')
  const imported = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', imported, decodeBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))
  if (!valid) throw new Error('Bad single sign-on signature.')

  if (norm(payload.iss) !== norm(opts.issuer)) throw new Error('The token has a bad issuer.')
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!aud.includes(opts.clientId)) throw new Error('The token is for another app.')
  if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) throw new Error('The single sign-on token expired.')
  if (payload.nonce !== opts.nonce) throw new Error('The single sign-on check failed.')
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('The identity provider sent no user id.')

  const email = typeof payload.email === 'string' ? payload.email : null
  const domainRule = (opts.allowedDomains || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
  if (domainRule.length) {
    const domain = (email?.split('@')[1] || '').toLowerCase()
    if (!domain || !domainRule.includes(domain)) throw new Error('This email domain is not allowed for this site.')
  }

  const name =
    (typeof payload.name === 'string' && payload.name) ||
    (typeof payload.preferred_username === 'string' && payload.preferred_username) ||
    email ||
    'SSO user'
  const photo = typeof payload.picture === 'string' && /^https:\/\//i.test(payload.picture) ? payload.picture.slice(0, 500) : null
  return { id: payload.sub, name, username: email, photo }
}

/** Exchange an authorization code for an ID token. */
export async function exchangeOidcCode(
  discovery: OidcDiscovery,
  config: OidcConfig,
  code: string,
  redirectUri: string,
  verifier: string,
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code_verifier: verifier,
  })
  const res = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!res.ok) throw new Error('The identity provider did not accept the sign-in.')
  const data = (await res.json()) as { id_token?: unknown }
  if (typeof data.id_token !== 'string' || !data.id_token) throw new Error('The identity provider sent no ID token.')
  return data.id_token
}
