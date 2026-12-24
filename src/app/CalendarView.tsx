import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'

import { IconButton } from '../components/IconButton'
import { monthGrid, toKey, todayKey } from '../lib/dates'
import { taskScheduleKey, type Task } from './store'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

type Props = {
  open: Task[]
  onOpen: (task: Task) => void
  /** Add a task due on the chosen day. */
  onAdd: (day: string) => void
}

/** Month calendar: open tasks placed on their due day. */
export function CalendarView({ open, onOpen, onAdd }: Props) {
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const today = todayKey()
  const days = useMemo(() => monthGrid(month), [month])
  const byDay = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const t of open) {
      const key = taskScheduleKey(t)
      if (!key) continue
      map.set(key, [...(map.get(key) ?? []), t])
    }
    return map
  }, [open])

  const shift = (delta: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1))

  return (
    <div>
      <div className="frost mb-3 flex items-center justify-between rounded-full px-2 py-1.5">
        <IconButton label="Previous month" onClick={() => shift(-1)}>
          <ChevronLeft size={18} />
        </IconButton>
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-ink">
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </h2>
          <button
            type="button"
            onClick={() => {
              const d = new Date()
              setMonth(new Date(d.getFullYear(), d.getMonth(), 1))
            }}
            className="rounded-full bg-white/40 px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-inbox"
          >
            Today
          </button>
        </div>
        <IconButton label="Next month" onClick={() => shift(1)}>
          <ChevronRight size={18} />
        </IconButton>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11.5px] font-semibold text-muted">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {days.map((d) => {
          const key = toKey(d)
          const inMonth = d.getMonth() === month.getMonth()
          const tasks = byDay.get(key) ?? []
          return (
            <div
              key={key}
              className={`min-h-[84px] rounded-[10px] border p-1 text-left ${
                inMonth ? 'border-line bg-paper/70' : 'border-transparent bg-paper/25 opacity-55'
              } ${key === today ? 'ring-2 ring-inbox' : ''}`}
            >
              <button
                type="button"
                onClick={() => onAdd(key)}
                title={`Add a task on ${key}`}
                className="block w-full rounded-[6px] px-1 text-left text-[11.5px] font-semibold text-ink-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-inbox"
              >
                {d.getDate()}
              </button>
              <ul className="mt-0.5 flex flex-col gap-0.5">
                {tasks.slice(0, 3).map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(t)}
                      className="block w-full truncate rounded-[5px] bg-inbox/12 px-1 py-0.5 text-left text-[10.5px] font-medium text-inbox-ink hover:bg-inbox/20 focus-visible:outline-2 focus-visible:outline-inbox"
                    >
                      {t.title}
                    </button>
                  </li>
                ))}
                {tasks.length > 3 && <li className="px-1 text-[10px] text-muted">+{tasks.length - 3} more</li>}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
