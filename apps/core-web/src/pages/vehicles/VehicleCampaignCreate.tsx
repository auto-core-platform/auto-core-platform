import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { canCreateVehicleCampaign } from '@/features/actions/action-role-predicates'
import { VehicleCampaignDialog } from './VehicleCampaignDialog'

/** "Neue Aktion" on the vehicle: the button (hidden without the permission), its Cmd+K link and the dialog. */
export function VehicleCampaignCreate({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const [open, setOpen] = useState(false)
  const allowed = canCreateVehicleCampaign(access)

  useActionParamOpen(
    ENTITY_ACTION_IDS.vehicleCampaignAdd,
    useCallback(() => {
      if (allowed) setOpen(true)
    }, [allowed]),
  )

  return (
    <>
      <RegistryActionButton
        size='sm'
        action={createVehiclePageActions(t).addCampaign}
        record={{ id: vehicleId }}
        runContext={actionNavigation}
        access={access}
      />
      <VehicleCampaignDialog vehicleId={vehicleId} open={open} onOpenChange={setOpen} />
    </>
  )
}
