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
 * The part of the screen the user can actually see. On a phone this is the
 * visual viewport: it shrinks when the keyboard opens, while the layout
 * viewport (window.innerHeight, dvh) stays full size. Both edges are in
 * layout coordinates, the same space getBoundingClientRect() returns, so a
 * fixed panel placed inside this rect stays above the keyboard.
 */
function visibleRect(): { top: number; bottom: number; height: number } {
  const vv = window.visualViewport
  if (!vv) return { top: 0, bottom: window.innerHeight, height: window.innerHeight }
  return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height, height: vv.height }
}

/**
 * A floating panel pinned under (or above, when there is no room) an anchor.
 * Closes on outside click and Escape; stays inside the visible screen, so
 * the on-screen keyboard never covers it or pushes it away. Focus moves
 * into the panel on open and back to the anchor on close.
 */
export function Popover({ open, onClose, anchorRef, children, label, align = 'end', width = 280 }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; origin: string; max: number } | null>(null)
  // Anchor place and side, taken once when the panel opens. The keyboard
  // opening, and the browser scrolling the focused box into view, must
  // not move the anchor or flip the panel to the other side. That is
  // what pushed the panel up to the top of the screen.
  const frozen = useRef<{ rect: DOMRect; below: boolean } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    frozen.current = null
    const place = (followAnchor: boolean) => {
      const live = anchorRef.current?.getBoundingClientRect()
      if (!live && !frozen.current) return
      if (followAnchor || !frozen.current) {
        if (live) frozen.current = { rect: live, below: frozen.current?.below ?? true }
      }
      const a = frozen.current!.rect
      const vis = visibleRect()
      const panel = panelRef.current
      // scrollHeight is the full content height even when maxHeight caps
      // the box, so this stays stable while the keyboard shrinks the room.
      const contentH = panel ? panel.scrollHeight : 320
      const room = Math.max(160, vis.height - MARGIN * 2)
      const h = Math.min(contentH, room)
      const w = Math.min(width, window.innerWidth - MARGIN * 2)
      let left = align === 'end' ? a.right - w : a.left
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - w - MARGIN))
      const belowTop = a.bottom + GAP
      const belowRoom = vis.bottom - belowTop - MARGIN
      const aboveRoom = a.top - GAP - vis.top - MARGIN
      // Choose the side once, on the first place. Later keyboard changes
      // keep that side; they only change the height.
      const placeBelow = frozen.current!.below
      let top: number
      let max: number
      if (placeBelow) {
        if (belowRoom >= h) {
          // Fits under the anchor: keep the top edge there.
          top = Math.max(belowTop, vis.top + MARGIN)
          max = Math.max(160, vis.bottom - top - MARGIN)
        } else if (belowRoom < 200) {
          // Not enough room under the anchor above the keyboard: use the
          // full visible space above the keyboard, so the time boxes and
          // the calendar stay visible and the inside can scroll.
          max = Math.max(160, Math.min(contentH, vis.height - MARGIN * 2))
          top = Math.max(vis.top + MARGIN, vis.bottom - MARGIN - max)
          max = Math.max(160, vis.bottom - top - MARGIN)
        } else {
          // Some room: stay under the anchor, shrink, scroll inside.
          top = Math.max(belowTop, vis.top + MARGIN)
          max = Math.max(160, vis.bottom - top - MARGIN)
        }
      } else {
        max = Math.max(160, Math.min(h, aboveRoom))
        top = a.top - GAP - max
        if (top < vis.top + MARGIN) {
          top = vis.top + MARGIN
          max = Math.max(160, a.top - GAP - top)
        }
      }
      setPos({ top, left, max, origin: `${align === 'end' ? 'right' : 'left'} ${placeBelow ? 'top' : 'bottom'}` })
    }
    const placeFresh = () => {
      // Decide side at open from the live anchor, before any keyboard move.
      const live = anchorRef.current?.getBoundingClientRect()
      const vis = visibleRect()
      const panel = panelRef.current
      const contentH = panel ? panel.scrollHeight : 320
      const room = Math.max(160, vis.height - MARGIN * 2)
      const h = Math.min(contentH, room)
      const belowRoom = vis.bottom - (live ? live.bottom + GAP : 0) - MARGIN
      const aboveRoom = live ? live.top - GAP - vis.top - MARGIN : 0
      if (live) frozen.current = { rect: live, below: belowRoom >= h || belowRoom >= aboveRoom }
      place(false)
    }
    placeFresh()
    const raf = requestAnimationFrame(() => place(false))
    // The content can grow after it opens (a month grid, a long list):
    // keep the frozen anchor, only the height changes.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => place(false)) : null
    if (observer && panelRef.current) observer.observe(panelRef.current)
    const follow = () => place(true)
    window.addEventListener('resize', follow)
    window.addEventListener('scroll', follow, true)
    // The keyboard opening or closing moves the visible screen: keep the
    // panel on its frozen side and anchor, adjust only its height.
    const vv = window.visualViewport
    const onVv = () => place(false)
    vv?.addEventListener('resize', onVv)
    vv?.addEventListener('scroll', onVv)
    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('resize', follow)
      window.removeEventListener('scroll', follow, true)
      vv?.removeEventListener('resize', onVv)
      vv?.removeEventListener('scroll', onVv)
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
