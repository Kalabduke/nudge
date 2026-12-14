import { useEffect, useState } from 'react'

/** The id of the build that is loaded now. Set by vite. */
const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : ''

/**
 * True when the site has a newer build than the one this page runs. The page
 * asks for version.json once a minute and when it comes back into view.
 */
export function useNewVersion(): boolean {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!BUILD_ID) return
    let stopped = false
    const check = async () => {
      try {
        const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
        if (!response.ok) return
        const body = (await response.json()) as { id?: string }
        if (!stopped && body.id && body.id !== BUILD_ID) setStale(true)
      } catch {
        /* offline: keep the page as it is */
      }
    }
    const timer = window.setInterval(check, 60_000)
    window.addEventListener('focus', check)
    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [])
  return stale
}
