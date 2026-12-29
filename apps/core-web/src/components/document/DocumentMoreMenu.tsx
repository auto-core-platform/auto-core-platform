import { Fragment, useRef, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
      run: () => executeEntityAction(action, record, context),
    },
  ]
}

/** "⋯" of a document header or of a line: every step but the next one; what ends something stands last and in red. */
export function DocumentMoreMenu({
  entries,
  label,
  trigger: ownTrigger,
  triggerClassName,
  align = 'end',
  children,
}: {
  entries: MenuEntry[]
  /** Translated name of the button; "Weitere Aktionen" without it. */
  label?: string
  /** Look of the button instead of "⋯", e.g. the status. */
  trigger?: ReactNode
  triggerClassName?: string
  align?: 'start' | 'end'
  /** Choices above the entries. */
  children?: ReactNode
}) {
  const { t } = useTranslation('common')
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<(() => void) | null>(null)
  if (entries.length === 0 && !children) return null
  const name = label ?? t('peek.moreActions')
  const firstDanger = entries.findIndex((entry) => entry.danger)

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
      <DropdownMenuContent align={align} onCloseAutoFocus={runChosen}>
        {children}
        {children && entries.length > 0 ? <DropdownMenuSeparator /> : null}
        {entries.map(({ id, label, icon: Icon, disabled, danger, describedBy, note, run }, index) => (
          <Fragment key={id}>
            {index > 0 && index === firstDanger ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              data-action-id={id}
              disabled={disabled}
              className={danger ? 'min-h-11 text-destructive focus:text-destructive' : 'min-h-11'}
              aria-describedby={describedBy}
              onSelect={() => {
                chosen.current = run
              }}
            >
              {Icon ? <Icon className="mr-2 size-4" aria-hidden="true" /> : null}
              {note ? (
                <span className="flex min-w-0 flex-col">
                  {label}
                  <span className="text-xs text-muted-foreground">{note}</span>
                </span>
              ) : (
                label
              )}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
