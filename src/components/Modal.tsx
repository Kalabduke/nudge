import { AnimatePresence, motion } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { SPRING } from '../lib/motion'
import { useOverlay } from './useOverlay'

type Props = {
  open: boolean
  onClose: () => void
  /** Accessible name of the dialog. */
  label: string
  children: ReactNode
  /** Max width in px. */
  width?: number
  /** Where the panel sits: near the top (command palette) or centred. */
  placement?: 'top' | 'center'
  /** Skip entrance/exit animation for high-frequency keyboard overlays (e.g. Command Palette). */
  instant?: boolean
  className?: string
}

/** Centred dialog over a soft scrim. Focus is trapped; Escape or a scrim click closes it. */
export function Modal({ open, onClose, label, children, width = 560, placement = 'center', instant = false, className = '' }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useOverlay(ref, { open, onClose })

  if (instant) {
    if (!open) return null
    return createPortal(
      <div className={`fixed inset-0 z-[70] flex justify-center px-3 ${placement === 'top' ? 'items-start pt-[12vh]' : 'items-center py-6'}`}>
        <div className="absolute inset-0 bg-[#0b1d24]/30 backdrop-blur-[2px]" onClick={onClose} />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          className={`glass-sheet relative flex max-h-[min(640px,80dvh)] w-full flex-col overflow-hidden rounded-[22px] outline-none ${className}`}
          style={{ maxWidth: width }}
        >
          {children}
        </div>
      </div>,
      document.body,
    )
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          key="modal"
          className={`fixed inset-0 z-[70] flex justify-center px-3 ${placement === 'top' ? 'items-start pt-[12vh]' : 'items-center py-6'}`}
        >
          <motion.div
            className="absolute inset-0 bg-[#0b1d24]/30 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            tabIndex={-1}
            initial={{ opacity: 0, transform: 'translateY(-8px) scale(0.96)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={{ opacity: 0, transform: 'translateY(-4px) scale(0.97)', transition: { duration: 0.14 } }}
            transition={SPRING.pop}
            className={`glass-sheet relative flex max-h-[min(640px,80dvh)] w-full flex-col overflow-hidden rounded-[22px] outline-none ${className}`}
            style={{ maxWidth: width }}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
