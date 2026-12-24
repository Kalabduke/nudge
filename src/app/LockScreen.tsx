import { Lock } from 'lucide-react'
import { useState } from 'react'

import { Button } from '../components/Button'
import { hashPin } from './store'

/** Full-screen PIN lock. Shows when the app opens with the lock turned on. */
export function LockScreen({ pinHash, onUnlock }: { pinHash: string; onUnlock: () => void }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!pin || busy) return
    setBusy(true)
    setError(null)
    try {
      const hash = await hashPin(pin)
      if (hash === pinHash) {
        onUnlock()
        return
      }
      setError('That PIN is not right.')
      setPin('')
    } catch {
      setError('Could not check the PIN on this device.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid h-dvh place-items-center bg-[#f2f6f9] px-4">
      <form
        className="w-full max-w-[340px] rounded-[20px] border border-line bg-paper p-6 text-center shadow-[0_16px_40px_rgba(15,23,42,0.08)]"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-inbox/12 text-inbox-ink">
          <Lock size={22} aria-hidden />
        </span>
        <h1 className="mt-3 text-[20px] font-semibold text-ink">Nudge is locked</h1>
        <p className="mt-1 text-[13.5px] text-muted">Enter your PIN to open your tasks.</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pin}
          onChange={(e) => {
            setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))
            setError(null)
          }}
          placeholder="PIN"
          aria-label="PIN"
          className="mt-4 h-11 w-full rounded-[12px] border border-line bg-field px-3 text-center text-[18px] tracking-[0.3em] text-ink outline-none focus-visible:shadow-[0_0_0_2px_rgb(31_124_246/0.35)]"
        />
        {error && (
          <p role="alert" className="mt-2 text-[13px] text-danger-ink">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" loading={busy} className="mt-4 w-full" disabled={!pin}>
          Unlock
        </Button>
      </form>
    </div>
  )
}
