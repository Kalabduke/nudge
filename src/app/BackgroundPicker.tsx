import { Check, ImagePlus, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { IconButton } from '../components/IconButton'
import { Landscape } from '../components/Landscape'
import { SCENES, type SceneId } from '../data'
import { fileToBackground } from '../lib/background'

/** Everything the background pickers need. */
export type BackgroundProps = {
  scene: SceneId
  photo: string | null
  usingPhoto: boolean
  onScene: (scene: SceneId) => void
  onPhoto: (dataUrl: string) => void
  onRemovePhoto: () => void
}

/** The four illustrated scenes plus a picture from the device. */
export function BackgroundPicker({ scene, photo, usingPhoto, onScene, onPhoto, onRemovePhoto }: BackgroundProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setBusy(true)
    try {
      onPhoto(await fileToBackground(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that picture.')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div>
      <div role="radiogroup" aria-label="Background" className="grid grid-cols-2 gap-2">
        {SCENES.map((s) => {
          const on = !usingPhoto && s.id === scene
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onScene(s.id)}
              className={`group relative overflow-hidden rounded-[14px] text-left ring-offset-2 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inbox ${
                on ? 'ring-2 ring-inbox' : 'ring-1 ring-black/10'
              }`}
            >
              <Landscape scene={s.id} className="block aspect-[16/10] w-full" />
              <span className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/55 to-transparent px-2.5 pt-5 pb-1.5 text-[13px] font-semibold text-white">
                {s.name}
                {on && (
                  <span className="grid size-5 place-items-center rounded-full bg-white text-inbox-ink">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-2">
        {photo ? (
          <div className={`relative overflow-hidden rounded-[14px] ring-offset-2 ${usingPhoto ? 'ring-2 ring-inbox' : 'ring-1 ring-black/10'}`}>
            <button
              type="button"
              onClick={() => onPhoto(photo)}
              className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inbox"
              aria-label="Use your photo as the background"
              aria-pressed={usingPhoto}
            >
              <span className="relative block aspect-[16/7] w-full overflow-hidden bg-[#0d141c]">
                <img src={photo} alt="" aria-hidden className="absolute inset-0 size-full scale-110 object-cover opacity-60 blur-xl" />
                <img src={photo} alt="" className="relative block size-full object-contain" />
              </span>
              <span className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/60 to-transparent px-2.5 pt-6 pb-1.5 text-[13px] font-semibold text-white">
                Your photo
                {usingPhoto && (
                  <span className="grid size-5 place-items-center rounded-full bg-white text-inbox-ink">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </span>
            </button>
            <span className="absolute top-1 right-1">
              <IconButton
                label="Remove your photo"
                onClick={onRemovePhoto}
                className="!size-8 bg-black/35 text-white backdrop-blur hover:bg-black/55"
              >
                <Trash2 size={15} />
              </IconButton>
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="flex w-full items-center gap-3 rounded-[14px] border border-dashed border-line-strong px-3 py-3 text-left transition-colors hover:border-inbox/60 hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox disabled:opacity-60"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-hover text-inbox-ink">
              {busy ? <ImagePlus size={18} className="animate-pulse" /> : <ImagePlus size={18} />}
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-ink">From this device</span>
              <span className="block text-[12.5px] text-muted">Choose a picture from your gallery</span>
            </span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a background picture"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        {photo && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-inbox-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox"
          >
            <Upload size={13} aria-hidden /> Choose another picture
          </button>
        )}
        {error && (
          <p role="alert" className="mt-1.5 text-[13px] text-danger-ink">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
