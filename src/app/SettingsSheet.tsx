import { createMcpToken } from '../lib/account'
import { Check, Download, RefreshCw, Trash2, Upload, X , ChevronDown } from 'lucide-react'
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
import { exportJson, saveCsv, saveExport, MAX_IMPORT_BYTES, parseImport } from '../lib/io'
import { inviteLink } from '../lib/share'
import { ACCENTS, FONTS } from '../lib/theme'
import { AccountPanel } from './AccountPanel'
import {
  createSpace,
  deleteTeamSpace,
  fetchSpaceMembers,
  fetchSpaces,
  inviteToSpace,
  joinSpace,
  leaveSpace,
  removeSpaceMember,
  setSpaceMemberRole,
  type SpaceInfo,
  type SpaceMember,
} from '../lib/account'
import { BackgroundPicker, type BackgroundProps } from './BackgroundPicker'
import type { AccountUser, MemberRole, ServerConfig } from '../lib/account'
import { completionByDay, hashPin, staleCompleted, storageSummary, taskStats, type Actions, type State, type Tag, type Task } from './store'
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
  onAccountDeleted?: () => void
  onSyncNow: () => void
  /** Lock the app now (shows the PIN screen). */
  onLockNow: () => void
  /** The team space currently open, or null for personal tasks. */
  activeSpace: SpaceInfo | null
  onSwitchSpace: (space: SpaceInfo | null) => void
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
  onAccountDeleted,
  onSyncNow,
  onLockNow,
  activeSpace,
  onSwitchSpace,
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
        <Section title="Account" open note="Sign in to keep your tasks on all your devices.">
          <AccountPanel
            user={account}
            config={accountConfig}
            status={syncStatus}
            syncError={syncError}
            onSignedIn={onSignedIn}
            onSignOut={onSignOut}
            onAccountDeleted={onAccountDeleted}
            onSyncNow={onSyncNow}
          />
        </Section>
        {account && (
          <Section title="Team spaces" note="Share one set of tasks with other people. Owners invite with a code. Editors can change tasks. Uploaders can only add files. Viewers can only read.">
            <SpacePanel state={state} account={account} activeSpace={activeSpace} onSwitchSpace={onSwitchSpace} onNotice={onNotice} />
          </Section>
        )}
        {account && (
          <Section title="AI access (MCP)" note="Connect AI apps and agents to your Nudge tasks. Create a token, then add the server URL in your AI app.">
            <McpPanel />
          </Section>
        )}
        <Section title="App" note="Install Nudge on this device: it opens in its own window and works offline.">
          <InstallRow />
        </Section>
        <Group title="Workspace" />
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
        <Section title="Templates" note="Save a task as a template from the task drawer.">
          {(state.templates ?? []).length > 0 ? (
            <ul className="divide-y divide-line rounded-[16px] border border-line">
              {(state.templates ?? []).map((tpl) => (
                <li key={tpl.id} className="flex min-h-[44px] items-center justify-between gap-2 pr-1 pl-4">
                  <span className="min-w-0 truncate text-[14px] text-ink">{tpl.name}</span>
                  <IconButton label={`Delete template ${tpl.name}`} onClick={() => actions.removeTemplate(tpl.id)}>
                    <Trash2 size={16} />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No templates yet.</p>
          )}
        </Section>
        <Section title="Custom fields" note="Add your own fields, such as a number, a date or a checkbox. They show in each task's drawer.">
          <FieldManager state={state} actions={actions} />
        </Section>
        <Section title="Automations" note="Make Nudge change a task for you when it is created or completed.">
          <RuleManager state={state} actions={actions} />
        </Section>
        <Group title="Security" />
        <Section title="App lock" note="Ask for a PIN when Nudge opens on this device.">
          <LockPanel state={state} actions={actions} onLockNow={onLockNow} />
        </Section>
        <Section title="Audit log" note="A recent record of changes made in Nudge.">
          <AuditPanel state={state} actions={actions} />
        </Section>
        <Section title="Dashboard" note="A quick look at your tasks.">
          <StatsPanel tasks={state.tasks} />
        </Section>
        <Group title="Data and privacy" />
        <Section title="Data" note={COPY.importHelp}>
          <DataTools state={state} photo={background.photo} onImported={onImported} onNotice={onNotice} />
        </Section>
        <Section title="Data retention" note="Choose an age, then clean up old completed tasks. Keeping them is the default.">
          <RetentionPanel state={state} actions={actions} onNotice={onNotice} />
        </Section>
        <Section title="Privacy and storage" note="What Nudge keeps on this device.">
          <StoragePanel state={state} />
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

function FieldManager({ state, actions }: { state: State; actions: Actions }) {
  const [name, setName] = useState('')
  const [type, setType] = useState<'text' | 'number' | 'date' | 'checkbox'>('text')
  const fields = state.fields ?? []
  const add = () => {
    const n = name.trim()
    if (!n) return
    actions.addField({ name: n.slice(0, 30), type })
    setName('')
  }
  return (
    <div>
      {fields.length > 0 ? (
        <ul className="divide-y divide-line rounded-[16px] border border-line">
          {fields.map((f) => (
            <li key={f.id} className="flex min-h-[44px] items-center justify-between gap-2 pr-1 pl-4">
              <span className="min-w-0 truncate text-[14px] text-ink">{f.name}</span>
              <span className="text-[12px] text-muted capitalize">{f.type}</span>
              <IconButton label={`Delete field ${f.name}`} onClick={() => actions.removeField(f.id)}>
                <Trash2 size={16} />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No custom fields yet.</p>
      )}
      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <TextInput size="sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Field name" aria-label="New field name" maxLength={30} />
        <select
          aria-label="Field type"
          value={type}
          onChange={(e) => setType(e.target.value as typeof type)}
          className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
        >
          <option value="text">Text</option>
          <option value="number">Number</option>
          <option value="date">Date</option>
          <option value="checkbox">Checkbox</option>
        </select>
        <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0">
          Add field
        </Button>
      </form>
    </div>
  )
}

const RULE_ACTIONS: { id: 'addTag' | 'moveList' | 'star' | 'archive' | 'dueToday' | 'dueTomorrow'; label: string }[] = [
  { id: 'addTag', label: 'Add tag' },
  { id: 'moveList', label: 'Move to list' },
  { id: 'star', label: 'Star' },
  { id: 'archive', label: 'Archive' },
  { id: 'dueToday', label: 'Set due today' },
  { id: 'dueTomorrow', label: 'Set due tomorrow' },
]

function RuleManager({ state, actions }: { state: State; actions: Actions }) {
  const [trigger, setTrigger] = useState<'create' | 'complete' | 'move'>('complete')
  const [action, setAction] = useState<'addTag' | 'moveList' | 'star' | 'archive' | 'dueToday' | 'dueTomorrow'>('archive')
  const [value, setValue] = useState('')
  const rules = state.rules ?? []
  const needsValue = action === 'addTag' || action === 'moveList'
  const canAdd = !needsValue || action === 'moveList' || (action === 'addTag' && !!value)
  const describe = (r: { trigger: string; action: string; value: string }) => {
    const when = r.trigger === 'create' ? 'When created' : r.trigger === 'move' ? 'When moved to another list' : 'When completed'
    const what =
      r.action === 'addTag'
        ? `add tag #${state.tags.find((t) => t.id === r.value)?.name ?? '?'}`
        : r.action === 'moveList'
          ? `move to ${r.value ? (state.lists.find((l) => l.id === r.value)?.name ?? '?') : 'Inbox'}`
          : r.action === 'star'
            ? 'star it'
            : r.action === 'archive'
              ? 'archive it'
              : r.action === 'dueToday'
                ? 'set due today'
                : 'set due tomorrow'
    return `${when}: ${what}`
  }
  return (
    <div>
      {rules.length > 0 ? (
        <ul className="divide-y divide-line rounded-[16px] border border-line">
          {rules.map((r) => (
            <li key={r.id} className="flex min-h-[44px] items-center justify-between gap-2 pr-1 pl-4">
              <span className="min-w-0 truncate text-[14px] text-ink">{describe(r)}</span>
              <IconButton label={`Delete automation ${describe(r)}`} onClick={() => actions.removeRule(r.id)}>
                <Trash2 size={16} />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No automations yet.</p>
      )}
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!canAdd) return
          actions.addRule({ trigger, action, value: needsValue ? value : '' })
          setValue('')
        }}
      >
        <select
          aria-label="Automation trigger"
          value={trigger}
          onChange={(e) => setTrigger(e.target.value as 'create' | 'complete' | 'move')}
          className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
        >
          <option value="complete">When completed</option>
          <option value="create">When created</option>
          <option value="move">When moved to another list</option>
        </select>
        <select
          aria-label="Automation action"
          value={action}
          onChange={(e) => {
            setAction(e.target.value as typeof action)
            setValue('')
          }}
          className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
        >
          {RULE_ACTIONS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        {action === 'addTag' && (
          <select
            aria-label="Tag to add"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
          >
            <option value="">Pick a tag</option>
            {state.tags.map((t) => (
              <option key={t.id} value={t.id}>
                #{t.name}
              </option>
            ))}
          </select>
        )}
        {action === 'moveList' && (
          <select
            aria-label="List to move to"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
          >
            <option value="">Inbox</option>
            {state.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0" disabled={!canAdd}>
          Add rule
        </Button>
      </form>
    </div>
  )
}

function SpacePanel({
  state,
  account,
  activeSpace,
  onSwitchSpace,
  onNotice,
}: {
  state: State
  account: AccountUser
  activeSpace: SpaceInfo | null
  onSwitchSpace: (space: SpaceInfo | null) => void
  onNotice: Props['onNotice']
}) {
  const [spaces, setSpaces] = useState<SpaceInfo[]>([])
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [invite, setInvite] = useState<{ spaceId: string; code: string } | null>(null)
  const [roles, setRoles] = useState<Record<string, MemberRole>>({})
  const [members, setMembers] = useState<Record<string, SpaceMember[]>>({})
  const [openMembers, setOpenMembers] = useState<string | null>(null)

  const reload = async () => {
    try {
      setSpaces(await fetchSpaces())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load team spaces.')
    }
  }

  useEffect(() => {
    let alive = true
    fetchSpaces()
      .then((list) => alive && setSpaces(list))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [account.name])

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      {spaces.length > 0 ? (
        <ul className="divide-y divide-line rounded-[16px] border border-line">
          {spaces.map((s) => {
            const active = activeSpace?.id === s.id
            const role = roles[s.id] ?? 'editor'
            return (
              <li key={s.id} className="px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{s.name}</span>
                  <span className="rounded-full bg-inbox/10 px-2 py-0.5 text-[11.5px] font-semibold text-inbox-ink capitalize">{s.role}</span>
                  {active ? (
                    <span className="text-[12px] font-semibold text-success-ink">Open</span>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => onSwitchSpace(s)}>
                      Open
                    </Button>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (openMembers === s.id) return setOpenMembers(null)
                      setOpenMembers(s.id)
                      void run(`members-${s.id}`, async () => {
                        const list = await fetchSpaceMembers(s.id)
                        setMembers((m) => ({ ...m, [s.id]: list }))
                      })
                    }}
                  >
                    {openMembers === s.id ? 'Hide members' : 'Members'}
                  </Button>
                  {s.role === 'owner' && (
                    <>
                      <select
                        aria-label={`Invite role for ${s.name}`}
                        value={role}
                        onChange={(e) => setRoles((r) => ({ ...r, [s.id]: e.target.value === 'viewer' || e.target.value === 'uploader' ? e.target.value : 'editor' }))}
                        className="h-8 rounded-[9px] border border-line bg-field px-2 text-[12.5px] text-ink outline-none"
                      >
                        <option value="editor">Can edit</option>
                        <option value="uploader">Can upload files</option>
                        <option value="viewer">View only</option>
                      </select>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === `invite-${s.id}`}
                        onClick={() =>
                          void run(`invite-${s.id}`, async () => {
                            const inv = await inviteToSpace(s.id, role)
                            setInvite({ spaceId: s.id, code: inv.code })
                          })
                        }
                      >
                        Invite
                      </Button>
                    </>
                  )}
                  {s.role === 'owner' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `delete-${s.id}`}
                      onClick={() =>
                        void run(`delete-${s.id}`, async () => {
                          await deleteTeamSpace(s.id)
                          if (active) onSwitchSpace(null)
                          await reload()
                          onNotice(`Deleted team space “${s.name}”.`)
                        })
                      }
                    >
                      Delete
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `leave-${s.id}`}
                      onClick={() =>
                        void run(`leave-${s.id}`, async () => {
                          await leaveSpace(s.id)
                          if (active) onSwitchSpace(null)
                          await reload()
                          onNotice(`Left team space “${s.name}”.`)
                        })
                      }
                    >
                      Leave
                    </Button>
                  )}
                  {s.role !== 'owner' && (
                    <span className="text-[12px] text-muted">Only the owner can invite people.</span>
                  )}
                </div>
                {openMembers === s.id && members[s.id] && (
                  <ul className="mt-2 divide-y divide-line rounded-[10px] border border-line">
                    {members[s.id].map((m) => (
                      <li key={m.userId} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-[12.5px]">
                        <span className="min-w-0 flex-1 truncate text-ink">{m.name}</span>
                        {s.role === 'owner' && m.role !== 'owner' ? (
                          <>
                            <select
                              aria-label={`Role for ${m.name}`}
                              value={m.role}
                              onChange={(e) => {
                                const next: MemberRole = e.target.value === 'viewer' || e.target.value === 'uploader' ? e.target.value : 'editor'
                                void run(`role-${m.userId}`, async () => {
                                  await setSpaceMemberRole(s.id, m.userId, next)
                                  setMembers((prev) => ({
                                    ...prev,
                                    [s.id]: (prev[s.id] ?? []).map((x) => (x.userId === m.userId ? { ...x, role: next } : x)),
                                  }))
                                })
                              }}
                              className="h-7 rounded-[8px] border border-line bg-field px-1.5 text-[12px] text-ink outline-none"
                            >
                              <option value="editor">Can edit</option>
                              <option value="uploader">Can upload files</option>
                              <option value="viewer">View only</option>
                            </select>
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={busy === `remove-${m.userId}`}
                              onClick={() =>
                                void run(`remove-${m.userId}`, async () => {
                                  await removeSpaceMember(s.id, m.userId)
                                  setMembers((prev) => ({ ...prev, [s.id]: (prev[s.id] ?? []).filter((x) => x.userId !== m.userId) }))
                                })
                              }
                            >
                              Remove
                            </Button>
                          </>
                        ) : (
                          <span className="text-[11.5px] text-muted capitalize">{m.role}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {invite?.spaceId === s.id && (
                  <div className="mt-2 rounded-[10px] border border-line bg-field px-3 py-2 text-[12.5px] text-ink-2">
                    <p>
                      Invite link:{' '}
                      <span className="font-mono break-all text-ink">{inviteLink(invite.code)}</span>{' '}
                      <button
                        type="button"
                        className="font-semibold text-inbox-ink hover:underline"
                        onClick={() => {
                          void navigator.clipboard?.writeText(inviteLink(invite.code)).then(
                            () => onNotice('Invite link copied.'),
                            () => onNotice(`Copy this link: ${inviteLink(invite.code)}`),
                          )
                        }}
                      >
                        Copy link
                      </button>
                    </p>
                    <p className="mt-1">
                      Invite code: <span className="font-mono font-semibold text-ink">{invite.code}</span>{' '}
                      <button
                        type="button"
                        className="font-semibold text-inbox-ink hover:underline"
                        onClick={() => {
                          void navigator.clipboard?.writeText(invite.code).then(
                            () => onNotice('Invite code copied.'),
                            () => onNotice(`Copy this code: ${invite.code}`),
                          )
                        }}
                      >
                        Copy code
                      </button>
                    </p>
                    <span className="mt-1 block text-[11.5px] text-muted">
                      On the web, the link joins the space in one click (after sign-in). In the phone or PC app, send the code too: they enter it under Team spaces. It works for 7 days.
                    </span>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No team spaces yet.</p>
      )}

      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const n = name.trim()
          if (!n) return
          void run('create', async () => {
            await createSpace(n, exportJson(state, null))
            setName('')
            await reload()
            onNotice(`Created team space “${n}” with a copy of your tasks.`)
          })
        }}
      >
        <TextInput size="sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="New team space name" aria-label="New team space name" maxLength={60} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0" loading={busy === 'create'}>
          Create
        </Button>
      </form>
      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const c = code.trim()
          if (!c) return
          void run('join', async () => {
            const res = await joinSpace(c)
            setCode('')
            await reload()
            onNotice(`Joined team space “${res.space.name}” (${res.space.role}). Press Open to use it.`)
          })
        }}
      >
        <TextInput size="sm" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Invite code" aria-label="Invite code" maxLength={40} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0" loading={busy === 'join'}>
          Join
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13px] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

function RetentionPanel({ state, actions, onNotice }: { state: State; actions: Actions; onNotice: Props['onNotice'] }) {
  const days = state.prefs.retentionDays
  const stale = staleCompleted(state.tasks, days)
  return (
    <div className="rounded-[16px] border border-line px-4 py-3">
      <label className="flex flex-wrap items-center gap-2 text-[13.5px] text-ink">
        <span className="font-medium">Keep completed tasks for</span>
        <select
          aria-label="Keep completed tasks for"
          value={days}
          onChange={(e) => actions.setPrefs({ retentionDays: Number(e.target.value) })}
          className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
        >
          <option value={0}>Forever</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
        </select>
      </label>
      <p className="mt-2 text-[13px] leading-snug text-muted">
        {days === 0
          ? 'Old completed tasks stay in Archive and Completed until you delete them.'
          : stale.length > 0
            ? `${stale.length} completed ${stale.length === 1 ? 'task is' : 'tasks are'} older than ${days} days.`
            : `No completed tasks are older than ${days} days.`}
      </p>
      {days > 0 && stale.length > 0 && (
        <Button
          size="sm"
          variant="secondary"
          className="mt-2"
          onClick={() => {
            const ids = stale.map((t) => t.id)
            actions.removeTasks(ids)
            onNotice(`Deleted ${ids.length} old completed ${ids.length === 1 ? 'task' : 'tasks'}`, () => actions.restoreTasks(stale))
          }}
        >
          Clean up now
        </Button>
      )}
    </div>
  )
}

function StoragePanel({ state }: { state: State }) {
  const s = storageSummary(state)
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(bytes > 10 * 1024 ? 0 : 1)} KB`
  const rows: [string, string][] = [
    ['Tasks', String(s.tasks)],
    ['Lists', String(s.lists)],
    ['Tags', String(s.tags)],
    ['Templates', String(s.templates)],
    ['Attachments', kb(s.attachments)],
    ['Saved on this device', kb(s.bytes)],
  ]
  return (
    <dl className="divide-y divide-line rounded-[16px] border border-line">
      {rows.map(([label, value]) => (
        <div key={label} className="flex min-h-[40px] items-center justify-between gap-3 px-4 text-[13.5px]">
          <dt className="text-ink-2">{label}</dt>
          <dd className="font-semibold text-ink tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function LockPanel({ state, actions, onLockNow }: { state: State; actions: Actions; onLockNow: () => void }) {
  const pinHash = state.security?.pinHash ?? null
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      setPin('')
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rounded-[16px] border border-line px-4 py-3">
      {pinHash ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[14px] font-semibold text-ink">PIN lock is on</p>
            <Button size="sm" variant="secondary" onClick={onLockNow}>
              Lock now
            </Button>
          </div>
          <form
            className="mt-2 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void run(async () => {
                if (!/^\d{4,8}$/.test(pin)) return setError('Use 4 to 8 digits.')
                if ((await hashPin(pin)) !== pinHash) return setError('That PIN is not right.')
                actions.setPin(null)
              })
            }}
          >
            <TextInput
              size="sm"
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))
                setError(null)
              }}
              placeholder="Enter PIN to turn off"
              aria-label="PIN to turn off app lock"
            />
            <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0" loading={busy}>
              Turn off
            </Button>
          </form>
        </>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              if (!/^\d{4,8}$/.test(pin)) return setError('Use 4 to 8 digits.')
              actions.setPin(await hashPin(pin))
            })
          }}
        >
          <TextInput
            size="sm"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))
              setError(null)
            }}
            placeholder="New PIN (4 to 8 digits)"
            aria-label="New PIN"
          />
          <Button type="submit" size="sm" variant="secondary" className="!h-9 shrink-0" loading={busy}>
            Turn on
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-[13px] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

function AuditPanel({ state, actions }: { state: State; actions: Actions }) {
  const entries = [...(state.audit ?? [])].slice(-40).reverse()
  if (!entries.length) {
    return <p className="rounded-[16px] border border-dashed border-line-strong px-4 py-3 text-[14px] text-muted">No changes recorded yet.</p>
  }
  const fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <div>
      <ul className="max-h-[240px] divide-y divide-line overflow-y-auto rounded-[16px] border border-line">
        {entries.map((e) => (
          <li key={e.id} className="flex min-h-[38px] items-center justify-between gap-3 px-4 py-1.5 text-[13px]">
            <span className="min-w-0 truncate text-ink-2">{e.text}</span>
            <span className="shrink-0 text-[11.5px] text-muted">{fmt.format(e.at)}</span>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => actions.clearAudit()}>
        Clear log
      </Button>
    </div>
  )
}

function StatsPanel({ tasks }: { tasks: Task[] }) {
  const s = taskStats(tasks)
  const items = [
    { label: 'Open', value: s.open },
    { label: 'Done', value: s.done },
    { label: 'Overdue', value: s.overdue },
    { label: 'Done in 7 days', value: s.doneWeek },
  ]
  const week = completionByDay(tasks, 7)
  const peak = Math.max(1, ...week.map((d) => d.count))
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((it) => (
          <div key={it.label} className="rounded-[14px] border border-line px-4 py-3">
            <p className="text-[22px] leading-none font-semibold text-ink tabular-nums">{it.value}</p>
            <p className="mt-1 text-[12.5px] text-muted">{it.label}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-[14px] border border-line px-4 py-3">
        <p className="text-[12.5px] font-semibold text-ink-2">Completed in the last 7 days</p>
        <div className="mt-2 flex h-[72px] items-end gap-2" role="img" aria-label="Completed tasks per day for the last 7 days">
          {week.map((d) => (
            <div key={d.key} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span className="text-[11px] text-muted tabular-nums">{d.count}</span>
              <div
                className="w-full max-w-[28px] rounded-t-[4px] bg-inbox"
                style={{ height: `${Math.max(3, Math.round((d.count / peak) * 48))}px`, opacity: d.count ? 1 : 0.25 }}
              />
              <span className="text-[10.5px] text-muted">{d.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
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
      <p className="mt-4 text-[13px] font-semibold text-ink-2">Sort tasks</p>
      <div className="mt-1.5">
        <SegmentedControl
          label="Sort tasks"
          value={state.prefs.sort}
          options={[
            { id: 'smart', label: 'Due date' },
            { id: 'priority', label: 'Priority' },
            { id: 'title', label: 'Title' },
          ]}
          onChange={(value) => value && actions.setPrefs({ sort: value === 'priority' || value === 'title' ? value : 'smart' })}
        />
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

function Group({ title }: { title: string }) {
  return (
    <div className="mt-7 mb-1 flex items-center gap-2">
      <h3 className="text-[12px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
      <span className="h-px flex-1 bg-line" aria-hidden />
    </div>
  )
}

function Section({ title, note, children, open = false }: { title: string; note?: string; children: ReactNode; open?: boolean }) {
  const [shown, setShown] = useState(open)
  return (
    <section className="border-b border-line">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setShown((v) => !v)}
        className="flex w-full items-center gap-2 py-3.5 text-left"
      >
        <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-ink">{title}</span>
        <ChevronDown size={16} className={`shrink-0 text-muted transition-transform ${shown ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {shown && (
        <div className="pb-4">
          {note && <p className="mb-2.5 text-[13px] leading-snug text-muted">{note}</p>}
          {children}
        </div>
      )}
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
        <Button
          variant="secondary"
          onClick={() => {
            saveCsv(state)
            onNotice(`Exported ${state.tasks.length} ${state.tasks.length === 1 ? 'task' : 'tasks'} as CSV`)
          }}
        >
          <Download size={16} /> Export CSV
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

function McpPanel() {
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const url = typeof location !== 'undefined' ? `${location.origin}/api/mcp` : 'https://tasky-ovgbgk.freebuff.site/api/mcp'
  return (
    <div className="text-[13.5px] text-ink-2">
      <p>
        MCP server URL: <code className="rounded bg-field px-1.5 py-0.5 text-[12.5px] break-all text-ink">{url}</code>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          type="button"
          loading={busy}
          onClick={() => {
            setBusy(true)
            setError(null)
            createMcpToken()
              .then((r) => setToken(r.token))
              .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not create a token.'))
              .finally(() => setBusy(false))
          }}
        >
          {token ? 'Create another token' : 'Create MCP token'}
        </Button>
        {token && (
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(token).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              })
            }}
          >
            {copied ? 'Copied' : 'Copy token'}
          </Button>
        )}
      </div>
      {token && (
        <input
          readOnly
          aria-label="MCP token"
          value={token}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-2 h-9 w-full rounded-[10px] border border-line bg-field px-2.5 font-mono text-[12px] text-ink outline-none"
        />
      )}
      {token && <p className="mt-1 text-[12px] text-muted">Copy the token now. It is shown once. Tools: list, get, create, update, complete and delete tasks; list lists and team spaces; import a Drive file to a task.</p>}
      {error && <p role="alert" className="mt-1 text-[12.5px] text-danger-ink">{error}</p>}
    </div>
  )
}
