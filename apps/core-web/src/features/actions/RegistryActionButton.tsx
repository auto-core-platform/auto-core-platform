import type { AriaRole, ComponentProps, ReactNode } from 'react'
import { Loader2, type LucideIcon } from 'lucide-react'

import type { Access } from '@/access/access'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  executeEntityAction,
  findEntityActionById,
  type EntityActionDefinition,
} from './entity-action'

function ActionButtonIcon<TRecord, TRunContext>({
  action,
  icon,
  iconClassName,
  showIcon,
  loading,
}: {
  action: EntityActionDefinition<TRecord, TRunContext>
  icon?: LucideIcon
  iconClassName?: string
  showIcon: boolean
  loading: boolean
}) {
  const Icon = loading ? Loader2 : showIcon ? (icon ?? action.icon) : undefined
  if (!Icon) {
    return null
  }
  return (
    <Icon
      className={cn('h-4 w-4 shrink-0', iconClassName, loading && 'animate-spin')}
      aria-hidden="true"
    />
  )
}

export type RegistryActionButtonProps<TRecord, TRunContext> = Omit<
  ComponentProps<typeof Button>,
  'onClick' | 'children'
> & {
  action: EntityActionDefinition<TRecord, TRunContext>
  record: TRecord
  runContext: TRunContext
  access: Access
  label?: string
  /** Page icon when it differs from the registry icon (e.g. a close button of the same toggle action). */
  icon?: LucideIcon
  /** Page icon look when it differs from the default `h-4 w-4`. The button itself keeps the distance to the text. */
  iconClassName?: string
  showIcon?: boolean
  /** Shows a spinner and disables the button while an async action is in flight. */
  loading?: boolean
  /**
   * What the page shows when the member may run the action but the record does not allow it right now:
   * `hide` (default) or a disabled button, for pages that always showed the button. Members without access never see it.
   */
  whenUnavailable?: 'hide' | 'disable'
  /** The button's ARIA role (e.g. `tab`); `role` is the session role that gates the action. */
  ariaRole?: AriaRole
  /** Wraps the label in a span with these classes (e.g. `max-md:sr-only` for an icon-only phone button). */
  labelClassName?: string
}

function unavailableMode<TRecord, TRunContext>(
  action: EntityActionDefinition<TRecord, TRunContext>,
  record: TRecord,
  override: 'hide' | 'disable' | undefined,
) {
  if (override) return override
  const mode = action.whenUnavailable
  return (typeof mode === 'function' ? mode(record) : mode) ?? 'hide'
}

function isHidden<TRecord, TRunContext>(
  action: EntityActionDefinition<TRecord, TRunContext>,
  record: TRecord,
  access: Access,
  available: boolean,
  override: 'hide' | 'disable' | undefined,
) {
  if (!action.isAllowed(access)) return true
  return !available && unavailableMode(action, record, override) === 'hide'
}

function ActionButtonLabel({ className, children }: { className?: string; children: ReactNode }) {
  return className ? <span className={className}>{children}</span> : <>{children}</>
}

export function RegistryActionButton<TRecord, TRunContext>({
  action,
  record,
  runContext,
  access,
  label,
  icon,
  iconClassName,
  showIcon = true,
  loading = false,
  whenUnavailable,
  ariaRole,
  labelClassName,
  variant,
  disabled,
  ...buttonProps
}: RegistryActionButtonProps<TRecord, TRunContext>) {
  const available = action.isEnabled(record)
  if (isHidden(action, record, access, available, whenUnavailable)) {
    return null
  }

  return (
    <Button
      type="button"
      data-action-id={action.id}
      role={ariaRole}
      variant={variant ?? (action.destructive ? 'destructive' : 'outline')}
      disabled={disabled || loading || !available}
      onClick={() => {
        executeEntityAction(action, record, runContext)
      }}
      {...buttonProps}
    >
      <ActionButtonIcon
        action={action}
        icon={icon}
        iconClassName={iconClassName}
        showIcon={showIcon}
        loading={loading}
      />
      <ActionButtonLabel className={labelClassName}>
        {label ?? action.labelFor?.(record) ?? action.label}
      </ActionButtonLabel>
    </Button>
  )
}

export type RegistryActionByIdButtonProps<TRecord, TRunContext> = Omit<
  RegistryActionButtonProps<TRecord, TRunContext>,
  'action'
> & {
  definitions: EntityActionDefinition<TRecord, TRunContext>[]
  /** A top-level id or a child id (e.g. `warrantyClaim.print.<claim>`). */
  actionId: string
}

/** A page button for one definition or child of a registry list, gated and run like the Cmd+K entry. */
export function RegistryActionByIdButton<TRecord, TRunContext>({
  definitions,
  actionId,
  record,
  runContext,
  ...props
}: RegistryActionByIdButtonProps<TRecord, TRunContext>) {
  const action = findEntityActionById(definitions, actionId, record, runContext)
  if (!action) return null
  return <RegistryActionButton action={action} record={record} runContext={runContext} {...props} />
}
