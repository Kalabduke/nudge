// The Android home-screen widget. The web app writes a short list of today's
// titles here, and the widget draws them. Outside the Android app this does
// nothing.

import type { Task } from '../app/store'
import { daysFromToday, shortLabel } from './dates'
import { isNativeApp } from './reminders'

type WidgetPlugin = { update: (options: { title: string; linesJson: string }) => Promise<void> }

let plugin: WidgetPlugin | null = null

async function loadPlugin(): Promise<WidgetPlugin | null> {
  if (!isNativeApp()) return null
  if (plugin) return plugin
  try {
    const { registerPlugin } = await import('@capacitor/core')
    plugin = registerPlugin<WidgetPlugin>('Widget')
    return plugin
  } catch {
    return null
  }
}

/** Send today's open tasks to the widget. */
export async function syncWidget(tasks: Task[]): Promise<void> {
  const bridge = await loadPlugin()
  if (!bridge) return
  const today = tasks.filter((task) => !task.done && task.due !== null && daysFromToday(task.due) <= 0)
  const open = (today.length ? today : tasks.filter((task) => !task.done)).sort((a, b) => a.order - b.order)
  const lines = open
    .slice(0, 5)
    .map((task) => (task.due && daysFromToday(task.due) < 0 ? `${task.title} · ${shortLabel(task.due)}` : task.title))
  try {
    await bridge.update({ title: today.length ? 'Today' : 'Next up', linesJson: JSON.stringify(lines) })
  } catch {
    /* the widget is a bonus */
  }
}
