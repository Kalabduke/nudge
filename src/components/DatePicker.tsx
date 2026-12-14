import { CalendarDays, CalendarX2, ChevronLeft, ChevronRight, Sofa, Sun, Sunrise } from 'lucide-react'
import { useState } from 'react'

import { usePrefs } from '../app/prefs'
import { addDays, fromKey, longLabel, monthGrid, shortLabel, toKey, todayKey } from '../lib/dates'
import { ethiopianDate, ethiopianGrid, formatEthiopian, shiftEthiopian } from '../lib/ethiopian'
import { IconButton } from './IconButton'
import { MenuItem, MenuSeparator } from './Menu'

type Props = {
  value: string | null
  onChange: (value: string | null) => void
}

const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const ETHIOPIAN_WEEKDAYS = ['እ', 'ሰ', 'ማ', 'ረ', 'ሐ', 'ዓ', 'ቅ']

function nextWeekend(from: string): string {
  const d = fromKey(from)
  const add = (6 - d.getDay() + 7) % 7 || 7
  return addDays(from, add)
}

/** Quick picks plus a month grid: Gregorian, or Ethiopian through Kenat. */
export function DatePicker({ value, onChange }: Props) {
  const { calendar } = usePrefs()
  const ethiopic = calendar === 'ethiopic'
  const today = todayKey()
  const [month, setMonth] = useState(() => fromKey(value ?? today))
  const [ethMonth, setEthMonth] = useState<{ year: number; month: number }>(() => {
    const date = ethiopianDate(value ?? today)
    return { year: date.year, month: date.month }
  })

  const presets = ethiopic
    ? [
        { label: 'ዛሬ', hint: 'Today', icon: Sun, value: today, tint: 'text-today' },
        { label: 'ነገ', hint: 'Tomorrow', icon: Sunrise, value: addDays(today, 1), tint: 'text-upcoming' },
        { label: 'የሳምንት መጨረሻ', hint: 'This weekend', icon: Sofa, value: nextWeekend(today), tint: 'text-inbox' },
        { label: 'የሚቀጥለው ሳምንት', hint: 'Next week', icon: CalendarDays, value: addDays(today, 7), tint: 'text-success' },
      ]
    : [
        { label: 'Today', hint: '', icon: Sun, value: today, tint: 'text-today' },
        { label: 'Tomorrow', hint: '', icon: Sunrise, value: addDays(today, 1), tint: 'text-upcoming' },
        { label: 'This weekend', hint: '', icon: Sofa, value: nextWeekend(today), tint: 'text-inbox' },
        { label: 'Next week', hint: '', icon: CalendarDays, value: addDays(today, 7), tint: 'text-success' },
      ]

  const dateLabel = (key: string) => (ethiopic ? formatEthiopian(key, { year: false }) : shortLabel(key))
  const fullLabel = (key: string) => (ethiopic ? formatEthiopian(key) : longLabel(key))

  const shiftGregorian = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1))
  const shiftEth = (n: number) => setEthMonth((m) => shiftEthiopian(m.year, m.month, n))

  const eth = ethiopianGrid(ethMonth.year, ethMonth.month)
  const days = ethiopic ? [] : monthGrid(month)

  return (
    <div className="text-ink">
      <ul className="flex flex-col">
        {presets.map((p) => (
          <li key={p.label}>
            <MenuItem
              icon={p.icon}
              iconClass={p.tint}
              label={p.label}
              trailing={dateLabel(p.value)}
              selected={value === p.value}
              onClick={() => onChange(p.value)}
            />
          </li>
        ))}
        {value && (
          <li>
            <MenuItem icon={CalendarX2} label={ethiopic ? 'ቀን የለም' : 'No date'} danger onClick={() => onChange(null)} />
          </li>
        )}
      </ul>
      <MenuSeparator />

      <div className="px-1 pb-1">
        <div className="mb-1 flex items-center justify-between pl-1.5">
          <span className="text-[13px] font-semibold">
            {ethiopic ? `${eth.monthName} ${eth.year}` : monthName.format(month)}
          </span>
          <div className="flex">
            <IconButton size="sm" label="Previous month" onClick={() => (ethiopic ? shiftEth(-1) : shiftGregorian(-1))}>
              <ChevronLeft size={16} />
            </IconButton>
            <IconButton size="sm" label="Next month" onClick={() => (ethiopic ? shiftEth(1) : shiftGregorian(1))}>
              <ChevronRight size={16} />
            </IconButton>
          </div>
        </div>

        <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">
          {(ethiopic ? ETHIOPIAN_WEEKDAYS : WEEKDAYS).map((d, i) => (
            <span key={i} className="py-1">
              {d}
            </span>
          ))}
        </div>

        {ethiopic ? (
          <div className="grid grid-cols-7 gap-y-0.5">
            {eth.days.map((day, index) => {
              if (!day.key) return <span key={`empty-${index}`} />
              const selected = day.key === value
              return (
                <button
                  key={day.key}
                  type="button"
                  onClick={() => onChange(day.key)}
                  aria-label={fullLabel(day.key)}
                  aria-pressed={selected}
                  className={`mx-auto grid size-8 place-items-center rounded-full text-[13px] tabular-nums transition-[background-color,color,transform] duration-150 active:scale-90 ${
                    selected
                      ? 'bg-inbox-ink font-semibold text-white'
                      : day.today
                        ? 'font-bold text-inbox-ink hover:bg-inbox/10'
                        : 'text-ink-2 hover:bg-hover'
                  }`}
                >
                  {day.day}
                </button>
              )
            })}
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-y-0.5">
            {days.map((d) => {
              const key = toKey(d)
              const inMonth = d.getMonth() === month.getMonth()
              const selected = key === value
              const isToday = key === today
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onChange(key)}
                  aria-label={longLabel(key)}
                  aria-pressed={selected}
                  className={`mx-auto grid size-8 place-items-center rounded-full text-[13px] tabular-nums transition-[background-color,color,transform] duration-150 active:scale-90 ${
                    selected
                      ? 'bg-inbox-ink font-semibold text-white'
                      : isToday
                        ? 'font-bold text-inbox-ink hover:bg-inbox/10'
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
        )}
      </div>
    </div>
  )
}
