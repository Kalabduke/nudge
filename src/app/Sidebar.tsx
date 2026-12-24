import { UserCheck } from 'lucide-react'
import {
  Archive,
  CalendarClock,
  CalendarDays,
  Check,
  CircleCheckBig,
  Command,
  Image,
  Inbox,
  MoreHorizontal,
  PanelLeftClose,
  Palette,
  Pencil,
  Pin,
  Plus,
  Settings,
  Share2,
  Star,
  Trash2,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useRef, useState, type ReactNode, type RefObject } from 'react'

import { Button } from '../components/Button'
import { IconButton } from '../components/IconButton'
import { IconChip } from '../components/IconChip'
import { MenuItem, MenuSeparator } from '../components/Menu'
import { Popover } from '../components/Popover'
import { SearchField } from '../components/SearchField'
import { COPY, SMART_LISTS, type SmartListId, type Tone } from '../data'
import { BackgroundPicker, type BackgroundProps } from './BackgroundPicker'
import { ListAppearance } from './ListAppearance'
import { useDrag, viewKey } from './dnd'
import { LIST_ICONS } from './listIcons'
import { countOpen, pinFirst, type Task, type TaskList, type View } from './store'

export const SIDEBAR_WIDTH = 224

export const SMART_ICONS: Record<SmartListId, LucideIcon> = {
  inbox: Inbox,
  today: CalendarDays,
  upcoming: CalendarClock,
  starred: Star,
  mine: UserCheck,
  completed: CircleCheckBig,
  archived: Archive,
  shared: Users,
}

