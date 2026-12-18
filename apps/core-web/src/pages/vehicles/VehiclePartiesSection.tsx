import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { createVehiclePageActions, useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { useVehicleParties } from '@/api/vehicles'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { AddVehiclePartyDialog } from './AddVehiclePartyDialog'
import { VehiclePartyTable } from './VehiclePartyTable'
import {
  canManageVehicleParties,
  isPartiesCardEmpty,
  omitOwnerSameAsCustomer,
  splitVehicleParties,
} from './vehicle-party-model'

type VehiclePartiesSectionProps = {
  vehicleId: string
  vehicleCustomer: Customer | null
}

export function VehiclePartiesSection({ vehicleId, vehicleCustomer }: VehiclePartiesSectionProps) {
  const { t } = useTranslation('vehicles')
  const [addOpen, setAddOpen] = useState(false)
  const partiesQuery = useVehicleParties(vehicleId)
  const { onEnd, endingPartyId } = useVehiclePartyEnd(vehicleId)
  const access = useAccess()
  const canManage = canManageVehicleParties(access)
  const actionNavigation = useRecordActionNavigation()
  const actions = createVehiclePageActions(t)
  useActionParamOpen(ENTITY_ACTION_IDS.vehicleAddParty, () => {
    if (canManage) setAddOpen(true)
  })

  const parties = partiesQuery.data?.data ?? []
  const { active, history } = splitVehicleParties(parties)
  const shownActive = omitOwnerSameAsCustomer(active, vehicleCustomer)

  // Never an empty card: nothing to list, no error and no add action means nothing to show.
  const isEmpty = isPartiesCardEmpty({
    canManage,
    isError: partiesQuery.isError,
    activeCount: shownActive.length,
    historyCount: history.length,
  })
  if (isEmpty) return null

  return (
    <Card>
      <CardHeader className='flex-row items-start justify-between gap-2 space-y-0 max-sm:flex-col'>
        <div className='min-w-0 space-y-1.5'>
          <CardTitle>{t('parties.title')}</CardTitle>
        </div>
        <RegistryActionButton size='sm' action={actions.addParty} record={{ id: vehicleId }} runContext={actionNavigation} access={access} />
      </CardHeader>
      <CardContent className='space-y-4'>
        {partiesQuery.isError ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('parties.loadFailed')}
          </p>
        ) : null}
        {shownActive.length > 0 ? (
          <VehiclePartyTable
            parties={shownActive}
            onEnd={canManage ? onEnd : undefined}
            endingPartyId={endingPartyId}
            access={access}
          />
        ) : null}
        {history.length > 0 ? (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant='ghost' size='sm' className='px-0'>
                {t('parties.historyToggle', { count: history.length })}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className='pt-2'>
              <VehiclePartyTable parties={history} access={access} />
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </CardContent>
      {canManage ? (
        <AddVehiclePartyDialog vehicleId={vehicleId} open={addOpen} onOpenChange={setAddOpen} />
      ) : null}
    </Card>
  )
}
