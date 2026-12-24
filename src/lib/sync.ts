// Cloud sync helpers: persistent last-synced baseline and deterministic 3-way merge
// so edits across desktop, mobile, and iOS Home Screen PWAs never clobber each other.

import type { Prefs, State, Task } from '../app/store'

export type SyncSnapshot = {
  key: string
  updatedAt: number
  revision: number
  state: State
}

const SYNC_BASE_KEY = 'tasky:syncBase'

/** Canonical JSON key for the synced parts of State (excludes local device wallpaper). */
export function syncKey(state: State): string {
  return JSON.stringify([
    state.tasks,
    state.lists,
    state.tags,
    state.templates ?? [],
    state.savedFilters ?? [],
    state.fields ?? [],
    state.rules ?? [],
    state.security ?? null,
    state.audit ?? [],
    state.prefs,
    state.fired ?? [],
  ])
}

export function loadSyncSnapshot(): SyncSnapshot | null {
  try {
    const raw = localStorage.getItem(SYNC_BASE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SyncSnapshot>
    if (
      typeof parsed?.key === 'string' &&
      typeof parsed?.updatedAt === 'number' &&
      typeof parsed?.revision === 'number' &&
      parsed.state &&
      Array.isArray(parsed.state.tasks) &&
      Array.isArray(parsed.state.lists) &&
      Array.isArray(parsed.state.tags)
    ) {
      return parsed as SyncSnapshot
    }
  } catch {
    /* ignore corrupt or blocked storage */
  }
  return null
}

export function saveSyncSnapshot(snapshot: SyncSnapshot | null): void {
  try {
    if (snapshot) localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(snapshot))
    else localStorage.removeItem(SYNC_BASE_KEY)
  } catch {
    /* storage blocked or full: in-memory refs still handle this session */
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function mergeTaskConflict(base: Task | undefined, local: Task, remote: Task): Task {
  if (!base) {
    // Without a baseline, preserve completion if either side marked it done more recently.
    const lDone = local.completedAt ?? 0
    const rDone = remote.completedAt ?? 0
    if (local.done !== remote.done) {
      return lDone > rDone ? local : remote
    }
    return remote
  }

  const out: Task = { ...local }
  const keys = Object.keys(remote) as (keyof Task)[]
  for (const key of keys) {
    const bVal = base[key]
    const lVal = local[key]
    const rVal = remote[key]
    if (sameJson(lVal, rVal)) continue
    // Take whichever side changed from the shared baseline; if both changed a scalar,
    // remote wins unless it's a more recently completed task on local.
    if (sameJson(lVal, bVal)) {
      ;(out as Record<string, unknown>)[key] = rVal
    } else if (!sameJson(rVal, bVal)) {
      if (key === 'done' || key === 'completedAt' || key === 'nextId') {
        const lDone = local.completedAt ?? 0
        const rDone = remote.completedAt ?? 0
        ;(out as Record<string, unknown>)[key] = lDone >= rDone ? lVal : rVal
      }
    }
  }

  // Merge newly added tags and subtasks from both sides cleanly.
  if (!sameJson(local.tags, remote.tags) && !sameJson(local.tags, base.tags) && !sameJson(remote.tags, base.tags)) {
    const baseTags = new Set(base.tags)
    const remoteTags = new Set(remote.tags)
    const keptLocal = local.tags.filter((id) => remoteTags.has(id) || !baseTags.has(id))
    const mergedTags = new Set([...keptLocal, ...remote.tags.filter((id) => !baseTags.has(id))])
    out.tags = [...mergedTags]
  }
  if (
    !sameJson(local.subtasks, remote.subtasks) &&
    !sameJson(local.subtasks, base.subtasks) &&
    !sameJson(remote.subtasks, base.subtasks)
  ) {
    out.subtasks = mergeById(base.subtasks, local.subtasks, remote.subtasks, (_b, l, r) => (l.done !== r.done ? (l.done ? l : r) : l))
  }
  return out
}

function mergeById<T extends { id: string }>(
  baseItems: T[],
  localItems: T[],
  remoteItems: T[],
  pickConflict: (base: T | undefined, local: T, remote: T) => T,
): T[] {
  const baseMap = new Map(baseItems.map((item) => [item.id, item]))
  const localMap = new Map(localItems.map((item) => [item.id, item]))
  const remoteMap = new Map(remoteItems.map((item) => [item.id, item]))

  const order: string[] = []
  const seen = new Set<string>()
  for (const item of remoteItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      order.push(item.id)
    }
  }
  for (const item of localItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      order.push(item.id)
    }
  }

  const merged: T[] = []
  for (const id of order) {
    const b = baseMap.get(id)
    const l = localMap.get(id)
    const r = remoteMap.get(id)

    if (l && r) {
      if (sameJson(l, r)) merged.push(l)
      else if (b && sameJson(l, b)) merged.push(r)
      else if (b && sameJson(r, b)) merged.push(l)
      else merged.push(pickConflict(b, l, r))
    } else if (!l && r) {
      // Missing locally: keep if added remotely, or if remote modified what local tried to remove.
      if (!b || !sameJson(r, b)) merged.push(r)
    } else if (l && !r) {
      // Missing remotely: keep if added locally, or if local modified what remote tried to remove.
      if (!b || !sameJson(l, b)) merged.push(l)
    }
  }
  return merged
}

function mergePrefs(base: Prefs | undefined, local: Prefs, remote: Prefs): Prefs {
  if (!base) return remote
  const out: Prefs = { ...local }
  for (const key of Object.keys(remote) as (keyof Prefs)[]) {
    if (local[key] === base[key] && remote[key] !== base[key]) {
      ;(out as Record<string, unknown>)[key] = remote[key]
    }
  }
  return out
}

/**
 * 3-way merge of local and remote Nudge states relative to the last synced baseline.
 * Preserves items created on either device and respects deletions made relative to `base`.
 */
export function mergeStates(base: State | null, local: State, remote: State): State {
  const baseTasks = base?.tasks ?? []
  const baseLists = base?.lists ?? []
  const baseTags = base?.tags ?? []
  const baseTemplates = base?.templates ?? []
  const templates = mergeById(baseTemplates, local.templates ?? [], remote.templates ?? [], (_b, l) => l)
  const savedFilters = mergeById(base?.savedFilters ?? [], local.savedFilters ?? [], remote.savedFilters ?? [], (_b, l) => l)
  const fields = mergeById(base?.fields ?? [], local.fields ?? [], remote.fields ?? [], (_b, l) => l)
  const rules = mergeById(base?.rules ?? [], local.rules ?? [], remote.rules ?? [], (_b, l) => l)
  const audit = mergeById(base?.audit ?? [], local.audit ?? [], remote.audit ?? [], (_b, l) => l).slice(-200)
  const security = remote.security ?? local.security
  const fired = [...new Set([...(remote.fired ?? []), ...(local.fired ?? [])])].slice(-200)

  return {
    tasks: mergeById(baseTasks, local.tasks, remote.tasks, mergeTaskConflict),
    lists: mergeById(baseLists, local.lists, remote.lists, (_b, l) => l),
    tags: mergeById(baseTags, local.tags, remote.tags, (_b, l) => l),
    ...(templates.length ? { templates } : {}),
    ...(savedFilters.length ? { savedFilters } : {}),
    ...(fields.length ? { fields } : {}),
    ...(rules.length ? { rules } : {}),
    ...(audit.length ? { audit } : {}),
    ...(security?.pinHash ? { security } : {}),
    prefs: mergePrefs(base?.prefs, local.prefs, remote.prefs),
    ...(fired.length ? { fired } : {}),
  }
}
