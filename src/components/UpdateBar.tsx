import { RefreshCw } from 'lucide-react'

/** A thin bar that says a newer build is ready. Nothing reloads on its own. */
export function UpdateBar({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[90] flex justify-center px-4">
      <button
        type="button"
        onClick={() => location.reload()}
        className="pointer-events-auto flex items-center gap-2 rounded-full bg-[#1c1d21]/92 px-3.5 py-2 text-[13px] font-semibold text-white shadow-[var(--shadow-pop)] backdrop-blur-md transition-transform active:scale-95"
      >
        <RefreshCw size={14} strokeWidth={2.2} aria-hidden />
        New version — tap to refresh
      </button>
    </div>
  )
}
