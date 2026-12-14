import { Bell, BellOff, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Inbox, Plus, Repeat2, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'

import { Button } from '../components/Button'
import { Checkbox } from '../components/Checkbox'
import { DatePicker } from '../components/DatePicker'
import { Drawer } from '../components/Drawer'
import { DueBadge } from '../components/DueBadge'
import { IconButton } from '../components/IconButton'
import { MenuItem, MenuLabel } from '../components/Menu'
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
import { nextDue, type Tag, type Task, type TaskList } from './store'

type Props = {
  task: Task | null
  lists: TaskList[]
  tags: Tag[]
  onClose: () => void
  onUpdate: (id: string, patch: Partial<Task>) => void
  onToggle: (id: string) => void
  onRemove: (id: string) => void
  onCreateTag: (name: string) => Tag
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

type Picking = 'date' | 'list' | 'repeat' | 'tags' | 'remind' | null

function DrawerBody({ task, lists, tags, onClose, onUpdate, onToggle, onRemove, onCreateTag }: Props & { task: Task }) {
  const [title, setTitle] = useState(task.title)
  const { calendar } = usePrefs()
  const dateText = (key: string) => (calendar === 'ethiopic' ? formatEthiopian(key) : longLabel(key))
  const [picking, setPicking] = useState<Picking>(null)
  const [confirming, setConfirming] = useState(false)
  const refs = {
    date: useRef<HTMLButtonElement>(null),
    list: useRef<HTMLButtonElement>(null),
    repeat: useRef<HTMLButtonElement>(null),
    tags: useRef<HTMLButtonElement>(null),
    remind: useRef<HTMLButtonElement>(null),
  }
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const list = lists.find((l) => l.id === task.listId)
  const ListIcon = list ? LIST_ICONS[list.icon].icon : Inbox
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

  return (
    <>
      <header className="flex items-center justify-between px-5 pt-4 pb-2">
        <span className="text-[13px] font-semibold text-muted">{task.done ? 'Completed' : 'Task'}</span>
        <IconButton label="Close" onClick={onClose}>
          <X size={18} />
        </IconButton>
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
            <FieldButton ref={refs.date} onClick={() => toggle('date')} expanded={picking === 'date'}>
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
                  update({ due: v, ...(v ? {} : { repeat: null }) })
                  setPicking(null)
                }}
              />
            </Popover>
          </Field>

          <Field label="Repeat">
            <FieldButton ref={refs.repeat} onClick={() => toggle('repeat')} expanded={picking === 'repeat'}>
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
              {task.remindAt ? (
                <Bell size={15} className="text-today" aria-hidden />
              ) : (
                <BellOff size={15} className="text-muted" aria-hidden />
              )}
              <span className={task.remindAt ? 'text-ink' : 'text-muted'}>
                {task.remindAt ? reminderLabel(task.remindAt) : 'No reminder'}
              </span>
              <ChevronDown size={15} className="text-muted" aria-hidden />
            </FieldButton>
            <Popover open={picking === 'remind'} onClose={() => setPicking(null)} anchorRef={refs.remind} width={280} label="Reminder">
              <ReminderPicker
                value={task.remindAt}
                due={task.due}
                onChange={(v) => {
                  update({ remindAt: v })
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
              onChange={(p) => p !== null && update({ priority: p as Priority })}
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

        <Subtasks items={task.subtasks} onChange={(subtasks) => update({ subtasks })} />

        <label className="mt-5 block">
          <span className="sr-only">Notes</span>
          <TextArea value={task.notes} onChange={(e) => update({ notes: e.target.value })} placeholder={COPY.notesPlaceholder} rows={7} />
        </label>
      </div>

      <footer className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
        <span className="text-[12.5px] text-muted">Created {created.format(task.createdAt)}</span>
        {confirming ? (
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="destructive" onClick={() => onRemove(task.id)} data-autofocus>
              Delete task
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="danger" onClick={() => setConfirming(true)}>
            <Trash2 size={15} /> Delete
          </Button>
        )}
      </footer>
    </>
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
  // The exact text in the boxes. `3` stays `3` while you type; it is
  // cleaned only on finish, or here when you tap Set reminder.
  const [hourText, setHourText] = useState(() => pad(initial.hours))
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
    const h = parseTimeText(hourText, 23, hours)
    const m = parseTimeText(minuteText, 59, minutes)
    setHours(h)
    setMinutes(m)
    setHourText(pad(h))
    setMinuteText(pad(m))
    const date = fromKey(day)
    date.setHours(h, m, 0, 0)
    apply(date.getTime())
  }

  const presets = [
    { label: 'In 5 min', at: Date.now() + 5 * MINUTE },
    { label: 'In 30 min', at: Date.now() + 30 * MINUTE },
    { label: 'In 1 hour', at: Date.now() + 60 * MINUTE },
    { label: 'Tomorrow 9:00', at: tomorrowAt9() },
  ]
  const days = monthGrid(month)

  return (
    <div className="text-ink">
      <div className="mt-0.5 mb-1.5 flex items-center justify-center gap-2 rounded-[14px] border border-line bg-field py-0.5" role="group" aria-label="Reminder time">
        <Clock size={16} className="mr-1 text-muted" aria-hidden />
        <TimeStepper text={hourText} fallback={hours} max={23} label="Hour" onText={setHourText} onCommit={setHours} />
        <span className="text-[20px] font-semibold text-ink-2">:</span>
        <TimeStepper text={minuteText} fallback={minutes} max={59} label="Minute" onText={setMinuteText} onCommit={setMinutes} />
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
  children,
}: {
  ref: Ref<HTMLButtonElement>
  onClick: () => void
  expanded: boolean
  children: ReactNode
}) => (
  <button
    ref={ref}
    type="button"
    onClick={onClick}
    aria-expanded={expanded}
    className="hit-40 flex h-9 min-w-0 items-center gap-2 rounded-[10px] px-2.5 text-[14px] font-medium transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-inbox"
  >
    {children}
  </button>
)
