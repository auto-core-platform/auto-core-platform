import { Fragment, useRef } from 'react'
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

type MenuEntry = {
  id: string
  label: string
  icon: EntityActionDefinition<never, never>['icon']
  disabled: boolean
  danger: boolean
  describedBy?: string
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

/** "⋯" of the order header: every step but the next one; what ends the order stands last and in red. */
export function SalesOrderMoreMenu({ entries }: { entries: MenuEntry[] }) {
  const { t } = useTranslation('sales')
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<(() => void) | null>(null)
  if (entries.length === 0) return null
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
          variant="outline"
          size="icon"
          className="size-10 shrink-0 max-sm:size-11"
          aria-label={t('orders.detail.moreActions')}
          title={t('orders.detail.moreActions')}
          data-action-exempt="ui-state"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={runChosen}>
        {entries.map(({ id, label, icon: Icon, disabled, danger, describedBy, run }, index) => (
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
              {label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