type Props = {
  view: View
  onSelect: (view: View) => void
  tasks: Task[]
  lists: TaskList[]
  query: string
  onQuery: (q: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  onCollapse: () => void
  /** The inline "new list" field is open (lifted so the command palette can open it). */
  adding: boolean
  onAdding: (adding: boolean) => void
  onAddList: (name: string) => void
  onUpdateList: (id: string, patch: Partial<TaskList>) => void
  onRemoveList: (id: string) => void
  /** Make a link that carries a copy of this list. */
  onShareList: (list: TaskList) => void
  background: BackgroundProps
  onOpenSettings: () => void
  onOpenPalette: () => void
}

export function Sidebar(props: Props) {
  const { view, onSelect, tasks, lists, query, onQuery, searchRef, onCollapse } = props
  const { adding, onAdding: setAdding } = props

  return (
    <div className="flex h-full flex-col" style={{ width: SIDEBAR_WIDTH }}>
      <div className="flex h-[52px] shrink-0 items-end justify-end px-[16px] pb-1">
        <IconButton label="Collapse sidebar" onClick={onCollapse}>
          <PanelLeftClose size={18} strokeWidth={1.8} />
        </IconButton>
      </div>

      <div className="px-[10px] pt-[6px]">
        <SearchField ref={searchRef} value={query} onChange={onQuery} placeholder={COPY.searchPlaceholder} />
      </div>

      <nav className="scrollbar-none flex-1 overflow-y-auto px-[6px] pb-6" aria-label="Lists">
        <h2 className="px-[13px] pt-[27px] pb-[9px] text-[14px] text-muted">{COPY.smartListsHeading}</h2>
        <ul className="flex flex-col gap-px">
          {SMART_LISTS.map((s) => {
            const v: View = { kind: 'smart', id: s.id }
            return (
              <li key={s.id}>
              <NavItem
                view={v}
                icon={SMART_ICONS[s.id]}
                tone={s.tone}
                filled={s.id === 'starred'}
                label={s.name}
                count={countOpen(tasks, v)}
                active={!query && view.kind === 'smart' && view.id === s.id}
                onClick={() => onSelect(v)}
              />
              </li>
            )
          })}
        </ul>

        <div className="mx-[13px] mt-[12px] h-px bg-line" />

        <div className="flex items-center justify-between pr-[6px] pl-[13px] pt-[10px] pb-[6px]">
          <h2 className="text-[14px] font-normal text-muted">{COPY.listsHeading}</h2>
          <IconButton size="sm" label="New list" onClick={() => setAdding(true)}>
            <Plus size={18} strokeWidth={1.8} />
          </IconButton>
        </div>

        <ul className="flex flex-col gap-px">
          <AnimatePresence initial={false} mode="popLayout">
            {pinFirst(lists).map((l) => {
              const v: View = { kind: 'list', id: l.id }
              return (
                <motion.li
                  key={l.id}
                  layout="position"
                  initial={{ opacity: 0, transform: 'translateX(-8px)' }}
                  animate={{ opacity: 1, transform: 'translateX(0px)' }}
                  exit={{ opacity: 0, transform: 'translateX(-8px)' }}
                  transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                >
                  <UserListItem
                    list={l}
                    count={countOpen(tasks, v)}
                    active={!query && view.kind === 'list' && view.id === l.id}
                    onClick={() => onSelect(v)}
                    onUpdate={(patch) => props.onUpdateList(l.id, patch)}
                    onRemove={() => props.onRemoveList(l.id)}
                    onShare={() => props.onShareList(l)}
                  />
                </motion.li>
              )
            })}
          </AnimatePresence>
          {adding && (
            <li>
              <NameInput
                tone={NEW_TONE}
                onSubmit={(name) => {
                  props.onAddList(name)
                  setAdding(false)
                }}
                onCancel={() => setAdding(false)}
              />
            </li>
          )}
        </ul>

        {lists.length === 0 && !adding && (
          <p className="px-[13px] pt-[14px] text-[14px] leading-[1.5] text-muted">{COPY.listsEmpty}</p>
        )}
      </nav>

      <SidebarFooter background={props.background} onOpenSettings={props.onOpenSettings} onOpenPalette={props.onOpenPalette} />
    </div>
  )
}

function SidebarFooter({
  background,
  onOpenSettings,
  onOpenPalette,
}: {
  background: BackgroundProps
  onOpenSettings: () => void
  onOpenPalette: () => void
}) {
  const [picking, setPicking] = useState(false)
  const sceneRef = useRef<HTMLButtonElement>(null)
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  return (
    <footer className="flex h-[52px] shrink-0 items-center gap-0.5 border-t border-line px-[10px]">
      <IconButton label="Settings" onClick={onOpenSettings}>
        <Settings size={18} strokeWidth={1.8} />
      </IconButton>
      <IconButton ref={sceneRef} label="Change background" active={picking} onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
        <Image size={18} strokeWidth={1.8} />
      </IconButton>
      <Popover open={picking} onClose={() => setPicking(false)} anchorRef={sceneRef} align="start" width={300} label="Background">
        <p className="px-1 pb-2 text-[12px] font-semibold text-muted">Background</p>
        <BackgroundPicker {...background} />
      </Popover>
      <IconButton label={`Command palette (${mac ? '⌘' : 'Ctrl+'}K)`} onClick={onOpenPalette}>
        <Command size={17} strokeWidth={1.8} />
      </IconButton>
    </footer>
  )
}

const NEW_TONE: Tone = 'slate'

type NavItemProps = {
  /** The view this entry opens; also what a dragged task is dropped onto. */
  view: View
  icon: LucideIcon
  tone: Tone
  filled?: boolean
  label: string
  count: number
  active: boolean
  onClick: () => void
  trailing?: ReactNode
}

function NavItem({ view, icon, tone, filled, label, count, active, onClick, trailing }: NavItemProps) {
  const { drag } = useDrag()
  const over = drag?.target?.kind === 'view' && viewKey(drag.target.view) === viewKey(view)
  return (
      <div
        data-drop-view={viewKey(view)}
        className={`group relative flex h-[45px] items-center rounded-[var(--radius-item)] transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.98] ${
          over ? 'scale-[1.02] bg-inbox/10 shadow-[inset_0_0_0_2px_var(--color-inbox)]' : active ? 'bg-active' : drag ? '' : 'hover:bg-hover'
        }`}
      >
        <button
          type="button"
          onClick={onClick}
          aria-current={active ? 'page' : undefined}
          className="flex h-full min-w-0 flex-1 items-center gap-[12px] rounded-[var(--radius-item)] pr-[14px] pl-[13px] text-left transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-inbox active:scale-[0.97]"
        >
          <motion.span animate={{ scale: over ? 1.15 : 1 }} className="grid transition-transform duration-150 group-active:scale-[0.88]">
            <IconChip icon={icon} tone={tone} size={28} filled={filled} />
          </motion.span>
          <span className="min-w-0 flex-1 truncate text-[16px] text-ink">{label}</span>
          <AnimatePresence mode="popLayout" initial={false}>
            {count > 0 && (
              <motion.span
                key={count}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.16 }}
                className={`text-[14px] tabular-nums text-muted ${trailing ? 'transition-opacity group-hover:opacity-0 group-focus-within:opacity-0' : ''}`}
              >
                {count}
              </motion.span>
            )}
          </AnimatePresence>
        </button>
        {trailing}
      </div>
  )
}

