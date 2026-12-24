import { Check, CloudOff, ExternalLink, LogOut, RefreshCw, ShieldOff, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '../components/Button'
import {
  claimBrowserLogin,
  deleteAccount,
  revokeOtherSessions,
  isProductionOrigin,
  signInWithGoogle,
  signInWithTelegram,
  startBrowserLogin,
  type AccountUser,
  type AuthRelayChallenge,
  type ServerConfig,
} from '../lib/account'

type Props = {
  user: AccountUser | null
  config: ServerConfig | null
  status: 'idle' | 'syncing' | 'synced' | 'error' | 'offline'
  onSignedIn: (user: AccountUser) => void
  onSignOut: () => void
  onSyncNow: () => void
  /** Why the last sync failed, when the server said why. */
  syncError?: string | null
  /** Called after the account and its cloud data are deleted. */
  onAccountDeleted?: () => void
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: { client_id: string; locale?: string; callback: (response: { credential: string }) => void }) => void
          renderButton: (parent: HTMLElement, options: Record<string, string>) => void
        }
      }
    }
  }
}

/** Account section: sign in with Telegram or Google, sync, sign out. */
export function AccountPanel({ user, config, status, onSignedIn, onSignOut, onSyncNow, syncError, onAccountDeleted }: Props) {
  const [busy, setBusy] = useState<AccountUser['provider'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sessionBusy, setSessionBusy] = useState(false)
  const [sessionMsg, setSessionMsg] = useState<string | null>(null)
  const [deleteText, setDeleteText] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [relay, setRelay] = useState<AuthRelayChallenge | null>(null)
  const telegramRef = useRef<HTMLDivElement>(null)
  const googleRef = useRef<HTMLDivElement>(null)
  const inlineAuth = isProductionOrigin()

  const loginTelegram = async (data: Record<string, unknown>) => {
    setBusy('telegram')
    setError(null)
    try {
      onSignedIn(await signInWithTelegram(data))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in with Telegram.')
    } finally {
      setBusy(null)
    }
  }

  const startRelayLogin = async (provider: AccountUser['provider']) => {
    setBusy(provider)
    setError(null)
    try {
      const challenge = await startBrowserLogin(provider)
      setRelay(challenge)
      window.open(challenge.loginUrl, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : `Could not start ${provider === 'telegram' ? 'Telegram' : provider === 'google' ? 'Google' : 'single sign-on'} sign-in.`,
      )
    } finally {
      setBusy(null)
    }
  }

  // Both providers validate location.origin against the production domain, so inline
  // widgets only render on the production origin. Other origins use the browser relay.
  useEffect(() => {
    if (user || !config?.telegramBot || !inlineAuth || !telegramRef.current) return
    const container = telegramRef.current
    container.replaceChildren()
    ;(window as Window & { onTaskyTelegram?: (data: Record<string, unknown>) => void }).onTaskyTelegram = (data) => void loginTelegram(data)
    const script = document.createElement('script')
    script.src = 'https://telegram.org/js/telegram-widget.js?22'
    script.async = true
    script.setAttribute('data-telegram-login', config.telegramBot)
    script.setAttribute('data-size', 'medium')
    script.setAttribute('data-radius', '10')
    script.setAttribute('data-userpic', 'false')
    script.setAttribute('data-onauth', 'onTaskyTelegram(user)')
    script.setAttribute('data-request-access', 'write')
    container.appendChild(script)
    return () => container.replaceChildren()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, config?.telegramBot, inlineAuth])

  useEffect(() => {
    if (user || !config?.googleClientId || !inlineAuth || !googleRef.current) return
    const container = googleRef.current
    let cancelled = false

    const render = () => {
      if (cancelled || !window.google || !container) return
      window.google.accounts.id.initialize({
        client_id: config.googleClientId!,
        locale: 'en',
        callback: (response) => {
          setBusy('google')
          setError(null)
          signInWithGoogle(response.credential)
            .then(onSignedIn)
            .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not sign in with Google.'))
            .finally(() => setBusy(null))
        },
      })
      window.google.accounts.id.renderButton(container, { type: 'standard', theme: 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', width: '260' })
    }

    if (window.google) render()
    else {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client?hl=en'
      script.async = true
      script.onload = render
      document.head.appendChild(script)
    }
    return () => {
      cancelled = true
      container.replaceChildren()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, config?.googleClientId, inlineAuth])

  // Poll the browser relay challenge until the user finishes signing in or cancels.
  useEffect(() => {
    if (!relay || user) return
    let stopped = false
    let inFlight = false
    const check = async () => {
      if (stopped || inFlight) return
      if (Date.now() >= relay.expiresAt) {
        setRelay(null)
        setError('Sign-in expired. Please try again.')
        return
      }
      inFlight = true
      try {
        const result = await claimBrowserLogin(relay.provider, relay.state, relay.claimSecret)
        if (!stopped && result.status === 'ok') {
          setRelay(null)
          onSignedIn(result.user)
        }
      } catch (e) {
        if (!stopped) {
          setRelay(null)
          setError(e instanceof Error ? e.message : 'Could not complete sign-in.')
        }
      } finally {
        inFlight = false
      }
    }
    const timer = window.setInterval(() => void check(), 2000)
    const onWake = () => void check()
    window.addEventListener('focus', onWake)
    document.addEventListener('visibilitychange', onWake)
    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('focus', onWake)
      document.removeEventListener('visibilitychange', onWake)
    }
  }, [relay, user, onSignedIn])

  if (user) {
    return (
      <div>
        <div className="flex items-center gap-3 rounded-[16px] border border-line px-4 py-3">
          {user.photo ? (
            <img src={user.photo} alt="" className="size-9 rounded-full object-cover" />
          ) : (
            <span className="grid size-9 place-items-center rounded-full bg-inbox/10 text-[15px] font-semibold text-inbox-ink">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14.5px] font-semibold text-ink">{user.name}</p>
            <p className="truncate text-[12.5px] text-muted">
              {user.username ?? (user.provider === 'telegram' ? 'Telegram account' : user.provider === 'google' ? 'Google account' : 'Single sign-on account')}
            </p>
          </div>
          <span className="flex items-center gap-1 text-[12.5px] text-muted">
            {status === 'syncing' ? (
              <RefreshCw size={13} className="animate-spin" aria-hidden />
            ) : status === 'offline' ? (
              <CloudOff size={14} className="text-muted" aria-hidden />
            ) : status === 'error' ? null : (
              <Check size={14} className="text-success-ink" aria-hidden />
            )}
            {status === 'syncing' ? 'Syncing' : status === 'offline' ? 'Offline' : status === 'error' ? 'Not saved' : 'Synced'}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={status === 'syncing'} onClick={onSyncNow}>
            <RefreshCw size={14} /> Sync now
          </Button>
          <Button size="sm" variant="ghost" onClick={onSignOut}>
            <LogOut size={14} /> Sign out
          </Button>
        </div>
        {status === 'offline' && (
          <p className="mt-2 rounded-[12px] border border-line px-3 py-2 text-[13px] leading-snug text-muted">
            Saved on this device. Your changes will sync automatically when you're back online.
          </p>
        )}
        {status === 'error' && syncError && (
          <p role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13px] leading-snug text-danger-ink">
            {syncError}
          </p>
        )}
        <p className="mt-2 text-[13px] leading-snug text-muted">Your tasks are saved to your account. Open Nudge on another device and sign in with the same account to get them.</p>
        <div className="mt-4 rounded-[16px] border border-line px-4 py-3">
          <p className="text-[13.5px] font-semibold text-ink">Other devices</p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-muted">Sign out every other device that is signed in to this account. This device stays signed in.</p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            loading={sessionBusy}
            onClick={() => {
              setSessionBusy(true)
              setSessionMsg(null)
              revokeOtherSessions()
                .then((n) => setSessionMsg(n ? `Signed out ${n} other ${n === 1 ? 'device' : 'devices'}.` : 'No other devices were signed in.'))
                .catch((e: unknown) => setSessionMsg(e instanceof Error ? e.message : 'Could not sign out other devices.'))
                .finally(() => setSessionBusy(false))
            }}
          >
            <ShieldOff size={14} /> Sign out other devices
          </Button>
          {sessionMsg && <p className="mt-1.5 text-[12.5px] text-ink-2">{sessionMsg}</p>}
        </div>
        <div className="mt-3 rounded-[16px] border border-danger/40 px-4 py-3">
          <p className="text-[13.5px] font-semibold text-danger-ink">Delete account</p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
            This deletes your account and cloud copy (tasks, reminders, sessions). The copy on this device stays. This cannot be undone. Type DELETE to confirm.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
              placeholder="Type DELETE"
              aria-label="Type DELETE to confirm account deletion"
              className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
            />
            <Button
              size="sm"
              variant="secondary"
              className="!h-9 shrink-0 !text-danger-ink"
              loading={deleting}
              disabled={deleteText !== 'DELETE'}
              onClick={() => {
                setDeleting(true)
                setError(null)
                deleteAccount()
                  .then(() => {
                    onAccountDeleted?.()
                    onSignOut()
                  })
                  .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not delete the account.'))
                  .finally(() => setDeleting(false))
              }}
            >
              <Trash2 size={14} /> Delete account
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const ready = Boolean(config?.telegramBot || config?.googleClientId || config?.oidcName)
  if (!ready) {
    return (
      <p className="rounded-[12px] border border-line px-3 py-2 text-[13px] leading-snug text-muted">
        Sign-in is not set up yet. Add a Google client ID, or a Telegram bot token and username, to the site secrets. The
        buttons appear here after the next load.
      </p>
    )
  }

  return (
    <div>
      <div className="flex flex-col items-start gap-2.5">
        {config?.telegramBot && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Telegram</p>
            {inlineAuth ? (
              <div ref={telegramRef} className="min-h-10" />
            ) : relay?.provider === 'telegram' ? (
              <RelayWaiting loginUrl={relay.loginUrl} label="Telegram" onCancel={() => setRelay(null)} />
            ) : (
              <Button size="sm" variant="secondary" loading={busy === 'telegram'} disabled={!!busy || !!relay} onClick={() => void startRelayLogin('telegram')}>
                <ExternalLink size={14} /> Sign in with Telegram
              </Button>
            )}
          </div>
        )}
        {config?.oidcName && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">{config.oidcName}</p>
            {relay?.provider === 'oidc' ? (
              <RelayWaiting loginUrl={relay.loginUrl} label={config.oidcName} onCancel={() => setRelay(null)} />
            ) : (
              <Button size="sm" variant="secondary" loading={busy === 'oidc'} disabled={!!busy || !!relay} onClick={() => void startRelayLogin('oidc')}>
                <ExternalLink size={14} /> Sign in with {config.oidcName}
              </Button>
            )}
          </div>
        )}
        {config?.googleClientId && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Google</p>
            {inlineAuth ? (
              <div ref={googleRef} className="min-h-10" />
            ) : relay?.provider === 'google' ? (
              <RelayWaiting loginUrl={relay.loginUrl} label="Google" onCancel={() => setRelay(null)} />
            ) : (
              <Button size="sm" variant="secondary" loading={busy === 'google'} disabled={!!busy || !!relay} onClick={() => void startRelayLogin('google')}>
                <ExternalLink size={14} /> Sign in with Google
              </Button>
            )}
          </div>
        )}
      </div>
      {busy && <p className="mt-2 text-[13px] text-muted">Signing in…</p>}
      {error && (
        <p role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13px] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

function RelayWaiting({ loginUrl, label, onCancel }: { loginUrl: string; label: string; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={loginUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3 text-[13.5px] font-medium text-ink hover:bg-hover"
      >
        <ExternalLink size={14} /> Open {label} sign-in
      </a>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <p className="w-full text-[12.5px] text-muted">Finish signing in in your browser, then return here.</p>
    </div>
  )
}
