import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { SPRING } from '../lib/motion'
import { useOverlay } from './useOverlay'

type Props = {
  open: boolean
  onClose: () => void
  label: string
  children: ReactNode
}

/** Right-hand sheet with a light scrim. Focus is trapped; Escape, scrim click, or mobile swipe-right closes it. */
export function Drawer({ open, onClose, label, children }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [mobile, setMobile] = useState(() => (typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false))
  useOverlay(ref, { open, onClose })

  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px)')
    const on = () => setMobile(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-40 bg-[#0b1d24]/20"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            key="sheet"
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            tabIndex={-1}
            className="glass-sheet fixed top-0 right-0 bottom-[var(--keyboard-height,0px)] z-50 flex w-full max-w-[420px] flex-col outline-none sm:top-3 sm:right-3 sm:bottom-3 sm:rounded-[22px]"
            initial={{ opacity: 0, transform: 'translateX(100%)' }}
            animate={{ opacity: 1, transform: 'translateX(0%)' }}
            exit={{ opacity: 0, transform: 'translateX(100%)' }}
            transition={SPRING.sheet}
            drag={mobile ? 'x' : false}
            dragConstraints={{ left: 0 }}
            dragElastic={{ left: 0, right: 0.35 }}
            onDragEnd={(_, info) => {
              if (mobile && (info.offset.x > 80 || info.velocity.x > 400)) onClose()
            }}
          >
            {children}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
