import { Check, ExternalLink, LogOut, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '../components/Button'
import {
  claimTelegramLogin,
  isProductionOrigin,
  signInWithGoogle,
  signInWithTelegram,
  startTelegramLogin,
  type AccountUser,
  type ServerConfig,
  type TelegramLoginChallenge,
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
export function AccountPanel({ user, config, status, onSignedIn, onSignOut, onSyncNow, syncError }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [relay, setRelay] = useState<TelegramLoginChallenge | null>(null)
  const telegramRef = useRef<HTMLDivElement>(null)
  const googleRef = useRef<HTMLDivElement>(null)
  const inlineTelegram = isProductionOrigin()

  const loginTelegram = async (data: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    try {
      onSignedIn(await signInWithTelegram(data))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in with Telegram.')
    } finally {
      setBusy(false)
    }
  }

  const startRelayLogin = async () => {
    setBusy(true)
    setError(null)
    try {
      const challenge = await startTelegramLogin()
      setRelay(challenge)
      window.open(challenge.loginUrl, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start Telegram sign-in.')
    } finally {
      setBusy(false)
    }
  }

  // Telegram's widget validates location.origin against the BotFather domain, so it
  // only renders inline on the production origin. Other origins use the browser relay.
  useEffect(() => {
    if (user || !config?.telegramBot || !inlineTelegram || !telegramRef.current) return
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
  }, [user, config?.telegramBot, inlineTelegram])

  // Poll the browser relay challenge until the user finishes signing in or cancels.
  useEffect(() => {
    if (!relay || user) return
    let stopped = false
    let inFlight = false
    const check = async () => {
      if (stopped || inFlight) return
      if (Date.now() >= relay.expiresAt) {
        setRelay(null)
        setError('Telegram sign-in expired. Please try again.')
        return
      }
      inFlight = true
      try {
        const result = await claimTelegramLogin(relay.state, relay.claimSecret)
        if (!stopped && result.status === 'ok') {
          setRelay(null)
          onSignedIn(result.user)
        }
      } catch (e) {
        if (!stopped) {
          setRelay(null)
          setError(e instanceof Error ? e.message : 'Could not sign in with Telegram.')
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

  // Google Identity Services draws its own button too.
  useEffect(() => {
    if (user || !config?.googleClientId || !googleRef.current) return
    const container = googleRef.current
    let cancelled = false

    const render = () => {
      if (cancelled || !window.google || !container) return
      window.google.accounts.id.initialize({
        client_id: config.googleClientId!,
        // Keep the button in English, like the rest of the app.
        locale: 'en',
        callback: (response) => {
          setBusy(true)
          setError(null)
          signInWithGoogle(response.credential)
            .then(onSignedIn)
            .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not sign in with Google.'))
            .finally(() => setBusy(false))
        },
      })
      window.google.accounts.id.renderButton(container, { type: 'standard', theme: 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', width: '260' })
    }

    if (window.google) render()
    else {
      const script = document.createElement('script')
      // `hl=en` pins the button's language; the rest of the app is English.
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
  }, [user, config?.googleClientId])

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
            <p className="truncate text-[12.5px] text-muted">{user.username ?? (user.provider === 'telegram' ? 'Telegram account' : 'Google account')}</p>
          </div>
          <span className="flex items-center gap-1 text-[12.5px] text-muted">
            {status === 'syncing' ? <RefreshCw size={13} className="animate-spin" aria-hidden /> : status === 'error' ? null : <Check size={14} className="text-success-ink" aria-hidden />}
            {status === 'syncing' ? 'Syncing' : status === 'error' ? 'Not saved' : 'Synced'}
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
        {status === 'error' && syncError && (
          <p role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13px] leading-snug text-danger-ink">
            {syncError}
          </p>
        )}
        <p className="mt-2 text-[13px] leading-snug text-muted">Your tasks are saved to your account. Open Nudge on another device and sign in with the same account to get them.</p>
      </div>
    )
  }

  const ready = Boolean(config?.telegramBot || config?.googleClientId)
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
            {inlineTelegram ? (
              <div ref={telegramRef} className="min-h-10" />
            ) : relay ? (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={relay.loginUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3 text-[13.5px] font-medium text-ink hover:bg-hover"
                >
                  <ExternalLink size={14} /> Open Telegram sign-in
                </a>
                <Button size="sm" variant="ghost" onClick={() => setRelay(null)}>
                  Cancel
                </Button>
                <p className="w-full text-[12.5px] text-muted">Finish signing in in your browser, then return here.</p>
              </div>
            ) : (
              <Button size="sm" variant="secondary" loading={busy} onClick={() => void startRelayLogin()}>
                <ExternalLink size={14} /> Sign in with Telegram
              </Button>
            )}
          </div>
        )}
        {config?.googleClientId && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Google</p>
            <div ref={googleRef} className="min-h-10" />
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
