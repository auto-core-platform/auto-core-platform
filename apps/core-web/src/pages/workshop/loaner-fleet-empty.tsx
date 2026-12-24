import type { TFunction } from 'i18next'
import { Plus } from 'lucide-react'

import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { useLoanerPageActions } from './use-loaner-page-actions'

type FleetButtonProps = ReturnType<typeof useLoanerPageActions>['fleetButtonProps']

/** "No loaner vehicles yet" with a create action; none while the fleet failed to load (the list is not known to be empty). */
export function loanerFleetEmptyState(t: TFunction<'workshop'>, fleetError: boolean, buttonProps: FleetButtonProps, filteredOut = false): DataTableEmptyState | undefined {
  if (fleetError) return undefined
  if (filteredOut) return { message: t('loaner.finder.emptyFilter') }
  return {
    message: t('loaner.empty'),
    resetLabel: t('loaner.resetSearch'),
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
