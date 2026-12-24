// All copy and seed data in one place. Start here to rename the app, change
// the starter tasks or swap the background for a real photo.

import type { DateBucket } from './lib/dates'

export const APP_NAME = 'Nudge'

/**
 * Background photo. Leave `null` to use the built-in illustrated landscape
 * (`src/components/Landscape.tsx`), or drop a wide photo into
 * `public/images/` and point this at it, e.g. '/images/valley.jpg'.
 */
export const BACKGROUND_PHOTO: string | null = null

export const STORAGE_KEY = 'tasky:v2'
/** Round-1 key; read once and migrated into STORAGE_KEY. */
export const LEGACY_STORAGE_KEY = 'tasky:v1'

export type SmartListId = 'inbox' | 'today' | 'upcoming' | 'starred' | 'mine' | 'shared' | 'completed' | 'archived'

export type Tone = 'inbox' | 'today' | 'upcoming' | 'starred' | 'teal' | 'rose' | 'green' | 'slate'

/** Copy for a calm empty state: `title` + `body`, and a variant for "you finished everything". */
export type EmptyCopy = { title: string; body: string; doneTitle: string; doneBody: string }

export const SMART_LISTS: { id: SmartListId; name: string; tone: Tone; empty: EmptyCopy }[] = [
  {
    id: 'inbox',
    name: 'Inbox',
    tone: 'inbox',
    empty: {
      title: 'Inbox zero',
      body: 'Nothing waiting here. Add a task above when something comes up.',
      doneTitle: 'All done',
      doneBody: 'Every task in your inbox is finished. Enjoy the view.',
    },
  },
  {
    id: 'today',
    name: 'Today',
    tone: 'today',
    empty: {
      title: 'A clear day',
      body: 'Nothing is due today. Add a task here to plan it for today.',
      doneTitle: 'Done for today',
      doneBody: 'You finished everything due today. Time to rest.',
    },
  },
  {
    id: 'upcoming',
    name: 'Upcoming',
    tone: 'upcoming',
    empty: {
      title: 'Nothing ahead',
      body: 'Tasks with a future due date gather here.',
      doneTitle: 'All caught up',
      doneBody: 'Everything coming up is already done.',
    },
  },
  {
    id: 'starred',
    name: 'Starred',
    tone: 'starred',
    empty: {
      title: 'No stars yet',
      body: 'Star a task to keep it close at hand.',
      doneTitle: 'Stars all done',
      doneBody: 'Every starred task is finished.',
    },
  },
  {
    id: 'mine',
    name: 'My Work',
    tone: 'teal',
    empty: {
      title: 'Nothing assigned to you',
      body: 'Open a task, add your name under Assignees, and it appears here.',
      doneTitle: 'Assigned work all done',
      doneBody: 'Every task assigned to you is finished.',
    },
  },
  {
    id: 'shared',
    name: 'Shared with me',
    tone: 'teal',
    empty: {
      title: 'Nothing shared with you',
      body: 'When someone shares a task with you, it appears here.',
      doneTitle: 'Shared tasks all done',
      doneBody: 'Every shared task is finished.',
    },
  },
  {
    id: 'completed',
    name: 'Completed',
    tone: 'green',
    empty: {
      title: 'Nothing completed yet',
      body: 'Tick a task and it lands here, grouped by the day you finished it.',
      doneTitle: 'Nothing completed yet',
      doneBody: 'Tick a task and it lands here.',
    },
  },
  {
    id: 'archived',
    name: 'Archive',
    tone: 'slate',
    empty: {
      title: 'Archive is empty',
      body: 'Archive a task from its drawer to keep it out of the way.',
      doneTitle: 'Archive is empty',
      doneBody: 'Archive a task from its drawer to keep it out of the way.',
    },
  },
]

export const LIST_EMPTY: EmptyCopy = {
  title: 'A fresh list',
  body: 'Add the first task above, or drag one here from another list.',
  doneTitle: 'List complete',
  doneBody: 'Every task in this list is done. Nicely handled.',
}

/** Colours a new user list cycles through (also the tag colours). */
export const LIST_TONES: Tone[] = ['teal', 'rose', 'green', 'slate', 'upcoming', 'today', 'inbox']

/** Icons a user list can wear; keys map to lucide icons in src/app/listIcons.ts. */
export const LIST_ICON_IDS = [
  'list',
  'briefcase',
  'home',
  'cart',
  'plane',
  'heart',
  'book',
  'dumbbell',
  'code',
  'music',
  'gift',
  'leaf',
] as const
export type ListIconId = (typeof LIST_ICON_IDS)[number]

export type SceneId = 'day' | 'dusk' | 'night' | 'snow'

/** Background scenes, first is the default. `base` tints the page behind the SVG. */
export const SCENES: { id: SceneId; name: string; base: string }[] = [
  { id: 'dusk', name: 'Dusk', base: '#9ec3d4' },
  { id: 'day', name: 'Day', base: '#8fc3e3' },
  { id: 'night', name: 'Night', base: '#1b2740' },
  { id: 'snow', name: 'Snow', base: '#b9cad6' },
]

export type Priority = 0 | 1 | 2 | 3

export const PRIORITIES: { id: Priority; label: string; short: string }[] = [
  { id: 0, label: 'None', short: 'None' },
  { id: 1, label: 'Low priority', short: 'Low' },
  { id: 2, label: 'Medium priority', short: 'Med' },
  { id: 3, label: 'High priority', short: 'High' },
]

export const DATE_FILTERS: { id: Exclude<DateBucket, 'overdue' | 'later'>; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'week', label: 'Next 7 Days' },
  { id: 'none', label: 'No Date' },
]

export const GROUP_LABELS: Record<DateBucket, string> = {
  overdue: 'Overdue',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: 'Next 7 Days',
  later: 'Later',
  none: 'No Date',
}

export const COPY = {
  searchPlaceholder: 'Search tasks...',
  addPlaceholder: 'Add a task...',
  smartListsHeading: 'Smart Lists',
  listsHeading: 'Lists',
  listsEmpty: 'No lists yet. Use + to add one.',
  newListPlaceholder: 'List name',
  searchTitle: 'Search',
  noResults: 'No tasks match',
  completed: 'Completed',
  notesPlaceholder: 'Add notes...',
  deleteListConfirm: 'Tasks in this list move to the Inbox.',
  subtaskPlaceholder: 'Add a subtask...',
  palettePlaceholderText: 'Type a command or search...',
  clearCompletedConfirm: 'Completed tasks are deleted. You can undo right after.',
  importHelp: 'Import replaces everything with the contents of a Nudge JSON export.',
  quickAddHint: 'Tip: type #tag or !high while adding a task.',
}

export const SEED_TASKS: {
  title: string
  notes: string
  starred: boolean
}[] = [
  {
    title: 'Welcome to Nudge! Click me for details',
    starred: false,
    notes: '',
  },
  {
    title: 'Try starring this task ⭐',
    starred: true,
    notes: 'Starred tasks also show up under Starred in the sidebar.',
  },
  {
    title: 'Set a due date on this task',
    starred: false,
    notes: 'Use the calendar in the drawer, or the calendar button in the add bar before you press Enter.',
  },
]
