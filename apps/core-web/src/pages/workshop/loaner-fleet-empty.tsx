import type { TFunction } from 'i18next'
import { Plus } from 'lucide-react'

import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { useLoanerPageActions } from './use-loaner-page-actions'

type FleetButtonProps = ReturnType<typeof useLoanerPageActions>['fleetButtonProps']

/** "No loaner vehicles yet" with a create action; none while the fleet failed to load (the list is not known to be empty). */
export function loanerFleetEmptyState(t: TFunction<'workshop'>, fleetError: boolean, buttonProps: FleetButtonProps): DataTableEmptyState | undefined {
  if (fleetError) return undefined
  return {
    message: t('loaner.empty'),
    action: (
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={ENTITY_ACTION_IDS.loanerVehicleAdd}
        variant='default'
        icon={Plus}
        label={t('loaner.emptyAction')}
      />
    ),
  }
}

/** An empty fleet is explained once, by the table; the availability card stays while loading or after a load error. */
export function showLoanerAvailability(fleet: { loading: boolean; error: boolean; rowCount: number }): boolean {
  return fleet.loading || fleet.error || fleet.rowCount > 0
}
