// Inline syntax for the add bar:
// - `#word` adds a tag (created if new)
// - `!low` / `!med` / `!high` / `!1`..`!3` / `!!!` sets priority
// - `today`, `tomorrow`, `tmr`, `next week`, weekday names (`mon`..`sunday`) set due date
// - `@9am`, `@14:30`, `9am`, `2:30pm` set reminder time

import type { Priority } from '../data'
import { addDays, toKey } from './dates'

const PRIORITY_WORDS: Record<string, Priority> = {
  low: 1,
  '1': 1,
  med: 2,
  medium: 2,
  '2': 2,
  high: 3,
  '3': 3,
}

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
}

function parseTimeToken(word: string): { hour: number; minute: number } | null {
  const m = /^@?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(word)
  if (!m) return null
  const rawHour = Number(m[1])
  const minute = m[2] !== undefined ? Number(m[2]) : 0
  const meridiem = m[3]?.toLowerCase()
  const explicitAt = word.startsWith('@')
  // Bare numbers like "10" or "2" without :mm or am/pm or @ are normal task words ("Buy 2 apples").
  if (!meridiem && m[2] === undefined && !explicitAt) return null
  if (minute < 0 || minute > 59) return null
  let hour = rawHour
  if (meridiem) {
    if (rawHour < 1 || rawHour > 12) return null
    if (meridiem === 'am') hour = rawHour === 12 ? 0 : rawHour
    else hour = rawHour === 12 ? 12 : rawHour + 12
  } else if (hour < 0 || hour > 23) {
    return null
  }
  return { hour, minute }
}

function nextWeekdayKey(targetDay: number, now: Date): string {
  const diff = (targetDay - now.getDay() + 7) % 7 || 7
  return addDays(toKey(now), diff)
}

export function parseQuickAdd(
  input: string,
  now = new Date(),
): { title: string; tags: string[]; priority: Priority | null; due: string | null; remindAt: number | null } {
  const tags: string[] = []
  let priority: Priority | null = null
  let due: string | null = null
  let time: { hour: number; minute: number } | null = null

  // Handle "next week" before single-word tokenization.
  let cleaned = input
  if (/(?:^|\s)@?next\s+week(?=\s|$)/i.test(cleaned)) {
    due = addDays(toKey(now), 7)
    cleaned = cleaned.replace(/(?:^|\s)@?next\s+week(?=\s|$)/gi, ' ')
  }

  const words: string[] = []
  for (const w of cleaned.split(/\s+/)) {
    if (!w) continue
    const tag = /^#([\p{L}\p{N}_-]{1,24})$/u.exec(w)
    if (tag) {
      if (!tags.some((t) => t.toLowerCase() === tag[1].toLowerCase())) tags.push(tag[1])
      continue
    }
    const bang = /^!(low|med|medium|high|[123])$/i.exec(w)
    if (bang) {
      priority = PRIORITY_WORDS[bang[1].toLowerCase()]
      continue
    }
    if (/^!{1,3}$/.test(w)) {
      priority = w.length as Priority
      continue
    }
    const lower = w.toLowerCase().replace(/^@/, '')
    if (due === null) {
      if (lower === 'today') {
        due = toKey(now)
        continue
      }
      if (lower === 'tomorrow' || lower === 'tmr') {
        due = addDays(toKey(now), 1)
        continue
      }
      if (lower in WEEKDAYS) {
        due = nextWeekdayKey(WEEKDAYS[lower], now)
        continue
      }
    }
    if (time === null) {
      const parsedTime = parseTimeToken(w)
      if (parsedTime) {
        time = parsedTime
        continue
      }
    }
    words.push(w)
  }

  let remindAt: number | null = null
  if (time) {
    const baseKey = due ?? toKey(now)
    const [y, m, d] = baseKey.split('-').map(Number)
    const candidate = new Date(y, m - 1, d, time.hour, time.minute, 0, 0)
    if (due === null && candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1)
      due = toKey(candidate)
    }
    remindAt = candidate.getTime()
  }

  return { title: words.join(' ').trim(), tags, priority, due, remindAt }
}
