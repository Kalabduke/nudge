import { EmptyState } from '../components/EmptyState'
import type { Tone } from '../data'
import { addDays, daysFromToday, fromKey, shortLabel, todayKey } from '../lib/dates'
import type { Empty } from './TaskView'
import { taskScheduleKey, type Task } from './store'

type Props = { open: Task[]; empty: Empty; onOpen: (task: Task) => void }

/** Timeline: open tasks as bars across six weeks, starting Monday of this week. */
export function TimelineView({ open, empty, onOpen }: Props) {
  if (open.length === 0) return <EmptyState title={empty.title} body={empty.body} tone={empty.tone as Tone} done={empty.done} />
  const today = todayKey()
  const weekday = (fromKey(today).getDay() + 6) % 7
  const start = addDays(today, -weekday)
  const days = 42
  const end = addDays(start, days - 1)
  const dated = open
    .map((t) => ({ t, due: taskScheduleKey(t) }))
    .filter((x): x is { t: Task; due: string } => x.due !== null && x.due >= start && x.due <= end)
    .sort((a, b) => a.due.localeCompare(b.due))
  const undated = open.filter((t) => {
    const due = taskScheduleKey(t)
    return due === null || due < start || due > end
  })
  const weeks = Array.from({ length: 6 }, (_, i) => addDays(start, i * 7))
  const todayLeft = ((daysFromToday(today) + weekday) / days) * 100
  const weeksText = dated.length === 0 && undated.length === 0 ? true : false
  return (
    <div>
      {dated.length > 0 && (
        <div className="frost rounded-[16px] p-3">
          <div className="mb-2 ml-[132px] flex justify-between text-[11px] font-medium text-muted">
            {weeks.map((w) => (
              <span key={w}>{shortLabel(w)}</span>
            ))}
          </div>
          <div className="relative flex flex-col gap-1.5">
            <span className="pointer-events-none absolute top-0 bottom-0 w-px bg-inbox/50" style={{ left: `calc(132px + (100% - 132px) * ${todayLeft / 100})` }} aria-hidden />
            {dated.map(({ t, due }) => {
              const left = ((daysFromToday(due) + weekday) / days) * 100
              return (
                <div key={t.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpen(t)}
                    className="w-[124px] shrink-0 truncate text-left text-[12.5px] font-medium text-ink hover:underline focus-visible:outline-2 focus-visible:outline-inbox"
                  >
                    {t.title}
                  </button>
                  <div className="relative h-7 min-w-0 flex-1 rounded-full bg-white/25">
                    <button
                      type="button"
                      onClick={() => onOpen(t)}
                      title={`${t.title} · ${shortLabel(due)}`}
                      style={{ left: `${left}%`, width: 'max(22px, 9%)' }}
                      className={`absolute top-0 flex h-7 items-center overflow-hidden rounded-full px-2 text-left text-[11.5px] font-semibold whitespace-nowrap text-white focus-visible:outline-2 focus-visible:outline-inbox ${
                        daysFromToday(due) < 0 ? 'bg-danger' : 'bg-inbox'
                      }`}
                    >
                      {shortLabel(due)}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {weeksText && <p className="text-[13px] text-muted">Tasks due in the next six weeks show here.</p>}
      {undated.length > 0 && (
        <div className="mt-4">
          <h2 className="mb-2 text-[13px] font-semibold text-muted">No date or outside these weeks</h2>
          <ul className="flex flex-col gap-1.5">
            {undated.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => onOpen(t)}
                  className="frost flex w-full items-center justify-between gap-2 rounded-[12px] px-3 py-2 text-left text-[13.5px] font-medium text-ink hover:underline focus-visible:outline-2 focus-visible:outline-inbox"
                >
                  <span className="truncate">{t.title}</span>
                  <span className="shrink-0 text-[11.5px] font-normal text-muted">{taskScheduleKey(t) ?? 'No date'}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
