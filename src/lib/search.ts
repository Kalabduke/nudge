// Search that understands plain words and simple dates: "call mom tomorrow",
// "report friday", "overdue invoices". The date words are taken out of the text
// and become a filter.

import type { Task } from '../app/store'
import { daysFromToday } from './dates'

type DateIntent =
  | { kind: 'today' }
  | { kind: 'tomorrow' }
  | { kind: 'week' }
  | { kind: 'overdue' }
  | { kind: 'nodate' }
  | { kind: 'day'; day: number }

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const PHRASES: { phrase: string; intent: DateIntent }[] = [
  { phrase: 'no date', intent: { kind: 'nodate' } },
  { phrase: 'next week', intent: { kind: 'week' } },
  { phrase: 'this week', intent: { kind: 'week' } },
  { phrase: 'overdue', intent: { kind: 'overdue' } },
  { phrase: 'today', intent: { kind: 'today' } },
  { phrase: 'tomorrow', intent: { kind: 'tomorrow' } },
  ...WEEKDAY_NAMES.map((name, day) => ({ phrase: name, intent: { kind: 'day', day } as DateIntent })),
]

export type ParsedSearch = { text: string; date: DateIntent | null }

/** Split a search into the words to match and the date it asks for. */
export function parseSearch(raw: string): ParsedSearch {
  let text = ` ${raw.toLowerCase().replace(/\s+/g, ' ')} `
  let date: DateIntent | null = null
  for (const { phrase, intent } of PHRASES) {
    if (!date && text.includes(` ${phrase} `)) date = intent
    text = text.split(` ${phrase} `).join(' ')
  }
  return { text: text.trim(), date }
}

function dueDay(due: string): number {
  return new Date(`${due}T00:00:00`).getDay()
}

function matchesDate(task: Task, date: DateIntent | null): boolean {
  if (!date) return true
  const days = task.due === null ? null : daysFromToday(task.due)
  switch (date.kind) {
    case 'today':
      return days !== null && days <= 0
    case 'tomorrow':
      return days === 1
    case 'week':
      return days !== null && days >= 0 && days <= 7
    case 'overdue':
      return days !== null && days < 0
    case 'nodate':
      return task.due === null
    case 'day':
      return task.due !== null && dueDay(task.due) === date.day
  }
}

/** 3 when the title starts with the words, 2 when it contains them, 1 for notes, comments, links or subtasks. */
function score(task: Task, text: string): number {
  if (!text) return 1
  const title = task.title.toLowerCase()
  if (title.startsWith(text)) return 3
  if (title.includes(text)) return 2
  const inBody =
    task.notes.toLowerCase().includes(text) ||
    (task.comments ?? []).some((c) => c.text.toLowerCase().includes(text)) ||
    (task.links ?? []).some((l) => l.toLowerCase().includes(text)) ||
    (task.subtasks ?? []).some((s) => s.title.toLowerCase().includes(text))
  return inBody ? 1 : 0
}

/** Tasks that match the words and the date, best match first. */
export function searchTasks(tasks: Task[], query: string): Task[] {
  const { text, date } = parseSearch(query)
  return tasks
    .map((task) => ({ task, points: score(task, text) }))
    .filter((row) => (row.points > 0 || (!text && date)) && matchesDate(row.task, date))
    .sort((a, b) => b.points - a.points || Number(a.task.done) - Number(b.task.done) || a.task.order - b.task.order)
    .map((row) => row.task)
}
