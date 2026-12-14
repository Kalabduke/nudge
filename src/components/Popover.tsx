import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

import { SPRING } from '../lib/motion'
import { useOverlay } from './useOverlay'

type Props = {
  open: boolean
  onClose: () => void
  anchorRef: RefObject<HTMLElement | null>
  children: ReactNode
  /** Accessible name for the floating panel. */
  label?: string
  /** Which edge of the anchor the popover lines up with. */
  align?: 'start' | 'end'
  width?: number
}

const GAP = 8
const MARGIN = 12

/**
 * A floating panel pinned under (or above, when there is no room) an anchor.
 * Closes on outside click and Escape; stays inside the viewport. Focus moves
 * into the panel on open and back to the anchor on close.
 */
export function Popover({ open, onClose, anchorRef, children, label, align = 'end', width = 280 }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; origin: string; max: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (!a) return
      // Never taller than the window: the panel scrolls instead.
      const room = window.innerHeight - MARGIN * 2
      const h = Math.min(panelRef.current?.offsetHeight ?? 320, room)
      const w = Math.min(width, window.innerWidth - MARGIN * 2)
      let left = align === 'end' ? a.right - w : a.left
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - w - MARGIN))
      const below = a.bottom + GAP
      const aboveRoom = a.top - GAP - MARGIN
      const fitsBelow = below + h <= window.innerHeight - MARGIN
      const fitsAbove = aboveRoom >= h
      // Under the anchor if it fits, else above, else the roomier side.
      const top = fitsBelow ? below : fitsAbove ? a.top - GAP - h : aboveRoom >= window.innerHeight - a.bottom - GAP ? Math.max(MARGIN, a.top - GAP - h) : below
      const max = Math.max(180, window.innerHeight - top - MARGIN)
      setPos({ top, left, max, origin: `${align === 'end' ? 'right' : 'left'} ${fitsBelow ? 'top' : 'bottom'}` })
    }
    place()
    const raf = requestAnimationFrame(place)
    // The content can grow after it opens (a month grid, a long list).
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (observer && panelRef.current) observer.observe(panelRef.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, anchorRef, align, width])

  useOverlay(panelRef, { open, onClose })

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (panelRef.current?.contains(t) || anchorRef.current?.contains(t)) return
      onClose()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, onClose, anchorRef])

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          initial={{ opacity: 0, scale: 0.94, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -2, transition: { duration: 0.12 } }}
          transition={SPRING.pop}
          className="glass-sheet fixed z-[60] overflow-y-auto overscroll-contain rounded-[var(--radius-panel)] p-2 outline-none"
          style={{
            top: pos?.top ?? -9999,
            left: pos?.left ?? -9999,
            maxHeight: pos?.max,
            width: Math.min(width, typeof window === 'undefined' ? width : window.innerWidth - MARGIN * 2),
            transformOrigin: pos?.origin,
          }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
