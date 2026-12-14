// Font and accent choices. They are applied as CSS variables on <html>, so
// every component follows them. Amharic glyphs fall back to Noto Sans Ethiopic.

import type { AccentChoice, FontChoice, Prefs, ThemeChoice } from '../app/store'

type FontOption = { id: FontChoice; label: string; stack: string }

const SANS_FALLBACK = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
const ETHIOPIC = "'Noto Sans Ethiopic'"

export const FONTS: FontOption[] = [
  { id: 'nunito', label: 'Nunito', stack: `'Nunito Sans', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'inter', label: 'Inter', stack: `'Inter', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'manrope', label: 'Manrope', stack: `'Manrope', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'dm', label: 'DM Sans', stack: `'DM Sans', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'poppins', label: 'Poppins', stack: `'Poppins', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'grotesk', label: 'Space Grotesk', stack: `'Space Grotesk', ${ETHIOPIC}, ${SANS_FALLBACK}` },
  { id: 'lora', label: 'Lora', stack: `'Lora', ${ETHIOPIC}, ui-serif, Georgia, serif` },
  { id: 'fraunces', label: 'Fraunces', stack: `'Fraunces', ${ETHIOPIC}, ui-serif, Georgia, serif` },
]

type AccentOption = { id: AccentChoice; label: string; color: string; color2: string; ink: string }

/** `ink` is the dark shade that passes AA with white text on buttons. */
export const ACCENTS: AccentOption[] = [
  { id: 'blue', label: 'Blue', color: '#1f7cf6', color2: '#4aa3ff', ink: '#1767d6' },
  { id: 'indigo', label: 'Indigo', color: '#4f46e5', color2: '#818cf8', ink: '#4338ca' },
  { id: 'violet', label: 'Violet', color: '#8b5cf6', color2: '#a78bfa', ink: '#6d28d9' },
  { id: 'plum', label: 'Plum', color: '#a21caf', color2: '#d946ef', ink: '#86198f' },
  { id: 'rose', label: 'Rose', color: '#f0436e', color2: '#ff6f92', ink: '#be185d' },
  { id: 'orange', label: 'Orange', color: '#f97316', color2: '#fb923c', ink: '#c2410c' },
  { id: 'amber', label: 'Amber', color: '#f59e0b', color2: '#fbbf24', ink: '#a16207' },
  { id: 'lime', label: 'Lime', color: '#65a30d', color2: '#a3e635', ink: '#4d7c0f' },
  { id: 'mint', label: 'Mint', color: '#10b981', color2: '#34d399', ink: '#047857' },
  { id: 'green', label: 'Green', color: '#2fb455', color2: '#4ecb70', ink: '#147a3a' },
  { id: 'teal', label: 'Teal', color: '#0fa3a3', color2: '#2cc0c0', ink: '#0b7272' },
  { id: 'sky', label: 'Sky', color: '#0ea5e9', color2: '#38bdf8', ink: '#0369a1' },
]

export function fontStack(id: FontChoice): string {
  return (FONTS.find((font) => font.id === id) ?? FONTS[0]).stack
}

export type ResolvedTheme = 'light' | 'dark'

/** What `system` means right now: the device's own light or dark setting. */
export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  if (choice === 'dark') return 'dark'
  if (choice === 'light') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(prefs: Pick<Prefs, 'font' | 'accent' | 'theme'>): void {
  const root = document.documentElement
  root.dataset.theme = resolveTheme(prefs.theme ?? 'system')
  const accent = ACCENTS.find((option) => option.id === prefs.accent) ?? ACCENTS[0]
  root.style.setProperty('--font-sans', fontStack(prefs.font))
  root.style.setProperty('--color-inbox', accent.color)
  root.style.setProperty('--color-inbox-2', accent.color2)
  root.style.setProperty('--color-inbox-ink', accent.ink)
}
