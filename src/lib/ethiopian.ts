// The Ethiopian (Amharic) calendar, through Kenat. Task dates stay stored as
// Gregorian `YYYY-MM-DD` keys; this module only converts them for display.

import { MonthGrid, monthNames, toEC, type MonthGridDay } from 'kenat'

export const ETHIOPIAN_MONTHS: string[] = monthNames.amharic

export type EthiopianDate = { year: number; month: number; day: number }

export function ethiopianDate(key: string): EthiopianDate {
  const [year, month, day] = key.split('-').map(Number)
  return toEC(year, month, day)
}

const pad = (value: number) => String(value).padStart(2, '0')

/** A Gregorian key for a day cell from Kenat. */
function keyOf(day: { year: number; month: number; day: number }): string {
  return `${day.year}-${pad(day.month)}-${pad(day.day)}`
}

/** "መስከረም 3" or "መስከረም 3, 2019". */
export function formatEthiopian(key: string, options: { year?: boolean } = {}): string {
  const date = ethiopianDate(key)
  const name = ETHIOPIAN_MONTHS[date.month - 1] ?? ''
  return options.year === false ? `${name} ${date.day}` : `${name} ${date.day}, ${date.year}`
}

export type EthiopianGrid = {
  monthName: string
  year: number
  headers: string[]
  days: { key: string; day: number; today: boolean }[]
}

/** One Ethiopian month as a flat grid with null-free week cells. */
export function ethiopianGrid(year: number, month: number): EthiopianGrid {
  const grid = MonthGrid.create({ year, month, weekStart: 0, weekdayLang: 'amharic' })
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  return {
    monthName: grid.monthName,
    year: Number(grid.year),
    headers: grid.headers,
    days: (grid.days as (MonthGridDay | null)[]).map((cell) => {
      if (!cell) return { key: '', day: 0, today: false }
      const key = keyOf(cell.gregorian)
      return { key, day: Number(cell.ethiopian.day), today: key === todayKey }
    }),
  }
}

/** Move an Ethiopian month by `step` months (13 months in a year). */
export function shiftEthiopian(year: number, month: number, step: number): { year: number; month: number } {
  let next = month + step
  let nextYear = year
  while (next < 1) {
    next += 13
    nextYear -= 1
  }
  while (next > 13) {
    next -= 13
    nextYear += 1
  }
  return { year: nextYear, month: next }
}
