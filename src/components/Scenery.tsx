import { AnimatePresence, motion, useMotionValue, useSpring } from 'motion/react'
import { useEffect, useRef } from 'react'

import { SCENES, type SceneId } from '../data'
import { DURATION } from '../lib/motion'
import { Landscape } from './Landscape'

type Props = {
  scene: SceneId
  /** A photo path replaces the illustrated scenes entirely. */
  photo?: string | null
  className?: string
}

/**
 * The full-bleed background. Changing `scene` crossfades: the new scene fades
 * in on top of the old one, which stays solid underneath until it is covered.
 *
 * The layer is always pinned to the parent and never takes a click, so it can
 * only ever sit behind the app and never over it.
 */
export function Scenery({ scene, photo, className = '' }: Props) {
  const layer = useRef(0)
  const z = useRef(new Map<SceneId, number>())
  if (!z.current.has(scene)) z.current.set(scene, ++layer.current)

  // A small parallax: the scenery follows the pointer a few pixels.
  const pointerX = useMotionValue(0)
  const pointerY = useMotionValue(0)
  const x = useSpring(pointerX, { stiffness: 60, damping: 22, mass: 0.6 })
  const y = useSpring(pointerY, { stiffness: 60, damping: 22, mass: 0.6 })
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const onMove = (event: PointerEvent) => {
      pointerX.set((event.clientX / window.innerWidth - 0.5) * 14)
      pointerY.set((event.clientY / window.innerHeight - 0.5) * 8)
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [pointerX, pointerY])

  // Tint the page and the browser chrome to match, dark or light.
  useEffect(() => {
    const paint = () => {
      const base = SCENES.find((s) => s.id === scene)?.base
      if (!base) return
      const color = document.documentElement.dataset.theme === 'dark' ? '#0f1319' : base
      document.body.style.background = color
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
    }
    paint()
    const observer = new MutationObserver(paint)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [scene])

  // The photo is shown whole, never cropped. A blurred copy fills the edges.
  if (photo) {
    return (
      <div aria-hidden className={`scenery pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#0d141c] ${className}`}>
        <img
          src={photo}
          alt=""
          className="absolute inset-0 size-full scale-110 object-cover opacity-60 blur-2xl"
        />
        <img src={photo} alt="" className="absolute inset-0 size-full object-contain" />
      </div>
    )
  }

  return (
    <div aria-hidden className={`scenery pointer-events-none absolute inset-0 z-0 isolate overflow-hidden ${className}`}>
      <AnimatePresence initial={false} onExitComplete={() => z.current.clear()}>
        <motion.div
          key={scene}
          className="absolute inset-0"
          style={{ zIndex: z.current.get(scene) }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 1, transition: { duration: DURATION.scene } }}
          transition={{ duration: DURATION.scene, ease: 'easeInOut' }}
        >
          <motion.div style={{ x, y }} className="size-full scale-[1.04]">
            <Landscape scene={scene} className="size-full" />
          </motion.div>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
