import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { useLoanerPageActions } from './use-loaner-page-actions'

export type LoanerFleetButtonProps = ReturnType<typeof useLoanerPageActions>['fleetButtonProps']

/** The registry "book" action for one given vehicle (not the selected one); hidden when it cannot be booked. */
export function LoanerBookVehicleButton({
  vehicle,
  buttonProps,
  onBook,
  label,
  ariaLabel,
  className,
  variant = 'default',
}: {
  vehicle: Pick<LoanerVehicle, 'id' | 'status' | 'active'>
  buttonProps: LoanerFleetButtonProps
  onBook: () => void
  label: string
  ariaLabel: string
  className?: string
  variant?: 'default' | 'ghost'
}) {
  const { runContext } = buttonProps
  return (
    <RegistryActionByIdButton
      {...buttonProps}
      actionId={ENTITY_ACTION_IDS.loanerVehicleBook}
      record={{ vehicle: { id: vehicle.id, status: vehicle.status, active: vehicle.active } }}
      runContext={{ ...runContext, page: { ...runContext.page, book: onBook } }}
      variant={variant}
      showIcon={false}
      className={className}
      label={label}
      aria-label={ariaLabel}
    />
  )
}
