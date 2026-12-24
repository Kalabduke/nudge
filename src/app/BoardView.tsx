import { Check } from 'lucide-react'

import { GROUP_LABELS, type Tone } from '../data'
import type { DateBucket } from '../lib/dates'
import { groupOpen, type Empty } from './TaskView'
import { EmptyState } from '../components/EmptyState'
import type { Task, TaskSort } from './store'

const COLUMNS: DateBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'none']

type Props = {
  open: Task[]
  sort?: TaskSort
  empty: Empty
  blockedIds?: Set<string>
  onToggle: (task: Task) => void
  onOpen: (task: Task) => void
  /** Move a card to another date column (drag and drop). */
  onReschedule?: (task: Task, bucket: DateBucket) => void
}

/** Board: open tasks as cards in date columns. Drag a card to change its due date. */
export function BoardView({ open, sort = 'smart', empty, blockedIds, onToggle, onOpen, onReschedule }: Props) {
  if (open.length === 0) return <EmptyState title={empty.title} body={empty.body} tone={empty.tone as Tone} done={empty.done} />
  const groups = groupOpen(open, sort)
  const by = new Map(groups.map((g) => [g.bucket, g.tasks]))
  const byId = new Map(open.map((t) => [t.id, t]))
  return (
    <div className="scrollbar-none -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
      {COLUMNS.filter((b) => by.has(b) || b !== 'none').map((bucket) => {
        const tasks = by.get(bucket) ?? []
        return (
          <section
            key={bucket}
            aria-label={GROUP_LABELS[bucket]}
            className="frost w-[240px] shrink-0 rounded-[16px] p-2"
            onDragOver={(e) => {
              if (!onReschedule) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }}
            onDrop={(e) => {
              if (!onReschedule) return
              e.preventDefault()
              const id = e.dataTransfer.getData('text/plain')
              const t = byId.get(id)
              if (t) onReschedule(t, bucket)
            }}
          >
            <h2 className={`px-2 pt-1 pb-2 text-[13px] font-semibold ${bucket === 'overdue' ? 'text-danger-ink' : 'text-ink-2'}`}>
              {GROUP_LABELS[bucket]} <span className="tabular-nums opacity-70">{tasks.length}</span>
            </h2>
            <ul className="flex min-h-[24px] flex-col gap-2">
              {tasks.map((t) => (
                <li key={t.id}>
                  <div
                    draggable={!!onReschedule}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', t.id)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    className="flex items-start gap-2 rounded-[12px] border border-line bg-paper p-2.5 shadow-[0_1px_2px_rgb(16_24_40/0.06)]"
                  >
                    <button
                      type="button"
                      aria-label={t.done ? 'Mark as not done' : 'Mark as done'}
                      onClick={() => onToggle(t)}
                      className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-transparent hover:border-inbox hover:text-inbox focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox"
                    >
                      <Check size={12} strokeWidth={3} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpen(t)}
                      className="min-w-0 flex-1 text-left text-[13.5px] leading-snug font-medium break-words text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inbox"
                    >
                      {t.title}
                      {blockedIds?.has(t.id) && <span className="ml-1.5 text-[11px] text-muted">(blocked)</span>}
                      {(t.assignees?.length > 0 || t.votes?.length > 0) && (
                        <span className="mt-1 block text-[11px] font-normal text-muted">
                          {t.assignees?.length > 0 && `@${t.assignees.join(', @')}`}
                          {t.assignees?.length > 0 && t.votes?.length > 0 && ' · '}
                          {t.votes?.length > 0 && `▲ ${t.votes.length}`}
                        </span>
                      )}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
