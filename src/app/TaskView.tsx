import { CalendarCheck2, ChevronDown } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'

import { EmptyState } from '../components/EmptyState'
import { SectionLabel } from '../components/SectionLabel'
import { GROUP_LABELS, type Tone } from '../data'
import { bucketOf, type DateBucket } from '../lib/dates'
import { TaskRow } from './TaskRow'
import { sortTasks, taskScheduleKey, type Tag, type Task, type TaskList, type TaskSort } from './store'

const ORDER: DateBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'none']

export type Empty = { title: string; body: string; tone: Tone; done: boolean }

type Props = {
  open: Task[]
  done: Task[]
  completing: Set<string>
  selectedIds?: Set<string>
  blockedIds?: Set<string>
  sort?: TaskSort
  lists: TaskList[]
  tags: Tag[]
  /** Show the list name on rows (smart lists and search, not inside a list). */
  showList: boolean
  /** A task whose reminder just came due: its row glows. */
  flashId?: string | null
  /** A task that just moved into this place: its row lands with a short highlight. */
  arrivedId?: string | null
  empty: Empty
  onToggle: (task: Task) => void
  onStar: (task: Task) => void
  onDue: (task: Task, due: string | null) => void
  onOpen: (task: Task) => void
  onSelect?: (task: Task, shiftKey: boolean) => void
  onRemove?: (task: Task) => void
  onMove: (task: Task, dir: -1 | 1, siblings: Task[]) => void
  onRescheduleOverdue?: () => void
}

export const rowMotion = {
  initial: { opacity: 0, transform: 'translateY(10px) scale(0.98)' },
  animate: { opacity: 1, transform: 'translateY(0px) scale(1)' },
  exit: {
    opacity: 0,
    transform: 'translateY(-4px) scale(0.97)',
    transition: { duration: 0.16, ease: [0.23, 1, 0.32, 1] as const },
  },
}

/** Group open tasks by due-date (or reminder-date) bucket, sorted by date then manual order. */
export function groupOpen(open: Task[], sort: TaskSort = 'smart') {
  const by = new Map<DateBucket, Task[]>()
  for (const t of open) {
    const b = bucketOf(taskScheduleKey(t))
    by.set(b, [...(by.get(b) ?? []), t])
  }
  return ORDER.filter((b) => by.has(b)).map((b) => ({ bucket: b, tasks: sortTasks(by.get(b)!, sort) }))
}

/** Open tasks grouped by due date, then a collapsible Completed group. */
export function TaskView({
  open,
  done,
  completing,
  selectedIds,
  blockedIds,
  sort = 'smart',
  lists,
  tags,
  showList,
  flashId,
  arrivedId,
  empty,
  onToggle,
  onStar,
  onDue,
  onOpen,
  onSelect,
  onRemove,
  onMove,
  onRescheduleOverdue,
}: Props) {
  const [showDone, setShowDone] = useState(false)
  const mountedAt = useRef(Date.now())

  const groups = useMemo(() => groupOpen(open, sort), [open, sort])
  const doneSorted = useMemo(() => [...done].sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)), [done])

  let index = 0
  const delay = () => {
    const i = Math.min(index++, 6)
    return Date.now() - mountedAt.current < 800 ? 0.06 + i * 0.035 : 0
  }

  const row = (t: Task, siblings: Task[]) => (
    <motion.li
      key={t.id}
      layout="position"
      {...rowMotion}
      transition={{ type: 'spring', stiffness: 420, damping: 34, delay: delay() }}
      className="mb-[7px] list-none"
    >
      <TaskRow
        task={t}
        completing={completing.has(t.id)}
        selected={selectedIds?.has(t.id)}
        blocked={blockedIds?.has(t.id)}
        flash={flashId === t.id}
        arrive={arrivedId === t.id}
        list={showList ? lists.find((l) => l.id === t.listId) : undefined}
        tags={tags}
        onToggle={() => onToggle(t)}
        onStar={() => onStar(t)}
        onDue={(d) => onDue(t, d)}
        onOpen={() => onOpen(t)}
        onSelect={onSelect ? (shiftKey) => onSelect(t, shiftKey) : undefined}
        onRemove={onRemove ? () => onRemove(t) : undefined}
        onMove={(dir) => onMove(t, dir, siblings)}
      />
    </motion.li>
  )

  return (
    <div>
      <AnimatePresence initial={false} mode="popLayout">
        {open.length === 0 && <EmptyState key={`empty-${empty.done}`} title={empty.title} body={empty.body} tone={empty.tone} done={empty.done} />}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {groups.map((g) => (
          <motion.section
            key={g.bucket}
            layout="position"
            aria-label={GROUP_LABELS[g.bucket]}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
          >
            <div className="flex items-center justify-between gap-2">
              <SectionLabel>
                <span className={g.bucket === 'overdue' ? 'text-[#ffd6d6]' : undefined}>{GROUP_LABELS[g.bucket]}</span>
              </SectionLabel>
              {g.bucket === 'overdue' && onRescheduleOverdue && (
                <button
                  type="button"
                  onClick={onRescheduleOverdue}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/18 px-2.5 py-1 text-[12px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/28 focus-visible:outline-2 focus-visible:outline-white"
                >
                  <CalendarCheck2 size={13} aria-hidden /> Move to Today
                </button>
              )}
            </div>
            <ul>
              <AnimatePresence initial={false} mode="popLayout">
                {g.tasks.map((t) => row(t, g.tasks))}
              </AnimatePresence>
            </ul>
          </motion.section>
        ))}
      </AnimatePresence>

      {doneSorted.length > 0 && (
        <motion.section layout="position" animate={{ opacity: 1 }} aria-label="Completed">
          <SectionLabel>
            <button
              type="button"
              onClick={() => setShowDone((s) => !s)}
              aria-expanded={showDone}
              className="hit-40 -mx-1 inline-flex min-h-8 items-center gap-1 rounded-full px-1 transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-white"
            >
              Completed <span className="tabular-nums opacity-80">{doneSorted.length}</span>
              <ChevronDown size={14} strokeWidth={2.4} className={`transition-transform duration-200 ${showDone ? '' : '-rotate-90'}`} />
            </button>
          </SectionLabel>
          <ul>
            <AnimatePresence initial={false} mode="popLayout">
              {showDone && doneSorted.map((t) => row(t, doneSorted))}
            </AnimatePresence>
          </ul>
        </motion.section>
      )}
    </div>
  )
}
