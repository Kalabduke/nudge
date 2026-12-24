import { Download, Smartphone, ArrowRight } from 'lucide-react'
import { useState } from 'react'

import { Button } from '../components/Button'
import { downloadLinks, isInstalledApp } from '../lib/share'

declare const __APP_VERSION__: string | undefined
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.3.6'

type Props = {
  code: string
  /** Join with this code in the current browser or app. */
  onJoin: () => void
  /** Go back to the app without joining. */
  onCancel: () => void
}

/** Page shown when someone opens a team invite link (`/join/<code>`). */
export function JoinLanding({ code, onJoin, onCancel }: Props) {
  const [copied, setCopied] = useState(false)
  const inApp = isInstalledApp()
  const links = downloadLinks(VERSION)

  return (
    <div className="grid min-h-dvh place-items-center bg-[#f2f6f9] px-4 py-8">
      <main className="w-full max-w-[420px] rounded-[22px] border border-line bg-paper p-6 shadow-[0_16px_40px_rgba(15,23,42,0.08)]">
        <h1 className="text-center text-[22px] font-semibold text-ink">You are invited to a Nudge team space</h1>
        <p className="mt-1 text-center text-[13.5px] leading-snug text-muted">
          Share one set of tasks with your team. Add this code to join.
        </p>

        <div className="mt-4 flex items-center justify-center gap-2 rounded-[14px] border border-line bg-field px-4 py-3">
          <span className="font-mono text-[18px] font-semibold tracking-wide text-ink" data-testid="join-code">
            {code}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(code).then(
                () => {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1500)
                },
                () => {}
              )
            }}
          >
            {copied ? 'Copied' : 'Copy code'}
          </Button>
        </div>

        {inApp ? (
          <div className="mt-4">
            <p className="text-center text-[13px] text-muted">You are in the Nudge app. Press the button to join.</p>
            <Button variant="primary" className="mt-3 w-full" onClick={onJoin}>
              Join team space <ArrowRight size={16} />
            </Button>
          </div>
        ) : (
          <>
            <Button variant="primary" className="mt-4 w-full" onClick={onJoin}>
              Join in this browser
            </Button>
            <p className="mt-1.5 text-center text-[12px] text-muted">You need to sign in to Nudge first. The link joins the space after sign-in.</p>

            <div className="mt-5 border-t border-line pt-4">
              <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                <Smartphone size={15} aria-hidden /> Get the Nudge app
              </h2>
              <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
                Install it on your device, then open the app and add the code above under Settings → Team spaces.
              </p>
              <ul className="mt-2 flex flex-col gap-2">
                {links.map((l) => (
                  <li key={l.id}>
                    <a
                      href={l.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-[42px] items-center gap-2 rounded-[12px] border border-line bg-field px-3 py-2 text-[13.5px] font-medium text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-inbox"
                    >
                      <Download size={15} aria-hidden /> {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="mt-4 w-full rounded-full py-2 text-[13px] font-medium text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-inbox"
        >
          Not now
        </button>
      </main>
    </div>
  )
}
