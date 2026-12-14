import { Check, Download, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '../components/Button'
import { Drawer } from '../components/Drawer'
import { IconButton } from '../components/IconButton'
import { Kbd } from '../components/Kbd'
import { SegmentedControl } from '../components/SegmentedControl'
import { Popover } from '../components/Popover'
import { TextInput } from '../components/TextField'
import { TonePicker } from '../components/TonePicker'
import { toneSolid, toneTint } from '../components/tones'
import { COPY } from '../data'
import { saveExport, MAX_IMPORT_BYTES, parseImport } from '../lib/io'
import { ACCENTS, FONTS } from '../lib/theme'
import { AccountPanel } from './AccountPanel'
import { BackgroundPicker, type BackgroundProps } from './BackgroundPicker'
import type { AccountUser, ServerConfig } from '../lib/account'
import type { Actions, State, Tag } from './store'
import { useInstall } from './useInstall'

type Props = {
  open: boolean
  onClose: () => void
  state: State
  actions: Actions
  background: BackgroundProps
  /** Restore an imported file: state plus its background photo. */
  onImported: (state: State, photo: string | null) => void
  account: AccountUser | null
  accountConfig: ServerConfig | null
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error' | 'offline'
  syncError?: string | null
  onSignedIn: (user: AccountUser) => void
  onSignOut: () => void
  onSyncNow: () => void
  /** Show a toast; `undo` restores the previous state. */
  onNotice: (message: string, undo?: () => void) => void
}

const SHORTCUTS: [string[], string][] = [
  [['⌘', 'K'], 'Command palette'],
  [['N'], 'New task'],
  [['/'], 'Search'],
  [['['], 'Show or hide the sidebar'],
  [['Space'], 'Complete the focused task'],
  [['S'], 'Star or unstar the focused task'],
  [['T'], 'Move the focused task to Today'],
  [['Del'], 'Delete the focused task'],
  [['Alt', '↑'], 'Move the focused task up'],
  [['Shift', 'Click'], 'Select tasks for bulk actions'],
  [['Esc'], 'Close or clear selection'],
]

/** Settings: background, tags, import/export and shortcuts. */
export function SettingsSheet({
  open,
  onClose,
  state,
  actions,
  background,
  onImported,
  account,
  accountConfig,
  syncStatus,
  syncError,
  onSignedIn,
  onSignOut,
  onSyncNow,
  onNotice,
}: Props) {
  return (
    <Drawer open={open} onClose={onClose} label="Settings">
      <header className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="text-[20px] font-semibold text-ink">Settings</h2>
        <IconButton label="Close settings" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="flex-1 overflow-y-auto px-5 pb-8">
        {/* Always shown: when no provider is set up, the panel says so. */}
        <Section title="Account" note="Sign in to keep your tasks on all your devices.">
          <AccountPanel
            user={account}
            config={accountConfig}
            status={syncStatus}
            syncError={syncError}
            onSignedIn={onSignedIn}
            onSignOut={onSignOut}
            onSyncNow={onSyncNow}
          />
        </Section>
        <Section title="App" note="Install Nudge on this device: it opens in its own window and works offline.">
          <InstallRow />
        </Section>
        <Section title="Background" note="Pick an illustrated scene or a picture from this device.">
          <BackgroundPicker {...background} />
        </Section>
        <Section title="Style" note="Pick a font, an accent colour and a light or dark look.">
          <StyleSettings state={state} actions={actions} />
        </Section>
        <Section title="Calendar" note="Dates can show in the Ethiopian calendar, through Kenat.">
          <SegmentedControl
            label="Calendar"
            value={state.prefs.calendar}
            options={[
              { id: 'gregory', label: 'Gregorian' },
              { id: 'ethiopic', label: 'አማርኛ' },
            ]}
            onChange={(value) => value && actions.setPrefs({ calendar: value === 'ethiopic' ? 'ethiopic' : 'gregory' })}
          />
        </Section>
        <Section title="Tags" note="Add tags here, in a task, or by typing #tag in the add bar.">
          <TagManager tags={state.tags} actions={actions} />
        </Section>
        <Section title="Data" note={COPY.importHelp}>
          <DataTools state={state} photo={background.photo} onImported={onImported} onNotice={onNotice} />
        </Section>
        <Section title="Keyboard">
          <ul className="divide-y divide-line rounded-[16px] border border-line">
            {SHORTCUTS.map(([keys, what]) => (
              <li key={what} className="flex min-h-[42px] items-center justify-between gap-3 px-4 text-[14px] text-ink-2">
                {what}
                <span className="flex gap-1">
                  {keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </Section>
        <p className="mt-6 text-center text-[12.5px] text-muted">Made by Kaleab Abduke</p>
      </div>
    </Drawer>
  )
}

function StyleSettings({ state, actions }: { state: State; actions: Actions }) {
  return (
    <div>
      <p className="text-[13px] font-semibold text-ink-2">Appearance</p>
      <div className="mt-1.5">
        <SegmentedControl
          label="Appearance"
          value={state.prefs.theme}
          options={[
            { id: 'light', label: 'Light' },
            { id: 'dark', label: 'Dark' },
            { id: 'system', label: 'System' },
          ]}
          onChange={(value) => value && actions.setPrefs({ theme: value })}
        />
      </div>
      <p className="mt-4 text-[13px] font-semibold text-ink-2">Font</p>
      <div className="mt-1.5 grid grid-cols-3 gap-2">
        {FONTS.map((font) => {
          const on = state.prefs.font === font.id
          return (
            <button
              key={font.id}
              type="button"
              aria-pressed={on}
              onClick={() => actions.setPrefs({ font: font.id })}
              style={{ fontFamily: font.stack }}
              className={`rounded-[12px] border px-2 py-2.5 text-[14px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox ${
                on ? 'border-inbox bg-inbox/10 font-semibold text-inbox-ink' : 'border-line text-ink-2 hover:bg-hover'
              }`}
            >
              {font.label}
            </button>
          )
        })}
      </div>
      <p className="mt-4 text-[13px] font-semibold text-ink-2">Accent colour</p>
      <div role="radiogroup" aria-label="Accent colour" className="mt-1.5 flex flex-wrap gap-2.5">
        {ACCENTS.map((accent) => {
          const on = state.prefs.accent === accent.id
          return (
            <button
              key={accent.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={accent.label}
              title={accent.label}
              onClick={() => actions.setPrefs({ accent: accent.id })}
              style={{ background: accent.color }}
              className={`grid size-8 place-items-center rounded-full ring-offset-2 transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox ${
                on ? 'ring-2 ring-ink' : ''
              }`}
            >
              {on && <Check size={14} className="text-white" strokeWidth={3} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function InstallRow() {
  const { canInstall, installed, install } = useInstall()
  const desktop = typeof window !== 'undefined' ? window.nudgeDesktop : undefined
  const [version, setVersion] = useState<string | null>(null)
  const [updateMsg, setUpdateMsg] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (!desktop) return
    void desktop.getVersion().then(setVersion).catch(() => {})
    return desktop.onUpdateStatus(({ status, detail }) => {
      if (status === 'checking') {
        setChecking(true)
        setUpdateMsg('Checking for updates…')
      } else {
        setChecking(false)
        if (status === 'up-to-date') setUpdateMsg(`Up to date (v${detail ?? version ?? ''}).`)
        else if (status === 'downloading') setUpdateMsg(`Downloading v${detail ?? ''}…`)
        else if (status === 'ready') setUpdateMsg(`v${detail ?? ''} ready — restart to install.`)
        else if (status === 'dev') setUpdateMsg('Development build.')
        else if (status === 'error') setUpdateMsg(detail || 'Could not check for updates.')
      }
    })
  }, [desktop, version])

  if (desktop) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-line px-4 py-3">
        <div>
          <p className="text-[14px] font-semibold text-ink">Nudge Desktop {version ? `v${version}` : ''}</p>
          <p className="text-[12.5px] text-muted">{updateMsg ?? 'Automatic updates enabled via GitHub releases.'}</p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={checking}
          onClick={() => {
            setChecking(true)
            void desktop.checkForUpdates().finally(() => setChecking(false))
          }}
        >
          <RefreshCw size={14} /> Check for updates
        </Button>
      </div>
    )
  }

  if (installed) {
    return (
      <p className="flex items-center gap-2 rounded-[16px] border border-line px-4 py-3 text-[14px] text-ink-2">
        <span aria-hidden className="size-2 rounded-full bg-success" />
        Nudge is installed on this device.
      </p>
    )
  }

  return (
    <div>
      {canInstall ? (
        <Button variant="primary" onClick={() => void install()}>
          Install Nudge
        </Button>
      ) : (
        <p className="rounded-[16px] border border-line px-4 py-3 text-[14px] leading-snug text-ink-2">
          Use your browser menu: choose <span className="font-semibold">Install app</span> in Chrome or Edge on Windows, or{' '}
          <span className="font-semibold">Add to Home screen</span> in Chrome on Android.
        </p>
      )}
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      {note && <p className="mt-0.5 text-[13px] leading-snug text-muted">{note}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  )
}

function TagManager({ tags, actions }: { tags: Tag[]; actions: Actions }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  const add = () => {
    const name = draft.trim().replace(/^#/, '')
    if (!name) return setError('Type a name first.')
    if (tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) return setError(`“${name}” already exists.`)
    actions.addTag(name, tags.length)
    setDraft('')
    setError(null)
  }

  return (
    <div>
      {tags.length > 0 ? (
        <ul className="divide-y divide-line rounded-[16px] border border-line">
          {tags.map((t) => (
            <TagRow key={t.id} tag={t} actions={actions} />
          ))}
        </ul>
      ) : (
        <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No tags yet.</p>
      )}
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <TextInput
          size="sm"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            setError(null)
          }}
          placeholder="New tag"
          aria-label="New tag name"
          aria-describedby={error ? 'tag-error' : undefined}
          invalid={!!error}
          maxLength={24}
        />
        <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0">
          Add tag
        </Button>
      </form>
      {error && (
        <p id="tag-error" role="alert" className="mt-1.5 text-[13px] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

function TagRow({ tag, actions }: { tag: Tag; actions: Actions }) {
  const [name, setName] = useState(tag.name)
  const [picking, setPicking] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <li className="flex min-h-[48px] items-center gap-2 pr-2 pl-3">
      <button
        ref={ref}
        type="button"
        aria-label={`Colour of ${tag.name}`}
        aria-expanded={picking}
        onClick={() => setPicking((p) => !p)}
        className="hit-40 grid size-9 shrink-0 place-items-center rounded-[10px] hover:bg-hover focus-visible:outline-2 focus-visible:outline-inbox"
      >
        <span className="size-4 rounded-full ring-4" style={{ background: toneSolid(tag.tone), ['--tw-ring-color' as string]: toneTint(tag.tone, 24) }} />
      </button>
      <Popover open={picking} onClose={() => setPicking(false)} anchorRef={ref} align="start" width={300} label={`Colour of ${tag.name}`}>
        <TonePicker value={tag.tone} onChange={(tone) => actions.updateTag(tag.id, { tone })} />
      </Popover>
      <input
        value={name}
        aria-label={`Rename tag ${tag.name}`}
        maxLength={24}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          const n = name.trim()
          if (n && n !== tag.name) actions.updateTag(tag.id, { name: n })
          else setName(tag.name)
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="h-9 min-w-0 flex-1 rounded-[8px] bg-transparent px-1.5 text-[14.5px] text-ink outline-none focus-visible:bg-hover"
      />
      <IconButton label={`Delete tag ${tag.name}`} onClick={() => actions.removeTag(tag.id)}>
        <Trash2 size={16} />
      </IconButton>
    </li>
  )
}

function DataTools({
  state,
  photo,
  onImported,
  onNotice,
}: {
  state: State
  photo: string | null
  onImported: Props['onImported']
  onNotice: Props['onNotice']
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setImporting(true)
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('That file is larger than 12 MB.')
      const next = parseImport(await file.text())
      const before = state
      const beforePhoto = photo
      onImported(next.state, next.photo)
      onNotice(`Imported ${next.state.tasks.length} ${next.state.tasks.length === 1 ? 'task' : 'tasks'}`, () => onImported(before, beforePhoto))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.')
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            void saveExport(state, photo)
            onNotice(`Exported ${state.tasks.length} ${state.tasks.length === 1 ? 'task' : 'tasks'}`)
          }}
        >
          <Download size={16} /> Export JSON
        </Button>
        <Button variant="secondary" loading={importing} onClick={() => fileRef.current?.click()} aria-describedby={error ? 'import-error' : undefined}>
          <Upload size={16} /> Import JSON
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a Nudge JSON export"
          data-testid="import-file"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </div>
      {error && (
        <p id="import-error" role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13.5px] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}
