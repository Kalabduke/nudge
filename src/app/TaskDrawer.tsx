import { Archive, Bell, BellOff, Bookmark, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Copy, Download, Inbox, Link2, Lock, MoreHorizontal, Paperclip, Plus, Repeat2, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'

import { Button } from '../components/Button'
import { Checkbox } from '../components/Checkbox'
import { DatePicker } from '../components/DatePicker'
import { Drawer } from '../components/Drawer'
import { DueBadge } from '../components/DueBadge'
import { IconButton } from '../components/IconButton'
import { MenuItem, MenuLabel, MenuSeparator } from '../components/Menu'
import { Popover } from '../components/Popover'
import { PRIORITY_COLOR } from '../components/PriorityFlag'
import { SegmentedControl } from '../components/SegmentedControl'
import { StarButton } from '../components/StarButton'
import { TagChip } from '../components/TagChip'
import { TextArea } from '../components/TextField'
import { toneSolid } from '../components/tones'
import { COPY, PRIORITIES, type Priority } from '../data'
import { fromKey, longLabel, monthGrid, shortLabel, toKey, todayKey } from '../lib/dates'
import { formatEthiopian } from '../lib/ethiopian'
import { enablePush } from '../lib/push'
import { askNotificationPermission, canNotify, DEFAULT_REMINDER_DELAY, isNativeApp, reminderLabel } from '../lib/reminders'
import { usePrefs } from './prefs'
import { RepeatPicker, repeatLabel } from './RepeatPicker'
import { Subtasks } from './Subtasks'
import { TagPicker } from './TagPicker'
import { LIST_ICONS } from './listIcons'
import { MAX_ATTACHMENT_BYTES, meName, nextDue, uid, type CustomField, type Tag, type Task, type TaskAttachment, type TaskList } from './store'
import { deleteAttachment, deleteRemoteAttachment, fetchAttachmentUrl, getAttachment, importDriveAttachment, INLINE_ATTACHMENT_LIMIT, putAttachment, uploadAttachment } from '../lib/attachments'
import { fetchSpaceMembers, fetchSpaces, getToken, type SpaceInfo } from '../lib/account'
import { askAi, type AiMode } from '../lib/ai'

type Props = {
  task: Task | null
  tasks: Task[]
  lists: TaskList[]
  tags: Tag[]
  fields?: CustomField[]
  onClose: () => void
  onUpdate: (id: string, patch: Partial<Task>) => void
  onToggle: (id: string) => void
  onRemove: (id: string) => void
  onCreateTag: (name: string) => Tag
  onSaveTemplate: (task: Task, name: string) => void
  onDuplicate: (task: Task) => void
  /** Active team space, so uploaded files are visible to its members. */
  spaceId?: string | null
  /** Move the task to a team space, or back to private when null. */
  onTeamChange?: (taskId: string, teamId: string | null) => void
  /** Can edit the task's title, notes and fields. */
  canEditTask?: boolean
  /** Can accept or decline suggested changes. */
  canApprove?: boolean
  /** Is the current user the owner of this team space. */
  isOwner?: boolean
}

const created = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Task details: title, star, due, repeat, priority, list, tags, subtasks, notes, complete and delete. */
export function TaskDrawer({ task, ...rest }: Props) {
  // Keep the last task around so the sheet can animate out with content.
  const last = useRef<Task | null>(null)
  if (task) last.current = task
  const t = task ?? last.current

  return (
    <Drawer open={!!task} onClose={rest.onClose} label="Task details">
      {t && <DrawerBody key={t.id} task={t} {...rest} />}
    </Drawer>
  )
}

type Picking = 'date' | 'list' | 'blocked' | 'repeat' | 'tags' | 'remind' | null

function DrawerBody({ task, tasks, lists, tags, fields = [], onClose, onUpdate, onToggle, onRemove, onCreateTag, onSaveTemplate, onDuplicate, spaceId = null, onTeamChange, canEditTask = true, canApprove = true, isOwner = true }: Props & { task: Task }) {
  const [title, setTitle] = useState(task.title)
  const [savedTpl, setSavedTpl] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLButtonElement>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [linkDraft, setLinkDraft] = useState('')
  const [attachError, setAttachError] = useState<string | null>(null)
  const [assigneeDraft, setAssigneeDraft] = useState('')
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [suggestTitle, setSuggestTitle] = useState(task.title)
  const [suggestNotes, setSuggestNotes] = useState(task.notes)
  const [spaces, setSpaces] = useState<SpaceInfo[]>([])
  const [people, setPeople] = useState<string[]>([])
  useEffect(() => {
    if (!getToken()) return
    let alive = true
    fetchSpaces().then((list) => alive && setSpaces(list)).catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  // Assignees come from the chosen team. With no team, names come from every team.
  useEffect(() => {
    if (!getToken()) return
    let alive = true
    const load = async () => {
      try {
        const ids = task.teamId ? [task.teamId] : spaces.map((s) => s.id)
        const lists = await Promise.all(ids.map((id) => fetchSpaceMembers(id).catch(() => [])))
        const names = [...new Set(lists.flat().map((m) => m.name).filter(Boolean))]
        if (alive) setPeople(names)
      } catch {
        if (alive) setPeople([])
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [task.teamId, spaces])
  const team = spaces.find((s) => s.id === task.teamId) ?? null
  const [attachBusy, setAttachBusy] = useState(false)
  const attachRef = useRef<HTMLInputElement>(null)
  const [aiBusy, setAiBusy] = useState<AiMode | null>(null)
  const [aiKind, setAiKind] = useState<AiMode>('summary')
  const [aiResult, setAiResult] = useState('')
  const [aiError, setAiError] = useState<string | null>(null)
  const runAi = (mode: AiMode) => {
    setAiBusy(mode)
    setAiKind(mode)
    setAiError(null)
    setAiResult('')
    askAi(mode, task.title, task.notes)
      .then(setAiResult)
      .catch((e) => setAiError(e instanceof Error ? e.message : 'The AI service did not answer.'))
      .finally(() => setAiBusy(null))
  }
  const applyAi = () => {
    if (!aiResult) return
    if (aiKind === 'summary') update({ notes: task.notes.trim() ? `${task.notes}\n\n${aiResult}` : aiResult })
    else if (aiKind === 'rewrite') {
      const nextTitle = aiResult.split('\n')[0].trim().slice(0, 200)
      if (nextTitle) {
        setTitle(nextTitle)
        update({ title: nextTitle })
      }
    } else if (aiKind === 'subtasks') {
      const lines = aiResult
        .split('\n')
        .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 8)
      if (lines.length) update({ subtasks: [...task.subtasks, ...lines.map((t) => ({ id: uid(), title: t.slice(0, 200), done: false }))] })
    }
    setAiResult('')
  }
  const { calendar } = usePrefs()
  const dateText = (key: string) => (calendar === 'ethiopic' ? formatEthiopian(key) : longLabel(key))
  const [picking, setPicking] = useState<Picking>(null)
  const [confirming, setConfirming] = useState(false)
  const refs = {
    date: useRef<HTMLButtonElement>(null),
    list: useRef<HTMLButtonElement>(null),
    blocked: useRef<HTMLButtonElement>(null),
    repeat: useRef<HTMLButtonElement>(null),
    tags: useRef<HTMLButtonElement>(null),
    remind: useRef<HTMLButtonElement>(null),
  }
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const list = lists.find((l) => l.id === task.listId)
  const ListIcon = list ? LIST_ICONS[list.icon].icon : Inbox
  const blockers = task.blockedBy.map((id) => tasks.find((x) => x.id === id)).filter((x): x is Task => !!x)
  const candidates = tasks.filter((x) => x.id !== task.id && (!x.done || task.blockedBy.includes(x.id)))
  const update = (patch: Partial<Task>) => onUpdate(task.id, patch)
  const toggle = (p: Exclude<Picking, null>) => setPicking(picking === p ? null : p)
  const taskTags = task.tags.map((id) => tags.find((t) => t.id === id)).filter((t): t is Tag => !!t)

  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [title])

  const commitTitle = () => {
    const next = title.trim()
    if (next && next !== task.title) update({ title: next })
    else setTitle(task.title)
  }

  const addComment = () => {
    const text = commentDraft.trim()
    if (!text) return
    update({ comments: [...task.comments, { id: uid(), text: text.slice(0, 500), at: Date.now() }] })
    setCommentDraft('')
  }

  const addAttachment = (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError('File is larger than 30 MB.')
      return
    }
    if (task.attachments.length >= 5) {
      setAttachError('A task can have up to 5 files.')
      return
    }
    const name = file.name.slice(0, 120)
    const type = (file.type || 'application/octet-stream').slice(0, 100)
    if (getToken()) {
      // Signed in: put the file on the server so other devices and team members get it.
      setAttachBusy(true)
      uploadAttachment(file, spaceId)
        .then((remote) => {
          update({
            attachments: [...task.attachments, { id: remote.id, name, type, data: '', size: file.size, remote: true }],
          })
          setAttachError(null)
        })
        .catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'Could not upload that file.'))
        .finally(() => setAttachBusy(false))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const data = typeof reader.result === 'string' ? reader.result : ''
      if (!/^data:[\w.+-]+\/[\w.+-]+(;[\w=.-]+)*,/i.test(data)) {
        setAttachError('Could not read that file.')
        return
      }
      const id = uid()
      const base: TaskAttachment = { id, name, type, data: '', size: file.size }
      const save = (stored: TaskAttachment) => {
        update({ attachments: [...task.attachments, stored] })
        setAttachError(null)
      }
      if (data.length > INLINE_ATTACHMENT_LIMIT) {
        // Big files stay on this device; the task JSON keeps only the name and size.
        putAttachment(id, data)
          .then(() => save(base))
          .catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'Could not save that file on this device.'))
      } else {
        save({ ...base, data })
      }
    }
    reader.onerror = () => setAttachError('Could not read that file.')
    reader.readAsDataURL(file)
  }

  const addLink = () => {
    const raw = linkDraft.trim()
    if (!raw) return
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    update({ links: [...task.links, url] })
    setLinkDraft('')
  }

  return (
    <>
      <header className="flex items-center justify-between px-5 pt-4 pb-2">
        <span className="text-[13px] font-semibold text-muted">{task.done ? 'Completed' : 'Task'}</span>
        <div className="flex items-center gap-1">
          <IconButton label="AI tools" onClick={() => document.getElementById('task-ai')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
            <Sparkles size={17} />
          </IconButton>
          <IconButton ref={menuRef} label="More actions" active={menuOpen} aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <MoreHorizontal size={18} />
          </IconButton>
          <Popover open={menuOpen} onClose={() => setMenuOpen(false)} anchorRef={menuRef} align="end" width={240} label="Task actions">
            <MenuItem
              icon={Copy}
              label="Duplicate"
              onClick={() => {
                setMenuOpen(false)
                onDuplicate(task)
              }}
            />
            <MenuItem
              icon={Bookmark}
              label={savedTpl ? 'Template saved' : 'Save as template'}
              onClick={() => {
                setMenuOpen(false)
                onSaveTemplate(task, task.title)
                setSavedTpl(true)
                window.setTimeout(() => setSavedTpl(false), 1500)
              }}
            />
            <MenuItem
              icon={Clock}
              label="Page history"
              onClick={() => {
                setMenuOpen(false)
                document.getElementById('task-history')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }}
            />
            <MenuSeparator />
            <MenuItem
              icon={task.archived ? RotateCcw : Archive}
              label={task.archived ? 'Restore from archive' : 'Archive'}
              onClick={() => {
                setMenuOpen(false)
                update({ archived: !task.archived })
                onClose()
              }}
            />
            <MenuSeparator />
            {confirming ? (
              <div className="flex flex-wrap items-center gap-1.5 px-1.5 py-1">
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
                <Button size="sm" variant="destructive" onClick={() => onRemove(task.id)} data-autofocus>
                  Delete task
                </Button>
              </div>
            ) : (
              <MenuItem icon={Trash2} danger label="Delete" onClick={() => setConfirming(true)} />
            )}
          </Popover>
          <IconButton label="Close" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-5 pb-6">
        <div className="flex items-start gap-3 pt-1">
          <div className="pt-[7px]">
            <Checkbox checked={task.done} onChange={() => onToggle(task.id)} label={task.done ? 'Mark as not done' : 'Mark as done'} size={24} />
          </div>
          <textarea
            ref={titleRef}
            value={title}
            rows={1}
            onChange={(e) => setTitle(e.target.value.replace(/\n/g, ''))}
            disabled={!canEditTask}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.blur()
              }
            }}
            aria-label="Title"
            maxLength={200}
            className={`min-w-0 flex-1 resize-none rounded-[8px] bg-transparent text-[22px] leading-[1.3] font-semibold outline-none focus-visible:shadow-[0_0_0_2px_rgb(31_124_246/0.35)] ${task.done ? 'text-muted line-through' : 'text-ink'}`}
          />
          <StarButton starred={task.starred} onToggle={() => update({ starred: !task.starred })} size={22} className="mt-0.5" />
        </div>

        <dl className="mt-5 divide-y divide-line rounded-[16px] border border-line">
          <Field label="Due">
            <FieldButton ref={refs.date} onClick={() => toggle('date')} expanded={picking === 'date'} disabled={!isOwner}>
              {task.due ? (
                <>
                  <DueBadge due={task.due} done={task.done} />
                  <span className="font-medium text-muted max-[380px]:hidden">{dateText(task.due)}</span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-muted">
                  <CalendarDays size={15} /> Add date
                </span>
              )}
            </FieldButton>
            <Popover open={picking === 'date'} onClose={() => setPicking(null)} anchorRef={refs.date} label="Due date">
              <DatePicker
                value={task.due}
                onChange={(v) => {
                  if (isOwner) {
                    update({ due: v, ...(v ? {} : { repeat: null }) })
                  } else if (canEditTask) {
                    // Editor: create a suggestion
                    update({ suggestions: [...(task.suggestions ?? []), { id: uid(), author: meName(), title: task.title, notes: task.notes, due: v, createdAt: Date.now() }] })
                  }
                  setPicking(null)
                }}
              />
            </Popover>
          </Field>

          <Field label="Repeat">
            <FieldButton ref={refs.repeat} onClick={() => toggle('repeat')} expanded={picking === 'repeat'} disabled={!isOwner}>
              <Repeat2 size={15} className={task.repeat ? 'text-upcoming' : 'text-muted'} aria-hidden />
              <span className={task.repeat ? 'text-ink' : 'text-muted'}>{task.repeat ? repeatLabel(task.repeat) : 'Never'}</span>
              <ChevronDown size={15} className="text-muted" aria-hidden />
            </FieldButton>
            <Popover open={picking === 'repeat'} onClose={() => setPicking(null)} anchorRef={refs.repeat} label="Repeat" width={260}>
              <RepeatPicker
                value={task.repeat}
                onChange={(r) => {
                  // A repeating task needs an anchor date: default to today.
                  update({ repeat: r, ...(r && !task.due ? { due: todayKey() } : {}) })
                  setPicking(null)
                }}
              />
            </Popover>
          </Field>
          {task.repeat && !task.done && (
            <div className="flex items-center gap-1 px-4 py-2 text-[12.5px] text-muted">
              <dt>Next after this one:</dt>
              <dd className="font-semibold">{shortLabel(nextDue(task))}</dd>
            </div>
          )}

          <Field label="Remind">
            <FieldButton ref={refs.remind} onClick={() => toggle('remind')} expanded={picking === 'remind'}>
              {(isOwner ? task.remindAt : (task.personalReminders?.[meName()] ?? null)) ? (
                <Bell size={15} className="text-today" aria-hidden />
              ) : (
                <BellOff size={15} className="text-muted" aria-hidden />
              )}
              <span className={(isOwner ? task.remindAt : (task.personalReminders?.[meName()] ?? null)) ? 'text-ink' : 'text-muted'}>
                {(isOwner ? task.remindAt : (task.personalReminders?.[meName()] ?? null))
                  ? reminderLabel(isOwner ? task.remindAt! : (task.personalReminders?.[meName()] ?? 0))
                  : 'No reminder'}
              </span>
              <ChevronDown size={15} className="text-muted" aria-hidden />
            </FieldButton>
            <Popover open={picking === 'remind'} onClose={() => setPicking(null)} anchorRef={refs.remind} width={280} label="Reminder">
              <ReminderPicker
                value={isOwner ? task.remindAt : (task.personalReminders?.[meName()] ?? null)}
                due={task.due}
                onChange={(v) => {
                  if (isOwner) {
                    update({ remindAt: v })
                  } else {
                    // Personal reminder: only this user sees it.
                    const next = { ...(task.personalReminders ?? {}) }
                    if (v === null) delete next[meName()]
                    else next[meName()] = v
                    update({ personalReminders: next })
                  }
                  setPicking(null)
                }}
              />
            </Popover>
          </Field>

          <Field label="Priority">
            <SegmentedControl
              variant="solid"
              clearable={false}
              label="Priority"
              value={task.priority}
              onChange={(p) => {
                if (isOwner) update({ priority: p as Priority })
                else if (!canEditTask) return
                else {
                  // Editor: create a suggestion instead of applying directly
                  update({ suggestions: [...(task.suggestions ?? []), { id: uid(), author: meName(), title: task.title, notes: task.notes, priority: p as Priority, createdAt: Date.now() }] })
                }
              }}
              className="w-[236px] max-w-full"
              options={PRIORITIES.map((p) => ({
                id: p.id,
                label: p.short,
                icon: p.id ? <span className="size-2 rounded-full" style={{ background: PRIORITY_COLOR[p.id] }} /> : undefined,
              }))}
            />
          </Field>

          <Field label="List">
            <FieldButton ref={refs.list} onClick={() => toggle('list')} expanded={picking === 'list'}>
              <ListIcon size={15} style={{ color: list ? toneSolid(list.tone) : 'var(--color-inbox)' }} aria-hidden />
              <span className="text-ink">{list?.name ?? 'Inbox'}</span>
              <ChevronDown size={15} className="text-muted" aria-hidden />
            </FieldButton>
            <Popover open={picking === 'list'} onClose={() => setPicking(null)} anchorRef={refs.list} width={240} label="Move to list">
              <ul className="flex flex-col">
                {[null, ...lists].map((l) => {
                  const Icon = l ? LIST_ICONS[l.icon].icon : Inbox
                  return (
                    <li key={l?.id ?? 'inbox'}>
                      <MenuItem
                        leading={<Icon size={16} style={{ color: l ? toneSolid(l.tone) : 'var(--color-inbox)' }} aria-hidden />}
                        label={l?.name ?? 'Inbox'}
                        selected={(l?.id ?? null) === task.listId}
                        aria-current={(l?.id ?? null) === task.listId || undefined}
                        onClick={() => {
                          update({ listId: l?.id ?? null })
                          setPicking(null)
                        }}
                      />
                    </li>
                  )
                })}
                {lists.length === 0 && (
                  <li>
                    <MenuLabel>Create lists from the sidebar.</MenuLabel>
                  </li>
                )}
              </ul>
            </Popover>
          </Field>

          <Field label="Blocked by">
            <FieldButton ref={refs.blocked} onClick={() => toggle('blocked')} expanded={picking === 'blocked'}>
              <Lock size={15} className={blockers.length ? 'text-rose' : 'text-muted'} aria-hidden />
              <span className={`max-w-[180px] truncate ${blockers.length ? 'text-ink' : 'text-muted'}`}>
                {blockers.length ? blockers.map((b) => b.title).join(', ') : 'Nothing'}
              </span>
              <ChevronDown size={15} className="text-muted" aria-hidden />
            </FieldButton>
            <Popover open={picking === 'blocked'} onClose={() => setPicking(null)} anchorRef={refs.blocked} width={260} label="Blocked by">
              <ul className="flex max-h-[260px] flex-col overflow-y-auto">
                {candidates.map((c) => {
                  const on = task.blockedBy.includes(c.id)
                  return (
                    <li key={c.id}>
                      <MenuItem
                        leading={
                          <span
                            className={`grid size-4 place-items-center rounded-[4px] border ${
                              on ? 'border-inbox bg-inbox' : 'border-line-strong'
                            }`}
                          >
                            {on && <span className="size-2 rounded-[2px] bg-white" />}
                          </span>
                        }
                        label={c.title}
                        selected={on}
                        onClick={() =>
                          update({ blockedBy: on ? task.blockedBy.filter((x) => x !== c.id) : [...task.blockedBy, c.id] })
                        }
                      />
                    </li>
                  )
                })}
                {candidates.length === 0 && (
                  <li>
                    <MenuLabel>No other open tasks.</MenuLabel>
                  </li>
                )}
              </ul>
            </Popover>
          </Field>

          <div className="flex min-h-[52px] flex-wrap items-center gap-1.5 py-2 pr-2 pl-4">
            <dt className="mr-auto text-[14px] text-muted">Tags</dt>
            <dd className="flex flex-wrap items-center justify-end gap-1.5">
              {taskTags.map((t) => (
                <TagChip key={t.id} name={t.name} tone={t.tone} onRemove={() => update({ tags: task.tags.filter((x) => x !== t.id) })} />
              ))}
              <IconButton ref={refs.tags} label="Add tag" active={picking === 'tags'} onClick={() => toggle('tags')} aria-expanded={picking === 'tags'}>
                <Plus size={16} />
              </IconButton>
              <Popover open={picking === 'tags'} onClose={() => setPicking(null)} anchorRef={refs.tags} width={250} label="Tags">
                <TagPicker
                  tags={tags}
                  selected={task.tags}
                  onToggle={(id) => update({ tags: task.tags.includes(id) ? task.tags.filter((x) => x !== id) : [...task.tags, id] })}
                  onCreate={(name) => {
                    const tag = onCreateTag(name)
                    update({ tags: [...task.tags, tag.id] })
                  }}
                />
              </Popover>
            </dd>
          </div>
        </dl>

        <section className="mt-5">
          <h3 className="text-[14px] font-semibold text-ink">Team</h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={task.teamId ?? ''}
              onChange={(e) => {
                const id = e.target.value || null
                const nextTeam = spaces.find((s) => s.id === id) ?? null
                if (isOwner) {
                  if (onTeamChange) onTeamChange(task.id, id)
                  else update({ teamId: id, ...(nextTeam ? { assignees: [] } : {}) })
                } else if (canEditTask) {
                  // Editor: create a suggestion
                  update({ suggestions: [...(task.suggestions ?? []), { id: uid(), author: meName(), title: task.title, notes: task.notes, teamId: id, createdAt: Date.now() }] })
                }
              }}
              disabled={!isOwner && !canEditTask}
              aria-label="Team that can see this task"
              className="h-9 max-w-full rounded-[10px] border border-line bg-field px-2.5 text-[13.5px] font-medium text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox disabled:opacity-50"
            >
              <option value="">Only me</option>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {team && <span className="rounded-full bg-inbox/12 px-2 py-0.5 text-[12px] font-medium text-inbox-ink capitalize">{team.role}</span>}
          </div>
          <p className="mt-1.5 text-[12.5px] leading-snug text-muted">
            {team
              ? `Team set to ${team.name}. Assignees come from this team. To share tasks with the whole team, work inside that team space.`
              : 'Private: only you can see this task. Assignee names do not share it.'}
          </p>
        </section>

        {isOwner ? (
          <section className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">Assignees</h3>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {task.assignees.map((name) => (
                <span key={name} className="inline-flex items-center gap-1 rounded-full bg-inbox/12 py-0.5 pr-1 pl-2.5 text-[12.5px] font-medium text-inbox-ink">
                  {name}
                  <IconButton label={`Remove ${name}`} size="sm" onClick={() => update({ assignees: task.assignees.filter((x) => x !== name) })}>
                    <X size={12} />
                  </IconButton>
                </span>
              ))}
              <form
                className="inline-flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  const name = assigneeDraft.trim().slice(0, 40)
                  if (!name || task.assignees.includes(name) || task.assignees.length >= 10) return
                  update({ assignees: [...task.assignees, name] })
                  setAssigneeDraft('')
                }}
              >
                <input
                  value={assigneeDraft}
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  placeholder={team ? 'Add a teammate' : 'Add a name'}
                  aria-label="Add assignee"
                  list="assignee-people"
                  className="h-7 w-[130px] rounded-full border border-line bg-field px-2.5 text-[12.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
                />
                <datalist id="assignee-people">
                  {people
                    .filter((name) => !task.assignees.includes(name))
                    .map((name) => (
                      <option key={name} value={name} />
                    ))}
                </datalist>
                <IconButton label="Add assignee" size="sm" type="submit">
                  <Plus size={14} />
                </IconButton>
              </form>
            </div>
          </section>
        ) : (
          <div className="mt-5">
            <span className="text-[12px] text-muted">{task.assignees.length > 0 ? `Assigned to ${task.assignees.join(', ')}` : 'No assignee'}</span>
          </div>
        )}

        {isOwner && (
          <section className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">Shared with</h3>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {task.sharedWith.map((name) => (
                <span key={name} className="inline-flex items-center gap-1 rounded-full bg-inbox/12 py-0.5 pr-1 pl-2.5 text-[12.5px] font-medium text-inbox-ink">
                  {name}
                  <IconButton label={`Remove ${name}`} size="sm" onClick={() => update({ sharedWith: task.sharedWith.filter((x) => x !== name) })}>
                    <X size={12} />
                  </IconButton>
                </span>
              ))}
              <form
                className="inline-flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  const name = assigneeDraft.trim().slice(0, 40)
                  if (!name || task.sharedWith.includes(name) || task.sharedWith.length >= 50) return
                  update({ sharedWith: [...task.sharedWith, name] })
                  setAssigneeDraft('')
                }}
              >
                <input
                  value={assigneeDraft}
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  placeholder="Add a person"
                  aria-label="Share with"
                  className="h-7 w-[130px] rounded-full border border-line bg-field px-2.5 text-[12.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
                />
                <IconButton label="Share with person" size="sm" type="submit">
                  <Plus size={14} />
                </IconButton>
              </form>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-snug text-muted">
              Shared users can view this task. Their edits need your approval.
            </p>
          </section>
        )}

        <Subtasks items={task.subtasks} onChange={(subtasks) => update({ subtasks })} />
        {task.subtasks.length > 0 && (
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/35" aria-hidden>
              <div
                className="h-full rounded-full bg-inbox transition-[width]"
                style={{ width: `${Math.round((task.subtasks.filter((s) => s.done).length / task.subtasks.length) * 100)}%` }}
              />
            </div>
            <span className="shrink-0 text-[12px] text-muted tabular-nums">
              {task.subtasks.filter((s) => s.done).length}/{task.subtasks.length} done
            </span>
          </div>
        )}
        {tasks.some((other) => other.id !== task.id && other.subtasks.length > 0) && (
          <select
            aria-label="Copy checklist from another task"
            value=""
            onChange={(e) => {
              const src = tasks.find((x) => x.id === e.target.value)
              if (!src || task.subtasks.length >= 100) return
              update({ subtasks: [...task.subtasks, ...src.subtasks.map((s) => ({ id: uid(), title: s.title, done: false }))].slice(0, 100) })
            }}
            className="mt-2 h-8 max-w-full rounded-[10px] border border-line bg-field px-2 text-[12.5px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-inbox"
          >
            <option value="">Copy checklist from another task…</option>
            {tasks.filter((other) => other.id !== task.id && other.subtasks.length > 0).map((other) => (
              <option key={other.id} value={other.id}>
                {other.title} ({other.subtasks.length})
              </option>
            ))}
          </select>
        )}

        <section id="task-ai" className="mt-5">
          <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
            <Sparkles size={15} aria-hidden /> AI
          </h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" type="button" loading={aiBusy === 'summary'} disabled={aiBusy !== null} onClick={() => runAi('summary')}>
              Summarize notes
            </Button>
            <Button size="sm" variant="secondary" type="button" loading={aiBusy === 'subtasks'} disabled={aiBusy !== null} onClick={() => runAi('subtasks')}>
              Suggest subtasks
            </Button>
            <Button size="sm" variant="secondary" type="button" loading={aiBusy === 'rewrite'} disabled={aiBusy !== null} onClick={() => runAi('rewrite')}>
              Rewrite title
            </Button>
          </div>
          {aiError && (
            <p role="alert" className="mt-2 rounded-[12px] bg-danger/8 px-3 py-2 text-[13px] text-danger-ink">
              {aiError}
            </p>
          )}
          {aiResult && (
            <div className="mt-2 rounded-[12px] border border-line bg-field px-3 py-2">
              <p className="text-[13.5px] whitespace-pre-wrap text-ink">{aiResult}</p>
              <div className="mt-2 flex gap-1.5">
                <Button size="sm" variant="primary" type="button" onClick={applyAi}>
                  {aiKind === 'summary' ? 'Add to notes' : aiKind === 'rewrite' ? 'Use title' : 'Add subtasks'}
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => setAiResult('')}>
                  Discard
                </Button>
              </div>
            </div>
          )}
        </section>

        {fields.length > 0 && (
          <section className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">Details</h3>
            <div className="mt-2 flex flex-col gap-2">
              {fields.map((f) => {
                const val = task.custom[f.id]
                const set = (v: string | number | boolean | null) => {
                  const custom = { ...task.custom }
                  if (v === null || v === '') delete custom[f.id]
                  else custom[f.id] = v
                  update({ custom })
                }
                const cls =
                  'min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 py-2 text-[13.5px] text-ink outline-none focus-visible:shadow-[0_0_0_2px_rgb(31_124_246/0.35)]'
                return (
                  <label key={f.id} className="flex items-center gap-2">
                    <span className="w-[110px] shrink-0 truncate text-[13px] font-medium text-ink-2">{f.name}</span>
                    {f.type === 'checkbox' ? (
                      <input type="checkbox" checked={val === true} onChange={(e) => set(e.target.checked)} className="size-4 accent-[var(--accent)]" />
                    ) : f.type === 'date' ? (
                      <input type="date" value={typeof val === 'string' ? val : ''} onChange={(e) => set(e.target.value || null)} className={cls} />
                    ) : f.type === 'number' ? (
                      <input
                        type="number"
                        value={typeof val === 'number' ? String(val) : ''}
                        onChange={(e) => {
                          const n = e.target.value === '' ? null : Number(e.target.value)
                          set(n === null || !Number.isFinite(n) ? null : n)
                        }}
                        className={cls}
                      />
                    ) : (
                      <input type="text" value={typeof val === 'string' ? val : ''} maxLength={500} onChange={(e) => set(e.target.value)} className={cls} />
                    )}
                  </label>
                )
              })}
            </div>
          </section>
        )}

        <section className="mt-5">
          <h3 className="text-[14px] font-semibold text-ink">Links</h3>
          {task.links.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {task.links.map((url) => (
                <li key={url} className="flex items-center gap-2 rounded-[12px] border border-line px-3 py-2">
                  <Link2 size={15} className="shrink-0 text-muted" aria-hidden />
                  <a href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-inbox-ink hover:underline">
                    {url}
                  </a>
                  <IconButton label={`Remove link ${url}`} size="sm" onClick={() => update({ links: task.links.filter((x) => x !== url) })}>
                    <X size={14} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-2">
            <input
              value={linkDraft}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addLink()
                }
              }}
              placeholder="Add a link"
              aria-label="Add a link"
              className="min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 py-2 text-[13.5px] text-ink outline-none focus-visible:shadow-[0_0_0_2px_rgb(31_124_246/0.35)]"
            />
            <Button size="sm" variant="secondary" type="button" onClick={addLink}>
              Add
            </Button>
          </div>
        </section>

        <section className="mt-5">
          <h3 className="text-[14px] font-semibold text-ink">Attachments</h3>
          {task.attachments.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {task.attachments.map((a) => (
                <AttachmentRow
                  key={a.id}
                  attachment={a}
                  onRemove={() => {
                    if (!isOwner) return
                    if (a.remote) void deleteRemoteAttachment(a.id)
                    else void deleteAttachment(a.id)
                    update({ attachments: task.attachments.filter((x) => x.id !== a.id) })
                  }}
                />
              ))}
            </ul>
          )}
          <div className="mt-2">
            <input
              ref={attachRef}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label="Attach a file"
              onChange={(e) => {
                addAttachment(e.target.files?.[0])
                e.currentTarget.value = ''
              }}
            />
            <Button size="sm" variant="secondary" type="button" disabled={attachBusy || !canEditTask} onClick={() => attachRef.current?.click()}>
              <Paperclip size={15} /> {attachBusy ? 'Uploading…' : 'Add file'}
            </Button>
            {getToken() && (
              <Button
                size="sm"
                variant="secondary"
                type="button"
                className="ml-1.5"
                disabled={attachBusy}
                onClick={() => {
                  const url = window.prompt('Paste a Google Drive file link. Set sharing to "Anyone with the link".')
                  if (!url) return
                  setAttachBusy(true)
                  importDriveAttachment(url.trim(), spaceId)
                    .then((file) => {
                      update({
                        attachments: [...task.attachments, { id: file.id, name: file.name, type: file.type, data: '', size: file.size, remote: true }],
                      })
                      setAttachError(null)
                    })
                    .catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'Could not import that Drive file.'))
                    .finally(() => setAttachBusy(false))
                }}
              >
                <Download size={15} /> Drive
              </Button>
            )}
            <span className="ml-2 text-[12px] text-muted">
              Any file type, up to 30 MB each, 5 files.{' '}
              {getToken()
                ? spaceId
                  ? 'Files upload to the team space for all members.'
                  : 'Files upload to your account and sync to your devices.'
                : 'Sign in to share files with your devices and team members.'}
            </span>
          </div>
          {attachError && (
            <p role="alert" className="mt-1.5 text-[13px] text-danger-ink">
              {attachError}
            </p>
          )}
        </section>

        <section className="mt-5">
          <h3 className="text-[14px] font-semibold text-ink">Comments</h3>
          {task.comments.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {task.comments.map((c) => (
                <li key={c.id} className="rounded-[12px] border border-line px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-[13.5px] whitespace-pre-wrap text-ink">{c.text}</p>
                    <IconButton label="Delete comment" size="sm" onClick={() => update({ comments: task.comments.filter((x) => x.id !== c.id) })}>
                      <X size={14} />
                    </IconButton>
                  </div>
                  <span className="mt-1 block text-[11.5px] text-muted">{created.format(c.at)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-2">
            <input
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addComment()
                }
              }}
              placeholder="Add a comment"
              aria-label="Add a comment"
              className="min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 py-2 text-[13.5px] text-ink outline-none focus-visible:shadow-[0_0_0_2px_rgb(31_124_246/0.35)]"
            />
            <Button size="sm" variant="secondary" type="button" onClick={addComment}>
              Add
            </Button>
          </div>
        </section>

        {task.activity.length > 0 && (
          <section id="task-history" className="mt-5">
            <h3 className="text-[14px] font-semibold text-ink">History</h3>
            <ul className="mt-2 flex flex-col gap-1">
              {[...task.activity].reverse().map((a) => (
                <li key={a.id} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                  <span className="min-w-0 truncate text-ink-2">{a.text}</span>
                  <span className="shrink-0 text-muted">{created.format(a.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(task.suggestions?.length ?? 0) > 0 && (
          <section className="mt-5 rounded-[14px] border border-line bg-field p-3">
            <h3 className="text-[13px] font-semibold text-ink">Suggested changes</h3>
            <ul className="mt-2 space-y-2">
              {(task.suggestions ?? []).map((sug) => (
                <li key={sug.id} className="rounded-[10px] border border-line-strong bg-surface p-2.5">
                  <p className="text-[12px] font-medium text-muted">From {sug.author}</p>
                  {sug.title && sug.title !== task.title && <p className="mt-1 text-[13px] text-ink">Title: {sug.title}</p>}
                  {sug.notes && sug.notes !== task.notes && <p className="mt-1 whitespace-pre-wrap text-[13px] text-ink">{sug.notes}</p>}
                  {sug.priority && sug.priority !== task.priority && <p className="mt-1 text-[13px] text-ink">Priority: {sug.priority}</p>}
                  {sug.due !== undefined && sug.due !== task.due && <p className="mt-1 text-[13px] text-ink">Due: {sug.due ?? 'none'}</p>}
                  {sug.repeat !== undefined && sug.repeat !== task.repeat && <p className="mt-1 text-[13px] text-ink">Repeat: {sug.repeat ? String(sug.repeat) : 'none'}</p>}
                  {sug.teamId !== undefined && sug.teamId !== task.teamId && <p className="mt-1 text-[13px] text-ink">Team: {sug.teamId ?? 'private'}</p>}
                  {canApprove && (
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" onClick={() => update({
                        title: sug.title || task.title,
                        notes: sug.notes || task.notes,
                        ...(sug.priority ? { priority: sug.priority as any } : {}),
                        ...(sug.due !== undefined ? { due: sug.due } : {}),
                        ...(sug.repeat !== undefined ? { repeat: sug.repeat } : {}),
                        ...(sug.teamId !== undefined ? { teamId: sug.teamId } : {}),
                        ...(sug.assignees ? { assignees: sug.assignees } : {}),
                        ...(sug.sharedWith ? { sharedWith: sug.sharedWith } : {}),
                        suggestions: (task.suggestions ?? []).filter((x) => x.id !== sug.id)
                      })}>Accept</Button>
                      <Button size="sm" variant="ghost" onClick={() => update({ suggestions: (task.suggestions ?? []).filter((x) => x.id !== sug.id) })}>Decline</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {!canEditTask && (
          <div className="mt-4">
            <Button size="sm" variant="secondary" onClick={() => setSuggestOpen((v) => !v)}>
              {suggestOpen ? 'Cancel suggestion' : 'Suggest a change'}
            </Button>
            {suggestOpen && (
              <div className="mt-2 space-y-2">
                <input value={suggestTitle} onChange={(e) => setSuggestTitle(e.target.value)} placeholder="Suggested title" className="h-9 w-full rounded-[10px] border border-line bg-field px-3 text-[13.5px] text-ink" />
                <TextArea value={suggestNotes} onChange={(e) => setSuggestNotes(e.target.value)} placeholder="Suggested notes" rows={4} />
                <Button size="sm" onClick={() => { update({ suggestions: [...(task.suggestions ?? []), { id: uid(), author: meName(), title: suggestTitle.trim(), notes: suggestNotes.trim(), createdAt: Date.now() }] }); setSuggestOpen(false) }}>Send suggestion</Button>
              </div>
            )}
          </div>
        )}

        <label className="mt-5 block">
          <span className="sr-only">Notes</span>
          <TextArea value={task.notes} onChange={(e) => update({ notes: e.target.value })} placeholder={COPY.notesPlaceholder} rows={7} disabled={!canEditTask} />
        </label>
      </div>

      <footer className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
        <span className="truncate text-[12.5px] text-muted">Created {created.format(task.createdAt)}</span>
      </footer>
    </>
  )
}

function AttachmentRow({ attachment: a, onRemove }: { attachment: TaskAttachment; onRemove: () => void }) {
  const [data, setData] = useState<string | null>(a.data || null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    if (a.data) {
      setData(a.data)
      return
    }
    let alive = true
    let objectUrl: string | null = null
    const load = a.remote ? fetchAttachmentUrl(a.id) : getAttachment(a.id)
    void load.then((found) => {
      if (!alive) {
        if (found && a.remote) URL.revokeObjectURL(found)
        return
      }
      if (found) {
        if (a.remote) objectUrl = found
        setData(found)
      } else setMissing(true)
    })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [a.id, a.data, a.remote])

  return (
    <li className="flex items-center gap-2 rounded-[12px] border border-line px-3 py-2">
      {data && a.type.startsWith('image/') ? (
        <img src={data} alt={a.name} className="size-9 shrink-0 rounded-[6px] object-cover" />
      ) : (
        <Paperclip size={15} className="shrink-0 text-muted" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink">
        {a.name}
        {missing && (
          <span className="ml-1.5 text-[11.5px] font-normal text-muted">
            {a.remote ? 'could not load' : 'not on this device'}
          </span>
        )}
      </span>
      {data && (
        <a
          href={data}
          download={a.name}
          aria-label={`Download ${a.name}`}
          className="grid size-7 place-items-center rounded-full text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-inbox"
        >
          <Download size={15} />
        </a>
      )}
      <IconButton label={`Remove file ${a.name}`} size="sm" onClick={onRemove}>
        <X size={14} />
      </IconButton>
    </li>
  )
}

function tomorrowAt9(): number {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.getTime()
}

const MINUTE = 60 * 1000
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Turn typed text into a valid hour or minute. Empty text keeps the old
 * number. A number that is too big wraps: 75 minutes becomes 15. Any
 * other good number comes back as a plain number; the box shows the
 * padded form only when the user finished.
 */
function parseTimeText(raw: string, max: number, fallback: number): number {
  const digits = raw.replace(/\D/g, '').slice(0, 2)
  if (digits === '') return fallback
  const n = Number(digits)
  return n > max ? n % (max + 1) : n
}

/**
 * The time a brand-new reminder starts at: five minutes from now, on the task's
 * due day when the task has one.
 */
function defaultReminder(due: string | null): { day: string; hours: number; minutes: number } {
  const now = Date.now() + DEFAULT_REMINDER_DELAY
  const time = new Date(now)
  return { day: due ?? toKey(time), hours: time.getHours(), minutes: time.getMinutes() }
}

/**
 * One part of the time. While you type, the box shows exactly your
 * digits: `3` stays `3`, never `03`. The number is cleaned and padded
 * only when you finish: you leave the box, or you tap Set reminder.
 * The arrows step by one.
 */
function TimeStepper({
  text,
  max,
  label,
  fallback,
  onText,
  onCommit,
}: {
  // The exact text in the box. It lives in ReminderPicker, so tapping
  // Set reminder can read what you typed even if the box never blurred.
  text: string
  max: number
  label: string
  // The last finished number, used if the box is left empty.
  fallback: number
  onText: (text: string) => void
  // Called with the clean number when the user finishes this box.
  onCommit: (value: number) => void
}) {
  const wrap = (n: number) => (n + max + 1) % (max + 1)
  // The committed number this box should step from.
  const base = parseTimeText(text, max, fallback)

  /** Finish this box: clean the number, pad it, and tell the parent. */
  const finish = () => {
    const clean = parseTimeText(text, max, fallback)
    onText(pad(clean))
    onCommit(clean)
  }

  // Typing two digits sets the time at once; the arrows still step by one.

  return (
    <div className="flex flex-col items-center">
      <IconButton
        label={`${label} up`}
        size="sm"
        className="text-ink-2"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const next = wrap(base + 1)
          onText(pad(next))
          onCommit(next)
        }}
      >
        <ChevronUp size={18} strokeWidth={2.4} />
      </IconButton>
      <input
        value={text}
        aria-label={label}
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onText(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        className="w-[56px] rounded-[8px] bg-transparent py-0.5 text-center text-[22px] leading-tight font-semibold tabular-nums text-ink outline-none transition-shadow focus:bg-paper focus:shadow-[0_0_0_2px_rgb(31_124_246/0.4)]"
      />
      <IconButton
        label={`${label} down`}
        size="sm"
        className="text-ink-2"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const next = wrap(base - 1)
          onText(pad(next))
          onCommit(next)
        }}
      >
        <ChevronDown size={18} strokeWidth={2.4} />
      </IconButton>
    </div>
  )
}

/** Quick moments, a calendar and a time, or no reminder. */
function ReminderPicker({ value, due, onChange }: { value: number | null; due: string | null; onChange: (value: number | null) => void }) {
  const initial = value !== null ? (() => {
    const d = new Date(value)
    return { day: toKey(d), hours: d.getHours(), minutes: d.getMinutes() }
  })() : defaultReminder(due)
  const [day, setDay] = useState(initial.day)
  const [hours, setHours] = useState(initial.hours)
  const [minutes, setMinutes] = useState(initial.minutes)
  // The hour box shows a 12-hour clock, and AM/PM sits beside it. Tasks still
  // store a 24-hour time underneath.
  const [meridiem, setMeridiem] = useState<'AM' | 'PM'>(initial.hours >= 12 ? 'PM' : 'AM')
  // The exact text in the boxes. `3` stays `3` while you type; it is
  // cleaned only on finish, or here when you tap Set reminder.
  const [hourText, setHourText] = useState(() => pad(initial.hours % 12 || 12))
  const [minuteText, setMinuteText] = useState(() => pad(initial.minutes))
  const [month, setMonth] = useState(() => fromKey(initial.day))
  const [allowed, setAllowed] = useState(() => canNotify())
  const canAsk = !isNativeApp() && typeof Notification !== 'undefined'
  const today = todayKey()

  const apply = (at: number | null) => {
    if (at !== null) askNotificationPermission()
    onChange(at)
  }

  const commit = () => {
    // Clean whatever is in the boxes right now, without a blur. Tapping
    // Set reminder with `3` in a box sets 03, and with `75` wraps to 15.
    const shown = parseTimeText(hourText, 12, hours % 12 || 12)
    const hour12 = shown === 0 ? 12 : shown
    const h = (hour12 % 12) + (meridiem === 'PM' ? 12 : 0)
    const m = parseTimeText(minuteText, 59, minutes)
    setHours(h)
    setMinutes(m)
    setHourText(pad(hour12))
    setMinuteText(pad(m))
    const date = fromKey(day)
    date.setHours(h, m, 0, 0)
    apply(date.getTime())
  }

  const presets = [
    { label: 'In 5 min', at: Date.now() + 5 * MINUTE },
    { label: 'In 30 min', at: Date.now() + 30 * MINUTE },
    { label: 'In 1 hour', at: Date.now() + 60 * MINUTE },
    { label: 'Tomorrow 9:00 AM', at: tomorrowAt9() },
  ]
  const days = monthGrid(month)

  return (
    <div className="text-ink">
      <div className="mt-0.5 mb-1.5 flex items-center justify-center gap-2 rounded-[14px] border border-line bg-field py-0.5" role="group" aria-label="Reminder time">
        <Clock size={16} className="mr-1 text-muted" aria-hidden />
        <TimeStepper text={hourText} fallback={hours % 12 || 12} max={12} label="Hour" onText={setHourText} onCommit={(h) => setHours((h % 12) + (meridiem === 'PM' ? 12 : 0))} />
        <span className="text-[20px] font-semibold text-ink-2">:</span>
        <TimeStepper text={minuteText} fallback={minutes} max={59} label="Minute" onText={setMinuteText} onCommit={setMinutes} />
        <div className="ml-1 flex flex-col gap-0.5 rounded-[9px] bg-paper p-0.5" role="group" aria-label="AM or PM">
          {(['AM', 'PM'] as const).map((part) => (
            <button
              key={part}
              type="button"
              aria-pressed={meridiem === part}
              onClick={() => {
                setMeridiem(part)
                setHours((parseTimeText(hourText, 12, hours % 12 || 12) % 12) + (part === 'PM' ? 12 : 0))
              }}
              className={`rounded-[7px] px-2 py-0.5 text-[12px] font-semibold transition-colors ${
                meridiem === part ? 'bg-inbox-ink text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {part}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 px-1 pb-1.5">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => apply(p.at)}
            className="rounded-full bg-hover px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-2 transition-colors hover:bg-inbox/10 hover:text-inbox-ink"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="px-1">
        <div className="mb-1 flex items-center justify-between">
          <span className="pl-1 text-[13px] font-semibold">{monthName.format(month)}</span>
          <div className="flex">
            <IconButton size="sm" label="Previous month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
              <ChevronLeft size={16} />
            </IconButton>
            <IconButton size="sm" label="Next month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>
              <ChevronRight size={16} />
            </IconButton>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">
          {WEEKDAYS.map((d, i) => (
            <span key={i} className="py-1">
              {d}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {days.map((d) => {
            const key = toKey(d)
            const selected = key === day
            const isToday = key === today
            const inMonth = d.getMonth() === month.getMonth()
            return (
              <button
                key={key}
                type="button"
                onClick={() => setDay(key)}
                aria-label={longLabel(key)}
                aria-pressed={selected}
                className={`mx-auto grid size-8 place-items-center rounded-full text-[13px] tabular-nums transition-[background-color,color,transform] duration-150 active:scale-90 ${
                  selected
                    ? 'bg-inbox-ink font-semibold text-white shadow-[0_2px_8px_-2px_rgb(16_24_40/0.4)]'
                    : isToday
                      ? 'font-bold text-inbox-ink ring-1 ring-inbox/30 hover:bg-inbox/10'
                      : inMonth
                        ? 'text-ink-2 hover:bg-hover'
                        : 'text-muted hover:bg-hover'
                }`}
              >
                {d.getDate()}
              </button>
            )
          })}
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2">
        {value !== null && (
          <Button size="sm" variant="ghost" onClick={() => apply(null)}>
            <BellOff size={14} /> Remove
          </Button>
        )}
        <Button size="sm" variant="primary" className="ml-auto" onClick={commit}>
          <Bell size={14} /> Set reminder
        </Button>
      </div>

      {canAsk && !allowed && (
        <>
          <button
            type="button"
            onClick={() => {
              void enablePush().then(setAllowed)
            }}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-inbox px-2.5 py-2 text-[13.5px] font-semibold text-white transition-colors hover:bg-inbox-ink"
          >
            <Bell size={14} aria-hidden /> Allow notifications
          </button>
          <p className="mt-1.5 px-1 text-[12px] leading-snug text-muted">Nudge shows reminders in the app until this device allows notifications.</p>
        </>
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-3 py-1.5 pr-2 pl-4">
      <dt className="shrink-0 text-[14px] text-muted">{label}</dt>
      <dd className="flex min-w-0 items-center">{children}</dd>
    </div>
  )
}

const FieldButton = ({
  ref,
  onClick,
  expanded,
  disabled,
  children,
}: {
  ref: Ref<HTMLButtonElement>
  onClick: () => void
  expanded: boolean
  disabled?: boolean
  children: ReactNode
}) => (
  <button
    ref={ref}
    type="button"
    onClick={onClick}
    aria-expanded={expanded}
    disabled={disabled}
    className="hit-40 flex h-9 min-w-0 items-center gap-2 rounded-[10px] px-2.5 text-[14px] font-medium transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-inbox disabled:opacity-50 disabled:cursor-not-allowed"
  >
    {children}
  </button>
)
