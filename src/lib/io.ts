// JSON export and import for the settings sheet. The file is the State plus a
// small header and the custom background photo, so a full round trip restores
// tasks, lists, tags, settings and the background exactly as they were.

import { APP_NAME } from '../data'
import { normalizeState, type State } from '../app/store'
import { isSafeImageDataUrl } from './background'
import { todayKey } from './dates'

export const EXPORT_FORMAT = 'tasky-export'
export const EXPORT_VERSION = 3

export function exportJson(state: State, photo: string | null = null): string {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      ...state,
      backgroundImage: photo,
    },
    null,
    2,
  )
}

function isNativeApp(): boolean {
  const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return capacitor?.isNativePlatform?.() === true
}

/** Save the export: a download on the web, the share sheet in the Android app. */
export async function saveExport(state: State, photo: string | null = null): Promise<void> {
  const json = exportJson(state, photo)
  const name = `${APP_NAME.toLowerCase()}-${todayKey()}.json`

  if (isNativeApp()) {
    try {
      const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ])
      const file = await Filesystem.writeFile({ path: name, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 })
      await Share.share({ title: name, url: file.uri })
      return
    } catch {
      /* fall through to the download */
    }
  }

  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Escape one CSV cell: quote it, double inner quotes, and guard leading formula characters. */
function csvCell(value: string | number | boolean | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export const CSV_COLUMNS = ['Title', 'Notes', 'Done', 'Due', 'List', 'Tags', 'Priority', 'Starred', 'Archived', 'Created', 'Completed', 'Subtasks'] as const

/** All tasks as a CSV table, one row per task. */
export function exportCsv(state: State): string {
  const listName = new Map(state.lists.map((l) => [l.id, l.name]))
  const tagName = new Map(state.tags.map((t) => [t.id, t.name]))
  const iso = (ts: number | null) => (ts ? new Date(ts).toISOString() : '')
  const rows = state.tasks.map((t) =>
    [
      t.title,
      t.notes,
      t.done ? 'yes' : 'no',
      t.due ?? '',
      t.listId ? (listName.get(t.listId) ?? '') : 'Inbox',
      t.tags.map((id) => `#${tagName.get(id) ?? id}`).join(' '),
      t.priority,
      t.starred ? 'yes' : 'no',
      t.archived ? 'yes' : 'no',
      iso(t.createdAt),
      iso(t.completedAt),
      t.subtasks.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.title}`).join('; '),
    ]
      .map(csvCell)
      .join(','),
  )
  return [CSV_COLUMNS.join(','), ...rows].join('\r\n')
}

/** Download all tasks as a CSV file (opens in Excel, Numbers and Sheets). */
export function saveCsv(state: State): void {
  const csv = exportCsv(state)
  const name = `${APP_NAME.toLowerCase()}-${todayKey()}.csv`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type Imported = {
  state: State
  /** The background image in the export, if there was one. */
  photo: string | null
}

/** Parse an export. Throws an Error with a readable message when the file is not usable. */
export function parseImport(text: string): Imported {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  const photo = (raw as { backgroundImage?: unknown })?.backgroundImage
  return {
    state: normalizeState(raw),
    photo: isSafeImageDataUrl(photo) ? photo : null,
  }
}

/** JSON with a photo inside can be a few megabytes; this is the ceiling. */
export const MAX_IMPORT_BYTES = 12 * 1024 * 1024