function UserListItem({
  list,
  count,
  active,
  onClick,
  onUpdate,
  onRemove,
  onShare,
}: {
  list: TaskList
  count: number
  active: boolean
  onClick: () => void
  onUpdate: (patch: Partial<TaskList>) => void
  onRemove: () => void
  onShare: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [menu, setMenu] = useState<'closed' | 'menu' | 'style' | 'confirm'>('closed')
  const moreRef = useRef<HTMLButtonElement>(null)
  const icon = LIST_ICONS[list.icon].icon

  if (renaming) {
    return (
      <NameInput
        tone={list.tone}
        icon={icon}
        initial={list.name}
        onSubmit={(name) => {
          onUpdate({ name })
          setRenaming(false)
        }}
        onCancel={() => setRenaming(false)}
      />
    )
  }

  return (
    <div onDoubleClick={() => setRenaming(true)}>
      <NavItem
        view={{ kind: 'list', id: list.id }}
        icon={icon}
        tone={list.tone}
        label={list.name}
        count={count}
        active={active}
        onClick={onClick}
        trailing={
          <>
            <IconButton
              ref={moreRef}
              size="sm"
              label={`${list.name} options`}
              aria-expanded={menu !== 'closed'}
              onClick={() => setMenu((m) => (m === 'closed' ? 'menu' : 'closed'))}
              className={`absolute right-[8px] transition-opacity ${menu !== 'closed' ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100'}`}
            >
              <MoreHorizontal size={16} />
            </IconButton>
            <Popover open={menu !== 'closed'} onClose={() => setMenu('closed')} anchorRef={moreRef} align="start" width={menu === 'style' ? 268 : 220} label={`${list.name} options`}>
              {menu === 'menu' ? (
                <div className="flex flex-col">
                  <MenuItem
                    icon={Pencil}
                    label="Rename"
                    onClick={() => {
                      setMenu('closed')
                      setRenaming(true)
                    }}
                  />
                  <MenuItem icon={Palette} label="Icon & colour" onClick={() => setMenu('style')} />
                  <MenuItem
                    icon={Pin}
                    label={list.pinned ? 'Unpin list' : 'Pin list'}
                    onClick={() => {
                      setMenu('closed')
                      onUpdate({ pinned: !list.pinned })
                    }}
                  />
                  <MenuItem
                    icon={Share2}
                    label="Share link"
                    onClick={() => {
                      setMenu('closed')
                      onShare()
                    }}
                  />
                  <MenuSeparator />
                  <MenuItem icon={Trash2} label="Delete list" danger onClick={() => setMenu('confirm')} />
                </div>
              ) : menu === 'style' ? (
                <ListAppearance tone={list.tone} icon={list.icon} onChange={onUpdate} />
              ) : (
                <div className="p-1.5">
                  <p className="text-[14px] font-semibold text-ink">Delete “{list.name}”?</p>
                  <p className="mt-1 text-[13px] leading-snug text-muted">{COPY.deleteListConfirm}</p>
                  <div className="mt-3 flex justify-end gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setMenu('closed')}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      data-autofocus
                      onClick={() => {
                        setMenu('closed')
                        onRemove()
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              )}
            </Popover>
          </>
        }
      />
    </div>
  )
}

/** Inline name field used to create and rename lists. */
function NameInput({
  tone,
  icon = LIST_ICONS.list.icon,
  initial = '',
  onSubmit,
  onCancel,
}: {
  tone: Tone
  icon?: LucideIcon
  initial?: string
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  const submit = () => {
    const name = value.trim()
    if (name) onSubmit(name)
    else onCancel()
  }
  return (
    <motion.form
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex h-[45px] items-center gap-[12px] rounded-[var(--radius-item)] bg-hover pr-[8px] pl-[13px] focus-within:shadow-[inset_0_0_0_2px_var(--color-inbox)]"
    >
      <IconChip icon={icon} tone={tone} size={28} />
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        placeholder={COPY.newListPlaceholder}
        aria-label="List name"
        maxLength={40}
        className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none"
      />
      <IconButton size="sm" label="Save list" type="submit" onMouseDown={(e) => e.preventDefault()}>
        <Check size={16} />
      </IconButton>
    </motion.form>
  )
}
