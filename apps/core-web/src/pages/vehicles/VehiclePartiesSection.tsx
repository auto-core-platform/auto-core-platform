import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { createVehiclePageActions, useVehiclePartyEnd } from '@/features/actions/customer-vehicle-page-actions'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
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
  resolveMainContact,
  splitVehicleParties,
  type MainContact,
} from './vehicle-party-model'

function MainContactLine({ contact, partiesLoaded }: { contact: MainContact | null; partiesLoaded: boolean }) {
  const { t } = useTranslation('vehicles')
  const showNoOwnerHint = partiesLoaded && contact !== null && !contact.fromOwnerParty

  return (
    <div className='space-y-1 text-sm'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-muted-foreground'>{t('parties.mainContact')}</span>
        {contact ? (
          <Link
            className='font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
            to={`/customers/${contact.id}`}
          >
            {contact.name}
          </Link>
        ) : null}
      </div>
      {showNoOwnerHint ? <p className='text-xs text-muted-foreground'>{t('parties.noOwnerHint')}</p> : null}
    </div>
  )
}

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
  const mainContact = resolveMainContact(parties, vehicleCustomer)

  return (
    <Card>
      <CardHeader className='flex-row items-start justify-between gap-2 space-y-0 max-sm:flex-col'>
        <div className='min-w-0 space-y-1.5'>
          <CardTitle>{t('parties.title')}</CardTitle>
        </div>
        <RegistryActionButton size='sm' action={actions.addParty} record={{ id: vehicleId }} runContext={actionNavigation} access={access} />
      </CardHeader>
      <CardContent className='space-y-4'>
        <MainContactLine contact={mainContact} partiesLoaded={partiesQuery.isSuccess} />
        {partiesQuery.isError ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('parties.loadFailed')}
          </p>
        ) : null}
        <VehiclePartyTable
          parties={active}
          onEnd={canManage ? onEnd : undefined}
          endingPartyId={endingPartyId}
          access={access}
        />
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant='ghost' size='sm' className='px-0'>
              {t('parties.historyToggle', { count: history.length })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className='pt-2'>
            <VehiclePartyTable parties={history} emptyText={t('parties.historyEmpty')} access={access} />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
      {canManage ? (
        <AddVehiclePartyDialog vehicleId={vehicleId} open={addOpen} onOpenChange={setAddOpen} />
      ) : null}
    </Card>
  )
}
