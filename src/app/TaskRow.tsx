import { Bell, CalendarDays, Lock, Repeat2 } from 'lucide-react'
import { useRef, useState } from 'react'

import { Checkbox } from '../components/Checkbox'
import { DatePicker } from '../components/DatePicker'
import { DueBadge } from '../components/DueBadge'
import { IconButton } from '../components/IconButton'
import { Popover } from '../components/Popover'
import { PriorityFlag } from '../components/PriorityFlag'
import { ProgressRing } from '../components/ProgressRing'
import { StarButton } from '../components/StarButton'
import { TagChip } from '../components/TagChip'
import { toneSolid } from '../components/tones'
import { todayKey } from '../lib/dates'
import { reminderLabel } from '../lib/reminders'
import { repeatLabel } from './RepeatPicker'
import { useDrag } from './dnd'
import { taskScheduleKey, type Tag, type Task, type TaskList } from './store'

type Props = {
  task: Task
  /** True while the completion animation plays, before the task moves. */
  completing: boolean
  /** Selected for bulk actions. */
  selected?: boolean
  /** Blocked by an open task: shows a lock. */
  blocked?: boolean
  /** The reminder just came due: the row glows once or twice. */
  flash?: boolean
  /** The task just moved here: the row lands with a short highlight. */
  arrive?: boolean
  list?: TaskList
  tags: Tag[]
  onToggle: () => void
  onStar: () => void
  onDue: (due: string | null) => void
  onOpen: () => void
  onSelect?: (shiftKey: boolean) => void
  onRemove?: () => void
  /** Alt+↑ / Alt+↓ reorder from the keyboard. */
  onMove?: (dir: -1 | 1) => void
}

const MAX_TAGS = 2

/**
 * A white pill row: checkbox, title, meta (subtask ring, tags, list, repeat,
 * flag, date), star and a hover date button. The title is the row's button
 * and stretches over the whole pill, so the row is one click target without
 * nesting interactive elements.
 */
