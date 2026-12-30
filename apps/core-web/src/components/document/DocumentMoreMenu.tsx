import { Fragment, useRef, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Access } from '@/access/access'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { executeEntityAction, type EntityActionDefinition } from '@/features/actions/entity-action'

export type MenuEntry = {
  id: string
  label: string
  icon: EntityActionDefinition<never, never>['icon']
  disabled: boolean
  danger: boolean
  describedBy?: string
  /** Second line, e.g. why the entry cannot run right now. */
  note?: string | null
  /** The step only opens another page: the entry is a real link. */
  href?: string
  run: () => void
}

/** The menu entry of a registry action, or none while the action would not show as a button either. */
export function menuEntry<TRecord, TContext>(
  action: EntityActionDefinition<TRecord, TContext>,
  record: TRecord,
  context: TContext,
  access: Access,
  { disabled = false, danger = false, describedBy }: { disabled?: boolean; danger?: boolean; describedBy?: string } = {},
): MenuEntry[] {
  const available = action.isEnabled(record)
  const mode = typeof action.whenUnavailable === 'function' ? action.whenUnavailable(record) : action.whenUnavailable
  if (!action.isAllowed(access) || (!available && mode !== 'disable')) return []
  return [
    {
      id: action.id,
      label: action.labelFor?.(record) ?? action.label,
      icon: action.icon,
      disabled: disabled || !available,
      danger,
      describedBy,
      href: available && !disabled ? action.href?.(record) : undefined,
      run: () => executeEntityAction(action, record, context),
    },
  ]
}

function EntryContent({ entry: { icon: Icon, label, note } }: { entry: MenuEntry }) {
  return (
    <>
      {Icon ? <Icon className="mr-2 size-4" aria-hidden="true" /> : null}
      {note ? (
        <span className="flex min-w-0 flex-col">
          {label}
          <span className="text-xs text-muted-foreground">{note}</span>
        </span>
      ) : (
        label
      )}
    </>
  )
}

/** A link leaves the page by itself; every other step runs once the menu is closed. */
function EntryItem({ entry, onChoose }: { entry: MenuEntry; onChoose: (run: (() => void) | null) => void }) {
  const { href } = entry
  return (
    <DropdownMenuItem
      data-action-id={entry.id}
      disabled={entry.disabled}
      className={entry.danger ? 'min-h-11 text-destructive focus:text-destructive' : 'min-h-11'}
      aria-describedby={entry.describedBy}
      asChild={Boolean(href)}
      onSelect={() => onChoose(href ? null : entry.run)}
    >
      {href ? <Link to={href} aria-label={entry.label}><EntryContent entry={entry} /></Link> : <EntryContent entry={entry} />}
    </DropdownMenuItem>
  )
}

/** The entries, with a line above the first one that ends something. */
function EntryList({ entries, onChoose }: { entries: MenuEntry[]; onChoose: (run: (() => void) | null) => void }) {
  const firstDanger = entries.findIndex((entry) => entry.danger)
  return entries.map((entry, index) => (
    <Fragment key={entry.id}>
      {index > 0 && index === firstDanger ? <DropdownMenuSeparator /> : null}
      <EntryItem entry={entry} onChoose={onChoose} />
    </Fragment>
  ))
}

/** Entries under a heading of their own. */
export type MenuGroup = { label: string; entries: MenuEntry[] }

function Groups({ groups, line, onChoose }: { groups: readonly MenuGroup[]; line: boolean; onChoose: (run: (() => void) | null) => void }) {
  return groups.map(({ label, entries }, index) => (
    <Fragment key={label}>
      {line || index > 0 ? <DropdownMenuSeparator /> : null}
      <div role="group" aria-label={label}>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <EntryList entries={entries} onChoose={onChoose} />
      </div>
    </Fragment>
  ))
}

/** Something above or below the entries, with a line between them. */
function Beside({ line, above, children }: { line: boolean; above?: boolean; children?: ReactNode }) {
  if (!children) return null
  const separator = line ? <DropdownMenuSeparator /> : null
  return above ? <>{children}{separator}</> : <>{separator}{children}</>
}

/** "⋯" of a document header or of a line: every step but the next one; what ends something stands last and in red. */
export function DocumentMoreMenu({
  entries,
  label,
  trigger: ownTrigger,
  triggerClassName,
  align = 'end',
  children,
  below,
  groups = [],
}: {
  entries: MenuEntry[]
  /** Further entries under headings, after the others. */
  groups?: readonly MenuGroup[]
  /** Translated name of the button; "Weitere Aktionen" without it. */
  label?: string
  /** Look of the button instead of "⋯", e.g. the status. */
  trigger?: ReactNode
  triggerClassName?: string
  align?: 'start' | 'end'
  /** Choices above the entries. */
  children?: ReactNode
  /** Something to look at under the entries, e.g. a scanner code. */
  below?: ReactNode
}) {
  const { t } = useTranslation('common')
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<(() => void) | null>(null)
  const shownGroups = groups.filter((group) => group.entries.length > 0)
  const filled = entries.length + shownGroups.length > 0
  if (!filled && !children && !below) return null
  const choose = (run: (() => void) | null) => { chosen.current = run }
  const name = label ?? t('peek.moreActions')

  /** Runs the step from the button, not from the closing menu: its dialog then gives the focus back to the button. */
  const runChosen = (event: Event) => {
    const run = chosen.current
    if (!run) return
    chosen.current = null
    event.preventDefault()
    trigger.current?.focus()
    run()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant={triggerClassName ? 'ghost' : 'outline'}
          size="icon"
          className={triggerClassName ?? 'size-10 shrink-0 max-sm:size-11'}
          aria-label={name}
          title={name}
          data-action-exempt="ui-state"
        >
          {ownTrigger ?? <MoreHorizontal aria-hidden="true" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto" onCloseAutoFocus={runChosen}>
        <Beside line={filled} above>{children}</Beside>
        <EntryList entries={entries} onChoose={choose} />
        <Groups groups={shownGroups} line={entries.length > 0} onChoose={choose} />
        <Beside line={filled}>{below}</Beside>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
