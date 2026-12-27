import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useVehicleMileageHistory, type VehicleMileageReading } from '@/api/vehicle-mileage'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { VehicleMileageLine, VehicleMileageSummary } from '@/components/vehicles/VehicleMileageSummary'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { VehicleMileageForm } from './VehicleMileageForm'

function EarlierReadings({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicles')
  const { data, isError } = useVehicleMileageHistory(vehicleId, true)
  if (isError) return <p className='text-destructive'>{t('detail.mileage.loadFailed')}</p>
  if (!data) return <p className='text-muted-foreground'>{t('detail.mileage.loading')}</p>
  if (data.history.length === 0) return <p className='text-muted-foreground'>{t('detail.mileage.noHistory')}</p>
  return (
    <ul className='space-y-2' aria-label={t('detail.mileage.history')}>
      {data.history.map((reading, index) => (
        <li key={`${reading.recordedAt}-${index}`}>
          <VehicleMileageLine reading={reading} />
        </li>
      ))}
    </ul>
  )
}

/** Mileage block at the top of the vehicle file: value, record a new one, earlier readings. */
export function VehicleMileageSection({
  vehicleId,
  reading,
}: {
  vehicleId: string
  reading: VehicleMileageReading | null | undefined
}) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const [editing, setEditing] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const action = createVehiclePageActions(t).recordMileage

  useActionParamOpen(ENTITY_ACTION_IDS.vehicleRecordMileage, () => {
    if (action.isAllowed(access)) setEditing(true)
  })

  return (
    <div className='space-y-2 border-b pb-3' data-testid='vehicle-mileage'>
      <div className='flex items-start justify-between gap-2'>
        <div>
          <div className='text-muted-foreground'>{t('detail.mileage.title')}</div>
          <VehicleMileageSummary reading={reading} />
        </div>
        {editing ? null : (
          <RegistryActionButton
            size='sm'
            variant='outline'
            action={action}
            record={{ id: vehicleId }}
            runContext={actionNavigation}
            access={access}
          />
        )}
      </div>
      {editing ? (
        <VehicleMileageForm
          vehicleId={vehicleId}
          currentMileage={reading?.mileage ?? null}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {reading ? (
        <>
          <Button
            type='button'
            variant='link'
            size='sm'
            className='px-0'
            aria-expanded={historyOpen}
            data-action-exempt='ui-state'
            onClick={() => setHistoryOpen((open) => !open)}
          >
            {t('detail.mileage.history')}
          </Button>
          {historyOpen ? <EarlierReadings vehicleId={vehicleId} /> : null}
        </>
      ) : null}
    </div>
  )
}