export function TaskRow({ task, completing, selected, blocked, flash, arrive, list, tags, onToggle, onStar, onDue, onOpen, onSelect, onRemove, onMove }: Props) {
  const done = task.done || completing
  const [picking, setPicking] = useState(false)
  const calRef = useRef<HTMLButtonElement>(null)
  const { drag, onPointerDown } = useDrag()
  const dragging = drag?.task.id === task.id
  const dropPlace = drag?.target?.kind === 'row' && drag.target.id === task.id ? drag.target.place : null

  const taskTags = task.tags.map((id) => tags.find((t) => t.id === id)).filter((t): t is Tag => !!t)
  const subDone = task.subtasks.filter((s) => s.done).length
  const displayDue = task.due ?? (!done && task.remindAt !== null ? taskScheduleKey(task) : null)

  return (
    <div
      data-drop-row={task.done ? undefined : task.id}
      data-flash={flash ? 'true' : undefined}
      data-arrive={arrive ? 'true' : undefined}
      onPointerDown={(e) => onPointerDown(e, task)}
      className={`glass row-hover-lift group relative flex min-h-[45px] items-center gap-[12px] rounded-full py-[6px] pr-[12px] pl-[15px] transition-[transform,box-shadow,opacity] duration-200 [-webkit-touch-callout:none] hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.95),inset_0_0_0_0.5px_rgb(255_255_255/0.75),0_0_0_0.5px_rgb(16_24_40/0.08),0_14px_32px_-16px_rgb(16_24_40/0.5)] active:translate-y-0 active:scale-[0.995] ${
        task.done ? 'bg-paper/55' : ''
      } ${selected ? 'ring-2 ring-inbox' : ''} ${dragging ? 'opacity-40' : ''}`}
    >
      {dropPlace && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-5 h-[3px] rounded-full bg-inbox shadow-[0_0_0_2px_rgb(255_255_255/0.9)] ${
            dropPlace === 'before' ? '-top-[5px]' : '-bottom-[5px]'
          }`}
        />
      )}

      <span data-no-drag className="relative z-10 grid">
        <Checkbox checked={done} onChange={onToggle} label={done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`} />
      </span>

      <button
        type="button"
        onClick={(e) => {
          if ((e.shiftKey || e.metaKey || e.ctrlKey) && onSelect) {
            e.preventDefault()
            onSelect(e.shiftKey)
            return
          }
          onOpen()
        }}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault()
            onToggle()
          } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && onMove && !task.done) {
            e.preventDefault()
            onMove(e.key === 'ArrowUp' ? -1 : 1)
          } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
            const k = e.key.toLowerCase()
            if (k === 's') {
              e.preventDefault()
              onStar()
            } else if (k === 't' && !task.done) {
              e.preventDefault()
              onDue(todayKey())
            } else if ((e.key === 'Backspace' || e.key === 'Delete') && onRemove) {
              e.preventDefault()
              onRemove()
            }
          }
        }}
        data-focus-key={`task-${task.id}`}
        aria-keyshortcuts="Space Alt+ArrowUp Alt+ArrowDown s t Delete"
        aria-description="Enter opens details, Space completes, s stars, t moves to today, Delete removes, Alt plus arrow keys reorder"
        className="flex min-w-0 flex-1 items-center text-left outline-none before:absolute before:inset-0 before:rounded-full before:transition-shadow focus-visible:before:shadow-[0_0_0_2px_var(--color-inbox)]"
      >
        <span
          data-done={done}
          className={`strike min-w-0 truncate pl-[3px] text-[16px] leading-[1.35] ${done ? 'text-muted' : 'text-ink'}`}
        >
          {task.title}
        </span>
        {task.done && <span className="sr-only"> (completed)</span>}
      </button>

      {/* Meta: never interactive, so pointer events fall through to the title button. */}
      <span className="pointer-events-none relative flex shrink-0 items-center gap-2.5 empty:hidden">
        {task.subtasks.length > 0 && <ProgressRing done={subDone} total={task.subtasks.length} />}
        {taskTags.length > 0 && (
          <span className="hidden items-center gap-1 sm:inline-flex">
            {taskTags.slice(0, MAX_TAGS).map((t) => (
              <TagChip key={t.id} name={t.name} tone={t.tone} />
            ))}
            {taskTags.length > MAX_TAGS && (
              <span className="text-[12px] font-semibold text-muted">+{taskTags.length - MAX_TAGS}</span>
            )}
          </span>
        )}
        {list && (
          <span className="hidden items-center gap-1.5 text-[12.5px] font-semibold text-muted sm:inline-flex">
            <span className="size-2 rounded-full" style={{ background: toneSolid(list.tone) }} />
            {list.name}
          </span>
        )}
        {blocked && !done && (
          <span role="img" aria-label="Blocked by another task" title="Blocked by another task" className="text-rose">
            <Lock size={14} strokeWidth={2.2} aria-hidden />
          </span>
        )}
        {task.remindAt !== null && !done && (
          <span role="img" aria-label={`Reminder ${reminderLabel(task.remindAt)}`} title={`Reminder ${reminderLabel(task.remindAt)}`} className="text-today">
            <Bell size={15} strokeWidth={2.2} aria-hidden />
          </span>
        )}
        {task.repeat && (
          <span role="img" aria-label={repeatLabel(task.repeat)} title={repeatLabel(task.repeat)} className="text-muted">
            <Repeat2 size={15} strokeWidth={2.2} aria-hidden />
          </span>
        )}
        <PriorityFlag priority={task.priority} />
        {displayDue && <DueBadge due={displayDue} done={done} />}
      </span>

      <span data-no-drag className="relative z-10 flex items-center gap-[12px]">
        <StarButton starred={task.starred} onToggle={onStar} size={20} quiet label={task.title} />
        <IconButton
          ref={calRef}
          label={`Set due date for “${task.title}”`}
          active={picking}
          onClick={() => setPicking((p) => !p)}
          className={`!rounded-full ${picking ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'} max-sm:hidden`}
        >
          <CalendarDays size={18} strokeWidth={1.8} />
        </IconButton>
      </span>
      <Popover open={picking} onClose={() => setPicking(false)} anchorRef={calRef} label="Due date">
        <DatePicker
          value={task.due}
          onChange={(v) => {
            onDue(v)
            setPicking(false)
          }}
        />
      </Popover>
    </div>
  )
}
